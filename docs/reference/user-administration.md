# User administration

This page describes the accounts of [Axis's identity provider](identity-provider.md), the roles that an
administrator gives people, and the users page where an administrator manages both. It covers the page's commands and
routes, the account rules of every tenant realm, and the audit records that each change writes.

## The administrator role

The administrator role decides who may use the users page. It is an installation-level role, not a `role` resource,
like the author and the operator roles.

- **The setting.** `Users:AdministratorRole` names the roles claim value, see
  [users settings](host-settings.md#users-settings).
- **One tenant.** The users page is a platform route, `/users`, on each tenant's hosts, and shows only that tenant. A
  site's own host does not serve it. A preview tenant has no users page, and `GET /api/me` answers `users: false` there.
- **In the shell.** The app switcher and the home page's tools offer the users page to
  a person who holds the role, after Studio and the operator console, see
  [app switcher and preferences](shell.md#app-switcher-and-preferences). `GET /api/me` adds a boolean `users`.
- **Application policies play no part.** The role gives the users page and nothing in an application.
- **The control plane reads it.** `GET /api/cell/tenants/{id}/administrators` lists the enabled holders with an email, see
  [routes](tenant-lifecycle.md#routes).

## The users page

The users page lists every user of the tenant and holds the commands an administrator runs on them: invite, resend an
invitation, disable, enable, reset an account's authenticator, give a role and remove a role. Each command asks for
confirmation first and writes an [audit record](#audit). What the page shows, and what it says for each answer, is in
[users page](platform-pages.md#users-page).

### The list

The list holds the people who have signed in and the accounts that are invited, searched by name or email and paged,
from [the list route](#read-routes).

### Inviting and resending

An administrator invites a person and can send an account's invitation again, by the rules of [accounts](#accounts),
from the form and the button of [inviting and resending](platform-pages.md#inviting-and-resending).

### Disabling, enabling and resetting an authenticator

An administrator disables and enables a person, see [disabled users](#disabled-users), and resets an account's
authenticator, see [accounts](#accounts), from the buttons of
[disabling, enabling and resetting](platform-pages.md#disabling-enabling-and-resetting-an-authenticator).

### A user's roles

An administrator gives and removes a person's roles, see [roles](#roles), in the sections of
[a user's roles](platform-pages.md#a-users-roles).

### Export data and usage

In a tenant of a cell, the users page also shows three sections, see
[export data and usage](platform-pages.md#export-data-and-usage):

- **Export data.** An administrator starts, follows and downloads the tenant's export.
- **Usage.** The tenant's quotas and usage.
- **Hosts.** The hosts that the tenant asked for. An administrator adds a host and sees its verification state.

### Read routes

Four routes read users, their roles and the tenant's usage. When the identity provider fails, each users route answers
`502` with a fixed title, and the server's log names the step and the status code, never a body or a secret.

| Route                        | What it does                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| `GET /api/users`             | Lists the tenant's users, see [the list route](#read-routes)                            |
| `GET /api/users/{id}/roles`  | Reads a user's roles, see [the roles route](#read-routes)                               |
| `GET /api/me/authenticators` | Reads the signed-in user's authenticators, see [the authenticators route](#read-routes) |
| `GET /api/tenant/usage`      | Reads the tenant's quotas and usage, see [the usage route](#read-routes)                |

- **The list route.** `GET /api/users` answers `{ items, page, pageSize, totalCount }` for the tenant's realm to an
  administrator. It takes `page`, `pageSize`, `sort`, `search` and `filter` in the
  [record API's format](record-api.md#paging-and-sorting), so `pageSize` is 1 to 100 and defaults to 20. The
  fields that `sort` and `filter` name are `displayName`, `email` and `provider` as text, `status` as an enum of
  `invited`, `active` and `disabled`, and `lastSignedInAt` and `updatedAt` as dates, and `updatedBy` as text. A time filters by its UTC day and sorts by
  its instant. A search looks in `displayName` and `email`. A sort or filter on another field, and an invalid
  `page`, `pageSize` or `search`, is a `400` that names the parameter. Without `sort` the items are ordered by
  display name. The route reads every realm user on each request and pages them in the server, because the status
  and the last sign-in come from `axis.user_profiles`. The last change comes from the newest user-command record
  of each person in `axis.audit_records`, so it needs no column of its own. A service account is not listed. The
  route checks in order
  and answers `401` with nobody signed in, `403` without `Users:AdministratorRole`, `404` on a preview tenant and
  on a tenant that has no users client, such as one that signs in through an outside identity provider, and then
  `400` for the parameters. Each item has these fields:

  | Field            | Value                                                                                                                                                                                                                                                                        |
  | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `id`             | The realm user's id                                                                                                                                                                                                                                                          |
  | `displayName`    | The first and last name, or the username when the user has neither                                                                                                                                                                                                           |
  | `email`          | The user's email                                                                                                                                                                                                                                                             |
  | `provider`       | `null` for an account, otherwise the alias of the user's first federated identity                                                                                                                                                                                            |
  | `status`         | `disabled` when the realm user is disabled, `invited` when the user has no `axis.user_profiles` row, and `active` otherwise                                                                                                                                                  |
  | `lastSignedInAt` | From the `axis.user_profiles` row, and `null` without it                                                                                                                                                                                                                     |
  | `updatedAt`      | When an administrator last invited, resent the invitation to, disabled, enabled, reset the authenticator of, or gave or removed a role from the user, and `null` before any                                                                                                  |
  | `updatedBy`      | `{ id, name }` of the actor of that record. The `id` is the administrator's user id, such as `tenant create` for the first administrator, whom the command invited. The `name` is the display name of the actor's profile, or `null` without one. Both are `null` before any |

- **Sorting by the last change.** `sort` and `filter` also take `updatedAt` as a date and `updatedBy` as text,
  compared by the shown name, or by the id when the item has no name. The list answers both fields with each item,
  as the table above says. A search does not look in them.
- **The roles route.** `GET /api/users/{id}/roles` answers `{ displayName, email, given, applications, platformRoles }` to an
  administrator.
  - `displayName` and `email` are as in the list route, and `email` is `null` when the person has none.
  - `given` holds the person's given roles, each as `{ applicationId, role, declared }`, with a `null` `applicationId`
    for a platform role. `declared` is `false` for an application role that the application's active release does not
    declare, and for a role of an application that has no active release. A platform role is declared when it is one
    of the five kinds.
  - `applications` holds every active application as `{ id, name, roles }`, with the role names its active release
    declares. `platformRoles` holds the five kinds, even when a host setting has no value.
  - The route checks in the order of the list route (`401`, `403`, `404` for a preview tenant or a tenant without a
    users client), then answers `404` for a user that the realm does not have and for a service account. It only
    reads, so it accepts any signed-in caller who holds `Users:AdministratorRole`, not only a browser session.
- **The authenticators route.** `GET /api/me/authenticators` answers
  `{ account, authenticators: [{ id, label, createdAt }] }` to the signed-in person about themselves.
  - `authenticators` holds the person's authenticator apps, the `otp` credentials of the realm, oldest first, and never
    a password or another credential type. `label` is the realm's `userLabel`, `null` when empty, and `createdAt` is an
    ISO timestamp, or `null` when the realm has no date.
  - `account` is `false`, with an empty list, for a user of a brokered provider, a realm user that is missing, a service
    account, a preview tenant and a tenant without a users client.
  - The route takes a session only, so a signed-out caller and a service account's bearer token get `401`. It needs no
    administrator role and no recent login at the identity provider, because it only reads.
- **The usage route.** `GET /api/tenant/usage` answers the tenant's quotas with their use and its daily usage, the last 30
  days unless `from` and `to` choose a range, to an administrator, see [usage](tenant-quotas.md#usage). The route checks in
  the order of the list route (`401`, `403`, `404`), and also answers `404` on a host outside a cell. After these checks it
  answers `400` for a bad range. It only reads, so it accepts any signed-in caller who
  holds `Users:AdministratorRole`, not only a browser session. It answers `503`, not `502`, when the platform database
  cannot be read.

### Command routes

Each command is a route that answers to an administrator with a browser session only, so a service account's bearer
token gets `401`.

| Route                                      | Body                                                                                                   | Answer                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `POST /api/users/invite`                   | `{ "email": "...", "displayName": "...", "roles": [{ "applicationId": "<uuid>", "role": "<name>" }] }` | `201` with `{ "id": "<realm user id>" }` |
| `POST /api/users/{id}/resend-invitation`   | None                                                                                                   | `204`                                    |
| `POST /api/users/{id}/disable`             | None                                                                                                   | `204`                                    |
| `POST /api/users/{id}/enable`              | None                                                                                                   | `204`                                    |
| `POST /api/users/{id}/reset-authenticator` | None                                                                                                   | `204`                                    |
| `POST /api/users/{id}/give-role`           | `{ "applicationId": "<uuid>", "role": "<name>" }`, or `{ "role": "<kind>" }` for a platform role       | `204`                                    |
| `POST /api/users/{id}/remove-role`         | As for give-role                                                                                       | `204`                                    |

A platform role's kind is `author`, `publisher`, `developer`, `operator` or `administrator`.

- **The order of the checks.** A request is checked in this order: a signed-in user (`401`),
  `Users:AdministratorRole` (`403`), a tenant with a users client (`404`, as for the list), for disable a login at the
  identity provider in the last 5 minutes (`403`), for disable not oneself (`409`), then the realm user. A user that the
  realm does not have answers `404`, and so does a service account. The checks come before the lookup, so a refused
  caller learns nothing about which ids exist.
- **Give and remove a role.** These check in that order up to the realm user (`401`, `403`, `404`), and only then read
  the body, so a refused caller learns nothing about the body. They answer `400` with a fixed title for a body that is
  missing or malformed, a blank role, a body without `applicationId` whose role is not one of the five kinds, an
  application with no active release, and, for give, a role that the active release does not declare. Remove needs no
  declaration, so an administrator can clear a row for a role that a later release dropped. For a platform role, the
  checks after the body are a login at the identity provider in the last 5 minutes (`403`) and, for removing the
  administrator role from oneself, `409`. A change to an application role needs no recent login. Giving a role the
  person holds, or removing one they do not hold, answers `204`, changes nothing and writes no audit record.
- **Invite.** Invite checks `401`, `403` and `404` as above, then reads the body. `roles` is optional, and each role is
  as in the give-role route. It answers `400` with a fixed title for a malformed body, a blank display name, an email
  that is not an address, and a role that the give-role route refuses. The email is trimmed and lower-cased. A platform
  role then needs a login at the identity provider in the last 5 minutes (`403`), and an email that an account already
  uses answers `409`. A user of a brokered provider does not use the email. Invite creates the realm user, commits the
  given roles and the audit records, and only then emails the link, so a failed email answers `502` and the account
  stays `invited`, and the administrator resends the invitation. The whole display name becomes the user's first name,
  and the last name stays empty. The link leads to the tenant's home, at the scheme and host of the request.
- **Resend an invitation.** Resend checks in the same order up to the realm user (`404`, also for a service account),
  and answers `409` for a user of a brokered provider, for a person who has signed in, and for a user with a password,
  even one who never signed in to Axis. It needs no recent login, because it gives no new right.
- **Enable and reset an authenticator.** Neither needs a recent login. For a user of a brokered provider, reset an
  authenticator answers `409` and changes nothing.
- **Quotas in a cell.** In a cell, the invite and enable routes also refuse a change that would pass the tenant's
  `users` quota, see [refusals](tenant-quotas.md#refusals). Invite answers the quota `403` after `401`, `403` and `404`
  and before it reads the body, so a malformed body gets the quota `403` too. Enable of a disabled user answers it after
  the realm user lookup. Enabling a user who is already enabled is never refused, and the other commands are not
  checked. A refused command changes nothing in the realm. When the identity provider fails while counting, the route
  answers `502`.
- **Failures of the identity provider.** The realm steps run first. When the identity provider fails, the route
  answers `502` with a fixed title, and the server's log names the step and the status code, never a body or a secret.
  A command that stopped partway can run again.
- **Fresh sign-in.** Giving or removing a platform role, and disabling a person, need a session whose `auth_time` is
  no more than 5 minutes old, as ending sessions does, see
  [session lifetimes and re-authentication](security.md#session-lifetimes-and-re-authentication).
- **Not on oneself.** An administrator cannot disable themselves or remove their own administrator role, so a tenant
  never loses its last administrator from the page.

### The tenant's model key

A tenant has no model key.

- **No tenant key.** A tenant has no model key, because each author's own key pays for the author's requests, see
  [a person's own key](model-bindings.md#a-persons-own-key). The server maps no `/api/tenant/model-key` route. `GET`
  answers `404`, as any unknown `/api` path does, and `PUT` and `DELETE` answer `405`, as they do on any unknown `/api`
  path. They write nothing. The users page does not read the
  route and shows no Model key section.

### AI authoring

An administrator turns AI authoring on or off for the tenant with the switch "Allow in Studio" in the
[AI authoring section](platform-pages.md#ai-authoring) of the users page. It is on by default. The routes answer to an
administrator with a browser session only, as the command routes do.

| Route                                              | Body              | Answer                       |
| -------------------------------------------------- | ----------------- | ---------------------------- |
| `GET /api/tenant/ai-authoring` | None              | `200` with `{ "on": true }`  |
| `PUT /api/tenant/ai-authoring` | `{ "on": false }` | `204`                        |

- **The order of the checks.** A request is checked in this order: a signed-in user (`401`, which also covers a service
  account's bearer token), `Users:AdministratorRole` (`403`), a tenant with a row in the tenant directory that is not a
  preview tenant (`404`), and for `PUT` the body (`400`). It checks no quota or realm sync.
- **Read-only.** A [read-only tenant](subscriptions.md#the-read-only-tenant) refuses `PUT`.
- **Stored in the directory.** The setting is a tenant setting in the tenant directory. Each change raises the tenant's
  version, and hosts load it at their next refresh. A preview tenant follows its main tenant's setting.
- **Off.** A send of an [authoring request](authoring-requests.md#routes) answers `403` before the application is
  looked up. `studioAi` is false for every person, so Studio hides the request panel. Requests already sent go on until
  they end, and the other authoring request routes stay open.
- **On**. An author who has a usable AI connection can send requests, see
  [a person's own key](model-bindings.md#a-persons-own-key).
- **Outside clients.** The setting does not change outside MCP clients. They keep their own switch, see
  [outside MCP clients](#outside-mcp-clients).
- **Audit.** Each accepted `PUT` writes a `tenant ai-authoring set` platform audit record with `aiAuthoring` in
  `changed`. It writes one also when the value is unchanged, see
  [when a record is written](tenant-setting-commands.md#when-a-record-is-written).

### Outside MCP clients

An administrator reads and replaces the tenant's switch for outside MCP clients, the settings `Ai:OutsideClients`,
`Ai:AllowedClients` and `Ai:ClientDocumentDomains`, see [client registration](mcp-server.md#client-registration) for what each mode means, and reads the
outside clients that people consented to, and revokes everyone's consent to one outside client. The routes answer to an administrator with a browser session only, as the
command routes do.
The users page's [Connected apps](platform-pages.md#connected-apps) reads and replaces the three values through the
switch routes, and lists and revokes the consents through the connected apps routes.

| Route                             | Body                                                                   | Answer                                                                            |
| --------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /api/tenant/outside-clients` | None                                                                   | `200` with `{ "outsideClients": "allowList", "allowedClients": ["<client id>"], "clientDocumentDomains": ["<domain>"] }` |
| `PUT /api/tenant/outside-clients` | `{ "outsideClients": "allowList", "allowedClients": ["<client id>"], "clientDocumentDomains": ["<domain>"] }` | `204`                                                                             |
| `GET /api/tenant/connected-apps`  | None                                                                   | `200` with `{ "items": [{ "clientId", "name", "lastUsedAt", "people": [{ "userId", "displayName", "email", "consentedAt" }], "updatedAt", "updatedBy": { "id", "name" } }] }` |
| `POST /api/tenant/connected-apps/{clientId}/revoke` | None                                                               | `204`                                                                             |

- **Updated and Updated by**. Each client's `updatedAt` is the newest `consentedAt` of its people,
  and `updatedBy` is `{ id, name }` of that person, from `userId` and `displayName`. The connected apps answer carries
  both with each item.
- **The order of the checks.** A request is checked in this order: a signed-in user (`401`),
  `Users:AdministratorRole` (`403`), then a tenant with a row in the tenant directory that is not a preview tenant and has
  realm details (`404`), and for `PUT` the body (`400`). The routes work on any host whose tenant has such a row, and the
  check runs before the body is read. For the connected apps routes the `404` also covers a tenant with no users client,
  and for the revoke, after that, a client id that is not an outside client of the realm.
- **Replace.** `PUT` replaces the three values. `outsideClients` is exactly `all`, `allowList` or `none`. A missing
  `allowedClients` means an empty list, and the client ids are trimmed and made unique. The list is stored under every
  mode, and the realm reads it only under `allowList`. A missing `clientDocumentDomains` also means an empty list. Each
  domain is trimmed, lower-cased and made unique, and is stored under every mode. A domain is an exact DNS name of at
  least two labels, such as `apps.example.com`, and the rule is the one that checks a tenant's own
  [host](cells.md#hosts-and-certificates). `localhost` and every name that ends in `.localhost` are refused too. Each `PUT` writes
  the domains into the realm's metadata document policy, which is on only under `all`, see
  [client registration](mcp-server.md#client-registration). A realm made before that policy existed has none and is skipped
  until `tenant create` or `tenant restore` runs for it again. A body that is missing or malformed, a
  mode that is not one of the three, a blank client id, and a domain that is blank, an IP address, a name of one label, a
  loopback name, or has a scheme, a port, a path or a wildcard answer `400` with a fixed title, and store nothing, write
  no record and send nothing to the realm.
- **Read.** `GET` answers the stored mode and both lists.
- **Connected apps.** `GET /api/tenant/connected-apps` lists each outside client that at least one person consented to,
  never one of Keycloak's own clients or a confidential client, whichever consents they hold. A person counts only
  when Keycloak gives a creation time for the consent, because Keycloak also lists a client that holds only an offline
  token. `name` is the client's name in Keycloak, or `null` when it has none. `lastUsedAt` is the client's `last_used_at`
  in [`axis.mcp_clients`](storage.md#system-tables), or `null` when the client was never used. The clients are in ordinal
  `clientId` order, and each client's people are in order of `consentedAt`, oldest first, then `userId`. A realm with
  no outside client answers an empty list. The route reads the users of the realm one by one, so a tenant with
  many users answers slowly. It does not read whether a consent was revoked. When the identity provider fails, the route
  answers `502` with a fixed title.
- **Revoke.** `POST /api/tenant/connected-apps/{clientId}/revoke` removes every person's consent to the outside client
  and stops the tokens it holds, see [revoked consent](mcp-server.md#sign-in). It reads the people who consent to the
  client, then sets `revoked_at` of the client in [`axis.mcp_clients`](storage.md#system-tables) and writes the tenant
  audit record in one transaction, and then deletes each consent at the identity provider. An access token that the client
  got before gets `401` on `/mcp`, and its refresh token is refused. A token issued after a person consents again works.
  `axis-agent`, one of Keycloak's own clients, a confidential client and an id the realm does not know answer `404` and
  write nothing. A client that nobody consents to is still revoked: the record lists no people. When the identity
  provider fails, the route answers `502` with a fixed title and the stored revoke and its record stay. Repeating the
  `POST` deletes the consents that are left and writes a new record that lists them. A consent that is already gone is
  not a failure. The route reads the users of the realm one by one, so a tenant with many users answers slowly.
- **Store, then the realm.** `PUT` stores the change and its record in one transaction and then brings the realm in step:
  it turns outside clients on or off and opens or closes registration. When the identity provider fails, the route answers
  `502` with a fixed title and the stored change and its record stay. Repeating the `PUT` applies it. Two `PUT` requests
  at the same moment can leave the realm matching the earlier one until the next `PUT`.
- **Audit.** Each accepted `PUT` writes one platform audit record, also when the values are unchanged, and the record
  holds no client id and no domain, see [when a record is written](tenant-setting-commands.md#when-a-record-is-written). The change does
  not need a recent sign-in, and the storage quota never refuses it. A revoke writes the tenant audit record
  `mcp.consentRevoked`, see [audit](#audit), and, after the consents are deleted, the platform record
  `tenant connected-app revoke`, which names `consent` and holds no client id. The storage quota never refuses a revoke,
  see [refusals](tenant-quotas.md#refusals).

### Application packages

An administrator turns on the tenant's [application packages](package-runners.md#an-applications-packages)
and reads whether they are on. The one switch governs both kinds of package, those that Axis runs and the
[customer-hosted](package-runners.md#customer-hosted-runners) ones. The routes answer to an administrator with a browser session only, as the
command routes do.

| Route                                              | Body              | Answer                    |
| -------------------------------------------------- | ----------------- | ------------------------- |
| `GET /api/tenant/application-packages` | None              | `200` with `{ "on": false }` |
| `PUT /api/tenant/application-packages` | `{ "on": true }`  | `204`                     |

- **The order of the checks.** A request is checked in this order: a signed-in user (`401`),
  `Users:AdministratorRole` (`403`), then a tenant with a row in the tenant directory that is not a preview
  tenant (`404`), and for `PUT` the body (`400`). With `Extensions:ApplicationPackages` off, the switch
  allows only customer-hosted packages, see [an application's packages](package-runners.md#an-applications-packages).
- **The quota.** While `packageCpuSecondsPerDay` is 0, a `PUT` that turns packages on answers the quota's
  `403`, see [package run time a day](tenant-quotas.md#package-run-time-a-day).
- **Off by default.** A tenant has packages off until an administrator turns them on.
- **Stored in the directory.** The switch is a tenant setting in the tenant directory, so each change
  raises the tenant's version and every host loads it at its next refresh.
- **Audit.** Each accepted `PUT` writes a platform audit record, see
  [when a record is written](tenant-setting-commands.md#when-a-record-is-written).
- **Turning it off.** It refuses writes to a package's files and publishes of an application that holds a
  package, see [packages in Studio](studio-packages.md#the-authoring-api). Active releases keep running
  their packages, so running work does not fail half-way. The operator can still stop the calls with the
  quota.

### Package runners

An administrator creates a [customer-hosted runner](package-runners.md#customer-hosted-runners), sees the
runners of the tenant and revokes one. The routes answer to an administrator with a browser session only, as the
command routes do.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/tenant/package-runners` | None | `200` with `{ "items": [{ "id", "name", "clientId", "packages": [{ "id", "version" }], "lastCallAt", "createdAt", "updatedAt", "updatedBy": { "id", "name" } }] }`. A revoked runner is not listed |
| `POST /api/tenant/package-runners` | `{ "name": "..." }` | `201` with `{ "id", "clientId", "clientSecret" }` |
| `POST /api/tenant/package-runners/{id}/revoke` | None | `204` |

- **The order of the checks.** A request is checked in this order: a signed-in user (`401`),
  `Users:AdministratorRole` (`403`), then a tenant with a row in the tenant directory that is not a preview tenant
  and has a users client (`404`), and for `POST` the body (`400`). A create also needs a sign-in at the identity
  provider in the last 5 minutes (`403`), as giving a platform role does.
- **The name.** The server trims the name, which must then be 1 to 100 characters. A blank name answers `400`.
- **Create.** The server creates the runner's client through the realm's activation client, `axis-activation`, which
  has rights over the realm's clients, then stores the runner and its audit record in one transaction. A tenant whose
  realm Axis does not keep answers `404`. When the identity provider fails, the route answers `502` and stores
  nothing.
- **The secret.** The secret is in the answer of the create only. Axis does not store it, and no route answers it
  again.
- **Revoke.** The server stores `revoked_at` and the audit record, then deletes the client. An unknown id answers
  `404`. When the identity provider fails, the route answers `502`, the stored revoke stays, and repeating the
  revoke deletes the client. A repeat keeps the first revoke time and writes no second record.
- **The runner's requests.** From the stored revoke on, the runner's requests answer `401`, see
  [customer-hosted runners](package-runners.md#customer-hosted-runners).
- **Last call.** `lastCallAt` is the time of the runner's last take of a call. It is `null` before the first.
- **Updated and Updated by**. The list also answers `updatedAt` and `updatedBy`. Creating a runner and revoking one
  set both to the administrator, with `updatedBy` as `{ id, name }`, the name from the administrator's profile. Every
  accepted package registration sets them to the runner's client, as `{ id: clientId, name: null }`, even when no
  package is new. A runner stored before the columns existed answers `null` for both until its next change. A revoked
  runner is not listed, so its revoke change is stored and never shown.
- **Audit.** A create and a revoke each write an audit record, see [audit](#audit).

## Accounts

Every realm that `tenant create` makes holds the account rules below: an invitation, a second step, passwords, failed
sign-ins, the reset link and no self-registration. A second run of the command brings an existing realm in step. The
development `axis` realm asks its development users for a code, because each one has an authenticator, and it keeps
Keycloak's other defaults.

- **Invitation.** An administrator invites a person by email and display name, and may give roles at once. The realm
  creates the account as `invited` and sends an email through the tenant's
  [mail settings](tenant-setting-commands.md#mail-settings), with a link that lasts 72 hours. Following it, the person
  sets a password and adds an authenticator app, and the account becomes `active` after the first sign-in. The routes
  are in [command routes](#command-routes).
- **Resending an invitation.** The identity provider cannot revoke a link it issued, so a resend deletes the realm user
  and creates it again with a new id, which ends the old link. The given roles move to the new id. If the resend stops
  between the delete and the create, the person has no account and the administrator invites them again.
- **Username.** An account's username is its email, and it signs in with its email. The realm allows two users to share
  an email, because a person who signs in through two brokered providers becomes two users, and Keycloak then looks
  accounts up by username only. The sign-in form asks for a "Username". A brokered user's username is the provider's
  alias, a dot and the subject, see [users](identity-provider.md#users).
- **No self-registration.** The realm shows no registration link, and nobody creates an account without an invitation.
- **A second step.** Every sign-in with an account asks for a 6-digit code from the authenticator app, and an account
  with no authenticator yet must add one before it gets in. The realm requires the OTP form of its browser flow. A
  person who signs in through a brokered provider follows that provider's MFA policy instead.
- **Passwords.** A password has at least 12 and at most 128 characters, with no rules on which characters, and is not
  on the realm's list of breached passwords, a file that the identity provider holds, see
  [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step).
- **Password reset.** "Forgot password?" sends a link by email that lasts 30 minutes. The 30 minutes apply to every
  link that a person requests, and the password reset is the only such link. The realm sends it through the tenant's
  [mail settings](tenant-setting-commands.md#mail-settings), or through the host's `Email` settings when the tenant has
  none, see [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step). With no mail settings at all, a
  reset request sends nothing.
- **Failed sign-ins.** After 5 failed sign-ins in a row the account waits before the next try, starting at 1 minute and
  growing by 1 minute with each further 5 failures, up to 15 minutes. This is Keycloak's own temporary lockout, which
  cannot double the wait. The sign-in page shows the same message whether the account is locked, the password is wrong
  or the account does not exist.
- **Reset authenticator.** A reset removes the account's authenticator, so its next sign-in asks the person to add one
  again, and ends the person's sessions. A user of a brokered provider has no authenticator in the realm, so the reset
  does not apply to it.
- **Self-service.** A person changes their own password and adds or removes their own authenticators on Axis's
  [account page](platform-pages.md#account-page), in place of Keycloak's account console. A user of a brokered provider
  has neither in the realm, so the page offers neither.
- **Terms.** When the tenant sets terms, a person accepts them after the first sign-in and again on each new version,
  see [accepting the terms](legal.md#accepting-the-terms).

## Disabled users

An administrator disables a person to stop their access at once, and enables them to give it back.

- **Disable.** Disabling a person, an account or a user of a brokered provider, first stops each of their open authoring
  requests, see [disabled authors](authoring-requests.md#states). It then stops every sign-in of theirs to the tenant and
  ends their Axis sessions and their realm sessions at once. When the engine cannot be reached, the route answers `503`
  and changes nothing else: the person stays enabled and keeps their sessions, the route writes no audit record, and the
  administrator can run disable again from the page.
- **Enable.** Enabling them lets them sign in again. Their roles stay as they were.

## Roles

An administrator gives two kinds of roles: the roles that an application declares, and the platform roles. Axis
stores both and applies them at the person's next request.

- **Application roles.** An administrator gives a person a role that an application's active release declares. Given
  roles add to the roles that the provider's `roles` mapping gives, see [users](identity-provider.md#users).
- **Platform roles.** An administrator gives the author, publisher, developer, operator and administrator roles. A row
  holds the kind, such as `operator`. Each request maps the kind to the value of `Studio:AuthorRole`,
  `Studio:PublisherRole`, `Studio:DeveloperRole`, `Console:OperatorRole` or `Users:AdministratorRole`, and the name joins the roles from sign-in. A kind whose setting
  has no value gives nothing.
- **Developers write packages.** With the author role, the developer role allows writing an
  application's packages in a tenant that turned them on, see [application packages](#application-packages). A
  publisher needs no developer role.
- **Stored by Axis.** Given roles are rows of the tenant database, each with the user, the application or the platform,
  and the role, so the realm holds no Axis role. A row for a role that the active release does not declare stays and
  gives nothing, and the page marks it.
- **At the next request.** A session reads the person's given roles at every request, in the statement that moves its
  last request time, and keeps them for that request only. A change applies at the person's next request, on every
  replica, and the person does not sign in again.
- **On a preview tenant.** The preview has no users page and its own table stays empty. A session on it reads the given
  roles, application and platform, of its main tenant at every request, from the main tenant's database. Removing a
  role on the main tenant takes it away on the preview at the person's next request. When the main tenant is not
  served, the session reads none.

## The first administrator

A new tenant gets its first administrator from `tenant create --administrator <email>`, see
[tenant create](administration.md#tenant-create), because nobody holds the role to invite one from the users page.

- **The step.** The command's `administrator` step creates the invited account in the tenant's realm and gives it the
  `administrator` platform role. It then has the realm email the invitation link, as the invite route does, and sets
  the tenant `active`.
- **The records.** The tenant database gets one `user.invited` record and one `user.roleGiven` record for the platform
  role. Their actor is the command, `tenant create`, and has no display name. The account has no display name either,
  so the users list shows its email. No record holds the link.
- **The link.** The emailed link names no address to return to. The person sets a password and an authenticator, and
  then signs in on one of the tenant's hosts.
- **A rerun.** A rerun after a failed invitation finds the account by its email, so there is never a second account or
  a second `user.invited` record. It gives the role and writes the records only when the first run did not. It sends
  the email again only when the account has no password yet.
- **Through a brokered provider.** A tenant whose platform sign-in uses a brokered provider can instead give the role
  through that provider's claims, see [platform sign-in](identity-provider.md#platform-sign-in).

## Rights of the server

The server reads and changes the realm's users through the realm's users client, `axis-users`, and has rights over
nothing else in the realm but its groups.

- **Its rights.** The client holds `view-users` and `query-users` to read the realm's users, and `manage-users`,
  which disable, enable and reset an authenticator need, see [tenant realm](host-settings.md#tenant-realm). It
  also holds `query-groups`, so that the realm export of a [tenant backup](tenant-backup-and-restore.md) can read
  the realm's groups.
- **Its limits.** The client has rights over the realm's users and groups only. It cannot change the realm's providers, clients or
  settings. Its secret is stored encrypted in the tenant directory, see
  [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step).

## A person's secrets and AI connections

A person keeps secrets and AI connections of their own, and the account page's [Secrets](platform-pages.md#secrets) and
[AI](platform-pages.md#ai) tabs use these routes. A secret is a named, write-only value, and an AI connection names the
provider, the endpoint and the secret that a person's AI requests run on, see
[a person's own key](model-bindings.md#a-persons-own-key).

| Route | What it does |
| ----- | ------------ |
| `GET /api/me/secrets` | Lists the signed-in person's secrets, with no part of any value |
| `POST /api/me/secrets` | Adds a secret from a value sealed in the browser |
| `PUT /api/me/secrets/{name}` | Replaces a secret's value |
| `DELETE /api/me/secrets/{name}` | Removes a secret and its value |
| `GET /api/me/ai-connections` | Lists the signed-in person's AI connections |
| `POST /api/me/ai-connections` | Adds an AI connection |
| `PUT /api/me/ai-connections/{id}` | Replaces an AI connection's settings |
| `DELETE /api/me/ai-connections/{id}` | Removes an AI connection and leaves its secret |

- **Own rows only.** Each route answers to a browser session only and acts on the signed-in person's rows alone, as
  `GET /api/me/authenticators` does. A request with no session, or with a bearer token, answers `401`. No route names
  another person.
- **Own connections only.** A connection id that is not the person's own answers `404`, like an unknown one. A `PUT`
  or `DELETE` of another person's connection changes nothing.
- **Tenants.** The secret and connection routes answer `404` on a preview tenant and on a tenant with no directory row,
  because the rows are stored against the directory row and a preview tenant is a short-lived copy that keeps none. A
  tenant's secrets and connections go with its directory row.
- **List secrets.** `GET /api/me/secrets` answers `{ "secrets": [{ "name", "updatedAt", "lastUsedAt" }] }`, sorted by
  `name`. `lastUsedAt` is the last time the agent host read the secret for a request, and `null` when it never did. No route answers any part of a value, see
  [key policy](keys-and-data-protection.md#key-policy).
- **Names.** A name matches `/^[A-Za-z][A-Za-z0-9_]*$/` and is kept in upper case, so names are unique without regard
  to case. A name that does not match answers `400`.
- **Add a secret.** `POST /api/me/secrets` takes `{ "name", "sealedValue" }`. The browser seals the value with HPKE,
  RFC 9180, to the agent host's public key from `GET /api/agent-host/key`, as
  [D149](../decisions/d149-a-persons-secrets-are-sealed-for-the-host-that-uses-them-and-every-secret-rests-on-a-key-service.md)
  agrees, so the server cannot open it. The browser seals the UTF-8 value as it was typed, with the info
  `axis person secret v1` and the associated data `<person id>`, a zero byte, then the name in upper case as UTF-8. The
  person id is the `id` of `GET /api/me`. The agent host opens the value with the same info and associated data. It
  answers `201` with a `Location` of `/api/me/secrets/{name}` and no body, or `409` when the person already has a
  secret of that name.
- **The sealed value.** `sealedValue` is the sealed bytes as base64url without padding. Decoded, it is 82 to
  8192 bytes and starts with `0x04`, the first byte of the encapsulated key, and anything else answers `400`. The
  server cannot open the value, so it checks only this shape. A message never repeats the value.
- **Replace and remove a secret.** `PUT /api/me/secrets/{name}` takes `{ "sealedValue" }`, sealed as
  for an added secret, and answers `204`. It makes a new data key and destroys the old value's data key, as D149
  agrees. `DELETE /api/me/secrets/{name}` removes the
  sealed value, destroys its data key and answers `204`. Both answer `404` when the person has no secret of that name,
  and so for another person's name. A secret that an AI connection names can be removed.
- **Audit of secrets.** Adding, replacing and removing a secret each write an audit record, see [audit](#audit), which
  holds the name and no value.
- **List connections.** `GET /api/me/ai-connections` answers `{ "connections": [{ "id", "name", "provider",
  "endpoint", "secretName", "updatedAt", "lastUsedAt" }] }`, sorted by `name` without regard to case. `endpoint`,
  `secretName` are `null` when unset. `lastUsedAt` is the last time the agent host read the connection for a request, and `null` when it never did.
- **Add and replace a connection.** `POST /api/me/ai-connections` and `PUT /api/me/ai-connections/{id}` take
  `{ "name", "provider", "endpoint", "secretName" }`. The checks run in this order, and a failed one answers `400`: a
  body that is JSON, a `name` that is not empty once trimmed, a `provider` that is `anthropic` or `openai-compatible`,
  the kinds of a [binding](model-bindings.md#bindings), an `endpoint` that is empty or an absolute `http` or `https`
  address, and a `secretName` that is empty or matches the pattern of a secret's name. An empty `endpoint` or
  `secretName` is stored as `null`. `POST` answers `201` with a `Location` of `/api/me/ai-connections/{id}` and no body.
  `PUT` answers `204`, or `404` when the connection is unknown. Both answer `409` when the person already has another
  connection of that name.
- **Names of connections.** A connection's name is trimmed and keeps the case it was typed in, and names are unique
  for a person without regard to case. Another person may use the same name.
- **The secret of a connection.** `secretName` follows the pattern of a secret's name and is kept in upper case. It
  need not name a secret that exists now, because removing a secret is never blocked, so a connection can name a
  removed secret. The [AI](platform-pages.md#ai) tab marks that with a Missing tag.
- **Remove a connection.** `DELETE /api/me/ai-connections/{id}` answers `204`, or `404` when the connection is unknown.
  It leaves the secret the connection named.
- **No audit of connections.** A connection holds no secret value, so adding, replacing and removing a connection write
  no audit record, see [audit](#audit).

## Absences

_(planned for M43)_

A person says when they are away, and which delegate takes their open tasks meanwhile. An absence covers every
application in the tenant, and every process, so no process needs a step for it.

| Route | What it does |
| ----- | ------------ |
| `GET /api/me/absence` _(planned for M43)_ | Reads the signed-in person's absence |
| `PUT /api/me/absence` _(planned for M43)_ | Sets the absence, replacing the one there is |
| `DELETE /api/me/absence` _(planned for M43)_ | Ends the absence |

- **Own absence only.** The routes read and write the signed-in person's absence. No route names another
  person, so nobody sets, reads or ends someone else's.
- **One absence.** A person has at most one absence. `PUT` replaces it, and `DELETE` ends it.
- **The body.** `PUT` takes `from` and `until`, which are instants such as `2026-12-20T00:00:00Z`, and
  `delegate`, the user id of another person in the tenant. The account page sends the start of the first day and
  the end of the last day in the browser's time zone, see [absence](platform-pages.md#absence).
- **Answers.** `GET` answers `200` with the absence, or `204` when there is none. Writes need the
  [CSRF header](record-api.md#create-update-and-delete).
- **Refusals.** A `400` is keyed `/delegate` when the delegate has no profile, or is the person themselves. It is
  keyed `/until` when `until` is not after `from`, or lies in the past.
- **Moving tasks.** When `from` comes, the worker moves each open user task of the person to the delegate, with
  `onBehalfOf` set to the person. A role task the person claimed is released.
- **New tasks.** Until `until`, a task that would go to the person goes to the delegate.
- **Excluded delegates.** A task whose delegate is excluded from it stays with the absent person. An excluded
  person is never made a delegate, see [who may act](task-api.md#who-may-act).
- **The delegate's absence.** The delegate's own absence is not followed. A task moves once, to the delegate.
- **After the absence.** Tasks that moved stay with the delegate after `until`.
- **Storage.** Each absence is a row of `axis.absences` in the tenant database.
- **Audit.** `absence.set` has the person as actor, with details `from`, `until` and `delegate`, all `null` on
  `DELETE`. Each task that moves writes `task.delegated`, with the actor `system` and details `taskId`, `from`
  (the absent person) and `to` (the delegate).

## Audit

Each command writes one audit record in the tenant database, with the administrator as actor, except a person's own secret actions, which have the person as actor. A user command also names the user it acts on.

| Action                    | Command                                                                          |
| ------------------------- | -------------------------------------------------------------------------------- |
| `user.invited`            | Invite, and `tenant create --administrator`                                      |
| `user.invitationResent`   | Resend an invitation                                                             |
| `user.disabled`           | Disable                                                                          |
| `user.enabled`            | Enable                                                                           |
| `user.authenticatorReset` | Reset an authenticator                                                           |
| `user.roleGiven`          | Give a role, each role given at invite time, and `tenant create --administrator` |
| `user.roleRemoved`        | Remove a role                                                                    |
| `mcp.consentRevoked`      | Revoke an outside MCP client's consent, see [outside MCP clients](#outside-mcp-clients) |
| `packageRunner.created` | Create a package runner, see [package runners](#package-runners) |
| `packageRunner.revoked` | Revoke a package runner |
| `secret.added` | A person adds a secret, see [a person's secrets](#a-persons-secrets-and-ai-connections) |
| `secret.changed` | A person replaces a secret's value |
| `secret.removed` | A person removes a secret |

- **Details.** `details` holds `userId` and, for an invitation, `email`. A resend writes the new user id in `userId`
  and the old one in `previousUserId`, because the id changes.
- **Consent revocation.** `details` of `mcp.consentRevoked` holds `clientId` and `userIds`, the people whose consent the
  identity provider listed just before the revoke, in ordinal order. The list is empty when nobody consented.
- **Package runner records.** `details` of `packageRunner.created` and `packageRunner.revoked` holds the runner's id
  and client id, and never the secret.
- **Secret records.** `details` of `secret.added`, `secret.changed` and `secret.removed` holds `{ name }`, the name in
  upper case, and never any part of the value. The person is the actor. The record commits before the secret's rows
  do, so a failure can leave a record without a change but never a change without a record.
- **Role records.** A role record names the application in its application id, or, for a platform role, has no
  application and says `platform: true` in its details. Its details hold the role, the kind for a platform role.
- **Not a change.** Giving a role the person holds, or removing one they do not hold, writes no record.
- **The actor of `tenant create`.** The records of `tenant create --administrator` have the command as actor.
- **Never in a record.** No record holds a password, a code or an invitation link.
