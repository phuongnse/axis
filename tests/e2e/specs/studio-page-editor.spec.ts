import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "../test";
import type { Page } from "@playwright/test";
import { startServer } from "../activate";
import { pickOption } from "../select";
import { e2eApp, purchaseRequests } from "../server-settings";
import { useSession } from "../sessions";
import { createResource, openFormTab, writeLabel } from "../studio-resources";
import { text } from "../texts";

// A second server starts in beforeAll, which takes a few seconds.
test.setTimeout(180_000);

// The journey saves two pages in steps. It runs on a second server over a folder of its own, copied from the committed
// sample, so no other spec's writes reach it.
test.describe("Studio builds pages in the page editor", () => {
  test.describe.configure({ mode: "serial" });

  let copy: string;
  let server: Awaited<ReturnType<typeof startServer>>;

  test.beforeAll(async () => {
    copy = await mkdtemp(path.join(os.tmpdir(), "axis-studio-page-editor-"));
    await cp(purchaseRequests, copy, { recursive: true });
    // Index 0 of ActivateOnStartup is the purchase request sample, so it stays out of this server and the live
    // release of the main E2E server is not activated again.
    server = await startServer({
      ActivateOnStartup__0: e2eApp,
      Studio__Folders__0: copy,
    });
  });

  test.afterAll(async () => {
    await server?.stop();
    if (copy) {
      await rm(copy, { recursive: true, force: true });
    }
  });

  async function createPage(page: Page, name: string) {
    await createResource(page, "page", name);
    await openFormTab(page);
    // The editor of the page that was open stays on screen until the new page replaces it, so wait for the name.
    await expect(
      page
        .getByTestId("studio-page-editor")
        .getByRole("textbox", { name: text("shell.studio.field.page.name"), exact: true }),
    ).toHaveValue(name);
  }

  /** Fills the texts of a label in every locale, which the next Save writes before it saves the label's key. */
  async function fillTexts(page: Page, label: string, en: string, vi: string) {
    await writeLabel(page, label, { en, vi });
  }

  async function pick(page: Page, field: string, option: string, filter?: string) {
    await pickOption(page.getByTestId(field).getByRole("combobox"), option, filter);
  }

  async function save(page: Page) {
    // An earlier save's notice goes after three seconds, so the wait below is for this save.
    await expect(page.getByTestId("studio-saved")).toBeHidden();
    await page.getByRole("button", { name: text("shell.studio.save"), exact: true }).click();
    await expect(page.getByTestId("studio-saved")).toBeVisible();
  }

  test("an author builds a form page with an action and a table page that opens it with a row navigate, with no new diagnostic", async ({
    page,
  }) => {
    await useSession(page, "author");
    const diagnostics = async () =>
      (await (
        await page.request.get(
          `${server.url}/api/studio/apps/PurchaseRequests/diagnostics`,
        )
      ).json()) as unknown;
    const before = await diagnostics();

    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    await createPage(page, "ReviewForm");
    await fillTexts(
      page,
      "studio-field-/title",
      "Review form",
      "Biểu mẫu xem xét",
    );
    await pick(page, "studio-field-/widgets/0/type", "form");
    await pick(
      page,
      "studio-field-/widgets/0/entity",
      "Purchase request",
      "PurchaseRequest",
    );
    await page.getByRole("button", { name: text("shell.studio.page.addAction"), exact: true }).click();
    await pick(
      page,
      "studio-field-/widgets/0/actions/0/process",
      "PurchaseRequestApproval",
    );
    await fillTexts(
      page,
      "studio-field-/widgets/0/actions/0/label",
      "Send for review",
      "Gửi xem xét",
    );
    await save(page);

    await createPage(page, "ReviewList");
    // The names load again, so the new form page is offered below.
    await page.reload();
    await openFormTab(page);
    await expect(
      page
        .getByTestId("studio-page-editor")
        .getByRole("textbox", { name: text("shell.studio.field.page.name"), exact: true }),
    ).toHaveValue("ReviewList");
    await fillTexts(
      page,
      "studio-field-/title",
      "Review list",
      "Danh sách xem xét",
    );
    await pick(page, "studio-field-/widgets/0/type", "table");
    await pick(
      page,
      "studio-field-/widgets/0/dataSource",
      "PurchaseRequestList",
    );
    await page
      .getByTestId("studio-field-/widgets/0/rowActions")
      .getByRole("button", { name: text("shell.studio.page.addNavigateAction"), exact: true })
      .click();
    await pick(
      page,
      "studio-field-/widgets/0/rowActions/0/page",
      "Review form",
      "ReviewForm",
    );
    await fillTexts(
      page,
      "studio-field-/widgets/0/rowActions/0/label",
      "Open",
      "Mở",
    );
    await page
      .getByTestId("studio-field-/widgets/0/rowActions/0/record")
      .getByRole("textbox")
      .fill("id");
    await save(page);

    expect(await diagnostics()).toEqual(before);
    const form = JSON.parse(
      await readFile(path.join(copy, "pages", "review-form.json"), "utf8"),
    ) as {
      widgets: unknown[];
    };
    expect(form.widgets).toEqual([
      {
        type: "form",
        name: "taskInbox1",
        entity: "PurchaseRequest",
        actions: [
          {
            type: "startProcess",
            name: "startProcess1",
            process: "PurchaseRequestApproval",
            label: { textKey: expect.stringMatching(/^pages\./) },
          },
        ],
      },
    ]);
    const list = JSON.parse(
      await readFile(path.join(copy, "pages", "review-list.json"), "utf8"),
    ) as {
      widgets: unknown[];
    };
    expect(list.widgets).toEqual([
      {
        type: "table",
        name: "taskInbox1",
        dataSource: "PurchaseRequestList",
        rowActions: [
          {
            type: "navigate",
            name: "navigate1",
            page: "ReviewForm",
            label: { textKey: expect.stringMatching(/^pages\./) },
            record: "id",
          },
        ],
      },
    ]);
  });
});
