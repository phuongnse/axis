# Development services

This page says what runs next to the code on a development machine: the Docker Compose stack, the
database roles and the Keycloak realms with their users. How to run Axis and its scripts is in
[development](development.md).

## Docker Compose

Docker Compose runs the whole stack from source, with nothing but Docker installed. Run
`docker compose up --build`. It starts:

| Service                                                               | Address               | Port setting             |
| --------------------------------------------------------------------- | --------------------- | ------------------------ |
| The server, with the four samples                                     | http://localhost:5206 | `AXIS_SERVER_PORT`       |
| PostgreSQL                                                            | `localhost:5432`      | `AXIS_POSTGRES_PORT`     |
| Keycloak, with the [development realms](#development-realm-and-users) | http://localhost:8080 | `AXIS_KEYCLOAK_PORT`     |
| The purchasing system stub                                            | http://localhost:5207 | `AXIS_PURCHASING_PORT`   |
| Mailpit, SMTP                                                         | `localhost:1025`      | `AXIS_MAILPIT_SMTP_PORT` |
| Mailpit, web page                                                     | http://localhost:8025 | `AXIS_MAILPIT_WEB_PORT`  |
| The worker                                                            | none                  |                          |
| The agent host                                                        | none                  |                          |
| The publisher                                                         | none                  |                          |
| The Node.js package host                                              | none                  |                          |
| NexKit's engine                                                       | none                  |                          |

All six ports are published on `127.0.0.1` only. The Keycloak admin console login is `admin` /
`admin`.

- **The samples.** The server activates the purchase request, leave request, service desk and asset
  management samples. The images hold the built-in `organization` and `approvals` modules and the
  `department-budgets` sample module in `/modules`. The server sets `Templates:Path` to `/templates`,
  which holds the built-in `approvals` application.
- **Mailpit** is a local mail server that keeps every email, and its web page shows them. The worker
  sends the emails of `notify` steps there: Compose sets `Email__Smtp__Host` to `mailpit`,
  `Email__Smtp__Port` to 1025, `Email__Smtp__UseTls` to `false` and `Email__From` to `axis@localhost`
  on the worker. Only the Development environment, which Compose and `scripts/dev.sh` run, sends email
  with `Email__Smtp__UseTls` off, see [mail settings](reference/notifications.md#mail-settings).
- **The purchasing system stub,** in `tests/Axis.PurchasingStub`, stands in for the purchasing system
  that the purchase request sample calls when a request is approved, see
  [purchasing system stub](testing.md#purchasing-system-stub).
- **The publisher,** `axis-admin publisher`, runs Studio's publish requests, see
  [publisher](reference/publisher.md#publisher). It serves the tenants `default` and
  `default-preview`, so it runs preview requests too. It has no port and no health check, and writes
  `default ready` and `default-preview ready` once the server has migrated each tenant database.
- **The Node.js package host,** `package-host-node`, runs host mode of `Axis.PackageHost` from the `package-host-node-dev`
  stage of the `Dockerfile`. The image holds the sample extension packages in `/extensions`, including
  `payment-terms` with its library, and the Node.js runner. The host listens on port 5310 of its container.
  The runner protocol has no authentication, so the host sits only on the internal network `runners`, which
  the worker shares, and publishes no port. The worker sets `Extensions__Runners__Node` to
  `package-host-node:5310`, see [package runners](reference/package-runners.md#package-runners). The
  purchase request approval calls `payment-terms` in its `assignPaymentDueDate` step.
- **NexKit's engine,** `engine`, runs NexKit's pinned image `ghcr.io/phuongnse/nexkit-engine` as `nexkit-engine serve` on port 8080 of its container.
  It sits only on the internal network `engine`, which the server and the agent host share, and publishes no port.
  Studio's routes call it. Under `scripts/dev.sh` the file `compose.dev.yaml` also publishes it on `127.0.0.1:5210`, see
  [the local stack](dev-script.md#what-it-starts).
  See [installation on premises](reference/installation-on-premises.md#on-premises).
- **Health.** `docker compose ps` shows the worker healthy once its `/health/ready` passes, and
  `docker compose up --wait` waits for that. The server has 5 minutes and the worker 6 minutes to
  become healthy before `docker compose up --wait` fails. The worker's health address
  `http://127.0.0.1:5208` stays inside its container.
- **Logs.** `docker compose logs server` shows the activation diagnostics, `docker compose logs worker`
  the worker output, `docker compose logs publisher` the publisher output and
  `docker compose logs package-host-node` the package host output.
- **Studio's new applications** go to `artifacts/studio-apps`, which the checkout mounts at
  `/studio-apps`. Set `AXIS_STUDIO_APPS_DIR` to move that folder. On Linux the server runs as UID 1654,
  so create the folder first and make it writable by that UID, because Docker creates a missing folder
  as root.
- **No sign-in.** The server in its container cannot reach Keycloak at the address the browser uses,
  so a sign-in under Compose cannot complete. The site endpoints, the record API and the data source
  endpoint need a session, so under Compose they answer `401`, and an application page shows the
  sign-in prompt. Compose sets the `axis-activation` secret blank, so its server skips the realm
  update at activation. Use `scripts/dev.sh` to sign in.
- **A volume from an older checkout.** PostgreSQL runs `samples/postgres/init-roles.sql` only on an
  empty volume, and the server activates the samples over the data the volume holds. A volume made
  before a database or role of [database roles](#database-roles) existed lacks it: without
  `axis_preview` the server stops at start, and without `axis_scenario` Studio cannot run test
  scenarios. A volume that holds data a changed sample cannot activate over, such as budgets with no
  status or departments of a module the sample does not declare, makes activation fail. Run
  `docker compose down -v` once in each case. That deletes the volume's data.

## Database roles

The development stacks and the tests use the same database roles, so the runtime role never holds
schema rights there either. The integration test fixtures create two roles, `axis_schema` and
`axis_runtime`, with the development password `axis`. They own each test database with `axis_schema`,
run servers and workers as `axis_runtime`, and run startup activation as `axis_schema`. Docker
Compose, `scripts/dev.sh` and `scripts/e2e.sh` do the same.

PostgreSQL loads `samples/postgres/init-roles.sql` on its first start. It creates:

| Role or database                              | What it is for                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `axis_schema`                                 | Owns the tenant database. The server uses it for `SchemaConnectionString` and `ConnectionStrings:PlatformSchema`                             |
| `axis_runtime`                                | Every other connection string of the server, and the worker's only one. The worker gets no `SchemaConnectionString`                          |
| `axis_preview`                                | The database of the preview tenant `default-preview`                                                                                         |
| `axis_preview_schema`, `axis_preview_runtime` | The same two parts for `default-preview`                                                                                                     |
| `axis_scenario`                               | A role with `CREATEDB` that owns no database. The publisher gets it as `Scenarios__ServerConnectionString`, so Studio can run test scenarios |

Every role has the development password `axis`. `axis` stays the bootstrap superuser, for setup and
health checks only. Studio runs scenarios only when the server turns on `Studio:Tests`: E2E sets
`Studio__Tests=true`, and Compose and `scripts/dev.sh` use `appsettings.Development.json`. See
[database roles](reference/storage.md#database-roles) and
[running test scenarios from Studio](decisions/d55-running-test-scenarios-from-studio.md).

## Development realm and users

Docker Compose, `scripts/dev.sh` and `scripts/e2e.sh` start Keycloak with three realms from
`samples/keycloak`: `axis`, the development realm, `company`, which plays an organization's own
identity provider, and `axis-operators`, the operator realm of the cell console. The
[development users table](reference/security.md#development-users) lists each user of the `axis` and
`axis-operators` realms and the roles they hold.

A Keycloak container that already runs keeps its old realms, because the import skips a realm that
exists. Recreate it, with `docker compose rm -sf keycloak`, to get a change to any realm file.

### The axis realm

The `axis` realm is imported from `samples/keycloak/axis-realm.json`.

- **Users.** The realm holds the [development users](reference/security.md#development-users) except
  the operator realm's, with fixed ids that seed data and E2E journeys name.
- **Roles.** The roles are client roles of the confidential client `axis`. A client-role mapper writes
  them to the `roles` claim, so the claim holds only the sample roles.
- **Password and code.** The development password is `axis` for every user. After the password, the
  sign-in asks for a 6-digit code, as [D99](decisions/d99-axis-ships-its-own-identity-provider.md)
  requires of every account. Each user has a fixed secret in the realm file, the `secretData` value
  of the user's `otp` credential. It is Base32 and test data like the password. To get a code, add
  the secret to an authenticator app as a time-based account (SHA-1, 6 digits, 30 seconds), or run
  `oathtool --totp -b <secret>`. The realm accepts a code more than once, so tests can sign in the
  same user several times within 30 seconds. Service accounts need no code.
- **Theme.** The password, code, forgot-password and set-password pages are the Axis sign-in theme,
  built into `artifacts/keycloak-theme` and set as the realm's `loginTheme`. The realm allows "Forgot
  password?".
- **Email.** The realm sends its emails, such as a password reset link, to Mailpit, because
  `samples/keycloak/axis-realm.json` names `mailpit:1025`. Keycloak reaches Mailpit by the name
  `mailpit` on the Docker network: Compose has it already, and `scripts/e2e.sh` starts Mailpit and
  Keycloak on a network of their own.
- **The whole identity provider in the Axis theme.** Every page of the identity provider is the Axis
  theme, and the realm's `emailTheme` is `axis`, so its emails look the same. `scripts/dev.sh`, not the
  realm file, gives the `default` tenant the example legal links `https://example.com/privacy` and
  `https://example.com/terms` and the terms version `1`, see [legal](reference/legal.md#legal-settings).
  The realm sync then shows every link of the legal line and turns the terms step on, so each user gets
  the terms page at the next sign-in. E2E and Docker Compose set no legal links, so they sign in without
  the terms step.
- **The first login flow.** `scripts/dev.sh` and `scripts/e2e.sh` add the `axis first login` flow to
  the realm through the admin API, before the server starts. The realm sync names it on every brokered
  provider, see the [identity provider resource](reference/identity-provider.md#identity-provider-resource).
  Its only step is a required `idp-create-user-if-unique`, so a person who signs in through a brokered
  provider gets a new user and is never linked to an existing one. The flow is not in
  `axis-realm.json`, because a partial `authenticationFlows` import drops Keycloak's built-in flows. A
  Keycloak container that `scripts/dev.sh` reuses gets the flow on the next run, and a realm that has
  it is not changed. If an admin call fails, the script stops and names the step and the HTTP status.
  Docker Compose's own start does not add the flow.
- **An old realm** shows as a server that fails to start with a `401` at the activation token, which means
  the `axis-activation` client is missing, or a `404` at the company issuer's discovery document,
  which means the `company` realm is missing, or a users route that answers `502`, which means the
  `axis-users` client cannot change users.

The realm's clients:

| Client                | Secret                                   | What uses it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `axis`                | `axis-development-secret`                | The server's sign-in of people, as the `default` tenant's OIDC client in the Development and E2E settings. The sample roles are its client roles                                                                                                                                                                                                                                                                                                                                                             |
| `axis-activation`     | `axis-activation-development-secret`     | The server's startup activation. Its service account holds the `realm-management` roles that a tenant's realm grants the same client. The `default` tenant's realm details under `scripts/dev.sh` and E2E name the realm `axis` and this secret, so activation signs in as the client, adds the `site-` client of each sample site, creates the brokered provider `oidc-companyissuer` from the purchase request sample's `company` provider and lists it in the `site-purchasing` client's `axis.providers` |
| `axis-users`          | `axis-users-development-secret`          | The users page. Its service account holds `manage-users`, `view-users`, `query-users` and `query-groups`, as the client of a realm that `tenant create` makes does. Both it and `axis-activation` hold the default client scope `kc-admin-api`, which Keycloak's admin API asks of a token. The `default` tenant's `Oidc:UsersClientSecret` in the Development and E2E settings names this secret, so `GET /api/users` lists the realm's users through it, and the commands that invite, disable, enable and reset the authenticator of a user change them                                                                                           |
| `axis-mcp-test`       | `axis-mcp-test-development-secret`       | An integration test host only, for the [MCP server](reference/mcp-server.md). Its password grant gives the realm's users tokens with the audience `https://localhost/mcp`, so `McpServerTests` signs in as `author` and `requester` through it                                                                                                                                                                                                                                                               |
| `axis-mcp-other-test` | `axis-mcp-other-test-development-secret` | An integration test host only, a second client with the same audience as `axis-mcp-test`, so `McpRateLimitTests` signs in as a second client of one tenant                                                                                                                                                                                                                                                                                                                                                   |
| `axis-fapi`           | Development keys in `samples/keycloak`   | An integration test host only, for the `fapi2` sign-in profile, see [FAPI 2.0 profile](reference/fapi2-profile.md)                                                                                                                                                                                                                                                                                                                                                                                           |

The confidential clients `purchasing-system`, a [machine caller](reference/security.md#machine-callers),
and `reporting-system`, a [service account](reference/security.md#service-accounts), get tokens through
the client credentials grant.

### The company realm

The realm `company` (Example Company), from `samples/keycloak/company-realm.json`, plays an
organization's own identity provider, which the `axis` realm brokers to.

- It asks for no code at sign-in.
- Its confidential client `axis-broker` has the secret `axis-broker-development-secret`, a redirect to
  the `axis` realm's broker endpoint for `oidc-companyissuer`, and a `groups` claim of plain group
  names, such as `employees` rather than `/employees`.
- It holds the group `employees` and one person in it, `pat` (Pat Example, `pat@company.example`),
  with the password `axis`.
- In E2E, Keycloak listens on `AXIS_E2E_KEYCLOAK_PORT` (default 8180) inside and outside its
  container, so the `axis` realm reaches the `company` realm at the address the browser uses.
- **Its own look.** Its login theme `example-company`, in `samples/keycloak/themes`, looks like
  another company's sign-in on purpose, so a person sees that they left Axis. It extends Keycloak's own
  login theme and changes only its styles. `scripts/dev.sh` copies it beside the Axis theme. It is
  sample data and never ships. Docker Compose's own start and E2E do not copy it, so there the realm
  falls back to Keycloak's own sign-in page.

### The operator realm

The realm `axis-operators`, from `samples/keycloak/axis-operators-realm.json`, is the
[operator realm](reference/cell-console.md#sign-in) of a development cell.

- It holds the role `cell-operator` and one user with it, `cell-operator` (Cell Operator), with the
  password `axis` and the Base32 authenticator secret that the file holds. Specs read the secret with
  `totpSecret('cell-operator', 'axis-operators')` in `tests/e2e/totp.ts`.
- Its confidential client `axis-cell-console` has the secret `axis-cell-console-development-secret`
  and one redirect, `https://console.localhost/api/cell/auth/callback`.
- `CONFIGURE_TOTP` is a default required action, so an account made in the realm sets up an
  authenticator at its first sign-in. The browser flow keeps Keycloak's own, which asks for a code only
  from an account that has an authenticator.

### Deployment bindings of the default tenant

Development, Compose, `scripts/dev.sh` and E2E give the `default` tenant these bindings:

| Binding                                | Value                                                  | Read by                                                    |
| -------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------- |
| `CompanyIssuer`                        | The `company` realm's issuer URL                       | The purchase request sample's `company` provider           |
| `CompanyClientId`                      | `axis-broker`                                          | The same                                                   |
| `CompanyClientSecret`                  | `axis-broker-development-secret`                       | The same                                                   |
| `PurchasingSystemUrl`                  | The stub's base URL                                    | The purchase request sample's `PurchasingSystem` connector |
| `PurchasingSystemTokenUrl`             | The stub's `/oauth/token` route                        | The same                                                   |
| `PurchasingSystemClientId`             | `axis-purchasing`                                      | The same                                                   |
| `PurchasingSystemClientSecret`         | `axis-development-purchasing-secret`                   | The same                                                   |
| `PurchaseRequestApprovedWebhookUrl`    | The stub's `/webhooks/purchase-request-approved` route | The purchase request sample's approval webhook             |
| `PurchaseRequestApprovedWebhookSecret` | The stub's default webhook secret                      | The same                                                   |

### The samples and their users

Each sample uses development users of the `axis` realm, in a site of its own, and declares one
`accounts` identity provider in `identity-providers/accounts.json`, because a site needs one.

| Sample                                              | Site                | Users and roles                                                                                                                                                                                                                                                |
| --------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purchase requests, `samples/apps/purchase-requests` | `/purchasing`       | Declares `organization`, seeds the same employees and departments as leave requests, lets `operator` administer the organization and `department-manager` read it. A request goes to the head of its department. `operator` opens the Approvals inspector page |
| Leave requests, `samples/apps/leave-requests`       | `/leave`            | Reuses `employee` and `department-manager`. Declares `organization`, seeds an employee for each of its users and three departments headed by `finance-reviewer`, `manager` and `manager-2`, and sends a leave request to the head of its department            |
| Service desk, `samples/apps/service-desk`           | `/service-desk`     | Adds `agent` and two `service-desk-lead` users and gives an employee `requester`. `approver` stays in the realm for the service desk E2E, which assigns tickets to it                                                                                          |
| Asset management, `samples/apps/asset-management`   | `/asset-management` | Adds `asset-manager` and `auditor`, and uses `employee` as the holder of assets                                                                                                                                                                                |

- **Sign-in per site.** The purchase request sample also declares the `oidc` provider `company` in
  `identity-providers/company.json`, which brokers to the `company` realm through the
  `axis first login` flow, and its Purchasing site allows both `accounts` and `company`. The service
  desk's site allows only `accounts`. `tests/e2e/specs/site-sign-in-journey.spec.ts` covers three
  sign-ins: `pat` signs in to Purchasing through "Continue with Example Company", `agent` signs in to
  the Service desk with a password and a code, and a forced `kc_idp_hint=oidc-companyissuer` on a
  Service desk sign-in is refused with `/?signIn=failed`.
- **Department budgets.** `tests/e2e/specs/department-budgets-journey.spec.ts` signs in as `manager` to
  create and submit a budget, as `manager-2` to approve it, and as `employee` to be refused.
- **Platform roles.** The `administrator` user holds `tenant-administrator`, so it sees the users page in the
  shell, and the E2E shell journey uses it. The `platform-operator` user holds `platform-operator`, so
  it sees the [operator console](reference/operator-console.md) in the shell, and the E2E operator
  console journey uses it. The [users page](reference/user-administration.md) lists the development
  users, and the E2E users page journey uses it.
- **Studio.** The `author` role lets the authoring API list and read the resources of every sample
  under `samples/apps/` under `scripts/dev.sh`, and opens the Studio page at
  http://localhost:5173/studio. Studio saves into those committed folders, so
  `git checkout -- samples/apps` reverts an edit. The `publisher` role lets the authoring API publish,
  shows **Publish** on the Studio page and allows activating a release from the release history.
- **Signing in.** Under `scripts/dev.sh` and in the E2E run, the server signs people in through Keycloak at
  `/api/auth/sign-in`, and the session then answers `GET /api/me`. Opening the home page without a
  session starts sign-in at once, and the header offers sign-in on other pages and sign-out once
  signed in. See [sign-in and the session](reference/security.md#sign-in-and-the-session).

### Tenants made by a spec

A spec can make a tenant the way an operator does. `tests/e2e/admin-tool.ts` runs any `Axis.Admin`
command against the E2E stack. It turns `AXIS_E2E_ADMIN_DATABASE` and
`AXIS_E2E_IDENTITY_ADMIN_SECRET`, which `scripts/e2e.sh` gives only to Playwright, into the tool's own
settings, so the server and the worker never inherit them. The tool's realm emails, such as the first
administrator's invitation, go to the run's Mailpit. `tests/e2e/tenant-realm.ts` lists a realm's
clients, adds an account with a password and an authenticator to a tenant's realm, gives a user a realm role and
clears a user's required actions, through the `axis-admin` client.

The run's shared publisher reads the `Tenants` section, so it runs no provisioning jobs. A spec that queues
jobs, such as the cell console spec and the cell quota journey, starts its own publisher with `startPublisher` of the
same file, which reads the tenant directory with a cell's settings and runs the jobs. Both start it, with their server
and browser, through `startCell` of `tests/e2e/cell.ts`, see [the E2E stack](testing-e2e-stack.md#the-e2e-stack).
The four AI authoring specs, the Ask AI agent spec, the AI authoring journey spec, the AI authoring refusals spec and the AI
authoring own-key journey spec, each start a publisher too, with the server's Studio settings, for the scenarios of their
requests' checks, of their previews and of their accepts. The own-key journey's preview goes to its preview tenant,
`ai-own-key-preview`, which the publisher serves. A publisher claims the work of every directory tenant, so `startPublisher` holds a PostgreSQL advisory lock for the publisher's
whole life. The AI authoring specs' publishers take it alone, and the cell specs' publishers share it. All four AI authoring
specs also hold the AI authoring lock for their whole run, see [testing](testing-e2e-stack.md#the-e2e-stack).

The package run spec starts its own publisher too, with `Extensions:ApplicationPackages` on and its own Node.js package
host with a stub Trivy. That publisher takes the publishers' lock alone, see [the package run spec](testing-e2e-stack.md#the-e2e-stack).
