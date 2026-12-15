# Authoring requests

An authoring request is a change that an author describes in words. The agent host plans it, makes it
on a draft, checks it, has it reviewed and fixes what fails, and then the draft is accepted or
dropped. This page gives the agent host, how it acts for the author, how a request is stored and
moves through its states, its budgets, how a draft is accepted, and what reaches the model. How an
author works with a request in Studio is in [AI authoring in Studio](ai-authoring-in-studio.md), and
the reasons are in [D150](../decisions/d150-each-authors-own-ai-with-axis-counting-no-requests.md).

## The agent host

The agent host is the process that runs authoring requests. It is one client of the MCP server, with
no shortcut of its own.

- **A host of its own.** `axis-agent` runs beside the server, the worker and the publisher, from the
  same images, Helm chart and Compose file. It runs the same way in a cell and on premises, and needs
  no GitHub, no CI service and no particular cloud.
- **One client of the MCP server.** It calls the [MCP server](mcp-server.md) over HTTP, like any
  client, and has no other way into a tenant. It never opens a tenant database for an application's
  resources, and never reads a record. It opens its session on the tenant's first host, at
  `https://<host>/mcp`, with the author's access token, and follows no redirect.
  It reads every page of an output that it parses itself, `list_applications` included, and joins the
  parts, as [limits](mcp-server.md#limits) describes. It treats an output that does not end within 64
  pages as a tool error. The model's own tool calls get each page as the server answers it.
- **Its own state.** It reads its tenants as the worker does, see [AI settings](host-settings.md#ai-settings),
  and reads the request tables below in each tenant database with the tenant's runtime role. It refuses a
  tenant whose role can change the schema. It writes claims, steps and tokens there with the same role.
- **Models.** It calls a model through an adapter, by the binding the request uses, see
  [model bindings](model-bindings.md). A request that stores no binding uses `Ai:DefaultBinding`.
- **NexKit's engine**. The loop of each request is NexKit's engine, which runs as a
  program beside `axis-agent`, at the version Axis pins. The agent host is its host: it keeps the
  engine's state in the request's row, sends it what happens to the request, carries out what it
  answers through the MCP server and the publisher, and runs each model session itself, so the engine
  never sees a key. Axis's policies for the engine, and how its states, events and actions map to this page, are in
  [authoring requests on NexKit's engine](authoring-request-engine.md). The reason is in
  [D171](../decisions/d171-axis-owns-the-engines-that-run-an-application-and-runs-authoring-requests-on-nexkits-engine.md).

## Acting for the author

The agent host acts with exactly the grants of the author who sent the request.

- **Token exchange.** When an author sends a request, the server exchanges the author's session for a
  token of the agent host's client, by OAuth 2.0 token exchange (RFC 8693) at the tenant's realm. The
  token's subject is the author and its audience is the MCP server. The send refuses with `403` a
  token that does not carry the author role, the check that the MCP server makes on the same token. The approval of an
  outside app's plan gets the token the same way, because that is the first moment its author has a Studio session,
  see [routes](#routes).
- **Kept with the request.** The refresh token is stored in the request row, encrypted with the
  tenant's data key. A drop, an accept or a failure erases it: the commit that moves the request to
  `accepted`, `dropped` or `failed` sets it to null, and a step that moves it to any other state
  keeps it. The commit that moves it to `accepted` is the publisher's, see [accepting](#accepting).
- **Ends with the session.** When a step needs the author's access token, the agent host refreshes
  the stored token at the tenant's realm as `axis-agent` and keeps the new refresh token that the
  realm returns. The token ends with the author's realm session, at most 8 hours. When the realm
  refuses the token with `invalid_grant`, a request keeps none, or a token no longer decrypts, the
  agent host's turn sends the engine's `stopped` event with `tokenEnded`. The turn writes the step as
  `tokenEnded`, and the commit ends the request `failed` and erases its refresh token, so the author
  sends it again. A `401` from the MCP server refreshes the token once and the call is made again, for
  each call on its own. A `403`, or a second `401` on the same call, stops the request the same way,
  with the outcome `tokenEnded`. A realm that does not answer, or answers another error, and any other
  failure of the MCP server change nothing: the lease lapses and a later turn carries out the action again.
- **No shortcut.** The agent host holds no role of its own on any tenant. A token exchange for a
  person who has lost the author role is refused.

## Durable requests

A request and each step of its loop are rows in the tenant database, so a restart of the agent host
loses no work.

- **Tables.** `axis.authoring_requests` holds one row per request: its id, application, author,
  request text, binding, state, draft, plan, round, token use, the auto-accept flag and its times.
  `axis.authoring_request_steps` holds one row per step of the loop, in order: its kind, input
  summary, outcome, tokens, checks, resource, model and times. The columns are in [authoring request storage](authoring-request-storage.md#authoring-requests).
- **Model messages.** A step's full model messages, resource contents included, are kept in its row
  in `messages`.
- **Deleting model messages.** The worker clears a step's `messages` once the step's `finished_at` is over
  30 days old, by its own clock, when the tenant becomes ready and then every 24 hours, see
  [clean-up](process-execution.md#worker-settings). The step stays. Until then the messages are kept for the
  author and the audit. A step that has not finished keeps its messages.
- **Claimed with a lease.** The agent host claims a request as the publisher claims
  [publish requests](authoring-publishing.md#lifecycle): it sets `claimed_by` and `claimed_until`, renews the
  lease while it works, and lets it lapse when it stops. A host that dies leaves the request claimable after
  the lease. A turn for a tenant first settles a request that the publisher accepted, and that settle is its
  one claim. Otherwise the turn lists the open requests that have an engine state document and no live claim,
  leaving out an outside app's request in `planning`, `working` or `fixing`, which the app holds, see [outside apps](#states),
  and keeps those with an action due now, a lost action or a first event of a moved document. A `wait` that is
  not due is not listed. It asks the engine's `sweep`, with `maxParallel` 1, which request starts, and claims
  that one. The state document is fenced by its revision, not by the claim: a commit that finds the revision
  moved writes nothing and frees the claim.
- **Resuming.** Each finished action is committed with its step row and the request's next state document, and the
  commit frees the claim, so a later turn claims the request again. A restart therefore loses no finished action.
  An action that is still started when a turn finds no live claim has lost its lease. The turn sends
  `actionLost`, writes that action's step as `interrupted`, which keeps no tokens, and carries out the action that
  the engine asks for next. A model call that was in flight is made again, and the lost call's tokens are not
  counted. A session's tokens are written with its step row when its action finishes, and the request's `tokens`
  come only from the document.
- **Fair use.** The agent host takes the tenants that have claimable requests in turn, as the worker shares its
  time, see [fair share](worker-scheduling.md#fair-share). Each turn carries out one action of one request of the
  tenant, or settles one accepted request. Every tenant has the same share, so one tenant's long request does not
  hold back another's: `maxParallel` is 1 and `priority` is empty. A tenant joins the turns at each poll and leaves
  when its claim finds nothing.

## Routes

An author sends, lists, reads, approves, changes, drops and accepts requests through the session routes under
`/api/studio/apps/{application}/authoring-requests`, with the CSRF header of the other authoring
routes. The shared answers are in [responses](authoring-responses.md). The accept route only asks for
an accept, which [accepting](#accepting) describes.

| Route                                                                                             | What it does                                                                                               |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST /api/studio/apps/{application}/authoring-requests`                                          | Stores a request in `planning` and answers `202` with it and a `Location` for the read route               |
| `GET /api/studio/apps/{application}/authoring-requests`                                           | Lists one page of the requests of the application, newest first unless `sort` says otherwise               |
| `GET /api/studio/apps/{application}/authoring-requests/{id}`                                      | Reads one request with its steps in order                                                                  |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/approve`                             | Moves a request from `awaitingApproval` to `working`                                                       |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/change-plan`                         | Moves a request from `awaitingApproval` back to `planning` and keeps the comment as a `planChange` step    |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/drop`                                | Moves a request to `dropped` from any state but `accepted` and `dropped`                                   |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/accept`                              | Stores an `accept` publish request for the draft of a `ready` request and answers `202` with it            |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/retry`                               | Sends a `ready` request whose accept met a conflict back to `working`, where the engine asks to replace its change |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/request-changes`                     | Sends a `ready` request into another round on its draft and keeps the comment as a `changeRequest` step    |
| `POST /api/studio/apps/{application}/authoring-requests/{id}/answer`                              | Answers the engine's questions of the work with an option for each and keeps them as an `answer` step      |
| `GET /api/studio/apps/{application}/authoring-requests/{id}/diff`                                 | Reads the changes of the request, as the [draft diff](authoring-revisions.md#draft-diff) shows them        |
| `GET /api/studio/ai`                                                                              | Tells the session's author whether their AI is connected, and the address of the MCP server                |
| `POST /api/studio/apps/{application}/drafts/{draft}/preview`                                      | Tries the draft on the preview tenant, see [the draft preview](#routes)                                    |

- **Order of checks.** A send checks the session (`401`), the author role (`403`), the tenant's
  [AI authoring](user-administration.md#ai-authoring) setting (`403` when it is off), the application (`404`),
  its manifest `id` (`409`), the content type (`415`) and the body (`400`). It then checks that the author is
  connected, by the rule of [AI status](#routes) (`409` "You have no usable AI connection."), and stores nothing when
  they are not. Then it gets the agent host's [token](#acting-for-the-author): `409` for a `fapi2` tenant or a tenant that has no agent
  client, `401` for a grant the realm refuses or a session that keeps no platform token, `503` for a
  realm that does not answer, and `403` for an exchanged token without the author role. None of these
  writes a row or an audit record, and a bad body never calls the realm. Last, before the insert, the send steps
  [the engine](authoring-request-engine.md#events) with `created` and then `requested` `start`, and it answers `503`
  (`temporarily-unavailable`) and stores nothing when the engine cannot be reached, refuses an event or answers a document that
  cannot be stored. A send checks and counts no quota, see [no request quota](tenant-quotas.md#quotas). The insert stores the request in `planning` with the engine's document at revision 1, and the request, the document, its refresh token
  and its audit record commit together. The other
  routes check the session, the author role and the application, then answer `404` for an `id` that is
  not a UUID of this application. Approve, change plan, request changes, answer, retry, drop and accept then answer `403` to anyone but
  the author of the request. Change plan, request changes and answer then check their body: `415` for a content type other than JSON,
  and `400` for a bad body. Then the routes answer `409` for a request in a state the action does not accept.
  Accept answers `409` for a request that is not `ready` or has no draft, and for a draft that already
  has an accept queued or running. A refused accept stores nothing. Request changes answers `409` for a
  request that is not `ready` and for a draft that has an accept queued or running, and it stores nothing then. Retry answers `409` for a request
  that is not `ready`, has no draft, or whose latest accept did not fail with `AXC0377`, and it stores nothing then. Answer answers `409` unless the engine waits in
  `awaitingApproval` on a question of the work, see [the engine's questions](authoring-request-engine.md#what-the-engine-adds), and then `400` when the answers do not fit
  its questions, and it stores nothing then. In a cell, an accept over the
  [`storage` quota](tenant-quotas.md#refusals) is refused with the quota's `403` before these checks,
  as a save is, because it writes the draft as a revision. A drop is not, so the author can still end
  the request. Last, the six change routes answer `409` for a request that has no
  [state document](authoring-request-engine.md#moving-open-requests), with a fixed title, and write nothing.
- **The engine path.** After the same checks, approve, change plan, request changes, answer, retry and
  drop send their [events](authoring-request-engine.md#events) to the engine, and accept still does not. The route
  stores the engine's next document, the `state`, `round` and `tokens` columns, its step row and its audit record in one
  transaction, and carries out none of the engine's actions, but the `createParts` of an approved split, see [approving a split](#routes).
  Approve also sets `approved_at`. It answers `409` when
  another write moved the request's document while the engine answered, and `503` (`temporarily-unavailable`) when the
  engine cannot be reached or refuses the event. Neither writes anything. These routes have no other path.
- **Who.** Any author lists and reads the requests of an application. Only the author of a request
  approves its plan, changes it, asks for other changes to its draft, answers the engine's questions of the work, retries a conflict, drops it or accepts its draft.
- **Body.** A send takes `{ text, autoAccept? }` with a `text` of 1 to 4,000 characters. A change of
  plan or a request for changes takes `{ comment }` of 1 to 2,000 characters and no other field. An answer takes
  `{ answers: [{ question, option }], note? }` and no other field, with `question` and `option` whole numbers counting from 1, as the engine's `answered` does, and a `note` of 1 to 2,000
  characters when present. The body must be JSON
  (`application/json`), and another content type answers `415`. Any other bad body answers `400`. The other routes take no body.
- **Answer.** Accept answers `202` with the queued publish request, in the shape of
  `GET /api/studio/apps/{application}/requests/{id}`, and a `Location` for that route. The other
  routes answer a request, which has its `id`, `application`, `author`, `authorName`, `text`, `title`, `state`, `plan`,
  `round`, `tokens`, `autoAccept`, `sentAt`, `approvedAt`, `finishedAt`, `draft`, `app`, `pausedUntil` and `diagnosing`. `app` is `{ client, name }`: `client` is `studio` or the outside app's client id,
  and `name` is the app's registered name, always null for `studio`. `title` is at most 80 characters and from the plan, and `plan` is
  [the plan's shape](#states), an object. Both are null until AI has proposed a plan. `pausedUntil` is the time a request that the author's usage limit paused carries on: the `until` of the
  engine's open `wait`, only while the newest step is `limited`, else null. `diagnosing` is true while the engine's pending fix round has checks to diagnose. Only the read route fills them, so the other
  routes answer null and false and a list page reads no state document. The read route adds `steps`,
  each with its `kind`, `summary`, `outcome`, `tokens`, `startedAt`, `finishedAt`, `checks` and `resource`.
  `checks` is the results of a `check` step or the review of a `review` step, and null on any other step.
  `resource` is `{ kind, id, name }` on a `write` step and null on any other step, and the `summary` of a `write`
  step is the name of its tool. `draft` is the id of the request's draft, or null when it has none.
  The read route also adds `coAuthors`, the names of the AIs that worked on the request, in the order they first worked, with no name repeated. An outside app comes first, by `app.name`, or by
  `app.client` when the name is null. Then come the models of the steps that the agent host ran with a model, in step order. The agent host stores a step's model when its session got at least
  one answer from the model, see [authoring request storage](authoring-request-storage.md#authoring-requests). A step stored before then has none. Every other route leaves `coAuthors` out, as it leaves out `steps`, and a step in the answer does not show its model.
- **Paging the list**. The list route takes the record API's `page`, `pageSize`, `sort`, `search` and `filter`, as
  [paging and sorting](record-api.md#paging-and-sorting) defines them. The columns are `title` and `text`, which are text
  and which `search` looks in, `author`, which is text, and `sentAt`, which is a date. `state` is an enum column whose values
  are the state names, and it sorts in the order a request goes through its states. A filter on `state` reads `fixing` as
  `working`, so its values are the other states. `author` is the author's display name from their profile, or their
  user id when the profile has none. The order is newest first unless `sort` says otherwise. `search` keeps the requests
  whose `title` or `text` contains the text. The route answers `{ items, page, pageSize, totalCount }` through the
  [shared list query](shared-widgets.md#which-widget), and a parameter that is invalid is `400`, as
  [the revision list](authoring-revisions.md#list) answers.
- **Filtering by the engine's states**. The values of a filter on `state` also include `blocked`
  and `noChange`. `blocked` sorts first, before `planning`, as a part waits before it plans, and `noChange` sorts after
  `accepted`, see [authoring requests on NexKit's engine](authoring-request-engine.md#states).
- **Requesting changes.** Only the author of the request (`403` to anyone else) takes `{ comment }`
  of 1 to 2,000 characters. The route answers `409` unless the request is `ready`, and while the draft has an
  accept queued or running, so an accept cannot commit a draft that AI is changing. The route sends the engine's
  `changesRequested` event, which sends the request into another round (`fixing`) and keeps the comment as a
  `changeRequest` step. The draft and the agent host's claim stay as they are, and `round` is the engine's.
  It answers the request as it now is. The MCP server's `request_changes` works the same way through the same core,
  see [tools](mcp-server.md#tools).
- **Retrying a conflict as the author.** Only the author of the request (`403` to anyone else)
  retries it. The route takes no body. It answers `409` unless the request is `ready`, has a draft and its latest accept
  failed with `AXC0377`, and it stores nothing then. The engine's document still reads `ready`, so the route first tells it
  what the publisher did: it sends `changeApproved` by the author and finishes the engine's `accept` as refused with
  `conflict`, under the policies `accept` `autoWhenPassed` and `conflicts` `redo`, see
  [Axis's policies](authoring-request-engine.md#axiss-policies). It sends no `requested` `retry`. One commit keeps one
  `retry` step with no comment and no `accept` step. The request goes back to `working` and the engine asks to replace the change
  (`replaceChange`), which clears the request's draft so the next write makes a new one, after a `cancel` of the refused accept's action. The agent host's next two turns carry them out, as after the agent's own conflict, see
  [retrying a conflict](#accepting). So the author's retry keeps its round and its time limit, as the agent's own retry
  does. A refusal of the engine anywhere is `503`, and nothing is written. The route answers the request as it now is.
- **The request diff.** Any author reads the changes of the request. A request with a draft that is not
  `accepted`, such as a `ready` or `failed` one, answers the changes of its draft, in the shape and the pages of the
  [draft diff](authoring-revisions.md#draft-diff), read as its author's draft, with `module` as below. A cursor the draft did not give
  answers `400` and a write lock that cannot be taken `503`, as the draft diff does. Once `accepted`, it answers the
  changes of the revision its accept made, as the [revision diff](authoring-revisions.md#diff) gives them, with `titles`,
  in one page as `{ start, tip, resources, cursor }`. `start` is the parent of that revision, `tip` is the revision
  and `cursor` is null, and a cursor answers `400`. A request with neither a draft nor an accept answers `404` with
  the title "The request has no draft and no accept."
  A layer file's entry, one with a `target`, also has `module`: `{ id, kind, name, file, before, after, marks, removed }`.
  `before` and `after` are the module resource's JSON text with the layer applied at `start` and at `tip`. Either is
  null where the target names no module resource. `marks` and `removed` are those of `after`, as the
  [module resource read](customization-layers.md#in-studio) answers them. An entry that is not a layer file has no `module`.
- **AI status.** `GET /api/studio/ai` takes the session and the author role and answers
  `{ connected, mcp }`. `connected` is true when the tenant's AI authoring setting is on and the author has at least
  one usable AI connection, or when the default binding needs no key: the server reads whether
  `Ai:Bindings:<default>:KeyFile` has a value, and never reads the file. A connection is usable when its secret, if it
  names one, still exists, see [a person's own key](model-bindings.md#a-persons-own-key). `mcp` is the address of the
  [MCP server](mcp-server.md) on the request's host, `https://<host>/mcp`, the same address that is the token audience.
  The send route refuses a request by this same rule, so the two never disagree.
- **Previewing a draft.** The route follows the rules of [preview](authoring-publishing.md#preview) and takes its
  snapshot from the draft's tip. It needs the author role only. It checks the session (`401`), the author role (`403`),
  the application (`404`), the caller's own draft (`404` for a draft that is not the person's, and `503` when the write
  lock cannot be taken), the preview tenant (`409` "This tenant has no preview tenant." when the tenant has none), the
  manifest `id` (`409`) and, for a draft with a file under `packages/`, the [package quota](tenant-quotas.md#refusals).
  It needs no `ready` request. It then stores a `publish` request with the target `preview`, the draft's files as its
  snapshot and the draft in `draft_id`, and answers `202` with it and a `Location`, as `POST .../preview` does. A refused
  preview stores nothing. It leaves the working folder and the main tenant as they are, and it is not a storage write.
- **New answer fields** _(planned for M35)_. A request answers `aiConnected` (the `connected` rule of AI status, for the request's author, so the page can say that no review will run).
- **A split's parts and links.** The read route answers a split request's `parts`, its parts in the plan's order, and a
  part's `partOf`, the split request it belongs to, `blockedBy`, the parts it needs, and `blocking`, the parts that need
  it. Each is `{ id, title, state }`, with the part's current state as [the states](#states) give it. The split's plan fixes
  `blockedBy` and `blocking` from its `needs`, so they stay once those parts are done, and a part with none gets an empty
  list. A request that is neither a split request nor a part has none of these fields, and only the read route answers
  them: the list and the actions' answers leave them out.
- **Approving an outside app's request.** On a request whose `client` is not `studio`, the approve route also gets the
  agent host's [token](#acting-for-the-author) for the author, as a send does and with the same refusals: `409` for a
  `fapi2` tenant or one with no agent client, `401` for a refused grant or a session with no platform token, `403` for a
  token without the author role and `503` for a realm that does not answer. It gets the token after the author check and
  the `409` checks and before the engine, so a person who is not the author, or a request in the wrong state, never calls
  the realm, and a refusal writes nothing. It sends `requested` `go` in place of `planApproved`, see
  [events](authoring-request-engine.md#events), and stores the refresh token in the commit that moves the request to
  `working`, so the agent host can run the checks and the review for the author. The agent host runs no plan or change
  step of such a request, see [outside apps](#states).
- **Approving a split.** When the engine's answer to `planApproved` asks for `createParts`, because the plan is too large, the
  approve route carries it out, see [actions](authoring-request-engine.md#actions). It gets one token for each part, as a send does and
  with the same refusals, after the checks and before it writes, so a refusal writes nothing. In one commit it then stores the split
  request's next document, with its `approved_at` and its refresh token erased, and each part as a request of its own: the part's
  `summary` as its text, its `title`, `part_of` and `part_number`, the same author, application and auto-accept as the split request, the
  engine's first document for it and its own refresh token. A part that needs no other part starts planning, and a part that needs earlier parts
  is `blocked`, see [splits](#states). Parts add no audit record of their own, because the approval's covers them,. A plan without parts takes the engine path.
- **Dropping a split request.** The drop route of a request that has parts drops each part that has not ended, which is any part
  that is not `accepted`, `noChange` or `dropped`, so a `failed` part is dropped too. It sends nothing to the split request's own document,
  and writes a Dropped audit record for each part it drops. It answers `409` when no part is left to drop.

## States

A request follows the same loop as a change to the platform: a plan the author approves, the change,
the checks, an independent review and fix rounds.

| State              | What happens                                                                                                                                      | Next                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `blocked`          | A part of a split request waits for the parts it needs, see [splits](#states)                                                                     | `planning`, or `dropped`                                    |
| `planning`         | The agent reads the application through the tools and proposes a plan in [the plan's shape](#states): what it will change and which scenarios it will add | `awaitingApproval`                                          |
| `awaitingApproval` | The author reads the plan and approves it, or asks for another plan with a comment                                                                | `working`, or `planning` again                              |
| `working`          | The agent makes the change through the tools, and its first write makes the draft                                                                  | `checking`                                                  |
| `checking`         | The compiler, the tests of each package the draft changed, the application's scenarios and the contract scenarios of its modules run on the draft | `reviewing`, or `fixing` on a failure                       |
| `reviewing`        | A second agent session, with no memory of the first, reviews the draft against the request and the plan                                           | `ready`, or `fixing` on findings                            |
| `fixing`           | The agent works on the failures and findings                                                                                                      | `checking`                                                  |
| `ready`            | The draft passed. The author accepts or drops it, or the agent accepts it, see [accepting](#accepting)                                            | `accepted`, `dropped`, `working` on a conflict, or `failed` |
| `accepted`         | The draft is in the working folder as a revision                                                                                                  | none                                                        |
| `dropped`          | The author dropped the request at any state before `accepted`, and its draft is deleted                                                           | none                                                        |
| `failed`           | A budget ran out, the token ended, or a step failed in a way a retry does not help. The draft is kept for the author                              | `dropped`                                                   |
| `noChange` | The plan found that no change is needed, so no draft was made. The commit that ends it erases the refresh token, as an accept does | none                                                        |

- **Built-in modules first.** When a request matches a built-in module, the plan declares the module
  and writes a [customization layer](customization-layers.md) over it instead of new resources, so the
  application keeps the module's upgrades and its contract. It adds scenarios for what it adds.
- **Planning reads only.** The model is offered `read_reference`, `list_resources`, `read_resource`,
  `read_module_resource`, `read_names`, `list_package_files` and `read_package_file`, and only for the request's application. Any other call gets a
  tool error from the agent host and never reaches the MCP server. The model is also offered `propose_plan`, which the agent
  host answers itself with the input of [the tool](mcp-server.md#tools), so the call never reaches the MCP server. A valid call stores
  the plan in the request's `plan` and its title in `title`, ends the step and moves the request to `awaitingApproval`. An invalid call
  gets a tool error that says what is wrong, and the model may call again. A turn that ends, or is cut off at the output limit,
  without a valid call has no plan.
- **Working writes only its draft.** No tool makes a draft. The model is offered
  the seven read tools of planning plus `write_resource`, `delete_resource`, `write_layer`, `check_expression`,
  `validate_draft`, `diff_draft`, `write_package_file`, `delete_package_file` and `test_package`, and only for the request's application and its draft. The agent host
  names the request in each tool that writes or validates, as `authoringRequest`, and the first write makes the request's draft and stores its id in
  `draft_id`, see [drafts](revisions-and-drafts.md#drafts). After a write the agent host reads `draft_id` back and names the draft in the tools that read or check it.
  A step that runs again uses the same draft. Until the first write, the read tools read the folder, and `check_expression`, `diff_draft` and
  `test_package` get a tool error from the agent host that says the request has no draft yet. A call that names another request or another draft, and any other call, gets a tool error from the agent host and never reaches the
  MCP server. A reading made before the first write is recorded by no draft, so a conflict covers the resources the agent read or wrote from its first write on.
  When the model ends its turn, the request moves to `checking`, and a session that wrote nothing has no draft and gives the engine no result.
- **Writes.** Each call of `write_resource`, `delete_resource` or `write_layer` on the draft of a request in
  `working` or `fixing` stores a finished `write` step, whoever makes the call: the agent host or an outside app.
  The MCP server stores it in its own transaction after the call, so a call on any other draft, on a request in
  another state or on one of another author stores none. An outside app names the request by
  `authoringRequest`, see [the MCP server](mcp-server.md#tools), and the step goes to the request it names. Its outcome is `saved` or `refused`, its `input_summary`
  is the name of the tool, and its `resource` is `{ kind, id, name }`, where a part the call did not name is null.
  A call that the agent host refuses never reaches the MCP server and stores no step. A package file has no
  resource, so `write_package_file` and `delete_package_file` store none.
- **Packages.** Planning is also offered `list_package_files` and `read_package_file`, and any write tool it
  calls, the package ones included, gets a tool error from the agent host and never reaches the MCP server.
  Working and fixing are also offered `write_package_file`, `delete_package_file` and `test_package`, always
  on the request's own draft. When the draft changes a file under `packages/<id>/`, checking calls
  `test_package` after the compile, stores the result in `checks` as `packages` and moves the request to
  `fixing` on a failure. The author who sends the request needs the developer role to write a package,
  because the tools act for the author, see [roles](user-administration.md#roles). The agent host adds no
  check of its own: the MCP server refuses each package write and the model gets the refusal as a tool
  error. A request that writes no package needs no developer role.
- **Checking runs every scenario.** The step makes no model call. It calls `validate_draft` naming the request as `authoringRequest`,
  which the tool allows in `checking`. It reads every page of `validate_draft` and of `list_package_files` and joins them before it reads
  the diagnostics and the packages. When no diagnostic is an `error`, it calls `run_scenarios` with no
  names, naming the request as `authoringRequest` too, so the run covers the application's scenarios and every module scenario, contract scenarios
  included, and asks for the run's
  status until it ends. A warning is kept and does not fail the compile. Before the scenarios, the step
  tests the packages. It names the request's draft in `diff_draft`, `list_package_files` and `test_package`, which take only `draft`. It reads every page of `diff_draft` for the files under `packages/<id>/`, keeps the
  packages that still have files in the draft, according to `list_package_files`, and calls `test_package`
  for each in turn, asking for its status until it ends. A package whose files were all deleted has nothing
  to test. The step stores `{ compile, packages, scenarios }` in `checks` on its `check` step: the compile
  outcome with its diagnostics, the package tests, and the scenario run with its request id, its diagnostics
  and its items, as `run_scenarios` returns them. `packages` is `{ outcome, items }`, and each item is the
  `package` with its `request`, `status`, `diagnostics` and `tests`, as `test_package` returns them. Its
  outcome is `notRun` when the compile failed or no package changed, and otherwise `passed` or `failed`. When
  the compile fails, the packages and the scenarios are `notRun` and no run starts. When the compile, the
  package tests and the scenarios passed, the request moves to `reviewing` with the outcome `passed`.
  Otherwise it moves to `fixing` with the outcome `failed`, also when a package test failed and every
  scenario passed. A step whose run or package test does not end in
  time, whose tool call is a tool error, whose request has no draft, or whose application the author can no longer
  list stops the request as `failed` with the outcome `unfinished`. A step that runs again starts a new run.
- **Reviewing reads only.** The step starts a new model conversation with no memory of the working session, on
  the request's binding, or else `Ai:DefaultBinding`, with its author's key, see [the review's model](#states). The model sees the request text, the
  approved plan and the latest check results. It is offered `read_reference`, `list_resources`, `read_resource`,
  `read_module_resource`, `read_names` and `diff_draft`, and only for the request's application and its draft. A
  call without a draft gets the request's draft. Any other call gets a tool error from the agent host and never
  reaches the MCP server. The model also sees the plan's checks and Axis's checklist. Its last answer must fit
  [the review's shape](#states). A blocking finding moves the request to `fixing` with the outcome `findings`.
  Otherwise the request moves to `ready` with the outcome `passed`. An answer that does not fit the shape stops the
  request as `failed` with the outcome `unfinished`, and the step stores no `checks`. The step stores the review in
  `checks` on its `review` step as `{ review }`.
- **The review's model.** The review runs on the request's binding, with its author's key. It
  has no review binding of its own.
- **Fixing works on the failures.** The step uses the tools and the draft rules of working, on the draft that the
  working step stored, and never makes a draft. The model sees the request text, the approved plan, what failed
  in the latest `check` step and the findings of the latest `review` step after it. What failed is the compile
  diagnostics when the compile failed, the package tests that did not pass, with their diagnostics and the tests whose
  outcome is not `passed`, and the scenario items whose outcome is not `passed`. When the model ends
  its turn, the request moves to `checking`.
- **Accepting by the agent.** After a passing review, and when the application and the request allow auto-accept,
  the engine asks for its `accept` action, once after each review, see [actions](authoring-request-engine.md#actions).
  The agent host's turn carries it out with no model call. It calls `accept_draft` naming the request as `authoringRequest`, and polls it the same way,
  until the accept ends. The accept ends with one of four outcomes. `accepted` is a success, and the request is
  `accepted`. `refused` is a refusal of `accept_draft`, such as the application's auto-accept being off: the request
  stays `ready`, the agent does not ask again, and the author can still accept or drop it. `conflict` is a failure
  with the `AXC0377` diagnostic: the engine moves the request to `working` and asks to replace the change (`replaceChange`), so the next write
  makes a new draft from the folder as it is now, so the work, the checks and the review run again, see [retrying a conflict](#accepting).
  Any other failure, such as a draft that no longer compiles on the folder, a tool error, an application the author
  can no longer list or an accept that does not end in time, stops the request as `failed` with the outcome
  `notAccepted` and keeps its draft. The accept step stores no `checks`, and the accept's own diagnostics stay on its
  publish request.
- **A new plan.** After a change of plan, the next planning step sees the request text, the earlier plan
  and every comment of the request, oldest first. Its plan replaces the earlier one.
- **Plans need approval**. No request leaves `awaitingApproval` without the author, also when the
  application allows auto-accept.
- **Splits**. A plan may find a request too large for one change and propose its
  parts, each with the parts before it that it needs. The author approves the split as any plan. Each
  part is then a request of its own, which waits in `blocked` for the parts it needs, and the request ends when its
  parts end.
  - **A part's words.** A part's `summary` is the words of the part's own request.
  - **Too large.** A plan counts as too large when one change cannot be built, checked and reviewed well within one
    request's budgets, and the work splits into parts that each compile, pass their scenarios and can be reviewed and
    accepted on their own. A request is never split by its resource count alone: one cohesive change stays one request,
    and a request that bundles separate capabilities or stages splits into them.
  - **Never.** A plan with `questions` or with `noChange` proposes no parts.
  - **Bounds.** A split has 2 to 10 parts, as `splitParts` allows, and a request that would need more groups them into at
    most 10. Each part's `needs` names only earlier parts it builds on, so parts that do not need each other run at the
    same time. No part's title repeats the request's title or starts with it. A part that is still too large when planned
    may split in turn, as `splitDepth` allows, see [Axis's policies](authoring-request-engine.md#axiss-policies).
  - **The split request's state.** It has no state of its own. It is `working` while a part has not ended, then
    `accepted` if one part was accepted, else `noChange` if one found no change is needed, else `dropped`. It has no
    draft, so no checks, review or accept.
- **Key failures.** When the author has no usable AI connection any more, because the secret was removed, or the secret no
  longer opens, the request stops as `failed` with the outcome `noKey`, and its draft is kept. The agent host sends no model call
  for that session, and never runs it on another key. At an outside app's review, the step is `notReviewed` instead, see [outside apps](#states).
- **Refused keys.** When the provider refuses the author's key with `401` or
  `403`, the request stops as `failed` with the outcome `keyRefused`, and its draft is kept. The session is not tried
  again and no other key is tried. A binding that needs no key has no author's key to refuse: the runner answers its `401` or `403` as its `error`.
- **Disabled authors.** Disabling a user stops each of their requests that is not `accepted`, `noChange`, `dropped` or
  `failed` as `failed`, with the outcome `authorDisabled`, and erases its refresh token. A stopped request sends no more
  model calls with the author's key. The disable route does the stop, not the agent host, because the agent host has no
  access to the realm and never claims a request that waits for its author. It sends the engine's `stopped` event for each
  request, and one commit stores the answer, writes one step of the kind of the request's state (`plan` for `planning` and
  `awaitingApproval`, `work`, `fix`, `check`, `review`, and `accept` for `ready`) and frees the request's claim. A session
  that a turn is running finds its claim gone at its next lease renewal and stops, and no later turn claims the request. A
  request with no state document is left as it is, see [moving open requests](authoring-request-engine.md#moving-open-requests).
  The route stops the requests first, before it disables the person. When the engine cannot be reached, the route answers `503` and
  changes nothing else: the person stays enabled with their sessions and gets no audit record, so a second disable runs the whole command, see
  [disabled users](user-administration.md#disabled-users).
- **The frame** _(planned for M35)_. Every request, from Studio or from an outside app, follows the same six
  steps: Plan (`planning`), Approval (`awaitingApproval`), Change (`working` and `fixing`), Checks (`checking`),
  Review (`reviewing`) and Ready (`ready`). `accepted`, `noChange`, `dropped` or `failed` ends it. A split request ends
  when its parts end.
- **Requesting changes.** A `ready` request goes into another round (`fixing`) when its author requests
  changes, see [routes](#routes). The next step works in the same draft and sees every
  `changeRequest` comment, oldest first.
- **Requesting changes and the review** _(planned for M35)_. The next working step also sees the open findings of the review.
- **The plan's shape**. The plan is an object, and `title` is stored beside it:

  ```
  { summary, questions: [{ question, options, recommended }], changes: [text], decisions: [{ decision, reason }],
    risks: [text], checks: [text], checklist: [{ item, how }], details: [text], noChange: text }
  ```

  `summary` is required. `changes` is required and has at least one text, unless the plan has `noChange`, a text that
  says why no change is needed. `noChange` is not blank. A plan with `noChange` may leave `changes` empty or out, and
  waits for its author's approval as every plan does. `title` is not blank and at most 80
  characters. A question's `recommended` is the number of one of its `options` counting from 1, or 0 for none. A property that
  the shape does not name is refused. `checklist` has one entry for each item of Axis's checklist, in its order and with the
  item word for word. A group that the call leaves out is stored as `[]`, so a stored plan has all eight groups, and
  `noChange` when the call gave it.
  The whole plan is at most 64 KiB. The planning step ends by calling `propose_plan` for its own request, see
  [tools](mcp-server.md#tools). A turn that ends without a valid call has no plan (`noPlan`). The author answers
  `questions` through a change of plan.
- **Parts**. A plan may also hold `parts: [{ title, summary, needs }]`, in order, which a stored
  plan has only when the call gave it. `needs` holds the numbers of the earlier parts a part is blocked by, counting from 1.
  `parts` is accepted only when `noChange` is absent and `questions` is empty. It has 2 to 10 entries, each with a `title`
  and a `summary` that are not blank. Each `needs` number is unique and strictly before the part's own position, and no part's
  `title` matches the request's `title` or starts with it. Only the planning step proposes parts: the plan an outside app proposes has none, see
  [tools](mcp-server.md#tools).
- **No approval while the plan has questions**. The page offers no approval while the plan has questions.

- **Axis's checklist**. The plan answers it, and the planning step asks for these four items:
  1. The draft does what the request and the approved plan say, and nothing more.
  2. A change that a built-in module covers uses it, with a customization layer.
  3. Each behaviour that the draft adds or changes has a scenario.
  4. Every text the draft adds has each locale the application offers.
- **The review checks the checklist**. The review checks the draft against each item of Axis's checklist.
- **The review's shape**. The review model's last answer is
  `{ outcome, summary, findings: [{ severity, text, file, path }], criteria: [{ check, outcome, note }], checklist: [{ item, outcome, note }] }`,
  bare JSON or in one fenced `json` block and nothing else. The review step adds `open` and stores the review as
  `checks.review`. `summary` is a sentence or two. `severity` is `blocking` or
  `suggestion`. `path` is the place in `file` that the finding is about, and `file` and `path` are null for a finding
  about no place in particular. `criteria` has one entry for each entry of the
  plan's `checks`, in order, with `check` word for word. `checklist` has one entry for each item of Axis's checklist, in
  order, with `item` word for word. A criterion's or a checklist item's `outcome` is `met`, `notMet` or `skipped`, where `skipped` means
  the review could not check it. `note` is the reviewer's short reason for an outcome that is `notMet` or `skipped`, and
  null otherwise. The review's `outcome` is `passed` when no finding is blocking, and `findings` otherwise. An answer
  whose `outcome` says otherwise is outside the shape. A suggestion never causes a fix round. `open`
  holds the findings still open at `ready`: the suggestions of a review that passed, and none when the review goes to `fixing`.
  An answer that does not fit the shape, such as an unknown property, a wrong severity or the wrong number of criteria or
  checklist entries, is `unfinished`. The review runs with Axis's instructions and checklist, on the read-only tools of
  [reviewing reads only](#states), for every request.
- **Open findings when rounds run out** _(planned for M35)_. When the fix rounds run out, the blocking findings stay in
  `open`, and the request moves to `ready` instead of `failed`.
- **Outside apps.** A request that an outside MCP client proposes follows the frame, and the
  app makes the change, as [D150](../decisions/d150-each-authors-own-ai-with-axis-counting-no-requests.md) gives the
  app's own subscription as the reason.
  - **Plan.** The app calls `propose_plan`. The request is stored in `awaitingApproval`, with `app` set to the client
    and `autoAccept` as the call asked.
  - **Approval.** The author approves on the request's page, which also gets the agent host's token, see
    [routes](#routes).
  - **Change**. The app writes through the write tools on the request. Its Change ends when a `validate_draft` that
    it calls has no `error` diagnostic, or a `run_scenarios` run that it calls reads back as `succeeded`, on the request's draft
    with at least one change. That call stores the `work` step, or the `fix` step in `fixing`, with no tokens and
    moves the request to `checking`. The MCP server finishes the engine's `implement` or `fix` session and its
    `publish` or `updateChange` for the app, see [actions](authoring-request-engine.md#actions). The call that starts a run ends nothing, and
    neither does a check that fails, a draft with no change or a request that Studio sent. `accept_draft` never ends a Change.
  - **Checks**. The agent host runs the `check` step as for any request.
  - **Review**. The agent host runs the `review` step as for any request, as a second AI on the author's own key,
    with Axis's instructions, its checklist and the read-only tools. The app never reviews its own change. When the
    author has not connected their AI, the step makes no model call, stores the outcome `notReviewed` and moves the
    request to `ready`. The page says that no review ran, and only the author accepts the request on its page.
  - **Fixing** _(planned for M35)_. A failed check or a review with findings moves the request to `fixing` and starts a round, which adds 1 to `round`. The
    app reads the results through `read_request` and fixes.
  - **Claims.** The agent host lists and claims no `planning`, `working` or `fixing` state of an outside app's request.
  - **Budgets**. The fix rounds and `Ai:RequestTimeout` apply. The token budget applies, and `tokens` count only the
    review's model calls on the author's key, because Axis cannot count the calls of the app's own model.

### Steps

Each step of a request has a kind that belongs to one step of [the frame](#states).

| Kind            | Frame step | Outcomes                                          | `checks`                           |
| --------------- | ---------- | ------------------------------------------------- | ---------------------------------- |
| `plan`          | Plan       | `noPlan`                                          | null                               |
| `planChange`    | Approval   | none, the comment is in `input_summary`           | null                               |
| `work`          | Change     | `unfinished`                                      | null                               |
| `write`         | Change     | `saved`, `refused`                                | null                               |
| `check`         | Checks     | `passed`, `failed`, `unfinished`                  | `{ compile, packages, scenarios }` |
| `review`        | Review     | `passed`, `findings`, `unfinished`                | `{ review }`                       |
| `review`        | Review     | `notReviewed`                                     | null                               |
| `fix`           | Change     | `unfinished`                                      | null                               |
| `changeRequest` | Ready      | none, the comment is in `input_summary`           | null                               |
| `retry`         | Ready      | none                                              | null                               |
| `accept`        | Ready      | `accepted`, `refused`, `conflict`, `notAccepted`  | null                               |
| `question`      | Change     | none, the questions are in `input_summary`        | null                               |
| `answer`        | Change     | none, the answer is in `input_summary`            | null                               |

- **Outcomes that any step may end with.** A step ends `interrupted`, `tokenEnded`, `overBudget` or `timedOut`.
  An `interrupted` step is one that a lost lease cut short, and it keeps no tokens. A step that the author's usage
  limit pauses ends `limited`, and the request carries on when the limit resets.
- **Disabled authors.** A step ends `authorDisabled` when the disable route stopped its request, as
  [disabled authors](#states) says.
- **Key stops.** A step ends `noKey` or `keyRefused`, as [key failures](#states) and [refused keys](#states) say.
- **Questions and answers.** The `question` and `answer` kinds are those of
  [the engine](authoring-request-engine.md#what-the-engine-adds). The agent host stores a `question` step in the commit whose engine answer adds a question of the work for the
  author, and its `input_summary` holds the engine's `questions.items` as JSON text, `[{ question, options, recommended }]`. The answer route stores the `answer` step, and its
  `input_summary` holds `{ answers, note }` as JSON text, where `answers` are the `{ question, option }` of the route's body and `note` is null when the author gave none.

## Budgets

Each request has limits on its rounds, tokens and time, so the cost of one request is bounded.

- **Planning calls.** At most 25 model calls in one planning step. A step that has no valid `propose_plan` call by then stops
  the request as `failed` with the outcome `noPlan`, and so does a request whose application the author
  can no longer list.
- **Working calls.** At most 50 model calls in one working or fix step. A step whose model has not ended its turn
  by then, or whose answer stops at the output limit, stops the request as `failed` with the outcome
  `unfinished`, and so does a request whose application the author can no longer list. So does a working step
  whose draft cannot be made, and a fix step whose request has no draft.
- **Checking time.** At most 450 polls of the scenario run, and of each package test, 2 seconds apart, which is
  about 15 minutes for each run. A run that has not ended by then stops the request as `failed` with the outcome `unfinished`, so a run that
  never starts does not hold the agent host for ever. The publisher stops a test run after 10 minutes.
- **Accepting time.** At most 450 polls of the accept, 2 seconds apart, the same as checking time, because an
  accept runs a validate and the application's test scenarios under the same publisher limit. An accept that has not
  ended by then stops the request as `failed` with the outcome `notAccepted`.
- **Review calls.** At most 25 model calls in one review step. A step whose model has not ended its turn by
  then, whose answer stops at the output limit, has no text or does not fit [the review's shape](#states), stops the request as `failed` with the outcome
  `unfinished`, and so does a request without a draft or whose application the author can no longer list.
- **Fix rounds.** At most `Ai:FixRounds` fix rounds, 3 by default. The request's `round` is the engine's count of
  rounds started: the first work is round 1, and each fix round adds 1. A move to `fixing` when the request already
  had `Ai:FixRounds` fix rounds stops the request as `failed` instead, and its draft is kept. So with
  `Ai:FixRounds` 1, a request that still fails after its one fix round ends `failed` in round 2. The check or review step
  that failed keeps its own outcome.
- **Tokens.** At most `Ai:RequestTokenBudget` tokens, input and output together, across every model
  call of the request, review included, 2,000,000 by default. A call is not made when the tokens used so
  far, the last call's input in the step and the binding's `MaxOutputTokens` together would pass the
  budget. The session then ends with the outcome `overBudget`, in the plan stage as in any other, and the agent host
  answers the engine `noResult`, see [the runner](model-bindings.md#the-runner). The engine fails the request as `failed`,
  which keeps its draft and erases its refresh token.
- **Time.** At most `Ai:RequestTimeout`, 30 minutes by default, which the engine counts from the plan's approval or from the
  newest request for changes, whichever is later. A retry of a conflict does not start the time again. The engine checks
  it where it would ask for a session after the plan and where a session ended without a result. A request past it then stops as `failed`, the engine asks for no further session, and the draft is kept.
  A request whose time ran out between two sessions has no step for that stop. The engine gives each session the time
  that is left when it asks for it, and the agent host cancels a session still running at that time. That session's step
  ends `timedOut` and the engine fails the request. A session that the engine asked for before the limit passed still
  runs when the agent host takes it up later.
- **Quota.** A request counts toward no quota, because the author's own key pays for it,
  see [a person's own key](model-bindings.md#a-persons-own-key).

## Accepting

Accepting moves a draft's changes into the working folder as one revision. It never puts them live:
only [publishing](authoring-publishing.md#publishing) does.

- **Who.** The author of a `ready` request accepts its draft through the accept route, see
  [routes](#routes). The route stores an `accept` with the client `studio`, and the request stays
  `ready` until the accept succeeds.
- **In Studio**. Studio gives the author an Accept button for the route.
- **By the agent.** The agent, or any MCP client of the author, asks through `accept_draft`, see
  [tools](mcp-server.md#tools). The tool stores an `accept` with the client's id only when all of these hold:
  - the application's auto-accept setting is on, see
    [AI authoring in Studio](ai-authoring-in-studio.md#auto-accept);
  - the request asked for it when it was sent;
  - its checks and its review passed in the last round, which means the newest `check` step and the newest
    `review` step have the outcome `passed` and the review comes after the check;
  - the caller holds the author role, which the MCP route checks and answers `403` without it, and is the
    author of the `ready` request that owns the draft.

  A refused call stores nothing, and [the gate](#accepting) says how it answers. A call while an accept of the draft is queued or running
  answers that accept and stores no second one.

- **Open blocking findings.** `accept_draft` refuses when the `open` findings of the newest review hold a blocking
  finding, see [the review's shape](#states), with its own error text. The author's accept route does not refuse, so
  the author stays the gate.
- **The gate**. Two refusals send the person to the request's page: the auto-accept rules above
  do not hold, and the newest review has an open blocking finding. `accept_draft` then answers a client that declared
  `elicitation.url` with the page's address as a URL elicitation, see [tools](mcp-server.md#tools). A client that did
  not, such as the agent host's, gets a tool error that names the address, and the agent host's accept step records that
  as `refused`. Every other refusal is a plain tool error, such as a caller who is not the author of
  the request, or a request that is not `ready`.
- **Outside apps** _(planned for M35)_. `accept_draft` from an outside app works under the rules of a Studio request:
  the application allows auto-accept, the request asked for it when its plan was proposed, and the newest check and
  review passed. A `notReviewed` review never passes. The agent host's turn carries out the engine's `accept` for an
  outside app's `ready` request as for any other.
- **Through the publisher.** An accept is a [publish request](authoring-publishing.md#publishing) of the kind
  `accept`. The publisher runs the requests of one application one at a time, so two accepts never
  interleave. When an accept succeeds, the publisher moves the `ready` request of that draft to
  `accepted`, sets its `finishedAt`, erases its refresh token and writes an `authoringRequest.accepted`
  audit record, in the transaction that ends the publish request. It keeps the claim of the agent host, so the
  host's last step still commits, and no step moves an `accepted` request. The agent host's next turn then brings the
  request's [engine document](authoring-request-engine.md#actions) to `accepted` too, without a second `accept_draft`. A failed accept of the author, such as a
  conflict, leaves the request `ready` with its token, and the author can accept again or drop the request. The
  agent's own failed accept ends as [accepting by the agent](#states) says.
- **All or nothing.** The publisher checks that every resource and package file the draft read or changed still has the
  version the draft recorded, applies the draft to the working folder as it is now, runs a validate with its
  contract scenarios and the application's test scenarios on the result, and commits it as a revision, see
  [revisions and drafts](revisions-and-drafts.md#accepting-a-draft). So two changes that pass alone
  cannot break the application together, and on any failure nothing is written.
- **Conflicts.** A resource or a package file that changed since the draft recorded it is a conflict, and the
  accept answers it with one `AXC0377` diagnostic for each, naming the resource, its file and its
  new version, or the package file's path and its new version.
- **Who changed it.** Each `AXC0377` diagnostic of an accept also carries `changedBy`, the author name of the newest
  revision on `main` since the draft's start that changed the resource or the package file, and `changedAt`, that
  revision's time as ISO 8601. The name is the one the revision stored, and a change made outside Studio is
  named `Axis`. Both are null when no such revision is found, for example for a resource moved to a third path.
  `GET .../requests/{id}` answers both on the accept's publish request, and no other diagnostic carries them.
- **Retrying a conflict.** When the agent's accept meets a conflict, or the author retries after theirs, the request goes back to `working`. After the
  author's retry the request keeps its conflicted draft until the agent host's turn clears it with `replaceChange`. The agent reads the folder again, makes the change on a new draft, which its first write makes, and runs the checks and the review
  again, within the request's budgets: the request keeps its `round`, tokens and time limit. The conflicted draft
  stays in the revisions repository, because no tool deletes a draft. A folder that keeps changing can conflict
  again in every round, and the budgets bound it. Studio shows a conflict to a person, who decides, see
  [AI authoring in Studio](ai-authoring-in-studio.md).

## Audit

A request keeps the whole story of the change, and its milestones write audit records.

- **The request.** Each request keeps who asked, the client, the binding and model, the plan, the diff,
  each check, the review, the tokens and who accepted or dropped it.
- **Audit records.** Sending a request, approving a plan, dropping it and accepting its draft each
  write an audit record with the author, the request id and the application, see
  [audit actions](audit-records-and-sequence-counters.md#audit-actions).
- **Usage.** Every model call, review included, adds its tokens to the tenant's
  [usage](tenant-quotas.md#usage) by binding and model.

## What reaches the model

The model sees the application's configuration and the results of its checks, never the tenant's
data.

- **Sent:** the request text, the plan, the application's resources and its modules' resources,
  diagnostics, scenario results and the reference text of the tools.
- **Never sent:** records, files, record history, process instances, secrets, binding values, keys,
  tokens and the names of people. A scenario's data is made up for the scenario.
- **Checked.** `AgentPlanningModelInputTests` runs a planning step whose scripted model reads every
  resource of an application. The tenant holds a record, a `secret` binding and a `url` binding, and
  the author's names hold markers. The test fails when a message sent to the adapter holds one of them.
