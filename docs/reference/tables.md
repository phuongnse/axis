# Tables

This page says how every table of the platform is drawn and what its controls do. The rules that every control shares,
such as buttons and fields, are in [actions and controls](actions-and-controls.md), and [shared widgets](shared-widgets.md)
names the table that draws them.

## Tables

Every table of the platform follows one set of rules, because tables that each go their own way cannot
be kept right.

- **Two kinds of table.** Every table is either a growing table or a small table, and nothing sits between them, so no
  table has a partial set of controls, apart from the exceptions that the growing-table bullet below names. A growing
  table's rows grow as people use or author the application, or it is a long reference catalogue. A small table's rows
  are bounded by nature or belong to one thing, such as a person's own items, a tenant's short settings lists, the fixed
  parts of one resource or release, or the lines of a child collection on one object.
- **A growing table has every view control.** A growing table has Search, Filter, Columns, sort and paging. It has
  Views when it has a table key, and Refresh when its rows can change while the table is open. It uses
  `useTableView(fields, options)`, where Filter is always on and Search and Columns are on by default. Search is off
  only when the table has no searchable text column, as the cell console's usage table has none. The `table` widget has
  no Columns until the column chooser for site tables arrives, as
  [D159](../decisions/d159-pages-show-related-lists-boards-and-calendars-forms-take-context-and-drafts-and-each-site-has-its-brand.md)
  says. `AxisTable` shows Columns when a view is passed and the table has more than one column. A table that edits a
  draft keeps paging off, and a table whose rows an author orders by hand has no header sort.
- **A small table has no view controls.** A small table has no `useTableView`, so it has no Search, Filter, Columns,
  Views or Refresh. It has no header sort and no paging. Its rows keep their natural order, as [list
  order](actions-and-controls.md#list-order) says.
- **A small table's actions sit on its heading row.** No table inside a heading draws a toolbar that is empty on the
  left. A small table in a `SectionPart` or an `AxisFieldGroup` puts its actions on the right of that heading row, drawn
  by `TitleRowActions`. The part's `action` prop gives them, or a nested widget gives them through `HeadingAction`.
  `PartBoundary` stops a dialog's table from reaching a heading outside the dialog. A growing table, and a standalone
  small table with a title on its toolbar, keeps its actions on that toolbar. A small table outside any heading keeps
  its actions on its toolbar, as [lists of objects](studio-resource-form.md#lists-of-objects) says.
- **One table.** The `table` widget and the tables of Studio, the console and the
  users page are all drawn by one shared table, `AxisTable` in `web/src/platform/`, on Ant Design's
  table, and the shared-widgets check refuses an import of `Table` from `antd` anywhere but
  `AxisTable.tsx`, see [what the build checks](shared-widgets.md#what-the-build-checks).
- **Toolbar**. A growing table's toolbar is the same for every growing table. Its left holds what reads the table, in
  this order: its title, Search, Filter, Columns and Views, and Refresh last, each when the table has it. Refresh
  only reads the rows again, so it ends the view controls. Its right holds only actions on the whole table: the
  secondary ones, such as Import or Export, in the destructive tone where one removes, then the main one last, such
  as Add, Create or Invite, in the main role. A toolbar with no action draws nothing on its right. `AxisTable` draws
  Refresh through `toolbar.onRefresh` and the actions through `toolbar.secondary` and `toolbar.main`. An action on
  the page as a whole, such as New entity… on a kind's list, sits on the
  [page heading](studio-workspace.md#page-heading), not the toolbar. A `table` widget keeps the toolbar
  actions its author configures.
- **A title on the toolbar**. A table may have a `title` at the left end of its toolbar, before the view
  controls, such as an editable child collection's label, required mark and help.
- **Every control in one table.** `AxisTable` has every control below. A growing table has the controls its bullet
  above names, and a small table has none, as the bullets above say. Search, filter, sort, page and columns live in the
  address, except in a dialog's table, which keeps them in the dialog. A view is only a filter kept there, so a link
  opens the same rows for anyone who follows it. A second table on a page puts a prefix of its own before each address
  name, as the console's Dead letters view does with `deadLetters.filter`.
- **Sort.** A column sorts from its header when its values have an order a person uses: names, people,
  statuses, dates and numbers. Long text, files, lists and actions do not. A header only sorts, as there is
  one place to filter. A table that holds all its rows sorts them by the value its column gives through
  `sortValue`, and a table paged on the server sends the sort to the server. A new sort starts at page 1.
- **Search.** A column is searchable when it says so, through `searchText`, as a field marked `searchable` is
  in the record API, and search looks in all of them. `AxisTable` draws the box, which says Search, and a
  table that holds all its rows searches them by itself, while a table paged on the server sends the text to
  the server. The text applies on Enter, on the search button and when the box is cleared, never on each
  key, and a new search starts at page 1. Search, filter, sort, page and page size live in the address. A table in a
  dialog, such as the [lookup](form-widget.md#lookup), keeps them in the dialog instead.
- **Filter.** Filter is an icon button that carries the count of conditions in force, and
  opens a builder of conditions in groups, each of which matches all or any of its rows. The builder makes two
  levels, the root group and the groups nested in it. A filter from the address or the record API may nest to any
  depth, and the builder still opens, edits and applies it.
  A column can be filtered on when it gives its kind of value through `filter`, and conditions follow that kind, text, enum, number
  or date, each with empty and not empty. Apply puts it in force, and a condition with no value is left
  out. A chip stands for each condition and group, with Clear all. A table that holds all its rows filters
  them itself. A table paged on the server sends its filter to the server as the record API's `filter`. The
  filter lives in the address as `filter` except in a dialog's table, in the shape of
  [the record API's filter](record-api.md#paging-and-sorting).
  A second table on a page keeps its view under a prefix, as `fields.filter`. In a table that edits a draft, a filter
  only hides rows, and an edit to a hidden row stays in the draft. The table's `keep` option names the rows the
  filter never hides, such as a row added since the last save, so the author always sees what they just added. Only
  a table that holds all its rows reads `keep`, and only for the filter. A column whose header is not plain text
  names itself in the builder and its chips through `filter`'s `title`, and without one they show the header text.
  The filter dialog, `TableFilter` in `web/src/platform/TableFilter.tsx`, follows these rules:
  - **A large dialog.** The dialog opens at `size.dialog.large`, 880 px, with `DialogFooter`,
    which holds Cancel and Apply. A condition's controls stay on one line when the dialog is wide enough, and
    wrap when it is not, as the next bullet says.
  - **One row per condition.** A condition is one row, with `spacing-xs` gaps. The row holds a leading
    conjunction gutter of 84 px, then the column `Select`, the operator `Select`, the value control and the remove
    button at the row's end. The column, operator and value share the width in the ratio 1.1 : 1 : 1.3. The
    column and operator are at least 120 px wide, and the value at least 140 px. When the row is too narrow for
    those minimums, the controls wrap onto a second line instead of shrinking. The value control is an `Input`, an
    `InputNumber`, a `DatePicker` with `datePickerChevrons`, or a `Select`, each full width in its track. An operator
    that takes no value, such as is empty or is not empty, leaves an empty spacer in the value's place. The spacer
    has no minimum width, so it never starts a blank second line. The conjunction and the remove button stay on the
    condition's first line when the controls wrap.
  - **Leading conjunctions govern each group.** The dialog has no All or Any control of its own.
    The first condition of a group starts with Where, in `textMuted` (`shell.table.filterWhere`). The second starts
    with a `Select` named Match (`shell.table.filterJoin`). It chooses the word and (`shell.table.filterAnd`)
    or the word or (`shell.table.filterOr`) for the whole group. Later conditions repeat the chosen word as
    muted text, at the same inset as the `Select`.
  - **Framed, inset nested groups.** A nested group sits on one row of its parent, beside the
    parent's leading conjunction, and its remove button ends that row. The group is a box with a 1 px `borderSubtle`
    border, `radius.base` corners and `spacing-sm` padding. Its background alternates `fillSubtle` and `surface` by
    depth, so a group inside a group stays distinct in light and dark mode. A deeper filter from the address keeps
    the same alternation. Inside the box, the group holds its own conjunctions, rows and Add condition button.
  - **Trash icon removal.** Removing a condition or a nested group uses a subtle `AxisButton` with
    `meaningLooks.remove`, the trash icon in `dangerText`. Its name and tooltip are Remove
    (`shell.table.filterRemove`) for a condition, and Remove group (`shell.table.filterRemoveGroup`) for a nested group.
  - **Add actions under the list.** The root group ends with Add condition and Add group. A nested group ends with
    Add condition only, so the builder makes at most two levels. The buttons are secondary `AxisButton`s with
    `spacing-xs` between them, and they sit flush with the start of the group's list.
- **Filter on every table.** Each column that shows a row's value can be filtered on, in a table with a view and
  in a data source table. Some columns have no Filter, as the lines below name, and a small table has none, as the
  bullets above say.
  - **Kinds in a `table` widget.** The widget leaves out boolean, reference, file and date-time columns, and a
    measure column of a grouped data source. [Its filter](table-widget.md#filter) gives the reasons.
  - **A list column.** A list column can have no filter, such as the Steps column of a cell job table.
  - **A column of a table with a view.** The Event column of the webhook deliveries and the Task column of the
    task inbox have no Filter. [The task inbox](task-inbox-widget.md) names the columns it filters on. The Request
    column of the [AI requests table](ai-authoring-in-studio.md#the-request-panel) has no Filter either.
- **A column of numbers.** `numberColumn` in `web/src/platform/numberColumn.ts` puts a column of numbers on the
  right in digits of equal width. The `table` widget, a child collection's table, the users page's quota table and the
  cell console's usage days spread it.
- **Columns control.** A table with a view and more than one column has Columns, an icon button after Search and
  Filter, unless its view turns it off. It opens a dialog that shows, hides and orders the columns, with Reset, Cancel and Apply. Reset sets the dialog
  back to every column in its first order, and nothing takes effect until Apply. The identifying column, the
  first, stays first and always shows. A hidden column is still searched and filtered on. The choice lives in
  the address as `columns`, the keys of the shown columns in order, and is left out when every column shows in
  its first order. A change of columns keeps the page.
- **Each person's columns.** The choice of columns is kept on the server for the person and the
  table. Apply keeps it, and Reset followed by Apply forgets it. A table opened with no `columns` in its address puts
  the kept choice into the address, without a history entry. An address with `columns` always wins, and a kept key
  of a column the table no longer has is dropped.
- **Saved views.** A person saves a table's search, filter and sort under a name, and the view is kept on the server
  for that person and table. Views is an icon button after Columns, and it shows once the person's views have
  loaded. It opens a dialog that lists the person's views of the table by name, in the page language's collation,
  with a Name field and Save view. A view's name opens it. A view is renamed in its own line, overwritten and
  deleted in its own line after a question, so the dialog opens no dialog of its own.
- **Opening a view.** It writes the view's search, filter and sort into the address at page 1, with a history entry,
  so Back returns. The columns, the page size and the data source values stay. An empty part of the view clears that
  part. The values are checked as the address's are, so a filter that names a field the table no longer has is
  dropped. No view applies by itself, and there is no default view.
- **A refused save.** A name that is empty or that another of the person's views has, ignoring letter case, is
  refused before anything is sent. Any other save the server refuses leaves the dialog open with "The view could not
  be saved.", and the address and the list stay as they were.
- **Overwrite a view.** Overwrite replaces a view's search, filter and sort with the address's current ones, after
  the question "Overwrite the view {name} with the current search, filter and sort?" in the view's own line. The
  view keeps its name and its place in the list. The columns, the page size and the data source values stay out, as
  they do on Save view. After the overwrite the line shows the view again and the dialog stays open. A write the
  server refuses leaves the dialog open with "The view could not be overwritten.", and the list stays as it was.
- **Views in the saved items dialog.** A table's Views opens the one
  [dialog that keeps saved items](actions-and-controls.md#fields). Each line is one split button, Overwrite with Rename and Delete in the
  menu of its joined caret.
- **Which tables keep a choice.** A table whose view `useTableView` keeps in the address, and that
  has a key, keeps its columns and views on the server. A table in a dialog keeps its view in the dialog and keeps
  nothing. The cell console's tables pass no key, because its host has no tenant database. Studio's page canvas
  passes no key either. The key format and the
  routes are in [table views and columns](frontend.md#table-views-and-columns).
- **Columns.** A column whose values have a fixed form, such as a number, a date, a date and time, a
  status tag or the row's icon actions, is as wide as its content and never wraps. The columns of free
  text share the width left in equal parts, and their text wraps. Every cell keeps `spacing-lg` on each side.
  Numbers sit on the right in tabular figures.
- **Updated and Updated by** _(planned, #6251)_. A table of editable or managed rows ends, right before its row
  actions, with Updated (`shell.table.updated`: "Updated" and "Cập nhật lúc"). A shared table adds Updated by after
  it (`shell.table.updatedBy`: "Updated by" and "Người cập nhật"). `updatedColumns` in
  `web/src/platform/updatedColumns.tsx` draws both. Updated shows through `EventTime`, and a null shows the table's
  muted dash. Updated by shows through `PersonName` when the row gives `{ id, name }` with a name, as plain text when
  it gives only a name, and as the muted dash when null. An `id` with a `null` name shows the id as plain text, with
  no link, because `PersonName` needs a name. `system` shows System. Both columns have `low` priority, so they move
  under the row first on a narrow screen. On a growing table both sort, filter as a date and as text, and are
  searched when the table holds all its rows. Both appear in Columns wherever the table has it.
- **Which tables show them** _(planned, #6251)_. Shared managed rows show both columns. Their rows are records,
  definitions, people, tenants, packages, runners, connected apps or requests that are edited, toggled, approved,
  disabled or revoked over time or by several people, such as the users page and package runners. A person's own
  rows under `/account` show Updated alone, as Secrets and AI do. No column appears for append-only logs, histories,
  jobs and dead letters, releases and other snapshots, enrolled authenticators and sessions, runtime views such as
  the task inbox, read-only rollups, lookups and matrices, child parts whose parent's save tracks the change, or
  toggles of one preference document, such as Notifications.
- **A table with no free text shares the width left**. When every data column that stays
  in the row is fixed, the width left is shared so those columns are of equal width. A column whose content
  needs more than the equal share keeps its own width. The other columns share what is left equally, and a
  column that still needs more than that share keeps its own width too, until no column does. The checkbox
  column, the drag handle column and the row's actions column keep their own width and take no share. A table
  whose free-text columns have all moved under their row shares its width the same way.
- **A measure fills the width left**. A column that shows a measure as a bar, such as a
  quota's share of its limit, is of kind `fill`. It shares the width left in equal parts with the free-text
  columns and the other `fill` columns, and it never wraps. It keeps at least 120 px before it moves under its
  row, so the fixed columns beside it stay as wide as their content.
- **A table fills its part**. A table fills the width of the part that holds it. Nothing around
  it shrinks it to its content.
- **Rows.** Every row and the header are of the `tableRow` height, whatever they hold, icon buttons
  included: `spacing-xs` above and below a `smallControl` line. A row of more lines grows and reads
  from the same first line.
- **Compact tables**. A table in a side panel is `compact`, with `spacing-sm` on each side of a cell.
- **A table with no header row**. A table of names and values is `headless`, with no header row, see
  [text](actions-and-controls.md#text).
- **Row actions.** An action on one row sits on the row. See [menus](actions-and-controls.md#menus).
- **The platform picks a row action's icon**. Every row action the platform defines has an icon,
  named by its tooltip, from `@ant-design/icons`' outlined set. The platform picks each icon from one closed list,
  `meaningLooks` in `web/src/platform/menuActions.tsx`, keyed by the action's `meaning`. The Columns dialog's arrows
  come from that list too. Configuration names no icon, so an action an author configures, such as a table widget's
  `navigate` or `startProcess`, has none. Remove and Delete are the trash icon in `dangerText`. Open in Studio is the
  export icon, and it stays a link with a real address, so Ctrl+click opens it in a new tab.
- **Change value is the edit icon**. Its meaning is `change`, for a row action that replaces a write-only
  value, such as a secret's.
- **Clear is the close icon**. Its meaning is `clear`, for a row action that takes an item off the person's own list,
  such as a notification in [the bell](notifications.md#the-bell). It destroys nothing that was saved, so it is not
  destructive.
- **Cancel is the stop icon** _(planned, #6115)_. Its meaning is `cancel`, for Cancel branch, Cancel pass and Cancel
  task, as [commands](process-inspector-widget.md#commands) says.
- **A row shows icons only, or one "…" menu**. A row, in a table or a list, never mixes icon
  buttons with a "…" menu. It shows only icon buttons when every action has an icon and the row has fewer than four.
  Otherwise it shows one "…" menu of text entries: when any action has no icon, even when it is the row's only one;
  from four actions on; at narrow width from two on; and, in a table set up for four or more actions, on every row
  with two or more, so the rows keep one layout. A destructive entry comes last, see
  [menus](actions-and-controls.md#menus).
- **A column of row controls has no header text** _(planned, #5087)_. The column of a row's "…" or icon buttons, and the
  column of drag handles, show no header words, as their icons say what they are. Each header still has a name for
  screen readers alone, such as Actions or Drag to reorder, because a header with no name fails the accessibility
  check. The controls show on every row, never only on hover, and each has its name as a tooltip.
- **Opening a row.** A row opens from its identifying cell, a real link, so a row
  has no Edit icon, see [opening things](actions-and-controls.md#opening-things).
- **A write-only row**. A row whose value is write-only cannot be opened, so it has a Change value…
  action with the `change` meaning instead of a link, and it is the one exception to "no Edit icon", as a secret on the
  [account page](platform-pages.md#secrets) does.
- **An empty table keeps its header**, with the
  [empty state](actions-and-controls.md#showing-what-is-empty) in its body.
- **Paging.** A growing table pages, and a small table does not, as the bullets above say. A table that edits a draft,
  such as Studio's seed grid and the entity designer's Fields, turns paging off with the view's `paging` option and
  shows every row with no pager, because a pager would move the row an author is editing. The History timeline of a
  process instance is a growing table, so it pages. Only a table that holds all its rows reads it.
- **How many.** A paged table says what it shows of how many, as "1–20 of 143", with the numbers in the
  language's format.
- **Too little room.** A table measures its own width, as it changes. Its text columns
  narrow to 160 px first. Then columns move under their row one at a time, from the right or by a column's
  `priority`, `low` first and `high` last, as "Title: value" on the row's own surface, with no line between
  the row and them. The identifying column never moves. A moved cell with no value is left out, while a
  column that fits still shows its dash. Only when what stays does not fit does the table scroll sideways,
  with the first column fixed. So the data stays in sight, and every table gains with no setting, as SAP
  Fiori's pop-in has it.
- **Columns keep their own width when room comes back**. While no column that shows is
  free text or `fill`, the table measures each column at the width its content needs, with nothing stretched.
  So a column that took a share of the width left never keeps that share as its own width when the table
  widens again.
- **Bulk actions**. Selecting rows is for bulk actions alone: a table shows checkboxes only when it has a
  bulk action. Selecting rows of the page shows an "N selected" bar above the rows that holds the bulk
  actions, and running one clears the selection. An action on one row stays on the row.
- **Selection** _(planned for M42)_. A selection holds rows of the current page only. A new page, sort, search or filter
  clears it, so a bulk action runs only on rows the person can see on the screen.
- **Bulk results** _(planned for M42)_. After a bulk action, a summary above the table says how many rows succeeded.
  Each row that failed is listed by its identifying value and its reason. The list sits in an `aria-live` region, and
  a full success shows only the summary.
- **Inline edit** _(planned for M42)_. An editable cell shows its input on click or Enter. It saves on Enter or when it
  loses focus, and it cancels on Escape. A refused save keeps the old value with the reason. A cell that cannot be
  edited shows its value as text, with no input.
- **No control of its own**. A table gets no control for one view. A view is a filter
  kept in the address, so the page offers it beside the table and a link opens the same rows.
- **View controls on one line** _(planned for M42)_. The view controls sit on one line beside the search box,
  which keeps its own width.
- **Group rows.** A row that heads a group shows its heading and leaves its other cells blank, with no dash,
  as `AxisTable`'s `blankRow` draws them.
- **Folding group rows**. A row with children folds, closed at first, behind a subtle `AxisButton`
  with `Chevron`, named "Show the rows in it" or "Hide the rows in it". The fold sits in the
  first column's padding, every row's words start where the heading does, and each level of rows starts one fold
  further in. A table that groups rows uses this, and never a list inside a cell. The first column keeps this room
  only while a row of the table has rows in it or details. A table where no row folds starts its first column's words
  at the cell's own padding.
- **A row's details**. A row with more to show than its columns, such as a call's attempt, folds open to
  its details from a fold in its first cell, drawn as a group row's fold, named "Show the details" or "Hide the details"
  while open, with no column of its own. `AxisTable`'s `details` and its group rows open a row one way, and the first
  column keeps the room for that fold only while a row has details or rows in it, as the rule above says.
- **A row folds only when it has something to show**. A row with no rows and no details has no fold,
  and a table whose rows sit under another's can keep the room for folds with `foldRoom`, so their words start in one line.
  `openAtFirst` opens the rows that ask for a look once, when the table first has rows, and a person can still close
  and reopen them, as a later refresh of the rows leaves them as the person set them.
- **Reordering by dragging**. A table whose rows have an order that means something takes `reorder` in
  `AxisTable`, on `@dnd-kit/sortable`. Each row starts with a handle named Drag to reorder, and the rows between make
  room while a row is dragged. The keyboard uses the same handle: Space picks the row up, the arrow keys move it, Space
  drops it and Escape cancels. Move up and Move down stay among the row's actions, as icon buttons, as the way to move a row without a drag.
  While a search or a filter hides rows, the handles are off, with the tooltip "Clear the search and the filter to
  reorder", as the rows shown are then not the list's order. What a screen reader hears names the item and its new
  place, in the page's language.
- **A child collection's rows reorder the same way** _(planned for M42)_. See [child collections](form-widget.md#child-collections).

The reasons for the table standard are in [D178](../decisions/d178-every-table-either-grows-and-has-the-full-view-controls-or-is-small-and-has-none-and-a-view-is-a-filter-kept-in-the-address.md),
and the reasons for each person's columns and saved views are in [D153](../decisions/d153-a-persons-table-views-and-columns-are-kept-on-the-server-and-the-address-still-wins.md),
and the reasons for bulk actions, inline edit and the column chooser of an application's table are in [D159](../decisions/d159-pages-show-related-lists-boards-and-calendars-forms-take-context-and-drafts-and-each-site-has-its-brand.md).

