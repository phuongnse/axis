import { expect, type Locator, type Page } from "@playwright/test";
import { confirmDialog, waitForDialog } from "./dialogs";
import { pickOption, pickOptions } from "./select";
import { waitForOneOf } from "./states";
import { escapeRegExp, text, textPattern, type TextKey } from "./texts";

/** The keys of the tabs of a Studio editor, as the editor draws them. */
export type EditorTab =
  | "shell.studio.design"
  | "shell.studio.form"
  | "shell.studio.json"
  | "shell.studio.usedBy";

/** The keys of the row actions of an entity's fields, as the entity editor draws them. */
export type EntityFieldAction =
  | "shell.studio.entity.moveUp"
  | "shell.studio.entity.moveDown"
  | "shell.studio.entity.removeField";

/** The keys of the row actions of a process's steps, as the process editor draws them. */
export type ProcessStepAction =
  | "shell.studio.process.moveUp"
  | "shell.studio.process.moveDown"
  | "shell.studio.delete";

/** The keys of the row actions of a page's widgets, as the page editor draws them. */
export type WidgetRowAction =
  | "shell.studio.page.moveUp"
  | "shell.studio.page.moveDown"
  | "shell.studio.delete";

/** The keys of the buttons of the "Leave without saving?" dialog. */
export type LeaveAnswer =
  "shell.studio.leave.stay" | "shell.studio.leave.leave";

/** The keys of the options of a field's "Value comes from" group, as the field drawer draws them. */
export type ValueSource =
  | "shell.studio.field.entity.fields.valueSource.entered"
  | "shell.studio.field.entity.fields.valueSource.computed"
  | "shell.studio.field.entity.fields.valueSource.sequence"
  | "shell.studio.field.entity.fields.valueSource.creator"
  | "shell.studio.field.entity.fields.valueSource.matched";

/**
 * Opens the Problems panel from the band's problems button, unless it is open, and returns the panel. The button
 * shows only while the application has a problem, so this waits for one.
 */
export async function openProblems(page: Page): Promise<Locator> {
  const button = page.getByTestId("studio-problems");
  await expect(button).toBeVisible();
  if ((await button.getAttribute("aria-expanded")) !== "true") {
    await button.click();
  }
  const panel = page.getByTestId("studio-diagnostics");
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * Like `openProblems`, but without waiting for a problem. It waits for the Studio band, then retries until the Problems
 * panel is open. When the band has no problems button, the wait ends at once, so a problem that is not drawn yet is
 * missed. Callers must first wait for the save or the validation that draws the problems. Test the returned panel with
 * `filter` and `toHaveCount`, as it is absent when there are no problems. See docs/testing.md#rules-for-tests.
 */
export async function openProblemsIfAny(page: Page): Promise<Locator> {
  await expect(page.getByTestId("studio-band")).toBeVisible();
  const button = page.getByTestId("studio-problems");
  const panel = page.getByTestId("studio-diagnostics");
  await expect(async () => {
    if ((await button.count()) === 0) {
      return;
    }
    if ((await button.getAttribute("aria-expanded")) !== "true") {
      await button.click({ timeout: 2_000 });
    }
    await expect(panel).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
  return panel;
}

/** The sidebar entry of a kind. Its address ends in `&kind=<kind>`, so it is found by that and not by its label. */
function kindEntry(page: Page, kind: string) {
  return page
    .getByRole("navigation", {
      name: text("shell.navigation.menu"),
      exact: true,
    })
    .locator(`a[href$="&kind=${kind}"]`);
}

/** Opens a kind's list from its entry in the sidebar, and waits until the address shows the kind. */
export async function openKind(page: Page, kind: string) {
  await kindEntry(page, kind).click();
  await expect(page).toHaveURL(new RegExp(`[?&]kind=${kind}(&|$)`));
}

/**
 * Opens a module resource from its kind's list. The row is found by its module's tag, `module` being the module's
 * label as the tag shows it, and the link by the resource's shown name, `name`, so a row of the application's own with
 * the same name is not picked.
 */
export async function openModuleResource(
  page: Page,
  kind: string,
  module: string,
  name: string,
) {
  await page
    .getByTestId(`studio-group-${kind}`)
    .getByRole("row")
    .filter({ has: page.getByText(module, { exact: true }) })
    .getByRole("link", { name, exact: true })
    .click();
}

/** The key of the singular name of each kind, as the New resource dialog lists it. */
const kindKeys: Record<string, TextKey> = {
  entity: "shell.studio.nav.kindOne.entity",
  seed: "shell.studio.nav.kindOne.seed",
  sequence: "shell.studio.nav.kindOne.sequence",
  dataSource: "shell.studio.nav.kindOne.dataSource",
  migration: "shell.studio.nav.kindOne.migration",
  site: "shell.studio.nav.kindOne.site",
  page: "shell.studio.nav.kindOne.page",
  form: "shell.studio.nav.kindOne.form",
  process: "shell.studio.nav.kindOne.process",
  rule: "shell.studio.nav.kindOne.rule",
  event: "shell.studio.nav.kindOne.event",
  trigger: "shell.studio.nav.kindOne.trigger",
  role: "shell.studio.nav.kindOne.role",
  policy: "shell.studio.nav.kindOne.policy",
  identityProvider: "shell.studio.nav.kindOne.identityProvider",
  connector: "shell.studio.nav.kindOne.connector",
  endpoint: "shell.studio.nav.kindOne.endpoint",
  webhook: "shell.studio.nav.kindOne.webhook",
  text: "shell.studio.nav.kindOne.text",
  scenario: "shell.studio.nav.kindOne.scenario",
};

/**
 * Creates a resource of the kind `kind` through the New resource dialog. It returns once the dialog is gone, the
 * address holds the new resource, and the kind's entry in the sidebar is marked. `value` is typed into the dialog.
 */
export async function createResource(page: Page, kind: string, value: string) {
  await page
    .getByRole("button", {
      name: text("shell.studio.newResource.button"),
      exact: true,
    })
    .click();
  const dialog = await waitForDialog(
    page,
    text("shell.studio.newResource.title"),
  );
  await pickOption(
    dialog.getByRole("combobox", {
      name: text("shell.studio.newResource.kind"),
      exact: true,
    }),
    kindKeys[kind] ? text(kindKeys[kind]) : kind,
  );
  const nameKey = text(
    kind === "text"
      ? "shell.studio.newResource.locale"
      : "shell.studio.newResource.name",
  );
  await dialog.getByRole("textbox", { name: nameKey, exact: true }).fill(value);
  const create = dialog.getByRole("button", {
    name: text("shell.studio.newResource.create"),
    exact: true,
  });
  await expect(create).toBeEnabled();
  await create.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/[?&]resource=/);
  await expect(kindEntry(page, kind)).toHaveAttribute("aria-current", "page");
}

/**
 * Deletes the open resource: it clicks Delete… on the page heading and confirms the dialog. It returns once the server has
 * answered 200 and Studio has left the resource. Any other answer fails with its status and text, so a refused delete
 * shows at the delete and not in a later check of the folder.
 */
export async function deleteResource(page: Page) {
  const answer = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      /\/api\/studio\/apps\/[^/]+\/resources\/[^/]+$/.test(
        new URL(response.url()).pathname,
      ),
    { timeout: 60_000 },
  );
  // The answer promise is attached to a handler now, so it never rejects unhandled when the dialog step throws first.
  answer.catch(() => {});
  await page
    .getByRole("button", {
      name: text("shell.studio.delete.button"),
      exact: true,
    })
    .click();
  await confirmDialog(page, text("shell.studio.delete"));
  const response = await answer;
  if (response.status() !== 200) {
    throw new Error(
      `The delete of ${new URL(response.url()).pathname} answered ${response.status()}: ${await response.text()}`,
    );
  }
  await expect(page).not.toHaveURL(/[?&]resource=/);
}

/**
 * Confirms the publish page that Publish… opened: it fills Label when `label` is given, chooses Publish once it is on and
 * returns once the page has gone back to where Publish… was opened. The status line follows the request there.
 */
export async function confirmPublish(page: Page, label?: string) {
  await expect(page).toHaveURL(/view=publish/);
  if (label !== undefined) {
    await page
      .getByRole("textbox", {
        name: text("shell.studio.publish.label"),
        exact: true,
      })
      .fill(label);
  }
  const publish = page.getByTestId("studio-publish-confirm");
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page).not.toHaveURL(/view=publish/);
}

/**
 * Opens the Releases page of the open application from the sidebar, where the release list is, and waits for the list.
 * Publish… keeps the page it is clicked on, so it must not be clicked before the Releases page has shown.
 */
export async function openReleases(page: Page) {
  await page
    .getByRole("navigation", {
      name: text("shell.navigation.menu"),
      exact: true,
    })
    .getByRole("link", { name: text("shell.studio.releases"), exact: true })
    .click();
  await expect(page.getByTestId("studio-releases")).toBeVisible();
}

/** Opens the New application… dialog from the application row of the sidebar, on a page that has an application open. */
export async function openNewApplication(page: Page) {
  await page.getByTestId("studio-application-row").click();
  await page
    .getByRole("menuitem", {
      name: text("shell.studio.newApplication.button"),
      exact: true,
    })
    .click();
}

/**
 * Fills the open New application dialog with `name`, picks the template whose title starts with `template` when one is
 * given, clicks Create and returns the dialog. The Start from list loads after the dialog opens and makes it taller,
 * which moves Create, and a click during that move is lost. So Create is clicked only once the list shows Blank and
 * every template the server lists. See docs/testing.md#rules-for-tests.
 */
export async function createInNewApplicationDialog(
  page: Page,
  name: string,
  template?: string,
): Promise<Locator> {
  const dialog = await waitForDialog(page);
  await dialog
    .getByRole("textbox", { name: text("shell.studio.newApplication.name"), exact: true })
    .fill(name);
  const offered = await page.evaluate(
    async () =>
      ((await (await fetch("/api/studio/templates")).json()) as { items: unknown[] }).items.length,
  );
  await expect(
    dialog
      .getByRole("radiogroup", { name: text("shell.studio.newApplication.template"), exact: true })
      .getByRole("radio"),
  ).toHaveCount(offered + 1);
  await page.evaluate(() => document.fonts.ready);
  if (template !== undefined) {
    await dialog.getByRole("radio", { name: new RegExp(`^${escapeRegExp(template)}`) }).click();
  }
  await dialog
    .getByRole("button", { name: text("shell.studio.newApplication.create"), exact: true })
    .click();
  return dialog;
}

/**
 * Selects a tab of the open resource and waits until it is selected. It clicks again when the click did not select the
 * tab. The layout can shift just before or during the click, as the web font arrives or as the release history above
 * the editor loads, and a click that lands during the shift can miss.
 */
export async function openTab(page: Page, key: EditorTab) {
  const tab = page.getByRole("tab", { name: text(key), exact: true });
  await page.evaluate(() => document.fonts.ready);
  await expect(async () => {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true", {
      timeout: 2000,
    });
  }).toPass();
}

/**
 * The whole text of the JSON view. The editor draws only the lines near the window, so `textContent` can miss the rest
 * and `inputValue` does not work on it. This reads the document from CodeMirror's own view.
 */
export async function jsonViewText(json: Locator): Promise<string> {
  return json.evaluate((content) => {
    const tile = (
      content as unknown as {
        cmTile?: {
          root?: { view?: { state: { doc: { toString(): string } } } };
        };
      }
    ).cmTile;
    const view = tile?.root?.view;
    if (!view) {
      throw new Error("The JSON view has no CodeMirror view.");
    }
    return view.state.doc.toString();
  });
}

/**
 * Selects the Form tab of the open resource, then waits until no expression editor of the resource is loading or
 * checking. Under D65 and D66 a page or a form opens on its Design tab, so a spec that uses the fields of its Form tab
 * selects Form first. It does no harm when Form is selected.
 */
export async function openFormTab(page: Page) {
  await openTab(page, "shell.studio.form");
  await waitForExpressions(page);
}

/**
 * Waits until no expression editor of the open resource is loading or waiting for its check. A check's answer adds a
 * line under its editor and moves what is below, so a click during it can miss.
 */
export async function waitForExpressions(page: Page) {
  // A side panel is drawn outside the editor, so its expression editors are looked for in the panels too.
  await expect(
    page.locator(
      '[data-testid="studio-editor"] [aria-busy="true"], [role="dialog"] [aria-busy="true"], [data-testid="studio-field-panel"] [aria-busy="true"], [data-testid="studio-item-panel"] [aria-busy="true"]',
    ),
  ).toHaveCount(0);
}

/**
 * The side panel of the open field, found by its test id, as its name is the field's name in the draft and changes when
 * Done puts a rename.
 */
function fieldDrawer(page: Page): Locator {
  return page.getByTestId("studio-field-panel");
}

/** Waits until the side panel named `name` shows in the shell's right column. */
async function waitForFieldPanel(page: Page, name: string) {
  await expect(
    page.getByRole("complementary", { name, exact: true }),
  ).toBeVisible();
}

/**
 * Finishes the field panel of the open entity, when one is open, and waits until it is gone. Done puts the field's held
 * edits into the draft, so every step that reads the draft, saves or opens another field comes after it. A new field's
 * panel has Add field in place of Done, and it refuses a field with no label or a bad name, so a journey types both
 * first. A read-only panel has no Done, so it is closed by Close, see docs/reference/entity-designer.md#field-drawer.
 */
export async function doneEntityField(page: Page) {
  const drawer = page.getByTestId("studio-field-drawer");
  await expect(async () => {
    if (await drawer.isVisible()) {
      const done = fieldDrawer(page).getByRole("button", {
        name: text("shell.sidePanel.done"),
        exact: true,
      });
      const add = fieldDrawer(page).getByRole("button", {
        name: text("shell.studio.entity.addField"),
        exact: true,
      });
      const close = fieldDrawer(page).getByRole("button", {
        name: text("shell.sidePanel.close"),
        exact: true,
      });
      const button = (await done.count()) > 0 ? done : (await add.count()) > 0 ? add : close;
      await button.click({ timeout: 2_000 });
    }
    await expect(drawer).toBeHidden({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
}

/**
 * Makes field `index` of the open entity ready to edit: it closes an open field, clicks the name in the field's row and
 * returns the field drawer's dialog once it has opened, named by the field's name.
 */
export async function openEntityField(
  page: Page,
  index: number,
): Promise<Locator> {
  await doneEntityField(page);
  const link = page
    .getByTestId(`studio-field-/fields/${index}`)
    .locator("[data-field-name]")
    .locator("a, button")
    .first();
  const name = (await link.textContent())!.trim();
  await link.click();
  await waitForFieldPanel(page, name);
  return fieldDrawer(page);
}

/**
 * Opens field `name` of the open entity by its address: it loads the page again with `field=<name>` added, as a shared
 * link or a reload does, and returns the field drawer's dialog once it has opened. Loading the page again drops any
 * draft, so this is only for a page with no draft, see docs/reference/studio.md#route-and-address.
 */
export async function openEntityFieldByAddress(
  page: Page,
  name: string,
): Promise<Locator> {
  const url = new URL(page.url());
  url.searchParams.set("field", name);
  await page.goto(url.toString());
  await waitForFieldPanel(page, name);
  return fieldDrawer(page);
}

/**
 * Moves from the open entity to the kind `kind` by its sidebar entry and answers "Leave without saving?" with `answer`, the
 * key of the Stay or Leave button. The open field's drawer is closed first, because `confirmDialog` needs a single dialog.
 * Stay keeps the address on the entity with its draft, and Leave moves to the kind's list, see
 * docs/reference/studio.md#editor.
 */
export async function answerLeave(
  page: Page,
  kind: string,
  answer: LeaveAnswer,
) {
  await doneEntityField(page);
  await kindEntry(page, kind).click();
  await waitForDialog(page, text("shell.studio.leave.title"));
  await confirmDialog(page, text(answer));
  const onKind = new RegExp(`[?&]kind=${kind}(&|$)`);
  if (answer === "shell.studio.leave.stay") {
    await expect(page).not.toHaveURL(onKind);
  } else {
    await expect(page).toHaveURL(onKind);
  }
}

/**
 * Clicks Add field on the Fields table's toolbar of the open entity, never the one in a new field's panel, and waits for
 * the New field panel, which has no row yet. The field reaches the table when the journey types its label and name and
 * `doneEntityField` clicks the panel's Add field, and its inputs have the test ids of row `index`, the row it will take.
 * It finishes an open field first, because a panel could cover the button.
 */
export async function addEntityField(
  page: Page,
  index: number,
): Promise<Locator> {
  await doneEntityField(page);
  await page
    .getByTestId("studio-field-/fields")
    .getByRole("button", {
      name: text("shell.studio.entity.addField"),
      exact: true,
    })
    .click();
  await waitForFieldPanel(page, text("shell.studio.entity.newField"));
  await expect(
    page.getByTestId(`studio-field-/fields/${index}/label`),
  ).toBeVisible();
  return fieldDrawer(page);
}

/**
 * Opens the group Search and privacy of the open field panel, which starts folded, and waits until it shows as open, see
 * docs/reference/entity-designer.md#the-drawer-and-its-groups.
 */
export async function openSearchPrivacy(page: Page) {
  const title = text("shell.studio.field.entity.fields.group.searchPrivacy");
  await fieldDrawer(page)
    .getByRole("button", {
      name: text("shell.section.show", { title }),
      exact: true,
    })
    .click();
  await expect(
    fieldDrawer(page).getByRole("button", {
      name: text("shell.section.hide", { title }),
      exact: true,
    }),
  ).toBeVisible();
}

/** The types of the Type list that a journey picks, by the name in `shell.studio.entity.type.<type>`. */
export type EntityFieldType =
  | "text"
  | "integer"
  | "decimal"
  | "money"
  | "boolean"
  | "date"
  | "date-time"
  | "enum"
  | "person"
  | "reference"
  | "references"
  | "child-collection"
  | "file";

/**
 * Picks the type of field `index` in the open field panel's Type list, by the type's name in words, such as Whole number
 * for `integer`, see docs/reference/entity-designer.md#settings.
 */
export async function pickEntityFieldType(
  page: Page,
  index: number,
  type: EntityFieldType,
) {
  await pickOption(
    page
      .getByTestId(`studio-field-/fields/${index}/type`)
      .getByRole("combobox"),
    text(`shell.studio.entity.type.${type}`),
  );
}

/**
 * Chooses where the open field's value comes from, by the key of its option in the drawer's Value group, such as
 * `shell.studio.field.entity.fields.valueSource.sequence`, and waits until the choice shows as made, see
 * docs/reference/entity-designer.md#settings. The field's other ways and the settings of an entered value go with the
 * choice. The Default editor above the options can still grow while it checks, which moves the options, so each try
 * waits for the editors first and a click that missed is made again, see docs/testing.md#rules-for-tests.
 */
export async function chooseValueSource(page: Page, way: ValueSource) {
  const radio = fieldDrawer(page).getByRole("radio", {
    name: new RegExp(`^${escapeRegExp(text(way))}`),
  });
  await expect(async () => {
    await waitForExpressions(page);
    await radio.check({ timeout: 2_000 });
    await expect(radio).toBeChecked({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * Clicks the row action of field `index` of the open entity whose key is `action`, such as Move up, Move down or Delete,
 * as the entity editor's icon button of that row. It closes an open field first. It presses Enter on the button instead
 * of clicking it: the row's expression checks finish after the row draws, add lines and move it, so a click can miss the
 * button. The fields after a removed one move up an index.
 */
export async function entityFieldAction(
  page: Page,
  index: number,
  action: EntityFieldAction,
) {
  await doneEntityField(page);
  await page
    .getByTestId(`studio-field-/fields/${index}`)
    .getByRole("button", { name: text(action), exact: true })
    .press("Enter");
}

/** The keys of the row actions of an entity's indexes, as the entity editor draws them. */
export type EntityIndexAction =
  | "shell.studio.entity.moveUp"
  | "shell.studio.entity.moveDown"
  | "shell.studio.entity.removeIndex";

/** The panel of an index of the open entity, see docs/reference/entity-designer.md#indexes. */
export function entityIndexPanel(page: Page): Locator {
  return page.getByTestId("studio-index-panel");
}

/**
 * Clicks Add index on the Indexes heading row, and returns the panel of the new index, which has the focus in its
 * Name. It finishes an open field first, because its panel could cover the button.
 */
export async function openNewEntityIndex(page: Page): Promise<Locator> {
  await doneEntityField(page);
  await page
    .getByTestId("studio-section-indexes")
    .getByRole("button", { name: text("shell.studio.entity.addIndex"), exact: true })
    .click();
  const panel = entityIndexPanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/** Types the name of the index that `panel` holds. */
export async function nameEntityIndex(panel: Locator, name: string) {
  await panel
    .getByRole("textbox", { name: text("shell.studio.field.entity.indexes.name"), exact: true })
    .fill(name);
}

/**
 * Adds an index to the open entity through its panel: Add index on the Indexes heading row, then the name, the fields in order, the
 * Unique choice and the panel's own Add index, which closes the panel once the index is in the draft.
 */
export async function addEntityIndex(
  page: Page,
  name: string,
  fields: string[],
  unique = false,
) {
  const panel = await openNewEntityIndex(page);
  await nameEntityIndex(panel, name);
  await pickOptions(panel.getByRole("combobox", { name: text("shell.studio.field.entity.indexes.fields"), exact: true }), fields);
  if (unique) {
    await panel
      .getByRole("checkbox", { name: text("shell.studio.field.entity.indexes.unique"), exact: true })
      .check();
  }
  await panel
    .getByRole("button", { name: text("shell.studio.entity.addIndex"), exact: true })
    .click();
  await expect(panel).toBeHidden();
}

/** Opens the panel of the index that `name` links to, in the Indexes table of the open entity. */
export async function openEntityIndex(page: Page, name: string): Promise<Locator> {
  await page
    .getByTestId("studio-section-indexes")
    .getByRole("link", { name, exact: true })
    .click();
  const panel = entityIndexPanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/** Clicks the row action of the index named `name` of the open entity, such as Move up or Delete, as its icon button. */
export async function entityIndexAction(
  page: Page,
  name: string,
  action: EntityIndexAction,
) {
  await page
    .getByTestId("studio-section-indexes")
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name, exact: true }) })
    .getByRole("button", { name: text(action), exact: true })
    .click();
}

/**
 * Clicks the row action of the process step at `index` whose key is `action`, such as Move up or Delete, as the icon
 * buttons of that step, on the Form tab or in the Design tab's step panel. `timeout` limits each wait, for a caller that
 * retries the action inside `toPass`.
 */
export async function processStepAction(
  page: Page,
  index: number,
  action: ProcessStepAction,
  { timeout }: { timeout?: number } = {},
) {
  await page
    .getByTestId(`studio-step-actions-${index}`)
    .getByRole("button", { name: text(action), exact: true })
    .click({ timeout });
}

/**
 * Clicks the row action of the widget row at `pointer` in `scope` whose key is `action`, such as Move up or Delete, as
 * the icon buttons of that row in a page's design panel. Each row shows its three buttons, so no menu opens first.
 */
export async function widgetRowAction(
  scope: Locator,
  pointer: string,
  action: WidgetRowAction,
) {
  await scope
    .getByTestId(`studio-widget-row-${pointer}`)
    .getByRole("button", { name: text(action), exact: true })
    .click();
}

/**
 * Clicks Save and waits for the save to finish. A save waits for the Studio write lock, which can take up to 10 seconds,
 * and the server then compiles the application, so this waits up to 30 seconds. A save error or a conflict fails at once
 * with the alert's text. It closes an open field first, so the save is not made from inside one.
 */
export async function saveResource(page: Page) {
  await doneEntityField(page);
  // An earlier save's notice goes after three seconds, so the wait below is for this save.
  await expect(page.getByTestId("studio-saved")).toBeHidden();
  await page
    .getByRole("button", { name: text("shell.studio.save"), exact: true })
    .click();
  // A failure is listed before Saved, so it wins when both show.
  const states = {
    error: page.getByTestId("studio-save-error"),
    conflict: page.getByTestId("studio-conflict"),
    saved: page.getByTestId("studio-saved"),
  };
  const state = await waitForOneOf(states, { timeout: 30_000 });
  if (state !== "saved") {
    throw new Error(`The save failed: ${await states[state].textContent()}`);
  }
}

/** The side panel of an item of a list of objects, found by its test id, as its title names the list's item. */
function itemPanel(page: Page): Locator {
  return page.getByTestId("studio-item-panel");
}

/**
 * Opens the side panel that adds an item to a list of objects, by the list's Add…, such as Add module…, on the list's
 * title row, and returns the panel. `list` is the list's JSON Pointer. The fields of the new item sit at the pointer
 * after the last row.
 */
export async function addListItem(page: Page, list: string): Promise<Locator> {
  await page
    .getByTestId(`studio-field-${list}`)
    .getByRole("button", { name: textPattern("shell.studio.list.add") })
    .click();
  const panel = itemPanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * Opens the side panel of row `index` of a list of objects, which counts from 0, by the link in the row's first cell,
 * and returns the panel.
 */
export async function openListItem(
  page: Page,
  list: string,
  index: number,
): Promise<Locator> {
  const row = page
    .getByTestId(`studio-field-${list}`)
    .getByRole("row")
    .nth(index + 1);
  await row.getByRole("cell").first().getByRole("link").first().click();
  const panel = itemPanel(page);
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * Clicks the main action of the open item panel, Done or Add for a new item, which writes the item and closes the
 * panel.
 */
export async function doneListItem(page: Page) {
  await itemPanel(page)
    .getByTestId("studio-item-panel-actions")
    .getByRole("button")
    .last()
    .click();
  await expect(itemPanel(page)).toBeHidden();
}

/** Clicks Add row in the open item panel, for the nested list at `list`, a JSON Pointer. */
export async function addListRow(page: Page, list: string) {
  await page
    .getByTestId(`studio-field-${list}`)
    .getByRole("button", {
      name: text("shell.studio.list.addRow"),
      exact: true,
    })
    .click();
}

/** Clicks Add row in `scope`, which adds a mapping row, once the expression editors are still. */
export async function addMapping(scope: Locator) {
  await waitForExpressions(scope.page());
  await scope
    .getByRole("button", {
      name: text("shell.studio.process.addMapping"),
      exact: true,
    })
    .click();
}

/**
 * Types the texts of a label, one per locale, in its Translations… dialog, and keeps the key that Studio makes for it.
 * The label editor makes the key when Done keeps the texts. An editor that was replaced starts again from the draft,
 * so the texts are typed again until the box in the author's language shows its text.
 */
export async function writeLabel(
  scope: Page | Locator,
  field: string,
  texts: Record<string, string>,
) {
  const page = "goto" in scope ? scope : scope.page();
  const label = scope.getByTestId(field).getByTestId("studio-label");
  const languages = new Intl.DisplayNames(["en"], { type: "language" });
  await expect(async () => {
    // A label can sit in an item panel, such as a form's section title, so only a leftover Translations is closed.
    const leftover = page.getByRole("dialog", {
      name: text("shell.studio.label.translationsTitle"),
      exact: true,
    });
    if ((await leftover.count()) > 0) {
      await page.keyboard.press("Escape");
      await expect(leftover).toHaveCount(0, { timeout: 2_000 });
    }
    await label
      .getByRole("button", {
        name: text("shell.studio.label.translations"),
        exact: true,
      })
      .click();
    const dialog = await waitForDialog(
      page,
      text("shell.studio.label.translationsTitle"),
    );
    for (const [locale, text] of Object.entries(texts)) {
      const box = dialog.getByRole("textbox", {
        name: languages.of(locale),
        exact: true,
      });
      await box.fill(text);
      await expect(box).toHaveValue(text, { timeout: 2_000 });
    }
    await dialog
      .getByRole("button", {
        name: text("shell.studio.label.done"),
        exact: true,
      })
      .click();
    await expect(dialog).toHaveCount(0, { timeout: 2_000 });
    if (texts.en !== undefined) {
      await expect(
        label.getByRole("textbox", { name: languages.of("en"), exact: true }),
      ).toHaveValue(texts.en, {
        timeout: 2_000,
      });
    }
  }).toPass({ timeout: 20_000 });
}

export async function grantIn(
  page: Page,
  role: string,
  kind: string,
  target: string,
  grants: { actions: string[]; filter?: string; fields?: string[] }[],
) {
  const cell = page.getByTestId(`studio-matrix-cell-${role}-${kind}-${target}`);
  await cell.click();
  for (const [index, grant] of grants.entries()) {
    await page
      .getByRole("button", {
        name: text("shell.studio.matrix.addGrant"),
        exact: true,
      })
      .click();
    const own = page.getByTestId("studio-matrix-own-grant").nth(index);
    for (const action of grant.actions) {
      // The matrix ticks the box a moment after the click, which check() would report as no change.
      const box = own
        .getByTestId("studio-matrix-actions")
        .getByRole("checkbox", { name: action, exact: true });
      await box.click();
      await expect(box).toBeChecked();
    }
    if (grant.filter !== undefined) {
      await expect(own.locator(".cm-editor")).toBeVisible();
      const filter = own.getByRole("textbox", {
        name: text("shell.studio.field.policy.grants.filter"),
        exact: true,
      });
      await filter.fill(grant.filter);
    }
    if (grant.fields !== undefined) {
      await pickOptions(own.getByRole("combobox"), grant.fields);
    }
  }
  await page
    .getByTestId("studio-matrix-own-grants")
    .getByRole("button", {
      name: text("shell.studio.matrix.save"),
      exact: true,
    })
    .click();
  await expect(page.getByTestId("studio-matrix-saved")).toBeVisible();
  // The matrix loads again after a save. A cell clicked before that could lose its new draft.
  for (const action of grants.flatMap((grant) => grant.actions)) {
    await expect(cell).toContainText(action);
  }
}
