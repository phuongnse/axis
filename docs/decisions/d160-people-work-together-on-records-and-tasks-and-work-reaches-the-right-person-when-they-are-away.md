# D160. People work together on records and tasks, and work reaches the right person when they are away

Status: **Agreed**

## Context

A task went to one user or one role, a person heard of it only if a step said so, and an inbox showed
only open tasks. A record had no place for people to talk, delegation lived inside the `approvals`
module and only for its own steps, and nothing kept a requester from deciding their own request
outside a module contract. An agent and a requester discuss a ticket, a manager clears forty leave
requests, an approver answers from their phone, and work moves on while someone is away. ServiceNow,
Jira, SAP and Lark all do this. [D154](d154-every-capability-an-organization-needs-has-a-home-and-a-capability-map-keeps-it-so.md)
puts it among the foundations. This decision replaces
D20 and D124, and keeps every part of them that still holds.

## Decision

- **A task is a step,** with a label, its assignees, a form, an optional due time and its outcomes.
  [D156](d156-working-time-calendars-durations-in-working-hours-and-slas.md) adds deadlines,
  escalation, claim and reassign, and
  [D155](d155-processes-run-paths-at-once-repeat-steps-give-tasks-to-many-people-and-take-error-paths.md)
  tasks for several people with a rule of completion.
- **A task goes to a user or a role.** A user comes from an expression, and a role task is claimed.
- **A task may go to a list of people,** _(planned for M43)_ which an expression gives, so a list may be
  the people of a department.
- **A role task may go to one holder,** _(planned for M43)_ the one with the fewest open tasks or each
  holder in turn, instead of being claimed.
- **Exactly one decision for each task.** An open task is completed once, with one of its outcomes,
  and the task form saves with it in the same transaction.
- **Who may act is checked at the moment of action:** an assignee or a holder of the assignee role.
  Policies add to this check and never replace it.
- **The delegate of an assignee who is away may act on their task,** _(planned for M43)_ through the
  same check.
- **A task may name who must not act on it:** _(planned for M43)_ the person who created its record,
  the person who acted on an earlier step, or people an expression names. The engine refuses them.
- **A person who is away names a delegate.** _(planned for M43)_ Each person sets the dates of an
  absence and a delegate. When it starts, their open tasks move to the delegate, and new tasks go to
  the delegate while it lasts. A decision records whom it was made for. This holds for every process.
- **A task inbox widget** lists the person's open tasks. A form widget can start a process after it
  saves the record.
- **The task inbox also lists the tasks a person completed,** _(planned for M43)_ and lets them decide
  several tasks at once with one outcome when their forms ask for nothing more, with a result for each.
- **A person hears of a task given to them,** _(planned for M43)_ in the application and by email,
  unless they turn it off.
- **Each person chooses which notifications reach them,** by which channel, and whether they come
  together in a daily digest.
- **A task can be decided from an email.** _(planned for M43)_ An email's outcome buttons open Axis,
  where the person signs in, with the second step their account needs, and confirms with one click.
  No link decides on its own, since an email can be forwarded.
- **Records and tasks have comments.** _(planned for M43)_ A comment may mention people, who are told,
  and carry files. A comment is internal, or shared with the people outside the organization who may
  see the record, such as a customer on a portal. A person edits or deletes their own comment for a
  short time, and history keeps each version.
- **A record page has one timeline,** _(planned for M43)_ of its comments, its changes, the steps of
  its processes and the emails sent about it, which a reader filters by kind.
- **Pages update live.** _(planned for M43)_ The bell, the task inbox and the lists a person has open
  change as the work does, through server-sent events on the person's session.
- **One `form` resource serves a page and a task:** sections of one entity's fields, each of which
  can be read-only.
- **Request types decide the approval path.** `approvals` holds request types, each with its
  approval steps in order: the requester's line manager, the head of their department or a named
  employee, each with an optional minimum amount. A business's administrator changes them in the
  running application, with no Studio and no publish. Studio and layers stay for deeper changes.
- **`organization` holds departments and employees.** A department has a head and a parent, and an
  employee a line manager and the account they sign in with. It keeps only the contact and routing
  data an office needs, and no further personal data, see
  [the organization module](../reference/built-in-modules.md#the-organization-module).
- **Approvals follow the platform's absences.** _(planned for M43)_ While an approver is away, their
  approval goes to their delegate, and the decision records whom it was made for.
- **The contract of approvals.** Nobody decides their own request, and each step is decided once,
  whatever a business changes. `approved` and `rejected` are protected states, moving to the next
  step needs a new deciding task through the `decisionTask()` of
  [D121](d121-how-a-module-contract-is-declared-and-checked.md), and a step whose approver would be
  the requester goes to the `admin` slot.
- **General expression features, not approvals code.** An aggregate may follow a path to another
  record's collection, `outer.<field>` reads the outer record inside an item expression,
  `first(list, condition, item)` picks the first matching row, and a reference field may `match` its
  record by a unique field. Expressions still run no query of their own: their rows come from the
  references a step follows.
- **A built-in application is a template marked built in.** `applications/approvals` is a thin
  template with `"builtIn": true`, which Studio lists first and from which tenants are created.

The detail is in [processes](../reference/processes.md#steps), the [task API](../reference/task-api.md),
the [task inbox widget](../reference/task-inbox-widget.md), the [form resource](../reference/form-widget.md),
[notifications](../reference/notifications.md), [built-in modules](../reference/built-in-modules.md),
the [expression functions](../reference/expressions.md#functions) and
[matched references](../reference/resource-files.md#matched-references).

## Consequences

- Every application gets the same inbox, assignment and authorization for human work.
- A layout is written once for a page and a task.
- **People discuss a record where it lives,** _(planned for M43)_ and a customer on a portal sees
  only the comments shared with them.
- **Work does not wait for someone who is away,** _(planned for M43)_ in any process.
- **A requester cannot decide their own request in any process that says so,** _(planned for M43)_
  not only in `approvals`.
- **A live page holds a connection for each open session,** _(planned for M43)_ which the server's
  limits count.
- A new request type needs no Studio and no publish, as in Lark Approval, Base.vn and Odoo Approvals.
- The protected states, the deciding task and the accountable user make the module's promise hold
  against any layer.

## Alternatives

- **Decide from an email with one click.** A forwarded email would let anyone decide.
- **Shared comments later, with portals.** The service desk of M30 needs them first.
- **WebSockets for live pages.** Server-sent events go one way, which is all these pages need, and use
  the session the page already has.
- **Delegation for each module.** Each module would build absences again, and a process outside them
  would wait.
- **A fixed approval process.** Every new request type would go through Studio and a publish.
- **A `lookup()` function in expressions.** It would hide a query inside an expression.
