# Module contracts

A module contract is what a module guarantees, whatever an application changes: the lifecycle of its
entities, its core validations, the effects of a transition, a grant ceiling for each role slot, and
its contract scenarios. The engine checks it inside every record write, so no process change, layer
or caller can go around it. An application turns off one named point of it with a `relax` entry and a
reason, and its release is then marked off-standard. Why a module is open to change and bound by a
contract is in [D102](../decisions/d102-built-in-modules-open-to-change-and-bound-by-a-contract.md),
and what each diagnostic code means is on the [diagnostic codes](diagnostic-codes.md) pages, by topic.

## The contract resource

A contract is a resource of the kind `contract`, one file for each module entity it covers. Only a
module holds contracts, and a `contract` file in an application folder is a diagnostic. A
[customization layer](customization-layers.md) only adds states and transitions to a contract, so the
contract stays apart from the parts of the module that an application changes.

This contract covers the `Request` entity of an approvals module. A request is created as a draft,
is submitted by its requester and is decided by someone else. An approval writes one entry in the
module's `Decision` entity:

```json
{
  "id": "5c1d3a0e-8a0f-4e57-9a43-1e0f6d0c2b71",
  "kind": "contract",
  "name": "RequestContract",
  "formatVersion": 1,
  "entity": "Request",
  "lifecycle": {
    "field": "status",
    "states": [
      {
        "name": "draft",
        "label": { "textKey": "approvals.request.status.draft" },
        "initial": true,
        "deletable": true
      },
      { "name": "submitted", "label": { "textKey": "approvals.request.status.submitted" } },
      {
        "name": "returned",
        "label": { "textKey": "approvals.request.status.returned" },
        "deletable": true
      },
      { "name": "approved", "label": { "textKey": "approvals.request.status.approved" } },
      { "name": "rejected", "label": { "textKey": "approvals.request.status.rejected" } }
    ],
    "transitions": [
      {
        "name": "submit",
        "label": { "textKey": "approvals.request.transition.submit" },
        "from": ["draft", "returned"],
        "to": "submitted",
        "guard": "accountableUser() == requester",
        "message": { "textKey": "approvals.request.onlyRequesterSubmits" }
      },
      {
        "name": "approve",
        "label": { "textKey": "approvals.request.transition.approve" },
        "from": ["submitted"],
        "to": "approved",
        "guard": "accountableUser() != null and accountableUser() != requester",
        "message": { "textKey": "approvals.request.noSelfApproval" }
      },
      {
        "name": "reject",
        "label": { "textKey": "approvals.request.transition.reject" },
        "from": ["submitted"],
        "to": "rejected",
        "guard": "accountableUser() != null and accountableUser() != requester",
        "message": { "textKey": "approvals.request.noSelfApproval" }
      },
      {
        "name": "return",
        "label": { "textKey": "approvals.request.transition.return" },
        "from": ["submitted"],
        "to": "returned"
      }
    ]
  },
  "validations": [
    {
      "name": "amountFrozenAfterSubmit",
      "label": { "textKey": "approvals.request.validation.amountFrozenAfterSubmit" },
      "expression": "previous(status) in ('draft', 'returned') or amount == previous(amount)",
      "message": { "textKey": "approvals.request.amountFrozen" },
      "field": "amount"
    }
  ],
  "effects": [
    {
      "name": "approvalRecorded",
      "label": { "textKey": "approvals.request.effect.approvalRecorded" },
      "on": "approve",
      "create": {
        "entity": "Decision",
        "values": { "request": "id", "outcome": "'approved'", "decidedBy": "accountableUser()" }
      }
    }
  ],
  "ceiling": {
    "slots": {
      "requester": [
        {
          "actions": ["read", "create", "update", "delete"],
          "fields": ["title", "amount", "description", "status"],
          "filter": "requester == currentUser()"
        }
      ],
      "approver": [
        { "actions": ["read"] },
        { "actions": ["update"], "fields": ["status", "note"], "filter": "status == 'submitted'" }
      ]
    },
    "others": [{ "actions": ["read"] }]
  }
}
```

- **Shape.** `id`, `kind`, `name` and `formatVersion` as for every resource. `entity` names an
  entity of the same module by its plain name. A module has at most one contract for each entity.
  `lifecycle`, `validations`, `effects` and `ceiling` are each optional, but a contract has at least
  one of them.
- **Child entities.** A contract covers an owner entity. Its validations aggregate over child rows
  as an entity validation does. A child entity has no contract of its own.
- **Names.** Transitions, states, validations and effects each have a `name`, unique in its list
  ignoring letter case. The name is the element's API name and never changes meaning, see
  [named points](#named-points). A [customization layer](customization-layers.md#list-keys) finds a
  state or a transition by its `name`. Labels and messages are texts whose keys start with
  `<module id>.`.
- **Expressions.** A guard, a core validation and an effect's values use the
  [expression language](expressions.md). They read the record's own fields and its child rows
  through aggregates, as an entity validation does, and call the rules of the contract's own
  module. They may also call [`previous`](#previous-values),
  [`accountableUser`](#the-accountable-user) and [`decisionTask`](#the-deciding-task). A core
  validation also reads `id`, the record's own id, which on a create is the id the new record gets.
  A guard does not read `id`. A ceiling filter is a policy filter, see
  [grant ceiling](#grant-ceiling).

## Lifecycle

The lifecycle is a state machine on one field of the entity, which says in which states a record may
be created and deleted, and which changes of state are allowed and by whom.

- **State field.** `field` names an `enum` field of the entity that is `required`, not computed and
  not `sensitive`. Lists, filters and policies read the state, so it stays plain.
- **States.** `states` lists every value of the field's `values`, each once, and nothing else.
  - `initial: true` marks a state a record may be created in. At least one state is initial.
  - `deletable: true` marks a state a record may be deleted in. No state is deletable unless it
    says so.
  - `protected: true` marks a state that only the contract's own transitions
    enter, see [extending a lifecycle](customization-layers.md#extending-a-lifecycle).
- **Transitions.** Each has a `name`, `from`, a non-empty list of states, a `to` state, and an
  optional `guard` and `message`.
  - A pair of a `from` state and the `to` state belongs to one transition at most.
  - A `to` state that is also in `from` is a diagnostic. Staying in a state is no transition.
  - A `guard` must be boolean. Without one, the transition is allowed whenever its states match.
  - `message` is the text shown when the guard refuses the write. Without it, a fixed text is used.
- **What the engine checks:**
  - A create is refused unless the new record's state is initial.
  - An update that changes the state is refused unless a transition goes from the stored state to
    the new state, and its guard is `true`. A guard that gives `null` or stops with a run-time error
    refuses the write, as a validation does.
  - An update that keeps the state makes no transition. The core validations still run.
  - A delete is refused unless the stored state is deletable.
- **Labels.** A state and a transition each take a `label` text reference, see
  [point labels](#point-labels).
- **Extending the lifecycle.** A relax entry never adds states or transitions, see
  [relax entries](#relax-entries). A
  [customization layer](customization-layers.md#extending-a-lifecycle) adds them, except into a
  protected state, and the record API enforces them like the module's own.

## Core validations

`validations` holds the module's core validations, which always run, whatever validations an
application adds. Each has a `name`, an `expression`, a `message` and a `field`, with the meaning of
an [entity validation](entity-logic-and-sequences.md#entity-logic), plus the [`previous`](#previous-values),
[`accountableUser`](#the-accountable-user) and [`decisionTask`](#the-deciding-task) functions. A core
validation reads `id`, the record's own id, and on a create that is the id the new record gets, so
`parent == null or parent != id` keeps a record from referring to itself. A field named `id` is hidden
by it.

- The compile checks each one: its `name` is unique ignoring letter case (`AXC0328`), its `field` is
  a field of the entity (`AXC0052`), its message key starts with `<module id>.` (`AXC0209`), and its
  expression is boolean.
- **Labels.** A core validation takes a `label` text reference, see
  [point labels](#point-labels).
- They run on every create and update of the entity, after the entity's own validations, on the
  record as it will be stored. Validations that an application's
  [layer](customization-layers.md#module-entities) adds to the entity count as the entity's own.
- A failure is answered like a failing entity validation, with the core validation's message at its
  field. The failure names the point `<entity>/validations/<name>`.
- A core validation runs only when the entity's own validations pass, so a write that breaks both
  gets the entity validation's message.
- A core validation that gives `null` or stops with a run-time error fails, as a validation does.
- `previous` lets a core validation freeze a field once a state is reached, as
  `amountFrozenAfterSubmit` does above.

## Effects of a transition

An effect creates one record when a transition happens, in the transaction of the write that made
the transition, such as a ledger entry when a request is approved. The compiled contract holds each
effect with its compiled values, and the shared record update runs them. Every write that can make a
transition runs them: the record API, a task completion or save, a process step, a connector or package
output and a call resolution. An inbound endpoint call only creates records, so it makes no
transition and runs no effect.

- **Shape.** `name`, `on`, which names a transition of the same contract, and `create`, with an
  `entity` of the same module, by its plain name, and `values`, a map from field name to an
  expression.
- **Checks.** A name that repeats an earlier one, ignoring letter case, is `AXC0328`. An `on` that
  names no transition of the contract, with the same letter case, is `AXC0344`. A `create.entity` that
  is not the plain name of a root entity of the module is `AXC0345`. A `values` key that names no
  writable field, or an expression that does not fit its field, is `AXC0346` or the expression's own
  code.
- **Labels.** An effect takes a `label` text reference, see
  [point labels](#point-labels).
- **Values.** The expressions read the record after the write, so `id` is the record's id, and may
  call `previous`, `accountableUser` and `decisionTask`. They see the record's fields and child rows
  as an entity validation does, and the rules of the module. Each expression's type must fit its
  field. A field that `values` leaves out gets its default. A key cannot name a computed, sequence,
  child collection, `references` or creator field.
- **The created record:**
  - It gets its defaults, computed fields, sequence numbers and validations, as a
    `createRecord` operation does.
  - It is checked against its own entity's contract: its state, when it has a lifecycle, must be
    initial, and its core validations run.
  - Its creator fields get the accountable user, or stay `null` when there is none.
  - Effects do not check the grants of the person who made the write. The contract makes the write,
    as a `createRecord` step does.
- **Order.** The effects of one transition run in their declaration order, after the record is
  stored. An effect never makes a transition, so effects never chain.
- **Once per transition.** The effect is in the same transaction as the transition. A write that
  rolls back leaves no effect, and a retried step makes it again only with the transition.
- **Failure.** An effect that cannot be written, for example because a validation of its entity
  fails, rolls the whole write back. The write is refused and names the effect.
- **Only creates.** An effect never updates or deletes a record. A running total is the sum of the
  records that effects create, as a ledger is, so two transitions at once never lose an update and
  every change keeps its history. An effect is undone by a later transition whose effect writes the
  opposite entry.
- **Audit and triggers.** The created record writes `record.created`, with the actor of the write
  that made the transition and details `{ "version", "effect" }`, where `effect` is the effect's
  named point. The actor is the completing user for a task completion, the saving user for a task save and the operator for a call
  resolution, and `system` for a process step or a connector or package output. Data change
  triggers fire for it as for any create.

## Grant ceiling

`ceiling` sets the widest grants each role may get on the entity, from application policies and
module policies alike.

- **Shape.** `slots` maps a role slot of the module to a list of ceiling entries. `others` is a list
  of the same entries and covers every role mapped to no slot of the module. An entry has the shape
  of a grant without a target, `{ "actions", "fields", "filter" }`, so one slot may read every
  record and update only some:
  - `actions` lists entity actions: `read`, `create`, `update`, `delete`, `export` and `import`.
  - `fields`, when present, lists the fields grants may cover. Without it, every field may be
    covered.
  - `filter`, when present, is a [policy filter](roles-and-policies.md). It may call
    `currentUser()`.
  - Without `others`, a role mapped to no slot may get no grant on the entity at all, as default
    deny asks.
- **Which ceiling a role gets.** A role the application maps to one or more slots of the module gets
  the entries of all of them. A role mapped to none gets `others`. A role in a module the
  application reaches only through a dependency gets the slots the chain gives it.
- **Checked when the application compiles.** For each action of a grant on the entity, the role's
  entries that list the action must exist, and the grant's fields must be within the union of their
  `fields`. Otherwise it is a diagnostic at the grant. A grant with no `fields` list is outside
  entries that all have one. A module policy that goes past its own module's ceiling is reported
  the same way.
- **Applied when a request runs.** A filter cannot be compared with another at compile time, so for
  each action the engine adds to every grant of the role the `or` of the filters of the entries
  that list the action, with `and`. An entry without a filter adds no condition. The record API,
  the data source endpoint, import and export then answer as for any grant filter.
- **What it does not cover.** Process `start` grants, data source grants and endpoints are outside
  the ceiling. A data source still reaches only the records and fields that the root entity's read
  grants reach.

## Previous values

`previous(field)` gives the value the named field held before the write, with the field's type.

- On a create it gives `null`.
- It reads only the entity's own fields, not a child collection or a computed field's expression.
  A child collection, a `references` field, an unknown name or any argument that is not a bare field
  name is `AXC0337`. An aggregate's item expression cannot call it.
- It is allowed only in a contract's guards, core validations and effect values. Anywhere else it is
  `AXC0336`.
- It is evaluated in the server and the worker, never translated to SQL.

## The accountable user

`accountableUser()` gives, as `text`, the user who answers for the write, or `null` when no person
does. It is how a guard knows who decided.

| The write is made by | The accountable user is |
| --- | --- |
| The record API and import | The user of the session, or the service account |
| An inbound endpoint call | The calling service account |
| A task completion that writes values | The user who completes the task |
| A task save | The user who saves the task |
| A process step: `updateRecord`, `createRecord`, connector and package outputs | The user of the instance's last completed task, or, before any task, the instance's starter |
| An operator command that writes, such as resolving a call | The operator |
| An effect | The accountable user of the write that made the transition |
| Seed data, a schedule trigger, a migration | `null` |
| A test scenario step | The scenario user the step names with `as`, by the same rules |

- **The instance's starter.** The user of the process start endpoint, the service account of an
  endpoint call, or, for an instance a trigger starts, the accountable user of the write or event
  that fired it. A schedule trigger starts with `null`. A sub-process starts with its parent's
  accountable user.
- **Kept by the instance.** The instance keeps its accountable user. Each task completion replaces
  it with the user who completed the task, in the completion's transaction, so a retried step reads
  the same user.
- **Allowed where.** In a contract's guards, core validations and effect values, which read the value
  of the write they check, and in the `set` of an `updateRecord` or `createRecord` step, which writes
  it as the value the write will be judged by, such as who decided a step. Anywhere else it is a
  diagnostic (`AXC0341`), as `currentUser()` outside a policy filter is.

## The deciding task

`decisionTask()` gives, as `text`, the id of the task whose completion the write follows, or `null`
when no task decision led to it. It lets a contract tell one decision from the next, so a module can
promise that each step is decided once.

- **Value.** For a task completion, the task it completes. For a process step, the instance's last
  completed task, kept with the [accountable user](#the-accountable-user) and replaced at the same
  time. For every other write, `null`.
- **Use.** A core validation that allows a counter to move only with a new decision compares the
  value a step stores with the one it held before: `stepDecision == decisionTask() and stepDecision
  != previous(stepDecision)`. A layer that adds a second write after one decision then cannot move
  the counter twice.
- **A task for several people.** _(planned for M38)_ Only the answer that decides the task replaces the
  instance's deciding task and accountable user. An answer that does not decide it changes neither, and
  the tasks that are `closed` afterwards never do. A cancel that decides the task replaces both with the group's latest completed task, and keeps both when no task of the group is completed. So a contract counts a task for several people as
  decided once, whatever the number of people. See
  [a task for several people](task-api.md#a-task-for-several-people).
- **Allowed where.** Where `accountableUser()` is allowed, and `AXC0341` elsewhere.
- **Why not `currentUser()`.** `currentUser()` is the session's user and binds a SQL parameter.
  A process step has no session, and its write must still be judged by who decided it. So a step
  that sets `approved` before any task was decided runs with the starter as its accountable user,
  and the guard `accountableUser() != requester` refuses it. A schedule that sets it runs with
  `null`, and `accountableUser() != null` refuses it.

## Where the contract is checked

`Axis.Data` checks the contract inside every record write, so no caller can go around it.

- **Every write.** The record API, task completions, task saves, process steps, connector and package outputs,
  call resolution, imports, inbound endpoints, test scenarios and seed data.
- **Not a write of a record.** A [migration](migrations.md#migrations), a recompute of stored
  computed fields, a data key rotation and a restore change stored values in bulk and check no
  contract.
- **Seed data.** A seed record of an entity with a lifecycle must be in an initial state, or the
  seed is a diagnostic (`AXC0338`). A synced seed that changes a stored state must follow a
  transition, and its guard runs with a `null` accountable user. A refusal is `AXC0033`: it stops
  startup seeding, rolls back every seed write, and the log names the point that refused it. A seed
  record that fails a core validation is `AXC0033` at the validation's field, without the point.
  A seed record whose transition has a failing effect is `AXC0033` naming the effect's point. A seed
  writes no audit records and starts no triggers for effect records.
- **Order in a write.** Computed fields, the entity's validations, the core validations, then the
  lifecycle check, then storage, then the effects. The record API's grant checks come before, as
  [the record API](record-api.md#errors) orders them. In a cell, the tenant's
  [storage quota](tenant-quotas.md#refusals) comes before all of them, so a write refused for a quota
  checks no contract.

## When a write is refused

Each kind of write answers a contract refusal as it answers its other refusals, and every answer names
what refused it.

- **Record API.** A core validation failure is a `400` with the `errors` shape of a validation. A
  lifecycle refusal is a `409` with the fixed title "The record's state does not allow this
  change." and `errors` keyed `/values/<state field>`, whose message is the transition's `message`,
  or names the states when no transition matches. A delete in a state that is not deletable is the
  same `409`, keyed by the state field. A failing effect is a `409` with the fixed title "A
  required change could not be recorded." and the effect's named point in a `point` member, such as
  `Claim/effects/entryRecorded`. It has no `errors`. Nothing is written.
- **Task completion or save.** The completion or save is refused with the same answers, and the task stays open.
- **Connector or package output and call resolution.** A refused output fails the call as a refused
  `updateRecord` does. A refused call resolution is a `400` keyed `/output`, and its message
  names the point.
- **Process step.** The step fails, as a refused `createRecord` does, and the instance ends
  `failed`. The [process inspector](process-inspection.md#step-errors-in-inspection) and the
  [operator console](operator-console.md#views) show the error with the named point, such as
  `The record update was rejected: /values/status: requests.request.amountRequired (named point
  Request/transitions/submit)`. The operator fixes
  the cause and retries, or resolves.
- **Import.** The row fails with the message, as a validation failure does, see
  [import](import-export.md#import).
- **Inbound endpoint.** The call is answered as a validation failure is, see
  [inbound endpoint responses](inbound-endpoints.md#responses).
- **Logs.** A refusal logs the named point and the record id, never a value.

## Named points

Each part of a contract is a named point, which a relax entry turns off and a contract scenario
covers. A point is written `<entity>/<part>/<name>`:

| Point | What it is |
| --- | --- |
| `Request/transitions/approve` | The guard of the `approve` transition |
| `Request/states/approved/initial` | The rule that no record is created as `approved`, because the state is not initial |
| `Request/states/approved/deletable` | The rule that no record is deleted while `approved`, because the state is not deletable |
| `Request/validations/amountFrozenAfterSubmit` | A core validation |
| `Request/effects/approvalRecorded` | An effect |
| `Request/ceiling/requester` | The ceiling entries of the `requester` slot |
| `Request/ceiling/others` | The ceiling of roles mapped to no slot |

The list of states and transitions is no point. It never relaxes. A state or transition that an
application's [layer](customization-layers.md#extending-a-lifecycle) added is no point either, so
a relax entry cannot name it.

### Point labels

A point reads as words, never as its technical name, so a person can judge it. A contract's states,
transitions, core validations and effects each need a `label` text reference, a ceiling slot uses its
module role's label, and the ceiling of roles mapped to no slot reads "Other roles". A point without a
label is `AXC0376`, reported at the element's path. A label whose key no text resource holds is
`AXC0028`, and a key without the `<module id>.` prefix is `AXC0209`. A publish never brings a point
without words. Studio reads the words from the module files that the release stores, so a release
keeps the words it was published with.

A state or transition that a [layer](customization-layers.md#extending-a-lifecycle) adds is no
point, so it needs no label and its key needs no prefix. A label it carries must still resolve.
Rebuilding a stored release does not require labels, so a release stored with a contract that has
none still rebuilds and activates. Its parts without a label show their name as written.

## Relax entries

An application turns off a named point of a module it declares with a `relax` entry on that
module's entry in `application.json`:

```json
"modules": [
  {
    "id": "approvals",
    "version": "^1.0.0",
    "roles": { "requester": "employee", "approver": "director" },
    "relax": [
      {
        "point": "Request/transitions/approve",
        "reason": "We are three people, and the director approves their own requests."
      }
    ]
  }
]
```

- **Shape.** `point` names a point of the pinned version's contracts. `reason` is plain text of 1 to
  500 characters, written by the author for the people who read the release history.
- **Effect of each point:** a relaxed transition runs without its guard, a relaxed `initial` or
  `deletable` rule allows the create or the delete in that state, a relaxed core validation and a
  relaxed effect do not run, and a relaxed ceiling does not limit the roles it covers.
- **Checks.** An unknown point (`AXC0356`), a point named twice (`AXC0357`), and a missing or blank
  reason (`AXC0358`) are diagnostics, each at `/modules/{i}/relax/{j}` of `application.json`.
  A point that a newer pinned version lacks is the same diagnostic, so a relax entry never
  silently stops meaning anything.
- **Platform invariants never relax.** Default-deny authorization, audit records, one decision per
  task, durable execution and release pinning are no points, so no entry can name them.

## Off-standard releases

A release whose application has at least one relax entry is off-standard, so the people who read the
release history see which promises of a module the business turned off, and why.

- **What the release keeps.** The release keeps the list of relaxed points with their reasons, and the
  [release history](publish-request-storage.md#release-history) shows it. The Studio release history route answers
  `offStandard` and `relaxed` for each release, read from the `application.json` stored with it, see
  [release history](authoring-publishing.md#release-history).
- **Where it shows.** Studio's [releases](studio-workspace.md#releases) show the Off-standard tag beside
  the number of an off-standard release, and the operator console's publishing view shows the tag with
  the module, point and reason of each relaxed entry.
- **Release page.** A release's [page](studio-workspace.md#release-page) lists its
  relaxed points in words, with their reasons.
- **Upgrades** _(planned for M29)_. The module's upgrade promise does not cover a relaxed point.

## Contract scenarios

A module holds [test scenarios](modules-and-templates.md#module-scenarios), which run for each
application that pins the module with the module's role slots mapped to the application's roles, and
marks some of them as contract scenarios, which test the contract's points on every publish.

- **Marking.** A module scenario with `"contract": { "covers": [<points>] }` is a contract scenario.
  `covers` lists at least one [named point](#named-points) of the module that the scenario tests, and
  an empty list fails the schema. The points come from the module's own contracts and are matched
  exactly, with the letter case that the contract writes. A point the module lacks is `AXC0339` at
  `/contract/covers/{i}` of the module's scenario file. An application's own scenario with `contract`
  is `AXC0340` at `/contract`. The compiled module scenarios keep their `covers`. Whether the scenario
  really tests its points is not checked.
- **On publish.** Every publish and every validate request of an application runs the contract
  scenarios of every module it pins, before activation, through the
  [publisher](authoring-publishing.md#publishing), as the `contracts` step of the request, see
  [the publisher](publisher.md#publisher). A failing one fails the request, which names the
  module, the scenario and its failing step, with `AXC0342`, once for each failing scenario, and
  nothing is stored or activated. Without scenarios to run, nothing changes.
- **Relaxed points.** A contract scenario that covers a relaxed point of its module is skipped, and the
  other scenarios run. Its result in the request's scenario results is
  `{ name, file, outcome: "skipped", point }`, with the first relaxed point in its `covers`, and the
  publisher writes a `<tenant> scenario <name> skipped: …` line. The
  [request](authoring-publishing.md#the-request) returns the skipped item in its `scenarios`, and Studio's results
  list shows it with its point. A [`test` request](authoring-publishing.md#test) skips them the same way, so a
  draft that relaxes the point passes the agent's checking step and an author's test run.

## In Studio

Studio shows each contract of the modules that the application uses, lets an author add states and
transitions through a layer, and relaxes and restores points.

- **Contracts.** The Contracts list holds the contracts of the modules the application uses, each under a
  tag of its module, as other kinds' lists do. A contract
  opens with a notice that only added states and transitions can be edited, and shows the lifecycle as
  a state diagram, then the core validations, the effects and the ceilings, each with its named point.
- **Filter.** Each of these tables has a [Filter](tables.md#tables) on every column, the named point
  included, and shows every row on one page with no pager. A filter is kept in the address under the table's own
  prefix: `states.filter`, `transitions.filter`, `validations.filter`, `effects.filter` or `ceiling.filter`. A state or
  transition that the saved contract does not have stays shown under any filter, so an author sees what they just
  added. A change to a filter does not ask to leave without saving.
- **Add state and Add transition on the toolbars**. Add state and Add transition sit on the States
  and Transitions tables' toolbars in the main role, see [tables](tables.md#tables).
- **Added states and transitions.** **Add state** and **Add transition** each open a dialog. A contract with a lifecycle shows each table with its
  empty message when it has no rows, so its Add button stays reachable. A state takes a
  name, **Initial** and **Deletable**, which are yes-or-no fields with help, and a transition a name,
  its from-states, its to-state and an optional guard. The names, the from-states and the to-state are required fields with help. **Add**
  stays on, and a click [checks the fields](actions-and-controls.md#fields), including a name the
  contract already uses and a to-state that is also a from-state. The diagnostics of the contract's layer, such as `AXC0370` for a transition into a protected state,
  show in a list in the editor after a save and when the contract is opened again.
- **A problem's severity in words.** The list of the layer's diagnostics is the Problems panel's list,
  `StudioProblemList`. The layer's problems sit under its file as one group, errors first. Each problem is a bullet
  with its severity as a status tag, Error in `danger` or Warning in `attention`, then its code and message, as in the
  [Problems panel](studio-workspace.md#problems-panel).
- **Added rows.** A state or transition that the application added shows an **Added** tag, and its **Delete**
  is a [row action](tables.md#tables) in the row's actions column. It has no named point, because a relax entry
  cannot name it. The module's own states and
  transitions show neither and stay read-only. **Delete** takes the row out of the unsaved draft, and **Save** writes
  the contract's layer, or deletes the layer file when no added row is left.
- **Relax.** Each point has a **Relax** action, which asks for the reason and writes the `relax` entry
  on the module's entry in `application.json`. A relaxed point shows its reason and an **Undo relax**
  action, which removes the entry. Relax shows only for a module that `application.json` declares
  directly. The reason is a required field with help, of 1 to 500 characters once trimmed. **Relax**
  stays on, and a click with a blank reason shows what is missing and writes nothing. Undoing
  the last entry removes the `relax` array. Both write with the authoring API's `PATCH` and `If-Match`,
  so a write is refused with a conflict when `application.json` changed since Studio loaded it, and
  Studio loads it again.
- **Mark in the band.** When the live release is off-standard, the [band](studio-workspace.md#band)
  says so in words.
- **Diagnostics.** A grant past a ceiling, a relax entry for an unknown point and a failing contract
  scenario show where Studio shows other diagnostics and publish results. The contract scenarios of a
  publish or validate, skipped ones with their relaxed point included, show in a **Contract scenarios**
  list under the status line.
