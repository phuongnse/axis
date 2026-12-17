# The E2E stack

`scripts/e2e.sh` starts the whole stack that the Playwright journeys run against: a main server, a
journey server, the worker, the publisher, the purchasing system stub, NexKit's engine and the control plane. The specs that
need no server live in `tests/e2e/ui/` and run in the [`ui` check](development.md#ui-tests).

The main E2E server activates these applications in `ActivateOnStartup`, see
[startup activation](reference/host-settings.md#startup-activation), so the journeys run against real
metadata and records:

| Application                           | For                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `tests/e2e/fixtures/e2e-app`          | The platform journeys                                                                                                |
| `samples/apps/purchase-requests`      | The purchase request journeys                                                                                        |
| `samples/apps/leave-requests`         | The leave request journeys                                                                                           |
| `samples/apps/service-desk`           | The service desk journeys                                                                                            |
| `samples/apps/asset-management`       | The asset register and import journeys                                                                               |
| `tests/e2e/fixtures/subprocess-app`   | The process inspector's sub-process journey: a parent that starts a child on a 24-hour timer, both without a subject |
| `tests/e2e/fixtures/host-site-app`    | The journey that opens a site at its own host's root                                                                 |
| `tests/e2e/fixtures/organization-app` | The pages of `organization`, which it declares                                                                       |
| `tests/e2e/fixtures/approvals-app`    | The pages of `approvals`, which it declares with `organization`                                                      |

**Studio folders.** No spec writes a committed folder, so a spec that saves a resource in Studio never
changes a file under `samples/`.

- The main server's `Studio:Folders` lists only a copy of the purchase request sample, which
  `scripts/e2e.sh` makes in a temporary folder for each run, passes in `AXIS_E2E_STUDIO_FOLDER` and
  deletes on exit. The E2E settings blank the other entries of `appsettings.Development.json`. No spec
  writes to that copy.
- A spec that writes a Studio folder gives it a folder of its own. It copies the committed sample, or
  another folder it made, into a temporary folder, starts a server over it with `startServer`, and
  deletes the folder and stops the server when it ends. Tests in one file that change the same folder
  run in order, in one worker, under `test.describe.configure({ mode: 'default' })` or `serial`.
- No spec opens Studio on the main E2E server or names its folder, except `studio-new-application`,
  which only reads it to check that the main server offers no New application button.

The table lists every spec that starts its own server over a Studio folder. `scripts/check-docs.mjs`
fails when the table and the specs differ.

| Specs                                                                                                                                                                                                                                                                                                                                                   | Folder                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio`, `studio-form-editor`, `studio-page-editor`, `studio-process-editor`, `studio-process-redraw`, `studio-scenario`, `studio-new-resource`, `studio-tests`, `studio-auto-accept`, `studio-ask-ai`, `studio-history`, `studio-settings-journey`, `studio-subjectless-process`, `studio-module-form`, `studio-module-page` and `scroll-restoration` | A temporary copy of `samples/apps/purchase-requests`, without `texts/vi.json` for `studio-new-resource`. `studio-tests` also copies it again for its server with `Studio:Tests` off. `studio-ask-ai` gives its copy a new application id, and also starts a server without `Ai:DefaultBinding`. `studio-history` also gets a temporary `Studio:RevisionsPath` |
| `studio-module-entity`                                                                                                                                                                                                                                                                                                                                  | A temporary copy of `samples/apps/leave-requests`                                                                                                                                                                                                                                                                                                             |
| `studio-page-design` and `service-desk-scenarios`                                                                                                                                                                                                                                                                                                       | A temporary copy of `samples/apps/service-desk`, without its `scenarios` folder for `service-desk-scenarios`                                                                                                                                                                                                                                                  |
| `studio-module-pickers`, `studio-module-policy`, `studio-module-process`, `studio-module-process-policy` and `studio-module-text`                                                                                                                                                                                                                       | A temporary copy of `tests/e2e/fixtures/module-app`, and a temporary `Modules:Path` with the sample modules and the fixture module `checklists`                                                                                                                                                                                                               |
| `studio-module-contract`                                                                                                                                                                                                                                                                                                                                | A temporary copy of `tests/e2e/fixtures/approvals-app`                                                                                                                                                                                                                                                                                                        |
| `studio-new-application`, `studio-page-containers`, `studio-page-dashboard` and `studio-page-parameters`                                                                                                                                                                                                                                                | A temporary `Studio:ApplicationsPath`                                                                                                                                                                                                                                                                                                                         |
| `studio-entity-migrations`, `studio-entity-field-journey` and `purchase-request-release`                                                                                                                                                                                                                                                                | Folders under the test's output path, and for `purchase-request-release` a `Studio:RevisionsPath` there too                                                                                                                                                                                                                                                   |

The specs on the journey server, such as `service-desk-journey`, do not start their own server over a Studio
folder, so the table does not list them. Each builds its own application under the journey server's
applications folder, `AXIS_E2E_JOURNEY_APPLICATIONS`, see [journeys on the journey tenant](testing.md#journeys-on-the-journey-tenant).

**Activating another folder.** A spec can activate another folder during the run, to test releases.
The helper `tests/e2e/activate.ts` starts the built server once more on a spare port, with the same
settings as the E2E server and that folder in `ActivateOnStartup`, waits until `/health/ready`
answers, then stops that server. The E2E server reads the active release on each request, so it
serves the new release at once. The helper throws an error with the server output when the folder
does not activate. Only the spec that needs it uses `tests/e2e/fixtures/release-app`, so the other
specs see no change. A spec's own server activates `ActivateOnStartup__0` in every tenant, the
preview one included, so only `purchase-request-release` may leave it unset, and
`startup-activation.test.ts` checks this.

**The worker.** The E2E run starts the worker against the same database, with a 5 second lease and a
delivery limit of 2, so that a failing webhook becomes a dead letter after one 30 second backoff
instead of about 7.5 minutes. A spec can restart the worker: it writes the restart file that
`scripts/e2e.sh` names, then stops the worker process, and the script starts a new one. A worker that
stops with no restart request fails the run.

**The journey tenant.** The E2E run also serves a third tenant, `journey`, so that a Studio journey
builds a whole application and publishes it with no clash with the committed samples on the main
tenant.

- `scripts/e2e.sh` creates its database `axis_journey` and its roles `axis_journey_schema` and
  `axis_journey_runtime` through `psql`, so Docker Compose, `scripts/dev.sh` and `init-roles.sql`
  stay as they are.
- A second server serves it on the loopback address `127.0.0.2`, because the worker and the publisher
  reject two tenants that share a host. Playwright starts it after the main server, so the platform
  migrations of the two never race, and the two share the platform database.
- The journey server runs in the `Testing` environment, because `appsettings.Development.json` would
  add the `default` tenant, the startup activation and the Studio folders. It sets
  `Studio:ApplicationsPath` to a temporary folder, has no preview tenant or bindings, and sets
  `Console:OperatorRole` to `platform-operator`, so the operator console answers there.
- Only startup activation migrates a tenant database, so the journey server activates one
  application at start, `tests/e2e/fixtures/journey-base`, which holds only a manifest and clashes
  with no sample.
- The setup step signs in, on the journey host, the author, the requester, the service desk lead,
  the agent, the approver, the asset manager, the employee, the auditor, the department managers and
  the platform operator, and saves those sessions apart from the sessions of the main host.
- The worker and the publisher serve the journey tenant too, and the run fails when the worker log
  lacks `Tenant journey is ready for work` or the publisher log lacks `journey ready`.

**The tenant create spec** serves the tenant it creates. After `tenant create` it starts one more
server in `Testing` with `Tenancy:Source=directory`, which reads `operator-made` from the tenant
directory. The server listens on https at `AXIS_E2E_TENANT_HTTPS_PORT`, with a certificate that
`scripts/e2e.sh` makes for each run, and stops when the test ends. The spec's browser maps
`operator-made.localhost` on port 443 to that port and accepts the certificate, so a person signs in
on the tenant host with no port in the address. No redirect address is added by hand: only
`tenant create` writes them.

**The package runners spec** creates the tenant `runners-made` and serves it from a directory server on the port offset
17, so that its sign-in and runner clients live in a realm of their own and not in the main E2E tenant's. The first administrator
adds a runner on `/users`, reads the one-time secret from the dialog, copies it and checks the
clipboard holds the same text, and closes the dialog, after which the secret is gone from the page. The administrator
then revokes the runner from its row and the row leaves the list. The browser context is granted the clipboard
permissions.

**The new package spec** creates the tenant `packages-made` and serves it from a directory server on the port offset
11, with a temporary `Studio:ApplicationsPath`. The developer creates a TypeScript package and a Python package,
`checks`, and adds a test file to it. The build and the test run of the Python package need a package host and a
publisher that the shared stack does not start, so the spec starts its own. The package host is `Axis.PackageHost host`
on a spare loopback port, started by `tests/e2e/package-host.ts`. Its `PackageBuild:Trivy` is a stub that reports no
findings, as the integration tests' `StubTrivy` does. The publisher comes from `startSpecPublisher`, with application
packages on and `Extensions:Runners:Application` set to that host. It runs alone under the publishers' lock. The spec
stops the publisher and the package host when the build and the test run end.

**The Ask AI agent spec** plans a request for real. It runs `tenant create` for `ask-ai-agent`, on the host
`ask-ai-agent.eval.localhost`, and gives an author of that realm the author role and the agent client's roles mapper. Its
server starts on offset 9, from the directory, with Ask AI on through the scripted binding. The spec makes its own
certificate for `*.eval.localhost` with an authority of its own, not the run's `*.localhost` certificate, because
OpenSSL in the agent host refuses a wildcard with one label after it. A CONNECT proxy opens the tunnel from
`ask-ai-agent.eval.localhost:443` to the server's https port, so the agent host calls the tenant's `/mcp` at its own
address. The agent host is `Axis.Agent` in `Testing`, with `tests/e2e/agent-host.ts` and the scripted answers of a plan
per request: the first request's plan, a second request's plan and its new plan. A second author of the tenant, `colleague`,
has the author role too. The spec starts the agent host only after the request's page shows Planning, because a running
host could plan the request before the page's first read. The page then shows Awaiting approval with the plan. The
colleague opens that request and sees the plan with no actions. The author asks for another plan with a comment on the
second request, sees the new plan and drops it. The spec stops the agent host before the author approves the first
request, because a running host would carry it past Working, and the page then shows Working. A request whose compile
check fails in every fix round ends Failed, with its reason, its checks and its draft's diff. The layer test makes a
second application, `AskAiApprovals`, from the `approvals` template, which pins the organization module. The scripted
answers are a plan, a `write_layer` that adds a text field `costCentre` to the module's Department entity, the end of
work and a review that passes, in the review's shape. The author approves the plan, and the request reaches Ready with Checks Passed. Its diff
lists Department with `costCentre` marked Added, and the request stays Ready, for the browser tests that accept it. The
check runs the request's scenarios as a `test` publish request, so the spec starts a publisher of its own, with the
server's Studio settings, the scenario role, `AXIS_E2E_SCENARIO_DATABASE`, and the runtime role, `AXIS_E2E_DATABASE`, for
the accept's write lock, from just before it approves the plan until the request reads Ready, and again from just
before the author's Accept until the accept ends, because the publisher runs the accept too. That publisher serves
every directory tenant, so `startPublisher` holds a PostgreSQL advisory lock for each publisher's life: this one takes
it exclusively, and the publishers of the cell specs share it. The colleague then opens that ready request and sees its
diff and no bar. The accept test runs after that one. The author
clicks Accept, sees Accepted, and finds the accept's revision first in History, as 'Accept draft' through Studio. The
author signs in once, because a code cannot be used twice within its period. The spec stops the publisher, the proxy,
its browser and its server when the test ends. Its sign-in, Ask AI and publisher helpers come from
`tests/e2e/ai-authoring.ts`, and it holds the AI authoring lock for its whole run, see the AI authoring journey spec.

**The AI authoring journey spec** runs on the tenant `ai-journey`, on the host `ai-journey.eval.localhost`, with its
server on the port offset 10. It proves the director flow, from the request to the publish. It has the same agent host,
certificate and proxy as the Ask AI agent spec. Its author has
the author role and the publisher role, which `Studio:PublisherRole` reads, so the author may publish. The spec makes an
application from the built-in `approvals` template and gives the first test's scripted answers, in order: a plan, a
`write_layer` that adds the approver kind `director` to the module's `ApprovalStep` with its label, which makes the request's
draft, a read of the employee role through that draft, two
`write_resource` calls that add the same label to the application's `en` and `vi` texts, a scenario, the end of the work
and a review that passes, in the review's shape. The label's text key is `approvalStep.approver.director`, which is not under the module's
`approvals.` prefix, because an application text may not start with the prefix of a module it uses. The scenario,
`DirectorApprovesLargeRequests`, says that a request of 1500 needs the line manager and then the director, and that a
request of 500 needs the line manager alone. The diff marks whole fields of a keyed list, not the values of an enum, so
the layer marks `approver` Changed and not `director`. The spec checks that mark, that `director` is in the opened diff
of that field, and that the scenario has its own block. It checks these in light mode and, after a reload, in dark mode,
on the same request, so the request runs once. The three tests are: the author asks for the plan, approves it, and
the request reaches Ready with Checks Passed; a colleague changes the employee role, and the author's Accept shows the
conflict and the colleague's revision stays the newest; the colleague undoes the change, and the author accepts and
publishes one active release. The refused request and the outside MCP client are in the AI authoring refusals spec, below.

**The AI authoring refusals spec** runs on the tenant `ai-refusals`, on the host `ai-refusals.eval.localhost`, with its
server on the port offset 16. It proves that the approvals contract refuses a request, and that an outside client's change
cannot be accepted before its request is ready. It has the same setup as the journey spec, from `startAuthoringTenant`, and shares no state with it. Its `beforeAll` makes an application of its own, `AiRefusals`, from the built-in `approvals` template. Its author
has the author role alone, so the author asks for requests and approves their plans. A `developer@` account has the author
role. A new application has no revision until its first write, and the tests compare the newest revision, so the
`beforeAll` first writes the employee role's label with the value it already has. That write changes nothing, but it
records the template as the start of history. The first test lets a requester decide their own request. A second agent
host, with `Ai:FixRounds` 1, answers a plan, a `write_layer` that sets the `route` step's `toAdmin` branch of the module's
`RequestApproval` to `approverUser == null`, the end of the work and a fix round that changes nothing. The contract
scenario `RequesterCannotDecideOwnRequest` fails in the checks, so the request reads Failed, with its failure and its
checks, in light and dark mode, and it offers no Accept. The newest revision stays the same, and `RequestApproval` has no
customization layer in the application. The second test is an outside MCP client. Its steps come from `tests/e2e/mcp-client.ts`, which the own-key journey spec also uses. `tenant create` makes the first
administrator, `first-admin@ai-refusals.test`, and the `developer@` account has the author role, so no other account's code
is reused. A registration at the realm's `clients-registrations/openid-connect`, as a public client for the code flow and
the scope `axis:authoring`, answers 403 under the default `Ai:OutsideClients` value `none`. The administrator signs in,
chooses All in Connected apps and saves, and a reload in dark mode still shows All. The same registration then answers
201. `mapPlatformRoles` in `scripts/lib/ai-eval-stack.mjs` gives the registered client's tokens the person's roles, as it
does for the agent client, because a registered client has no full scope. The developer signs in through the client with
PKCE and clicks Allow on the consent screen, and the client's `initialize` on `/mcp` answers 200. The client then calls
`propose_plan` with a plan that adds the approver kind. The request waits for its approval. The developer signs in to
Axis in a browser of their own, with a code that differs from the PKCE step's, as `nextTotp` gives it, opens the request's
page and clicks Approve plan. The request then reads `working`. The client calls the MCP tools with `authoringRequest`: a
`write_layer` of `ApprovalStep` that adds the approver kind `generalDirector`, which makes the request's draft, a
`write_resource` of each of the two texts and of the scenario `GeneralDirectorApprovesLargeRequests`, `validate_draft` and
`run_scenarios`. `validate_draft` reports no error, which moves the request to `checking`. The scenario run goes through the spec's publisher and ends
`succeeded`, with every scenario `passed`, the module's contract scenarios included. Its `accept_draft` is refused with
"The authoring request is not ready.", because the request is checking and not ready, and the newest revision stays the
same. The spec stops
each agent host once its request reads Ready or Failed, because the scripted answers are used up by then. All four AI
authoring specs hold one exclusive lock, `holdAiSpecLock`, for their whole run, because an agent host serves every
directory tenant, so these specs run one after the other.

**The AI authoring own-key journey spec** runs on the tenant `ai-own-key`, with its server on the port offset 18. It proves
that an author's AI request runs on the author's own sealed key, from a plan with a question to a Ready draft. The scripted
binding gets a `KeyFile` on the server and the agent host, and the agent host gets a P-256 host key that the spec generates,
so each session runs only on the author's connection. The first test is the denied case: before the author has a connection,
Ask AI shows the AI connection part and no request form. The second test connects the author's key and runs the request to
Ready. The host starts first, and the spec waits for `/api/agent-host/key`
before the author adds the secret `ANTHROPIC_KEY` and an Anthropic connection on the Account page. The scripted plan has a
question, so the page shows Questions and '1 question to answer'. The author clicks Answer…, the feed shows a Change of plan
part, and the new plan shows its other groups. The author approves with a publisher running, and the request reaches Ready,
which needs the host to open the sealed key. The Work part's History shows the plan, the writes, the check and the review, and
the Review group's Outcome shows the suggestion that the passed review left open. The third test previews the Ready draft into the preview tenant `ai-own-key-preview`. `startAuthoringTenant` makes that tenant before the server starts, so Preview the draft shows. With a publisher running, the preview succeeds, and its link goes to the Approvals site on the preview host. The scenario's header counts its added lines, and its line diff shows an added line. The ApprovalStep block holds `chiefFinancialOfficer`. The author accepts the draft, and the page reads Accepted. The bell's 'Draft ready to accept' row has no Needs action tag, and its click opens the request. The fourth test is an outside app's request. The first administrator allows all clients in
Connected apps, and the client `Journey helper` registers. The author signs in through the client with PKCE. The client calls
`propose_plan`, and the author approves the plan on the request's page, with the spec's publisher already running, so no other publisher claims the request's checks. The client then writes the approver kind
`generalDirector` to `ApprovalStep`, both texts and a scenario through its request. `validate_draft` reports no error, which
moves the request to `checking`. A new agent host with one scripted review answer then runs, with a publisher. It checks and
reviews the request on the author's key, and the request reaches Ready. The Review group's Outcome reads Passed, and the
heading names `Journey helper`. The outside client steps come from `tests/e2e/mcp-client.ts`.

**The package run spec** runs on the tenant `packages-run`, on the host `packages-run.localhost`, with its server on the
port offset 12. The shared publisher of the E2E stack has application packages off and reads no directory tenant, so the
spec starts its own Node.js package host, `Axis.PackageHost host`, with a stub Trivy that reports no findings. It also
starts its own publisher with `Extensions:ApplicationPackages` on and `Extensions:Runners:Application` set to that host. The publisher takes the
publishers' lock alone, so no cell spec runs with it. A developer with the author and developer roles makes a TypeScript
package from the starter. The first test saves the input `{ "text": "hello" }` as `greeting` through Manage saved inputs…,
reloads and finds it in Saved input. The second test runs the starter's `echo` and expects Succeeded, the output JSON with
`"text": "hello"`, and the host's line in the Log that says it installed the dependencies of the lock.

**The cell console spec** starts a server of its own in `Testing`, on the next port offset, with the
`Cell:*` settings of a cell, `Cell:ConsoleHost` set to `console.localhost` and the secret of the
`axis-cell-console` client. The spec's browser maps `console.localhost` and the tenant host on
port 443 to that server. The operator signs in through the `axis-operators` realm with a password and
a code, and a user of the tenant it creates is refused on the console host. Its server and publisher get the
`Cell:ExportStorage` settings of the MinIO that `scripts/e2e.sh` starts, and the spec exports a tenant and downloads
the ZIP after the warning. Both cell specs start their server, publisher and browser through `tests/e2e/cell.ts`. Their publishers take the publisher lock shared, so a cell spec waits while the publisher of either AI
authoring spec runs, and the two cell specs run side by side.

**The cell quota journey** runs a cell on the port offset after the cell console spec's, with a server that reads the
tenant directory every 2 seconds, so a new tenant and a changed quota take effect within seconds. It signs in as an
operator account of its own in the `axis-operators` realm, because the cell console spec may sign the development
operator in at the same moment and Keycloak refuses one code twice in a period. The operator creates two tenants from
the built-in `approvals` application in the Create tenant dialog, and each first administrator gives themselves the
application's `admin` role and saves a department. No worker samples the directory tenants of the run, so the spec
writes each tenant's storage sample to `platform.tenant_usage_latest` from the size of its database, and the operator
sets one tenant's storage quota below it. That tenant's next save is refused with the quota title and the other tenant's
save goes through. The operator then exports the first tenant, downloads the ZIP after the warning and deletes the
tenant. The grace period is 7 days, so the spec moves the tenant's `delete_after` back and waits for the publisher's
purge job, after which the tenant's host answers `404`.

**The sign-up journey** serves a cell on the port offset 13, whose `Cell:InternalUrl` is `https://localhost:<its https
port>` and which asks for no client certificate. It starts a control plane of its own, with the databases
`axis_cp_journey` and `axis_dir_journey`, the tenant domain `localhost` and the Approvals application on offer. It does
not use the shared control plane, which `sign-up.spec.ts` needs with no cell. The control plane gets its operator client
from `cell operator client add`, and its token URL is a small https proxy to Keycloak that keeps Keycloak's host, so the
token's issuer matches the cell's. The control plane trusts and presents the run's certificate. A person signs up with
Approvals chosen, confirms from Mailpit and the progress page reaches ready with no SQL, because the cell creates the
tenant through the provisioning API. The spec then opens the tenant host's sign-in route in the cell's browser and
expects an answer other than `404`. The journey goes on with the person's invitation: the spec takes the identity
provider's action link from the newest Mailpit email to the person that has one, sets a password and an authenticator
there, and signs in on the tenant's host. As the first administrator, the person gives themselves the Approvals roles
`admin` and `employee` on the users page, creates a request type and submits a request, which shows that the process
has started. The trial then ends by SQL: the spec moves the subscription's `next_at` and `trial_ends_at` into the past
and backdates the last `advanceSubscriptions` job, so the control plane's clock makes the tenant read-only. The tenant
shows the read-only banner, a save of a new request is refused with the banner's title in the form's error area, and
the administrator starts an export on the users page and downloads its ZIP.

**The billing journey** serves a cell on the port offset 15 and starts a control plane of its own, with the databases
`axis_cp_billing` and `axis_dir_billing`, the same cell link as the sign-up journey and a paid plan `team` beside the
trial. It signs up and takes the invitation through the same helpers as the sign-up journey, in `tests/e2e/trial-tenant.ts`.
The control plane's billing API and events point at a fake billing system, `tests/e2e/billing-system.ts`. That is one https
server on the run's certificate. It is the operator's identity provider, with its own OpenID discovery document and signing
key, because the E2E Keycloak serves only http and the control plane needs https sign-in metadata. It signs the billing
client's tokens itself, and it receives the control plane's events, keeping each one only when its Standard Webhooks
signature checks. The control plane trusts the run's certificate through `SSL_CERT_FILE`, and it gets the events secret
through the environment, as the cell's secret does. The spec waits for the signed `tenant.created` event of the new trial
tenant and submits a request. It then calls the billing API as the billing system does: it sets the `team` plan and a
paid-through date 30 days ahead, and the Plan and usage section shows Team with the plan's users quota, while the request
of the trial is still listed. The clock moves by SQL, as in the sign-up journey: the spec moves the subscription's
`paid_through` and `next_at` into the past and backdates the last `advanceSubscriptions` job, once for past due and once
for read-only. The billing system has received a state change for each move, the tenant shows the read-only banner, and a
save is refused. A new paid-through date makes the subscription active, the banner goes and a new request saves.

**The operator's new terms journey** serves its tenant `new-terms-made` from a directory server on the port offset 14, with
the cell settings, `Cell:InternalUrl` set to `https://localhost:<its https port>` and a 2-second refresh of the tenant
directory. The spec creates the tenant with `tenant create` and a member who is not an administrator. It sets a newer terms
version through the cell's provisioning route, `PUT /api/cell/tenants/{id}/operator-terms`, with a bearer token of an
operator client from `cell operator client add`, and waits for the gate's `403` with the reason `operator-terms-pending`.
The administrator then sees only the acceptance page and accepts it with the keyboard alone. A reload and a new sign-in in
a fresh browser show the shell, the member sees the shell throughout, and the provisioning read of acceptances lists one
acceptance of the terms, with the privacy version that was sent.

**The purchasing system.** The E2E run starts the [purchasing system stub](testing.md#purchasing-system-stub)
from the build output, and fails if it does not answer. Specs find it at `AXIS_E2E_PURCHASING_URL`.
The E2E server and worker run in the `Development` environment, because only Development lets a
connector call an `http` URL. Their `PurchasingSystemUrl`, `PurchasingSystemTokenUrl`,
`PurchasingSystemClientId` and `PurchasingSystemClientSecret` bindings point at the stub and hold its
default credentials, so an approved purchase request signs in and creates its purchase order there.
The E2E server, worker and publisher also hold the `PurchaseRequestApprovedWebhookUrl` and
`PurchaseRequestApprovedWebhookSecret` bindings, which point at the stub, where the sample's approval
webhook delivers.

**The control plane.** The E2E run starts the [control plane](reference/control-plane.md) from the build
output on `AXIS_E2E_CONTROL_PLANE_PORT` (default 5290), and fails if it does not answer. Specs find it at
`AXIS_E2E_CONTROL_PLANE_URL`. It runs in `Testing`, with its own database `axis_controlplane` and the region
directory's database `axis_directory`, both created through `psql`. The sign-up journey runs a second one of its own. It uses the `InMemory` DNS provider and sends
its emails to the run's Mailpit, and the links in them start with `AXIS_E2E_CONTROL_PLANE_URL`. It has a test challenge
key and the document settings, so the sign-up page solves a real challenge and sends the document versions. Specs read Mailpit
at `AXIS_E2E_MAILPIT_URL`, through `tests/e2e/mailpit.ts`. It serves the
[sign-up page](reference/sign-up.md#the-page), and the sign-up spec seeds its own tenant in the directory, so the
subdomain check finds a taken name.

**Logs.** The worker output goes to `artifacts/logs/e2e-worker.log`, the journey server output to
`artifacts/logs/e2e-journey-server.log`, the stub output to `artifacts/logs/e2e-purchasing.log` and the control
plane output to `artifacts/logs/e2e-controlplane.log`. The sign-up journey's control plane writes to
`artifacts/logs/e2e-controlplane-journey.log`, and the billing journey's to `artifacts/logs/e2e-controlplane-billing.log`. Each spec's directory server writes to `artifacts/logs/e2e-directory-server-<offset>.log`, by its port offset.
