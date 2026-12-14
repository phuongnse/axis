# Tenant quotas and usage

A quota limits what one tenant of a [cell](cells.md) uses in total or at once, so that one tenant
cannot take what the others need. This page covers the quotas, how a request past one is refused, how
work past a concurrency quota waits, the daily email and package run time counts, and the usage that
Axis measures for each tenant. Quotas are on only when `Cell:Id` is set, so a self-hosted installation has none: its server
and worker answer no limit for every quota.

A quota is not a [rate limit](headers-and-rate-limits.md), and the query timeouts are apart from both.
A quota limits what one tenant uses in total or at once, and a rate limit limits how fast one caller
asks.

## Quotas

Each quota has a key, a cell-wide default and a kind, which says how it is counted.

| Quota                      | What it counts                                                                                        | Default | Kind    |
| -------------------------- | ----------------------------------------------------------------------------------------------------- | ------- | ------- |
| `storage`                  | The tenant database's size plus the bytes of its stored files, in bytes                               | 10 GiB  | Sampled |
| `users`                    | The enabled users of the tenant's realm, invited and brokered ones included, without service accounts | 50      | Exact   |
| `applications`             | The applications of the tenant: folders in its Studio folder and applications with a release          | 10      | Exact   |
| `emailsPerDay`             | Emails sent for the tenant since 00:00 UTC                                                            | 1,000   | Exact   |
| `packageCpuSecondsPerDay`  | CPU seconds that the runners of the tenant's application packages used since 00:00 UTC                | 0       | Exact   |
| `concurrentImports`        | Imports and exports that run at once                                                                  | 2       | Lease   |
| `concurrentConnectorCalls` | Connector and package calls in flight at once                                                         | 10      | Lease   |
| `concurrentQueries`        | Data source queries and record list reads that run at once                                            | 10      | Lease   |
| `workerWeight`             | The tenant's share of the worker, see [worker scheduling](worker-scheduling.md)                       | 1       | Weight  |
| `authoringRequests`        | AI authoring requests sent in a calendar month in UTC, see [budgets](authoring-requests.md#budgets)   | None    | Exact   |

- **Where they live.** `platform.tenant_quotas` holds one row for each quota that a tenant overrides:
  `tenant_id`, `quota`, `value` and `updated_at`. A quota with no row takes the cell's default,
  `Quotas:Defaults:<quota>`, see [cell settings](host-settings.md#cell-settings). A `value` of `null`
  means no limit. The server and the worker read the rows with the directory, at each
  `Tenancy:RefreshInterval`, and answer a tenant's effective quota from them.
- **Who sets them.** The operator sets a tenant's quotas through the
  [provisioning API](tenant-lifecycle.md#provisioning-api), and each change writes a platform audit
  record that names the keys of the request. The [create route](tenant-lifecycle.md#creating-a-tenant)
  can also set the first rows.
- **The operator as actor.** The audit record of a quota change names the operator
  or the machine caller in its `actor` column.
- **From a plan.** The [control plane](control-plane.md) writes a SaaS tenant's
  rows from its [plan](plans.md#from-a-plan-to-the-quotas), with no schema change.
- **Authoring requests.** `authoringRequests` counts the requests sent since 00:00 UTC on the first
  day of the month, once each, when the author sends it. A dropped or failed request still counts,
  and a change of plan does not count again. A part of a split request does not count, because the author sent one request. Its default is no limit.
- **No request quota** _(planned for M35)_. There is no `authoringRequests` quota. Each author's own key pays
  for the author's requests, so Axis counts no request, see [a person's own key](model-bindings.md#a-persons-own-key).
- **Lowering a quota below use.** It refuses new use and removes nothing. A tenant over its storage
  quota keeps its data and can still delete.

## Refusals

A request past a quota answers `403` problem details whose `reason` is `quota-exceeded`, and writes
nothing:

```json
{
  "type": "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#quota-exceeded",
  "title": "This tenant has reached its storage quota.",
  "status": 403,
  "reason": "quota-exceeded",
  "quota": "storage",
  "limit": 10737418240,
  "used": 10790000000
}
```

- **The answer.** The title names the quota in words, and `quota` names its key. Neither names the
  tenant. `reason` tells a quota refusal apart from a `403` of a policy, which has no `reason`. `used`
  is the last sample for a sampled quota and the exact count otherwise.
- **Order.** The check is an endpoint filter that runs after the sign-in check (`401`) and before the
  path (`404`) and the grant (`403`), so a signed-in caller without a grant also sees the tenant's
  limit and usage.
- **Nothing evaluated.** The check comes before body validation, validations, the
  [module contract](module-contracts.md#where-the-contract-is-checked) check and any write, so a
  refused request evaluates nothing and writes nothing, not even an audit record. It writes a log
  event `quota.refused` with the tenant and the quota.
- **What a person sees.** The SPA shows the title.
- **The usage page.** An administrator sees which quota was reached on the users page's usage, see
  [readers](#usage).

**What each quota refuses.**

- **`storage`.** Once the last sample is at or over the quota, these are refused: a record create or
  update through the record API, an import, an inbound endpoint call that writes, a file upload, a
  save, reset or undo in Studio, a [package file](studio-packages.md#the-authoring-api) save, a publish and the author's [accept](authoring-requests.md#accepting)
  of a draft, which writes the draft as a revision. A delete is never refused, a package file delete included, and neither is a package file move, which adds no bytes,
  nor a change of an [application setting](authoring.md#application-settings), which stores one flag. Process steps, task completions and saves,
  effects and triggers go on, so running work does not fail half-way. The overshoot is what the
  tenant writes in one sampling interval. The server reads the last sample on each such write. A
  tenant with no sample yet is not refused, and neither is a write when the platform database cannot
  be read: the server logs a warning and the write goes on, because a quota is a billing limit and not
  a security boundary.
- **Platform rows only.** The routes of a tenant administrator that write only platform rows, such as its
  [model key](user-administration.md#the-tenants-model-key), its
  [outside clients](user-administration.md#outside-mcp-clients) and its
  [host requests](tenant-lifecycle.md#hosts-by-a-tenant-administrator), are never refused over the `storage` quota,
  because they write no tenant data.
- **Consent revokes.** A tenant administrator's [revoke of an outside client's consent](user-administration.md#outside-mcp-clients)
  is never refused over the `storage` quota. Revoking is a security action, and a billing limit must never stop it. It
  writes one small row and one audit record.
- **Package runners.** A tenant administrator's [create and revoke of a package runner](user-administration.md#package-runners)
  are never refused over the `storage` quota. A create writes one small row and one audit record, and a revoke is a
  security action that a billing limit must never stop.
- **A runner's registration, take and result.** A [customer-hosted runner](package-runners.md#customer-hosted-runners)'s
  registration of its packages, its take of a call and its result for a call are never refused over the `storage`
  quota. A registration adds to the list of its one row, and a billing limit must never stop a runner from starting.
  A take marks a call as a step's Mark does, and a billing limit must never stop running work. A result records a
  call as a step's Record does, and a billing limit must never stop running work.
- **Table views and columns.** A person's writes under `/api/me/tables/{key}` are never refused over
  the `storage` quota. Each row is small and bounded by the route's limits, and a person can always tidy their views,
  see [table views and columns](frontend.md#table-views-and-columns).
- **Notification preferences.** A person's `PUT /api/me/notification-preferences` is never refused over the
  `storage` quota, because it keeps one small row for that person, see
  [notification preferences](notifications.md#notification-preferences).
- **A person's secrets.** A person's writes under `/api/me/secrets` and `/api/me/ai-connections` are never refused over
  the `storage` quota. A secret is one small platform row, with one audit record, and an AI connection is one small
  platform row that holds no secret value. A person can always remove either, see
  [a person's secrets](user-administration.md#a-persons-secrets-and-ai-connections).
- **Form drafts** _(planned for M42)_. A person's writes of a [form draft](record-form-state.md#form-drafts) are
  never refused over the `storage` quota. Each person has one draft for each form, and it is bounded by the
  route's size limit.
- **`users`.** Inviting an account and enabling one on the [users page](user-administration.md) are
  refused when the count would pass the quota. A person who signs in through a brokered provider for
  the first time, and would pass the quota, is refused at the identity provider with a page that asks
  them to contact their administrator. The realm's first-login flow holds a deny step for this, which
  `RealmUsersQuota.RefreshAsync` switches on at the quota and off below it. In a cell the server calls
  it after a successful invite, enable or disable and after each brokered sign-in, and the worker's
  hourly [sampling](#usage) calls it for each tenant with realm details, so a change of the quota, or
  of the users outside Axis, takes effect within about an hour of the worker's next directory
  refresh. A failed call is logged and never fails the command or the sign-in.
- **`applications`.** Creating an application in Studio is refused when the count would pass the
  quota. Existing applications keep working.
- **`authoringRequests`.** Sending an [authoring request](authoring-requests.md#routes) is refused
  once the month's count is at the quota. The check comes after the author role and before the
  application and the body, and the server counts again under a lock just before it stores the
  request, so sends at the same time cannot pass it. Requests already sent go on, and the author can
  still change their plans and drop them.
- **`packageCpuSecondsPerDay`.** While the quota is 0, a `PUT /api/tenant/application-packages` that turns the
  tenant's [switch](user-administration.md#application-packages) on is refused, and `used` is the day's
  `packageCpuSeconds` counter. A `PUT` that turns it off is never refused. The check comes after the body check, not
  before it, because only a body that turns packages on is refused, so the body must be read first.
  A Studio `publish` or `preview` of a folder that holds a file under `packages/` is refused the same way. Its
  check comes after the publisher role, the application and the manifest check, and before the body. An application
  without `packages/` is not refused. A [draft preview](authoring-requests.md#routes) of a draft that holds a file
  under `packages/` is refused the same way, after the manifest check.
- **The provisioning API.** The platform operator's `PUT /api/cell/tenants/{id}/quotas` is never
  refused over the `storage` quota. It writes platform rows and no tenant data, so the operator can
  raise a quota that a tenant has reached. `PUT /api/cell/tenants/{id}/subscription` writes a platform row
  too, so it is never refused either.
- **The operator's terms.** The platform operator's `PUT /api/cell/tenants/{id}/operator-terms` and a tenant
  administrator's `POST /api/me/operator-terms` are never refused over the `storage` quota. They write platform
  rows and no tenant data, and a tenant over its quota must still be able to accept the operator's new terms.

## Work at once

Work past a concurrency quota waits its turn instead of failing. The count of work that runs is kept
in the platform database, so it holds for the whole cell.

- **Leases.** `platform.tenant_leases` holds one row for each piece of work that runs: `tenant_id`,
  `quota`, `lease_id`, `holder` (the host and process) and `expires_at`. To start, a host takes a
  transaction advisory lock on the tenant and quota, counts the unexpired rows and inserts one when
  the count is under the quota. A lease lasts 60 seconds and its holder renews it every 20 seconds.
  It is deleted when the work ends, and a host that dies leaves leases that expire within a minute.
- **Shared by every host.** The count is one for the whole cell, whatever the number of replicas and
  workers, because a limit kept in each host's memory would multiply with the hosts.
- **Cost.** A lease costs two short statements on the platform database. The
  [cell load test](performance.md#cell-load-test) shows whether the objectives still hold with them.

What waits, and how:

| Work                                                                                                | Lease                                                                      | When none is free                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The dry run or the commit of an import, in the worker                                               | `concurrentImports`, held until the work has committed                     | It does not run. Its work item is due again in 1 second and the import keeps its state, `pending` or `checked`, so any worker can run it once a lease is free.                                   |
| The `export` job of the publisher, see [exporting a tenant](tenant-lifecycle.md#exporting-a-tenant) | `concurrentImports`, held until the ZIP is stored                          | The job stays `running` and the publisher tries again about a second later. The wait uses none of the job's three claims, so a busy tenant never fails an export.                                |
| A connector or package call, in the worker                                                          | `concurrentConnectorCalls`, held until the run of the item ends            | The worker does not claim it. The work item stays due, the worker runs other tenants' work, and it retries the claim at the tenant's next turn, after one of its items ends or at the next poll. |
| A data source query or a record list read                                                           | `concurrentQueries`                                                        | It waits up to 5 seconds, then answers `503`, see below.                                                                                                                                         |
| A record export or a data source export                                                             | `concurrentImports`, released when the file is complete, before it is sent | It waits up to 5 seconds, then answers `503`, see below.                                                                                                                                         |

- **The busy answer.** A read or an export that waited 5 seconds answers `503` problem details titled
  "This tenant is busy. Try again in a moment.", with `Retry-After: 1`. The query timeout counts from
  the start of the query, not of the wait. A query takes a different lease from an export, so a busy
  slot of one never blocks the other.
- **The publisher's limit.** The `export` job reads the tenant's own row in `platform.tenant_quotas`
  when it takes the lease, or the publisher's `Quotas:Defaults` when the tenant has no row.
- **When the platform database is down.** A read, an export, an import or a connector or package call
  that cannot reach the platform database runs without a lease, and the server or the worker logs a
  warning. Under `directory` the server keeps serving from the last good directory then, and the limit
  would otherwise turn a platform outage into a cell-wide read outage. The `export` job of the
  publisher is the exception: it needs the platform database to renew and finish the job anyway, so a
  lease that cannot be taken ends its claim, and the export does not run without one.

## Emails a day

In a cell the worker counts each email it sends for a tenant, and holds an email past the tenant's
`emailsPerDay` until the next day. Outside a cell nothing is counted or held.

- **Counting.** The worker takes one slot of the tenant's count for the day just before it sends an
  email. `platform.tenant_daily_counters` holds the count, keyed by tenant, day (UTC) and counter, and
  emails use the counter `emails`. One statement on the platform database checks the quota and adds
  one, so workers that send at the same time cannot pass it. It is a short transaction of its own,
  because the platform and the tenant databases cannot commit together.
- **Failure.** A send that fails gives its slot back. A worker that crashes between the send and the
  mark of the row sends the email again and counts it twice. A send cancelled at shutdown keeps its
  slot.
- **Held emails.** An email past the quota is held, not dropped. Its row stays `pending` and its work
  item is due at the next 00:00 UTC by the worker's clock. After midnight held emails are sent in the
  order their items were queued, to the millisecond, and count against the new day's quota. A quota
  of 0 holds every email. A tenant with no limit is counted and never held.
- **In-app notifications** are never held. A `notify` step stores its in-app notification when the
  day's emails are used up.
- **Platform database down.** When a slot cannot be taken, the email is not sent, its item is due
  again after one lease, and the worker logs one warning for the tenant.
- **Rows.** The platform reader role gets `INSERT` and `UPDATE` on the table, and no `DELETE`. Old
  rows are kept, one small row for each tenant and day.
- **The notice.** The tenant's administrators get one in-app notice the first time in a day that an
  email is held. The worker takes the counter `emailsHeldNotice` for the day with a limit of 1. When
  it gets it, it inserts the notice row in the same tenant transaction that makes the item due at
  00:00 UTC, and later holds that day store nothing. A transaction that fails or loses its claim
  gives the counter back. A worker that crashes between taking the counter and the commit loses that
  day's notice. When the platform database cannot be reached for the counter, the email is still
  held, no notice is stored, and the worker logs one warning for the tenant. A tenant with no limit
  stores no notice.
- **The notice's text.** The notice is a row with no application and no release, whose texts are the
  platform texts `notices.emailsHeld.subject` and `notices.emailsHeld.body` with the value `limit`,
  the tenant's `emailsPerDay`. The administrators read it on the
  [notification routes](notifications.md#in-app-notifications), and the bell of the platform site
  shows it.

## Package run time a day

In a cell the worker counts the CPU seconds that the runners of a tenant's
[application packages](package-runners.md#an-applications-packages) use, against the tenant's
`packageCpuSecondsPerDay`, and the publisher counts those of a run from Studio. Outside a cell nothing is
counted or held.

- **Counting.** After each call the worker adds the runner's CPU seconds for that call, rounded up, to
  the counter `packageCpuSeconds` in `platform.tenant_daily_counters`, see [emails a day](#emails-a-day).
  The runner's package host reports them in a `usage` line, which counts the runner process's own CPU time
  from the `run` to the answer, see [the runner protocol](package-runners.md#the-runner-protocol). A
  runner's start and idle time count for no tenant, and the CPU of the processes that a package starts
  does not count. A call counts whatever its outcome: a result, a failure or a refused request. A call that
  times out, or whose runner exits, or whose `usage` line does not come counts the seconds from the `run`
  to its end instead, rounded up. A worker with no `Cell:Id` counts nothing. A count that fails is logged as
  one warning for the tenant, and the call goes on. The count itself has no limit, so it passes the
  quota when a call that started under it ends, and a tenant with no limit is counted too.
- **Held calls.** The worker checks the day's counter before it marks a call to an application's package
  `sending`. At or past the quota, the call is held, not failed. It stays `pending` and uses no attempt,
  its instance keeps waiting, and its work item is due at the next 00:00 UTC by the worker's clock, as a
  held email is. The check reserves nothing, so calls in flight finish and count, even past the quota. A
  quota of 0 holds every call. A tenant with no limit is never held. When the platform database cannot be
  read for the check, the call waits one lease, nothing is written, and the worker logs one warning for
  the tenant.
- **Customer-hosted packages** _(planned for M37)_. The calls to a
  [customer-hosted](package-runners.md#customer-hosted-runners) package are neither counted nor held,
  because they use no CPU of Axis.
- **A run from Studio.** In a cell, the publisher adds the CPU seconds of a [run](studio-packages.md#the-authoring-api)
  request's call to the day's `packageCpuSeconds`, counted and rounded as under Counting, including the
  seconds from the `run` to its end when the `usage` line does not come. A run that reaches no runner counts
  nothing, such as one with a refused build, an unknown operation, a bad input or a missing binding. A run
  is never held or refused at the quota, even at 0. A count that fails writes one line for the tenant to
  the publisher's error output, and the run still ends. Outside a cell the publisher counts nothing. The
  stored `run` holds no CPU time.
- **Refused.** While the quota is 0, turning the tenant's
  [switch](user-administration.md#application-packages) on and a publish of an application that holds an
  application's package answer the quota's `403`, see [refusals](#refusals).
- **The notice.** The tenant's administrators get one in-app notice a day, the first time a call is held.
  It uses the counter `packageHeldNotice` with a limit of 1 and the platform texts
  `notices.packagesHeld.subject` and `notices.packagesHeld.body` with the value `limit`, as the
  [emails' notice](#emails-a-day) does.
- **Usage.** `used` in [the usage route](#usage) is the day's count.
- **The daily row** _(planned for M37)_. The daily row of the tenant's usage holds the day's CPU seconds.

## Usage

The worker of a cell measures each tenant's usage: its storage every hour and its counts as it runs
work. A worker with no `Cell:Id` measures nothing and writes no usage row. The agent host writes the
tokens of its model calls. Usage holds counts and sizes only, never a record value, a file name or a
user name.

- **Sampling.** A worker job samples each tenant's storage every hour and keeps the newest sample in
  `platform.tenant_usage_latest`, which the storage check reads. The same pass counts the tenant's
  failed instances, its calls with an unknown outcome and its open dead letters, the failed work that
  its [operator console](operator-console.md) lists, and stores the three counts in that row, which
  the provisioning API answers as `failedWork`. The same pass brings the deny step of each tenant
  with realm details in step with its `users` quota, and skips a tenant without realm details, such
  as a preview tenant. The same pass counts the tenant's users and applications and copies its emails
  sent into the day's row, see below. A failure for one tenant is logged as a warning that names it,
  and the pass goes on with the other tenants.
- **Database bytes and file bytes.** File bytes are the on-disk size of the stored file contents, the
  table `axis.file_contents` with its indexes and TOAST data. Database bytes are `pg_database_size`
  of the tenant database minus the file bytes. A stored file sits inside the tenant database, so this
  split counts each byte once. A size on disk does not shrink after a delete until PostgreSQL vacuums
  the table.
- **Daily rows.** `platform.tenant_usage` holds one row per tenant and day (UTC): the largest storage
  sample of the day, split into database and file bytes, the users and applications of the day's last
  sample, the emails sent, the connector and package calls, and the work items run. A sample
  replaces the day's pair of sizes only when its total is larger. Rows are kept for 13 months, and
  the sampling job deletes the tenant's rows older than that.
- **Users, applications and emails sent.** Each hourly sample writes the daily row's users,
  applications and emails-sent columns. Users are the realm's enabled users, counted as the `users`
  quota counts them, for a tenant with realm details. A tenant without realm details, such as a
  preview tenant, keeps its users empty. Applications are counted as the `applications` quota counts
  them: the names of the folders in the tenant's Studio folder and of its active releases, ignoring
  letter case. The worker reads the folder `Studio:ApplicationsPath/<tenant id>` and creates nothing,
  and a worker without `Studio:ApplicationsPath` counts the active releases only. Each sample
  replaces the day's users and applications, and a count that fails keeps the row's earlier value and
  is logged as a warning that names the tenant. Emails sent are the day's `emails` counter, see
  [emails a day](#emails-a-day). Each sample also copies the previous day's counter into that day's
  existing row, so that row is final after the first sample past midnight, and it creates no row.
  See [quotas](#quotas) for how the quotas count.
- **Tokens.** `platform.tenant_token_usage` holds the tokens of the agent host's model calls: one
  row per tenant, UTC day, binding, model and `own_key`, which is true for tokens that the tenant's
  own key paid, see [a tenant's own key](model-bindings.md#a-tenants-own-key), so own-key tokens
  never share a row with the installation's. A row holds input tokens and output tokens. After each
  model call, review included, the agent host adds the call's tokens to its row, and a tenant's
  calls on one day for one binding and model share one row. A write that fails is logged as a
  warning that names the tenant, and the call and its step go on. The host writes whenever it reads
  the tenant directory, with or without `Cell:Id`, and writes nothing under
  `Tenancy:Source=configuration`. Each write deletes the tenant's token rows older than 13 months.
  The usage route and the cell console do not show these rows yet.
- **Counts.** Each work item the worker runs adds one to the day's work-item count, and a connector
  call or a package call adds one to the day's call count too. A retry that the handler reschedules
  counts, because every attempt is real work. The count is added in a short transaction on the
  platform database right after the work item's transaction in the tenant database ended. The two
  databases cannot commit together, so a worker that stops between them loses one count, and a failed
  write is logged and never fails the work item. An item whose claim another worker took counts
  nowhere in this worker.
- **Who writes.** The platform role of `ConnectionStrings:Platform` may insert, update and delete
  rows of the three usage tables, see [storage](storage.md#database-roles). The worker writes the two
  tables of the sizes and counts, and the agent host writes the tokens.
- **Readers.** The [cell console](cell-console.md#views) shows the usage through the
  [provisioning API's tenant reads](tenant-lifecycle.md#routes), which answer `usage`. The single tenant
  read also answers the day rows of the last 13 months. A tenant's administrator reads it through
  [the usage route](#usage).
- **The usage route.** `GET /api/tenant/usage` on a tenant's own host answers
  `{ quotas, days, subscription }` to an administrator. `quotas` holds every quota by its key as `{ limit, used }`,
  with a `null` limit for no limit. `used` is the latest storage sample, the realm's enabled users,
  Studio's application count, the emails sent today and the package CPU seconds counted today.
  `storage.used` is `null` until the worker has taken the tenant's first sample, and
  `emailsPerDay.used` and `packageCpuSecondsPerDay.used` are 0 when nothing was counted today. A
  concurrency quota, `workerWeight` and `authoringRequests` answer `used: null`, and so does `users`
  when the identity provider cannot count the users, with a warning in the server's log. `days` holds
  the tenant's own rows of today and the 29 days before it, newest first, with the columns of
  `platform.tenant_usage` and nothing else. The route checks in the order of the
  [read routes](user-administration.md#read-routes) and answers `503` when the platform database
  cannot be read.
- **A range of days**. `GET /api/tenant/usage` takes optional `from` and `to` query parameters,
  inclusive UTC calendar dates written `YYYY-MM-DD`. When both are given, `days` holds the tenant's own rows from `from`
  to `to`, newest first. When both are left out, `days` keeps today and the 29 days before it. Giving only one of them
  answers `400` problem details. So does a value that is not a date, a `from` after `to`, a `from` earlier than 13
  months before today, or a `to` after today, all in UTC. The 13 months are `TenantUsageStore.RetentionMonths`.
- **The subscription.** `subscription` is the cell's copy of the tenant's subscription, see
  [what a tenant administrator sees](subscriptions.md#what-a-tenant-administrator-sees), or `null` for a tenant with
  no copy. The control plane writes the copy through [the provisioning API](tenant-lifecycle.md#routes).
- **Plans.** The [plans](plans.md) read the usage, so that a downgrade is refused while the tenant's use is over the smaller plan.
- **The tenant's own usage.** A tenant administrator sees the tenant's own quotas and its daily usage
  on the users page's usage, see [platform pages](platform-pages.md#export-data-and-usage).
- **The operator's billing system.** Axis sends each tenant's daily usage to the operator's billing
  system as a signed event, see [daily usage](billing-api.md#daily-usage).

A tenant's administrator reads the usage through one route of the tenant's own host.

| Route                   | What it does                                              |
| ----------------------- | --------------------------------------------------------- |
| `GET /api/tenant/usage` | Answers `{ quotas, days, subscription }`, see [the usage route](#usage) |
