import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { expect, test } from "../test";
import { startServer } from "../activate";
import { confirmDialog } from "../dialogs";
import { e2eApp } from "../server-settings";
import { pickOption } from "../select";
import { useSession } from "../sessions";
import { text } from "../texts";
import {
  addEntityField,
  answerLeave,
  chooseValueSource,
  doneEntityField,
  openEntityField,
  openEntityFieldByAddress,
  openKind,
  openTab,
  saveResource,
} from "../studio-resources";

// A throwaway application with the entity Order, whose `reference` text field is the second field, a sequence
// OrderNumber and its English and Vietnamese texts. Its fields have labels with words in both locales, because Done
// checks a field's label, see docs/reference/entity-designer.md#field-drawer. The journeys do not publish, so the
// committed samples are not changed.
async function createApp(testInfo: TestInfo) {
  const name = `FieldJourney${Date.now().toString(36)}`;
  const folder = testInfo.outputPath(name);
  const orderId = randomUUID();
  const sequenceId = randomUUID();
  await rm(folder, { recursive: true, force: true });
  await mkdir(path.join(folder, "entities"), { recursive: true });
  await mkdir(path.join(folder, "sequences"), { recursive: true });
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
        { name: "title", type: "text", label: { textKey: "order.title" } },
        {
          name: "reference",
          type: "text",
          maxLength: 20,
          default: "NEW",
          label: { textKey: "order.reference" },
        },
      ],
    }),
  );
  // The label texts of a new field need the languages of the application, which its texts folder holds. Each field's
  // label has its words in both locales.
  const labelTexts: Record<string, Record<string, string>> = {
    en: { "order.title": "Title", "order.reference": "Reference" },
    vi: { "order.title": "Tiêu đề", "order.reference": "Mã tham chiếu" },
  };
  for (const locale of ["en", "vi"]) {
    await writeFile(
      path.join(folder, "texts", `${locale}.json`),
      JSON.stringify({
        id: randomUUID(),
        kind: "text",
        name: `Texts${locale}`,
        formatVersion: 1,
        locale,
        texts: labelTexts[locale],
      }),
    );
  }
  await writeFile(
    path.join(folder, "sequences", "order-number.json"),
    JSON.stringify({
      id: sequenceId,
      kind: "sequence",
      name: "OrderNumber",
      formatVersion: 1,
      format: "ORD-{yyyy}-{n:5}",
    }),
  );
  return { name, folder, orderId, sequenceId };
}

// The journey starts its own server and walks through the whole path of a field's value source.
test.setTimeout(180_000);

test("an author opens a field by its address, changes its value source, stays when asked before leaving and finds the entity on Used by", async ({
  page,
}, testInfo) => {
  const { name, folder, orderId, sequenceId } = await createApp(testInfo);

  const server = await startServer({
    ActivateOnStartup__0: e2eApp,
    Studio__Folders__0: folder,
  });
  try {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=${name}`);
    await openKind(page, "entity");
    await page.getByTestId(`studio-resource-${orderId}`).click();
    await expect(page.getByTestId("studio-entity-designer")).toBeVisible();

    // The address opens the field's drawer, which holds the field's name.
    const drawer = await openEntityFieldByAddress(page, "reference");
    await expect(page).toHaveURL(/[?&]field=reference(&|$)/);
    await expect(
      drawer.getByTestId("studio-field-/fields/1/name").getByRole("textbox"),
    ).toHaveValue("reference");

    // Closing the drawer with a draft does not ask, but a move to another kind does, and Stay keeps the draft.
    await chooseValueSource(
      page,
      "shell.studio.field.entity.fields.valueSource.sequence",
    );
    await pickOption(
      page.getByTestId("studio-field-/fields/1/sequence").getByRole("combobox"),
      "OrderNumber",
    );
    await doneEntityField(page);
    await expect(page).not.toHaveURL(/[?&]field=/);
    await answerLeave(page, "sequence", "shell.studio.leave.stay");
    await expect(page).toHaveURL(new RegExp(`[?&]resource=${orderId}(&|$)`));

    // The saved file names the sequence, and the switch dropped the default.
    await saveResource(page);
    const saved = JSON.parse(
      await readFile(path.join(folder, "entities", "order.json"), "utf8"),
    ) as {
      fields: unknown[];
    };
    expect(saved.fields[1]).toEqual({
      name: "reference",
      type: "text",
      maxLength: 20,
      sequence: "OrderNumber",
      label: { textKey: "order.reference" },
    });

    // The sequence's Used by tab lists the entity that now refers to it.
    await openKind(page, "sequence");
    await page.getByTestId(`studio-resource-${sequenceId}`).click();
    await openTab(page, "shell.studio.usedBy");
    await expect(
      page
        .getByTestId("studio-used-by")
        .getByRole("link", { name: "Order", exact: true }),
    ).toBeVisible();
  } finally {
    await server.stop();
  }
});

// Add field opens New field in the side panel and adds no row. The name follows the label until it is typed by hand, and
// Add field in the panel puts the field and its label texts into the draft, see docs/reference/entity-designer.md#field-drawer.
test("an author adds a field from its label in the New field panel, and a cancelled new field leaves no row and no text", async ({
  page,
}, testInfo) => {
  const { name, folder, orderId } = await createApp(testInfo);

  const server = await startServer({
    ActivateOnStartup__0: e2eApp,
    Studio__Folders__0: folder,
  });
  try {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=${name}`);
    await openKind(page, "entity");
    await page.getByTestId(`studio-resource-${orderId}`).click();
    await expect(page.getByTestId("studio-entity-designer")).toBeVisible();

    // The panel adds no row until its Add field, and its name follows the label.
    await addEntityField(page, 2);
    await expect(page.getByTestId("studio-field-/fields/2")).toHaveCount(0);
    await page
      .getByTestId("studio-field-/fields/2/label")
      .getByRole("textbox")
      .fill("Amount with tax");
    await expect(
      page.getByTestId("studio-field-/fields/2/name").getByRole("textbox"),
    ).toHaveValue("amountWithTax");
    await doneEntityField(page);
    await expect(
      page.getByTestId("studio-field-/fields/2").locator("[data-field-name]"),
    ).toContainText("amountWithTax");

    // Cancel on a second new field asks, since it holds a label, and Discard leaves no row and no text.
    await addEntityField(page, 3);
    await page
      .getByTestId("studio-field-/fields/3/label")
      .getByRole("textbox")
      .fill("Discarded words");
    const panel = page.getByTestId("studio-field-panel");
    await panel
      .getByRole("button", {
        name: text("shell.sidePanel.cancel"),
        exact: true,
      })
      .click();
    await confirmDialog(page, text("shell.sidePanel.discard"));
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("studio-field-/fields/3")).toHaveCount(0);

    await saveResource(page);
    const saved = JSON.parse(
      await readFile(path.join(folder, "entities", "order.json"), "utf8"),
    ) as {
      fields: { name: string }[];
    };
    expect(saved.fields).toHaveLength(3);
    expect(saved.fields[2].name).toBe("amountWithTax");

    const texts = path.join(folder, "texts");
    const files = await readdir(texts).catch(() => []);
    const contents = await Promise.all(
      files.map((file) => readFile(path.join(texts, file), "utf8")),
    );
    expect(
      contents.some((content) => content.includes("Amount with tax")),
    ).toBe(true);
    expect(
      contents.some((content) => content.includes("Discarded words")),
    ).toBe(false);
  } finally {
    await server.stop();
  }
});

// An open field's name is checked on Done, as a new field's is, see docs/reference/entity-designer.md#field-drawer. A name
// that another field has is refused under Name, with the focus on it, and the table and the saved file keep the old name
// until a Done puts a free one in.
test("an author renames a field, is refused a name another field has, and keeps the name until Done puts a free one", async ({
  page,
}, testInfo) => {
  const { name, folder, orderId } = await createApp(testInfo);

  const server = await startServer({
    ActivateOnStartup__0: e2eApp,
    Studio__Folders__0: folder,
  });
  try {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=${name}`);
    await openKind(page, "entity");
    await page.getByTestId(`studio-resource-${orderId}`).click();
    await expect(page.getByTestId("studio-entity-designer")).toBeVisible();

    // The panel holds the label and the name until Done, so the table still shows the saved name.
    const drawer = await openEntityField(page, 1);
    const row = page.getByTestId("studio-field-/fields/1");
    await drawer
      .getByTestId("studio-field-/fields/1/label")
      .getByRole("textbox")
      .fill("Customer reference");
    await drawer
      .getByTestId("studio-field-/fields/1/name")
      .getByRole("textbox")
      .fill("title");
    await expect(row.locator("[data-field-name]")).toContainText("reference");

    // Done with the name of the first field is refused under Name, with the focus on it. The Done button is clicked
    // directly, as doneEntityField would retry until the panel hides.
    await drawer
      .getByRole("button", { name: text("shell.sidePanel.done"), exact: true })
      .click();
    await expect(
      drawer
        .getByTestId("studio-field-/fields/1/name")
        .getByText(text("shell.studio.entity.fieldNameTaken"), { exact: true }),
    ).toBeVisible();
    await expect(
      drawer.getByTestId("studio-field-/fields/1/name").getByRole("textbox"),
    ).toBeFocused();
    await expect(row.locator("[data-field-name]")).toContainText("reference");

    // Cancel asks first, since the panel holds typed changes, and Discard drops them.
    await drawer
      .getByRole("button", { name: text("shell.sidePanel.cancel"), exact: true })
      .click();
    await confirmDialog(page, text("shell.sidePanel.discard"));
    await expect(page.getByTestId("studio-field-panel")).toHaveCount(0);
    await expect(row.locator("[data-field-name]")).toContainText("reference");

    // A free name, customerReference, is put into the table by Done.
    const renamed = await openEntityField(page, 1);
    await renamed
      .getByTestId("studio-field-/fields/1/name")
      .getByRole("textbox")
      .fill("customerReference");
    await renamed
      .getByRole("button", { name: text("shell.sidePanel.done"), exact: true })
      .click();
    await expect(page.getByTestId("studio-field-panel")).toHaveCount(0);
    await expect(row.locator("[data-field-name]")).toContainText(
      "customerReference",
    );

    // Cancel on a second edit drops it, and the table keeps customerReference.
    const again = await openEntityField(page, 1);
    await again
      .getByTestId("studio-field-/fields/1/name")
      .getByRole("textbox")
      .fill("discardedName");
    await again
      .getByRole("button", { name: text("shell.sidePanel.cancel"), exact: true })
      .click();
    await confirmDialog(page, text("shell.sidePanel.discard"));
    await expect(page.getByTestId("studio-field-panel")).toHaveCount(0);
    await expect(row.locator("[data-field-name]")).toContainText(
      "customerReference",
    );

    // Saving a rename of a saved field asks what happens to its stored data. Keep data renames the stored column.
    await page
      .getByRole("button", { name: text("shell.studio.save"), exact: true })
      .click();
    await expect(page.getByTestId("studio-migration-question")).toContainText(
      "reference → customerReference",
    );
    await confirmDialog(page, text("shell.studio.entity.migration.keepData"));
    await expect(page.getByTestId("studio-saved")).toBeVisible();
    const saved = JSON.parse(
      await readFile(path.join(folder, "entities", "order.json"), "utf8"),
    ) as {
      fields: { name: string }[];
    };
    expect(saved.fields[1].name).toBe("customerReference");
  } finally {
    await server.stop();
  }
});
