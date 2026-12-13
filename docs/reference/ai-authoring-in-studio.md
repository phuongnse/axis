# AI authoring in Studio

This page describes how an author works with [authoring requests](authoring-requests.md) in Studio:
sending a request, approving its plan, reading its diff and accepting or dropping it, the setting that
lets an agent accept, and how revisions show. The rest of Studio is in [Studio](studio.md).

## The request panel

The request panel is where an author asks AI for a change in words. Ask AI opens the panel, and each sent
request opens its own page.

- **Where.** Ask AI on the application's [band](studio-workspace.md#band) opens and closes the panel. The
  panel is the shared [side panel](shell.md#layout), which the Problems panel also uses.
  It shows only when `studioAi` is true, the field that [`GET /api/me`](security.md#roles-and-the-current-user) answers.
- **Sending.** The author writes what they want in words, in any language, and sends it. A check box,
  "Accept when checks and review pass", asks for auto-accept, and shows only when the application
  [allows it](#auto-accept). Send has no count beside it.
- **Axis counts no requests** _(planned for M35)_. That is why Send has no count, see
  [D150](../decisions/d150-each-authors-own-ai-with-axis-counting-no-requests.md).
- **After a send.** The main area opens the request's address,
  `/studio?app=<application>&view=requests&request=<id>`. The panel stays open and empty for the next request.
- **The request's page.** The plan shows there once AI has written it. What the page shows is in
  [a request's page](#a-requests-page).
- **Notices** _(planned for M35)_. The notices of AI requests open the same address, see
  [tenant notices](notifications.md#tenant-notices).
- **The panel lists no requests.** The panel has no list.
- **The bell and the sidebar** _(planned for M35)_. The [bell](notifications.md#the-bell) tells an author when a
  request of theirs waits for them or ends, and the sidebar's AI requests entry, below, leads to every request.
- **Notification preferences** _(planned for M43)_. The author's [notification preferences](notifications.md#notification-preferences) decide whether these notices show in the bell and come by email.
- **Without an AI connection.** While `connected` is `false` in the [AI status](authoring-requests.md#routes)
  route's answer, two `SectionPart`s in `SectionParts` replace the request form, and Axis counts no requests:
  - **AI connection.** Its line reads "Add an AI connection in Account, and requests you send here run on it. Your account
    with its provider pays for them." Its body is the main `AxisButton` "Set up AI…", a link to `/account?tab=ai`
    that opens a new tab on Ctrl+click. See [AI](platform-pages.md#ai).
  - **External AI app.** Its line explains AI apps that support MCP, and shows the MCP [address](#connected-apps) with
    a copy button, which uses `useCopy`.
- **The AI requests page**. The page lists every request of the application, newest
  first, in one [table](tables.md#tables) with four columns:
  - **Request** is the request's name, as the link to its page. Until AI names it, the name is the first
    sentence of its words, cut at 80 characters with an ellipsis. It has no sort.
  - **State** is a [status tag](shared-widgets.md#which-widget) with the state's one word, as the
    [states table](#a-requests-page) gives it. A fix round reads as Working.
  - **Sent by** is the author's name, read as [a person's name](actions-and-controls.md#text) is.
  - **Sent** is the time the request was sent.

  The table has the full toolbar of a table whose rows grow: Search, which matches a request's name and
  words; Filter on State, Sent by and Sent; Columns and Views; a sort on State, Sent by and Sent, where State sorts in
  the order a request goes through its states; paging such as "1–7 of 7", with a page size; and Refresh.
  Search, filters, sort and paging all live in the address. The page has no control of its own, so Ask AI
  stays on the band.
- **The sidebar's AI requests entry**. AI requests is a parent entry in the sidebar,
  right after History, which opens and folds. Under it are two views of the same table, each a filter kept
  in the address:
  - **All requests** shows every request.
  - **Needs action** shows the requests that wait for the reader: Sent by is you and State is Awaiting
    approval or Ready. The table shows this filter as chips, which the reader may change.

  The sidebar marks Needs action only while the table shows exactly that filter, and All requests otherwise,
  a request's page included. The entry opens by itself while one of its views is open, and a person's choice
  to open or fold it holds until another sidebar entry is marked.
- **Blocked in the State filter and sort** _(planned for M35, #5840)_. The State filter has Blocked and no
  Split, and a sort on State puts Blocked first, before Planning, as a part waits before it plans.

## A request's page

A request's page shows one request: its heading, [the feed](#the-feed) and [the guide](#the-guide).

### The heading

- The heading is the request's name: the first sentence of its words, cut at 80 characters with an ellipsis.
- **AI's name**. Once AI names the request, the heading shows AI's name in place of the
  first sentence, as [the request's answer](authoring-requests.md#routes) gives it.
- The state sits beside the name as a [status tag](shared-widgets.md#which-widget), with its word from
  [the states](#the-states).
- Under the name, `spacing-xs` apart, in `textMuted`, comes the line "AI request".
- **The words.** The request's words in full are the first part of [the feed](#the-feed), with no heading.
- **Co-authors** _(planned for M35)_. The page names the AIs that co-authored the request, in the order they first worked. Axis's agent is named by the model its author's AI used. An outside app is named by the name it registered with. Nothing else on the page names an AI.
- The page checks the request every second until it waits for its author or ends.
- An unknown request shows "This request does not exist."
- **The button to the request panel**. The unknown request's line also has an Ask AI button, for a reader who may
  use AI, which opens [the request panel](#the-request-panel).
- A failed action shows "That did not work. Try again." in an
  [alert](shared-widgets.md#which-widget) under the words, in the request's first part. A failed reply shows it inside its dialog instead, see
  [replies](#replies).

### The states

The page shows one word for the state of a request, the same for every reader. The states are those of
[authoring requests](authoring-requests.md#states). Each word has one tone of a
[status tag](shared-widgets.md#which-widget), which says what the state asks of the reader.

| State              | Word              | Tone        |
| ------------------ | ----------------- | ----------- |
| `blocked` _(planned for M35, #5840)_ | Blocked | `muted` |
| `planning`         | Planning          | `neutral`   |
| `awaitingApproval` | Awaiting approval | `attention` |
| `working`, `fixing` | Working          | `neutral`   |
| `checking`         | Checking          | `neutral`   |
| `reviewing`        | Reviewing         | `neutral`   |
| `ready`            | Ready             | `attention` |
| `accepted`         | Accepted          | `success`   |
| `dropped`          | Dropped           | `muted`     |
| `failed`           | Failed            | `danger`    |
| `noChange` _(planned for M35)_ | No change needed | `muted` |

A fix round reads as Working too.

- **Blocked** _(planned for M35, #5840)_ is a part that waits for the parts it is blocked by. The tag alone says
  so, with no icon beside it.
- **A split request has no state of its own** _(planned for M35, #5840)_. It reads Working while one of its parts has
  not ended. Once all have ended it reads Accepted if one was accepted, else No change needed if one found no change is
  needed, else Dropped.
- **One tag for every request** _(planned for M35, #5840)_. `AuthoringRequestStateTag` draws a request's state, its word
  in its tone's status tag, on the page's heading, in the AI requests table and in the Parts of a split request.

### The feed

The page reads as one story, from top to bottom, like an issue. The page has no tabs and no stages bar.
Each part after the words has a heading. A `borderSubtle` rule sets each part apart from the part before it,
as [`SectionParts`](shared-widgets.md#which-widget) draws it.

- **The words.** The request's words come first, with no heading. The alert of a failed action comes under
  them, when there is one.
- **The words of a split request** _(planned for M35, #5840)_. On a part of a split request, the facts come first
  and the words have a heading, see [a split request](#a-split-request).
- **Change of plan.** One part for each comment that asked for another plan, oldest first. Each part shows
  only the comment's words.
- **Plan** is described in [the plan](#the-plan).
- **Work** is described in [the Work part](#the-work-item).
- **Result** shows once a ready or failed request has checks, and on an accepted request. It is described in
  [the diff](#the-diff).
- **Dropped** is no part of its own. The state tag says it.
- No part has a status mark. No part has a line of who did what and when. Nothing folds, so no part has a
  Show or Hide button.
- **The story is oldest first** _(planned, #6131)_. The page is the request's story, as an issue reads: the
  request, then what followed.
- **A part shows once it has something to show** _(planned, #6131)_. A part with nothing to show has no heading
  and no body, as the Result part has none before its checks.
- **An event with no body is no part** _(planned, #6131)_. An event that has no words to show, such as a Dropped
  item, is no part of the feed.
- **The platform's audit is where who did what is read** _(planned, #6131)_. No line of the feed says who did what
  and when. The platform's audit is where that is read.
- **Every other part has one line under its heading** _(planned, #6131)_. The line says what the part holds, the
  same for every reader and every state. The lines read:

| Part           | Line                                              |
| -------------- | ------------------------------------------------- |
| Change of plan | What the plan should do differently               |
| Plan           | What AI plans to change in the application        |
| Work           | The steps AI takes on the draft                   |
| Result         | The checks, the review and what the draft changes |

- **For what the engine adds** _(planned for M35)_. A request that ends in `noChange` shows no Work part.
- **Parts of a split request** _(planned for M35, #5840)_. A split request shows a part, Parts, in place of Work, see
  [a split request](#a-split-request).

### The Work item

The Work part shows once the plan is approved. Its heading line reads "Fix round <n>" while AI fixes, and nothing
else. Its body line says what runs now while AI works. The part has no fold and no line of its steps' count and time.

- **The body is the History alone** _(planned, #6131)_. The part has no running line and no "Fix round" heading
  line. Its body is [the History](#the-history) alone, whose newest row is the step that runs, and its one line is
  the Work line of [the feed](#the-feed).
- While AI works, the body line is the running step in present words. The request's state picks the words:
  "Changing the draft" while it is `working`, "Fixing the draft", "Checking the draft" and "Reviewing the draft".
- When the work stopped, an alert in the part says "AI could not finish this request.", with the failure as its
  message.
- **For an outside app's request** _(planned for M35)_. The body line is the [app's line](#an-outside-apps-request).
- **Questions, diagnosis and findings** _(planned for M35)_. While AI waits for an answer, the body line reads
  "AI has a question for you", with the question under it. While a fix round diagnoses the checks, the body line
  reads "Finding out what failed". Findings that the review followed from the round before show with the round's
  findings, see [what the review found](#what-the-review-found).
- **The History** always shows under the body line, when the request has steps, see [the History](#the-history).

### The History

Under the Work part's line comes the request's History, a table of its steps, newest first. Its columns are Step,
Result, Started and Duration.

- The table has no paging, search or filter. It is a small table, part of one request, see [tables](tables.md#tables).
- Duration reads "40 s", "3 min" or "1 h 5 min" in the reader's language. A step that is still running
  shows an em dash.
- The words of a step come from its kind and its outcome, and never from AI. Examples are "Wrote a plan",
  "Changed the draft", "Checked the draft", "Fixed the draft", "Reviewed the draft", "Asked for another plan:
  “<comment>”", "Asked for changes: “<comment>”" and "Asked AI to make the change again".
- The results read "Plan written", "Saved", "All scenarios pass", "Refused" or "Ran out of time". The only free text is
  the author's own comment in a step.
- **A review's result** _(planned for M35, #5208)_ reads Passed or To fix, the words of the Result's Outcome row, see
  [checks and review](#checks-and-review).
- **Writes that follow each other.** Writes that follow each other fold into one group row, as
  [folding group rows](tables.md#tables) says. The row reads "Wrote 3 resources", or "Changed 3
  resources" when one of them is a delete. Its Result is the outcome the writes share, or "Results differ". Its
  Duration runs from the first write's start to the last write's end.
- **Each write.** Each write is a row under its group, with its own Result, Started and Duration.
  It reads "Wrote <resource>", or "Deleted <resource>" for a delete, and names its resource with [`ResourceReference`](shared-widgets.md#which-widget), so the
  name is the only link and the kind is muted.
- **An outside app's steps** _(planned for M35)_. For an outside app, the plan step reads "Proposed a plan".

### The guide

_(planned, #6131)_

The bar at the foot of the page guides the author. It is an
[action bar](actions-and-controls.md#buttons) with at most one main action and the other actions before it. Actions
that do not fit fold into More, and [what comes next](actions-and-controls.md#what-comes-next) gives the rule for every
screen. Drop… sits in the bar, never in the heading.

- **Who sees it.** The bar shows only to the request's author, and only while the request has an action for them. An
  accepting, accepted, dropped or no-change request has none, and a reader who is not the author sees no bar.
- **Its words** say only what the state tag cannot: the reason for the main action, what happened, or how far the parts
  or the questions are. Each is one short sentence with no full stop, and a state with no such words has none.

| State                                         | Words                                                    | Main action                                                                                                       | Others                                                              |
| --------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| AI writes the plan, works, checks or reviews  | none                                                     | none                                                                                                              | Drop…                                                               |
| The plan waits, for its author                | none                                                     | Approve plan                                                                                                      | Drop…, Change the plan…                                             |
| The plan waits with questions, for its author | "1 question to answer", or "<n> questions to answer"     | Answer…, which opens the reply as "Answers"                                                                       | Drop…                                                               |
| The plan proposes a split _(planned for M35, #5840)_ | "Too large for one change, so AI suggests <n> parts" | Approve the split                                                                                         | Drop…, Change the plan…                                             |
| The parts run _(planned for M35, #5840)_      | "<n> of <m> parts are done"                              | none                                                                                                              | Drop…                                                               |
| A part is blocked _(planned for M35, #5840)_  | "Starts once the parts it is blocked by are done"        | none                                                                                                              | Drop…                                                               |
| AI waits for an outside app _(planned for M35)_ | The app's line, as [below](#an-outside-apps-request) gives it | none                                                                                                         | Drop…                                                               |
| Ready, a finding must change _(planned for M35)_ | "1 blocking finding", or "<n> blocking findings"         | Ask AI to fix it, which asks for changes with "Fix what the review found must change:" and each blocking finding as the comment | Drop…, Ask for other changes…, Accept anyway…, see [the diff](#the-diff) |
| Ready, passed _(planned for M35, #5208)_ | none, as the Result shows the verdicts                   | Accept                                                                                                            | Drop…, Ask for other changes…                                        |
| Ready, an accept met a conflict               | Resources changed since AI read them                     | Make the change again                                                                                             | Drop…                                                               |
| Failed                                        | none                                                     | Send again, which sends its words and its auto-accept choice as a new request, and opens it                       | Drop…                                                               |
| AI asks a question _(planned for M35)_        | "AI has a question for you"                              | Answer…, which opens the reply as "Answer"                                                                        | Drop…                                                               |
| AI waits for the usage limit _(planned for M35)_ | "Paused until <time>. AI carries on then"             | none                                                                                                              | Drop…                                                               |

### Replies

A reply that asks for words opens a dialog drawn by [`ReasonDialog`](shared-widgets.md#which-widget). It takes up
to 2,000 characters, and its dialog has Cancel. A failure shows inside the dialog.

- **Change the plan…** is a secondary action for a plan that waits with no questions. Its `medium` dialog,
  "Change the plan", asks "What should the plan do differently?", and its button is **Ask for a new plan**.
- **Answering a question** _(planned for M35)_. **Answer…** is the main action while AI waits for an answer. Its `medium` dialog, "Answer AI's question",
  asks for "Answer", and its button is **Send the answer**. It sends the answer route, see
  [authoring requests on NexKit's engine](authoring-request-engine.md#what-the-engine-adds).
- **Answer…** is the main action while the plan has questions. Its `medium` dialog, "Answer the plan's
  questions", asks for "Answers". Its help says "AI writes the plan again with your answers, and you
  approve it." Its button is **Ask for a new plan**, and it sends the answers as a change of plan.
- **Ask for other changes…** is a secondary action for a ready draft with no conflict. Its `medium` dialog,
  "Ask for other changes", asks "What should AI change?". Its help says "AI works on the same draft with your
  comment, then the checks and the review run again." Its button is **Ask AI to change it**.
- **Drop…** is a secondary action that opens a `small` dialog, "Drop this request?". It says that AI stops
  working on the request and that its draft is deleted. It has Cancel and no field, and its button is **Drop**, in the
  destructive tone. A failed drop shows in the request's first part, see [the feed](#the-feed).
- **Send again** is the main action of a failed request. It sends the request's words and its auto-accept choice as a new
  request, and opens that request's page.

### A split request

_(planned for M35, #5840)_

A request whose approved plan is split into parts has no state of its own, see [the states](#the-states) and
[splits](authoring-requests.md#states). The page shows the parts, and the author opens each as any request.

- **The story.** The request, then the Plan, then Parts in place of Work, as the request has no draft of its own. The
  Plan keeps the approved plan, and its Suggested split drops once the Parts show the parts.
- **The Parts.** A `SectionPart` with the heading Parts and the line "The request is too large for one change, so it
  is split into these parts", the same for every reader and every state. Its body is a headless `AxisTable` of one
  column with no paging, in the plan's order. Each row is the part's title as a `Link` to its request's page, with its
  `AuthoringRequestStateTag` right after it, as a page's heading has its title then its tag. A row has no number, no
  header, and no State or Blocked by column, as an issue's sub-issues read.
- **A part is done** once it is accepted or needs no change. The bar's count reads that.
- **The bar.** While the parts run, the bar reads "<n> of <m> parts are done", has no main action and offers Drop… to
  the author.
- **No Result.** A split request has no Result, as it has no draft.
- **A part is one request.** Each part has its own plan, draft, checks and review, and the author approves it as any plan.
- **A part's facts.** A part's page starts with its facts, the page's first part as
  [facts as the first part](shell.md#page-header) says: a `TermList` strip of Parent request, the split request it
  belongs to, Blocked by, the parts it needs, and Blocking, the parts that need it. The split's plan fixes these
  relations, so each fact shows for as long as the part lasts, whatever its state or theirs. A fact with no request
  does not show: the first part has no Blocked by, and a part no other part needs has no Blocking. Each request is a link
  to its page with no state tag, and several read as one line through `LinkList`. What the part waits for now is the
  bar's to say: a blocked part's bar reads "Starts once the parts it is blocked by are done".
- **The request's words** below a part's facts are no longer first, so they have the heading Request and the line "What
  this request asks AI to change in the application", as every part after the first has.

### An outside app's request

_(planned for M35)_

Axis's agent never works on a request that an outside app is working on. The app goes on with its own
request, also after a reply on the web, see [states](authoring-requests.md#states). A reply on the web is kept
for the app to read.

While the request is in `planning`, `working` or `fixing`, the page shows no spinner. Its author reads
"Go on in <app>, and it reads what you asked here." Anyone else reads "Its author goes on with it in <app>."
Only the first line is the bar's words, shown to the author. Both are the first line of the Work part.

## The plan

A request waits for its author's approval of the plan before any change is made. The plan says what the
application will change, so its author can decide. The page shows it as the Plan part of [the feed](#the-feed), after the
request's words and any Change of plan parts.

The Plan part shows the plan in each of its states.

- While AI writes the plan, the part reads "AI is reading the application and writing a plan. Nothing changes
  until the plan is approved."
- **The plan always shows in full.** The plan shows its summary, then its groups, always, as [the plan's groups](#the-plans-groups) gives them, while the plan waits and once it is approved. It has no fold and no line that says when it was approved.
- **A plan that finds no change.** Its reason shows under the summary, under the bold heading **Why no change is needed**. The plan has no changes, so it shows no groups.
- **The summary.** The summary sits under the Plan heading in every state once AI has written the plan.
- **The summary's words** _(planned for M35, #5840)_. The summary says only what the application will change, such as "Add suppliers with their contacts, a supplier on each purchase request, and a weekly report of spend by supplier." It never says how the request is handled, such as that the plan splits it: the Suggested split and the bar say that.
- **Earlier comments.** The comments that asked for another plan are the Change of plan parts, placed before Plan, oldest first. Each part shows only its comment, as the author wrote it.
- **A failure before approval.** A request that failed before its plan was approved stops here, in the Plan part, with its failure alert.

The bar offers the author these actions while the plan waits.

- **Approve plan** starts the work.
- **Approve the split** _(planned for M35, #5840)_ replaces Approve plan while the plan proposes a split. It approves the
  plan and the split together, and the parts become requests of their own, see [a split request](#a-split-request).
- **Change the plan…** asks for another plan with the author's comment. It is also how an author declines a split, such
  as with "Do it in one request". The bar has no action of its own for that.
- **Drop…** ends the request.

Only the author of the request approves its plan.

### When a plan counts as too large

_(planned for M35, #5840)_

A plan may propose a split, as [splits](authoring-requests.md#states) gives its shape and its bounds.

- **When.** A plan counts as too large when one Change step cannot build, check and review the whole request well within
  one request's budgets (`Ai:RequestTimeout`, `Ai:RequestTokenBudget`, the working calls and the review calls), and the
  work can be split into parts that each stand alone: each part compiles, passes its scenarios, and can be reviewed and
  accepted on its own.
- **Never by resource count alone.** One cohesive change whose resources only work together, such as an entity with its
  form, page, rules and scenarios, stays one request. A request that bundles separate capabilities or stages, such as a
  new entity and page, wiring it into another entity and adding a report, splits into those parts, so each is easier to
  approve, review and undo.
- **What a split plan writes.** It writes `changes`, `decisions` and `risks` about the whole request, so the author can
  decide whether to split. `checks` and `details` may be left empty, because each part writes its own plan when it runs.
- **Questions never split.** Choices AI cannot settle stay `questions`. A plan with unanswered `questions` proposes no
  parts: the author answers them first through **Answer…**, and the new plan decides whether to split.
- **No change never splits.** A plan with `noChange` proposes no parts.
- **Where it shows.** Suggested split and Approve the split show only when the plan has no `questions` and the split is
  not yet approved.

### The plan's groups

A plan with questions waits for its author's answers. While it has questions, the page offers **Answer…**
and no **Approve plan**.

The groups of the plan follow in this order and always show, with no button to fold them. Each has a bold heading in the text colour, and it shows only
when it has something to show.

1. **Questions** are what AI cannot decide alone. Each question has its options under it, with the
   recommended one marked.
2. **What changes** is what the application will do differently, one bullet each, in words only.
3. **Decisions to check** _(planned for M35, #5208)_. They are the choices AI made that the request did not settle. Each
   is one entry that reads on one line: the choice, then why, as one paragraph that wraps.
4. **Risks and limits** are what the change does to the data and the people already there, and where it stops.
5. **Acceptance criteria** _(planned for M35, #5208)_. They say how the result will be checked, as a plain list.
6. **Checklist** gives each item of Axis's checklist, then how the plan meets it.
7. **Suggested split** _(planned for M35, #5840)_. It is a bulleted list of the parts' titles, with no number, no summary
   and no line of what blocks a part, right before Implementation notes. It shows only while the plan has no questions
   and the split is not approved.
8. **Implementation notes**, one bullet each.

- **Entries** _(planned for M35, #5208)_. Every bulleted group of a plan is drawn through
  [`EntryList`](shared-widgets.md#which-widget), so a decision's reason goes on after it in the same line.
- **No Checklist group** _(planned for M35, #5208)_. The plan will not show Axis's checklist, which is the same for
  every request, so item 6 goes. Its answers, `plan.checklist`, are for the review, see [checks and review](#checks-and-review).

A question is one that AI leaves to its author. A decision is a choice that AI made, which its author may undo.

## The diff

The Result part shows after the Work part, on a ready, failed or accepted request that has checks, so its author can
decide. It shows how its checks and review went, and what the request changes. Its parts come in this order: the
accept's status, or its [conflict](#accepting), when the request has one, then the checks and the review, then what
changes. [Preview the draft](#preview-the-draft) comes last.

### Checks and review

Two lines come first in the Result part, after an accept's status or conflict when there is one: Checks and Review.
Each has its name in bold and its verdict as a
[status tag](shared-widgets.md#which-widget). The verdicts start in one column, so the tags line up. Each
line's summary sits under it, across the columns and flush with the name.

- **Checks** reads Passed (`success`) or Failed (`danger`). Its summary reads "All scenarios pass" with no
  count, "1 of 2 scenarios pass", "The scenario fails." for one scenario, "The scenario run failed." when the
  run failed with no failed scenario, "Package tests fail", or a compile's problems, such as "It does not compile: 2 problems".
- **Review** reads Changes requested (`attention`) when the review asked for changes. It reads No changes requested
  (`success`) when the review passed, or Not reviewed (`muted`) when a ready or accepted request had no review. A review
  that asked for changes has the summary that the review wrote as its summary. A passed review shows no summary.
  When Not reviewed, the author reads "Connect your AI to have a second AI review changes.", and anyone else
  reads "No second AI reviewed this change, as its author has not connected their AI."
- The review never reads Approved. Only the author approves a change, by accepting it.
- A failed request whose review did not run shows no Review line.

The checks' detail shows under its line, inside it and indented `spacing-md`, with no button. It shows the compile's
problems through [`StudioProblemList`](shared-widgets.md#which-widget), then the results of the scenarios,
see [scenario results](#scenario-results). Each scenario's name links to it. The problems are grouped by file, each file a heading with its problems as bullets under it, and each problem has its severity tag after the bullet.
`spacing-xs` parts the lines of one group, and `spacing-sm` parts the review from the checks.

### The Result's groups

_(planned for M35, #5208)_

The Result starts with two groups, after an accept's status or conflict when there is one: **Checks**, what a machine
ran, and **Review**, what a second AI judged. Each sits under its bold name, as a pull request's checks and reviews sit
beside its merge button, so a judgement never reads as a check that ran.

- **The tables.** Each group is a headless, compact `AxisTable` of one column. A row is its name with its verdict as a
  [status tag](shared-widgets.md#which-widget) right after it, `spacing-xs` apart. A row has no summary: its counts and
  reasons are in its details.
- **Checks** has Compile, Package tests and Scenarios. Package tests show only for a draft that changes a package's
  files, as only those are tested. A check reads Passed (`success`), Failed (`danger`) or Not run (`muted`).
- **Review** has Outcome, then Acceptance criteria, which shows only when the plan has some, then Checklist, Axis's
  checklist that the plan answers. Outcome reads Passed (`success`), To fix (`attention`) while a blocking finding is
  open, Not reviewed (`muted`) or Not run (`muted`). The criteria and the checklist read Met (`success`), Not met
  (`danger`), Partly checked (`attention`) when the review could not check one, Not checked (`muted`) when no review ran,
  or Not run (`muted`).
- **Details.** A row folds open to its details only when it has something to show:
  - the compile's problems, through [`StudioProblemList`](shared-widgets.md#which-widget), grouped by file, each file a
    heading with its problems as bullets under it and each problem's severity tag after the bullet;
  - each package's tests and the scenario results, see [scenario results](#scenario-results);
  - the review's summary and its findings, blocking first, see [what the review found](#what-the-review-found);
  - the criteria and checklist items that are not met or skipped, each with the reviewer's reason after it;
  - on Not reviewed, why no second AI reviewed the change: "Connect your AI to have a second AI review changes." to the
    author, and "No second AI reviewed this change, as its author has not connected their AI." to anyone else.

  A clean compile, criteria or a checklist all met, and a row that did not run have no details and do not fold, so
  nothing the plan states shows twice.
- **Open at first.** A row that failed or asks for a look, and Not reviewed, is open at first, through `AxisTable`'s
  `openAtFirst`. Both groups keep the room for folds through `foldRoom`, so their names start in one line.
- The review never reads Approved. Only the author approves a change, by accepting it.

### What the review found

_(planned for M35, #5208)_

The review's findings and outcomes are the details of the Review group's rows, never again under their file in
[what changes](#what-changes).

- **Outcome** has the review's summary, then its open findings in one flat list, blocking first. Each finding is an entry
  led by its kind, **Blocking:** or **Suggestion:**, then its words. A finding about a file ends with its resource, as a
  [`ResourceReference`](shared-widgets.md#which-widget), which opens the resource at the finding's path.
- **Acceptance criteria** and **Checklist** have one entry for each item not met or skipped, in the plan's or the
  checklist's order. Each starts with its outcome: **Not met:** or **Skipped:**, which means the review could not check the item.
- **A reviewer's reason** goes on after an item that is not met or skipped, in the same line and in the text colour, as
  one thought reads: "Not met: A request over 1000 still goes to review. A request of 1200 is approved at the first step."

Each lead has an icon, which [`ReviewMark`](shared-widgets.md#which-widget) draws:

| Lead       | Icon             | Colour        |
| ---------- | ---------------- | ------------- |
| Blocking   | Exclamation mark | `dangerText`  |
| Suggestion | Bulb             | `warningText` |
| Met        | Check            | `successText` |
| Not met    | Cross            | `dangerText`  |
| Skipped    | Dash             | `textMuted`   |

The icons are outlined. Only the icon takes the colour, and the word and its colon stay in the text colour. The
icon is hidden from assistive technology, which reads the word. Each item keeps its bullet, and the icon sits
`spacing-xs` before the word, after the bullet. An icon goes with text only for a status or a severity, as
[buttons](actions-and-controls.md#buttons) allows. [`EntryList`](shared-widgets.md#which-widget) draws the entries.

### What changes

[`StudioChanges`](shared-widgets.md#which-widget) draws the request's diff, as [revisions](#revisions) describes its files.

- **Open at first**. A request's files open at first, since its author decides on them. The
  Accept bar stays at the foot of the window.
- **A file's header** _(planned for M35, #5208)_ has `spacing-xs` above and below its fold, as tall as a block's title
  row, and a `borderSubtle` rule parts it from the diff while the file is open. The files sit `spacing-sm` apart.
- The name is no link, because the resource in the application is the version before the draft.
- A layer file is named by the module resource it changes, with the layer applied. The elements the layer added,
  changed or removed are listed under the name, each with its mark. A mark has the accessible name that the
  [customization layers](customization-layers.md#in-studio) editor gives it. The page offers no Reset to module.
- The diff comes from [the request diff](authoring-requests.md#routes). The page reads it again when the request
  moves on.
- **Pointers.** A pointer to a resource that only the draft adds reads by its name and kind, as the diff names it. A
  test result or a History row can point to one. The pointer is a link to the resource's block in the Result's diff, whose
  address is the page's address with the block's anchor. A click opens the block if it was folded and scrolls to it. After
  the accept the resource is in the application, so the pointer links to the resource in Studio, as it does on every other
  page. The page gives its diff to `DraftResourcesContext` while the request is not accepted, and
  [`ResourceReference`](shared-widgets.md#which-widget) reads it.
- **Pointers in a finding and a plan's note** _(planned for M35)_. A finding and a plan's implementation note point to a
  resource that only the draft adds as a test result does, once a finding names its resource and a note is more than text.

### Scenario results

Each scenario result has its outcome as a status tag in a column of its own: Passed (`success`), Failed (`danger`)
or Skipped (`muted`). Then come its name, its kind and its time. The name is a link, and the kind and the time are
muted, each `spacing-xs` from the last.

- **A package test reads the same** _(planned for M35, #5208)_. A package test's result is drawn as a scenario's, through
  one `ResultList` of two columns: the outcome tag in a column of its own, so the tags line up, then the name in the text
  weight, its place (`FileAtLine`) and its time muted, and its message under them in the text colour. A skipped
  scenario's name is in the text weight too. This holds wherever `StudioTestResults` shows: a request's checks, a
  package's Tests tab and a publish's or validate's scenario results.
- A skipped contract scenario belongs to a module, so its name stays text.
- The time is a length of time in the same words as [the History's Duration](#the-history), such as "40 s".
- A failure adds one sentence under the name, in the same column and in the text colour. It says where and why, such as
  "Failed at step 2: The purchasing system did not answer at its test address."
- The band's Run tests draws its results the same way, see [running tests](studio-running-tests.md#running-tests).

### Preview the draft

**Preview the draft** is a `secondary` button after the diff. It shows while the request is ready, to its author,
and only when the deployment has a preview host, `studioPreviewHost` in [`GET /api/me`](security.md#roles-and-the-current-user).

- It sends [the draft preview](authoring-requests.md#routes) and follows it as the band's Preview does, with
  `StudioRequestStatus`.
- Once the preview succeeds, its status line ends with one link for each site on the preview host, named by the site,
  such as "The preview is ready. Open Purchasing". The links are the band's own, see [publishing](studio.md#publishing).

### Accepting

- **Accept** sends the accept and shows its status: "Accepted. The change is in the application and in History. It is
  not live until someone publishes." or "Not accepted. Nothing in the application changed." When it succeeds, the page
  reads the request again.
- **Accept anyway…** _(planned for M35)_ shows while an open blocking finding remains. It opens a `medium` dialog,
  "Accept without these changes?", which says "AI's review asked for these changes. The draft goes into the
  application without them." The dialog lists only the open blocking findings, drawn as
  [the Outcome row](#what-the-review-found) draws them, with no suggestions. Its buttons are **Accept anyway** and
  Cancel, and it sends the same accept route. The reason is that the reviewer is an AI and may be wrong, and the author
  answers for the change.
- **A conflict** shows a warning alert, "Someone changed these resources after AI read them, so nothing was accepted:",
  in place of "Not accepted". It shows only for the accept that the page follows in this visit, so after a reload the
  request reads as Ready. It has one bullet for each resource: the resource's title, then who changed it and when. A
  bullet with no author shows only the title. The title is the name the resource has in the resource list, or its
  file while the list loads. The bar then has Make the change again and Drop…, and no Accept.
- **A link to the resource.** Each bullet's title is drawn by the
  [`ResourceReference`](shared-widgets.md#which-widget) widget: a link to the resource in Studio, with its kind muted
  after it. A package file, and a resource the list has not loaded yet, is plain muted file text with no link.
- **Make the change again** is the bar's main action after a conflict. It sends the
  [retry](authoring-requests.md#routes) route. AI makes the change on a new draft from the folder as it is now, and the
  checks and the review run again. The page then shows the request as working, and it forgets the accept it followed.

### A failure

A failed request shows the alert "AI could not finish this request." after the Plan. Its message is the reason the
request failed, in words. The checks and the diff follow, as above. The reason comes from the newest step that
ended, by its kind and its outcome:

| Newest step                       | Reason                                                       |
| --------------------------------- | ------------------------------------------------------------ |
| A check that failed               | The checks still failed after the last fix round.            |
| A review that asked for changes   | The review still asked for changes after the last fix round. |
| Outcome `overBudget`              | The request used up its token budget.                        |
| Outcome `timedOut`                | The request ran out of time.                                 |
| Outcome `tokenEnded`              | Its author's sign-in ended before AI finished.               |
| Outcome `noPlan`                  | AI did not write a plan.                                     |
| Outcome `notAccepted`             | The draft could not be accepted.                             |
| Any other outcome                 | A step did not finish.                                       |

## Auto-accept

Auto-accept lets the agent accept its own drafts in an application, as an automatic merge does.

- **The setting.** "Let AI accept its own drafts" is a switch that is the last part of the application's
  Settings form, after File storage. It saves on its own, apart from the manifest's Save, through
  [the authoring API](authoring.md#application-settings). It is off by default.
- **Who changes it.** Only a person with the publisher role. An author without it sees the value, with
  the switch disabled. Each change writes an audit record with the person, the application and the new
  value.
- **Where it is kept.** In the tenant database, with the application, not in a resource file, so no
  tool and no draft can change it, and an agent cannot give itself the right to accept.
- **What it allows.** The agent accepts a draft only under the rules of
  [accepting](authoring-requests.md#accepting). An accepted draft is still not live until a person
  publishes.

## Revisions

Studio shows the application's [revisions](revisions-and-drafts.md#revisions), so an author sees who
changed what and can undo it.

- **History.** The History entry of the sidebar lists the application's revisions, newest first: the
  summary, who, when, and through which client. A revision the server made, such as the start of
  history, shows System as its author and no client. The list is a [table](tables.md#tables)
  paged on the server, [20 revisions at a time](authoring-revisions.md#list), with Search, Filter, Columns,
  Refresh, a sort on Who, When and Through and a pager with a page size. All of them live in the address. A revision's summary opens its diff as a page of
  its own, at `&view=history&revision=<id>`, with History still marked in the sidebar. The page shows
  each resource the revision changed with **Added**, **Changed** or **Removed**. A loaded revision has no link back, because the sidebar's marked History
  entry and the browser's Back lead back. A revision that does not exist shows one line with a link to History.
- **One diff**. Every Studio diff, a revision's, a request's draft and the publish
  page's, shows each changed file as a block with a `borderSubtle` border and the base radius. The block's
  header holds the fold, a `Chevron` icon button that points right when the file is folded and down when it is
  open. The button is named "Show changes to <name>" or "Hide changes to <name>". Then come the file's name in
  bold, its kind in `textMuted`, and its change. A package's file reads "Package file", or "Tệp của gói mở rộng" in
  Vietnamese. A resource that only a draft adds takes the name its change carries. The header ends with the
  file's line counts: "+7" in `successText` and "−2" in `dangerText`, which assistive technology reads in full as
  "7 lines added, 2 lines removed". Under the header come who changed the file, then the file's summary in words,
  then its diff. The diff fills the block, with no frame of its own, and is drawn while the file is folded, so the
  header keeps its counts. A count of zero is left out, so a file added whole shows only its added lines. A revision's
  and a request's files open at first. The publish page folds its files at first, as it lists many.
- **Focus**. The diff draws no focus ring of its own. Its block draws one `focusRing`
  ring round the whole file while the diff has focus, from a click or the keyboard alike, as an editable region's
  focus shows.
- **A file's diff**. A package file shows as one column in Studio's one code editor,
  `CodeEditor`, read-only and coloured by the file's language. It is as tall as its text and scrolls only
  sideways, so a wheel over it scrolls the page, as [scroll areas](actions-and-controls.md#scroll-areas) says. It
  marks no current line.
- **Removed and added lines**. A removed line sits on the `danger` tint, after a "−" in
  `dangerText`, with its code in the text colour, because a language's colours fall below 4.5:1 on that tint in
  light mode. An added line sits on the `success` tint, after a "+" in `successText`, with its code in its
  language's colours. A run's changed field uses the same tints and marks.
- **Changed words**. In a line whose words changed in part, the changed words are
  underlined with a thin line in `successText` or `dangerText`. A line added or removed whole has no underline, and
  nor does a line whose only change is its spaces, such as the indent of a bracket that the diff kept.
- **Line numbers**. A changed file numbers its lines in two columns, one for the text
  before and one for the text after. An unchanged line has both numbers, a removed line the first and an added
  line the second. A file added or removed whole has one column of numbers. The last line break of a file makes no row.
- **Unchanged lines fold**. A run of 4 or more unchanged lines folds to one row, "Show
  `<n>` unchanged lines", or "Xem `<n>` dòng không đổi" in Vietnamese. The row is in `primaryText` on `canvas` and
  underlines on hover. The fold keeps 3 lines on each side of a change, and a click or the keyboard opens it.
- **A resource's JSON**. A resource's JSON, indented, shows in the same line diff as a
  package file.
- **Undo.** Each revision but the start of history, which the server names on every page and under any
  filter, has **Undo**, under the rules of
  [undo](revisions-and-drafts.md#undo). It runs at once, and the undo is itself a revision that can
  be undone. A revision that cannot be undone alone names the later revisions that block it, each with
  its summary, author and time, and nothing is undone.
- **Publishing.** The publish page lists every file that differs from the live release, as the blocks of
  [One diff](#revisions). Each file shows "Changed by" and each person who changed it since the release,
  in the order of their first change. An AI request is "the AI request “`<name>`”", a
  link to its page, with the request's name as [the heading](#the-heading) gives it. A change the server recorded reads System, as it does in History. An AI request that cannot
  be read names the person who accepted it instead. A file that no revision changed since the release has no
  Changed by line. The list comes from the [live diff](authoring-revisions.md#live-diff). The page is described
  in [publishing](studio.md#publishing).
- **The reader in Changed by**. Changed by names the reader as [a person's name](actions-and-controls.md#text)
  is, followed by "(you)".

## Connected apps

A tenant administrator manages outside MCP clients, see
[client registration](mcp-server.md#client-registration). The request panel ends, under a rule, with
**External AI app**. Under it, in `textMuted`, comes the sentence "An AI app that supports MCP can work
on your applications once your administrator allows it. Give it this address:". The address, in code style,
`https://<tenant host>/mcp`, with a copy button, comes on a row of its own under that line.

- **Without an AI connection.** While the author has none, the panel shows this address
  once, in its External AI app part, see [the request panel](#the-request-panel). The address comes only from `mcp` of
  the AI status route. When that read fails, no address shows.
