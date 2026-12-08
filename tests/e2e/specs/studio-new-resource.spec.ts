import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "../test";
import type { Page } from "@playwright/test";
import { startServer } from "../activate";
import { pickOption } from "../select";
import { e2eApp, purchaseRequests } from "../server-settings";
import { useSession } from "../sessions";
import {
  addEntityField,
  addEntityIndex,
  chooseValueSource,
  doneEntityField,
  createResource,
  deleteResource,
  entityIndexAction,
  nameEntityIndex,
  openEntityField,
  openEntityIndex,
  openFormTab,
  openKind,
  openNewEntityIndex,
  openProblemsIfAny,
  writeLabel,
  openSearchPrivacy,
  pickEntityFieldType,
  type EntityFieldType,
} from "../studio-resources";
import { text } from "../texts";

// A second server starts in beforeAll, which takes a few seconds.
test.setTimeout(180_000);

// The journeys create files. They run on a second server over a folder of their own, copied from the committed sample
// without texts/vi.json, so no other spec's writes reach it.
// The entity journeys also build an entity in the designer, and the expression journey reopens that entity.
test.describe("Studio creates a resource from a starter", () => {
  test.describe.configure({ mode: "serial" });

  let copy: string;
  let server: Awaited<ReturnType<typeof startServer>>;

  test.beforeAll(async () => {
    copy = await mkdtemp(path.join(os.tmpdir(), "axis-studio-new-resource-"));
    await cp(purchaseRequests, copy, { recursive: true });
    await rm(path.join(copy, "texts", "vi.json"), { force: true });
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

  async function pick(page: Page, field: string, option: string) {
    await pickOption(page.getByTestId(field).getByRole("combobox"), option);
  }

  async function save(page: Page) {
    await doneEntityField(page);
    const answer = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response.url().includes("/api/studio/apps/PurchaseRequests/resources/"),
      { timeout: 60_000 },
    );
    await page
      .getByRole("button", { name: text("shell.studio.save"), exact: true })
      .click();
    await expect(page.getByTestId("studio-saved")).toBeVisible();
    const { diagnostics } = (await (await answer).json()) as {
      diagnostics: { code: string; file: string }[];
    };
    // Studio warns about every field with no label (AXC0397), and these journeys build fields with names only. The
    // checks below look for any other diagnostic, as StudioStarterTests does.
    return diagnostics.filter((diagnostic) => diagnostic.code !== "AXC0397");
  }

  /** The saved fields without their labels, which the journeys type only so that Add field takes the field. */
  function withoutLabels(fields: unknown[]) {
    return fields.map((field) =>
      Object.fromEntries(
        Object.entries(field as object).filter(([key]) => key !== "label"),
      ),
    );
  }

  async function addField(
    page: Page,
    index: number,
    name: string,
    type: EntityFieldType,
  ) {
    await addEntityField(page, index);
    // Add field in the panel needs a label with words, and the name typed after it stays as it is.
    await page
      .getByTestId(`studio-field-/fields/${index}/label`)
      .getByRole("textbox")
      .fill(name);
    await page
      .getByTestId(`studio-field-/fields/${index}/name`)
      .getByRole("textbox")
      .fill(name);
    await pickEntityFieldType(page, index, type);
  }

  test("an author creates an entity and a page, and each opens in the editor", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);

    await createResource(page, "entity", "CostCentre");
    await expect(page).toHaveURL(/resource=/);
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "entities/cost-centre.json",
    );
    await expect(page.getByTestId("studio-editor")).toBeVisible();

    await createResource(page, "page", "Overview");
    await openFormTab(page);
    await expect(page).toHaveURL(/resource=/);
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "pages/overview.json",
    );
    await expect(page.getByTestId("studio-editor")).toBeVisible();
  });

  test("an author adds a vi text resource that holds every key of en", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);

    await createResource(page, "text", "vi");
    await expect(page).toHaveURL(/resource=/);
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "texts/vi.json",
    );
    await expect(page.getByTestId("studio-editor")).toBeVisible();

    const keys = async (locale: string) => {
      const { texts } = JSON.parse(
        await readFile(path.join(copy, "texts", `${locale}.json`), "utf8"),
      ) as {
        texts: Record<string, string>;
      };
      return Object.keys(texts).toSorted();
    };
    const english = await keys("en");
    expect(english.length).toBeGreaterThan(0);
    expect(await keys("vi")).toEqual(english);
  });

  test("an author builds an entity with enum, reference and child-collection fields in the designer", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    const entityName = page
      .getByTestId("studio-entity-designer")
      .getByRole("textbox", {
        name: text("shell.studio.field.entity.name"),
        exact: true,
      });

    await createResource(page, "entity", "ProjectTask");
    await expect(entityName).toHaveValue("ProjectTask");
    await createResource(page, "entity", "Project");
    await expect(entityName).toHaveValue("Project");
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "entities/project.json",
    );

    await addField(page, 1, "stage", "enum");
    const values = page
      .getByTestId("studio-field-/fields/1/values")
      .getByRole("combobox");
    await values.fill("open");
    await values.press("Enter");
    await values.fill("closed");
    await values.press("Enter");
    await values.blur();

    await addField(page, 2, "department", "reference");
    await pick(page, "studio-field-/fields/2/target", "Supplier");
    await addField(page, 3, "tasks", "child-collection");
    await pick(page, "studio-field-/fields/3/target", "ProjectTask");

    const diagnostics = await save(page);
    expect(
      diagnostics.filter(
        (diagnostic) => diagnostic.file === "entities/project.json",
      ),
    ).toEqual([]);
    const project = JSON.parse(
      await readFile(path.join(copy, "entities", "project.json"), "utf8"),
    ) as {
      fields: unknown[];
    };
    expect(withoutLabels(project.fields)).toEqual([
      { name: "name", type: "text" },
      { name: "stage", type: "enum", values: ["open", "closed"] },
      { name: "department", type: "reference", target: "Supplier" },
      { name: "tasks", type: "child-collection", target: "ProjectTask" },
    ]);
  });

  test("an author adds a computed field and the expression editor flags and then clears a type error", async ({
    page,
  }) => {
    const { id } = JSON.parse(
      await readFile(path.join(copy, "entities", "project.json"), "utf8"),
    ) as { id: string };

    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`);
    await expect(
      page
        .getByTestId("studio-entity-designer")
        .getByRole("textbox", {
          name: text("shell.studio.field.entity.name"),
          exact: true,
        }),
    ).toHaveValue("Project");

    await addField(page, 4, "nameLength", "integer");
    await chooseValueSource(
      page,
      "shell.studio.field.entity.fields.valueSource.computed",
    );
    const field = page.getByTestId("studio-field-/fields/4/expression");
    // The read-only fallback is replaced once CodeMirror loads, so wait for the editor before typing.
    await expect(field.locator(".cm-editor")).toBeVisible();
    await field.getByRole("textbox").fill("length(name)");

    const diagnostics = await save(page);
    expect(
      diagnostics.filter(
        (diagnostic) => diagnostic.file === "entities/project.json",
      ),
    ).toEqual([]);

    await openEntityField(page, 4);
    await field.getByRole("textbox").fill("name > 5");
    await expect(field.locator(".cm-lintRange-error")).toBeVisible();
    await expect(field.getByTestId("studio-expression-error")).toBeVisible();

    await field.getByRole("textbox").fill("length(name)");
    await expect(field.locator(".cm-lintRange-error")).toHaveCount(0);
    await expect(field.getByTestId("studio-expression-error")).toHaveCount(0);
    await expect(field.getByTestId("studio-expression-reading")).toBeVisible();
    await expect(field.getByTestId("studio-expression-type")).toHaveCount(0);
  });

  test("an author builds money, file, references and labelled enum fields in the designer", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    const entityName = page
      .getByTestId("studio-entity-designer")
      .getByRole("textbox", {
        name: text("shell.studio.field.entity.name"),
        exact: true,
      });
    const savedFields = async (file: string) =>
      withoutLabels(
        (
          JSON.parse(
            await readFile(path.join(copy, "entities", file), "utf8"),
          ) as { fields: unknown[] }
        ).fields,
      );
    const tag = async (field: string, value: string) => {
      const combobox = page.getByTestId(field).getByRole("combobox");
      await combobox.fill(value);
      await combobox.press("Enter");
      await combobox.blur();
    };

    await createResource(page, "entity", "ShipmentLine");
    await expect(entityName).toHaveValue("ShipmentLine");
    await addField(page, 1, "supplier", "reference");
    await pick(page, "studio-field-/fields/1/target", "Supplier");
    const lineDiagnostics = await save(page);

    await createResource(page, "entity", "Shipment");
    await expect(entityName).toHaveValue("Shipment");
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "entities/shipment.json",
    );

    await addField(page, 1, "currencyCode", "enum");
    await tag("studio-field-/fields/1/values", "VND");
    await tag("studio-field-/fields/1/values", "USD");
    await pick(page, "studio-field-/fields/1/valueLabels/VND", "nav.suppliers");
    await pick(
      page,
      "studio-field-/fields/1/valueLabels/USD",
      "nav.departments",
    );

    await addField(page, 2, "amount", "money");
    await page
      .getByTestId("studio-field-drawer")
      .getByRole("radio", { name: /^From a field/ })
      .check();
    await pick(page, "studio-field-/fields/2/currencyField", "currencyCode");

    await addField(page, 3, "receipt", "file");
    await page
      .getByTestId("studio-field-/fields/3/maxSize")
      .getByRole("spinbutton")
      .fill("1048576");
    await tag("studio-field-/fields/3/accept", "application/pdf");
    await tag("studio-field-/fields/3/accept", "image/*");

    await addField(page, 4, "departments", "references");
    await pick(page, "studio-field-/fields/4/target", "Supplier");
    await addField(page, 5, "lines", "child-collection");
    await pick(page, "studio-field-/fields/5/target", "ShipmentLine");

    const diagnostics = [...lineDiagnostics, ...(await save(page))];
    expect(
      diagnostics.filter((diagnostic) =>
        diagnostic.file.startsWith("entities/shipment"),
      ),
    ).toEqual([]);
    expect(await savedFields("shipment-line.json")).toEqual([
      { name: "name", type: "text" },
      { name: "supplier", type: "reference", target: "Supplier" },
    ]);
    expect(await savedFields("shipment.json")).toEqual([
      { name: "name", type: "text" },
      {
        name: "currencyCode",
        type: "enum",
        values: ["VND", "USD"],
        valueLabels: {
          VND: { textKey: "nav.suppliers" },
          USD: { textKey: "nav.departments" },
        },
      },
      { name: "amount", type: "money", currencyField: "currencyCode" },
      {
        name: "receipt",
        type: "file",
        maxSize: 1048576,
        accept: ["application/pdf", "image/*"],
      },
      { name: "departments", type: "references", target: "Supplier" },
      { name: "lines", type: "child-collection", target: "ShipmentLine" },
    ]);
  });

  test("an author sets a default, a minimum, a searchable text field and a unique index in the designer", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    const entityName = page
      .getByTestId("studio-entity-designer")
      .getByRole("textbox", {
        name: text("shell.studio.field.entity.name"),
        exact: true,
      });

    await createResource(page, "entity", "Backlog");
    await expect(entityName).toHaveValue("Backlog");
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "entities/backlog.json",
    );

    await addField(page, 1, "stage", "enum");
    const values = page
      .getByTestId("studio-field-/fields/1/values")
      .getByRole("combobox");
    await values.fill("open");
    await values.press("Enter");
    await values.fill("closed");
    await values.press("Enter");
    await values.blur();
    const stageDefault = page.getByTestId("studio-field-/fields/1/default");
    // The read-only fallback is replaced once CodeMirror loads, so wait for the editor before typing.
    await expect(stageDefault.locator(".cm-editor")).toBeVisible();
    await stageDefault.getByRole("textbox").fill("'open'");

    await addField(page, 2, "count", "integer");
    await page
      .getByTestId("studio-field-/fields/2/min")
      .getByRole("spinbutton")
      .fill("0");

    await addField(page, 3, "code", "text");
    await openSearchPrivacy(page);
    await page
      .getByTestId("studio-field-/fields/3/searchable")
      .getByRole("checkbox", {
        name: text("shell.studio.field.entity.fields.searchable"),
        exact: true,
      })
      .check();

    await addEntityIndex(page, "index1", ["stage", "count"], true);

    const diagnostics = await save(page);
    expect(
      diagnostics.filter(
        (diagnostic) => diagnostic.file === "entities/backlog.json",
      ),
    ).toEqual([]);
    const backlog = JSON.parse(
      await readFile(path.join(copy, "entities", "backlog.json"), "utf8"),
    ) as {
      fields: Record<string, unknown>[];
      indexes: unknown[];
    };
    expect(withoutLabels(backlog.fields)).toEqual([
      { name: "name", type: "text" },
      {
        name: "stage",
        type: "enum",
        values: ["open", "closed"],
        default: "'open'",
      },
      { name: "count", type: "integer", min: 0 },
      { name: "code", type: "text", searchable: true },
    ]);
    expect(backlog.indexes).toEqual([
      { name: "index1", fields: ["stage", "count"], unique: true },
    ]);
  });

  test("an author adds, holds, drags and deletes indexes through their table and panel", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);

    await createResource(page, "entity", "Catalogue");
    await addField(page, 1, "first", "text");
    await addField(page, 2, "second", "integer");
    const rows = page.getByTestId("studio-section-indexes").getByRole("row");
    const names = async () =>
      await page
        .getByTestId("studio-section-indexes")
        .locator("[data-field-name]")
        .allTextContents();

    // Add index puts nothing in the table until the panel's own Add index.
    const panel = await openNewEntityIndex(page);
    await nameEntityIndex(panel, "byFirst");
    await expect(
      page
        .getByTestId("studio-section-indexes")
        .getByText(text("shell.studio.entity.noIndexes"), { exact: true }),
    ).toBeVisible();
    await panel
      .getByRole("button", {
        name: text("shell.sidePanel.cancel"),
        exact: true,
      })
      .click();
    await expect(panel).toBeHidden();
    await expect(
      page
        .getByTestId("studio-section-indexes")
        .getByText(text("shell.studio.entity.noIndexes"), { exact: true }),
    ).toBeVisible();

    await addEntityIndex(page, "byFirst", ["first"]);
    await addEntityIndex(page, "bySecond", ["second", "first"]);
    expect(await names()).toEqual(["byFirst", "bySecond"]);

    // An open index holds its edits until Done. With its panel open the table is narrow, so Unique folds under the name.
    const open = await openEntityIndex(page, "byFirst");
    await open
      .getByRole("checkbox", {
        name: text("shell.studio.field.entity.indexes.unique"),
        exact: true,
      })
      .check();
    await expect(rows.filter({ hasText: "byFirst" })).toContainText(
      `${text("shell.studio.entity.unique")}: ${text("shell.table.no")}`,
    );
    await open
      .getByRole("button", { name: text("shell.sidePanel.done"), exact: true })
      .click();
    await expect(open).toBeHidden();
    await expect(rows.filter({ hasText: "byFirst" })).toContainText(
      text("shell.table.yes"),
    );

    // The keyboard drag puts bySecond first.
    const handle = rows
      .filter({ hasText: "bySecond" })
      .getByRole("button", {
        name: text("shell.table.dragToReorder"),
        exact: true,
      });
    await expect(handle).toBeEnabled();
    await handle.focus();
    await page.keyboard.press("Space");
    // The drag library listens for the arrow keys only once the row is picked up.
    await expect(handle).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ArrowUp");
    await expect(
      page.getByRole("status").filter({ hasText: /position 1 of 2/ }),
    ).toBeAttached();
    await page.keyboard.press("Space");
    await expect.poll(names).toEqual(["bySecond", "byFirst"]);

    await entityIndexAction(
      page,
      "bySecond",
      "shell.studio.entity.removeIndex",
    );
    await expect.poll(names).toEqual(["byFirst"]);

    const diagnostics = await save(page);
    expect(
      diagnostics.filter(
        (diagnostic) => diagnostic.file === "entities/catalogue.json",
      ),
    ).toEqual([]);
    const catalogue = JSON.parse(
      await readFile(path.join(copy, "entities", "catalogue.json"), "utf8"),
    ) as {
      indexes: unknown[];
    };
    expect(catalogue.indexes).toEqual([
      { name: "byFirst", fields: ["first"], unique: true },
    ]);
  });

  test("an author creates a second oidc identity provider and lets the Purchasing site allow it", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);

    await createResource(page, "identityProvider", "Partner");
    await openFormTab(page);
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "identity-providers/partner.json",
    );
    await pick(page, "studio-field-/type", "oidc");
    await page
      .getByRole("textbox", {
        name: text("shell.studio.field.identityProvider.issuer"),
        exact: true,
      })
      .fill("PartnerIssuer");
    await page
      .getByRole("textbox", {
        name: text("shell.studio.field.identityProvider.clientId"),
        exact: true,
      })
      .fill("PartnerClientId");
    await page
      .getByRole("textbox", {
        name: text("shell.studio.field.identityProvider.clientSecret"),
        exact: true,
      })
      .fill("PartnerClientSecret");
    await writeLabel(page, "studio-field-/label", {
      en: "Continue with Partner",
    });
    await page
      .getByRole("button", {
        name: text("shell.studio.identityProvider.addRole"),
        exact: true,
      })
      .click();
    const row = page.getByTestId("studio-role-row-0");
    await row.getByRole("textbox").fill("managers");
    await pickOption(
      row.getByRole("combobox"),
      "Department manager",
      "department-manager",
    );
    const providerDiagnostics = await save(page);

    await openKind(page, "site");
    await page
      .getByTestId("studio-group-site")
      .getByRole("link", { name: "Purchasing", exact: true })
      .click();
    await openFormTab(page);
    await page
      .getByRole("button", {
        name: text("shell.studio.site.addProvider"),
        exact: true,
      })
      .click();
    await pickOption(
      page.getByTestId("studio-field-/signIn/2").getByRole("combobox"),
      "Partner",
    );
    const siteDiagnostics = await save(page);

    const own = [...providerDiagnostics, ...siteDiagnostics].filter(
      (diagnostic) =>
        diagnostic.file.includes("identity-providers/partner.json") ||
        diagnostic.file.includes("sites/purchasing.json"),
    );
    expect(own).toEqual([]);
    // The starter of the page that an earlier journey created has an empty label, so the panel is checked for the two
    // files of this journey and for the codes that only a provider or a sign-in list raises.
    const panel = await openProblemsIfAny(page);
    for (const [name, kind] of [
      ["Partner", "Identity provider"],
      ["Purchasing", "Site"],
    ]) {
      await expect(
        panel
          .getByRole("listitem")
          .filter({ hasText: kind })
          .getByRole("button", { name, exact: true }),
      ).toHaveCount(0);
    }
    for (const code of ["AXC0285", "AXC0288", "AXC0289"]) {
      await expect(panel.filter({ hasText: code })).toHaveCount(0);
    }
    const saved = JSON.parse(
      await readFile(
        path.join(copy, "identity-providers", "partner.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(saved).toMatchObject({
      type: "oidc",
      issuer: { binding: "PartnerIssuer" },
      clientId: { binding: "PartnerClientId" },
      clientSecret: { binding: "PartnerClientSecret" },
      roles: { values: { managers: "department-manager" } },
    });
    const site = JSON.parse(
      await readFile(path.join(copy, "sites", "purchasing.json"), "utf8"),
    ) as { signIn: string[] };
    expect(site.signIn).toEqual(["accounts", "company", "Partner"]);
  });

  test("an author builds an oauth2 connector with path, query, nested and source controls in the Form tab", async ({
    page,
  }) => {
    const fixture = JSON.parse(
      await readFile(
        path.join(
          import.meta.dirname,
          "..",
          "fixtures",
          "studio-connector-oauth2.json",
        ),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const { id: _fixtureId, ...expected } = fixture;
    const textbox = (name: string) =>
      page.getByRole("textbox", { name, exact: true });
    const row = (index: number) =>
      page.getByTestId(`studio-field-/operations/0/input/${index}`);
    const nested = (index: number) =>
      page.getByTestId(`studio-field-/operations/0/input/2/fields/${index}`);

    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    await createResource(page, "connector", "WarehouseShipping");
    await openFormTab(page);
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "connectors/warehouse-shipping.json",
    );

    await pick(page, "studio-field-/baseUrl/binding", "PurchasingSystemUrl");
    await pick(page, "studio-field-/auth/type", "oauth2");
    await pick(
      page,
      "studio-field-/auth/tokenUrl/binding",
      "PurchasingSystemTokenUrl",
    );
    await pick(
      page,
      "studio-field-/auth/clientId/binding",
      "PurchasingSystemClientId",
    );
    await pick(
      page,
      "studio-field-/auth/clientSecret/binding",
      "PurchasingSystemClientSecret",
    );
    await textbox(text("shell.studio.field.connector.auth.scope")).fill(
      "shipments.write",
    );
    await expect(
      textbox(text("shell.studio.field.connector.auth.audience")),
    ).toHaveValue("");

    await textbox(text("shell.studio.field.connector.operations.name")).fill(
      "createShipment",
    );
    await pick(page, "studio-field-/operations/0/method", "POST");
    await textbox(text("shell.studio.field.connector.operations.path")).fill(
      "/warehouses/{warehouse}/shipments",
    );

    for (let index = 0; index < 3; index++) {
      await page
        .getByRole("button", {
          name: text("shell.studio.connector.addInput"),
          exact: true,
        })
        .click();
    }
    await row(0)
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.input.name"),
        exact: true,
      })
      .fill("warehouse");
    await pickOption(
      row(0).getByRole("combobox", {
        name: text("shell.studio.field.connector.operations.input.in"),
        exact: true,
      }),
      "path",
    );
    await row(0)
      .getByRole("checkbox", {
        name: text("shell.studio.field.connector.operations.input.required"),
        exact: true,
      })
      .check();

    await row(1)
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.input.name"),
        exact: true,
      })
      .fill("dryRun");
    await pickOption(
      row(1).getByRole("combobox", {
        name: text("shell.studio.field.connector.operations.input.type"),
        exact: true,
      }),
      "boolean",
    );
    await pickOption(
      row(1).getByRole("combobox", {
        name: text("shell.studio.field.connector.operations.input.in"),
        exact: true,
      }),
      "query",
    );

    await row(2)
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.input.name"),
        exact: true,
      })
      .fill("lines");
    await pickOption(
      page
        .getByTestId("studio-field-/operations/0/input/2/type")
        .getByRole("combobox", {
          name: text("shell.studio.field.connector.operations.input.type"),
          exact: true,
        }),
      "list",
    );
    await expect(
      page.getByTestId("studio-field-/operations/0/input/2/in"),
    ).toHaveCount(0);
    await nested(0)
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.input.fields.name"),
        exact: true,
      })
      .fill("sku");
    await nested(0)
      .getByRole("checkbox", {
        name: text(
          "shell.studio.field.connector.operations.input.fields.required",
        ),
        exact: true,
      })
      .check();
    await row(2)
      .getByRole("button", {
        name: text("shell.studio.connector.addNestedField"),
        exact: true,
      })
      .click();
    await nested(1)
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.input.fields.name"),
        exact: true,
      })
      .fill("quantity");
    await pickOption(
      nested(1).getByRole("combobox", {
        name: text("shell.studio.field.connector.operations.input.fields.type"),
        exact: true,
      }),
      "integer",
    );
    await nested(1)
      .getByRole("checkbox", {
        name: text(
          "shell.studio.field.connector.operations.input.fields.required",
        ),
        exact: true,
      })
      .check();

    await page
      .getByRole("button", {
        name: text("shell.studio.connector.addOutput"),
        exact: true,
      })
      .click();
    const output = page.getByTestId("studio-field-/operations/0/output/0");
    await output
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.output.name"),
        exact: true,
      })
      .fill("trackingNumber");
    await output
      .getByRole("textbox", {
        name: text("shell.studio.field.connector.operations.output.source"),
        exact: true,
      })
      .fill("/shipment/tracking/number");

    const diagnostics = await save(page);
    expect(
      diagnostics.filter((diagnostic) =>
        diagnostic.file.includes("connectors/warehouse-shipping.json"),
      ),
    ).toEqual([]);
    const saved = JSON.parse(
      await readFile(
        path.join(copy, "connectors", "warehouse-shipping.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const { id: _savedId, ...savedWithoutId } = saved;
    expect(savedWithoutId).toEqual(expected);
  });

  test("a click on the disabled Save button fails within the action timeout and names the button", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    await openKind(page, "entity");
    await page
      .getByTestId("studio-group-entity")
      .getByRole("link", { name: "Supplier", exact: true })
      .click();
    // A change shows the save bar, and Undo brings back the saved state, so Save stays on the bar and is off.
    await page
      .getByTestId("studio-field-/name")
      .getByRole("textbox")
      .fill("SupplierChanged");
    await page
      .getByRole("button", { name: text("shell.studio.undo"), exact: true })
      .click();
    const save = page.getByRole("button", {
      name: text("shell.studio.save"),
      exact: true,
    });
    await expect(save).toBeDisabled();

    const started = Date.now();
    const error = await save.click().catch((caught: Error) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Timeout 15000ms");
    expect((error as Error).message).toContain(text("shell.studio.save"));
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  test("the delete helper fails with the answer of a refused delete", async ({
    page,
  }) => {
    await useSession(page, "author");
    await page.goto(`${server.url}/studio?app=PurchaseRequests`);
    await createResource(page, "event", "Discarded");
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "events/discarded.json",
    );

    await page.route(
      "**/api/studio/apps/PurchaseRequests/resources/*",
      async (route) => {
        if (route.request().method() !== "DELETE") {
          await route.fallback();
          return;
        }
        await route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({
            title:
              "The resource has changed since this version. Read it again.",
          }),
        });
      },
    );
    await expect(deleteResource(page)).rejects.toThrow(/409/);
    expect(await readdir(path.join(copy, "events"))).toContain(
      "discarded.json",
    );

    // Without the route the same helper deletes for real. The reload clears the conflict alert of the refused delete.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.reload();
    await expect(page.getByTestId("studio-resource-details")).toHaveAttribute(
      "data-file",
      "events/discarded.json",
    );
    await deleteResource(page);
    expect(
      await readdir(path.join(copy, "events")).catch(() => []),
    ).not.toContain("discarded.json");
  });
});
