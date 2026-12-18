# Cell console

The cell console is the web page where the platform operator sees every tenant of a
[cell](cells.md) and provisions them. This page covers its host, how an operator signs in, what it
shows, what it does and what it never shows. The [operator console](operator-console.md) of a tenant
is a different page: it shows one tenant's failed work in detail, inside that tenant.

## Host and route

The cell console answers on a host of its own, which belongs to no tenant.

- **Its own host.** The cell console answers only on `Cell:ConsoleHost`, such as
  `console.vn-1.example.com`. Request resolution treats it as a platform host: it resolves no tenant,
  and a tenant host never serves the console's page or its API.
- **Route.** The page is `/` on that host, and every client path, such as `/tenants/a`, answers the
  SPA's `index.html`. The host also serves the SPA's web-root files, `GET /api/site`, which answers
  `cellConsole: true` there and `false` on a tenant host, and `GET /api/texts/{locale}`. It serves the SPA's
  `/licences` page from `PlatformRoutes`, with `GET /api/licences` and `GET /api/about`. Those two are not open: on
  this host the operator's session authenticates them, and they answer `200`, with the package versions and the
  server version, to an operator who holds `Cell:OperatorRole`, and `401` to anyone else, whether without a session or
  without the role. So an anonymous visitor reads `/licences.json`, which has no versions, see
  [open source licences](legal.md#open-source-licences). Its API is
  the [provisioning API](tenant-lifecycle.md#provisioning-api) under `/api/cell/`. Every other path
  answers `404`.
- **Network.** `Cell:ConsoleAllowedNetworks`, a list of address ranges, limits who reaches the host.
  It is empty by default, which allows every address, because the second factor guards sign-in. When
  it lists ranges, a request to the console host from an address outside every range gets `403`, on
  every path, before tenant resolution and before any sign-in work. The address is the real client
  address, which is the forwarded one behind a listed proxy. Tenant hosts and the internal listener's
  host are not limited.

## Sign-in

Operators sign in through a realm of their own, with a second factor, and the server holds their
session.

- **Operator realm.** The cell's identity provider has one realm for the people who run the cell,
  `Cell:OperatorRealm`, `axis-operators` by default. It is apart from every tenant realm: an operator
  holds no account in a customer's realm, and no tenant's account reaches the cell console.
- **Accounts only.** The realm has accounts that the identity provider holds, with no brokered
  provider. A new operator account is created by an existing operator in the realm's admin console,
  or by `Axis.Admin cell operator invite <email>` for the first one. That command makes the realm, or
  brings it up to date, and removes any brokered provider that it finds, see
  [cell operator invite](cell-operator-commands.md#cell-operator-invite).
- **Second factor.** Every sign-in needs a password and a code from an authenticator app. The realm's
  required action sets one up at the first sign-in, and an account without one
  cannot finish signing in.
- **Session.** The console uses a BFF session: the server holds the session and the browser holds
  only a cookie that names it. The session is a row of `platform.operator_sessions`, because it
  belongs to no tenant, with an idle timeout of 15 minutes and an absolute one of 8 hours. It holds
  the operator's id, display name and roles, and no token. A session counts only on
  `Cell:ConsoleHost`: a tenant's session never counts there, whatever the cookie's name, and the
  console's session counts on no other host.
- **Paths.** `GET /api/cell/auth/sign-in?returnUrl=` sends the operator to the operator realm's login
  page, and the `returnUrl` must be a local path. The realm returns to `GET /api/cell/auth/callback`,
  which creates the session and redirects to the `returnUrl`, and the browser gets only the cookie
  `__Host-Axis.CellSession` (`Axis.CellSession` in Development and Testing, which run over plain
  http). A callback that fails creates no session and redirects to `/?signIn=failed`.
  `POST /api/cell/auth/sign-out` deletes the session and answers `204`, with `Clear-Site-Data: "cache", "storage"`,
  so the browser drops what the console stored when the session ends, see [headers](headers-and-rate-limits.md). It
  does not end the operator's session at the identity provider. Like every write under `/api`, it is refused with
  `403` unless it carries the `X-Axis-Csrf` header. These two routes are the only ones under
  `/api/cell/` that need no operator role. Sign-in answers `404` on any other host.
- **Session read.** `GET /api/cell/session` answers `{ displayName }` of the signed-in operator. It
  answers `401` without a session and `403` without the role. For a machine caller with a bearer
  token the display name is the client id.
- **Client.** The console signs in as a confidential client of the operator realm,
  `Cell:ConsoleClientId` (`axis-cell-console` by default) with the secret `Cell:ConsoleClientSecret`,
  using the code flow with PKCE. The client must accept the redirect
  `https://<Cell:ConsoleHost>/api/cell/auth/callback`. `Axis.Admin cell operator invite` does not make
  the client, so the operator makes it in the realm's admin console. Without the secret the server
  offers no console sign-in and `GET /api/cell/auth/sign-in` answers `404`.
- **Roles.** The server reads the operator's roles from the `realm_access.roles` claim of the access
  token that the token endpoint returns, not from the ID token, and stores them in the session at
  sign-in. Removing the role in the realm takes effect at the next sign-in, within 8 hours.
- **Role.** `Cell:OperatorRole`, `cell-operator` by default, is a role of the operator realm. A
  signed-in person without it gets `403` on every route and a forbidden page. A missing, expired or
  tenant session gets `401`.
- **Machine callers.** A client of the operator realm with the role in its service account, such as
  the control plane, calls the API with a bearer token, see
  [provisioning API](tenant-lifecycle.md#provisioning-api). `Axis.Admin cell operator client add <name>`
  makes such a client, see [cell operator client add](cell-operator-commands.md#cell-operator-client-add).
  The server checks the token's issuer, signature, expiry and type. It checks no audience, because no
  setting names one and the operator realm serves only the cell.

## Views

The console has four views, which read the provisioning API. Its shell has the title Cell console and one
navigation entry for each built view. A person with no session goes to the operator realm's sign-in, and a
person without the operator role sees a forbidden page in place of the views. The header shows the
operator's account button, with the display name from the session read, and has no app switcher and no
notification bell. The built views are read only, except for the Run again button of the Jobs view, the Create
tenant button of the Tenants view and the actions of the Tenant view.

- **Cell.** The cell id, its region, and the number of tenants against [the cap](cells.md#cell-size). With no
  cap it shows the count alone. It also shows the newest [restore check](tenant-backup-and-restore.md#weekly-restore-check):
  its result, its source tenant and its time, or a dash when no check has run.
- **Jobs.** The jobs of the cell, newest first until the table is sorted, with AxisTable's Search, which looks in the
  tenant and the error, its Filter on Created, Kind, Tenant, State and Error, its Columns, Refresh, a sort on the header
  of Created, Kind, Tenant and State, and a pager with a page size. The server searches, filters, sorts and pages the
  list, 20 jobs to a page by default, see [the job list](tenant-lifecycle.md#routes). The search, the filter, the
  columns, the sort, the page and the page size live in the address, see [tables](tables.md#tables).
  The tenant of a job links to that tenant's Tenant view. On a tenant's own page and in the Create tenant
  dialog it is plain text, because there the link would lead back to the same page or to a tenant that may not exist yet.
  A row shows the time, the kind, the tenant and the state, a `StatusTag`, each
  step with its state, or one line when no step has run yet, and the error of a failed job or step. A failed job other than a `purge` job has a Run
  again button, with a confirmation that names the job and the tenant, see [actions](#actions).
  - **The state's tone**. `queued` and `running` are `progress`, `succeeded` is `success` and `failed`
    is `danger`, the tones of `jobStateTones`, see [which widget](shared-widgets.md#which-widget).
- **Tenants.** One row per tenant, with AxisTable's Search, which looks in the id and the hosts, its Filter on every
  column, its Columns, Refresh, a sort on the header of every column but Hosts, a pager with a page size, and a Create tenant
  button that opens the dialog of [creating a tenant](#actions). The server searches, filters, sorts and pages the
  list, 20 tenants to a page by default, see [the tenant list](tenant-lifecycle.md#routes). The search, the filter,
  the columns, the sort, the page and the page size live in the address, see [tables](tables.md#tables).
  A row shows:
  - the id, the status, a `StatusTag`, and the hosts;
  - **The status's tone**. `active` is `neutral`, `provisioning` and `deleting` are `progress`, and
    `readOnly` and `suspended` are `attention`;
  - the counts of failed instances, calls with an unknown outcome and open dead letters, with a dash for a
    tenant that the worker has not counted yet;
  - the usage: the newest storage sample, the users, the applications and the emails sent today, each against
    its quota, with a dash while a count is missing, see [the tenant list](tenant-lifecycle.md#routes);
  - the time of the newest daily archive, marked with an Overdue `StatusTag` in `attention` when it is more than
    26 hours old, with a dash for a tenant that has no archive.
- **Updated and Updated by.** The Tenants view ends with Updated, then Updated by. Both sort, filter
  and appear in Columns. Updated by shows the kind of actor as the localized word Operator, Tenant administrator or
  System, as plain text. It never goes through `PersonName`, because the console has no `GET /api/me` and no user
  pages. The fields are in [the tenant list](tenant-lifecycle.md#routes).
- **Tenant.** One tenant's status and hosts, its quotas with the rows that override the cell's
  defaults, its usage, and its 50 newest jobs, as the jobs part below says. An id that is neither a tenant nor a purged tenant shows the not-found page.
  The view is headed by the tenant's id, with its status as a `StatusTag` in the tones of the Tenants view and Tenant as
  its line, and with its actions on the heading's right, see [page header](shell.md#page-header). It shows its parts in
  this order: the facts, the application and the hosts, with no heading, then Host verification, Quotas, Usage and Jobs.
  - **Usage.** The tenant's usage of the last 13 months by day, read from [the usage days route](tenant-lifecycle.md#routes) and newest first until the table is sorted.
    The table has Filter on every column, Columns, a sort on every header and a pager with a page size, 20 days by
    default. The `filter`, `columns`, `sort`, `page` and `pageSize` live in the address under their plain names, see
    [tables](tables.md#tables). It has no Search, because a day holds no text. If the days fail to load,
    this part shows its own error and the rest of the view still works.
  - **Host verification.** Each host that the operator or a tenant administrator asked for, from the
    [tenant read](tenant-lifecycle.md#routes)'s `hostRequests`: pending with the date its request expires, verified or
    expired. The table has no view controls, so it has no Filter, see [tables](tables.md#tables).
    - **Updated and Updated by.** The table ends with Updated, then Updated by, drawn with
      `HostRequestTable`'s `plainActor`. Updated by shows the kind of actor as the localized word Operator, Tenant
      administrator or System, as plain text and never through `PersonName`, as the Tenants view says. The fields are in
      [the tenant read](tenant-lifecycle.md#routes).
  - **Quotas.** The quotas of the tenant read, with the rows that override the cell's defaults. The
    table has no view controls, so it has no Filter, see [tables](tables.md#tables).
  - **The tenant's jobs.** The 50 newest jobs of the tenant are a small table, with no view controls,
    no header sort and no paging, see [tables](tables.md#tables).
  - **Dates of a deletion.** A `deleting` tenant shows its purge date, `deleteAfter` of the
    [tenant read](tenant-lifecycle.md#routes), as the first fact, beside its status tag. An id that was a tenant and is
    purged shows the status Deleted as a `muted` tag, the date it was purged and the date its deletion is complete as
    facts, and its jobs, read from
    [the deleted-tenant read](tenant-lifecycle.md#routes). The purge removed the rest, so that view shows no hosts,
    host verification, quotas, usage or action. Both dates show with the time, in the operator's locale.
  - **Actions.** A Suspend, a Resume, an Export, a Delete and a Cancel deletion action, each with a confirmation
    that names the tenant, a Download action once an export has succeeded, and a Set quotas and an Add a host
    action, each with a dialog that names the tenant, see [actions](#actions).
- **Application**. A row of the Tenants view and the Tenant view show the tenant's
  application, as the [tenant reads](tenant-lifecycle.md#routes) answer it.
- **The operator's account button.** A signed-in operator gets the same account button as every
  signed-in person, see [account button](shell.md#account-button). The header still has no app switcher and no
  notification bell, and no account button when nobody is signed in.
- **The operator menu.** The menu has no Account entry, because the console has no account page.
  Its Legal group holds Licences alone on this host, since `GET /api/site` answers `legal: null` here. Sign out comes
  after a divider.
- **Signing out.** Sign out calls `POST /api/cell/auth/sign-out` with `X-Axis-Csrf`, and a `401`
  answer shows no sign-in prompt. The browser then goes to `/?signedOut`, where the console shows the signed-out
  [sign-in card](shell.md#the-sign-in-card). Its button starts `GET /api/cell/auth/sign-in`.
- **Licences without a session.** On `/licences`, a person with no session, without the role, or
  whose session read fails still sees the page, with no account button. The console never sends that person to sign-in there.

## Actions

Each action calls one route of the [provisioning API](tenant-lifecycle.md#provisioning-api) through the
operator's session. Suspend, Resume, Export, Delete, Cancel deletion, Create a tenant and Run again queue a job.
Set quotas and Add a host apply at once.

- **The heading.** The Tenant view's first shown action that is not destructive is a button on the heading. From
  three actions on, the others fold into the More actions menu in their order, with Suspend and Delete last, see
  [a destructive entry comes last](actions-and-controls.md#menus). A `provisioning` tenant shows only Set quotas and Add a host, so both stay buttons and there is no menu.
  See [one threshold on a heading](actions-and-controls.md#menus).
- **Suspend and Resume.** The Tenant view shows Suspend for an `active` or a `readOnly` tenant and Resume for
  a `suspended` or a `readOnly` one, the statuses that [`tenant suspend`](tenant-status-commands.md#tenant-suspend)
  and [`tenant resume`](tenant-status-commands.md#tenant-resume) change. A `provisioning` or `deleting` tenant
  shows neither. Each opens a confirmation that names the tenant and says what the action does, and
  confirming it calls `POST /api/cell/tenants/{id}/suspend` or `/resume`.
- **Export and Download.** The Tenant view shows Export for a tenant in any status but `provisioning`. Its
  confirmation names the tenant, and confirming it calls `POST /api/cell/tenants/{id}/exports` and follows the
  job as [the job](#actions) says. Download shows once the tenant's jobs hold a succeeded `export` job, and
  offers the newest one. It opens a warning that names the tenant and says that the ZIP is
  [restricted](keys-and-data-protection.md#restricted) data. Only accepting the warning calls
  `GET /api/cell/tenants/{id}/exports/{exportId}` with `Accept: application/zip`, and the browser saves the ZIP
  under the name the server gives. Cancelling sends no request. A refusing `4xx`, such as `410` for an export
  past its 7 days, keeps the warning open and shows the server's title. See
  [exporting a tenant](tenant-lifecycle.md#exporting-a-tenant).
- **Delete and Cancel deletion.** The Tenant view shows Delete for an `active`, a `readOnly` or a `suspended`
  tenant. Its confirmation names the tenant, says what is lost and that the deletion can be cancelled for 7
  days, and keeps its Delete button off until the operator types the tenant id exactly, with the same case
  and no spaces added. Confirming it calls `DELETE /api/cell/tenants/{id}`. A `deleting` tenant shows
  Cancel deletion, in place of Suspend, Resume and Delete, and its confirmation calls
  `POST /api/cell/tenants/{id}/deletion/cancel`. A `provisioning` tenant shows neither.
- **Create a tenant.** The Tenants view's Create tenant button opens a dialog with the tenant id, the
  application and the administrator's email. The application is the id of an installed
  [application template](modules-and-templates.md#application-templates), typed as text, such as `approvals`.
  Create calls `POST /api/cell/tenants`, see [creating a tenant](tenant-lifecycle.md#creating-a-tenant). A `400`,
  `409` or `422` answer keeps the dialog open and shows the server's title. A `202` answer replaces the form
  with the queued create job in the same table as the Jobs view. The dialog reads the job at once and then every
  2 seconds, and shows its state and steps until it succeeds or fails. Close is there at any time and stops
  following the job, which keeps running. When the job ends, or when the dialog closes after the job was
  queued, the Tenants view loads the list again.
- **Set quotas.** The Tenant view shows Set quotas for every status of a live tenant, and a purged tenant's view shows none. A dialog that names the tenant lists every
  quota key, and each key takes a value, no limit or the cell's default. Saving sends only the keys that
  changed to `PUT /api/cell/tenants/{id}/quotas`, see [the routes](tenant-lifecycle.md#routes), and Save is off
  until a choice has changed. Its fields are [checked on click](actions-and-controls.md#fields). The quota table
  then shows the quotas that the route answered.
- **Add a host.** The Tenant view shows Add a host for every status of a live tenant, and a purged tenant's view shows none. A dialog that names the tenant asks for a
  host and calls `POST /api/cell/tenants/{id}/hosts`, see [hosts](tenant-lifecycle.md#hosts). It then shows the
  TXT and CNAME records that the customer must add and when the request expires. Once the request is answered, the
  view loads the tenant again, so the host shows as pending under Host verification.
- **Run again.** The Jobs view shows Run again on a `failed` job that is not a `purge` job, since the publisher
  queues a failed purge again on its own. Its confirmation names the job's kind and its tenant, and says that
  the new job starts at the first step that did not succeed. Confirming it calls
  `POST /api/cell/jobs/{id}/run-again`, see [running a failed job again](tenant-lifecycle.md#jobs). A refusing
  `4xx`, such as `409` for a job that has a newer one, keeps the confirmation open and shows the server's title.
  A `202` answer puts the new job first on the shown page, and the view follows it as [the job](#actions) says.
- **Idempotency key.** Each action that queues a job sends an `Idempotency-Key`. The console keeps the key in the
  page's memory while the request has no final answer: for each tenant and action, for a run again, for each
  job, and for a create, for each request body. A retry after a network error or a `5xx` sends the same key, so it cannot queue a second job. Any
  `2xx` or `4xx` answer is final and drops the key, and the next action gets a new one. A create whose field
  changed gets a new key, because the server hashes the body into the request that a key names.
- **A failed request.** A network error, a `5xx` or a refusing `4xx` leaves the confirmation or the dialog open with an error first in its body. A `401` or `403` goes through
  the console's sign-in and forbidden handling.
- **The job.** The queued job heads the tenant's jobs, or the shown page of the Jobs view after a run again. The view reads
  it at once and then every 2 seconds, and shows its state and steps. When the job succeeds or fails, the view
  loads the tenant and its jobs, or the page, again. The Suspend, Resume, Export, Delete, Cancel deletion and
  Download actions are off while the Tenant view follows a job.

## What the console never shows

The console shows what the operator needs to run the cell, and no business data of a tenant.

- A record value, a file, a history input or output, or a call input. Failed work appears as counts
  only. To see the detail, the operator uses the tenant's [operator console](operator-console.md),
  which needs an account in that tenant's realm that the tenant's administrator gives.
- A tenant secret, key, password or binding value.
- A tenant user's name or email, the first administrator's included, because the console needs none
  of them.
