# Process flow

Most processes run straight from step to step. This page covers the steps that make a process wait
for a time, wait for an event or run another process, the loops that such waiting steps allow, the
`createRecord` operation, and processes that run without a subject record. The process resource and
its other steps are in [processes](processes.md), and each compile problem on this page is a
diagnostic with its own code, listed by topic in [diagnostic codes](diagnostic-codes.md).

## Timer step

A `timer` step waits for a time, then goes on to `next`. The time is either a fixed length after the
step runs or a moment that an expression gives:

```json
{ "name": "coolDown", "type": "timer", "wait": "PT4H", "next": "remind" }
```

```json
{ "name": "untilDue", "type": "timer", "until": "dueDate", "next": "remind" }
```

- It has exactly one of `wait` and `until` (`AXC0278`), and a `next`.
- `wait` is a positive fixed-length duration, by the rule of a task's `dueIn`
  (`AXC0084`, reported at `/steps/{i}/wait`). The time is the step's
  transaction time plus `wait`.
- `until` is an expression that gives a `date-time`, with the scope of a `when`. A problem in it is
  reported at `/steps/{i}/until` with its expression code, such as `AXC0048` for text. A time in the
  past is due at once, and a `null` fails the step.
- The step's transaction sets the instance `waiting` and queues a
  `process.timer` work item due at the time. The item stores the revision the
  step left in its `revision` column. Its history output is
  `{ "state": "waiting", "dueAt" }`. The step writes no audit record while it
  waits.
- **Working time** _(planned for M39)_. `wait` may be `{ "working": "PT8H" }`, counted on the step's or
  the process's `calendar`, see [durations in working time](working-time.md#durations-in-working-time).
- The item checks that the instance still waits at the revision the step left
  it at. Then it resumes the instance at `next`, writes `{ "next" }` and the
  `process.stepCompleted` audit record, and queues the instance's next
  `process.step` item. An item whose instance moved on, or was cancelled, is
  deleted with no other write.
- If the resume itself throws, the waiting instance is marked `failed`, with a history error and a
  `process.failed` audit record, because the deleted item would otherwise leave the instance waiting
  for ever. An operator retry then runs the timer step again.
- **On a path.** A `timer` step on a branch of a `parallel` block sets only its path `waiting`. Its
  `process.timer` item names the path in `path_id` and holds the path's revision in `revision`. The
  item resumes that path at `next`, a step of the same branch, only while the path still waits at that
  revision, and queues the path's next `process.step` item. The history row carries the path's id.
  The instance stays `waiting` on the block and the other paths are not touched. If the resume throws,
  the path becomes `failed`, with a history error and a `process.failed` audit record. The block's
  other live paths are then cancelled and the instance fails, as when a step of a path fails. See
  [paths](process-execution.md#paths).
- **Between passes.** A `repeat` step with `waitBetween` waits on the same kind of item after a pass
  ends, and its resume starts the next pass instead of a `next`. See
  [repeat step](process-blocks.md#repeat-step) and [paths](process-execution.md#paths).
- A test scenario's `advanceTime` runs due `process.timer` items, as it runs
  other due work. A timer also runs after an action when its time has already
  passed on the scenario clock. A scenario never makes a timer due early.

## Wait for event step

A `waitEvent` step waits until an event about the subject record is raised, or until its timeout.
Events are raised by `raiseEvent` steps and by an inbound endpoint call that names an `event`, see
[inbound endpoint calls](inbound-endpoints.md#the-call).

```json
{
  "name": "awaitPayment",
  "type": "waitEvent",
  "event": "PaymentReceived",
  "when": "amount >= 0",
  "timeout": { "after": "P2D", "next": "chase" },
  "next": "markPaid"
}
```

- `event` names an `event` whose entity is the subject entity. An unknown
  event is `AXC0125` and an event about another entity is `AXC0283`, both at
  `/steps/{i}/event`.
- `when` is optional. It is a boolean expression over the event's payload
  fields, as an event trigger's `when` is. Its problems have the usual
  expression codes at `/steps/{i}/when`.
- `timeout` is optional. `after` is a fixed-length duration, by the rule of
  `dueIn`, and a bad one is `AXC0084` at `/steps/{i}/timeout/after`. `next`
  names the step taken when no event came in time, and a name that is no step
  is `AXC0070` at `/steps/{i}/timeout/next`.
- **Working time** _(planned for M39)_. `timeout.after` may be `{ "working": "PT8H" }`, counted on the step's
  or the process's `calendar`, see [durations in working time](working-time.md#durations-in-working-time).
- **Which occurrence.** The step matches an occurrence in `axis.events` that
  names the instance's subject record, was raised at or after the instance's
  `created_at`, has not been used by this instance, and whose `when` is true.
  It takes the earliest one. A `when` that is false, or that fails on the
  occurrence's payload, is no match, as an event trigger skips such an
  occurrence, and it does not fail the step.
- **When the step runs.** Its transaction first takes an advisory lock on the
  subject record, so an occurrence cannot arrive between the search and the
  wait. It then looks for a match. With one, it records the match, writes
  the `process.stepCompleted` audit record and goes to `next` at once. Without
  one, it sets the instance `waiting` and writes no audit record. With a
  `timeout`, it queues a `process.timer` item due at the step's time plus
  `after`, with the revision the step left.
- **Waking.** [Event delivery](process-events.md#event-delivery) also delivers
  each occurrence to the instances that wait for its event on its record. Each
  instance gets its own transaction. It locks the instance, checks that it
  still waits in this step at the same revision, evaluates `when`, records the
  match and resumes the instance at `next`.
- **One use.** `axis.process_event_matches` holds one row per instance and
  occurrence, with a unique key on both. So an occurrence wakes an instance
  once, also in a later pass of a loop. On paths, it wakes at most one path of an
  instance, so two branches that wait for the same event on one record need two
  occurrences.
- **Timeout.** The `process.timer` item resumes the instance at
  `timeout.next`, by the same revision check, and writes the
  `process.stepCompleted` audit record as a timer resume does. An item that
  finds the instance moved on changes nothing. The event and the timeout race,
  and the first to commit wins.
- **On a path.** A `waitEvent` step on a branch of a `parallel` block goes on at once when it finds a
  match, as above. Otherwise only its path waits, and the instance stays `waiting` on the block. With a
  `timeout`, the `process.timer` item names the path and the path's revision. Event delivery also lists
  the waiting paths of an instance that waits on a block, and resumes a path that waits for the
  occurrence's event at the entry's `next`, a step of the same branch, only while the path waits in the same
  step at the same revision. The timeout resumes the path at `timeout.next` by the same revision check.
  The event and the timeout race on the path's revision, and the first to commit wins. The history
  row carries the path's id. See [paths](process-execution.md#paths).
- **The first of several events.** A step may hold `events`, a list of
  `{ "event", "when", "next" }`, in place of `event`, `when` and `next`. Each entry names an event about the
  subject record, and each entry's `event` and `when` are checked as above, at `/steps/{i}/events/{j}/event`
  and `/steps/{i}/events/{j}/when`. An entry's `next` names a step as `next` does, and a name that is no step is
  `AXC0070` at `/steps/{i}/events/{j}/next`. The step takes the earliest match across all the entries and goes
  to that entry's `next`. A `label` may sit beside `events`, as beside `event`. A step written with one `event`
  is the same as a list with one entry.
  - `AXC0391` is reported at `/steps/{i}` when the step has both `event` and `events`, or neither, when `events`
    is empty, or when a `when` or `next` sits beside `events`.
  - An event named by two entries, ignoring letter case, is `AXC0391` at the later entry,
    `/steps/{i}/events/{j}`.
  - A later occurrence of another listed event leaves the instance where it is, whether event delivery wakes it
    or the step finds the occurrence when it runs, since the instance has gone on at the first match.
- History output: `{ "state": "waiting" }` when it waits, `{ "next", "event", "eventId" }` for a match, where
  `event` is the matched entry's event, and `{ "next", "timeout": true }` for a timeout.
- **Graph and Studio.** The instance graph shows the step as `waitEvent`. A wait for one event has a
  transition to `next` and, with a `timeout`, one marked `timeout`. A wait for two or more events has no
  step-level event, one transition for each entry marked `event:<name>`, and then the timeout transition, see
  [process inspection](process-inspection.md#instance-detail). Studio's palette offers the step, and a new step
  starts with an empty `event` and `next`. Studio cannot edit `events` yet and draws no edges for its entries.

## Sub-process step

A `subProcess` step starts another process, its child, and waits until the child ends:

```json
{ "name": "fulfil", "type": "subProcess", "process": "OrderFulfilment", "subject": "order", "next": "close" }
```

- `process` names a process of the same application, ignoring letter case,
  otherwise it is `AXC0250` at `/steps/{i}/process`. A process may not reach
  itself through sub-process steps, directly or through others. Each step that
  closes such a loop is `AXC0251` at `/steps/{i}/process`, naming the chain,
  such as `'A' → 'B' → 'A'`. A process that starts itself is `'A' → 'A'`.
  `process` may also name `<module id>/<name>`, a process of a module that
  `application.json` declares. A module that it does not declare, or that only
  another module depends on, is `AXC0207` at `/steps/{i}/process`.
- `subject` is an expression that gives a reference to a record of the child's
  subject entity. It may be left out when the child's subject entity is the
  parent's. The child then runs for the same record. A missing `subject` is
  `AXC0252` at `/steps/{i}` when the child's entity is not the parent's or the
  parent has no subject. It is not checked when either entity is unknown. A
  `subject` given to a child without a subject is `AXC0252` at
  `/steps/{i}/subject`. The expression is type-checked over the parent's scope,
  as a decision `when` is, and keeps its own code.
- A child without a subject takes `parameters` instead of `subject`, see
  [Processes without a subject](#processes-without-a-subject). `parameters`
  maps each parameter name of the child to an expression of its type. Every
  parameter is required. A parameter that is missing is `AXC0253` at
  `/steps/{i}/parameters`, and one that is unknown or repeated, ignoring
  letter case, is `AXC0253` at `/steps/{i}/parameters/{name}`. `parameters`
  given to a child with a subject are `AXC0253` at `/steps/{i}/parameters`.
- **Start.** The step's transaction starts the child as a
  [start from a trigger](process-events.md#starts-from-triggers) does, as
  `system`, and sets the parent `waiting`. The child is pinned to the
  parent's release, not the active one. Its instance row holds
  `parent_instance_id` and `parent_step`. A step on a branch of a
  [`parallel` block](process-blocks.md#parallel-step) also records its path in
  `parent_path_id`, and sets that path `waiting` while the instance stays
  `waiting` on the block. The `process.started` audit record
  adds `"parentInstanceId"`. The parent's waiting step writes no audit record
  of its own: the child's `process.started` record stands for it.
- **Cannot start.** A child that already runs for that record, whose
  `startCondition` is not true, or whose record is missing, fails the parent's
  step with a fixed error that names the step and the child process, never a
  value.
- **End.** A child that completes queues a `process.resume` item for its
  parent. The item resumes the parent at `next`, by the revision check, and
  writes the `process.stepCompleted` audit record as `system`. A child with a
  `parent_path_id` resumes only that path, on `next` within the branch, and the
  instance stays `waiting` on the block, see [Paths](process-execution.md#paths).
  An item for a parent that is not waiting on that child is logged and
  discarded, and so is one for a path that is no longer `waiting` on the step,
  such as a path that its block cancelled.
- **Failure.** A child that fails leaves the parent `waiting`, and an operator
  retries the child. When the retried child completes, the `process.resume`
  item resumes the parent at `next`. The inspector shows
  the failed child under the parent. A cancelled child fails the parent's step
  when the parent is `waiting` on that step for this child. The error is
  fixed, `The sub-process of the step '{step}' was cancelled.`, and the
  history row's output is `{ "childInstanceId" }`. The audit record
  `process.failed` is written as `system`. On a branch the cancelled child fails
  its path with the same error, and through the path the block, as a failed
  step of a path does: the block's live paths are cancelled with their open
  tasks `closed`, and the instance fails.
- **Cancel.** Cancelling the parent cancels its `running` and `waiting`
  children, in the same transaction, see
  [Cancel](process-operator-commands.md#cancel). The parent ends `cancelled`, not
  `failed`.
- History output: `{ "state": "waiting", "childInstanceId" }`, then
  `{ "next", "childInstanceId" }`, or `{ "childInstanceId" }` with the error
  when a cancelled child fails the step. On a branch each row carries the
  path's id.
- The instance detail graph shows the step as an `operation` step.

## Loops

A process may loop back to an earlier step when every cycle passes through a waiting step, so that a
reopened case can go round again. A `task`, a `timer` and a `waitEvent` are waiting steps for the
compiler. `AXC0073` reports only a cycle with no waiting step, which would run for ever: a cycle of
`decision` and `operation` steps is reported, and so is a cycle through a call step with no task in
it. See [Compile checks](processes.md#compile-checks).

- Each pass writes its own history rows, told apart by `revision`.
- **Calls in a loop.** A step stages one connector call or one package call
  per pass. The unique index of `axis.connector_calls` and
  `axis.package_calls` is on (`process_instance_id`, `path_id`, `step`,
  `staged_revision`), where `staged_revision` is the instance revision the
  step ran at, for the root path. An operator retry stages the latest call of the step again,
  under the same operation identity, and sets its `staged_revision` to the
  revision the step runs at again. Resolve finds its call by id. The
  inspector lists every pass's calls, oldest first.
- **Service desk.** A reopened ticket loops back to the agent's resolve task,
  and its status goes back to `assigned`.
- **Repeats.** _(planned for M38)_ In a [repeat step](process-blocks.md#repeat-step)'s body, a transition
  back to the body's `start` needs no waiting step, because the repeat's own limits end it. Any other
  cycle in the body is a loop, as it is outside a block.

## Create record operation

A `createRecord` operation creates a record of another entity, such as a note on a ticket:

```json
{
  "name": "logVisit",
  "type": "operation",
  "operation": "createRecord",
  "entity": "TicketNote",
  "set": { "ticket": "id", "text": "'Reopened by the requester'" },
  "next": "resolve"
}
```

- `entity` names a root entity of the application, not a child entity. An
  unknown entity is `AXC0260` and a child entity is `AXC0261`, both reported at
  `/steps/{i}/entity`. Neither is reported when the entity's file failed to
  load.
- `set` is required and has at least one field. It maps fields of that entity
  to expressions with the scope of a `when`. The checks of an `updateRecord`
  `set` apply to its keys and types: an unknown field is `AXC0079`, a mistyped
  value is `AXC0048`, and a computed, sequence or child collection field is
  `AXC0080`. A creator field is `AXC0080` too, because the step sets it to
  `system`.
- Process expressions see `id`, the subject record's id, typed as a reference
  to the subject entity.
- The step creates the record through the record create command, as `system`,
  in the step's transaction. Sequences, computed fields, validations and field
  defaults apply. A creator field gets `system`, and a
  [matched reference](resource-files.md#matched-references) is set after it. A validation failure fails the
  step and leaves no record. The step does not run the actor's grants, as
  `system` holds none. It shares the in-transaction part of the create path
  with the record command, so the two do not drift apart.
- A required field that `set` leaves out and that has no default, formula,
  sequence or creator fails the step at run time with `Required.`, as a missing
  required field fails an API create. The compiler does not check for it.
- It writes the `record.created` audit record with the actor `system`, and data
  change triggers on `create` fire, as for every write through the record
  command.
- History output: `{ "next", "recordId" }`.
- A process without a subject may use the step. The engine then takes the start
  lock and reads the active release itself.
- In Studio, the operation picker offers `createRecord`. Its panel has an entity
  picker, which lists every entity because the Studio names do not say which
  are child entities, and `set` rows keyed by the fields of the picked entity.
  The step's `entity` is a reference of the relation `created entity`, so
  renaming the entity updates it and Studio's "used by" lists the process.

## Processes without a subject

A process may leave out `entity` and declare typed `parameters` instead, for work that concerns no
single record, such as a daily reminder. It has no subject record, and its instances run on the
values they started with.

```json
{
  "id": "0c7a4c1e-9f1e-4f43-9b1a-6a3d0b5e2f11",
  "kind": "process",
  "name": "DailyOverdueReminder",
  "title": { "textKey": "processes.dailyOverdueReminder.title" },
  "formatVersion": 1,
  "parameters": [{ "name": "daysOverdue", "type": "integer" }],
  "start": "remind",
  "steps": [
    {
      "name": "remind",
      "type": "operation",
      "operation": "notify",
      "to": [{ "role": "service-desk-lead" }],
      "channels": ["inApp"],
      "message": {
        "subject": { "textKey": "notifications.overdue.subject" },
        "body": { "textKey": "notifications.overdue.body" },
        "values": { "days": "daysOverdue" }
      },
      "next": "done"
    },
    { "name": "done", "type": "end" }
  ]
}
```

- `parameters` is a list of `{ "name", "type" }`. The types are the scalar
  types of rule parameters. Names are unique, ignoring letter case, and a
  repeated name is `AXC0245`. A process has `entity` or `parameters`, not both
  and not neither. Either mistake is `AXC0244`, reported at `/parameters` when
  there are both and at the root of the file when there is neither.
- Expressions see the parameters by name, and the named rules. There is no
  record, so there is no `id` and no field path. The start condition, a
  decision `when` and the inputs of a connector or package operation are
  checked over this scope.
- **Steps.** `decision`, `createRecord`, `callConnector`, package operations,
  `timer`, `subProcess`, `notify` and `end` are allowed. `updateRecord`,
  `raiseEvent`, `task` and `waitEvent` need a subject and are `AXC0246`. So is
  the `output` of a `callConnector` or package operation step, because it
  writes the subject. A `waitEvent` is reported at `/steps/{i}/type`, as a `task` is, and the
  compiler reports no other problem in such a step.
- **Triggers and other starts by name.** An event, data change or schedule
  trigger that names a process without a subject is `AXC0247`, except a
  schedule trigger without a data source, which must name one (`AXC0249`
  otherwise). An endpoint, a
  page `startProcess` action and a scenario step that name one are reported
  with their usual codes for a process over another entity: `AXC0117`,
  `AXC0088` and `AXC0184`.
- **Instance.** `axis.process_instances` stores `subject_id` as null and the
  values in a `parameters` `jsonb` column. The partial unique index treats a
  null subject as one value (`NULLS NOT DISTINCT`), so one instance of the
  process runs at a time. The engine evaluates a decision `when` and the inputs
  of a connector or package operation over the stored values, and locks, reads
  and writes no record. The step history `input` has a null `subjectId` and
  `subjectVersion`.
- **Start endpoint.** The body is `{ "parameters": { … } }` instead of
  `{ "subjectId" }`. A missing, unknown or mistyped parameter is a `400` keyed
  `/parameters/{name}`. The `startCondition` sees the parameters. A running
  instance is the `409`. The user needs the `start` grant only. See
  [the start endpoint](processes.md#a-process-without-a-subject).
- **Other starts.** A [schedule trigger without a data
  source](process-events.md#scheduled-jobs), a [delete
  trigger](process-events.md#delete-triggers) and a sub-process step give the
  parameters. A start that finds the process running is skipped, as for a
  record.
- **Inspection.** The instance list and detail return `subjectId: null` and need
  only the `inspect` grant. The detail lists no commands, and a stored call
  input is hidden. The detail's `input` follows the
  [parameter rule](process-inspection.md#values-and-masking). Retrying, cancelling and resolving need only the grant.
