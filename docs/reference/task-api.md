# Task API

The task API lets the signed-in user list the tasks they may act on, read one task, ask what its form
shows for a draft, complete it with an outcome and save its form's changes without completing it. The user is the user of the
[session](security.md#sign-in-and-the-session). The task states are in
[process states](process-states.md#task-states), and claim, release, reassign, overdue tasks,
escalations and deadlines are in [task deadlines and claims](task-deadlines.md).

| Route                                        | What it does                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /api/apps/{app}/tasks`                  | Lists the tasks the user may act on, see [list my tasks](#list-my-tasks)                          |
| `GET /api/apps/{app}/tasks/{id}`             | Reads one task, see [read one task](#read-one-task)                                               |
| `POST /api/apps/{app}/tasks/{id}/form-state` | Answers what the task's form shows for a draft, see [form state of a task](#form-state-of-a-task) |
| `POST /api/apps/{app}/tasks/{id}/complete`   | Completes a task with an outcome, see [completing a task](#completing-a-task)                     |
| `POST /api/apps/{app}/tasks/{id}/save` | Saves the changes to a task's subject record without completing the task, see [saving a task](#saving-a-task) |
| `POST /api/apps/{app}/tasks/complete-many` _(planned for M43)_ | Decides several tasks with one outcome, see [deciding several tasks](#deciding-several-tasks) |

## Who may act

Who may act on a task is decided by its assignee, at the moment of each action. The user may act on
a task when they are its assignee, or when the task's assignee is a role and the user holds it. The
user's roles are the roles kept in their session. A role counts only when the active release declares
it, so a task assigned to a role the active release does not declare can be listed, read or completed
by nobody. This is checked on every request. Policies add to this check and never replace it. A
claimed role task is listed and may be completed only by its claimer, see
[Claim and release](task-deadlines.md#claim-and-release).

- **Delegate.** _(planned for M43)_ The delegate of an assignee who is away may act on the task, and the task
  read shows `onBehalfOf`, see [absences](user-administration.md#absences).
- **Excluded people.** _(planned for M43)_ An excluded person may not list, read, claim or complete the task.
  The answer is the `403` of [task API errors](#task-api-errors).

## Policies on tasks

Policies decide which fields of the subject record a task shows, never whether the user may act on
the task.

- The assignee check is enough to list, read and complete a task. The user needs no grant on the
  subject entity, and its read filters do not apply.
- The task's `form` and its `entity` leave out the fields the user may not read on the subject
  entity. A user with no `read` grant on it reads no field. A form section left with no field is left
  out too.
- Which fields the user may read comes from the policies of the active release, so a grant change
  applies to open tasks at once. The form's layout still comes from the task's release. Fields are
  matched by name.
- A value for a field the user may not read is refused as a field the form does not make editable,
  with "Cannot be set.".
- Field write grants do not apply to the values of a task completion: the form decides which fields
  are editable.
- `subject.label` uses the subject entity's display field from the task's release, and readability
  still comes from the active release's policies. The label is `null` when the user may not read that
  field, as in the record API's [label rule](record-api.md#record-shape).

## List my tasks

`GET /api/apps/{app}/tasks?page=&pageSize=&sort=&search=&filter=` lists the `open` tasks the user may
act on, whatever release their instance is pinned to. The five parameters follow the record API's
[paging and sorting](record-api.md#paging-and-sorting), and PostgreSQL applies them. The list has two
fields:

- `subject` is text, and `search` looks in it. It is the subject label that `subject.label` shows.
- `dueAt` is a date. A filter compares its UTC day and a sort uses its exact time. A `sort=-dueAt`
  puts the tasks with no due date first.

A subject label the user may not read is empty for all three parameters: a search never finds it, a
filter never compares its value, and a sort puts it with the empty labels. A `sort` or a `filter` on
any other field is a `400` keyed `sort` or `filter`, like every other list. With no `sort`, the tasks
are ordered by `dueAt` ascending with no due date last, then by `createdAt`, then by `id`. With a
`sort`, tasks that sort as equal keep that order. `totalCount` counts only the tasks that match
`filter` and `search`.

```json
{
  "items": [
    {
      "id": "0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f01",
      "releaseId": "0192f49a-1b2c-7d3e-8f40-5b6c7d8e9f01",
      "process": "PurchaseRequestApproval",
      "step": "managerApproval",
      "labelKey": "purchaseRequest.managerApproval",
      "subject": {
        "entity": "PurchaseRequest",
        "id": "0192f4a7-3b1c-7e2d-9a4f-1c2d3e4f5a6b",
        "label": "PR-2026-00042"
      },
      "claimedBy": null,
      "dueAt": "2026-10-13T02:05:00Z",
      "overdue": false,
      "createdAt": "2026-10-10T02:05:00.123456Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "totalCount": 1
}
```

- `releaseId` names the task's release. The inbox loads the texts of each release its rows name, so
  each step label uses its own release's texts.
- `subject.label` is the value of the display field from the task's release. It is `null` when the
  active release's policies do not let the user read that field.
- `claimedBy` is the user id of the holder who claimed the role task, or `null`. A claimed task is
  listed for its claimer only.
- `dueAt` is `null` when the step has no `dueIn`.
- `overdue` is `true` when `dueAt` has passed, worked out when read, see
  [Task states](task-deadlines.md#task-states).
- **`dueTimeZone`** _(planned for M39)_. The IANA time zone of the calendar that counted `dueAt`, or
  `null` for a fixed-time due date, see [durations in working time](working-time.md#durations-in-working-time).
- **`workingTimeLeft`** _(planned for M39)_. An ISO 8601 duration of the working time from now to `dueAt`,
  worked out when read. It is `null` for a fixed-time due date and for an overdue task.
- **`atRisk`** _(planned for M39)_. `true` when the task is at risk, see
  [Task states](task-deadlines.md#task-states).
- **Completed tasks.** _(planned for M43)_ `state=open` is the default. `state=completed` lists the tasks the
  user completed, newest `completedAt` first, and each item adds `completedAt` and `outcome`. Any other
  `state` is a `400` keyed `state`.
- **Outcomes.** _(planned for M43)_ Each item lists `outcomes`, as [read one task](#read-one-task) does, so the
  inbox can offer the outcomes that every selected task shares.

The list answers within 300 ms for a holder of a role with 1,000 open role tasks, 300 of them claimed
by others, and its count reads through the task index. This is the Reads objective of
[performance](performance.md#objectives), and `TaskInboxPerformanceTests` fails when the best of
three calls takes 300 ms or more.

## Read one task

`GET /api/apps/{app}/tasks/{id}` returns one task in any state:

```json
{
  "id": "0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f01",
  "releaseId": "0192f49a-1b2c-7d3e-8f40-5b6c7d8e9f01",
  "process": "PurchaseRequestApproval",
  "instanceId": "0192f4a9-2d3e-7f40-8a1b-2c3d4e5f6a7b",
  "step": "managerApproval",
  "labelKey": "purchaseRequest.managerApproval",
  "state": "open",
  "assignee": { "user": "maria", "role": null },
  "claimedBy": null,
  "subject": {
    "entity": "PurchaseRequest",
    "id": "0192f4a7-3b1c-7e2d-9a4f-1c2d3e4f5a6b",
    "label": "PR-2026-00042"
  },
  "form": {
    "name": "PurchaseRequestReview",
    "sections": [
      {
        "name": null,
        "titleKey": "purchaseRequest.sections.decision",
        "visibleWhen": false,
        "fields": [{ "name": "decisionComments", "readOnly": false, "visibleWhen": false }]
      }
    ],
    "steps": [],
    "entity": { "name": "PurchaseRequest", "fields": [] }
  },
  "outcomes": [
    { "name": "approve", "labelKey": "task.approve" },
    { "name": "return", "labelKey": "task.return" },
    { "name": "reject", "labelKey": "task.reject" }
  ],
  "dueAt": "2026-10-13T02:05:00Z",
  "overdue": false,
  "createdAt": "2026-10-10T02:05:00.123456Z",
  "completedAt": null,
  "completedBy": null,
  "outcome": null,
  "commands": [],
  "reassignRoles": []
}
```

- `releaseId` names the task's release. The task page loads its texts with
  `GET /api/sites/{path}/texts/{locale}?release={releaseId}`.
- `subject.label` uses the display field from the task's release. The active release's policies
  decide whether the user may read it, and otherwise the label is `null`.
- `assignee` has the user id or the role name, and the other is `null`.
- `claimedBy` is the user id of the holder who claimed the role task, or `null`. Other holders can
  still read a claimed task.
- `form` is the step's form in the task's release, so a task pinned to an earlier release keeps its
  own layout. It has the shape of a form widget's `form` metadata, plus `entity` in the shape of a
  widget's `entity` metadata, so the task page knows each field's type. See
  [form widget](form-widget.md) and [frontend](frontend.md). The example shortens both.
- Like the form metadata of the [form widget](form-widget.md), `form` holds `visibleWhen` as a yes or
  no flag on each field and section, each section's `name` (`null` when it has none), and `steps`
  (`[]` when the form has none). Sections the user cannot read, and the steps left empty by that, are
  left out, and the condition expressions stay on the server. See
  [Form conditions and steps](form-conditions.md#form-conditions-and-steps).
- `completedAt`, `completedBy` and `outcome` are `null` while the task is `open`.
- `overdue` is `true` only for an open task whose `dueAt` has passed. A completed, cancelled or
  expired task reads `false`.
- **Closed tasks.** _(planned for M38)_ A `closed` task reads `overdue` as `false` too.
- `commands` lists what the user may do with the task now, and `reassignRoles` the roles they may
  reassign it to. The claim, release, reassign and complete responses carry both too, see
  [Inbox and task page](task-deadlines.md#inbox-and-task-page).
- **`onBehalfOf`** _(planned for M43)_. The user id of the absent assignee the task was moved from, or `null`,
  see [absences](user-administration.md#absences).

## Form state of a task

`POST /api/apps/{app}/tasks/{id}/form-state` answers what the task's form shows for a draft, as the
record API's [form state](record-form-state.md#form-state) does for a record form. It needs
`Content-Type: application/json` and the [CSRF header](record-api.md#create-update-and-delete).

```json
{ "values": { "decisionComments": "Fine for Q4." }, "touched": ["decisionComments"] }
```

- The body has `values` and `touched`, with the shapes of the record API. There is no `recordId`,
  because the subject record is the task's.
- The response has `sections`, `fields`, `errors` and `defaults`, as in the record API. `defaults` is
  always `{}`, because the subject record exists.
- It uses the form from the task's release and the subject record. Fields the user may not read are
  left out of `fields`.
- It writes nothing, and runs no unique or reference-existence check.
- A subject record that no longer exists is a `404` with the title "No record has this id.".
- The checks follow the order of [Task API errors](#task-api-errors): `401`, `404`, `403`, then `409`
  when the task is not `open`.

## Completing a task

`POST /api/apps/{app}/tasks/{id}/complete` records the decision on a task and resumes its instance:

```http
POST /api/apps/{app}/tasks/{id}/complete
Content-Type: application/json

{ "outcome": "approve", "values": { "decisionComments": "Fine for Q4." }, "version": 3 }
```

- `outcome` is required. It names one of the step's outcomes, ignoring letter case.
- `values` is optional. It holds only fields the task's form makes editable and the user may read, in
  the record API's [value format](record-api.md#request-bodies-and-values).
- `version` is the subject record's version, as the record API reads it. It is required when `values`
  is not empty.
- The response is `200` with the completed task, in the shape of a single read.

One transaction records the decision:

1. It locks the task row and checks that the task is still `open`.
2. It writes `values`, when there are any, through the record update command, so computed fields are
   recomputed and validations run.
3. It sets the task's `outcome`, `completedBy` and `completedAt`, and its state to `completed`.
4. It sets the instance to `running` on the outcome's `next` step, with a new revision. The instance
   must be `waiting` on the task's step. For a task on a path of a [`parallel` block](process-blocks.md#parallel-step),
   it sets that path to `running` on `next` within the branch, with a new revision, and the path must be
   `waiting` on the task's step. The instance stays `waiting` on the block, and the block's other paths are
   not touched.
5. It writes the history row of the task step at the revision the instance, or the path, waited at.
   For a task on a path, the row names the path. Its `decision`
   is the outcome's declared name. Its input is `{ "subjectId", "subjectVersion" }`, with the version
   the values were written over, or `null` when there are no values. Its output is
   `{ "taskId", "outcome", "next" }`, plus `subjectVersion`, the version the values wrote, when there
   are any.
6. It writes the audit record `task.completed`, with the user as its actor and details
   `{ "outcome", "fields" }`. `fields` names the changed fields in declaration order and holds no
   values. A completion writes no `record.updated`.
7. It deletes the task's pending `task.escalate` and `task.deadline` work items, see
   [Escalations and deadline](task-deadlines.md#escalations-and-deadline).
8. It inserts the work item for the outcome's `next` step. For a task on a path, the item names the path.

The form, the outcomes and the record write all use the release the instance is pinned to. When any
part fails, nothing is written. The worker then runs the next step as usual.

## Saving a task

`POST /api/apps/{app}/tasks/{id}/save` saves the changes to a task's subject record and leaves the task open:

```http
POST /api/apps/{app}/tasks/{id}/save
Content-Type: application/json

{ "values": { "decisionComments": "Fine for Q4." }, "version": 3 }
```

- `values` is required and holds at least one field, so a missing or empty `values` is a `400` at `/values`
  with "Required.". It is checked as a completion's `values` is: only fields the task's form makes editable and
  the user may read, in the record API's [value format](record-api.md#request-bodies-and-values).
- `version` is required, so a missing one is a `400` at `/version` with "Required.". It is the subject record's
  version, as the record API reads it. An `outcome` is a `400` at `/outcome` with "Unknown property.".
- The keys and messages of these checks are a completion's, with no `/outcome`, and the request needs the
  [CSRF header](record-api.md#create-update-and-delete) and JSON, as completing does.
- The response is `200` with `{ "version": 4 }`, the subject record's new version.

One transaction saves the values:

1. It locks the task row and checks that the task is `open`. Only someone who may complete the task may save
   it, so only the claimer may save a claimed role task, and another holder gets `403`.
2. It writes `values` through the record update command, so computed fields are recomputed and validations
   run, and it writes the usual `record.updated` audit record, as the record API does.
3. It changes nothing else. The task stays open, and its instance, its history rows and its work items are
   untouched.

The form and the record write use the release the instance is pinned to. When any part fails, nothing is
written. A failure is answered as [Task API errors](#task-api-errors) says, in the same order: the CSRF
header and a read-only tenant give `403` first, then `401`, `404`, `403`, `409` for a task that is not
`open`, `415`, `400`, a stale `version` as `409`, and the other write failures.

## A task for several people

_(planned for M38)_

A `task` step may give its task to several people, see [several assignees](processes.md#steps). Each
person has a task of their own, and the step's rule of completion says when enough of them have
answered. Everything else on this page holds for each of these tasks, as for any other.

- **Creating.** The step's transaction evaluates `users.from` and `user`, and inserts one `open` task
  for each distinct user id, all with one `group_id` and one `due_at`, because the deadline is the group's, see
  [process tables](process-tables.md#tasks). A person added later and a reassigned task keep it, see
  [add a person](task-deadlines.md#add-a-person). A `null` or blank id, and an empty list, fail the step.
  One `task.created` audit record holds `{ "step", "groupId", "taskIds" }`. Each task gets its own
  escalation items, and the group gets one deadline item, on its first task by id.
- **Each answer is kept.** Every answer completes its person's task as
  [Completing a task](#completing-a-task) says, values included, and the person's outcome stays on
  their task. The transaction first locks every task of the group in id order, then the instance, then
  the path. Two answers at once therefore queue one after the other, and exactly one of them decides the
  task.
- **Decided.** The task is decided as soon as no answer still to come can change its outcome, under
  the rule of [processes](processes.md#steps), which may take `otherwise`. Under `majority` of three,
  two answers that agree decide it. Under `all`, two answers that differ decide it, because no outcome
  can still win, and `otherwise` is taken. An answer that does not decide it leaves the instance and
  its path as they are. It runs steps 1 to 3 and 6 of [Completing a task](#completing-a-task) and
  writes its history row, see [History output](process-tables.md#history-output). It deletes its own
  pending `task.escalate` items and leaves the group's `task.deadline` item, which belongs to the group.
- **The deciding answer.** Only the answer that decides the task also runs steps 4, 5, 7 and 8 of
  [Completing a task](#completing-a-task), for the path of the task step and on the decided outcome's
  `next`. It deletes the pending `task.escalate` and `task.deadline` items of the group, and sets
  the group's other `open` tasks to `closed`, writing the audit record `task.closed` with details
  `{ "taskId", "decidingTaskId" }` and the actor `system` for each. A `closed` task has no outcome and
  leaves every inbox. The history row's `decision` is the decided outcome, while its output's `outcome`
  and the audit record `task.completed` keep the person's own answer, which differs under `otherwise`.
- **Decided once.** A module contract counts the task as decided once, whatever the number of people,
  see [the deciding task](module-contracts.md#the-deciding-task).
- **Deadline.** The group's deadline expires every open task of the group at once and moves the
  instance on once, see [escalations and deadline](task-deadlines.md#escalations-and-deadline).
- **Adding a person.** A person may be added to an open task, see
  [add a person](task-deadlines.md#add-a-person).

## Sharing role tasks

_(planned for M43)_

A `role` assignee's `give` says how its task goes to a holder of the role. The task stays a role task, claimed
for the holder it goes to. The role is checked again each time the holder acts, so a holder picked from a
profile that no longer carries the role cannot act.

- **`claim`.** The default. The task waits for a holder to claim it, see
  [claim and release](task-deadlines.md#claim-and-release).
- **`fewestOpen`.** The task goes to the eligible holder with the fewest open tasks in the application.
- **`turn`.** The task goes to the eligible holder whose last task from this step is oldest, or who has none.
  Ties are broken by user id. No table keeps the turn: the task rows hold it.
- **Holders.** The holders are the people given the role, see [roles](user-administration.md#roles), and the
  people whose last sign-in carried it, kept in their profile, see [user profiles](notifications.md#user-profiles).
  People who are excluded or away are skipped.
- **No holder.** With no eligible holder, the task stays an unclaimed role task, and any holder may claim it.

## Deciding several tasks

_(planned for M43)_

`POST /api/apps/{app}/tasks/complete-many` decides several tasks with one outcome. Each task is decided as a
single completion would decide it.

```http
POST /api/apps/{app}/tasks/complete-many
Content-Type: application/json

{ "outcome": "approve", "tasks": ["0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f01"] }
```

- `tasks` holds 1 to 100 distinct task ids, the largest page of the [task list](#list-my-tasks).
- The `401`, the CSRF `403` and the read-only `403` apply to the whole call. A body of the wrong shape is a `400`.
- Each task is checked and completed as [completing a task](#completing-a-task) says, with no `values` and no
  `version`, in its own transaction. A task whose form has a visible field that is required and empty is refused
  for that task.
- The answer is `200` with `results: [{ id, status, title, errors? }]` in the order of the request. Each `status`
  is the status that a single completion of that task answers, such as `200` or `403`.
- Each completed task writes its `task.completed` record, as a single completion does.

## Task API errors

Every task route answers a failure with a problem detail, as the [record API](record-api.md#errors)
does. The titles are fixed and never contain text from the request. The content type follows the
record API's [rules](record-api.md#create-update-and-delete), so a wrong one is a `415`.

A request is checked in this order, and the first failure is the response: `401`, then `404`, then
`403`, then `409`, then `415`, then `400`. So a user who may not act on a task never learns its state.
A completion, a save or a form state call without the [CSRF header](record-api.md#create-update-and-delete)
is a `403` before any of these checks, and so is one in a
[read-only tenant](subscriptions.md#the-read-only-tenant).

- **`401`.** Nobody is signed in. Every task route needs a signed-in user.

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#authentication-required",
    "title": "Sign in to read or write this data.",
    "status": 401
  }
  ```

- **`404`.** An unknown application, an application with no active release,
  an unknown task, or an `{id}` that is not a UUID in the hyphenated form. A
  task of another application is an unknown task. For an unknown application,
  or one with no active release, the title is "No application is active under
  this name." instead of the one below.

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#not-found",
    "title": "No task exists with this id.",
    "status": 404
  }
  ```

- **`403`.** The user is not the assignee and does not hold the assignee role, or the active release
  does not declare that role. It is also the answer when a role holder completes a role task that
  another holder claimed. This applies to reading one task, asking for its form state, saving it and
  completing it.

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#not-assignee",
    "title": "This task is assigned to someone else.",
    "status": 403
  }
  ```

  **Excluded.** _(planned for M43)_ An excluded person gets this same `403`, see
  [who may act](#who-may-act).

- **`409` for a decided task.** The task is not `open`. Another completion came first, which covers a
  later completion and the loser of two concurrent ones, or the task is `cancelled` or `expired`, see
  [Task states](task-deadlines.md#task-states). A task that is not `open` is not listed.

  **Closed.** _(planned for M38)_ A task that is `closed` gets this `409` too, see
  [a task for several people](#a-task-for-several-people).

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#state-conflict",
    "title": "This task is already completed.",
    "status": 409
  }
  ```

- **`400`.** The body is a validation problem keyed by JSON Pointer. Every
  invalid part is reported in the same response.
  - A missing outcome, or one the step does not have, is keyed `/outcome`.
  - A value for a field the form does not make editable, or the user may
    not read, is keyed `/values/<field>` with the message "Cannot be set.".
  - A missing `version` when `values` is not empty is keyed `/version`.
  - A visible field of the task's form whose `requiredWhen` is true and that
    is left `null` is keyed `/values/<field>` with "Required.". It is
    evaluated on the record as it will be stored, whether or not the body
    sends `values`: without `values` it reads the stored record. Nothing is
    written and the task stays open. A hidden field is not required.
  - A value for a field whose `readOnlyWhen` is true, or that is hidden, is
    keyed `/values/<field>` with "Cannot be set.". A field is hidden when its
    own `visibleWhen` or its section's is false. It is evaluated on the record
    as it will be stored, so a value in the same body can lock or hide another
    field. Nothing is written and the task stays open. The same value is
    accepted when the condition is false.
  - Any other property, a repeated property and a body that is not a JSON
    object get the record API's keys and messages, such as "Unknown
    property.".
  - The values are then checked by the record update command. Its parse
    errors and entity validations use the record API's keys and messages.

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#invalid-request",
    "title": "One or more validation errors occurred.",
    "status": 400,
    "errors": {
      "/outcome": ["Must be one of the step's outcomes."],
      "/values/totalAmount": ["Cannot be set."]
    }
  }
  ```

- **`409` for a stale version.** The subject record's `version` is not the
  stored one. It is keyed `/version`. It is found when the values are
  written, so after the body checks, as in the record API.

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#stale-version",
    "title": "The record has changed since this version was read.",
    "status": 409,
    "errors": {
      "/version": ["Must be the record's current version."]
    }
  }
  ```

- **Other write failures.** The other storage outcomes of writing the values
  answer as in the record API's [errors](record-api.md#errors), such as a
  `409` for a unique value, or a `404` when the subject record no longer
  exists.
- **`503` for a changed release.** The application's active release changed on
  each of three attempts, found under the [start lock](processes.md#releases-and-running-work).
  The server already ran the completion or save again on the new release each time.
  Nothing was written, and the client may send the request again. It is not in
  the check order, because it can follow any check that passed.

  ```json
  {
    "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#release-changed",
    "title": "The application's active release changed while the request ran. Try again.",
    "status": 503
  }
  ```

- **`503` for a write timeout.** The completion's or save's transaction ran past
  `Data:WriteTimeout` and PostgreSQL cancelled it. Nothing was written, and the
  client may send the request again. The title is fixed: "The write took too
  long. Try again." See [data settings](host-settings.md#data-settings).
