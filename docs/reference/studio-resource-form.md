# Studio resource form

This page describes the form that edits one Studio resource: its sections and fields, its labels and
lists, the controls that choose what Axis knows, what uses the resource, its save bar and its JSON view. The form is the standard for every resource without a designer of its own: the
application, role, policy, rule, event, trigger, sequence, data source, migration and webhook. The
schema part of the editors that have a designer follows it too. How Studio is laid out around the form
is in [Studio workspace](studio-workspace.md), and what each editor and designer does is in
[Studio](studio.md) and [Studio editors by kind](studio-editors-by-kind.md).

## Sections

The form puts a resource's root properties in sections, so that an author reads them in groups that
each say what they hold. Each section is a part with no panel, with its
heading in `sectionHeading` and a line that says what it holds. The sections sit one above another, with a rule
before every one but the first, as [layout](shell.md#layout) says. The application's
Settings, for example, has General (name, title, description and time zone), Modules, Packages and File
storage. Its [auto-accept switch](ai-authoring-in-studio.md#auto-accept) is the last part, after File storage,
with no heading. A property that no section names goes to a last section with no heading.

- **One field in a section.** A section that holds one field names it in its heading, so the field has
  no label of its own. A section that holds one object shows the object's fields itself.
- **One list in a section.** A section that holds one list of objects puts the list's Add… on the
  section's heading, as [lists of objects](#lists-of-objects) says.
- **One rhythm.** There is `spacing-md` on each side of the rule.
- **One shared part.** The section is `SectionPart`, in `SectionParts`, one shared part that the generic form
  draws and the typed editors draw too.
- **Blocks below the generic form.** A typed editor's block below the generic form is a part of the same list, with
  a rule before it. A seed's records, an endpoint's values and event, a site's sign-in providers and a form's steps
  are such parts. Each is headed with its field's title and help, and the auto-accept switch is a part with no heading.
- **Used by the generic form, most editors and the Overview.** The generic form, the seed, page, process, connector,
  identity provider, entity designer and scenario editors and the Studio Overview draw their sections through it.
  A module data source, rule, trigger, sequence, event, seed or entity draws the same parts, under its Customized tag and Reset all.
- **Add… in the heading of a list that is not a table**. An endpoint's values, a site's sign-in providers and a
  form's steps are not tables, so their Add… sits on the right of their heading, see [buttons](actions-and-controls.md#buttons).
- **A seed's records**. The records grid is a table, so its Add record sits on the table's toolbar
  in the main role, see [tables](tables.md#tables).
- **Every Studio form is built from it.** The entity designer draws its sections through it too.

## Fields

- **Named in words.** Every field is named in words. Its label and its optional help
  are the texts `shell.studio.field.<kind>.<path>` and `shell.studio.field.<kind>.<path>.help`, drawn as
  the form widget draws them: the label in medium `textMuted`, and the help in small `textMuted` between
  the label and the input. Every field has its help, see
  [platform field help](frontend.md#platform-field-help). A property's raw name, such as `textKey`, never
  shows. The `<path>` is the property names from the root joined by dots, with list indices and map keys
  left out, so every item of a list shares one label. An input that sets no property of its own, such as
  the step a section is on, takes a path that names it, beside the properties of its item. A structure
  that nests itself, such as a connector input's fields or a page's widgets, takes the path of its first
  level at every depth.
- **Drawn through the platform's field.** A field that holds one input is drawn through `AxisField`, and
  an object, a label, a list or a map through `AxisFieldGroup`, as
  [fields](actions-and-controls.md#fields) says. The label names the input and the help describes it.
- **The file's identity is hidden.** `id`, `kind` and `formatVersion` are not shown, while `name` is.
  A module's `name` stays read-only, as [customization layers](customization-layers.md#in-studio) says.
- **A group's fields sit in.** They sit in from the group's label, behind a rule in `borderSubtle`, so they
  read as its fields and not as its peers.

## Labels

A label is one text box in the author's language, or in the application's first language when the
label lacks that one. A box for each language would grow with every language, so the others are a step
away instead.

- **Translations….** The translate icon sits inside the box at its end, so the box keeps the width and
  height of every field. It opens every language of the label in a medium dialog, where Done keeps the
  texts and Cancel puts them back. The text resources' table translates many labels at once.
- **A short text is one line.** A label, a title, a notification's subject and a field's help stay one line
  high, also in the entity designer's 320 px side panel.
- **A text of a sentence or more grows**. A description, a notification's body and a
  validation's message are text areas that grow from three lines to ten with their text, in the form and in
  Translations. The Translations button sits inside the box's top end corner. While the application's names
  load, such a label shows a disabled box three lines tall.
- **Each language is a field**. Translations shows each language as a field, labelled by
  the language's name in the author's language, such as "Vietnamese" for an English author and "Tiếng Việt"
  for a Vietnamese one. Its help reads "The text shown when the application is in {language}." /
  "Văn bản hiển thị khi ứng dụng dùng {language}." Fields sit `spacing-lg` apart, have no placeholder, as
  [UI writing](ui-writing.md#kinds-of-text) says, and grow as the box does.
- **The box's language first**. Translations lists the language the box shows first, then
  the application's other languages in their order.
- **Not translated**. Once the box's language has words and any language of the application
  lacks them, a muted help line under the box says "Not translated into every language" / "Chưa dịch đủ các
  ngôn ngữ". `FieldHelp` draws it. The line names and counts no language, so it stays one short line, and
  Translations shows which boxes are empty. An empty optional text, such as a help, says nothing.
- **The key is Studio's own.** Studio makes it from the resource and the path, and never shows it.
- **One Save.** The texts are part of the resource's one Save and its history, so Undo steps through a
  label's texts too. Save writes the label's texts first, so a resource never names a key with no text.

## Lists of objects

A list of objects is a table with one column per property, named by its field text. A list of plain
values and a map with marked keys are rows of inputs, with no box round a row, and spacing sets the
rows apart. Add, or Add row in an item's panel, of a list of plain values or a map sits on the list's title row, see
[buttons](actions-and-controls.md#buttons). Each row's Remove is its row action, see
[tables](tables.md#tables). A field in `readOnlyNames` shows none of them.

- **Where the Add sits.** A list of objects is a small table, so its Add… sits on the right of the heading row of the
  section or field group that holds it, in the main role, through `HeadingAction`. Outside any such heading, and inside
  the item panel, the Add… stays on the table's toolbar, see [tables](tables.md#tables).

- **A cell shows content, never a bare count.** A cell shows the value, Yes or No, a label's text, a
  nested list's items one to a line, or a map's entries as `key: value`. A label shows its text in the
  author's language, else in `en`, as [one language rule](studio.md#label-texts) says.
- **Columns.** A column that would be empty on every row, such as Connectors when no module has any, is
  left out, while the opened item shows every field. A column of a boolean, a number or a choice is as wide as
  its content, as [tables](tables.md#tables) says.
- **Add… and the row.** Add…, such as Add module…, is the list's main action. The first cell is a link to
  `&item=<pointer>`, such as `&item=/modules/0`, which opens the item in the side panel. Each row keeps Remove alone,
  as an icon, see [undo rather than confirm](actions-and-controls.md#undo-rather-than-confirm).
- **The panel edits a copy.** The item opens in the side panel, titled by the verb that opened it: "Add
  module", because it adds an installed module and creates none, or "Edit module". The item's name comes from the text
  `shell.studio.item.<kind>.<path>`, which every list of objects in a kind with field texts has. A list without one
  reads "item", as in Add item…. The panel's fields are the item's fields at their real pointers. Done, or Add for a
  new item, writes the copy to the list as one step to undo, and Cancel sits beside it in the panel's bar. A click on
  Done with a required field empty marks each such field in error, shows what to fill in under it and focuses the
  first, as [fields](actions-and-controls.md#fields) says, and the panel stays open. Cancel and Close leave the list as
  it was, and ask first when the copy holds an edit, as [a part of the page in the side panel](shell.md#layout) says,
  so Add… adds no row until the panel's Add. A new item has no address. Inside the panel a nested list is rows of inputs with Add row on its title row,
  because the panel never opens another.
- **Labels in the panel.** The texts typed in a label's boxes in the panel are held with the copy. Done
  writes them with the item, in the same step to undo, and Cancel drops them, so the label's texts stay as they were.
- **Layer marks.** In a module's resource, a row that the [customization layer](customization-layers.md#in-studio)
  added or changed shows its tag in the first cell, and the rows the layer removed show below the table.
- **A known kind's label.** A value of a known kind shows its label, such as a module
  or a package by the label of its manifest.
- **A module's roles.** A module's roles are one line for each slot, such as "Budget
  approver: department-manager", which names the application's role, and a slot that no role plays reads "Not mapped".
- **Not mapped is a status**. A slot that no role plays shows Not mapped as a `StatusTag` in `attention`.
- **A module's relaxed points.** A module's relaxed points show as
  [relaxed points in Settings](#relaxed-points-in-settings) says.
- **A version range's column.** A version range is as wide as its content.

## Controls that know what they hold

A field whose values Axis knows is chosen, never typed, so an author cannot name what does not exist.

| Field             | Control                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Module or package | Chosen from those installed, by label, from [`GET /api/studio/catalog`](#studio-api). Choosing one fills an empty version range with its newest version, as `^1.2.0`. A chosen module with no roles or connectors says so.                                                                                                                                                                              |
| A module's slots  | The module's role and connector maps are one field for each slot of the chosen module: the slot's label above a select of the application's roles or connectors.                                                                                                                                                                                                                                        |
| Version range     | Two selects, because a range has three forms. Version lists the installed versions, newest first, as "1.2.0 (newest)". Updates reads "Compatible updates (1.x)" for `^`, the default, "Fixes only (1.2.x)" for `~` and "This version only" for an exact version.                                                                                                                                        |
| Time zone         | A searchable select of the time zones the server knows, from the catalog, so every choice passes `AXC0277`. Each reads as "(UTC+07:00) Asia/Ho Chi Minh", by offset then id. Cleared, the application's dates are UTC. A schedule trigger's time zone is the same control.                                                                                                                              |
| Binding           | Chosen from the names of the kind the place needs, from [`GET /api/studio/bindings`](#studio-api): the application's file storage, a webhook's URL and secret, and a connector's base URL, token URL and secrets. File storage also offers "The database, with no binding", which clears the whole entry. A binding name the tenant lacks stays shown, with a line that says activation will refuse it. |

The file keeps a version range as written, and a table shows it in words, as "1.2.0 and later 1.x" or
"1.2.0 only". A version that is no longer installed stays shown, with a line in `warningText` that says
to choose an installed one.

## Relaxed points in Settings

The Modules table's Relaxed points cell lists each of a module's relaxed points in two lines, from
[`GET .../relaxed`](#studio-api): its name as a link to it on its contract's page, then its reason. Its
kind is left to the contract's page, to keep the cell short. The Modules section's line says that a point
is relaxed or undone on its contract's page. A relax is a decision that needs the point's context, which
the [contract page](module-contracts.md#in-studio) shows, so Add module and Edit module hold only Module,
Version, Roles and Connectors, as [a panel holds only what it edits](actions-and-controls.md#opening-things).

## Used by

What uses a resource is a tab of its own, Used by, beside Design, Form and JSON, opened when it is needed,
before a rename or a delete. A kind nothing can use, the application, has no such tab. What a resource uses
is shown by its own editor, and deleting it breaks nothing it uses, so it has no list of its own, see
[D141](../decisions/d141-the-reference-index-and-what-uses-a-resource.md). Changing the editor's tab clears every
table's search, filter, sort, page and page size from the address, so one tab's view never filters another's table.

- **One part**. The tab holds one part, Used by, with its line, and the table sits in it.

The tab is the [standard table](tables.md#tables), flat, with search and Filter on each column: Name as
text, and Kind and How it is used as choices of those in the rows:

1. Name: the other resource by its label, as the link that opens it at the path of the reference.
2. Kind, as wide as its content.
3. How it is used, in words, such as "A field refers to it", with one text for each relation of the compiler.

- **Columns and pager.** The table also has Columns, which hides and orders its three columns, and a
  pager with a page size.

No file, path or relation code shows. Name and Kind sort from their headers, Kind in the sidebar's order, and
search looks in the name. Until a person sorts, the rows are by kind in the sidebar's order, then by name. The
same resource used the same way shows once. With none, the table
says so.

## Save bar

The save bar holds what acts on the whole draft. While there is something to save, it stays in view in the shell's
[bar slot](shell.md#layout). With nothing to save it is not drawn. At narrow width the bar's actions wrap, as an
[action row](actions-and-controls.md#buttons) with one action to fold does, so Discard stays a button beside Save.

- **Actions alone.** The bar shows only actions, with no status text. Undo and Redo sit on the
  left, where the editor gives them. Discard and Save sit on the right.
- **While a step can be redone.** The bar stays, with Redo on and no Discard, as nothing is left to discard. Save is
  off.
- **After a Discard.** Where the editor keeps a history, the bar stays with Undo on and no Discard until the author
  edits again. Save is off. See [undo rather than confirm](actions-and-controls.md#undo-rather-than-confirm).
- **What counts.** JSON that does not parse is an unsaved change, so the bar and its Undo and Discard
  are there when they are needed. A click on Save opens the JSON view at the first problem and sends nothing. A change that leaves the data as it was, such as a
  space or Format, shows no bar, because nothing can be saved.
- **Every kind.** Every resource kind has the bar. What Undo, Redo and Discard do is in
  [undo rather than confirm](actions-and-controls.md#undo-rather-than-confirm).
- **Its place**. The bar draws in the shell's bar slot, as wide as the content and touching the sidebar, in Studio and
  on a site's form, see [layout](shell.md#layout) and [saving](form-widget.md#saving).
- **Undo and Redo**. They show as icons, only where the editor gives them, so a package's workspace has none.
- **Record forms.** A site's form and a task's form give Undo and Redo too, see
  [saving](form-widget.md#saving).
- **Discard**. Discard is in the destructive tone, drawn in `dangerText`, wherever the bar shows.
- **Problems.** When a save fails or cannot run yet, the bar stays and shows the count, "1 problem"
  or "3 problems", as a subtle button in `dangerText` after Undo and Redo. It is the same button as the JSON view's
  Problems. A click goes to the first problem. That is the JSON view at its first problem, when the JSON does not
  parse or breaks the schema and another tab is open. It is the first seed cell in error, or the conflict or
  save-error message. A form's case is in [saving](form-widget.md#saving). The count follows each correction, and
  it leaves the bar at zero and on Discard.
- **Ctrl+S.** While the bar shows, Ctrl+S (Cmd+S on macOS) anywhere on the page does what Save does, when Save is
  on and no save runs. The browser's save dialog never opens. A held key's repeats and a key pressed inside an open
  dialog do nothing. The Save button names the keys to assistive technology, as Undo and Redo do.

## Form and JSON

Form and JSON are two tabs of one draft, so a change in either shows in the other at once, and Undo,
Redo, Discard and Save act on both. While the JSON has an error, the form is read-only: it shows the
last valid version under a warning that says so, with Go to JSON, and its inputs and its lists' actions
are off, so no edit in the form overwrites the JSON being typed.

## JSON view

The JSON view is a CodeMirror editor with JSON highlighting and line numbers.

- **Checks as the author types.** Two checks run as an author types, each marked
  in the gutter and underlined where it is: a syntax error, "This is not valid JSON here.", and every
  place where the content breaks the kind's schema, in words, such as "Add version.".
- **Its look.** Its border is a field's, `border` with `radius-base`, and the gutter stays inside it.
  Its text keeps `spacing-sm` from the border.
- **Its height.** It reaches down to `spacing-md` above the page frame's foot, or above the save bar while that
  shows, at any window height, and scrolls inside and stops at its end, as
  [scroll areas](actions-and-controls.md#scroll-areas) say.
- **One code editor.** The JSON view is the same editor as a package's files, `CodeEditor`, with its folding, bracket
  matching and closing, indent on input, word completion and the current line, see
  [a package's files](studio-packages.md#a-packages-files).
- **No box of its own** _(planned for M42)_. In place of a field's border and its own scroll, the JSON view has no
  border and is as tall as its text. It keeps a least height and reaches the foot of the page, or the save bar while
  that shows, when its text is shorter, and the page scrolls once, as [scroll areas](actions-and-controls.md#scroll-areas) say.
- **Its colours are tokens.** Names are `primaryText`, strings `text`, numbers `infoText`, `true`,
  `false` and `null` `warningText`, and punctuation `textMuted`. A string stays plain because strings are
  most of what a person reads. The expression editor draws in the same colours, so no editor shows
  CodeMirror's own.
- **Its popups and marks** _(planned, #6539)_. The shared code editor's completion list, info panel and lint
  message draw on `surface` with `borderSubtle`, `radius-base` and the `overlay` shadow, in the body and code
  fonts. The selected choice has `fillSubtle`, and details are in `textMuted`, in both modes. An error range has a
  wavy `dangerText` underline, and a lint message has a `dangerText` bar on its left.
- **Its actions end the tab bar,** so they take no height from it, and show only on the JSON tab.

| Action   | What it does                                                                                                                                                                                                                                                                                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Problems | "2 problems", a text button in `dangerText`, shows only while there are any, and moves to the next one.                                                                                                                                                                                                                                                                       |
| Find     | A text button, also Ctrl+F or Cmd+F, opens a bar at the top of the view, because the browser's own find cannot see the lines a code editor has not drawn. It counts the matches, as "1 of 22", from where it opened. Enter and Shift+Enter move between them, and Escape closes it and goes back to the text. Each match has a thin outline and the one in focus the selected tint. |
| Format   | A text button that lays the JSON out again. It is off while the text is not JSON.                                                                                                                                                                                                                                                                                                   |
| Copy     | A text button that copies the whole text and says so.                                                                                                                                                                                                                                                                                                                               |

## Studio API

These routes give the form what it chooses from, and answer an author, as every Studio route does. The
release routes are in [release page](studio-workspace.md#release-page).

- `GET /api/studio/catalog` answers `{ modules, packages, timeZones }`. Each module has its `id`,
  `label`, `versions`, newest first, and its `roles` and `connectors` slots, each `{ name, titles }`
  with its label in each locale, read from the module's own texts. Each package has its `id`, `label`
  and `versions`. Each time zone has its IANA `id` and its `offset` from UTC in minutes now, by offset
  then id.
- `GET /api/studio/bindings` answers the names of the request tenant's deployment bindings by kind,
  `{ url, secret, storage }`, sorted by name. It never answers a value, because a release names bindings
  and never holds them, and an author needs only their names.
- `GET /api/studio/apps/{application}/relaxed` answers `{ items }`, the relax entries of the
  application's folder, each as in the [release history](authoring-publishing.md#release-history), with the id of
  its contract, `contractId`. Its words come from the installed module version that the folder pins.

### Resource activity

`GET .../resource-activity` answers `{ items }`, one for each resource of the folder and of the modules the
application uses, each `{ id, module, status, titles, descriptions, modifiedBy, modifiedAt }`. It is a route of
its own, so the resource list stays free of the database. Studio's [kind lists](studio.md#kind-lists-and-module-resources)
build on the same read through the [kind list route](#kind-list). Like every Studio route it answers `401` without a session and `403` without the author role.

- **`status`** is `new`, `changed` or `published`, against the live release, comparing each file as canonical
  JSON. A file the release does not hold is new, and with no live release every file is. A file it holds that
  no longer loads is changed, and is listed with the id the release gives it. A scenario has no status,
  because a release never stores scenarios, so it is null. A module's resource is changed when its file in the
  module version the application pins differs from the release's copy, or when the application's layer for it
  differs from the release's layer. A new module version that leaves a file the same changes nothing.
- **`module`** is the module's id for a module's resource, else null.
- **`titles` and `descriptions`** go with a module's resource: its label and description by locale, from
  the module's own texts. A resource of the folder has them null, because the resource list gives them.
  A module resource's page heading reads its label from `titles`, in the author's language, with English as the
  fallback. Without a label it shows the name without the `<module>/` prefix. Studio loads this route only while
  such a resource is open, so the heading shows the name until the route answers.
- **`modifiedBy` and `modifiedAt`.** Studio's writes record who wrote a file and when, with the version
  the write left, and a module's layer write counts too. The create, patch, `changes`, text write and module
  resource save and reset routes record, and undo, accepting an authoring request and creating an
  application do not. The route answers them only while the file still has that version, so a file changed in
  git or by hand shows the dash rather than the wrong person. A module resource's writer is whoever last
  wrote its layer. A record that fails is logged and never fails the write. `modifiedBy` is the writer as a person,
  `{ id, name }`: the writer's user id, and the writer's current profile name, else the name stored with the write. The
  field and query keys stay `modifiedAt` and `modifiedBy`, and the Updated and Updated by headers of
  [tables](tables.md#tables) show them.

### Kind list

`GET /api/studio/apps/{application}/kinds/{kind}/resources` answers one page of a kind's list in Studio, see
[kind lists](studio.md#kind-lists-and-module-resources), as `{ items, page, pageSize, totalCount }`. Its rows are the
folder's own resources of the kind and the resources of that kind in the module versions the application pins, read as
the [resource activity](#resource-activity) is, so each has its status and its last write. Like every Studio route it
answers `401` without a session and `403` without the author role, and `404` for an unknown application. A kind with no
resources answers an empty page.

Each item is `{ id, title, locale, description, module, moduleLabel, status, modifiedBy, modifiedAt }`.

- **`locale`** is the UI locale, as the query parameter `locale`, and is `en` when it is missing. Titles and
  descriptions are chosen as `textIn` of Studio does: the text in the locale, else in `en`, a blank one counting as
  missing.
- **`title`** is the text the row shows and sorts by. A text resource's title is its locale tag, such as `vi`, and its
  item has `locale` set, so the browser shows the language's name, which the server cannot name. Any other title is the
  resource's label in the locale, then in `en`, then its name, then its kind's singular name, as
  `shell.studio.nav.kindOne.<kind>` says, in the locale and then in `en`. A module resource's name has no `<module>/` prefix.
- **`description`** is the resource's description in the locale, else null.
- **`module` and `moduleLabel`** are the module's id and the label of the module version the application pins, else the
  id, for a module resource, and null for the folder's own.
- **`status`, `modifiedBy` and `modifiedAt`** are as in the resource activity.
- **The list's last two columns.** The list shows `modifiedAt` and `modifiedBy` under the Updated
  and Updated by headers, in that order, with `modifiedBy` as `{ id, name }` as the resource activity says.

The route takes the record API's `page`, `pageSize`, `sort`, `search` and `filter`, as
[paging and sorting](record-api.md#paging-and-sorting) defines them, through the
[shared list query](shared-widgets.md#which-widget). The columns are `name`, `description`, `module` and `modifiedBy`,
which are text, `status`, which is an enum of `new`, `changed` and `published`, and `modifiedAt`, which is a date.

- **`sort`.** One column. With none, the rows are in name order, ignoring letter case, then by id. A sort on `name`
  ignores letter case, one on `status` orders New, Changed, Published and puts a scenario, which has none, last
  ascending, one on `modifiedAt` orders by the full time, and one on `modifiedBy` orders by the writer's name.
- **`search`.** Keeps the rows whose `name`, `description` or `module` contains the text, ignoring letter case. The
  `module` it compares is the label. Status is a filter and not a search term, because the search compares stored values.
- **`filter`.** The same groups and operators as the record API. A condition on `modifiedAt` takes a day,
  `YYYY-MM-DD`, and compares the day of the write in UTC. A condition on `modifiedBy` compares the writer's name.
- **`totalCount`.** How many rows match, before the page is cut. A page past the end is `200` with empty `items` and
  the real `totalCount`.

A `page`, `pageSize`, `sort`, `search` or `filter` that is invalid, including a `sort` or a `filter` on a column the list
does not hold, is `400` with a problem whose `errors` name the parameter. Each request compiles the folder and reads
the tenant database for every kind before it keeps one, as the resource activity route does.
