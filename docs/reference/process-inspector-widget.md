# Process inspector widget

This page describes the process inspector widget, which lists the instances of one process, opens one
to show where it is and what it did, and runs the commands that fix failed work, all through the
[inspection API](process-inspection.md#process-inspection). The server checks every request and every
command, so the widget never decides who may inspect or act. The rest of the frontend is in
[frontend](frontend.md).

## Widget

A page whose widget is a `processInspector` names one process.

```json
{
  "type": "processInspector",
  "name": "inspector",
  "process": "PurchaseRequestApproval"
}
```

- **Compile.** The `process` must name a loaded process, otherwise it is `AXC0192` at
  `/widgets/{i}/process`. The widget names none of `entity`, `dataSource` and `form` (`AXC0060` at that
  property).
- **Metadata.** The widget has `"entity": null`, `"dataSource": null`, `"form": null`,
  `"tasksPath": null`, `"access": null` and `"actions": []`. It adds `process`, an `instancesPath`, the
  list endpoint, such as
  `"/api/apps/PurchasingApp/processes/PurchaseRequestApproval/instances"`, and a `deadLettersPath`, the
  dead letter list endpoint, such as
  `"/api/apps/PurchasingApp/processes/PurchaseRequestApproval/dead-letters"`, so the SPA never builds a
  path itself. The record history uses `process` to link to the page, see
  [history](form-widget.md#history).
- **Access.** The page endpoint answers `403` to a user without an `inspect` grant on the process, and
  site navigation leaves the page out.

## Instance list

The page lists the process's instances, newest first in the API's order, with their record, state,
step, release and times.

- **Toolbar.** The table has Search, Filter, Columns, a sort on every column and Refresh, see
  [tables](tables.md#tables). Search looks in the record label and the step. Filter has every
  column: Record and Step as text, State as its five states, Release as a number, and Started and Ended as
  dates. Columns shows, hides and orders the columns, with Record always first. Refresh loads the list again.
- **Server.** The widget sends `search`, `filter`, `sort`, `page` and `pageSize` to the instances path as they
  are, and the server applies them, see [process inspection](process-inspection.md#instance-list). The
  column keys are the route's field names: `subjectLabel`, `state`, `step`, `releaseNumber`, `createdAt` and
  `endedAt`. Started and Ended filter by their UTC day and sort by the exact time. The browser does not turn
  a filter into `state` values.
- **Paging.** `search`, `filter`, `columns`, `sort`, `page` and `pageSize` live in the URL, as for a table.
  A new search, filter or sort goes back to page 1. A `state` in the address is not read.
- **Record.** The first column, headed Record, is the instance's record, named by `subjectLabel`, and
  is the link that opens the instance. When `subjectLabel` is `null` the link reads
  `shell.inspector.noSubject` for an instance without a subject, and `shell.inspector.open` when the
  user may not read the display field. There is no Open column and no record id.
- **Step.** The step column shows the step's name, because a list row carries no label key.
- **Release.** The Release column shows `releaseNumber`, the release's number such as 3, never its
  id. A `null` `releaseNumber`, for a release with no history row, shows the muted dash.
- **Ended.** An instance still running shows a muted "—" under Ended.
- **States as tags.** The State column shows each state as a `StatusTag` in its tone, see [which widget](shared-widgets.md#which-widget).

## Instance page

A row opens `/{site}/{page}/{instanceId}`, with the page name in lower case. `new` and an id in the
wrong form show the not-found page, and the instance is not requested.

- **Heading**. The heading is the process's title, through `processTitle`, which gives the process's name
  where its release gives no title. Its state is a `StatusTag` beside the title, and Process ("Quy trình") is the
  line under it, see [page header](shell.md#page-header). The commands sit on the heading's right, through
  `PageActions`: Open in Studio ("Mở trong Studio"), a secondary button, then Cancel instance and Retry, which fold
  into the More actions menu when all three show, see [commands](#commands). Studio is another site, so Open in Studio is a named button, never a link in the data,
  see [opening things](actions-and-controls.md#opening-things). It shows only when the detail's `studio` is not
  `null`, which is for a person who may author the application.

- **Failure banner**. Only a failed instance has a banner. It is an `AxisAlert` with `role="alert"`
  under the heading, in one line that says the step where the instance stopped and why, worded from `problem`,
  see [step errors](process-inspection.md#step-errors-in-inspection). A step whose entry has no `problem` code shows
  its stored error instead. A waiting or running instance has none, as its state tag says what it is.

- **Facts**. Under the heading and above the tabs, a strip of facts through `TermList`'s `row`, see
  [facts](actions-and-controls.md#facts), in view whichever tab is open. The facts are, in order, Record, Started by, Started via, Started, Ended, Duration,
  Release and Instance ID. Record is a `RecordLink`, named as the instance list's Record column names it, and is
  left out for a process with no subject. Started by names a person through `PersonName`, or the trigger's,
  endpoint's or schedule's name, or the parent process's title, which opens the parent instance where the site has
  a page that inspects it. Started via says how: the action's label, such as Submit for approval, or Trigger,
  Endpoint, Schedule or Parent process ("Bắt đầu qua"). Started shows the date and time as data, in the system's
  format. Ended and Duration read Not set until the instance ends. Release is the release's number as plain text.
  Instance ID is the copyable id. A fact the instance always has always shows, Not set while empty. The facts come
  from the [instance detail](process-inspection.md#instance-detail). The page reads the navigation pages' metadata
  only when the instance has a parent or a child. A relative whose process no navigation page inspects shows
  without a link.

- **Tabs**. Three tabs, Diagram, History and Data, Diagram first, with no counts. The open tab is kept
  in the address as `tab`, through `useAddressTab`. Its value is `history` or `data`, and Diagram, the first tab,
  is left out. Diagram shows the process's graph with the steps the instance ran, see [process graph](#process-graph).

- **Data**. A `TermList` of Input, Variables and Output, each name above its value. Input is the parameters the instance
  started with, as a `ValueTable`, or "It started with no input.". Output is the step that ended the instance and
  the values it ended with, as `result` gives them, or "The instance has not ended yet." while it runs or waits.
  Output reads Not set for an instance that failed or was cancelled. A hidden value follows
  [values and masking](process-inspection.md#values-and-masking).

- **Variables.** The Data tab's facts read in the order the instance holds them, Input, then
  Variables ("Biến", `shell.inspector.variables`), then Output. Variables is a `ValueTable` over `namedValues` of the
  instance's `variables`, as Input is, in the order the pinned release declares the variables. A list reads its count,
  then one row for each item, and a value the reader may not read reads Hidden in the empty value's style. It shows
  only when the process declares a variable, and then it always shows. It has no Type column, because a variable's
  type is declared once in the release and its value always fits it, so the type tells nothing about the instance.
  The table of names and values has no header row, see [text](actions-and-controls.md#text).

- **History**. One timeline of the instance's runs, newest first, through `AxisTable`'s group rows, in
  place of separate history, task, call and sub-process tables. A run of a step is a row. It opens to a row for each
  task, call and sub-process it started, in the same columns, and a call opens to a row for each attempt. A call's
  row holds its Resolve button, see [Resolve](#resolve). Its columns are:
  - **Step**, the step's label with its kind under it. In a row inside a run, Step names what the row is: the task's
    type, the call's operation, the sub-process's title, or the attempt or lookup, such as "Attempt 3".
  - **Branch and Pass.** _(planned for M38, #6116)_ A Branch ("Nhánh", `shell.inspector.run.branch`) and a Pass
    ("Lượt chạy", `shell.inspector.run.pass`) column follow Step, worded as the run panel's Branch and Pass facts are:
    the branch names along the run's path, and the pass numbers, as "{pass} of {total}", such as "4 of 5", when the
    block records `totalPasses`, each joined with " / " when nested. Each column shows only for an instance that has
    a path of its kind, Branch once a `parallel` block started a branch and Pass once a `repeat` block started a pass,
    and an instance with no path has neither. A run on the root path shows the muted dash. A row inside a run, such as
    a task, a call, a sub-process or an attempt, keeps its run's path and shows none. Each column has search, sort and a
    text filter on the text its cell shows, and Columns can hide it. Their view keys are `branch` and `pass` under the
    `history.` prefix. A branch and a pass are two columns because a person reads them as two things.
  - **What happened**, one sentence from fixed texts through `useRunWords`, never free text, such as "createPurchaseOrder (ERP) succeeded on attempt 3."
  - **State**, a `StatusTag` in the tone that `stateText` gives. A kind, such as a call's, is plain text.
  - **Started**, through `EventTime`, and **Duration**.

  The toolbar's search, filter, sort and page are in the address under the `history.` prefix. Search goes through the
  words of a run and of the rows inside it. Filter has Step, State, Started and Duration, shown as chips, a date
  filters on the local day of its time, and Duration filters in seconds. Sort is by State, in the order Failed, Waiting, Running and Done, or by Started
  or Duration. Paging and Refresh complete the toolbar. The timeline holds its rows and does these itself. A click on
  a run's step opens that run in the side panel, as the step's run rule below says.

- **The timeline's columns.** The timeline has Columns, which hides and orders its columns, with Step
  always first.

- **A run number on its own path in History.** _(planned for M38, #6116)_ History's Step reads "(run 2)" after the kind
  only where the step ran more than once on the run's own path, as the run panel names a step. A run in Pass 4 that ran
  once on it reads no run number, even when other passes ran the step.

- **A step's run**. A click on a step, or on a run's step in History, chooses the step and opens
  `StepRunPanel` in the page's `SidePanel`, see [layout](shell.md#layout). The page opens no panel at first, and
  Close shuts the panel while the step stays chosen. The address keeps `step`, the step's name, `run`, the run's
  number, left out for the latest run, and `stepTab`, the panel's tab, left out for the first tab. The panel's title
  is the step's label, with the run's state as a `StatusTag` beside it. Its line is the step's kind alone, or its
  operation's when it has one, such as Calls a connector. An operation is named by what its run did: a call reads
  Calls a connector or Calls an extension package, a child instance Starts a sub-process, and what the run made
  reads Raises an event, Sends a notification, Creates a record or Changes the record. A step run more than once
  has a run chooser on top. Its tabs are the parts below that apply to the run, in their order. A run with one part has
  no tab bar. A step the instance has not reached opens the panel with its
  title and its line, and says "This step has not run." ("Bước này chưa chạy.") in place of the parts.

- **Overview**. The run's facts, each a term above its value in `TermList`, each on a row of its own
  unless two belong together:
  - Started beside Ended, then Duration.
  - A task's Assigned to, Due, with Overdue while it is open past its due time, and Completed by.
  - A call's Connector ("Bộ kết nối") or Extension package ("Gói mở rộng"), with its version after a space, beside
    Operation ("Thao tác"), then Attempts.
  - A sub-process's instance, by its process title, a link where the site inspects it, with its state. The detail
    names only the children whose process the user may inspect.
  - A wait's Waits for and the events' labels, then Gives up at, beside Then goes to. A timer's Goes on at. A time set
    ahead is the system's date and time alone.
  - **The order of how a run left.** _(planned for M38, #6115)_ Came from sits beside Went to on the last row before
    the Trace ID, for every run. Above them, each on a row of its own, a failed run's Error comes first, then its Error
    path ("Call error", "Record error", "Expression error", "Limit reached" or "Any error"), then the decision's Branch
    ("Nhánh") or the task's Outcome that the run took. Error reads before Error path, cause before consequence, so the
    row right above Came from and Went to is how the run left. Error and Error path keep a row each, because an
    error's words run long. A decision's branch shows only where its author labelled it.
  - Trace ID, its first 8 characters, copying whole.

  A step named here is an inline link to its run. Connector and
  operation are plain text, see [opening things](actions-and-controls.md#opening-things). A fact the run always has
  reads Not set while empty, Ended and Went to included, see [fields](actions-and-controls.md#fields).

- **Branch and Pass of a run.** _(planned for M38, #6115)_ A run on a path shows where it ran as the first facts of
  its Overview: Branch ("Nhánh"), the name of the `parallel` branch, and Pass ("Lượt chạy"), the pass of the `repeat`.
  Both are found by walking the run's path up through its parents, so a run inside both shows both side by side, and
  nested ones join with " / ". A run on the root path shows neither. Pass reads "{pass} of {total}" when the block
  records `totalPasses`, which `forEach` and `times` do, and the pass number alone otherwise.

- **The run and pass chooser.** _(planned for M38, #6115)_ The chooser on top of the panel is a searchable choice. Each
  option names the run by its path and its state: "Pass 2 (Failed)", "Run 2, Pass 2 (Done)" where a step ran more
  than once on one path, and "Run {number}" on the root path. A run's tasks, calls and sub-processes are those of its
  own path, so passes and branches that run at once never mix.

- **A run number on its own path.** _(planned for M38, #6115)_ A step named in the Overview, such as in Came from, Went
  to or the Step of a branch or pass, has "(run 2)" after it only when the step ran more than once on that run's own
  path, as the chooser names a run. A step inside a pass that ran once on it shows no run number, even when other
  passes ran it too. On the root path, a step that ran more than once keeps its run number. A `repeat` block's Pass and
  Completion read `totalPasses` from the block's run that shows, not from its latest run.

- **A task for several people.** _(planned for M38, #6115)_ A task step with more than one task shows, in this order:
  - **Completion** ("Điều kiện hoàn tất"), the rule with its progress: "Needs majority, {answered} of {total}
    answered", "Needs all, {answered} of {total} answered", "Needs any, {answered} answered", "Needs 1 person,
    {answered} answered" or "Needs {count} people, {answered} answered".
  - **Due** beside Completion, once for the group, with the Overdue `StatusTag` in the `attention` tone while any task of
    the group is `open` past it. Every task of a group shares its `due_at`, see
    [a task for several people](task-api.md#a-task-for-several-people), so a due date on each row would repeat one
    value. A single task's Due is drawn by the same `DueTime`, see [which widget](shared-widgets.md#which-widget).
  - **Tasks**, a `compact` `AxisTable` with Assigned to (`PersonName`), State (one `StatusTag` for each row) and
    Outcome, the author's outcome label as text, never a tag, because Axis does not know an outcome's tone. A row folds
    open to Completed by and Ended.

  A task whose state is `closed` ("Đã đóng") shows in the `muted` tone.

- **A block's run.** _(planned for M38, #6115)_ A run of a `parallel` or `repeat` block shows, after Started, Ended and
  Duration:
  - **Completion** ("Điều kiện hoàn tất"), worded as the block's header in the diagram words it: a `parallel` block's
    rule and progress, such as "Needs 2 branches, 1 done", and a `repeat` block's pass progress, such as "2 of 5 done,
    3 active".
  - **Branches** ("Các nhánh") for a `parallel` block, or **Passes** ("Các lượt") for a `repeat` block, a `compact`
    `AxisTable` as the Tasks of a task for several people are, with the columns Branch ("Nhánh") with the branch's
    name, or Pass ("Lượt chạy") with "Pass {pass}", then Step, the step the path is at or ended at, a link to its
    latest run on that path, then State, one `StatusTag` in the tone of the path's state, worded as the instance's
    states. Passes are in pass order, as the pass switcher lists them. A row folds open to Started and Ended, Ended
    reading Not set while the path runs. With no row, the table says "No branch has started." ("Chưa nhánh nào bắt
    đầu.") or "No pass has run." ("Chưa có lượt nào chạy.").
  - The rows are the paths the run started: each path of the instance's `paths` whose `block` is the run's step and
    whose `parentPathId` is the run's own path, created between the run's start and its end. A path's `revision`
    shows nowhere on the page.
  - A list longer than one page, `recordPageSize`, pages and filters by State, with its view in the address under the
    `paths.` prefix and no Columns button. A shorter list has no toolbar.

- **Input and Output**. Both are terms, each name above its value, and a value's table is `ValueTable`.
  A JSON body is a `BodyView`. Hidden values follow [values and masking](process-inspection.md#values-and-masking)
  and [call input kept](process-inspection.md#call-input-kept).
  - Input: a connector call's Request, its method, then `spacing-xs`, then its address on one line, then Query
    parameters, Headers and Body. A package call's input by its values. A decision's the values its conditions read.
  - Output: a connector call's answer from the attempt that settled it, with Status as plain text, then Headers and
    Body. A package call's returned values. The record's changed fields as a diff: the value before on a "−" line on
    the `danger` tint, and the value after on a "+" line on the `success` tint, read as "Changed from X to Y". An
    event it raised, as Event raised and Event fields, which only a `raiseEvent` step raises. Event raised shows the
    event's label, or its name where it has none. The people it
    notified, as Notified, Channels and Subject. A record it created.
    - **Coloured marks**. The "−" is in `dangerText` and the "+" in `successText`, as a
      file's line diff marks them, see [revisions](ai-authoring-in-studio.md#revisions).

  A step that makes nothing has no Output tab.

- **Attempts**. One `compact` table, its columns #, Result (a `StatusTag`), HTTP and Duration, newest
  first. A row folds open through `details` to its Started, Trace ID, error and answer. The tab shows the attempts
  made, never the step's retry policy, which is the author's setting. A call with no attempts shows "No attempts
  yet." in place of the table. An empty cell shows `EmptyDash`.

- **A failed run's Error.** _(planned for M38, #6115)_ The run panel has no Error tab. A failed run's Overview shows an
  Error fact ("Lỗi"), the run's `problem` worded through `shell.stepProblem.<code>` in the reader's language, falling
  back to the stored error. No stack trace or exception message shows, see
  [step errors](process-inspection.md#step-errors-in-inspection). A failed run with no other part has no tab bar. It
  reaches every failed run, on a site's page and on the console's instance, and the instance's failure banner stays.
  What a person needs shows at once, see [tab bars](actions-and-controls.md#tab-bars).

- **Labels.** Step labels come from the texts of the instance's `releaseId`, loaded with
  `GET /api/sites/{path}/texts/{locale}?release={releaseId}`, as the inbox does. The operator console's
  instance reads the same texts from `GET /api/console/releases/{releaseId}/texts/{locale}`, see the
  [console's routes](operator-console.md#api). A step without a label shows its name. Event labels come from
  the same texts, and an event without a label shows its name.

## Process graph

A process is drawn as one graph, with the same layout, cards and controls wherever it shows.

- **One graph**. `ProcessGraphCanvas` draws a process on an instance's Diagram tab and in the process
  designer. React Flow draws the graph, and ELK lays it out. The canvas takes optional block frames and the lanes of a
  block's branches, which hold their steps, and the designer passes none.
- **Layout.** ELK's layered layout, `elkjs`, places the steps in the process's order from left to right. Every
  transition is routed in right angles with rounded corners, and no route crosses or runs through a step. A
  transition back to an earlier step goes round the other steps. No part of a route is shorter than 16 px. The graph
  is laid out with the heights its cards are drawn at.
- **Surface and zoom.** The graph lies on `fillSubtle`, with no pattern. It never zooms in past its own size.
- **What an instance took.** The steps an instance ran and the transitions it took are drawn in `successText`. The
  rest are muted, and their transitions are dashed and thinner. A wait's run took the transition its history output
  names: the timeout, or the entry of the event that arrived.
- **A step's card**. A step is a card on `surface`, and every card is one width. Its type's icon sits in a tile on
  `fillSubtle`, and the type is the icon's tooltip. Its label is bold, at most two lines, then an ellipsis. The whole
  label is in a tooltip and in the card's accessible name. On an instance, the card shows the duration of the step's
  last run. A step run more than once shows its run count with that duration, such as "2 runs, last 1 day 17 hr".
  A duration under a second reads "< 1 sec". A run that has not ended has no duration, so its card shows only the run
  count, or nothing.
- **State icon.** On an instance, a step's state is an icon on the card's top-right corner, on a disc of `surface`
  that cuts into the border. Its words are in its tooltip, and colour is never the only sign:
  - done, a check in `successText`;
  - running or waiting for an event, a clock in `infoText`;
  - waiting for a person, an exclamation mark in `warningText`;
  - failed, a cross in `dangerText`;
  - cancelled, a minus in `textMuted`;
  - not reached, no icon.
- **Border**. Every card has a `borderSubtle` border, whatever its state. The step the instance is at has a thicker
  `primary` border, drawn inside the card so the card keeps its size. That step is chosen when the page opens, and
  the view opens on it. Choosing another step moves the `primary` border to it. In the designer, a step with a
  diagnostic keeps a `danger` border, see [diagnostics](process-designer.md#diagnostics). A viewer's steps show no
  handle dots.
- **Transition labels**. A transition's label sits on the middle of the longest straight stretch of its route, so a
  bent route never puts it on a corner's badge. Its background cuts the line. It is `surface` when the nearest frame
  that holds both of its steps is a block, such as a repeat's frame. Otherwise it is `fillSubtle`, as in a branch's
  lane or outside any frame. The label is the author's `label` of the outcome or branch. Without one, a decision branch shows its name, and the fallback shows
  Otherwise. A wait for an event shows the event's label, or its name where it has none. Each event of a wait for
  several events shows the same way. A timeout shows "After {duration}" ("Sau {duration}"). A
  condition is not written in words, since a generated sentence explains a branch less well than the author's own
  words. The labels come from the [instance detail](process-inspection.md#instance-detail).
- **A wait for several events.** A `waitEvent` step with two or more events has no event of its own in the graph. Each
  entry's transition shows its event's label, or its name where it has none, and the timeout transition keeps "After
  {duration}". The run panel's Waits for lists every event of the wait, joined by the locale's "or" through
  `Intl.ListFormat`, as the waiting and timeout words do. The run words say which event arrived, from the `event` of
  the history output, by its label or its name.
- **A `parallel` block's frame.** A `parallel` block is a compound frame on `surface` with a
  `borderSubtle` border and `radius-base` corners. ELK lays it out with its children inside it, so a transition into
  or out of the block connects to the block as a whole and never crosses its boundary. Its header sits at the top of
  the frame: the icon tile of the `parallel` step type, the block's label in bold on the left, and its completion rule
  with its progress on the right in `textMuted`, clear of the state badge at the top-right corner. A click on the
  header chooses the block and opens its run in the side panel. The frame's body takes no click, so the cards inside
  stay clickable.
- **A `parallel` block's completion progress.** Before any branch runs, the header words the
  rule alone: "Needs all branches" ("Cần mọi nhánh"), "Needs any branch" ("Cần 1 nhánh bất kỳ"), "Needs 1 branch"
  ("Cần 1 nhánh") or "Needs {count} branches" ("Cần {count} nhánh"), or "Until condition" ("Khi đạt điều kiện"). Once
  branches run, it adds the progress: "Needs all branches, {done} of {total} done" ("Cần mọi nhánh, xong
  {done}/{total}"), "Needs any branch, {done} done" ("Cần 1 nhánh bất kỳ, xong {done}"), "Needs 1 branch, {done}
  done" ("Cần 1 nhánh, xong {done}"), "Needs {count} branches, {done} done" ("Cần {count} nhánh, xong {done}") or
  "Until condition, {done} of {total} done" ("Khi đạt điều kiện, xong {done}/{total}"). A branch that its `when` skipped
  is left out of `total`, and `count` is at most `total`, as [the parallel step](process-blocks.md#parallel-step)
  says. Peers join with a comma, see [text](actions-and-controls.md#text). The rule is the step's `completion`, see
  [instance detail](process-inspection.md#instance-detail).
- **Branch lanes.** Each branch of a `parallel` block is a lane inside the frame, full width,
  on `fillSubtle` with a dashed `borderSubtle` border and `radius-base` corners, stacked top to bottom in the order the
  process declares the branches. A lane's header shows the branch's name, in `text` when the branch ran and in
  `textMuted` when it was cancelled or never reached, beside its state as a `StatusTag`: Waiting, Running, Completed,
  Failed or Cancelled in the tones that `stateTone` gives, or Skipped ("Đã bỏ qua") in the `muted` tone when the block
  ran and the branch has no path because its `when` was false. The steps in a lane keep room between their layers, so
  a transition's label shows whole.
- **A block's state and a cancelled step.** A `parallel` or `repeat` block that waits on its
  paths takes the `waiting` run state: Waiting ("Đang chờ"), the tone that `runStateTone` gives and a clock in `infoText`. The amber
  exclamation mark of waiting for a person stays on the human task steps inside its branches, so a reader sees where a
  person must act. A cancelled step or block is muted, its icon and title in `textMuted` and a grey minus on its badge,
  like a step the instance never reached, so a cancelled branch never looks done.
- **A `repeat` block's frame.** A `repeat` block is a compound frame like a `parallel`
  block's, with the steps of its body directly inside it and no lanes. Its header has the icon tile of the `repeat`
  step type, the block's label in bold on the left, its pass progress on the right in `textMuted` and, when it has
  more than one pass, the pass switcher. The state badge sits at the top-right corner. A block's frame is never
  narrower than its header needs.
- **A `repeat` block's pass progress.** When the repeat's history entry records
  `totalPasses`, as `forEach` and `times` do, the header shows "{done} of {total} done", or "{done} of {total} done,
  {active} active" while passes run or wait, and "0 passes" when the total is 0 and no pass ran. Without a total, as
  for `while` and `until`, it never implies one: "{done} done, {active} active" while passes are open, "{done} done"
  while the block waits, such as between passes, "{count} passes done" or "1 pass done" once it completed, and "0
  passes" when it ran no pass. The total is the `totalPasses` of the [history output](process-tables.md#history-output).
- **The pass switcher.** A `repeat` block with more than one pass has a searchable choice in
  its header. It offers "All {count} passes", the default, and each pass as "Pass {pass} ({state})", and its list
  scrolls for a block of many passes. An image that Download makes leaves the switcher out.
  - **All passes.** Each step inside shows its most severe state across the passes, in the order failed, waiting for a
    person, waiting for an event, waiting, running, done and cancelled. A step run again on the same path counts its
    latest run only, so a retry replaces its earlier failure. A card's second line says what goes on before it gives
    its run count and last duration: "{count} passes waiting", "{count} passes running", "{count} runs, 1 failed" or
    "{count} runs, {failed} failed".
  - **One pass.** The states, durations, nested blocks, branches and taken transitions inside the block are those of
    that pass alone, and the steps and transitions it did not reach are muted.
- **Error paths.** A transition that an `onError` entry makes is an error transition, and its label names the kind of
  error: "Call error" ("Lỗi gọi"), "Record error" ("Lỗi bản ghi"), "Expression error" ("Lỗi biểu thức"), "Limit reached"
  ("Chạm giới hạn") or "Any error" ("Lỗi bất kỳ"). A taken error transition is drawn solid in `dangerText`, its arrowhead
  too, never in `successText`, and one not taken stays muted, dashed and thin. The instance took the one that matches
  the error kind in its run's last history output, `{ error, next }`, or else the "Any error" one that leads to the same
  step. A kind this build does not know shows as the API sends it.
- **Block icons and nested frames.** A block's header takes the same icon tile as a step's
  card, at the same size. Frames paint parent before child and below the step cards, so a block inside a branch paints
  above its branch's lane. Only a `parallel` block stacks lanes.
- **Multiple active steps.** Every active path marks its step, so an instance inside a block
  shows one marked step for each running or waiting path. The transitions taken, and the run panel's Came from and
  Went to, are worked out for each path, falling back to the enclosing block for a branch's first run. When two or
  more steps are active inside one block, the Diagram opens framed on that block, never zoomed in past its own size.
  When no block holds them all, it opens with all of them in view.
  Go to the current step is then a menu of the active steps, each as "{label} ({branch})", that moves the view to the
  step and chooses it. With one active step it stays a plain icon button. The menu is an `AxisMenuButton`, as Download
  is.
- **Controls**. `ProcessGraphControls` gives each control a tooltip in the reader's language:
  - Zoom in and Zoom out.
  - Show the whole process.
  - Go to the current step ("Tới bước hiện tại"), on an instance only. It also chooses the current step and opens
    its run.
  - Full screen, the browser's own, left with Esc or Exit full screen.
  - Find a step, a searchable list of the steps in the process's order, at the graph's top left and as wide as a card.
    Choosing a step moves the view to it and chooses it. On an instance, it also opens that step's run, see
    [the instance page](#instance-page).
- **Overview.** At the graph's corner, an overview draws each step in its state's tone and marks the part in view.
  Dragging or clicking in it moves the view.
- **Keys.** While the graph has the focus, + and − zoom, 0 shows the whole process, and F goes full screen. Each
  of those buttons names its key in `aria-keyshortcuts`. Go to the current step has no key.
- **Moves.** Every move of the view is animated over 300 ms. Under [reduced motion](frontend.md#reduced-motion), a
  move happens at once.
- **Download.** In the process designer only, the controls also hold Download, see
  [download](process-designer.md#download). It is an `AxisMenuButton` of SVG and PNG, and its first entry takes the
  focus when it opens.
- **No React Flow controls.** React Flow's own controls and attribution are not drawn, as its MIT licence allows.

## Commands

The instance page runs the operator's commands on the instance and its calls, each with a reason.

- **Buttons.** The page has a Cancel instance and a Retry button for each of those commands that the
  instance detail's `commands` lists. With none listed, it has no button, and a command name the SPA
  does not know is left out.
- **On the heading**. Cancel instance and Retry are `PageActions`' `fold` on the heading's right, after
  Open in Studio. Each is a secondary button, until Open in Studio and both commands all show: then they are
  entries of the More actions menu, see [menus](actions-and-controls.md#menus).
- **Reason.** A button opens a dialog that asks for a reason. The reason is required, must not be
  blank and has at most 500 characters, and Send is blocked until it is valid.
- **Answer.** On success, the dialog closes and the page reads the instance detail again, so it shows
  the new state, tasks, calls and `commands`. On a `400`, `403`, `404` or `409`, the dialog shows the
  problem's title. A `401` shows the sign-in prompt, and any other failure shows a generic text.
- **Retry warning.** The Retry dialog first warns when a call on the instance's current step has
  `failed`, and that call is a package call whose `idempotent` is not `true`. A failed connector call
  gets no warning.

- **Cancel branch and Cancel pass.** _(planned for M38, #6115)_ A row of the run panel's Branches or Passes table whose
  `commands` lists `cancel` has one icon button: Cancel branch ("Hủy nhánh") on a branch, or Cancel pass ("Hủy lượt
  lặp") on a pass. Vietnamese says "lượt lặp" here because "Hủy lượt chạy" is Cancel instance. The icon is the stop
  icon of the `cancel` meaning in `meaningLooks`, named by its tooltip as a row's actions are. The button opens the
  shared reason dialog, titled with its own name, and posts the reason to `{instancesPath}/{id}/paths/{pathId}/cancel`.
  The reason rules and the answer are those of Cancel instance.
- **Cancel task.** _(planned for M38, #6116)_ A row of the run's Tasks table whose `commands` lists `cancel` has one
  icon button, Cancel task ("Hủy công việc"), the same stop icon named by its tooltip. It opens the shared reason
  dialog, titled with its name, and posts the reason to `{instancesPath}/{id}/tasks/{taskId}/cancel`, with the reason
  rules and the answer of Cancel instance. History has no command on a task's row: a person cancels a task, a branch
  or a pass where its part is listed, in the run panel, which a run's Step in History opens.

### Resolve

A call whose `resolvable` is `true` has a Resolve button, whether it is a connector or a package call. A
call that is not resolvable has none, because the server decides what may be resolved and by whom.

- **Dialog.** The button opens a dialog that asks for a reason, with the rules of the other commands,
  and an outcome, `succeeded` or `failed`. The outcome has no default, and Send is blocked until one is
  chosen.
- **Outputs.** For `succeeded`, the dialog shows one input for each declared output of the call,
  labelled with its name and type, with the required ones marked and checked before Send. A `boolean`
  output is a true or false choice, and every other type is text, so a date or date-time is typed as
  the API takes it. The values go out typed: an integer or decimal keeps every digit, a boolean is
  `true` or `false`, and an empty optional output is left out. A `failed` outcome sends no output.
- **Answer.** On success, the dialog closes and the page reads the instance again. On a `400`, the
  message of each `/reason`, `/outcome` and declared `/output/{name}` error shows under its field. The
  problem's title shows above the fields in the dialog, and the message of any other key follows it there. Any other
  refusal shows its title, and any other failure shows a generic text.

## Dead letters

Under the instance list, a Dead letters part lists the process's open dead letters from
`{deadLettersPath}?state=open`, newest first, with the kind, the attempts, the last error and the time
it was dead-lettered.

- **Toolbar.** The table has Search, Filter, Columns and Refresh, a sort on Kind, Attempts, Last error and Created, and
  a pager with a page size, see [tables](tables.md#tables). Search looks in the kind and the last error. Filter has
  every column: Kind and Last error as text, Attempts as a number, and Created as a date. When a load fails, the
  toolbar and Refresh stay.
- **Server.** The widget sends `search`, `filter`, `sort`, `page` and `pageSize`, with `state=open`, to
  the dead letters path, and the server applies them, see [process events](process-events.md#routes). The column keys are the route's field
  names: `kind`, `attempts`, `lastError` and `createdAt`. Created filters by its UTC day.
- **Rows.** The kind shows as the API sends it. With none open, the section shows an empty text.
- **The view's address.** The view lives in the URL under the prefix `deadLetters.`, as `deadLetters.search`,
  `deadLetters.filter`, `deadLetters.sort`, `deadLetters.page`, `deadLetters.pageSize` and `deadLetters.columns`,
  because the URL's plain names belong to the instance list. A new search, filter or sort goes back to page 1. The table
  keeps no saved views, because it has no key. A `state` in the address is not read.
- **Buttons.** A row has a Redeliver and a Discard button for each of those commands that the item's
  `commands` lists, which it does for an open dead letter and a user with the `retry` grant. A user
  with only `inspect` sees no button, and a command name the SPA does not know is left out. Redeliver and Discard
  are icon buttons, see [row actions](tables.md#tables), with their names as tooltips, and Discard is in `dangerText`.
- **Reason.** A button opens the same reason dialog as Cancel and Retry, with the same rules for the
  reason, and posts it to `{deadLettersPath}/{id}/redeliver` or `…/discard`.
- **Answer.** On success, the dialog closes and the list is requested again, so a settled dead letter
  leaves it. On a `400`, `403`, `404` or `409`, the dialog shows the problem's title, such as the `409`
  for a trigger that is not in the active release. Any other failure shows a generic text.
- **Failure.** If the list cannot be loaded, a `403` included, an error shows inside the section and
  the instance list stays usable.

## Errors and texts

The widget shows a failure where it happens, and its words come from the platform texts.

- **Errors.** With nobody signed in, the API answers `401` and the widget shows the sign-in prompt like
  any other call. A `403` shows a message that the user may not inspect the process. Any other failure
  shows a generic load error. On the instance list, that error sits under the toolbar in place of the rows,
  so the person can clear the search or filter that caused it.
- **A missing instance**. A well-formed id that the inspection API answers `404` for keeps the page's
  heading. Under it, one line of body text says "This process instance does not exist, or you cannot open it."
  ("Lượt chạy quy trình này không tồn tại hoặc bạn không có quyền mở.", `shell.inspector.notFound`). On the same line,
  one link, "Go to {page}" ("Đi tới {page}", `shell.record.goToList`), as a missing record's line does, see
  [routing](frontend.md#routing). No save bar and no action shows.
- **Texts.** The platform texts `shell.inspector.*` hold the column headers, the section titles, the
  instance states, the call states (`shell.inspector.callStates.*`), the run states (`shell.inspector.runStates.*`), the task
  states (`shell.inspector.taskStates.*`), the attempt outcomes (`shell.inspector.attemptOutcomes.*`), the step types
  (`shell.inspector.stepTypes.*`), the timeline's sentences (`shell.inspector.happened.*`), the "hidden" text, the "No subject" text, the Process
  label, the empty texts and the messages. `shell.inspector.deadLetters.*` hold the dead letter
  section's title, column headers, empty text and load error. `shell.inspector.commands.*` hold the
  command buttons, the dialog's labels, the reason errors, the retry warning and the resolve labels and
  errors.
- **New texts of the run panel.** _(planned for M38, #6115)_ The platform texts under `shell.inspector.*` gain
  `run.passOf`, `run.runPathOption`, `run.error`, `run.branches`,
  `run.passes`, `run.branch` and `run.pass`. The cancel buttons of a branch and a pass are
  `shell.inspector.commands.cancelBranch` and `cancelPass`. The tabs stay Diagram, History and Data, and a path's
  `revision` shows nowhere.
- **New texts of the Data tab.** The platform texts under `shell.inspector.*` gain `shell.inspector.variables`, the
  Variables fact.
- **New texts of Cancel task.** _(planned for M38, #6116)_ The platform texts gain `shell.inspector.commands.cancelTask`,
  for Cancel task.
- **Page texts**. The tabs, the facts, the Data texts, the timeline's columns and sentences, and the step
  run panel's tabs and terms are platform texts under `shell.inspector.*`, as are the graph's control names, a card's run
  duration and the timeout's label. The pass switcher's and a repeat's progress words are platform texts under
  `shell.inspector.graph.*`, and a pass as a choice is `shell.inspector.run.pathOption`.
