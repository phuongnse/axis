# Subscriptions

The subscription of a tenant of Axis SaaS holds every date of its commercial life: its trial, its
paid-through date, the read-only state, the reminders and the deletion. This page covers the clock that
owns those dates, the states, the timeline, what a read-only tenant can still do, and the emails that
tell people what comes next.

## One clock

One state machine in the control plane owns every date of a subscription, and the cell knows no
commerce.

- **Each tenant has one subscription** in its regional [control plane](control-plane.md). A state
  machine there owns every date: the end of the trial, the paid-through date, each reminder, each grace and the
  deletion.
- **The cell knows no commerce.** The control plane changes a tenant through the
  [provisioning API](tenant-lifecycle.md#provisioning-api): its quotas, its read-only state, a resume
  and a deletion. A cell never counts days for billing.
- **The cell's copy of the subscription.** The cell keeps the plan, the state and the next
  date that the control plane sends it, only to show them. It counts no day with them, see
  [what a tenant administrator sees](#what-a-tenant-administrator-sees).
- **Runs as jobs.** A job checks each subscription's next date every hour, so a restart or an outage
  delays a step and never skips one. Every change of state writes an audit record.
- **The `control_plane.subscriptions` table.** `id`, `tenant_id`, `sign_up_id`, `state` (`trialing`,
  `active`, `pastDue`, `readOnly`, `cancelled`, `deleting` or `deleted`), `trial_ends_at`, `next_at`, `step_id`, `plan_code`,
  `plan_version`, `paid_through` and `created_at`. The
  plan is empty until a plan is set, see
  [the catalogue](plans.md#the-catalogue). `paid_through` is the date the tenant is paid through, set by the
  [billing API](billing-api.md#setting-the-paid-through-date), and it is empty until then. A
  subscription with a `paid_through` is a paid tenant. A [confirmed sign-up](sign-up.md#the-verify-page) starts the subscription as `trialing`, with the
  trial ending 30 days later, and writes the first audit record with the sign-up as actor. A tenant
  has one subscription that is not `deleted`. `next_at` is the date of the next move, and it is empty
  once the subscription is `deleted`. The dates come from the control plane's clock.
- **The hourly job.** The recurring job `advanceSubscriptions` makes one move for each subscription
  that is due, oldest first, and never two for one subscription in a run. A subscription is due when
  its `next_at` has passed. The job finds the
  tenant's cell in the [region directory](region-directory.md). A move calls the cell, follows its
  job, and then commits the new state, the next date and one audit record in one transaction, with
  the job as actor. The wait in `readOnly` is 30 days
  after a trial and 90 days for a paid tenant. It counts from the run that made the tenant
  read-only, and so do the 14 days of `pastDue`, so a late run delays the next step and never
  shortens the wait. The move of an `active` subscription to `pastDue` makes no cell call, so the
  tenant keeps working. After its moves, the run queues the due [emails](#emails).
- **A failed call is retried.** A call to the cell that fails, or a job that does not end in time,
  leaves the subscription as it was. The run goes on with the others and then fails, so the job queue
  retries it. Every cell call of a move carries the idempotency key `<operation>:<step id>`. The step
  id is new each time a move commits, so a retry of the same move gets the cell's first job, and a
  later move gets a new key.
- **The operator can extend a trial.** [`trial extend`](control-plane.md#operators) adds days to the
  trial end and the next date of a `trialing` subscription. The email windows follow the new end,
  and an email that is already queued is not sent again.
- **History is the audit records.** Each move writes the action `subscription.<new state>` with the
  subscription as its subject, and an operator's extension writes `subscription.trialExtended`. The
  table keeps no history of its own.
- **`deleting` ends when the cell lets the tenant go.** While `deleting`, each hourly run reads
  `GET /api/cell/tenants/{id}`. A `404` means the cell purged the tenant after its grace, and the
  subscription is `deleted`. So does a tenant whose row the [region directory](region-directory.md)
  dropped after the purge. The control plane does not count the grace.
- **A cancelled deletion.** When the cell reports a status other than `deleting`, an operator
  cancelled the deletion. The control plane resumes the tenant if it is suspended, makes it
  read-only, and sets the subscription back to `readOnly` with a new 30-day wait.

## States

A subscription is in one of these states, and each state says how the tenant works.

| State | The tenant | Next |
| --- | --- | --- |
| `trialing` | Works, with the trial's quotas | `active` on a paid-through date, `readOnly` at the trial's end |
| `active` | Works, with the plan's quotas | `pastDue` the day after its paid-through date |
| `pastDue` | Works, with the plan's quotas | `active` on a paid-through date, `readOnly` after 14 days of grace |
| `readOnly` | Read-only, see [the read-only tenant](#the-read-only-tenant) | `active` on a paid-through date, `deleting` after its wait |
| `cancelled` | Works until its next date | `readOnly` at its next date |
| `deleting` | Suspended, in the cell's grace window | `deleted` after the window, `readOnly` if the operator cancels the deletion |
| `deleted` | Gone | — |

- **Paid states.** The hourly job makes the moves of `active`, `pastDue` and `cancelled`, see
  [the hourly job](#one-clock). An `active` subscription becomes `pastDue` in the first run after its
  paid-through date ends, which is at the start of the next day in UTC. The move makes no cell call, writes
  the audit record `subscription.pastDue` and gives 14 days of grace. `pastDue` ends in `readOnly` after
  those 14 days, and `cancelled` ends in `readOnly` at its next date.
- **A past-due banner.** A `pastDue` tenant's administrators see the shell's warning banner on every page. It says
  that payment is overdue and the date the tenant becomes read-only, the `pastDueUntil` of `GET /api/me`, see
  [the current user](security.md#roles-and-the-current-user). It links the operator's billing page, the `billingUrl`
  of the same answer, and shows with no link without `Cell:BillingPageUrl`. People who are not tenant administrators
  and tenants in any other state see no banner. A read-only tenant shows its own banner instead, see
  [the read-only tenant](#the-read-only-tenant). The cell's copy of the state decides, so the banner can lag the
  control plane by the retry delay of its update job or until the nightly sync.
- **Expired on screen**. A subscription's `readOnly` state means its term ended unpaid, so its tag reads
  Expired / Hết hạn. Read-only names the tenant's own status, which keeps its words and its `attention` tone in
  the cell console and in the shell's banner. The state keeps the name `readOnly` in code and docs.
- **A paid-through date makes the tenant active.** A date set through the
  [billing API](billing-api.md#setting-the-paid-through-date) makes a `trialing`, `pastDue`, `readOnly` or
  `cancelled` subscription `active` at once, in the call's own transaction, see
  [D168](../decisions/d168-billing-is-the-operators-own-system-and-axis-keeps-plans-as-quotas-the-clock-and-a-billing-api.md).
  The move writes the audit record `subscription.active`, with the billing client as its actor, and queues
  `writeQuotas`, so the tenant gets the plan's quotas, and `writeSubscription`, so the cell's copy shows the
  new state. From `pastDue` or `readOnly` it also queues
  `resumeTenant`, which calls the cell's resume with the key `resume:<step id>`. The job queue retries a failed
  call with the same key. The job does nothing once a later move has changed the step id. The move sets
  `paid_through` and sets `next_at` to the start of the day after that date in UTC. An `active` subscription
  keeps its state and step id and takes the new date, with the audit record `subscription.paidThroughSet`.
  The clock does not move an `active` subscription to `pastDue` on the old date once the call has set a later one.
- **The clock follows the paid-through date.** Once the date has passed, the clock moves an `active`
  subscription to `pastDue`, then to `readOnly` after the grace and to `deleting` after 90 days, as for an ended
  trial but with the longer wait.
- **Cancelling.** The operator's billing system ends the subscription at its paid-through date through the
  [billing API](billing-api.md#ending-a-subscription). The call makes an `active` subscription `cancelled` in
  its transaction, with a new step id and the audit record `subscription.cancelled` by the billing client. The
  move keeps `paid_through` and `next_at`, so the tenant works until the day after its paid-through date. Then
  the clock moves it to `readOnly` with one read-only call to the cell, and to `deleting` after 90 days.

## The timeline

The days count from the trial's end or from the move to `pastDue`, and the cell's 7-day deletion
grace comes after them.

| Day | A trial that is not paid | A paid tenant that is past due |
| --- | --- | --- |
| Trial day 23 | Email: 7 days left | — |
| Trial day 29 | Email: 1 day left | — |
| Trial day 30 | `readOnly`, email | — |
| The day after the paid-through date | — | `pastDue` |
| 14 days after `pastDue` | — | `readOnly` |
| 7 days before the deletion | Email: deletion in 7 days, export now | Same |
| 30 days in `readOnly` for a trial, 90 for a paid tenant | `deleting`: the control plane calls `DELETE /api/cell/tenants/{id}` | Same |
| 7 days later | The cell purges the tenant, see [deleting a tenant](tenant-lifecycle.md#deleting-a-tenant) | Same |

- **The emails.** The emails of the rows above, see [emails](#emails).
- **Export until the deletion.** While `readOnly`, a tenant administrator exports the data from the
  application, see
  [exports by an administrator](tenant-lifecycle.md#exports-by-a-tenant-administrator). During the
  cell's 7-day grace the tenant is suspended, and only the operator can export it or cancel the
  deletion.
- **Read-only, not suspended.** A tenant whose trial ended or whose grace passed becomes read-only,
  not suspended. Read-only protects the operator's cell as well, with no new work and no growth, while the business
  can still see and take its data. A full suspension stays for the operator, for abuse or a security
  incident.

## The read-only tenant

A read-only tenant can still be signed in to and read, and nothing in it changes or runs. It is the
cell's tenant status `readOnly`, which [`tenant read-only`](tenant-status-commands.md#tenant-read-only)
and `POST /api/cell/tenants/{id}/read-only` set and `resume` clears.

- **Signing in works.** People sign in, read records, lists, data sources,
  history, tasks and dashboards, and export what their grants allow.
- **No write.** Every request that writes answers `403` problem details whose
  `reason` is `tenant-read-only`, titled "This workspace is read-only.": record writes, imports, task
  completions, process starts, inbound endpoint calls, Studio saves and publish requests, and the
  users page's changes. The refusal comes before the route runs, so it reads no body. The SPA shows that title
  wherever it shows a quota refusal's title, such as a form's save.
- **What stays open.** Signing out, ending a session, starting a tenant administrator's
  [export](tenant-lifecycle.md#exports-by-a-tenant-administrator) and a tenant administrator's
  [acceptance of the operator's new terms](sign-up.md#terms-acceptance) still work.
- **No work**. The worker claims none of the tenant's new work, as for a suspended
  tenant. Work already claimed finishes. Schedules do not fire, and a missed occurrence is not caught
  up after a resume: the worker skips them when it first sees the tenant active again. No email is sent for the tenant.
- **A banner.** `GET /api/me` answers `tenantStatus: "readOnly"`, and the shell shows a banner on
  every page: why the workspace is read-only, and, for an administrator in a cell, a link to the
  billing page at `billingUrl`, see [the current user](security.md#roles-and-the-current-user).
- **Quotas.** Unchanged. Nothing grows, so none is reached.

## What a tenant administrator sees

A tenant administrator can read the tenant's plan and subscription from the tenant's own host, so they see what
the tenant has and when its next step comes, without asking the operator.

- **Where** _(planned, #6045)_. The Plan part of the users page's Plan and usage view, with the quotas in the Quotas part,
  see [export data and usage](platform-pages.md#export-data-and-usage).
- **The plan**. A strip of two facts, a `TermList` with `row`. **Plan** / **Gói dịch vụ** shows the plan's name
  in the person's language, through `localized`, with the state's `StatusTag` beside it. The next date follows,
  under the term that the state names. It reads as a date that is data, through `formatValue` with
  `type: 'date'` and no relative words, see [shown values](frontend.md#shown-values). Each quota with its use
  comes below the strip, as [the usage route](tenant-quotas.md#usage) answers.
- **Each state**. The tag and the next date's term depend on the state:

  | State | Tag | Tone | Next date's term | The date |
  | --- | --- | --- | --- | --- |
  | `trialing` | Trial / Dùng thử | `neutral` | Trial ends / Hết dùng thử | The trial's end |
  | `active` | Active / Đang hoạt động | `success` | Paid through / Đã thanh toán đến | The paid-through date |
  | `pastDue` | Payment overdue / Quá hạn thanh toán | `attention` | Read-only from / Chỉ xem từ | The end of the 14 days of grace |
  | `readOnly` | Expired / Hết hạn | `danger` | Deleted unless paid by / Bị xóa nếu chưa thanh toán trước | The deletion |
  | `cancelled` | Cancelled / Đã hủy | `muted` | Read-only from / Chỉ xem từ | The day after the paid-through date |

  A read-only tenant's shell also shows its banner, see [the read-only tenant](#the-read-only-tenant). The
  section adds nothing to it.
- **The route.** `GET /api/tenant/usage` also answers `subscription`:
  `{ planName: { <locale>: <name> }, state: 'trialing' | 'active' | 'pastDue' | 'readOnly' | 'cancelled', nextAt }`,
  or `null` for a tenant with no copy, see [the route that stores it](tenant-lifecycle.md#routes). `nextAt` is the date
  that the state's term names: the paid-through date for `active`, and the next date of the clock for the others. The
  route passes it on as sent, and the SPA counts no day. The copy keeps no read-only flag of its own: while the tenant's
  status is `readOnly`, the route answers the state `readOnly`, so it never disagrees with `tenantStatus` of `GET /api/me`.
- **From the control plane.** A cell never calls the control plane. The `writeSubscription` job sends the plan,
  the state and the next date with one `PUT /api/cell/tenants/{id}/subscription` through the
  [provisioning API](tenant-lifecycle.md#provisioning-api). The call sets the whole copy, so a repeat writes the same row.
  - **The plan's name** is the pinned plan's, in each locale. A subscription that pins no plan, such as a trial,
    sends the name of the newest trial plan, as [the trial's quotas](plans.md#from-a-plan-to-the-quotas) says.
  - **The date** is the paid-through date at 00:00 UTC for `active`, and the subscription's next date for every
    other state: the trial's end, the end of the grace, the deletion, or the day after the paid-through date.
  - **When it is queued**, in the transaction of the change: when provisioning marks the sign-up `ready`, because the
    tenant is in its cell then, each move of the clock, the billing API's
    [paid-through, end](billing-api.md#setting-the-paid-through-date) and [plan](billing-api.md#setting-the-plan-and-add-ons)
    calls, `trial extend`, and each night the [quota sync](plans.md#from-a-plan-to-the-quotas), so a lost call is
    corrected within a day.
  - **No call** for a subscription that is `deleting` or `deleted`, so a move into either sends nothing, and for a
    tenant with no row in the region directory, whose job succeeds because the copy has nowhere to go yet.
  - **A failed call** fails the job and the job queue retries it. The warning names the subscription and the cell,
    never the tenant. The job changes no subscription, so it writes no audit record.
- **The billing page**. A link to the operator's billing page, the `billingUrl` of `GET /api/me`. The link
  comes from the cell setting `Cell:BillingPageUrl`, see [cell settings](host-settings.md#cell-settings).
  Without that setting, no billing link shows.
- **No subscription**. A tenant with no subscription in the control plane, such as one that an operator creates
  in the cell console, has `subscription: null`. Its section is headed Usage and shows the quotas and the charts
  only, with no plan, next date or billing link.

## Emails

The control plane emails the people of a subscription before each step, so nobody is surprised by
one.

- **Who gets them.** Every administrator of the tenant, read through
  `GET /api/cell/tenants/{id}/administrators`, and the person who signed up, each address once. The deletion's email goes to the person who signed
  up only, because the cell has purged the tenant and its administrators by then.
- **In their language.** An administrator gets the email in the language set in the realm, and the
  person who signed up in the language chosen at sign-up. An administrator with neither `en` nor `vi` gets the
  language of the sign-up.
- **From where.** The control plane's own mail domain, see [its own work](control-plane.md#its-own-work).
- **Which.** Those of [the timeline](#the-timeline), plus: the trial has started, and the deletion is
  done. Each states the date and time of the next step in UTC and what stops it. A paid tenant gets
  no `tenantReadOnly` email, because its text is about a trial. It still gets the one 7 days before
  the deletion.
- **When.** After its moves, each hourly run queues the one email that is due for each subscription,
  see [the hourly job](#one-clock). Each email's window starts on its day: the trial's start, then
  day 23, day 29, the move to `readOnly`, 7 days before the deletion, and the move to `deleted`. A
  run that comes after a window has closed skips that email and sends the one of the current window.
  The tenant must exist in its cell, so the first email can come up to an hour after the tenant is
  ready. A failed read of the administrators queues nothing for that subscription, and the run
  fails, so the job queue retries it.
- **Once per subscription and kind.** The `control_plane.subscription_emails` table holds
  `subscription_id`, `kind` and `queued_at`, with the key (`subscription_id`, `kind`). The row is
  written in the same transaction as the `sendEmail` jobs, so a rerun, a retry or two runs that
  overlap send nothing twice. A deletion that is cancelled sends no second read-only or deletion
  email.
- **The billing page.** The trial, warning, read-only and deletion emails link the operator's billing page from
  `ControlPlane:BillingPageUrl`, see [control plane settings](control-plane.md#settings). Without that setting they
  have no billing line.
- **Never a secret.** An email holds no password, token or payment detail.
