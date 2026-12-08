import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "../test";
import type { Page, TestInfo } from "@playwright/test";
import { startServer } from "../activate";
import { confirmDialog, waitForDialog } from "../dialogs";
import { e2eApp } from "../server-settings";
import { useSession } from "../sessions";
import { text } from "../texts";
import { doneEntityField, confirmPublish, entityFieldAction, openEntityField, openKind, openProblemsIfAny } from "../studio-resources";

// Each journey starts a second server and publishes once, which takes a while.
test.setTimeout(240_000);

// This spec asks for motion on purpose, so that slowAnimations makes a click that does not wait for the dialog land
// during its zoom (D176).
test.use({ reducedMotion: "no-preference" });

/** Slows the page's animations, so a click that does not wait for a dialog to open always lands during its zoom. */
async function slowAnimations(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.2 });
}

/**
 * A throwaway application with the entity Order, which has the fields `number` and `note`, and a server whose
 * Studio edits it. A migration in the purchase request sample would stop the committed sample from activating
 * again, so the journeys do not use it. The application is published once, so Studio compares with a live release.
 * The server starts with the generic test application, so it does not reset the purchase request sample that
 * `purchase-request-release` changes. Each field has a label with words in both locales, because Done checks a
 * field's label, see docs/reference/entity-designer.md#field-drawer.
 */
async function publishedOrder(page: Page, testInfo: TestInfo, prefix: string) {
  const name = `${prefix}${Date.now().toString(36)}`;
  const folder = testInfo.outputPath(name);
  const orderId = randomUUID();
  await rm(folder, { recursive: true, force: true });
  await mkdir(path.join(folder, "entities"), { recursive: true });
  await mkdir(path.join(folder, "texts"), { recursive: true });
  await writeFile(
    path.join(folder, "application.json"),
    JSON.stringify({
      id: randomUUID(),
      kind: "application",
      name,
      formatVersion: 1,
    }),
  );
  await writeFile(
    path.join(folder, "entities", "order.json"),
    JSON.stringify({
      id: orderId,
      kind: "entity",
      name: "Order",
      formatVersion: 1,
      fields: [
        {
          name: "number",
          type: "text",
          required: true,
          maxLength: 20,
          label: { textKey: "order.number" },
        },
        { name: "note", type: "text", label: { textKey: "order.note" } },
      ],
    }),
  );
  const labelTexts: Record<string, { name: string; texts: Record<string, string> }> = {
    en: {
      name: "TextsEn",
      texts: { "order.number": "Number", "order.note": "Note" },
    },
    vi: {
      name: "TextsVi",
      texts: { "order.number": "Số", "order.note": "Ghi chú" },
    },
  };
  for (const [locale, { name: textsName, texts }] of Object.entries(labelTexts)) {
    await writeFile(
      path.join(folder, "texts", `${locale}.json`),
      JSON.stringify({
        id: randomUUID(),
        kind: "text",
        name: textsName,
        formatVersion: 1,
        locale,
        texts,
      }),
    );
  }
  const server = await startServer({ ActivateOnStartup__0: e2eApp, Studio__Folders__0: folder });
  try {
    await useSession(page, "author");
    await slowAnimations(page);
    await page.goto(`${server.url}/studio?app=${name}`);
    await page.getByRole("button", { name: text("shell.studio.publish"), exact: true }).click();
    await confirmPublish(page);
    await expect(page.getByTestId("studio-request-status")).toHaveAttribute(
      "data-status",
      "succeeded",
      {
        timeout: 60_000,
      },
    );
    await openKind(page, "entity");
    await page.getByTestId(`studio-resource-${orderId}`).click();
    await expect(page.getByTestId("studio-entity-designer")).toBeVisible();
  } catch (error) {
    await server.stop();
    throw error;
  }
  return { server, folder };
}

/** The changes of the one migration file in the folder. */
async function savedMigration(folder: string) {
  const files = await readdir(path.join(folder, "migrations"));
  expect(files).toHaveLength(1);
  const migration = JSON.parse(
    await readFile(path.join(folder, "migrations", files[0]), "utf8"),
  ) as {
    name: string;
    entity: string;
    changes: unknown[];
  };
  expect(migration.entity).toBe("Order");
  expect(migration.name).toMatch(/^OrderChange\d{14}$/);
  return migration.changes;
}

test.describe("Studio adds a migration for a renamed, removed or converted field", () => {
  // The journeys publish to the one test database, so they run one after the other.
  test.describe.configure({ mode: "serial" });

  test("an author renames a published field, keeps its data and validates without AXC0015", async ({
    page,
  }, testInfo) => {
    const { server, folder } = await publishedOrder(
      page,
      testInfo,
      "RenameField",
    );
    try {
      await openEntityField(page, 1);
      await page
        .getByTestId("studio-field-/fields/1/name")
        .getByRole("textbox")
        .fill("remark");
      await doneEntityField(page);
      await page.getByRole("button", { name: text("shell.studio.save"), exact: true }).click();
      const question = page.getByTestId("studio-migration-question");
      await expect(question).toContainText("note → remark");
      await confirmDialog(page, text("shell.studio.entity.migration.keepData"));

      await expect(page.getByTestId("studio-saved")).toBeVisible();
      expect(await savedMigration(folder)).toEqual([
        { type: "renameField", from: "note", to: "remark" },
      ]);

      await page.getByRole("button", { name: text("shell.studio.validate"), exact: true }).click();
      await expect(page.getByTestId("studio-request-status")).toHaveAttribute(
        "data-status",
        "succeeded",
        {
          timeout: 60_000,
        },
      );
      await expect((await openProblemsIfAny(page)).filter({ hasText: "AXC0015" })).toHaveCount(0);
    } finally {
      await server.stop();
    }
  });

  test("an author removes a published field, drops its data and the save adds a dropField migration", async ({
    page,
  }, testInfo) => {
    const { server, folder } = await publishedOrder(
      page,
      testInfo,
      "DropField",
    );
    try {
      await entityFieldAction(page, 1, "shell.studio.entity.removeField");
      await doneEntityField(page);
      await page.getByRole("button", { name: text("shell.studio.save"), exact: true }).click();
      await expect(page.getByTestId("studio-migration-question")).toContainText(
        "note",
      );
      await confirmDialog(page, text("shell.studio.entity.migration.dropData"));

      await expect(page.getByTestId("studio-saved")).toBeVisible();
      expect(await savedMigration(folder)).toEqual([
        { type: "dropField", field: "note" },
      ]);
    } finally {
      await server.stop();
    }
  });

  test("an author narrows a published maxLength, adds a convert expression and validates without AXC0016", async ({
    page,
  }, testInfo) => {
    const { server, folder } = await publishedOrder(
      page,
      testInfo,
      "ConvertField",
    );
    try {
      await openEntityField(page, 0);
      await page
        .getByTestId("studio-field-/fields/0/maxLength")
        .getByRole("spinbutton")
        .fill("10");
      await doneEntityField(page);
      await page.getByRole("button", { name: text("shell.studio.save"), exact: true }).click();
      await expect(page.getByTestId("studio-migration-question")).toContainText(
        "number",
      );
      const dialog = await waitForDialog(page);
      await dialog
        .getByRole("textbox", { name: text("shell.studio.entity.migration.convertExpression"), exact: true })
        .fill("number");
      await confirmDialog(page, text("shell.studio.entity.migration.addConvert"));

      await expect(page.getByTestId("studio-saved")).toBeVisible();
      expect(await savedMigration(folder)).toEqual([
        { type: "convert", field: "number", value: "number" },
      ]);

      await page.getByRole("button", { name: text("shell.studio.validate"), exact: true }).click();
      await expect(page.getByTestId("studio-request-status")).toHaveAttribute(
        "data-status",
        "succeeded",
        {
          timeout: 60_000,
        },
      );
      await expect((await openProblemsIfAny(page)).filter({ hasText: "AXC0016" })).toHaveCount(0);
    } finally {
      await server.stop();
    }
  });
});
