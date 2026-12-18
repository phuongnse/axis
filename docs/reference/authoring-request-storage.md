# Authoring request storage

This page gives the tables that hold [authoring requests](authoring-requests.md) in each tenant
database. The other system tables are in [storage](storage.md#system-tables).

## Authoring requests

`Axis.Configuration` owns the two tables of [authoring requests](authoring-requests.md#durable-requests)
in the `axis` schema of each tenant database. The server inserts a request and changes its state
when the author approves, changes the plan or drops it. The publisher moves a `ready` request to
`accepted` when the accept of its draft succeeds, and stores the author's notice when the accept is not Studio's. The agent host writes the rest.

- **`axis.authoring_requests`.** One row per request: `id` (`uuid`, a version 7 UUID),
  `application_id` (`uuid`, the application `id`), `author` (`text`, a user id), `text`, `state`
  (`text`, see [states](authoring-requests.md#states)), `binding`, `title`, `application_name`, `claimed_by` (all `text`,
  null), `plan` (`jsonb`, null, of [the plan's shape](authoring-requests.md#states)), `draft_id` (`uuid`, null), `round` (`integer`) and `tokens` (`bigint`), both 0 at first,
  `auto_accept` (`boolean`, false at first), `client` (`text`, `studio` at first, or the outside app's client id), `client_name` (`text`, null, the
  outside app's registered name as the tenant's realm gives it, null when the realm cannot, and always null for a request sent in Studio), `sent_at` (`timestamptz`), and `approved_at`,
  `finished_at` and `claimed_until` (`timestamptz`, null), and `refresh_token` (`bytea`, null). `part_of` (`uuid`, null) is the split request that a part belongs to, and `part_number` (`integer`, null) is the part's 1-based place in its plan. Both are null for a request that is no part. `part_of` is a foreign key to `id` that deletes the part with its split request, and an index on it serves the parts of a request. The
  `round` is the engine's count of rounds started, 1 for the first work and 1 more for each fix round, see [fix rounds](authoring-requests.md#budgets). The
  `refresh_token` holds the agent host's refresh token, encrypted with the tenant data key in the
  [sensitive value format](data-encryption.md#sensitive-field-values) and bound to the tenant and the
  request. No route answers it, and a commit that leaves the request `accepted`, `noChange`, `dropped` or `failed` sets it to null. The send stores it, and so does the approve route of a split plan for each part, in the commit that creates the part, and it sets the split request's to null in that commit. For an outside app's request the approve route
  stores it, in the commit that moves the request to `working`, because approval is the first moment its author has a Studio session for it, see
  [outside apps](authoring-requests.md#states). Indexes on
  `(application_id, sent_at, id)` and `(sent_at)` serve the list and the monthly count, which leaves out the parts of a split request. The planning step
  sets `title`, at most 80 characters, and `plan` together. A plan stored as text before `plan` became `jsonb`
  is `{ summary }` with its text as the summary and every other group `[]`. `engine_state` (`jsonb`, null) is the
  engine state document, at most 48,000 bytes as sorted, compact UTF-8 JSON, see
  [the state document](authoring-request-engine.md#the-state-document), and `engine_revision` (`bigint`) is its
  revision, 0 at first. `application_name` is the manifest `name` of the request's application. The send sets it, and a migration filled it for an older request from the `folder` of the newest `accept` publish request of its application, so a request whose application never had one has none. The notices of the request name the application with it. The send stores the first document, the engine's answer to `created` and `start`, at revision 1, in the insert of the request. The MCP server's `propose_plan` stores the first document too, the engine's answer to `created` alone, which is in `new`, at revision 1 in the same transaction as the insert, and writes `state` as `awaitingApproval` in that insert, with `client`, `client_name`, `plan` and `title`. This is one of three writes of `state` that are not derived from the document, see [columns and steps](authoring-request-engine.md#the-state-document). An `accepted` request stays so. A split request, one that has parts, takes its `state` from its parts: `working` while a part has not ended, then `accepted`, `noChange` or `dropped`, see [the split request's state](authoring-requests.md#states). The commit that ends a split request also sets `finished_at`, when it has none, and erases its refresh token. A write of a new document takes effect only when `engine_revision` is still the one the writer
  read, and raises it by one, so a stale write changes nothing. One commit writes the document, the derived `state`, `round` and `tokens`
  columns and the step rows, inside a transaction that its caller opens and ends. The commit of a plan session's answer also writes `plan` and `title`,
  in the same statement, and every other commit leaves them as they are. The agent host's store calls it, and so can a route of the server
  together with its audit record. The commit of a move also stores the author's notice of it, in the same transaction, see
  [tenant notices](notifications.md#tenant-notices): Plan ready on a move to `awaitingApproval`, Draft ready on a move to `ready` from another engine
  state, and Request stopped on a move to `failed`. A commit from an out-of-date revision stores none, and neither does a request with no `application_name`.
  The publisher's accept stores Draft accepted in its own commit for a client other than Studio.
- **`axis.authoring_request_steps`.** One row per step: `id` (`uuid`), `request_id` (`uuid`, deleted
  with its request), `ordinal` (`integer`, unique per request), `kind`, `input_summary` and `outcome`
  (`text`, null), `tokens` (`bigint`), `messages` (`jsonb`, null), `checks` (`jsonb`, null), `resource` (`jsonb`, null), `model` (`text`, null), `started_at` (`timestamptz`) and
  `finished_at` (`timestamptz`, null). The worker sets `messages` to null 30 days after `finished_at` and keeps the row, see
  [durable requests](authoring-requests.md#durable-requests). A comment that asks for another plan is a `planChange` step. A `write` step holds
  the resource it wrote or deleted in `resource`, `{ kind, id, name }`, and `resource` is null on every other step, see
  [writes](authoring-requests.md#states). `model` is the `Model` of the request's binding, for a step whose session got at least one answer from the model, and null on every other step,
  see [the read route](authoring-requests.md#routes). A step that
  never finished has the `outcome` `interrupted` once a later host closes it, see
  [resuming](authoring-requests.md#durable-requests). A step that found the author's token ended
  has the `outcome` `tokenEnded`, see [acting for the author](authoring-requests.md#acting-for-the-author).
  A planning step that wrote no plan has the `outcome` `noPlan`, see
  [planning calls](authoring-requests.md#budgets). A working step that did not finish the change has the
  `outcome` `unfinished`, see [working calls](authoring-requests.md#budgets), and the working step sets
  `draft_id` once it makes the request's draft. An outside app's first write through `authoringRequest` sets it too, see
  [the MCP server](mcp-server.md#tools). A `fix` step works on that draft, see
  [fixing](authoring-requests.md#states). It has no `outcome` when it moves the request to `checking`, and
  the `outcome` `unfinished` otherwise, and it stores no `checks`. A step stopped by the token budget has the `outcome`
  `overBudget`, and one still running at the time limit has `timedOut`, see [budgets](authoring-requests.md#budgets). `messages` holds the step's model messages as a JSON
  array of `{ role, content }`, where `content` is a list of `text`, `toolCall` and `toolResult` parts.
  A `check` step has the `outcome` `passed`, `failed` or `unfinished`, see
  [checking](authoring-requests.md#states) and [checking time](authoring-requests.md#budgets), and its `checks` holds
  `{ compile, packages, scenarios }`: `compile` has an `outcome` of `passed` or `failed`, and `packages` and `scenarios` also
  have `notRun`. `compile` has its `diagnostics`, and `scenarios` has its `request` id, its `diagnostics` and its `items`, the scenario
  results of the run. `packages` has its `items`, one for each package that the draft changed and still holds, each with its `package`,
  its `request` id, its `status`, its `diagnostics` and its `tests`, the test results of the package.
  A `review` step has the `outcome` `passed`, `findings`, `unfinished` or `notReviewed`, see [reviewing](authoring-requests.md#states) and
  [review calls](authoring-requests.md#budgets), and its `checks` holds `{ review }`, the review in
  [the review's shape](authoring-requests.md#states): `{ outcome, summary, findings, criteria, checklist, open }`. The `outcome` is `passed` or
  `findings`, and `open` holds the suggestions of a passed review. A review that is `unfinished` stores no `checks`.
  A `notReviewed` step is an outside app's review that made no model call, because the author has not connected their AI,
  see [outside apps](authoring-requests.md#states). It stores no `checks`, and its `tokens` are 0.
  An `accept` step has the `outcome` `accepted`, `refused`, `conflict` or `notAccepted`, see
  [accepting by the agent](authoring-requests.md#states) and [accepting time](authoring-requests.md#budgets), and it stores
  no `checks`. A `conflict` clears the request's `draft_id` in the commit that moves it to `working`. The publisher
  keeps `claimed_by` and `claimed_until` when it moves a request to `accepted`, so the host's own commit of its `accept`
  step finds its claim, and a step never moves an `accepted` request.
  A `changeRequest` step holds the author's comment in `input_summary`, see
  [requesting changes](authoring-requests.md#routes). It has no `outcome` and no `checks`.
  A `retry` step marks the author's retry of an accept conflict, see
  [retrying a conflict as the author](authoring-requests.md#routes). It has no `input_summary`, no `outcome` and no `checks`.
  A step that was stopped because its author was disabled has the `outcome` `authorDisabled`, see
  [disabled authors](authoring-requests.md#states).
