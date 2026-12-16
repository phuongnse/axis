# Authoring requests on NexKit's engine

This page gives how the agent host runs an [authoring request](authoring-requests.md) on NexKit's engine: the state
document it keeps, how the engine's states, events and actions map to Axis, Axis's policies and what the engine adds.
It follows protocol 1.1 of the engine and uses its names word for word, as
[the engine](https://github.com/phuongnse/nexkit/blob/v7.4.0/docs/engine.md),
[its states](https://github.com/phuongnse/nexkit/blob/v7.4.0/docs/engine-states.md),
[its events and actions](https://github.com/phuongnse/nexkit/blob/v7.4.0/docs/engine-events.md) and
[its runners, policies and hosts](https://github.com/phuongnse/nexkit/blob/v7.4.0/docs/engine-hosts.md) give them.
The engine of NexKit 7.4.0, the release Axis pins, speaks protocol 1.9. A minor version of the protocol only adds
optional fields, as [the engine's versions](https://github.com/phuongnse/nexkit/blob/v7.4.0/docs/engine.md#versions)
say, so a host of 1.1 gets the same answers. The agent host sends none of the fields that 1.1 to 1.9 add, but for `startAgain`, as
[Axis's policies](#axiss-policies) say.
`upToDate` in the result of `runAgent` marks a fix round whose change already merges cleanly into its base, and a
draft has no base. `notRun` in the result of `runAgent` marks a run that the host found never started, and an agent
run of the agent host that never starts is a lease that lapses, `actionLost`. `limit` in `actionLost` marks work that
a limit stopped, and the runner answers the author's usage limit in `actionFinished`, see
[what the engine adds](#what-the-engine-adds). `setup` in the result of
`runAgent` marks a fix run that stopped in its setup, and the agent host runs no setup. The fields of revised splits
serve the `reviseSplits` policy, which Axis leaves off. `noChangeAsked` in the result of `runAgent` marks comments that
ask for no change, and the agent host runs no change check, so every comment of the author is a change. `reviewSees` in
the `workspace` of `prompt` is for a host whose agents cannot write tests, and the agent writes scenarios, which the
checks run. A gap that Axis finds is filed on NexKit. The reason is in
[D171](../decisions/d171-axis-owns-the-engines-that-run-an-application-and-runs-authoring-requests-on-nexkits-engine.md).

## The calls

The engine has four calls: `step`, `prompt`, `sweep` and `describe`. `step` takes a state and an event and answers a
new state and actions. `prompt` writes the text of a stage. `sweep` picks which requests start and which wait. The
agent host runs them as `nexkit-engine <call>`, or over HTTP with `nexkit-engine serve`, see
[the engine's image](installation.md#images).
The agent host and the server reach `serve` at `Ai:EngineUrl`, see [bindings](model-bindings.md#bindings).

- **The agent host is the engine's host.** Studio's routes send a person's events, see [events](#events), and the
  agent host sends the others. The agent host keeps the state that the engine answers and carries out each action. The
  engine runs no model, reads no tenant and never sees a key.
- **A gap is not filled in Axis.** Where protocol 1.1 lacks a rule that Axis needs, the rule is filed on NexKit and
  Axis adopts it when it pins the release that holds it.

## The state document

The engine's state is a versioned JSON document that the agent host keeps in a column of `axis.authoring_requests`,
with the request, and passes to each `step` call, see [authoring request storage](authoring-request-storage.md#authoring-requests).

- **A revision.** The document has a revision that each changing answer raises by one. The agent host stores a new
  document by compare-and-set on the revision, so two hosts never both change one request.
- **A size.** The document is at most 48,000 bytes as sorted, compact UTF-8 JSON.
- **Columns and steps from it.** The request's `state`, `round` and `tokens` columns and its
  [step rows](authoring-requests.md#durable-requests) are written from the document, in the same transaction that
  stores it. The document is the source and the columns are what Studio's routes read. Three exceptions. A request that is `accepted` stays `accepted` whatever the
  document says, because the publisher moves it and no step moves an `accepted` request, see [accepting](authoring-requests.md#accepting). Its document still changes,
  as the agent host's turn settles it, and its `finished_at` and erased refresh token stay. A split request takes its `state` from its part rows and not from its document,
  because Axis's rule depends on how each part ended, and under `parentEnd` `whenPartAccepted` the engine may end the document before the last part has ended. It is `working` while a part is
  outside `accepted`, `noChange` and `dropped`, and a `failed` part is outside them, because its author can still drop it. Then it is `accepted` if a part was accepted, else `noChange` if one needed no change, else `dropped`,
  and the commit sets its `finished_at` and erases its refresh token, as for any request that ends. No request is ever stored as `split`. The approve route commits the split request before
  it inserts its parts, so that commit stores `working`. And `propose_plan`, called without `authoringRequest`, writes `state` as
  `awaitingApproval` for a document that holds only `created` and so is in `new`, because the engine cannot reach `awaitingApproval` without its own plan session, see
  [the MCP server](mcp-server.md#tools). The call stores that document at revision 1 without deriving the columns from it. Every later commit derives them as usual.
- **Commits.** Each finished step is committed with the request's next document, as
  [resuming](authoring-requests.md#durable-requests) says, and a lease that lapses is what the engine calls a lost action.

## States

Each of the 14 states of protocol 1.1 maps to a [request state](authoring-requests.md#states). The engine's `noChange` is
a request state of the same name. A pause at the author's usage limit is a step within a state, not a state of its own.

| Engine state       | Request state                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `new`              | None of its own. The send stores the request in `planning`, and `propose_plan` in `awaitingApproval`            |
| `planning`         | `planning`                                                                                                      |
| `awaitingApproval` | `awaitingApproval`                                                                                              |
| `working`          | `working`                                                                                                       |
| `checking`         | `checking`                                                                                                      |
| `reviewing`        | `reviewing`                                                                                                     |
| `fixing`           | `fixing`                                                                                                        |
| `ready`            | `ready`                                                                                                         |
| `accepting`        | `ready`, while its `accept` step runs                                                                           |
| `accepted`         | `accepted`                                                                                                      |
| `split`            | `working` while a part has not ended, then `accepted` if a part was accepted, else `noChange`, else `dropped`. It has no request state of its own, see [the state document](#the-state-document) |
| `noChange`         | `noChange`, a request whose plan found that no change is needed                                                  |
| `dropped`          | `dropped`                                                                                                       |
| `failed`           | `failed`                                                                                                        |

- **Questions.** A question to the author is a step within a state, not a state of its own. The engine keeps a question of the work, which has `questions.stage` `implement`
  or `fix`, in `awaitingApproval`, and the answer route answers it. A plan's own questions have no such stage and go through the change-plan route.
- **A part's wait.** The engine opens one wait `for` `blocker` for each part a part needs, when `created` names them in `blockers`, and it closes each on `blockerClosed`. A part's `new` reads as `blocked` while it holds such a wait, as protocol 1.1 has no state named `blocked`. The commit derives it from the document, see [the state document](#the-state-document).

## Events

The send route sends `created` and then `requested` `start`, and stores the engine's answer with the request, so a sent request is in `planning` with the plan session pending. A document
that holds only `created` stays in `new` with nothing pending, and no turn would offer it. `propose_plan`, called without `authoringRequest`, sends `created` alone and stores
that document at revision 1 with the request in `awaitingApproval`, so no turn picks the request up. `created` carries the request's title, the first line of its text cut to 80 characters,
and the engine's prompt uses the same title.

Each event of protocol 1.1 is sent by one route, tool or turn, or by none. The routes are in
[routes](authoring-requests.md#routes), and the tools in the [MCP server](mcp-server.md#tools).

| Event                                                    | Sent by                                                                                                  |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `created`                                                | The send route, `propose_plan` called without `authoringRequest`, and the approve route for each part of a split, with the part's `depth` and the `blockers` it needs |
| `requested` `start`                                      | The send route, the approve route for each part of a split that needs no other part, and the agent host's turn for a part whose last blocker closed, with no person, as NexKit's sweep starts an item that waits to start |
| `planApproved`                                           | The approve route, on a request sent in Studio                                                           |
| `commented` with the role `decides`, and `requested` `plan` | The change-plan route                                                                                 |
| `changesRequested`                                       | The request-changes route and the `request_changes` tool, through one core |
| `answered`                                               | The answer route, for a question of the work, see [the author's answers](#what-the-engine-adds)          |
| `requested` `retry`                                      | The retry route, only for a document that is not `ready`. A `ready` document gets `changeApproved`, `actionStarted` and `actionFinished` instead |
| `dropRequested`                                          | The drop route                                                                                           |
| `requested` `go`                                         | The approve route, on the plan of an outside app's request from `propose_plan`                            |
| `actionStarted`, `actionFinished`, `actionLost`          | The agent host's turns. A lease that lapses is `actionLost`. The retry route sends the first two for the author's conflicted accept. The MCP server sends them for an outside app's `implement` or `fix`, and the `publish` or `updateChange` after it, when the app's check passes |
| `changeApproved`                                         | The agent host's turn, after the publisher accepted the author's accept, and the retry route, after the publisher refused it with a conflict, see [actions](#actions) |
| `stopped` with `tokenEnded`                              | The agent host's turn, when the author's sign-in ended                                                    |
| `stopped` with `authorDisabled`                          | The disable route, for each open request of the disabled person, see [disabled users](user-administration.md#disabled-users) |
| `stopped` with `noKey`                                   | The agent host's turn, when the author has no usable AI key, except at an outside app's review, which ends with `actionFinished` and a review that no model ran |
| `stopped` with `keyRefused`                              | The agent host's turn, when the provider refuses the author's key                                         |
| `partEnded`, `blockerClosed`                             | The agent host's turn, before its sweep, see [parts that ended](#parts-that-ended)                         |
| `tick`                                                   | Each turn of the agent host                                                                              |
| `held` and `released`                                    | The agent host's first turn on a [moved request](#moving-open-requests) that is not `ready`, in one commit |
| `requested` `review`                                     | The agent host's first turn on a moved request that is `ready` and asked for auto-accept                  |

### Parts that ended

A part ends as `accepted`, `noChange` or `dropped` in many places: a turn, the publisher's accept or the drop route. So one step of the turn, before its sweep, covers all of them, as the
turn does not claim a request or run a model session for it. It reads the part rows and sends, for each part that ended:

- **`partEnded`** to the split request, with the part's `state`, unless the split request's document already lists that end in `parts`. The document records it, so the event is sent once
  however many turns follow. The commit of the answer derives the split request's state from its parts, see [the state document](#the-state-document).
- **`blockerClosed`** to each part that has not ended and whose document still holds a wait `for` `blocker` on that part, with `completed` false when the part was dropped. A dropped
  part still unblocks the parts that need it. When the last such wait closes, the same commit sends `requested` `start`, as the approve route does for a part that needs no other part,
  because a part waits in `new` until it is asked to start. The part then reads `planning`, and the same turn's sweep may carry out its plan session.

A `failed` part has not ended, so it sends nothing. Each answer is a commit at the revision it was read at. A commit that lost to a newer revision is left to the next turn, and the engine's
answer is the same one then, as each event's id comes from the part.

Axis sends none of these, each for one reason:

- **`held`, `released`, as a hold.** They put a whole request on hold and take it off, which Axis has no route for. A usage limit needs no hold:
  the engine asks for a `wait` until the reset, see [what the engine adds](#what-the-engine-adds). The pair in the table is no hold,
  because the turn sends both in one commit, only to make the engine ask again.
- **`textChanged`.** A request's words never change after the send, and the author asks for another plan with a comment.
- **`changeObserved`.** The draft is Axis's own, and no other change reaches it.
- **`reopened`.** An `accepted`, `dropped` or `failed` request never reopens. The author sends it again.
- **The other roles of `commented`.** Only the author decides, and Axis has no writer, reader or outside role.
- **The other kinds of `requested`.** They are `planFromScratch`, `fix` and `trust`, and `review` except the turn that
  carries on a moved request that is `ready`. The plan, the fix and the review start from the state, and the author's trust is
  the author role of the token.

## Actions

Each action of protocol 1.1 is carried out by the agent host, through the MCP server and the publisher. The agent
host answers each action with its own `actionFinished`, because each action's `next` is null.

| Action                          | Carried out by                                                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `runAgent`                      | The agent host's runner, see [the runner](model-bindings.md#the-runner). For an outside app's change, the MCP server's passing check finishes the `implement` or `fix` session with 0 tokens, see [a check ends the Change](mcp-server.md#tools) |
| `publish`, `updateChange`       | The write tools on the request's draft. For an outside app's change, the MCP server carries them out in the same call that ends the change, with the draft's tip as the version. The action answers the draft's tip, read with `diff_draft`, as the change version. A request with no draft yet is refused with "The request has no draft yet.", and no action makes a draft |
| `replaceChange`                 | Clears the request's draft, so the next write makes a new draft from the folder as it is, as a [conflict](authoring-requests.md#accepting) does. The action makes no call and answers the request's id as a stand-in change, with no observation, because the engine needs a change in the answer. The later `publish` answers the new draft and its tip |
| `runChecks`                     | `validate_draft` and `run_scenarios`, the checks step                                                                                |
| `accept`                        | `accept_draft`, through the publisher's `accept` publish request. After the publisher accepted the draft, the turn finishes it as accepted and never calls `accept_draft` again, see below |
| `createParts`                   | The approve route, in the commit of `planApproved`: it stores each part as a request with its first document and its own token, and finishes the action with the part ids, see [routes](authoring-requests.md#routes). No turn of the agent host claims it |
| `close`, `cancel`               | The commit that moves the request to `accepted`, `dropped` or `failed`. After the author's retry of a conflict the request stays `working`, and the agent host's turn carries out `cancel` |
| `needPerson`, `show` | The request's page and a notice, see [tenant notices](notifications.md#tenant-notices). `show` gives the plan, the review or the answers. The notice of each move is already stored by the move's commit, from the state before and after, not from these actions |
| `wait`                          | The next turn after its time                                                                                                        |
| `withdrawChange`                | Axis never asks for it, because a dropped request deletes its draft                                                                 |

The publisher can accept a draft before the engine's document knows it: the author's accept route stores only an `accept` publish request, and the publisher moves the
request's row to `accepted`. The agent host's next turn then settles the document, before its `sweep` and as that turn's one claim, because it runs no model session. For the
author's accept, the document is `ready` and holds a `needPerson` for the accept. The turn sends `changeApproved` by the request's author with the role `decides`, for the
change that the document holds, and the engine asks for the `accept` action. It then finishes `accept` as accepted and carries out the `close` that follows. For the agent's
own accept, whose lease lapsed after the publisher succeeded, the document already holds the `accept`, and the turn finishes it the same way and writes the `accept` step as
`accepted`. The turn never calls `accept_draft`, so the publisher makes no second accept. An author's accept that fails, such as with the conflict `AXC0377`, changes
nothing at first: the request and its document stay `ready`, and no turn picks the request up. The author's retry records it later. The retry route sends `changeApproved`,
`actionStarted` and `actionFinished` with the refusal `conflict` in one commit, and the engine, under `redo`, moves the request to `working` and asks for a `cancel` and then `replaceChange`.
It sends no `requested` `retry`, which the engine refuses for a document that is not `failed`.

The refusals of `accept` map to the outcomes of [the accept step](authoring-requests.md#states):

| Engine refusal                  | Outcome of the `accept` step                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| `conflict`                      | `conflict`                                                                                  |
| `notAccepted`, `checkFailed`    | `notAccepted`                                                                               |
| `needsPerson`                   | `refused`                                                                                   |
| `transient`                     | None. The lease lapses and a later turn runs the step again                                  |
| `waitingForChecks`, `behind`, `headMoved` | None. The publisher checks the draft against the folder as it is, so Axis never meets them |
| `untrusted`                     | None. The agent host's token is the author's, so Axis never meets it                          |

## Axis's policies

Each policy of protocol 1.1 that Axis sets has its value here, or a link to the page that holds the rule and its numbers.
A policy that this list does not name, such as `conflictRounds`, is left out, so the engine's default applies.

- **`planApproval`** is `person`: the author approves every plan, see [plans need approval](authoring-requests.md#states).
- **`answers`** is `never`: the engine never answers a question for the author.
- **`reviewAfterFailingChecks`** is `onlyAfterPassing`: the review runs only after the checks pass.
- **`accept`** is `person`, or `autoWhenPassed` where the application and the request allow it, see [accepting](authoring-requests.md#accepting).
  An outside app's review that no model ran, `notReviewed`, is sent under `person` even where both allow it, because only the author accepts it.
  The turn that settles an accepted request, and the retry route of a conflicted accept, send `autoWhenPassed`, because the author already accepted and the publisher
  acted: under `person` the engine asks for no `accept` after `changeApproved`.
- **`fixRounds`** is `Ai:FixRounds`, and **`budgets`** are the budgets of [budgets](authoring-requests.md#budgets).
  `Ai:RequestTimeout` and `Ai:RequestTokenBudget` are in [model bindings](model-bindings.md#bindings).
- **`whenRoundsRunOut`** is `failed`, with the draft kept for the author.
- **`noChange`** is the reasons that make a plan find no change, which `prompt` gives the model. Axis sets one: the request's
  resources already hold what it asks for. The protocol requires the policy in a `prompt` request.
- **`conflicts`** is `redo` for the agent's accept, which makes the change again on a new draft, and `person` for the
  author's accept, who decides with the retry route, see [retrying a conflict](authoring-requests.md#accepting). The retry route sends `redo` with the three events that
  record the failed accept, so the engine asks for the new draft.
- **Splits**. `splits` is on, and `parentEnd` is `whenPartAccepted`, see [splits](authoring-requests.md#states).
  `splitParts` is 10, NexKit's default, the most parts of one split. `splitDepth` is NexKit's default.
- **The plan's split**. `EngineResultShapes.Plan` sets `too_large` to `true` and maps `parts`
  to `split` as `{ title, body: summary, depends_on: needs }` when the plan has `parts`, see
  [the plan's shape](authoring-requests.md#states).
- **`afterFailure`** is `person`: a failed request waits for the author, who sends it again.
- **`lostWaits`** is 0, 30 and 60 minutes, as NexKit's own host sets it. An action whose lease lapsed, which is `actionLost`,
  starts again at once, then after 30 minutes and then after 60. After the last, or after a second run of an agent that
  spent tokens, the request ends `failed` for the author. Without it the engine would fail the request at the first loss.
- **A lost run of the author's round starts again**. The agent host sends `startAgain` with
  each `actionLost`, so a run of a round that the author started, such as the work after the author's approval, starts
  again under `lostWaits` as the engine's own lost work does, as [resuming](authoring-requests.md#durable-requests) needs.

The agent host gives the calls their own inputs. `sweep`'s `maxParallel` and `priority` are the turns' fair share,
see [fair use](authoring-requests.md#durable-requests): `maxParallel` is 1, the one action of a turn, and `priority` is
empty, because every tenant has the same share. `prompt`'s `checklist` is [Axis's checklist](authoring-requests.md#states),
and its `words` and `workspace` are what [reaches the model](authoring-requests.md#what-reaches-the-model).

## What the engine adds

The engine does what Axis's own loop never did.

- **Shown to the author**. [AI authoring in Studio](ai-authoring-in-studio.md) shows each addition of this section to the author.
- **A plan that finds no change.** The plan says why in `noChange` and waits for the author's approval, as every plan does,
  because `planApproval` is `person`.
- **Questions while the change is made.** The engine's `needPerson` action asks the author, with `questions.stage` `implement` or `fix`
  and the request in `awaitingApproval`. The agent host stores the questions and their options as a `question` step. The author picks
  an option for each question, may add a note, and answers through `POST /api/studio/apps/{application}/authoring-requests/{id}/answer`, which sends `answered`
  and stores an `answer` step. The agent host never answers for the author.
- **Diagnosis rounds.** A fix round diagnoses the checks that failed before it changes the draft. The read route answers `diagnosing` while the fix session has checks to diagnose.
- **Findings followed from round to round** _(planned for M36)_. A finding of one review is checked again by the next.
- **Criteria the review could not verify.** They are `skipped` in [the review's shape](authoring-requests.md#states).
- **A pause at the author's usage limit.** The runner answers `limit` with its reset in `actionFinished`. The engine asks
  for a `wait` until the reset, which no turn claims before it is due, and then for the session again. The step's outcome
  is `limited`. The read route answers the reset as `pausedUntil`.
- **A stop by the host**. The agent host sends `stopped` for `noKey` or `keyRefused`, and the
  request ends `failed` with that outcome, see [key failures](authoring-requests.md#states) and
  [refused keys](authoring-requests.md#states). The disable route sends it
  for `authorDisabled`, see [disabled authors](authoring-requests.md#states).

## Moving open requests

When the agent host moves to the engine, each request that is not `accepted`, `dropped` or `failed` gets a state
document built from its row and its steps, in one transaction for each request. It keeps its state, round, tokens and
draft, so no author loses a request or restarts it.
A request that already has a document is skipped, so a second run changes nothing. A request whose document cannot be
built, for example because it would pass the size limit, keeps none and stays as it was, and the other requests still move. Studio's approve, change plan, request changes, retry and drop
routes answer `409` for such a request, see [routes](authoring-requests.md#routes).

The agent host's engine turn runs the move before its first turn for each tenant, once for each process. A move that
throws, for example because the database refuses the read, makes that turn do nothing and is tried again on the next turn.
A request sent after a tenant's first turn is not moved by a later turn.

A moved document has nothing pending, so no turn would ever pick it up. The first turn that sees a document the engine has
never answered, with nothing pending, no wait and no attention, sends it the event that makes the engine ask for the action
of its state, and carries that action out:

- **`planning`, `working`, `checking`, `reviewing` and `fixing`.** The turn sends `held` and `released` in one commit. The
  engine then asks for that state's action: the plan session, the implement session, the checks or the fix. A review
  that starts again runs its checks first, so a `reviewing` request gets the checks of its draft, and then the review.
- **`ready` with auto-accept.** No event makes the engine ask for the accept of a document that no review has passed, so the
  turn sends `requested` `review`. The engine checks the draft and reviews it again, and then accepts it.
- **`awaitingApproval`, and `ready` without auto-accept.** The document waits for the author, who approves or accepts as
  before, and no turn sends it anything.

A document that the engine answered is never sent that event again, so a request that the engine leaves idle on purpose,
such as a split one, is not claimed on every turn.
