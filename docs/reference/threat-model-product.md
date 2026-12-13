# Threat model: the product

This page holds the threats to the product, part of the **P** scope of the [threat model](threat-model.md).
How its rows are found, rated and checked is in [threat model method](threat-model-method.md).

## The product

The product is the server, the worker, the SPA, tenants, Studio and authoring, the MCP server and the
agent host, extension packages, connectors, endpoints and webhooks, the identity provider Axis ships
and the personal data Axis holds. The overview shows how the parts connect, and each boundary below has its own table.
The identity provider and personal data boundaries are on [their own page](threat-model-identity-and-personal-data.md).

```mermaid
flowchart LR
    subgraph browser [Browser]
        Spa[SPA and Studio]
    end
    subgraph server [Server]
        Api[Server API]
    end
    subgraph tenantdb [Tenant database]
        TenantDb[(Tenant databases)]
    end
    subgraph worker [Worker]
        Steps[Process steps]
    end
    subgraph package [Extension package]
        Code[Custom code]
    end
    subgraph connector [Connector]
        External[External system]
    end
    subgraph idp [Identity provider]
        Idp[Axis identity provider]
    end
    Spa -->|session cookie| Api
    Api --> TenantDb
    Api -->|OIDC| Idp
    Steps --> TenantDb
    Steps --> Code
    Steps --> External
```

### Browser and server

The browser holds a session cookie that the server issues. The server checks each page and each write against that session.

```mermaid
flowchart LR
    subgraph browser [Browser]
        Page[SPA and Studio]
    end
    subgraph server [Server]
        Session[Session and CSRF check]
    end
    Page -->|session cookie and CSRF header| Session
    Session -->|secure cookie| Page
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | A stolen or fixed session cookie signs someone in as another user. | Browser and server | Spoofing | High | **Mitigated** | `SignInTests` (a copied cookie stops working after sign out, and a new sign-in ends the old session), `SessionCookieTests` (the host cookie is Secure, with path root and no domain). |
| P2 | A page on another site makes the signed-in user write data. | Browser and server | Tampering | High | **Mitigated** | `CsrfHeaderTests` (writes without the header get a 403 and change nothing). |
| P3 | A change is made and no record shows who made it. | Browser and server | Repudiation | Medium | **Mitigated** | `AuditRecordTests` (each create, update and delete adds one record with the signed-in user as actor). |
| P4 | Injected script or a framing page reads or changes the Axis pages. | Browser and server | Information disclosure | High | **Mitigated** | `SecurityHeadersTests` (every answer sends a Content Security Policy that forbids framing, and the nosniff header). |
| P5 | A sign-in sends the user on to an outside address. | Browser and server | Spoofing | Medium | **Mitigated** | `SignInEndpointTests` (a return address that is not a local path is a 400 problem). |
| P6 | A flood of sign-ins or writes slows the service for other users. | Browser and server | Denial of service | Medium | **Mitigated** | `RateLimitTests` (a user past the session limit is refused while other users still pass). |
| P7 | A user reads or changes a page or record without a grant. | Browser and server | Elevation of privilege | High | **Mitigated** | `RecordPolicyTests` (every route is a 401 without a session and a 403 without a grant), `AuthorizationRouteTests` (every route off the open list answers 401 or 403 with no session and no token), `PageAccessTests` (a department manager can read purchase requests but cannot submit them). |
| P8 | A session stays open past its time limit or after an admin ends it. | Browser and server | Elevation of privilege | Medium | **Mitigated** | `SessionLifetimeTests` (a session ends after an hour idle or eight hours after sign in), `AdminTenantSessionEndTests` (ending one person's sessions leaves other people signed in). |
| P100 | Crafted input to a parser, in a record body, an import file or an expression, crashes the parser or reaches SQL. | Browser and server | Tampering | High | **Mitigated** | `RecordBodyFuzzTests` (a body is accepted or refused with a 400 problem), `RecordImportFuzzTests` (any bytes give rows or refusals), `ExpressionFuzzTests` (no SQL the translator emits holds input text outside a parameter). |
| P113 | The public `/licences` page tells an attacker which package versions Axis runs, and so which known weaknesses to try. | Browser and server | Information disclosure | Low | **Mitigated** | `LicenceEndpointTests` (an anonymous caller gets a 401 problem, and only a signed-in caller gets the versions). The public `/licences.json` holds names and licences only. |
| P153 | A person without the `reassign` grant adds themselves or someone else to an open task for several people, to sway its outcome. | Browser and server | Elevation of privilege | High | **Mitigated** | _(planned for M38)_ The route needs the `reassign` grant on the task's process, answers a 403 without it, adds no task and writes `task.personAdded` with a reason. See [add a person](task-deadlines.md#add-a-person). |
| P154 | A user without the `cancel` grant, or who may not read the subject, cancels one path or one task to steer the outcome. | Browser and server | Elevation of privilege | High | **Mitigated** | _(planned for M38)_ The routes need the `cancel` grant, answer 403 without it and 404 for an unreadable subject, and write nothing. See [cancel one path or one task](process-operator-commands.md#cancel-one-path-or-one-task). |
| P155 | A path or task cancel leaves no record of who did it or why. | Browser and server | Repudiation | Medium | **Mitigated** | _(planned for M38)_ Each cancel writes its audit record, `process.pathCancelled` or `task.cancelled`, with the reason, and a history row. See [cancel one path or one task](process-operator-commands.md#cancel-one-path-or-one-task). |
| P164 | Another person reads, changes or deletes a person's form draft of a new record. | Browser and server | Information disclosure | High | **Mitigated** | _(planned for M42)_ The key of a draft is the signed-in person, the application and the form, and no route names a person. See [form drafts](record-form-state.md#form-drafts). |
| P165 | A person without the `create` grant, or for a field they may not write, stores values in a draft and reads them back. | Browser and server | Elevation of privilege | Medium | **Mitigated** | _(planned for M42)_ The routes answer 403 without the `create` grant and for a field the person may not write on create, and 400 for a key that is not an editable field of the form. See [form drafts](record-form-state.md#form-drafts). |
| P166 | A flood of large drafts fills the tenant database. | Browser and server | Denial of service | Medium | **Mitigated** | _(planned for M42)_ A person has one draft for each form, a body over 256 KiB answers 413, and the worker deletes a draft 30 days after its last save. See [form drafts](record-form-state.md#form-drafts). |
| P169 | A person runs a bulk action on rows they may not write, or uses one row they may write to change many. | Browser and server | Elevation of privilege | High | **Mitigated** | _(planned for M42)_ Each record of a bulk call is checked and written as a single write of it, under its own grants and record filters, in its own transaction, see [bulk actions](record-api.md#bulk-actions). |
| P170 | A flood of large bulk calls takes the server's time from other people and tenants. | Browser and server | Denial of service | Medium | **Mitigated** | _(planned for M42)_ A call takes at most 100 records, and the server's rate limits apply, see [bulk actions](record-api.md#bulk-actions) and [rate limits](headers-and-rate-limits.md#rate-limits). |
| P171 | A `richText` value carries script, an event attribute or a `javascript:` link that runs in the browser of the next person who reads it. | Browser and server | Elevation of privilege | High | **Mitigated** | _(planned for M42)_ The server keeps only the allow list on every write, and the SPA draws only cleaned HTML, see [more field types](resource-files.md#more-field-types-and-properties). |
| P183 | Another person reads or changes a person's favourites or recent items. | Browser and server | Information disclosure | Medium | **Mitigated** | _(planned for M42)_ The lists are keyed by the signed-in person, no route names a person, and an `id` that is not the person's own answers `404`. See [site endpoints](frontend.md#site-endpoints). |
| P184 | A favourite or recent item shows the label of a record the person may no longer read. | Browser and server | Information disclosure | High | **Mitigated** | _(planned for M42)_ Labels are read under the current grants, entries the person cannot open are left out, and a write for a record the person cannot read answers `404`. See [site endpoints](frontend.md#site-endpoints). |
| P185 | A flood of favourite or recent writes fills the tenant database. | Browser and server | Denial of service | Medium | **Mitigated** | _(planned for M42)_ A person keeps at most 100 favourites per site, the recent list keeps the latest 20, and the server's [rate limits](headers-and-rate-limits.md#rate-limits) apply. See [site endpoints](frontend.md#site-endpoints). |

**Administrator and calendar days** _(planned for M39)_

An administrator keeps a calendar's days off and make-up days through the server, and the worker moves due
times that have not passed when they change, see [days off and make-up days](working-time.md#days-off-and-make-up-days).

```mermaid
flowchart LR
    subgraph browser [Browser]
        Admin[Administrator in the SPA]
    end
    subgraph server [Server]
        Routes[Calendar days routes]
    end
    subgraph tenantdb [Tenant database]
        Days[(axis.calendar_days)]
    end
    subgraph worker [Worker]
        Mover[Moves due times]
    end
    Admin -->|sets and removes days| Routes
    Routes -->|writes| Days
    Mover -->|reads days and counts again| Days
```

Open threats, which no issue closes, see [threat model method](threat-model-method.md#how-it-is-filled):

- (Elevation of privilege, High) a user without the `calendar` grant's `update` action changes days off and
  moves every due time of the application.
- (Repudiation, Medium) a change to days off leaves no audit record.
- (Denial of service, Medium) one change makes the worker count a very large number of due times again.
- (Tampering, Medium) a change to the days of one application moves due times of another application.

**Browser and file origin** _(planned for M40)_

An inline preview loads from a file origin that is not the application's own, through a short-lived signed
link that the server gives after the checks of a download, see [preview](file-fields.md#download) and
[the file origin's headers](headers-and-rate-limits.md#security-headers).

```mermaid
flowchart LR
    subgraph browser [Browser]
        Page[SPA page]
    end
    subgraph server [Server]
        Link[Preview route, signs a link]
    end
    subgraph origin [File origin]
        Bytes[Serves one file inline]
    end
    Page -->|session cookie| Link
    Page -->|signed link, no cookie| Bytes
```

Open threats, which no issue closes, see [threat model method](threat-model-method.md#how-it-is-filled):

- (Information disclosure, High) a signed link is leaked, in a log or a shared screen, or reused after the
  person who got it lost the right to read the file.
- (Elevation of privilege, High) a previewed file runs script that reaches the application's origin or the
  session.
- (Information disclosure, High) a preview of a file is served to a user who has no read grant on its record.
- (Tampering, Medium) a page of another site frames or embeds a file from the origin.

### Server and databases

The server finds each tenant from the host. It then reads and writes that tenant's database as the runtime role.

```mermaid
flowchart LR
    subgraph server [Server and worker]
        Api[Server and worker]
    end
    subgraph platform [Platform database]
        Catalog[Tenant catalog]
    end
    subgraph tenants [Tenant databases]
        TenantDb[One database per tenant]
    end
    Api -->|find tenant by host| Catalog
    Api -->|runtime role over verify-full TLS| TenantDb
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P9 | A request for one tenant's host reaches another tenant's data. | Server and databases | Spoofing | Critical | **Mitigated** | `TenantResolutionTests` (an unknown host gets a 404 that names no tenant), `TenantIsolationTests` (a request on tenant a asks the catalog only for tenant a). |
| P10 | A tenant reads or changes another tenant's rows. | Server and databases | Information disclosure | Critical | **Mitigated** | `TenantIsolationTests` (a row written for tenant a is read only through tenant a). |
| P11 | A database connection without verified TLS lets someone alter the traffic. | Server and databases | Tampering | High | **Mitigated** | `DatabaseTlsRequirementTests` (a mode below verify-full is refused outside Development), `TenantDatabaseTlsTests` (each SSL mode maps to its libpq value, and a named root certificate is used). |
| P12 | A database change leaves no audit record, or an audit record is edited. | Server and databases | Repudiation | Medium | **Mitigated** | `AuditRecordTests` (a failed write adds no record, and the database rejects any change to an audit record). |
| P13 | The server or worker uses a database role with more rights than it needs. | Server and databases | Elevation of privilege | High | **Mitigated** | `DatabaseRoleTests` (every server and worker session on a tenant database uses the runtime role). |
| P14 | A tenant's secret is read from the database in clear text. | Server and databases | Information disclosure | High | **Mitigated** | `TenantSecretCipherTests` (an encrypted value hides its plain text and does not decrypt for another tenant or field). |
| P15 | A slow read or write holds a database connection for too long. | Server and databases | Denial of service | Medium | **Mitigated** | `QueryTimeoutTests` and `WriteTimeoutTests` (a slow read or write answers 503, and is logged and counted). |
| P144 | A session's refresh token is read from the session row or used for another session. | Server and databases | Information disclosure | High | **Mitigated** | `SessionTokensTests` (the row holds the token encrypted, no response carries it, and a token copied to another row does not decrypt). See [the refresh token](security.md#sign-in-flow). |
| P167 | A sensitive value in a stored form draft is read in clear, from the table or a backup. | Server and databases | Information disclosure | High | **Mitigated** | _(planned for M42)_ A sensitive field's value in a draft is stored encrypted with the tenant's data key, bound to the tenant, entity, draft and field. See [form drafts](data-encryption.md#sensitive-field-values). |
| P168 | A form draft is kept past 30 days, so typed values outlive their use. | Server and databases | Information disclosure | Low | **Mitigated** | _(planned for M42)_ A read ignores a draft saved over 30 days ago, and the worker deletes it every 24 hours. See [system tables](storage.md#system-tables). |
| P186 | Stored recent items keep a long trail of the records a person opened. | Server and databases | Information disclosure | Low | **Mitigated** | _(planned for M42)_ Only the latest 20 items per person and site are kept, as ids with no record values. See [system tables](storage.md#system-tables). |

**Server and object storage** _(planned for M40)_

A tenant's files may live in an S3 object storage that its `storage` binding names, outside the tenant database,
see [object storage](file-fields.md#storage-and-clean-up). A command moves them, see
[moving files](tenant-setting-commands.md#moving-files).

```mermaid
flowchart LR
    subgraph server [Server and worker]
        Files[File reads and writes]
    end
    subgraph secrets [Tenant secrets]
        Cred[Credential binding]
    end
    subgraph bucket [Object storage]
        Objects[(Bucket)]
    end
    Files -->|reads binding| Cred
    Files -->|https, tenant's own keys| Objects
```

Open threats, which no issue closes, see [threat model method](threat-model-method.md#how-it-is-filled):

- (Information disclosure, High) the storage credential is stolen, or appears in a log or an audit record.
- (Information disclosure, Critical) one tenant's files are read through a bucket or a key that another tenant
  shares.
- (Denial of service, High) a file is lost by the move command, or by a restore that has no bucket to match
  its archive.
- (Tampering, Medium) an object is replaced in the bucket and the download serves it, because nothing checks
  its SHA-256.

### Caller and server

A machine caller, such as the purchasing system, sends a bearer token and a DPoP proof to an inbound endpoint.

```mermaid
flowchart LR
    subgraph caller [Caller]
        Machine[Purchasing system with a service account]
    end
    subgraph server [Server]
        Endpoint[Inbound endpoint]
    end
    subgraph db [Tenant database]
        Records[Records and audit records]
    end
    Machine -->|bearer token and DPoP proof| Endpoint
    Endpoint -->|invoke grant checked| Records
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P16 | A token that is unusable, forged or meant for another use is accepted. | Caller and server | Spoofing | High | **Mitigated** | `EndpointCallerTests` (an ID token is a 401 even with the expected audience), `ServiceAccountBearerOptionsTests` (every bearer scheme accepts only asymmetric signature algorithms). |
| P17 | A bearer token of one tenant opens another tenant's endpoints. | Caller and server | Spoofing | Critical | **Mitigated** | `EndpointCallerTests` (a valid token of tenant a is a 401 on another tenant's host), `ServiceAccountBearerOptionsTests` (a request of another tenant gets no result from the service scheme). |
| P18 | A stolen bearer token is used with a DPoP proof made for another request. | Caller and server | Spoofing | High | **Mitigated** | `DpopProofTests` (a proof for another address, method or access token fails, and so does a proof outside its time window). |
| P19 | A repeated or changed request writes a second record. | Caller and server | Tampering | Medium | **Mitigated** | `EndpointCallTests` (a repeat with the same key returns the first answer, and the same key with other input is a 422 that writes nothing). |
| P20 | A record is created or started with no record of which caller did it. | Caller and server | Repudiation | Medium | **Mitigated** | `EndpointCallTests` (the create and the start are audited with the caller as actor). |
| P21 | A machine caller reads data beyond its own routes or grants. | Caller and server | Information disclosure | High | **Mitigated** | `ServiceAccountRouteTests` (a service token without a session is a 401 on every route outside the service account and endpoint routes), `ServiceAccountRecordTests` (a service account has no grant on another entity, and its record filter hides rows, and the operator commands are 403 without a grant, 404 for a hidden subject and 401 for a token of the wrong audience), `DpopCallerTests` (a plain bearer token is a 401 on every bearer route under `fapi2`). |
| P22 | A machine caller floods the server with requests. | Caller and server | Denial of service | Medium | **Mitigated** | `RateLimitRouteTests` (every route has a partition, and an endpoint route also has the bearer partition). |
| P23 | A caller without the invoke grant starts a process. | Caller and server | Elevation of privilege | High | **Mitigated** | `EndpointCallTests` (a caller without the invoke grant gets a 403 before the body and writes nothing), `ServiceAccountRecordTests` (a service account without the grant gets a 403 on a data source and a process). |
| P114 | A tenant realm token, or a token without the operator role, reads the tenants of the cell. | Caller and server | Elevation of privilege | High | **Mitigated** | `CellProvisioningApiTests` (no token and a tenant realm token are a 401, an operator realm client without the role is a 403, and a tenant host answers 404 for every path under `/api/cell/`), `CellRouteTests` (every route under `/api/cell/` carries the operator route marker and policy and allows no anonymous access). |
| P141 | A caller with no session or without the administrator role, or a caller of a tenant with `Ai:AllowTenantKeys` off, reads or changes the tenant's model key. | Caller and server | Elevation of privilege | High | **Mitigated** | `TenantModelKeyTests` (with the setting off, the three routes are a 403 for an administrator, a member is a 403, a caller with no session is a 401, and nothing is written). See [the tenant's model key](user-administration.md#the-tenants-model-key). |
| P142 | The model key appears in a route answer or an audit record, or decrypts for another tenant or field. | Caller and server | Information disclosure | High | **Mitigated** | `TenantModelKeyTests` (`GET` answers only the last four characters, no audit record or answer holds the key, and the stored value decrypts for tenant `a` and the field `model_key` only). |

### Worker and outside system

The worker calls an outside system through a connector. It uses the tenant's bound URL and secret.

```mermaid
flowchart LR
    subgraph worker [Worker]
        Step[Connector call step]
    end
    subgraph secrets [Tenant secrets]
        Token[Bearer token binding]
    end
    subgraph outside [Outside system]
        Ext[Purchasing system over https]
    end
    Step -->|reads binding| Token
    Step -->|https request with bearer token| Ext
    Ext -->|status and body| Step
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P24 | A connector call goes over plain http, where someone else can answer for the outside system. | Worker and outside system | Spoofing | High | **Mitigated** | `ConnectorCallTests` (outside Development the worker sends nothing to an http URL), and the [deployment bindings](integration-resources.md#deployment-bindings) rule that a URL binding is https outside Development. |
| P25 | A reply that does not fit the expected output is written as a result. | Worker and outside system | Tampering | Medium | **Mitigated** | `ConnectorCallTests` (a 200 whose body does not fit leaves the call unknown, even with an idempotency key). |
| P26 | The connector token appears in a log, history row or audit record. | Worker and outside system | Information disclosure | High | **Mitigated** | `SecretValueTests` (a secret shows no part of its value in text, JSON or logs), `ConnectorCallTests` (no audit record, history row, call row or log entry holds the secret token), `ConnectorOAuth2Tests` (no log entry, span tag, audit record, history row, call row or attempt row holds the token or the client secret). |
| P27 | A call is redirected to a host the connector does not name. | Worker and outside system | Elevation of privilege | High | **Mitigated** | [Connector resource](integration-resources.md#connector-resource) (the path is added to the bound base URL, and the worker never follows a redirect), `ConnectorCallTests` (each tenant call uses its own URL and token). |
| P28 | A slow or failing outside system ties up worker capacity. | Worker and outside system | Denial of service | Medium | **Mitigated** | `ConnectorCallBackoffTests` (the wait doubles after each attempt, up to an hour). |
| P29 | A connector call happens with no record in the step history. | Worker and outside system | Repudiation | Low | **Mitigated** | `ProcessConnectorStepTests` (a connector step writes its history and a staged call audit record without input values). |
| P188 | A kept connector request or response shows a secret, or a value that the reader may not read. | Worker and outside system | Information disclosure | High | **Mitigated** | Every secret is kept as `[secret]`, a kept request or response follows the masking rule of the call's input, and no kept body is copied to history, audit records or logs, see [call input kept](process-inspection.md#call-input-kept). |
| P189 | Large response bodies fill the tenant database. | Worker and outside system | Denial of service | Medium | **Mitigated** | A kept body is cut at 64 KiB and marked `truncated`, so one call keeps a bounded amount, see [call input kept](process-inspection.md#call-input-kept). |

### Worker and extension package

Extension package code runs inside the worker process only with `Extensions:Isolation` `inProcess`, which
only Development allows. There it has the secrets and data of every tenant in reach, see
[Not a sandbox](extension-package-limits.md#not-a-sandbox).

```mermaid
flowchart LR
    subgraph worker [Worker process]
        Steps[Process steps]
        Pkg[Extension package code]
    end
    subgraph tenants [Every tenant]
        Data[Secrets and data of each tenant]
    end
    subgraph outside [Outside systems]
        Ext[Any host the package can reach]
    end
    Steps -->|operation call| Pkg
    Pkg -->|same process, no isolation| Data
    Pkg -->|can reach| Ext
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P30 | Package code reads the secrets or data of other tenants inside the worker. | Worker and extension package | Information disclosure | High | **Delegated** | The operator. Packages are trusted code that the operator installs and reviews, see [Not a sandbox](extension-package-limits.md#not-a-sandbox). In a runner, `PackageCapabilityTests` (a call's `run` holds only the declared bindings of its own tenant, and a runner serves both tenants one after the other), `WorkerOptionsTests` (a worker outside Development with `inProcess` does not start) and `PackageIsolationStartTests` (nor does a server). |
| P31 | Package code goes around its capability limits inside the worker. | Worker and extension package | Elevation of privilege | High | **Mitigated** | The server runs no package code. It reads each assembly through a metadata-only load context, `PackageCatalogMetadataTests` (a package whose initializers write a marker loads and compiles, and leaves no marker). A worker outside Development with `inProcess` does not start, `WorkerOptionsTests`. Outside Development, the runner's empty environment, read-only file system, resource limits and one network route stop it, see [in package runners](extension-package-limits.md#in-package-runners). The worker's egress proxy is that route. It admits only the hosts of the `url` bindings that the runner's current call declares, `PackageCapabilityTests` (a runner's own client reaches a declared host, and a request to an undeclared host, or a redirect to one, fails the call) and `EgressProxyTests` (one runner's token never admits the hosts of another runner's call), and `scripts/onprem.test.mjs` (on the production Compose example, a C# runner's own client that calls an undeclared host fails its step, and the inspected error names the operation and the package, not the host). |
| P32 | A package by mistake reads an undeclared secret or calls an undeclared host. | Worker and extension package | Elevation of privilege | Medium | **Mitigated** | `PackageCapabilityTests` (an undeclared secret fails the instance, and a call to another host fails the call, and through a runner an undeclared secret fails the call after one attempt). It stops mistakes, not attacks, see [Not a sandbox](extension-package-limits.md#not-a-sandbox). |
| P33 | A package version is swapped after a release pins another one. | Worker and extension package | Tampering | Medium | **Mitigated** | `PackagePinningTests` (an instance keeps the version its release pins), `PackageCatalogTests` (an assembly that differs from its manifest version is a diagnostic). |
| P34 | A package call runs with no record of its operation. | Worker and extension package | Repudiation | Low | **Mitigated** | `PackageCallTests` (a settled call writes exactly one called audit record and records the operation identity). |
| P35 | A package operation never returns and holds a worker thread. | Worker and extension package | Denial of service | Medium | **Delegated** | The operator, see [Not a sandbox](extension-package-limits.md#not-a-sandbox). The timeout stops the wait, but in the worker the code keeps running. In a runner the timeout closes the connection, which kills the process, `PackageRunnerOutcomeTests` (a call that runs into its timeout in a runner is left unknown and the runner process exits). |
| P151 | A caller other than the worker or, for `application-package-host`, the publisher connects to a package host and runs an operation with bindings of its own choosing. | Worker and package host | Spoofing | High | **Delegated** | The operator's runner network, which lets only the worker, and the publisher for `application-package-host`, reach the host's port, because the host does not authenticate a connection. The Compose example's C#, Python and Node.js hosts sit only on their internal `runners` network with the worker and the publisher, which calls only `application-package-host`. The Helm chart's NetworkPolicy of each package host admits only worker pods on port 5310, and that of `application-package-host` admits publisher pods too, where the cluster enforces it, see [package runners](package-runners.md#package-runners). The NetworkPolicy tests of `scripts/helm.test.mjs` check both. |
| P152 | Binding secrets are read on the network between the worker and a package host. | Worker and package host | Information disclosure | High | **Delegated** | The operator's runner network, which is the Compose example's internal `runners` network for the C#, Python and Node.js hosts, and in the Helm chart a NetworkPolicy of each package host that lets the host send traffic only to worker pods, where the cluster enforces it. The publisher is a second peer of `application-package-host`, over the same plain TCP, and its reply needs no egress rule. The application package host may also send to publisher pods, on the proxy port 5311 only, so the runner of a Studio run reaches the publisher's egress proxy. The connection is plain TCP, and a `run` carries the declared secrets of one call, from the worker or from the publisher for a Studio run, see [the runner protocol](package-runners.md#the-runner-protocol). |

Spoofing does not apply to a package in the worker's process. The operator installs each package, and a caller does not send a package an identity. A package in a runner is reached over the network, see P151.

**Worker and document runner** _(planned for M40)_

Documents are made from a Word file in a runner that has a sandbox, never in the server or the worker, see
[the document runner](document-templates.md#the-document-runner).

```mermaid
flowchart LR
    subgraph worker [Worker and server]
        Ask[Asks for a document]
    end
    subgraph runner [Document runner, in a sandbox]
        Make[Makes one file from one template]
    end
    Ask -->|template file and values of one tenant| Make
    Make -->|one file| Ask
```

Open threats, which no issue closes, see [threat model method](threat-model-method.md#how-it-is-filled):

- (Elevation of privilege, High) a crafted Word file escapes the runner and reaches the host, the network or
  another tenant.
- (Denial of service, Medium) a template that loops, nests or grows without end uses up the runner's memory or
  time, and other documents wait.
- (Information disclosure, High) a document holds another tenant's data, because a runner keeps a value between
  two calls.
- (Information disclosure, Medium) a document holds a field that the person who downloads it may not read.

### Package runner and an application's package

_(planned for M37)_

An application's package is written by the tenant's author and is not trusted. Its runners serve only its
tenant, in a sandbox stronger than a container. A customer may host a runner in its own network, which
connects out with its own credential. Its calls to outside systems go through the customer's own
network, with no egress proxy of Axis. The flow below shows where these threats sit.

```mermaid
flowchart LR
    subgraph axis [Axis installation]
        Steps[Process steps]
        Run[Runner of one tenant, in a sandbox]
    end
    subgraph other [Other tenants]
        OtherData[Their data and secrets]
    end
    subgraph customer [Customer network]
        CRun[Customer-hosted runner, with its own secrets]
        CSys[Systems the customer's network reaches]
    end
    subgraph outside [Outside systems]
        Ext[Hosts the package declares]
    end
    Steps -->|operation call for one tenant| Run
    Run -->|egress proxy, declared hosts only| Ext
    Run -. no route .-> OtherData
    CRun -->|connects out, own credential, takes calls under a lease| Steps
    CRun -->|own network, no egress proxy| CSys
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P145 | An application's package reaches the data or the runner of another tenant. | Package runner and application's package | Elevation of privilege | High | **Delegated** | The operator, who installs gVisor (`runsc`). The chart's `runtimeClassName` and Compose's `runtime` put `application-package-host` under it (`scripts/helm.test.mjs`: the `application-package-host` pod sets `runtimeClassName` `gvisor` and no `package-host-*` pod sets one), the worker does not start without it when `Extensions:ApplicationPackages` is on (`ApplicationSandboxStartTests`: a worker with the setting on exits with code 1 when `application-package-host` does not answer that it runs under gVisor), and the installation refuses an application's package that Axis runs when the setting is off. Each tenant's calls to an application's package run in runners of its own, and a changed build never reuses a runner (`ApplicationPackageRunnerTests`: two tenants' `pid` operations return different process IDs and the host logs one runner for each tenant, and two releases with other built files of the same version run in different runners). The smoke test `scripts/onprem.test.mjs` shows that `application-package-host` runs under `runsc` in the Compose example and that a worker with the setting on becomes ready against it. See [An application's packages](package-runners.md#an-applications-packages). |
| P146 | An application's package calls a host that its manifest does not declare. | Package runner and application's package | Information disclosure | Medium | **Delegated** | The operator, whose runners hold one network route through an egress proxy that admits only the declared hosts, see [package runners](package-runners.md#package-runners) (`ApplicationPackageRunnerTests`: an application package's request to an undeclared host through the egress proxy fails the call, with an error that names the operation and the package). |
| P147 | A customer-hosted runner's credential is stolen, or kept after the customer stops using it. | Package runner and customer network | Spoofing | High | **Delegated** | The customer, which owns the machine of its runner, and the tenant's administrator, who can revoke its credential. The controls are the runner's own client credential, which Axis shows once and does not store, the lease that ties each result to the runner that took the call (`PackageRunnerResultTests` and `PackageRunnerLeaseTests`), and the revoke, which refuses the runner's next request. Registering sends each package's manifest, and the server refuses one that differs from the manifest the release pins, so a stolen credential cannot serve another contract. The runner takes only its tenant's calls, see [customer-hosted runners](package-runners.md#customer-hosted-runners) and [staging a package call](connector-and-package-calls.md#staging-a-package-call). |
| P148 | A dependency of a package has a known vulnerability, or is malicious. | Package runner and application's package | Tampering | Medium | **Delegated** | The tenant's author, who chooses the dependencies. The package's lock file fixes them, and the scan when a package is installed and when its application is published checks them for known vulnerabilities, see [extension packages](extension-packages.md#what-a-package-is) and [an application's packages](package-runners.md#an-applications-packages). A stub Trivy that reports a HIGH finding makes the host refuse the build, and `PublisherApplicationPackageBuildTests` shows that the publish then fails with `AXC0149` at the package's lock file and stores no release. |
| P149 | A dependency's install script, run by the build of an application's package, reaches the publisher, its secrets or another tenant. | Package runner and application's package | Elevation of privilege | High | **Delegated** | The operator's sandbox, because the build runs in the tenant's sandbox and never in the publisher, see [an application's packages](package-runners.md#an-applications-packages). `application-package-host` builds the files of a `build` message in a temporary copy, writes nothing to `Extensions:Path` and refuses a path outside the copy (`ApplicationPackageBuildTests`, `PackageHostTests`). A `test` message runs the package's tests in the same temporary copy, with an empty environment, and stops them after 2 minutes (`PackageHostTests`). `PublisherApplicationPackageBuildTests` shows that a publish succeeds and the host logs the build while the publisher's `PackageBuild:Python` is a missing command, and that a pip install that fails in the host fails the publish with `AXC0149`. |
| P150 | A tenant's package uses so much CPU that other tenants' work waits. | Package runner and application's package | Denial of service | Medium | **Mitigated** | `PackageRunTimeTests` (each call to an application's package adds its CPU seconds to the tenant's day) and `PackageRunTimeHoldTests` (at the quota a call is held until 00:00 UTC with no attempt, and a call in flight finishes). The operator's CPU limits bound one runner, see [package run time a day](tenant-quotas.md#package-run-time-a-day). |
| P187 | A runner posts a result for a call that it did not take, or after its lease ended. | Package runner and customer network | Tampering | Medium | **Mitigated** | `PackageRunnerResultTests` (a result for another runner's lease or an unknown lease answers `404`, and a second result or one after `lease_until` answers `409` and changes nothing) and `PackageRunnerLeaseTests` (a lease that ends with no result becomes an unknown outcome or is retried, and a result after that answers `409`). See [routes](package-runners.md#routes). |

**HTML email and attachments** _(planned for M40)_

An email may carry an HTML body, the site's logo and attachments, see [email](notifications.md#email).

Open threats, which no issue closes, see [threat model method](threat-model-method.md#how-it-is-filled):

- (Tampering, High) a placeholder's value adds script or a phishing link to an HTML email.
- (Spoofing, Medium) an author's HTML template makes an email that looks like another sender's.
- (Denial of service, Medium) an attachment over the size limit fails the send again and again, and the worker
  keeps trying a dead email.
- (Information disclosure, High) an attachment holds a file the recipient's record grant would not show.

### Worker and webhook receiver

The worker sends each webhook's event to the receiver's bound URL, signed with the webhook's secret.

```mermaid
flowchart LR
    subgraph worker [Worker]
        Deliver[Webhook delivery]
    end
    subgraph secrets [Tenant secrets]
        Secret[Signing secret binding]
    end
    subgraph receiver [Receiving system]
        Recv[Receiver over https]
    end
    Deliver -->|reads binding| Secret
    Deliver -->|signed POST| Recv
    Recv -->|status code| Deliver
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P102 | A webhook goes over plain http, where someone else can answer for the receiver. | Worker and webhook receiver | Spoofing | High | **Mitigated** | `WebhookDeliveryTests` (outside Development the worker refuses an http URL and sends nothing). |
| P103 | A request is forged, or a repeat is taken for a new event. | Worker and webhook receiver | Tampering | High | **Mitigated** | `WebhookSignatureTests` (a `whsec_` secret and a plain secret each give the specified signature, and two secrets give two signatures), `WebhookDeliveryTests` (a receiver that answers 500 gets the same webhook-id and body again). |
| P104 | A sensitive value reaches a receiver, or a delivery's body is kept in an audit record. | Worker and webhook receiver | Information disclosure | High | **Mitigated** | `WebhookDeliveryTests` (the audit record of a delivered request holds no body), `RaiseEventSensitiveTests` (a raise step that maps a sensitive field into an event with a webhook is refused at the field), `EndpointEventCompilerTests` (an endpoint's event that reads a sensitive input is refused when a webhook names it). |
| P105 | A receiver redirects the signed request to another host. | Worker and webhook receiver | Elevation of privilege | High | **Mitigated** | `WebhookDeliveryTests` (a redirect is not followed and fails the attempt). |
| P106 | A failing receiver blocks the other webhooks of the same event. | Worker and webhook receiver | Denial of service | Medium | **Mitigated** | `WebhookDeliveryTests` (at the limit a delivery becomes a dead letter, and the other webhook of the event still delivers). |
| P107 | A delivered webhook leaves no record of who sent it. | Worker and webhook receiver | Repudiation | Low | **Mitigated** | `WebhookDeliveryTests` (a delivered request writes one audit record as system). |

### Authoring

Authoring covers what an author changes in Studio, what a release does once it is live, and what a
borrowed module or template brings in. It has five boundaries, each with its own diagram below.

**Author and release**

```mermaid
flowchart LR
    subgraph author [Author]
        Writer[Author with the author role]
    end
    subgraph files [Application files]
        Definitions[Policies, roles, rules and data sources]
    end
    subgraph release [Release]
        Compiled[Compiled release]
    end
    subgraph runtime [Running server]
        Enforced[Axis.Policy and data source SQL]
    end
    Writer -->|edits| Definitions
    Definitions -->|compiled into| Compiled
    Compiled -->|enforced by| Enforced
```

**Studio and the authoring API**

```mermaid
flowchart LR
    subgraph browser [Browser]
        Studio[Studio in the SPA]
    end
    subgraph server [Server]
        Routes[Authoring API with session and CSRF header]
    end
    subgraph folder [Application folder]
        Json[JSON files on disk]
    end
    Studio -->|session cookie and CSRF header| Routes
    Routes -->|writes after the version check| Json
```

**Publishing and activation**

```mermaid
flowchart LR
    subgraph server [Server]
        Request[Stores publish request, no schema role]
    end
    subgraph tenantdb [Tenant database]
        Requests[(Publish requests and releases)]
    end
    subgraph publisher [Publisher]
        Activate[Validates and activates with schema role]
    end
    subgraph studiofolders [Studio volume]
        Folders[Studio folders and their revisions]
    end
    subgraph running [Server and worker]
        Instances[Running instances stay on their release]
    end
    Request -->|stores request| Requests
    Activate -->|reads and writes under the Studio roots, with the write lock| Folders
    Requests -->|claimed by| Activate
    Activate -->|sets the active release| Requests
    Requests -->|new work uses the active release| Instances
```

**Preview tenants**

```mermaid
flowchart LR
    subgraph maintenant [Main tenant]
        MainStudio[Studio on the main host]
        MainDb[(Main tenant database)]
    end
    subgraph publisher [Publisher]
        Run[Runs the preview request]
    end
    subgraph previewtenant [Preview tenant]
        PreviewDb[(Preview database and bindings)]
        PreviewHost[Preview host and its own sessions]
    end
    MainStudio -->|preview request| MainDb
    MainDb -->|claimed by| Run
    Run -->|activates on the preview only| PreviewDb
    PreviewHost -->|its own tenant only| PreviewDb
```

**Modules and templates**

```mermaid
flowchart LR
    subgraph operator [Operator]
        Folders[Modules:Path and Templates:Path folders]
    end
    subgraph compiler [Compiler]
        Copy[Copies pinned module files into the release]
    end
    subgraph release [Release]
        Hashed[Module files under the content hash]
    end
    subgraph studio [Studio]
        Create[POST /api/studio/apps copies a template]
    end
    subgraph appfolder [Application folder]
        Application[New application files]
    end
    Folders -->|installed modules| Copy
    Copy -->|copied into| Hashed
    Folders -->|installed templates| Create
    Create -->|writes| Application
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P36 | An author widens access by changing a policy or a role. | Author and release | Elevation of privilege | High | **Mitigated** | `StudioPublishTests` and `StudioActivateTests` show that publishing and activating a release need the publisher role. `PolicyMatrixTests` shows what each policy grants. See [publishing](authoring-publishing.md#publishing). |
| P37 | One person holds the author role and the publisher role, and widens access alone. | Author and release | Elevation of privilege | Medium | **Delegated** | The operator decides who holds each role at the identity provider. See [Studio settings](host-settings.md#studio-settings). |
| P38 | An author denies having published a release. | Author and release | Repudiation | Low | **Mitigated** | `AdminPublisherTests` writes one audit record for each publish. `StudioReleaseHistoryTests` lists each activation, newest first. See [audit](authoring-publishing.md#audit). |
| P39 | A data source shows a field that the user may not read. | Author and release | Information disclosure | Medium | **Mitigated** | `DataSourcePolicyTests` answers 403 for the whole data source. See [data source authorization](data-sources.md#authorization). |
| P40 | An author expression injects SQL. | Author and release | Tampering | High | **Mitigated** | `SqlTranslatorTests` checks that text and names never reach the SQL unquoted, and that literals are typed parameters. |
| P41 | A user without the author role calls the Studio API. | Studio API | Elevation of privilege | High | **Mitigated** | `StudioEndpointTests` answers 403 without the author role and 401 without a session. `StudioTextWriteTests` does the same for text writes, and `StudioRevisionTests` for the revision list, diff and undo and for the draft diff, where another person's draft answers 404. |
| P42 | A site in another origin sends a write as a signed-in author. | Studio API | Tampering | Medium | **Mitigated** | `StudioEndpointTests` refuses a write without the CSRF header. `CsrfHeaderTests` does the same for record writes. |
| P43 | A write escapes the application folder through `..`, a link or a folder link. | Studio API | Tampering | High | **Mitigated** | `StudioEndpointTests` refuses a name with `..` and does not write through a linked file or folder. `StudioCreateApplicationTests` refuses a name with `..`. |
| P44 | Two authors overwrite each other's changes. | Studio API | Tampering | Medium | **Mitigated** | `StudioWriteLockTests` gives one of two writes that share a version a 409. See [versions](authoring.md#versions). |
| P115 | An author reads the names of a tenant's bindings through `GET /api/studio/bindings`. | Studio API | Information disclosure | Low | **Accepted** | A binding's name is not a secret, and an author needs it to choose a binding. The route answers names by kind, never a value, and only to an author. `StudioResourceFormRouteTests` shows that the answer holds names only and refuses a user without the author role. Accepted on 2026-11-04. See [Studio API](studio-resource-form.md#studio-api). |
| P116 | An author's layer or module resource save moves a module record past a guard or into a protected state. | Studio API | Tampering | Medium | **Mitigated** | `ContractLayerTests` refuses a layer that adds a transition into a protected state with `AXC0370`. `ModuleLifecycleLayerTests` refuses a transition whose guard is false, or one into the protected state, and writes nothing. `StudioModuleLayerTests` refuses a save that changes a contract transition and writes nothing. |
| P45 | The live release differs from the folder the author sent to publish. | Publishing | Tampering | Medium | **Mitigated** | `StudioPublishTests` shows that the release keeps the folder as it was at the call. A later edit is not in it. |
| P46 | A publish from one tenant's host changes another tenant. | Publishing | Elevation of privilege | High | **Mitigated** | `StudioPublishTests` stores the request in that tenant's database only. `AdminPublisherTests` activates the release for that tenant only. |
| P47 | A new release changes work that is already running. | Publishing | Tampering | High | **Mitigated** | Running instances stay on the release they started on. `StudioActivateTests`, `TaskReleaseTests` and `PinnedReleaseStartTests` cover this. |
| P48 | Activating a new or a stored release breaks data that is already stored. | Publishing | Tampering | High | **Mitigated** | `MigrationActivationTests` and `ModuleUpgradeTests` refuse a change that would break stored data, and change nothing. `PublisherActivateTests` fails the activation of a stored release across a rename. |
| P49 | A request keeps crashing the publisher and blocks the queue. | Publishing | Denial of service | Medium | **Mitigated** | `AdminPublisherTests` fails a request with `AXC0215` after three expired claims. |
| P50 | The server activates a release or holds a schema connection. | Publishing | Elevation of privilege | High | **Mitigated** | The server stores a publish request and never activates. Only the publisher holds the tenant schema role. See [publishing](authoring-publishing.md#publishing) and [D47](../decisions/d47-publishing-from-studio.md). |
| P51 | A test request reaches the tenant's data. | Publishing | Information disclosure | Medium | **Mitigated** | `PublisherTestRequestTests` runs scenarios in their own database and leaves no record in the tenant database. |
| P139 | The publisher writes outside the Studio roots or into another tenant's folder. | Publishing | Tampering | High | **Mitigated** | The publisher finds a folder by name through the rule that Studio uses, and in a cell only inside the tenant's own folder. `StudioFolderTests` shows that `..`, `.`, a path, an absolute path and a blank name find nothing, even when a manifest carries the name, and that a tenant finds no other tenant's application. `AdminPublisherTests` shows that a Studio setting that cannot be used exits with code 2 and names the setting and not the path. `scripts/helm.test.mjs` and `scripts/onprem.test.mjs` show that only the servers and the publisher mount the Studio volume read-write, and that the worker mounts it read-only and only in a cell. |
| P52 | A preview reaches its main tenant's data. | Preview tenant | Information disclosure | High | **Mitigated** | `PublisherPreviewTests` activates the release on the preview tenant only. `StudioPreviewTests` leaves the main tenant unchanged. See [preview tenants](../architecture.md#preview-tenants). |
| P53 | A preview uses the main tenant's bindings. | Preview tenant | Information disclosure | Medium | **Mitigated** | `PreviewTenantActivationTests` gives the preview its own bindings, empty by default. `ReleaseActivatorTests` warns for each missing binding on a preview. |
| P54 | A session made on the preview host is used on the main host, or the other way round. | Preview tenant | Spoofing | Medium | **Mitigated** | `PreviewTenantSignInTests` answers 401 when a session made on the preview host is used on the main host. |
| P55 | The preview accepts a service account or machine token. | Preview tenant | Elevation of privilege | Medium | **Mitigated** | The preview has no service or endpoint audience, so it accepts no such token. See [preview tenants](../architecture.md#preview-tenants). |
| P56 | An administrator of the main tenant manages users on the preview. | Preview tenant | Elevation of privilege | Medium | **Mitigated** | `StudioPreviewTests` says that the users route is off on the preview for an administrator. |
| P57 | A module changes under a live release. | Modules and templates | Tampering | Medium | **Mitigated** | `ModulePinningTests` shows that a release holds its own module files. The compiler copies them into the release under its content hash. See [modules](modules-and-templates.md#modules). |
| P58 | A module brings in roles or policies. | Modules and templates | Elevation of privilege | Medium | **Mitigated** | `ModuleCompilerTests` reports a role file in a module as an error. A module policy names only role slots of its module, which the application maps, and grants only on its own module. See [modules](modules-and-templates.md#processes-pages-policies-and-dependencies). |
| P59 | An untrusted module or template is installed. | Modules and templates | Tampering | High | **Delegated** | The operator chooses what sits in `Modules:Path` and `Templates:Path`. See [modules](modules-and-templates.md#modules). |
| P60 | A template brings a wide policy into a new application. | Modules and templates | Elevation of privilege | Medium | **Mitigated** | `StudioCreateApplicationTests` copies a template as a new application. `StudioPublishTests` shows that an author without the publisher role cannot publish it. |

### MCP server and agent host

The MCP server at `/mcp` on each tenant host is the only way an agent acts on Axis. The agent host is
one of its clients, see [MCP server](mcp-server.md) and [authoring requests](authoring-requests.md#the-agent-host).
It has three boundaries, each with its own diagram below.

**Outside client and MCP server**

```mermaid
flowchart LR
    subgraph client [Outside client]
        Tool[Client such as Claude Code or NexKit]
    end
    subgraph realm [Tenant realm]
        Consent[Sign-in and consent]
    end
    subgraph server [Server]
        Mcp[MCP server at /mcp]
        Api[Authoring API]
    end
    Tool -->|registers by dynamic registration| Consent
    Consent -->|token for the tenant's /mcp audience| Tool
    Tool -->|POST /mcp with the token| Mcp
    Mcp -->|checks Origin, audience and the author role| Api
```

**Author and agent host**

```mermaid
flowchart LR
    subgraph author [Author]
        Person[Author in Studio]
    end
    subgraph server [Server]
        Studio[Studio request API]
    end
    subgraph realm [Tenant realm]
        Exchange[Token exchange for the agent host]
    end
    subgraph requestdb [Tenant database]
        Requests[(axis.authoring_requests)]
    end
    subgraph host [Agent host]
        Agent[Agent that claims the request]
    end
    Person -->|sends a request| Studio
    Studio -->|exchanges the session| Exchange
    Studio -->|stores the refresh token encrypted| Requests
    Agent -->|claims the request| Requests
    Agent -->|calls /mcp with the exchanged token| Studio
```

**Agent host and model provider**

```mermaid
flowchart LR
    subgraph host [Agent host]
        Agent[Agent that reads the key file or the tenant's key]
    end
    subgraph adapter [Model adapter]
        Adapter[anthropic or openai-compatible adapter]
    end
    subgraph provider [Model provider]
        Model[Model API]
    end
    subgraph mcp [MCP server]
        Tools[Tool output]
    end
    Tools -->|resources, configuration and diagnostics| Agent
    Agent -->|messages and tool definitions| Adapter
    Adapter -->|API call with the key| Model
    Model -->|answers as tool calls| Adapter
```

**Gates** _(planned for M35)_

```mermaid
flowchart LR
    subgraph app [Outside app]
        Ai[App and its AI]
    end
    subgraph server [Server]
        Mcp[MCP server: propose_plan, accept_draft]
        Routes[Approve and accept routes]
    end
    subgraph person [Person]
        Browser[Person's own browser]
        Page[Studio request page]
    end
    Ai -->|calls a tool| Mcp
    Mcp -->|URL elicitation with the page's address| Ai
    Ai -->|the client opens the address| Browser
    Browser -->|session of the person| Page
    Page -->|approve or accept| Routes
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| P117 | A token for another resource or tenant is accepted. | Outside client and MCP server | Spoofing | Critical | **Mitigated** | `McpServerTests` shows that a token without the `/mcp` audience, and a token for another tenant's `/mcp` URL sent to a host, answer `401` with a challenge that points to the metadata, and that a session opens only for a token whose audience is that host's URL. See [sign-in](mcp-server.md#sign-in). |
| P118 | A malicious client registers under a misleading name or redirect URI and asks for consent. | Outside client and MCP server | Spoofing | High | **Mitigated** | `TenantRealmAuthoringTests` shows that the realm accepts only `https` and loopback redirect addresses at registration, and that a registered client's sign-in stops at the consent screen, which names the client by its registered name. See [client registration](mcp-server.md#client-registration) and [consent](mcp-server.md#sign-in). |
| P119 | A client that the `Ai:OutsideClients` setting does not allow gets a token. | Outside client and MCP server | Elevation of privilege | High | **Mitigated** | The realm closes registration and turns off every outside client that the switch does not allow, and a new tenant allows none. `TenantRealmAuthoringTests` shows `403` on registration and no code for a client that is off, and `AdminTenantRealmTests` shows that `tenant create` leaves the realm refusing registration. `TenantOutsideClientsTests` shows that an administrator's change reaches the realm. See [client registration](mcp-server.md#client-registration). |
| P120 | A page on another origin drives `/mcp` through DNS rebinding. | Outside client and MCP server | Tampering | Medium | **Mitigated** | `McpServerTests` shows that a request with a foreign `Origin` answers `403` before any method runs. See [route and transport](mcp-server.md#route-and-transport). |
| P121 | A tool reads a record, a file, a secret or a binding value, or publishes a release. | Outside client and MCP server | Information disclosure | High | **Mitigated** | `McpToolsDocumentationTests` (the tools table lists exactly the tools the server serves and offers), `McpToolOutputTests` (no output of any tool holds a seeded record value, secret binding, url binding or sign-in client secret), `McpToolGuardSelfTests` (the guard reports a leaking output, a tool with no input and a tool error). See [tools](mcp-server.md#tools). |
| P122 | A person without the author role calls a tool. | Outside client and MCP server | Elevation of privilege | High | **Mitigated** | `McpServerTests` shows that a person without the author role answers `403` before any method runs. See [sign-in](mcp-server.md#sign-in). |
| P123 | A revoked client keeps using its refresh token. | Outside client and MCP server | Spoofing | Medium | **Mitigated** | `TenantRealmAuthoringTests` shows that a refresh token works once and that a reused one is refused with `invalid_grant`, and that after a tenant administrator revokes the client its earlier access token gets `401` on `/mcp` and its earlier refresh token is refused. `McpClientUseTests` shows that the MCP server refuses a token issued at or before the client's `revoked_at` with `401`. |
| P124 | Tool calls flood the server. | Outside client and MCP server | Denial of service | Medium | **Mitigated** | `McpRateLimitTests` shows that calls past the MCP limit are refused with `429` while another client of the same tenant still passes. See [limits](mcp-server.md#limits). |
| P125 | A write through a tool leaves no record of the person and the client. | Outside client and MCP server | Repudiation | Medium | **Mitigated** | `McpServerTests` shows one log entry per call with the tool, the client ID and the outcome. `McpWriteToolTests` shows one audit record per write tool call with the person and the client ID. An accept writes a revision that names its author and request, see [revisions](revisions-and-drafts.md#revisions). |
| P126 | A refused call shows a stack trace or a path on disk. | Outside client and MCP server | Information disclosure | Low | **Mitigated** | `McpServerTests` shows that an unknown tool, bad input and an unknown `read_reference` topic answer a tool error with a title, never a stack trace or a path. `McpReadToolTests` shows that an unknown application, someone else's draft and an unknown resource answer the authoring API's title, never a path. See [tools](mcp-server.md#tools). |
| P127 | The agent host acts beyond the author's grants, or for a person who has lost the author role. | Author and agent host | Elevation of privilege | High | **Gap** | Closed by [#2541](https://github.com/phuongnse/axis/issues/2541), which exchanges the author's session for a token with exactly the author's grants, and refuses an exchange for a person who has lost the author role. `AgentMcpClientTests` shows that a tool call for an author who lost the role ends the request `failed` with the outcome `tokenEnded`. |
| P128 | The stored refresh token is read from the request row. | Author and agent host | Information disclosure | High | **Gap** | The request row holds the refresh token encrypted with the tenant's data key, and a drop erases it, as `AuthoringRequestTests` shows. The engine's commit erases it when a request ends `noChange`, `accepted` or `failed`, as `AuthoringRequestEngineStateTests` and `EngineTurnRunAgentTests` show, and when the realm refuses it, as `AgentRequestTokenTests` shows. The gap stays until [#2541](https://github.com/phuongnse/axis/issues/2541) closes it. See [durable requests](authoring-requests.md#durable-requests). |
| P129 | The agent accepts a draft without auto-accept, without passing checks or without plan approval. | Author and agent host | Elevation of privilege | High | **Gap** | [#2549](https://github.com/phuongnse/axis/issues/2549) lets the agent accept only when auto-accept is on, the request asks for it, the last review passed and the author still has the role. [#2548](https://github.com/phuongnse/axis/issues/2548) lets only a publisher turn auto-accept on. [#2543](https://github.com/phuongnse/axis/issues/2543) makes no change before the author approves the plan. `McpAcceptDraftTests` shows that `accept_draft` refuses unless auto-accept is on, the request asked for it and its last check and review passed. `AgentAcceptingTests` shows, on the engine turn, that an agent accept refused because auto-accept is off leaves the request `ready` and is not asked again, and that a request that asked for auto-accept is not claimed in `awaitingApproval` before its author approves it. |
| P130 | One tenant's long requests starve another tenant, or one request runs without bound. | Author and agent host | Denial of service | Medium | **Mitigated** | `AgentRequestLeaseTests` shows that a short request of one tenant reaches `awaitingApproval` before another tenant's long request has carried out three actions. `AgentRequestBudgetTests` shows that a call past the token budget is not sent, and that a request past its time limit, or a step running at it, stops as `failed` with its draft kept. See [budgets](authoring-requests.md#budgets). |
| P131 | Another author approves, changes or drops a person's request. | Author and agent host | Elevation of privilege | Medium | **Mitigated** | `AuthoringRequestTests` shows that another author cannot approve, change or drop a request, and that a person without the author role cannot send one. See [acting for the author](authoring-requests.md#acting-for-the-author). |
| P132 | An author denies having sent, approved or dropped a request. | Author and agent host | Repudiation | Low | **Mitigated** | `AuthoringRequestTests` shows that sending, approving and dropping each write one audit record with the author, the application and the request. See [audit](authoring-requests.md#audit). |
| P133 | Text in a resource, a module, the request or a tool output makes the agent act beyond the request. | Agent host and model provider | Tampering | High | **Gap** | Planning and review only read, and working writes only its own draft. `AgentPlanningTests`, `AgentWorkingTests` and `AgentReviewingTests` show that a call outside a step's tools never reaches the MCP server. See [states](authoring-requests.md#states). The accept rules ([#2549](https://github.com/phuongnse/axis/issues/2549)) and the fix-round budget are still planned. |
| P134 | Tenant data, secrets or people's names reach the model. | Agent host and model provider | Information disclosure | High | **Mitigated** | `AgentPlanningModelInputTests` shows that the messages a planning step sends to the adapter hold no record value, secret, binding value or name of the author. `McpToolOutputTests` shows that no tool output holds a record value, secret or binding value. See [what reaches the model](authoring-requests.md#what-reaches-the-model). |
| P135 | A model API key appears in a log, a tool output or a request row. | Agent host and model provider | Information disclosure | High | **Gap** | `ModelAdapterKeyTests` shows that a key read from its file appears in no log line or exception message. `AiSettingsTests` shows that a bad AI setting stops the start with a message that holds no value or key. `TenantModelKeyTests` shows that the audit records of a tenant's own key hold no key value. `AgentTenantModelKeyTests` shows that no log line holds a tenant's key. [#2537](https://github.com/phuongnse/axis/issues/2537) keeps secrets out of tool output. |
| P136 | The model provider keeps or trains on the configuration Axis sends. | Agent host and model provider | Information disclosure | Medium | **Delegated** | The operator chooses the binding and its provider, and so the provider's terms. See [model bindings](model-bindings.md#bindings). |
| P143 | A tenant's own model key is sent on another tenant's calls, or a stored key is used with `Ai:AllowTenantKeys` off. | Agent host and model provider | Elevation of privilege | High | **Mitigated** | `AgentTenantModelKeyTests` shows that with the setting on, a call for the tenant with a key sends that key and a call for another tenant sends the installation's key, that a removed key is not sent from the next call, and that with the setting off a stored key is not sent. A test of `AgentTokenUsageTests` shows that on the engine turn a stored tenant key is never sent, with a plan session for two directory tenants. See [a tenant's own key](model-bindings.md#a-tenants-own-key). |
| P137 | A forged, another tenant's or another person's `Mcp-Session-Id` is accepted. | Outside client and MCP server | Spoofing | Medium | **Mitigated** | `McpServerTests` shows that an altered session id answers `404`, and `McpSessionTests` that a session id of one tenant does not read on another. A session id also holds the person's subject and client id, which must match the token. See [sessions](mcp-server.md#route-and-transport). |
| P138 | A preview tenant serves the MCP server. | Outside client and MCP server | Elevation of privilege | Medium | **Mitigated** | `McpServerTests` shows that a preview tenant's host answers `404` on `/mcp` and on its metadata. See [route and transport](mcp-server.md#route-and-transport). |
| P140 | An anonymous registration gets a confidential client, another flow, a redirect address that is `http` and not loopback, or another scope. | Outside client and MCP server | Elevation of privilege | High | **Mitigated** | `TenantRealmAuthoringTests` shows that the realm refuses each of these at registration and creates no client. See [client registration](mcp-server.md#client-registration). |

Open threats, which no issue closes, see [threat model method](threat-model-method.md#how-it-is-filled):

- (Information disclosure, High) a model binding's endpoint may be a plain `http` address, which sends the key and the configuration without encryption.
- (Elevation of privilege, High) an AI approves its own plan or accepts its own draft by answering a gate in its client, see [tools](mcp-server.md#tools).
- (Elevation of privilege, High) an AI writes before its author approves the plan.
- (Elevation of privilege, Medium) `accept_draft` accepts a draft with an open blocking finding or no review, see [accepting](authoring-requests.md#accepting).
- (Spoofing, Medium) a gate's address leads the person off the tenant's host.
