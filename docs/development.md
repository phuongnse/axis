# Development

This page says how to run Axis on one machine and what each script does. The Docker Compose stack, the
database roles and the Keycloak realms with their users are in
[development services](development-services.md). Production installs follow [installation](reference/installation.md), the short list of commands is
in [AGENTS.md](../AGENTS.md#commands), and the test levels and rules are in [testing](testing.md).

## Hosts

This section says which machines run the scripts, so a developer knows before running `scripts/setup.sh`.
The scripts run on Linux, on macOS and on Windows inside WSL2, the same Linux that Docker Desktop uses there.
Native Windows, such as Git Bash, is not supported yet. There `scripts/setup.sh` stops with an "Unsupported
operating system" error, because `install_tools` in `scripts/lib/tools.sh` installs its pinned tools only on
Linux and macOS.

Every text file has LF line endings in Git and in every working tree, on every host. The
[`.gitattributes`](../.gitattributes) file sets `* text=auto eol=lf`, which overrides the Git setting `core.autocrlf`
that some Windows installs turn on. Use one Git per checkout. Under WSL2, use the Git inside WSL2 on a checkout in
the Linux file system. Git from two systems on one checkout leaves the index's file stats stale, so `git status`
lists unchanged files as changed.

## Scripts

The scripts build, check and run Axis, and NexKit and CI run the same ones as their checks. Run them
from the repository root. NexKit and CI run the scripts from `scripts/setup.sh` to
`scripts/smoke.sh`; the others say which workflow or script runs them, or that they run on demand only.

| Script                          | What it does                                                                                                                                                      | Needs                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `scripts/setup.sh`              | Restores .NET and npm packages, the Playwright browser, the pinned Helm tools, the wheels of the Python samples, gVisor on Linux and, on CI, the container images  | Network, Python 3, pip |
| `scripts/build.sh`              | Builds the SPA with its checks, the licence lists, the Keycloak themes and the solution, and installs the samples and writes the OpenAPI document in `artifacts/` | Python 3, pip          |
| `scripts/lint.sh`               | Format, analyzer and type checks, the code checks of the SPA and the tests, the docs checks and the Helm lint                                                     |                        |
| `scripts/test.sh`               | .NET unit tests, the control plane's unit tests, the C# sample package's tests, Vitest, the scripts' own tests and promtool's test of the alert rules                                                                                | Python 3, pip          |
| `scripts/integration.sh`        | .NET tests and every sample's test scenarios on real PostgreSQL and Keycloak                                                                                      | Docker, Python 3, pip  |
| `scripts/e2e.sh`                | Playwright against the full stack                                                                                                                                 | Docker                 |
| `scripts/ui.sh`                 | The Playwright specs that need no server: the design system's previews, its contrast and its dev server, and the select helper's test                             |                        |
| `scripts/smoke.sh`              | Smoke tests of `scripts/dev.sh`, Compose, the production images and the on-premises install                                                                       | Docker                 |
| `scripts/performance.sh`        | The `*PerformanceTests` classes alone, as the performance workflow runs them                                                                                      | Docker                 |
| `scripts/design-system.sh`      | Builds the design-system bundle into `artifacts/design-system` and checks it. `scripts/ui.sh` runs it before its specs, see [widget previews](reference/widget-previews.md) |                        |
| `scripts/scan.sh`               | NuGet and npm vulnerability scan                                                                                                                                  | Network                |
| `scripts/scan-images.sh`        | Vulnerability scan of the production images and the identity provider image                                                                                       | Docker, network        |
| `scripts/docs-audit.mjs`        | The docs audit of `docs-audit.yml`: picks a run's pages, reads them, opens issues, picks link homes                                                               | Network                |
| `scripts/check-issue-links.mjs` | Lists open issues' links to a missing file or heading of `main`, with git's facts, and relinks them                                                               | Network                |
| `scripts/shard-durations.mjs`   | CI's [shard durations](#shards) job: refreshes durations from recent runs, opens or updates their issue                                                           | Network                |
| `scripts/load.sh`               | The load test against the reference stack                                                                                                                         | Docker                 |
| `scripts/load-cell.sh`          | The cell load test against a staging cell                                                                                                                         | Docker, network        |
| `scripts/reached-tests.mjs`     | On demand only: lists the Vitest tests and Playwright specs that a change reaches, with the commands that run them, see [the tests a change reaches](#tests-a-change-reaches) |                        |
| `scripts/ai-eval.sh`            | On demand only: the authoring eval against one model binding, see [the authoring eval](reference/model-bindings.md#the-authoring-eval)                            | Docker, network        |
| `scripts/dev.sh`                | The local stack with hot reload, see [hot reload](dev-script.md#hot-reload-with-scriptsdevsh)                                                                                  | Docker                 |

### Setup

`scripts/setup.sh` restores the .NET and npm packages and the Playwright browser, downloads the wheels that the Python sample packages lock into `~/.cache/axis-tools/wheels`, and installs pinned Helm,
kubeconform, promtool and the Kubernetes schemas into `~/.cache/axis-tools`. Each step and download gets up to 4 tries,
with waits of 15, 30 and 60 seconds, so a short `403` is retried. A try of a restore or install step stops
after 10 minutes, or runs with no limit on stock macOS, which lacks `timeout`. A download gives up after 30
seconds without a connection or 5 minutes. A service that does not answer fails its try in time for the
next. See [D147](decisions/d147-a-run-downloads-only-what-the-caches-miss-and-a-transient-stop-runs-again-after-a-wait.md).

On Linux with a reachable Docker, setup also registers gVisor's `runsc` runtime with Docker, which the `application-packages` profile of the
[Compose example](reference/installation-on-premises.md#on-premises) and the `onprem` test need. `scripts/lib/tools.sh` pins the release, downloads `runsc` for the machine's
architecture into `~/.cache/axis-tools/gvisor-<release>`, which NexKit's `tools` cache entry restores, and checks it against the SHA-512 that the release publishes. A
download that does not match stops setup and installs nothing. Setup then copies the binary to `/usr/local/bin` with `sudo` unless it runs as root, runs `runsc install`
and reloads Docker. It skips all of this when Docker already lists `runsc`, so a second run downloads nothing and changes nothing. On macOS, and when Docker is not reachable, it prints a note and skips gVisor.
With rootless Docker or Docker Desktop, `runsc install` writes a `daemon.json` that the daemon does not read, and
Docker has no system unit to reload, so setup warns that `runsc` is still missing and goes on.

On CI, setup also keeps every container image that the integration, E2E and smoke checks pull, the ones listed in
`scripts/docker-images.json`, in one archive in `~/.cache/axis-docker`, which NexKit's `docker` cache entry restores, as
[D147](decisions/d147-a-run-downloads-only-what-the-caches-miss-and-a-transient-stop-runs-again-after-a-wait.md)
agrees. One archive stores each layer that images share once. Setup pulls only the images the archive lacks and saves
the whole set again, so every job leaves the full set in the folder. Each try of a pull has the same time limit as
a restore step, so a registry that stalls fails the try and the next one starts, while the write of the archive has
none. An image that still fails to pull is left out with a warning, and the job goes on: the suite that needs it pulls it itself. A test fails when a fixture, a Compose
file, the `Dockerfile` or a test script names an image that the list lacks.

### Build

`scripts/build.sh` runs these steps in order, and fails at the first that fails:

1. It type-checks the SPA with `tsc -b`, which also checks the test files, and then bundles it with Vite into
   the server web root. It runs the [bundle check](#bundle-budget) and the
   [font check](#fonts-and-the-keycloak-theme). With `--no-type-check`, which `scripts/e2e.sh` passes, it bundles
   without the type check. The `Dockerfile` bundles the same way, so a type error fails only the build and lint checks.
2. It writes the open source licence lists with `scripts/write-licences.mjs`: the public
   `wwwroot/licences.json` without versions, and the gitignored `src/Axis.Server/licences.json` with
   them. It fails when either list has no npm or no NuGet entries.
3. It builds the Keycloak login theme `axis` into `artifacts/keycloak-theme/axis/login`, and the email
   theme `axis` beside it, and checks their files and fonts.
4. It builds the [sign-up page](reference/sign-up.md#the-page) into the control plane's web root,
   `controlplane/src/Axis.ControlPlane/wwwroot`, and checks that `sign-up.html` is there and runs the
   [font check](#fonts-and-the-keycloak-theme) on the folder.
5. It installs the Python and the TypeScript sample extension packages in `artifacts/extensions` with their libraries, the Python one offline from the wheels that [setup](#setup) keeps and
   the TypeScript one offline from the tarball in its folder, with no scan, and checks their files. Then it builds the .NET solution, which installs the C# sample there, see [the sample packages](reference/extension-packages.md#sample-and-test-packages).
6. It installs the built-in and sample modules in `artifacts/modules`, and the built-in applications
   in `artifacts/templates`.
7. It writes the server's OpenAPI 3.1 document to `artifacts/openapi/axis-server.json`, and fails when
   the file is missing. The `tests/Axis.OpenApiDocument` console writes it: it starts the server in
   memory with the settings of the server unit tests and takes the document from the generator of
   `Microsoft.AspNetCore.OpenApi`. The server registers the generator and serves no document.

**Globalization.** `Directory.Build.props` builds every project with invariant globalization, except on
native Windows. .NET on native Windows needs ICU to find an IANA time zone such as `Asia/Ho_Chi_Minh`, and
the samples name one. Builds on Linux, on macOS, inside WSL2, which is Linux, and in the images stay invariant.

#### Bundle budget

The bundle budget keeps the SPA's first load small. The main bundle is the entry script of
`index.html` and the scripts it preloads, gzipped. It may grow by 50 KB over the baseline that
`web/bundle-budget.json` holds. These parts load in chunks of their own, apart from the main bundle:

| Chunk                             | What it holds                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| `assets/ChartDrawing-*.js`        | The chart library, loaded lazily                                                          |
| `assets/StudioPageDesign-*.js`    | The page designer's canvas and palette, loaded when the Design tab opens                  |
| `assets/StudioFormDesign-*.js`    | The form designer's Design tab, loaded when it first opens                                |
| `assets/StudioProcessDesign-*.js` | The process designer's Design tab, loaded when it first opens                             |
| `assets/DragAndDrop-*.js`         | The drag and drop library `@dnd-kit`, which the designers and a table's reordering share  |
| `assets/ProcessLayout-*.js`       | The graph layout library `elkjs`, loaded when a page first draws a process or a lifecycle |

[`scripts/check-bundle.mjs`](../scripts/check-bundle.mjs) runs after the SPA build. It prints the
sizes and fails when the main bundle is over budget, when the chart, page design, process design, drag
and drop or process layout chunk is missing, or when any of them is among the main bundle files. Do not raise the
budget to make the check pass: find what grew.

#### Fonts and the Keycloak theme

[`scripts/check-fonts.mjs`](../scripts/check-fonts.mjs) runs on the SPA build output, on
`artifacts/keycloak-theme/axis/login/resources` and on the control plane's web root. It lists the font files in `assets/` and fails when a
file is not IBM Plex Sans or IBM Plex Mono in the Latin, Latin Extended or Vietnamese subset, when one
of the six combinations has no `.woff2` file, or when a licence text is missing from `fonts/`. The
build also fails when the login theme has no `theme.properties`, `login.ftl` or
`resources/assets/axis-sign-in.js`. The theme has no size budget.

### Lint

`scripts/lint.sh` runs these checks:

- the `dotnet format` check, oxlint, and the TypeScript and Prettier checks;
- that no file under `tests/` or `web/` but `web/src/test/antd.ts` names an `ant-` class, and that
  oxlint, with the locator rule of Axis's plugin on `tests/e2e`, finds every Playwright locator matching a string name or text exactly, see
  [Testing](testing.md#rules-for-tests);
- that oxlint's `axis/wait-for-state` refuses `waitForTimeout`, and `isVisible()`, `isHidden()` or `count()`
  in the condition of an `if`, a ternary or a loop outside a `toPass` or `expect.poll` callback, in every
  Playwright spec and helper under `tests/e2e`, see [Testing](testing.md#rules-for-tests);
- that oxlint's `axis/platform-texts` refuses a platform text written out in place of its key, in every
  Playwright spec and helper under `tests/e2e`, in the Vitest test files under `web/`, and in the shared
  helpers under `web/src/test/`, see [Testing](testing.md#rules-for-tests);
- that no file under `web/` writes raw HTML and that the SPA has no code that a key such as
  `__proto__` can turn into prototype pollution. Oxlint runs these rules. The exception to a security
  rule is an `overrides` entry in `web/.oxlintrc.json` with its reason, and `scripts/lint.sh` refuses
  a disable comment that names one or names no rule;
- that `web/` uses `AxisButton`, `AxisAlert`, `AxisTable` and the colour tokens in place of Ant Design's own.
  Oxlint runs these rules too, and a use that predates them carries a disable comment with its reason, see
  [shared widgets](reference/shared-widgets.md#what-the-build-checks);
- that no test outside a `*PerformanceTests` class measures elapsed time;
- that no test outside `MinioFixture` makes its own S3 client;
- that no .NET test asserts `Assert.True` or `Assert.False` over `DeepEquals`, which
  `scripts/check-test-assertions.mjs` checks, see [Testing](testing.md#rules-for-tests);
- that no .NET test asserts `Assert.True` or `Assert.False` with no message over `&&`, `||` or a LINQ call,
  which `scripts/check-test-assertions.mjs` checks, see [Testing](testing.md#rules-for-tests);
- that no .NET test checks an exit code outside `CommandAssert.Exit` or `AdminResult.AssertExit`, which
  `scripts/check-test-assertions.mjs` checks, see [Testing](testing.md#rules-for-tests);
- that no .NET test compares a problem's title outside the script's wording checks, which
  `scripts/check-test-assertions.mjs` checks, see [Testing](testing.md#rules-for-tests);
- that no code under `src/` or `controlplane/src/` builds a problem details answer outside `ProblemAnswer`, which
  `scripts/check-problem-types.mjs` checks, see [problem types](reference/problem-types.md#how-the-list-stays-true);
- that no .NET test takes a date from the real clock, see [Testing](testing.md#rules-for-tests);
- that no .NET test waits for a time outside `Polling` and `MinioFixture`'s retry pause, which
  `scripts/check-test-waits.mjs` checks, see [Testing](testing.md#rules-for-tests);
- that every test class of an integration project reaches a test container, and every performance class there is
  in the performance collection, which `scripts/check-integration-classes.mjs` checks, see
  [Testing](testing.md#rules-for-tests);
- that no control plane test under `controlplane/tests/` builds a PostgreSQL container of its own, through
  `PostgreSqlBuilder` or `PostgreSqlContainer`, see [Testing](testing.md#shared-test-services);
- that no Vitest test sleeps for a fixed time, which oxlint's `axis/no-sleep` checks, see
  [Testing](testing.md#rules-for-tests);
- that no two files have names that differ only in letter case, ignoring the extension, because such a pair
  collides on Windows;
- the Markdown link and anchor check and the docs structure check, see
  [writing the docs](writing-docs.md#how-the-docs-stay-correct);
- that the authoring eval's cases and its supported models list follow their schemas, see
  [the authoring eval](reference/model-bindings.md#the-authoring-eval);
- the Helm charts' lint and their check against the Kubernetes schemas.

### Unit tests

`scripts/test.sh` runs the .NET unit tests, `Axis.ControlPlane.Tests` of the control plane included,
the unit tests of the C# sample package, `samples/packages/PaymentReferences.Tests`, Vitest, the tests of the
scripts themselves and promtool's test of the alert rules, `tests/alerts/axis-alerts.test.yaml`, which uses the
promtool that [setup](#setup) installs. It first installs the built-in and sample modules
and the built-in applications in `artifacts/`, for the server tests. It also installs the TypeScript sample extension package there and runs its `node --test` unit test with the tests of the scripts. It then writes the server's
OpenAPI document with the `tests/Axis.OpenApiDocument` console, as [the build](#build) does, because
NexKit runs it without `scripts/build.sh`. `OpenApiDocumentTests` in `Axis.Server.Tests` reads that
file and compares it with the routes the server maps. It fails when a route is missing from the
document or the document lists a route the server does not map, and it names each endpoint left out
on purpose with a reason. `RouteTableDocTests` reads the same file and every `Route` table and route
heading under `docs/`. It fails, naming each route, when one side has a route that the other lacks.
See [how the docs stay correct](writing-docs.md#how-the-docs-stay-correct).

`scripts/test.sh` finds the scripts' own tests by name, so a new test file runs without a change to the script.
It runs every `*.test.mjs` file under `scripts/`, except those under `scripts/fixtures/`. It also runs the
`*.test.ts` files at the top of `tests/e2e/` and the `*.test.mjs` files at the top of `tests/load/`. Each file runs in its own
`node --test` call, one after another. It skips the smoke tests that `scripts/smoke.sh` names, because the
[smoke tests](#smoke-tests) run those.

Set `AXIS_TEST_SHARD`, such as `AXIS_TEST_SHARD=2/3 scripts/test.sh`, to run one shard of these suites,
see [test runs and reports](#test-runs-and-reports).

When Vitest starts, it runs one worker for each GiB of free memory above 1 GiB, and no more workers than CPU
cores. The count is never below 2 or above 6. `vitestWorkers` in `web/vitestWorkers.ts` computes it, and
`web/vite.config.ts` passes it the free memory and the core count. A worker holds about 1 GB, so too many
workers swap on a machine that also runs the local stack. Workers that outnumber the cores also wait for a
CPU, which slows each test until it times out. A `--maxWorkers` flag on the command line overrides the number.

Vitest runs without the CSS of the `<style>` elements in the document head, which holds Ant Design's styles, because
jsdom matches every rule on each query. A test that checks a style calls `withAntdStyles()` from
`web/src/test/antdStyles.ts` at file scope or in a `describe`.

### Integration tests

`scripts/integration.sh` loads the [saved images](#setup), builds the Keycloak theme and [provider](reference/identity-provider.md#axiss-keycloak-provider), and installs the Python and the TypeScript sample packages as the [build](#build) does, then runs the .NET tests against real PostgreSQL
and Keycloak through Testcontainers. They also run the test scenarios of every application under
`samples/apps/` on that PostgreSQL, and the control plane's `Axis.ControlPlane.Integration.Tests`.
The performance tests, whose class names end in `PerformanceTests`, stay out: `scripts/performance.sh`
runs them.

- **Arguments** go to `dotnet test`, such as `--filter-class 'Axis.Integration.Tests.Studio*'`, and
  run only the matching tests, without the scenario suites and the control plane suite.
- **`AXIS_INTEGRATION_SHARD`**, such as `1/3`, runs only that shard, see
  [test runs and reports](#test-runs-and-reports).
- **A skip.** The script skips every suite when NexKit gives a commit to compare with and every
  file changed since it is in the `unaffected_by` list of the integration check in
  `.nexkit/config.json`, see [skipped suites](#skipped-suites).

### End-to-end tests

`scripts/e2e.sh` loads the [saved images](#setup), builds the Keycloak theme and [Axis's Keycloak provider](reference/identity-provider.md#axiss-keycloak-provider), then starts the stack that Playwright runs against, and
runs Playwright in Chromium. It:

- starts PostgreSQL, Keycloak, the built purchasing system stub, the server, the worker and the
  publisher;
- starts a Node.js package host, `Axis.PackageHost host`, from the build output on a free loopback port, with
  `PackageHost__Address` set to `127.0.0.1` and `Extensions__Path` set to `artifacts/extensions`, and points
  the worker's `Extensions__Runners__Node` at it. The worker's egress proxy listens on a free port too, so
  it does not clash with a worker under `scripts/dev.sh`. The run fails if the host exits before Playwright
  finishes;
- adds the `axis first login` flow to the `axis` realm before the server starts, see
  [the axis realm](development-services.md#the-axis-realm);
- gives Keycloak the `axis-admin` client and the breached-password list, and creates the PostgreSQL
  role `axis_admin`, so a spec can run `Axis.Admin tenant create`;
- starts NexKit's pinned engine on a free loopback port, with the limits of the Compose service `engine`, and waits until its
  `describe` call answers. It gives Playwright the address as `AXIS_E2E_ENGINE_URL`, which reaches every server and agent host
  that the run starts as `Ai__EngineUrl`, and removes the container at the end. The run stops before Playwright starts when
  the engine never answers;
- starts MinIO with the bucket `axis-exports` and a KMS key, which the export job's encrypted upload needs, and
  gives Playwright its five `AXIS_E2E_EXPORT_STORAGE_*` values. Only the cell specs pass them on, as the
  `Cell:ExportStorage` settings of their server and their publisher;
- gives Playwright the connection string of the scenario role as `AXIS_E2E_SCENARIO_DATABASE`, which the publishers of the
  AI authoring specs pass on as their `Scenarios:ServerConnectionString`;
- creates the `journey` tenant for Studio journeys, with its own database `axis_journey`, its roles
  `axis_journey_schema` and `axis_journey_runtime`, and its server on `127.0.0.2`, which the worker
  and the publisher serve too;
- starts Mailpit with its SMTP and API ports published on 127.0.0.1, and gives Playwright its API address
  as `AXIS_E2E_MAILPIT_URL` and its SMTP port as `AXIS_E2E_MAILPIT_SMTP_PORT`;
- starts the control plane with its databases `axis_controlplane` and `axis_directory`, which sends its emails
  to that Mailpit, see [the E2E stack](testing-e2e-stack.md#the-e2e-stack);
- makes a throwaway TLS certificate for the run, which the https server of each spec that runs `tenant create`
  uses, on `AXIS_E2E_TENANT_HTTPS_PORT` (default 5283) and the ports after it, one offset for each spec. The AI
  authoring specs are the exception: each makes its own certificate for `*.eval.localhost`, see
  [the E2E stack](testing-e2e-stack.md#the-e2e-stack).

Arguments go to Playwright, such as `tests/e2e/specs/studio.spec.ts` or `--grep 'publishes'`, and run
only the matching specs, after the sign-in setup. `AXIS_E2E_SHARD`, such as `1/3`, runs only that
shard, and with arguments it runs Playwright's own `--shard` of the matching tests. Playwright and the
services it starts are skipped when NexKit gives a commit to compare with and every file changed
since it is under `docs/`, `.github/` or `.nexkit/` or is a Markdown file. What the E2E stack holds is
in [The E2E stack](testing-e2e-stack.md). The specs that need no server run in [UI tests](#ui-tests).

### UI tests

`scripts/ui.sh` runs the Playwright specs that need no server, under `tests/e2e/ui/`, in Chromium with
`tests/e2e/playwright.ui.config.ts`. They are the design system's previews, its contrast and its dev server, and
the select helper's own test. It:

- bundles the SPA without the type check, because the design system spec checks that no fixture reaches the
  server's web root;
- builds and checks the design-system bundle in `artifacts/design-system`, see
  [widget previews](reference/widget-previews.md);
- runs the specs with no Docker, no Axis server and no Keycloak, and writes `artifacts/test-results/ui.xml`.

Port 5174 must be free, because the dev server spec starts Vite there, see [widget previews](#widget-previews).
Arguments go to Playwright, such as `tests/e2e/ui/select.spec.ts`. The run is skipped when no change since
NexKit's commit can reach the user interface, see [skipped suites](#skipped-suites).

### Smoke tests

`scripts/smoke.sh` runs six smoke tests. It first installs the built-in and sample modules in
`artifacts/modules`, for the `onprem` and both `ai-eval` tests, and then loads the [saved images](#setup).

| Test              | What it does                                                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev-script`      | Starts `scripts/dev.sh` in a copy of the repository                                                                                                             |
| `compose`         | Runs the Compose stack                                                                                                                                          |
| `images`          | Runs the production images, builds a package of each language in `axis-package-host`, runs one in each runner image and checks that a runner image holds no build tool and refuses `build`, from `scripts/images.test.mjs` |
| `onprem`          | Installs `deploy/compose/` from the production images for two tenants                                                                                           |
| `ai-eval-pass`    | Starts the eval stack, with NexKit's engine beside PostgreSQL and Keycloak, checks the engine's `describe`, carries an authoring request to its plan with scripted answers, and runs `scripts/ai-eval.sh` against a stand-in model that passes every case: its working step writes the manifest back as it is, which makes each request's draft |
| `ai-eval-refusal` | Runs `scripts/ai-eval.sh` against a stand-in model that relaxes a refusal case's point, and expects the script to fail that case                                |

When `onprem` fails, it writes the identity provider's log to `artifacts/test-results/onprem-identity.log`. The `test-results-smoke-<n>` artifact keeps that file with the other results.

`dev-script` starts the Compose services of `scripts/dev.sh`, NexKit's engine among them, once, on ports it picks before its first case, and
its cases reuse them. The first case reads `Ai__EngineUrl` from the server and the agent host and calls the engine's `describe` there. Each start of `scripts/dev.sh` gets fresh ports for the server, the SPA, the worker, the
agent host and the Node.js package host. The test removes the Compose project at the end. `compose` and `onprem` pick each host port right before the start that binds it, and start again on new ports, up to three times, when Docker finds one taken. The smoke tests pick their ports outside the range the system uses for outgoing connections, so no connection can take a server's port while `scripts/dev.sh` restarts the server. They also skip the ports that `fetch` refuses as [bad ports](https://fetch.spec.whatwg.org/#bad-port), such as 10080, so a request to a picked port reaches its server.

`scripts/smoke.sh` builds the [production images](production-images.md) once, before `images` and `onprem`, which both use them,
and removes them when it exits. A change that skips both tests builds nothing. The `ai-eval` tests need no production image: each builds the server, the publisher and the agent host in Release,
the Keycloak theme, Axis's Keycloak provider and the templates before it starts them. The eval stack starts NexKit's engine (the pinned image) in Docker first, and PostgreSQL and Keycloak after it, so a broken engine fails the start within seconds. The engine must answer `describe` before the server and the agent host start. A start whose engine stops fails at once, and one whose engine never answers fails after 60 seconds, and both remove their containers. `ai-eval-pass` starts the eval stack twice, once for its stack test and once for its run of `scripts/ai-eval.sh`, and its two test files run one at a time. `ai-eval-refusal` starts the stack once, for its run. The PostgreSQL tools layer of
`axis-admin` comes from the `admin-tools` stage of the `Dockerfile`. The build saves that stage and its base
image in `~/.cache/axis-docker/admin-tools-<hash>.tar`, where the hash is of the stage text without its
comments, and loads the file in a later run, so the run does not download the packages again, and pulls the base
image only when Docker lacks it. NexKit's `docker` cache entry restores the folder, and CI on `main` saves it. The
layer is built again when the stage changes, when the entry's key changes, or when GitHub drops the cache after 7 days
without use. The saved layer can be weeks old while the stage stays the same, so the smoke tests may run older client packages than an install gets.
The [image scan](#workflows-outside-nexkits-checks) never uses the saved layer: it builds from scratch and sees
each new package release.

Set `AXIS_SMOKE_SHARD`, such as `AXIS_SMOKE_SHARD=3/3 scripts/smoke.sh`, to run only the smoke tests of one
[shard](#shards). A shard builds the production images only when it holds `images` or `onprem`.

Each test is skipped when NexKit gives a commit to compare with and every file changed since it is
in the `unaffected_by` list of the smoke check in `.nexkit/config.json`: under `docs/`, `.github/` or
`.nexkit/`, or a Markdown file. CI and NexKit run the smoke tests in [shards](#shards), one job per shard.

### Performance and load tests

`scripts/performance.sh` runs the performance tests of the integration tests, the classes whose names
end in `PerformanceTests`, alone and one class at a time, against real PostgreSQL and Keycloak. It
writes `artifacts/test-results/performance.xml`. Arguments go to `dotnet test` in place of its class
filter, such as `--filter-class '*SearchPerformanceTests'`, and run only the matching classes. It is
not a NexKit check: the [performance workflow](#workflows-outside-nexkits-checks) runs it.

`scripts/load.sh` is the load test of [performance](reference/performance.md#load-test). It:

1. builds the three production images, writes the generated application of typical size with seed 1
   into `artifacts/load/apps/load`, and starts the reference stack of `deploy/compose/compose.yaml`
   with a load override in `artifacts/load`: PostgreSQL over TLS, a certificate authority made for the
   run, and the secret files, with the installation key wrapped by `platform key wrap` in the admin image. The stack starts PostgreSQL, then the identity provider and the proxy,
   then `server` and the worker, then `server-2` with the `replicas` profile;
2. after the health checks, runs `admin migrate` and creates the tenant `load`;
3. sets up the `load` realm through the identity provider's admin API: the redirect addresses and
   the roles mapper of the `axis` client, and the application's roles. It adds the users
   `load-user-01` to `load-user-50` with a password, an authenticator from the seed and every role
   but `load-caller`, and writes their names, passwords and secrets to
   `artifacts/load/k6/users.json`. It adds the confidential client `load-caller`, a machine caller
   whose service account holds the role `load-caller`, and writes its id and secret to
   `artifacts/load/k6/caller.json`;
4. runs `admin tenant oidc set load --endpoint-audience axis-load-endpoints` and
   `admin activate /apps/load --tenant load`, which stores the release and writes the seed records;
5. runs the k6 scenario `tests/load/objectives.js` in a container through the proxy: 50 users sign
   in through the `load` realm's sign-in page, with a password and then an authenticator code, and
   loop over the read and write routes of the objectives, and the machine caller calls the inbound
   endpoint;
6. removes the stack and its folder, or leaves both with `--keep` and prints the command that removes
   them.

k6 exits non-zero when reads miss p95 under 300 ms, writes miss p95 under 500 ms, more than 0.1% of
requests answer `5xx` or fewer than 99% of the checks pass. It writes its summary to
`artifacts/load-results/summary.json`. The stack also runs an OpenTelemetry Collector that receives
the worker's metrics over https and writes them to `artifacts/load-results/worker-metrics.json`. The
cleanup keeps both files. `scripts/lib/load-objectives.mjs` prints each objective with its measured
value, from both files. The exit code is the checker's when it fails, otherwise k6's, and k6's when k6
wrote no summary. Arguments after `--` go to k6, and any other argument exits with code 2. The host
ports default to 18080, 18081, 18443 and 15208, and the `AXIS_*` port variables override them.

`scripts/load-cell.sh` is the [cell load test](reference/performance.md#cell-load-test). It runs on demand against a
staging cell, with the address of its provisioning API as its only argument, and never in CI or NexKit.

1. It writes the generated application into `artifacts/load-cell` for its roles.
2. It creates the 1,000 load tenants once, 50 busy, 949 idle and `load-backlog`, through the
   provisioning API, and reuses `artifacts/load-cell/k6/tenants.json` on a rerun.
3. It runs the k6 scenario `tests/load/cell.js` in Docker at 1,000 tenants and at each lower count in
   steps of 100, and suspends the idle tenants with the highest numbers before each lower step.
4. Each step runs the operator commands `AXIS_LOAD_BACKLOG_COMMAND`, `AXIS_LOAD_METRICS_COMMAND` and
   `AXIS_LOAD_USAGE_COMMAND`, keeps `summary.json`, `worker-metrics.json`, `usage.json` and
   `result.txt` in `artifacts/load-results/cell-<count>`, and prints each pass criterion with its
   value.
5. It stops at the first passing count and prints it as `Cell:TenantCap=<count>`.

It exits 1 when no count from 1,000 down to 100 passes or a step breaks, and 2 without an address or
with a missing setting.

### Scans

`scripts/scan.sh` scans the NuGet and npm packages, and `scripts/scan-images.sh` scans the production
images. Both fail on a high or critical finding that their accepted list does not cover, see
[dependency updates](#dependency-updates). CI runs both on its triggers, and its weekly schedule
runs them alone, so a new advisory fails CI on `main` even when nothing merged. Neither is a NexKit
check.

`scripts/scan-images.sh` builds the Dockerfile's `axis-*` stages, pulls the identity provider image
that `KeycloakFixture.Image` pins, and scans them with Trivy, which it downloads at its pinned
version.

### Workflows outside NexKit's checks

These workflows run on `main`, and none of them gates a NexKit merge.

- **CodeQL**, `.github/workflows/codeql.yml`, scans C# and TypeScript on hand-made pull requests to
  `main` and on `main`. Its alerts go to GitHub code scanning, and its check fails on a new high or
  critical alert. A NexKit pull request gets a CodeQL run whose job is skipped, because the scan on
  `main` covers NexKit's work. NexKit starts the scan on `main` every few merges, see
  [delivery](delivery.md#decisions).
- **Performance**, `.github/workflows/performance.yml`, runs `scripts/performance.sh` on `main` when
  NexKit starts it, and on demand. NexKit watches it as it watches CI, so a failure that repeats opens
  a `bug` issue. Its results are the `test-results-performance` artifact.
- **Load test**, `.github/workflows/load.yml`, runs `scripts/load.sh` every Monday and on demand,
  never on pull requests. A missed objective marks only its run red, and NexKit does not watch it. Its
  results are the `load-results` artifact, kept 90 days.

## Dependency updates

Axis keeps its third-party packages current, and sets how fast a vulnerable one must change.

**Inventory.** These files list every dependency and its version.

- `Directory.Packages.props` holds the central version of each direct NuGet package. Transitive
  pinning is on, so an indirect copy of a listed package resolves to its central version too, and the
  file also lists a transitive package that needs a patched version.
  `dotnet list package --include-transitive` lists the transitive ones, which the scan reads too.
- `web/package-lock.json` and `tests/e2e/package-lock.json` pin every npm package.
- `global.json` pins the .NET SDK.
- `KeycloakFixture.Image` pins the identity provider image to an exact version. Every other Keycloak
  image reference names the same image, and `scripts/keycloak-image.test.mjs` checks this.

**Sources.** Packages come from nuget.org and the npm registry, `registry.npmjs.org`, and nowhere
else. The repository has no `nuget.config` and no `.npmrc`, so no other source is set. A change
that adds a source changes this section too. A package's own dependencies belong to that package, and
[extension packages](reference/extension-packages.md) says how they are built and scanned.

**Time frames.** The time starts on the day the scan first finds the vulnerability.

| Severity | Time frame to update or replace the package |
| -------- | ------------------------------------------- |
| Critical | 7 days                                      |
| High     | 30 days                                     |
| Moderate | 90 days                                     |
| Low      | The next routine update                     |

- **Routine update.** At least once per milestone, every dependency moves to its latest compatible
  version, whether or not it has a finding.
- **What the scans enforce.** `scripts/scan.sh` and `scripts/scan-images.sh` enforce the time frames
  of critical and high findings, with the same rules and messages. They print moderate, medium, low
  and unknown findings and pass. People keep those time frames in the routine update.
- **A fix that does not exist yet.** When no fixed version exists, record the finding in
  `scripts/scan-accepted.json`: `{ "advisory": "GHSA-...", "package": "<name>", "found": "YYYY-MM-DD",
"reason": "<why it waits>" }`. `found` is the day the scan first found it. The scan then passes
  the finding until `found` plus its time frame, and prints `accepted until <date>`.
- **Past the deadline.** After that date the scan fails again and prints
  `past its time frame since <date>` on the finding's line, unless the owner accepts it, see below.
  Update or remove the package, and delete the entry.
- **The owner's acceptance.** When Axis cannot take a fix, the owner may accept a finding past its
  time frame for a short time. The entry then also holds `"until": "YYYY-MM-DD"` and
  `"assessment": "<why the finding cannot be reached or does little harm in Axis, and what limits
  it>"`. The scan passes the finding up to and including `until`, and prints
  `accepted past its time frame until <date>`. `until` is at most the severity's time frame after the
  day of the scan, 7 days for critical and 30 for high, and the check runs on the finding that the entry
  matches. After `until` the scan fails and prints `acceptance ended <date>`.
- **A fix ends the acceptance.** While a finding is accepted past its time frame, the scan fails with
  `a fix exists: <version>` as soon as its source names a fix. Trivy names a fixed version in an image
  that Axis builds, except for a package that another component bundles: a module or the standard
  library of a Go binary, or an npm package inside the folder of another npm package, such as npm's own
  `node_modules`. The scan decides this from Trivy's report, never from the entry. A package that the
  image installs directly, such as a Debian package or npm itself, keeps the rule. npm audit names a
  fix in `fixAvailable`, or `npm audit fix` when npm can fix the package in place. NuGet's report names
  none, nor does the scan of an image that Axis does not build, such as the identity provider image,
  because its fix reaches Axis only in the vendor's next image. A bundled package is the same, because
  its fix reaches Axis only in a release of the bundling component. Those acceptances end on their date
  alone, and the owner checks for a release of the bundling component or the vendor at each renewal.
  A finding within its time frame passes even when a fix exists.
- **Renewing.** Each renewal or new acceptance is a new change that the owner approves, because it is a
  new exception to a check, see [delivery](delivery.md#how-pull-requests-merge).
- **A bad entry.** An entry with no advisory, no package, no date, an invalid date or a date in the
  future fails the scan and names the entry. So does an `until` that is not a date, an acceptance with
  no assessment, and an `until` beyond its limit. An entry that matches no finding does nothing, so
  delete it when its package is updated.
- **Images.** The image scan's accepted list is `scripts/scan-images-accepted.json`, with entries of
  the same shape: `advisory` holds Trivy's vulnerability id, such as a CVE, and `package` its package
  name, and one entry covers that package in every image.
- **Alerts.** Dependabot alerts cover NuGet, npm, GitHub Actions and the Dockerfile's base images,
  and Dependabot opens no pull requests. A time frame starts on the alert's date when it comes
  before the scan's. NexKit's autopilot opens a NexKit issue, in no milestone, for each advisory of
  a high or critical alert that no open issue covers, because `.nexkit/config.json` sets its
  `autopilot.dependabot` to `high`, see
  [D107](decisions/d107-the-dependency-scan-runs-now-and-images-are-scanned-and-signed.md).

[D174](decisions/d174-a-finding-past-its-time-frame-with-no-fix-that-axis-can-take-may-be-accepted-for-a-short-time-and-only-a-fix-that-reaches-axis-ends-the-acceptance-early.md)
adds the owner's acceptance.

## Test runs and reports

This section says which tests a change reaches, which suites a run skips, how CI and NexKit split the slow suites into shards, what
the test checks build, where the results go, and how a flaky test is handled.

### Tests a change reaches

`node scripts/reached-tests.mjs` lists the Vitest tests and the Playwright specs that a change reaches, each
group with the command that runs it, so an agent runs them before it finishes. It compares the working tree,
untracked files included, with `--base REF`, else `NEXKIT_BASE_SHA`, else the merge base of `HEAD` with
`origin/main`, and fails with exit code 2 when none is a commit. It starts nothing and changes no file.

- **A changed text key** is a key added, removed or reworded in `src/Axis.Presentation/Texts/`. It reaches
  every file under `web/` and `tests/e2e/` that names the key as a quoted string, and the tests that import
  that file, directly or through other modules. The text resources are not import edges, so a change to
  them counts by key only.
- **A changed module** under `web/` or `tests/e2e/` reaches every test and spec that imports it, directly
  or through other modules. Only relative imports count.
- **Not listed:** a key built at run time, the Vite and Playwright configs, `web/src/test/setup.ts`, the
  package files, SPA code that a spec only drives in the browser, and the .NET, integration and scripts'
  own tests. NexKit's checks still run every suite that a change can affect, see [skipped suites](#skipped-suites).

### Skipped suites

The test, integration, E2E and UI scripts run every suite even when one fails, except the suites that no
change since NexKit's commit can affect.

- **The commit.** It is `NEXKIT_CHECK_VERIFIED_SHA`, the head on which that check last passed with its
  current command and setup, also in a round that NexKit stopped or whose other checks failed, else
  `NEXKIT_BASE_SHA`, the merge base with `main`. `NEXKIT_VERIFIED_SHA`, the head of the last round
  whose checks all passed, is never used, because NexKit does not record which checks or commands that
  round ran, so a check added or changed since would skip without having passed. Without any of them,
  as in CI and local runs, every suite runs.
- **The safe lists** live only in the `unaffected_by` lists of the checks in
  [`.nexkit/config.json`](../.nexkit/config.json). `scripts/lib/affected.mjs` reads them with NexKit's
  glob rules: `*` stays within one folder, `**` crosses folders, a `!` pattern takes a path back out and
  the last pattern that matches decides. A suite skips only when every check that runs its script lists
  every changed path. A suite that no check lists runs in full. The integration tests and their scenarios
  have a list that holds the SPA under `web/`, but not its package files, the Keycloak login theme in
  `web/keycloak-theme/` or the Vite configs that build it, because `scripts/integration.sh` builds that
  theme and the tests read its sign-in page. Playwright and the smoke tests have the smaller list of
  `docs/`, Markdown files, the GitHub workflows in `.github/` and NexKit's settings in `.nexkit/`. The UI
  tests list every path and take back the ones that reach the user interface: the SPA under `web/`, the
  platform texts, the configuration schemas that Studio reads, `tests/e2e/` and the scripts that build and
  run them.
- **Doubt runs the suite:** a missing base, a git error or an empty change list.
- **NexKit's own skip.** NexKit reads the same `unaffected_by` lists, so it can skip a smoke,
  integration, E2E or UI check before it gets a runner.
- **What a run shows.** Under NexKit, a suite that runs in full says which changed path made it run
  and which commit it compared with. A skipped suite is listed as skipped, and on GitHub Actions it
  gets a notice annotation, so the run's page lists what each check skipped. GitHub shows the check's
  job as passed, because the job decides what to skip only after it starts.

### Shards

NexKit's `e2e`, `integration`, `smoke` and `test` checks run in as many shards as their split's `--count` prints,
as [D176](decisions/d176-tests-find-what-they-check-by-stable-handles-a-browser-test-runs-once-more-before-it-fails-and-every-failure-shows-its-cause.md) says: `e2e-1` to `e2e-N`, each with `NEXKIT_SHARD=k/N`, and [CI on
main](delivery.md#ci-on-main) runs the same. A check's `max` matches its split's cap, since NexKit fails a count
above it. Two NexKit rounds at their caps fit within the jobs that GitHub's Pro plan runs at once, as
`nexkit-shards.test.mjs` checks, and when a third round or CI on `main` and its two scans run beside them, a few
jobs may wait.

- **Unit tests.** Set `AXIS_TEST_SHARD`, such as `AXIS_TEST_SHARD=2/3 scripts/test.sh`. `NEXKIT_SHARD` works
  the same way beside it, and `AXIS_TEST_SHARD` wins when both are set. Shard 1 runs the .NET unit tests,
  the control plane's unit tests and the scripts' own tests, and no Vitest file. Shards 2 to N split the
  Vitest files between them. A file weighs its seconds in `web/vitest-durations.json`, and a new file
  weighs the median. A shard's results go to `artifacts/test-results/web-<n>.xml`. With `1/1` or no shard,
  the whole suite runs.
- **E2E.** Set `AXIS_E2E_SHARD`, such as `AXIS_E2E_SHARD=2/3 scripts/e2e.sh`. `NEXKIT_SHARD` works the
  same way beside it, and `AXIS_E2E_SHARD` wins when both are set. Its Playwright results go
  to `artifacts/test-results/playwright-<n>.xml`. The shards split the specs by how long they run, not
  by how many tests they hold: each spec weighs its seconds in `tests/e2e/spec-durations.json`, and a
  new spec weighs the median. A serial spec, such as a Studio journey, runs on one worker from start
  to end, so the split gives a long one a shard with little else. The count adds the shard setup, the
  seconds a shard pays besides its specs, under `shard setup` in the same file. `--durations` measures it
  as each file's wall time minus its specs' estimate, averaged.
- **Integration.** Set `AXIS_INTEGRATION_SHARD`, such as `AXIS_INTEGRATION_SHARD=2/3 scripts/integration.sh`.
  `NEXKIT_SHARD` works the same way beside it, and `AXIS_INTEGRATION_SHARD` wins when both are set.
  A shard runs whole test classes of `Axis.Integration.Tests`, which `scripts/lib/integration-shard.mjs`
  gives it: classes that share an xUnit collection stay together, and the heaviest go first to the
  lightest shard. A class weighs its seconds in `tests/Axis.Integration.Tests/class-durations.json`,
  or, without an entry, its number of tests times the median seconds per test. Shard 1 also runs
  `Axis.ControlPlane.Integration.Tests`, which the split counts as its seconds under that suite's name
  in the same file. Shard 1 starts with those seconds, so it gets fewer classes, or none and then runs only that
  suite. The count estimates a shard as its seconds over the `parallelism` in that file, or its heaviest collection if longer, since
  a collection runs its classes one after another. `--durations` measures the parallelism as the test seconds of
  `Axis.Integration.Tests` over those suites' wall time, and the control plane and scenario suites count on
  neither side. The last shard runs every class that the other shards do not, so a class the split does not
  find still runs. The scenario suites are expected only in the shard that holds `ScenarioRunnerTests`, which writes them. A shard cannot be combined with arguments.
- **Smoke.** Set `AXIS_SMOKE_SHARD`, such as `AXIS_SMOKE_SHARD=3/3 scripts/smoke.sh`. `NEXKIT_SHARD` works the
  same way beside it, and `AXIS_SMOKE_SHARD` wins when both are set. A shard runs the smoke tests that
  `scripts/lib/smoke-shard.mjs` gives it, so each test runs in exactly one shard. Each test weighs its seconds in
  `scripts/smoke-durations.json`, and a test without an entry weighs the median. A shard builds the production
  images only when it holds `images` or `onprem`. The image builds are not in those seconds, so such a shard
  takes longer than its estimate.
- **Shard count.** `node scripts/lib/e2e-shard.mjs --count`, `node scripts/lib/integration-shard.mjs --count`,
  `node scripts/lib/smoke-shard.mjs --count` and `node scripts/lib/test-shard.mjs --count` print the fewest
  shards whose longest estimated shard fits the time budget. The unit test count includes shard 1, so it is
  never below 2. Each count stops at its split's cap, and the caps and the budget live in
  `scripts/lib/shards.mjs`. A spec, test class, collection, the control plane suite, a smoke test or a Vitest
  file that alone takes longer than the budget gets an `Over budget:` line on stderr. The count still
  prints, because no number of shards makes such a spec, class or file fit.
- **Durations.** When every check job of a [CI run on `main`](delivery.md#ci-on-main) passes, its `Shard durations`
  job, with no model, no commit and only `contents: read`, `actions: read` and `issues: write`, runs
  `scripts/shard-durations.mjs` on the `test-results-*` artifacts of the run and of the latest successful runs
  dispatched on `main` before it. Each split's `--durations` measures each run from the file as it was, each entry
  becomes the median of its measures, and each `--count` is read. A durations file goes into one `process` issue,
  which NexKit's round commits, when a shard of the split that the current file gives at its count, weighed with the
  new durations, runs past the budget and the new file's split has a shorter longest shard. The issue names that
  shard's estimated seconds and the budget. Entries that move a lot while every shard fits the budget do not qualify,
  because run-to-run noise moves entries without making a split run long. A split that could use fewer shards alone
  files nothing. A split at its cap that cannot fit, or that holds an `Over budget:` unit, files nothing unless the
  new file splits it better. Each `Over budget:` unit gets its own issue unless one is open, citing
  [the rules for tests](testing.md#rules-for-tests). By hand, `--durations` takes `web*.xml`, `playwright-*.xml`,
  each integration shard's `Axis.Integration.Tests.xml` with shard 1's control plane one, and the smoke suites' files.
- **Performance tests.** A performance test class name ends in `PerformanceTests`. It stays out of
  `scripts/integration.sh`, so neither NexKit's checks nor CI's integration jobs run it, and
  `scripts/performance.sh` runs it. The class joins its project's performance collection, which runs
  alone, one class at a time. The guard test of `Axis.Configuration.Tests` fails when a `*PerformanceTests`
  class there is outside that collection, and `scripts/check-integration-classes.mjs` fails when one of the
  integration projects has such a class outside it.
- **Builds.** The test checks build what they run without the type check, which belongs to the
  [build](#build) and lint checks, so a type error fails only those.
- **The `ui` check.** The design system's previews, its contrast and its dev server, and the select helper's own test run in
  [a check of their own](#ui-tests), with no server, only when a change can reach the user interface. It has
  no shards. The E2E shards hold the journeys and the checks of denied access.

### Results and logs

Each suite writes a JUnit file to `artifacts/test-results/`, and the E2E run writes its logs to
`artifacts/logs/`:

| Log                                 | Output of                                     |
| ----------------------------------- | --------------------------------------------- |
| `e2e-server.log`                    | The E2E server                                |
| `e2e-worker.log`                    | The E2E worker                                |
| `e2e-journey-server.log`            | The E2E journey server                        |
| `e2e-publisher.log`                 | The E2E publisher                             |
| `e2e-package-host.log`              | The E2E Node.js package host                  |
| `e2e-purchasing.log`                | The purchasing system stub                    |
| `e2e-controlplane.log`              | The E2E control plane                         |
| `e2e-controlplane-<name>.log`       | A spec's own control plane, by its name       |
| `e2e-directory-server-<offset>.log` | A spec's directory server, by its port offset |

`scripts/test-report.mjs` then writes the test summary for the job. When every suite passed, the summary
starts with one line. It gives the tests passed, the count of flaky tests in parentheses when there are any,
the total time and the suites skipped as not affected by the change. The per-suite table sits in a collapsed block
below that line.

A flaky test passed on its second try, so it counts as passed. When a test is flaky, the summary lists it
under `### Flaky tests`, each with the first error of its failed try. The list comes after the one line of
a passing run, and after the failed tests of a failing run.

When a suite has failed tests or wrote no results file, the failed tests come first, each with its
`file:line`. The per-suite table follows them and stays open.

Every summary ends with a collapsed list of the job's five slowest test cases. It gives each case's name,
suite and time from its JUnit file. On GitHub Actions the summary goes to the job summary, each failed
test becomes an error annotation, and each flaky test becomes a warning annotation.

- **The flaky block.** Before the failure block, each flaky test gets its title, its `file:line` and up to 20
  lines of the error of its first failed try. It has no page snapshot.
- **The failure block.** At the end of each test check's output, after any logs, each failed test gets
  its title, its `file:line` and up to 20 lines of its error, without stack frames. A browser test also
  gets up to 40 lines of its page snapshot. A suite that wrote no results file gets one line. The block
  stays under 12,000 characters, and when it leaves failed tests out it says how many.

The Duration column shows how long the suite's command ran, as `run_suite` measures it. A suite that no
command of its own runs, such as `scenarios-<application name>` and the control plane integration suite,
shows the time in its JUnit file instead. Vitest's JUnit file adds up its files' times across parallel
workers, so the Vitest rows are measured too. The total time adds up the measured times. A suite without
one is left out. When no suite has a measured time, the total adds up the JUnit times instead.

Each application's test scenarios are a suite of their own, named `scenarios-<application name>`.
The integration tests run them and write `artifacts/test-results/scenarios-<application name>.xml`.
A failure names the scenario and the step. To run them by hand, run
`dotnet run --project src/Axis.Scenarios -- <folder> --server <cs> --extensions artifacts/extensions --modules artifacts/modules`.

### Flaky tests

- **A second run for browser tests.** A Playwright test that fails runs once more when the `CI`
  environment variable is set, as it is on CI and in NexKit's checks. Locally each test runs once. A
  pass on that run passes the check, and the report lists the test as flaky. A failed test keeps its
  trace.
- **Flaky tests become issues.** A test that passed only on its second run is recorded on a
  `nexkit:flaky` issue, one for each test, from the `<flakyFailure>` and `<flakyError>` records of its
  JUnit file. A round reads the JUnit files in each passing check's `results` and records a flaky test
  outside the files that the pull request changed. On `main`, NexKit's hourly run reads the JUnit
  files in the artifacts that `evidence.artifacts` in `.nexkit/config.json` names, from the CI runs
  that passed. A flaky test fails no check, see NexKit's
  [flaky tests of passing checks](https://github.com/phuongnse/nexkit/blob/main/docs/checks.md#flaky-tests-of-passing-checks).
- **Unit and integration tests run once** in their check, so a flaky one fails it. On `main`, NexKit runs a
  failed job once more, and a run that passes only on that retry is recorded on a `bug` issue.

A test that fails at times is fixed by its cause, for every test with that cause, as
[D176](decisions/d176-tests-find-what-they-check-by-stable-handles-a-browser-test-runs-once-more-before-it-fails-and-every-failure-shows-its-cause.md) says. The plan of its issue names the cause's
class. When that class has failed a test before, the change fixes or guards every test of the
class, through a shared helper, a fixture or a lint rule. When a class fails again behind its guard,
the change fixes the guard. The classes seen so far and their guards:

| Cause                                      | Guard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An outside download or service             | NexKit's caches hold the NuGet and npm packages, the Playwright browser, the tools and the container images, so a run downloads only what they miss. Setup saves the images in one archive and the suites load it, see [setup](#setup). `scripts/setup.sh`, the CI install steps and the Docker builds that the smoke tests run themselves try again. Those builds go through `scripts/lib/docker-build.mjs`, and a test in `scripts/docker-build.test.mjs` refuses one that does not. The build that `scripts/dev.sh` runs does not try again. Each try of setup's steps has a time limit, see [setup](#setup), as [D147](decisions/d147-a-run-downloads-only-what-the-caches-miss-and-a-transient-stop-runs-again-after-a-wait.md) says                                                                                                                                                                      |
| A click during an animation or a redraw    | Playwright asks for reduced motion, and the SPA then shows dialogs and overlays without animation. `waitForDialog`, `confirmDialog` and the drag helper wait until the element is ready, and the drag helper and the binding choice in the journeys wait until the page canvas has drawn the dropped draft (`waitForCanvas`). `openFormTab` and `addMapping` wait until no expression editor of the open resource is loading or checking (`aria-busy`), because a check's answer adds a line under its editor and moves what is below. A spec that slows animations on purpose, to prove a wait, asks for motion again with `test.use({ reducedMotion: 'no-preference' })`. Vitest's setup asks for reduced motion in every test too, and a test that proves an animation asks for motion again through `stubMatchMedia`                                                                                       |
| The real clock                             | A test fixes the time with `axis.now` and runs schedules in UTC                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| State left by another test                 | A test counts from its own baseline. After each test the Vitest setup unmounts what the test rendered, clears `localStorage`, undoes `vi.stubGlobal`, resets the sign-in-needed flag, the cached current user, focus tracking, the host site, the API guard and the side panel width, and puts back the address. It also restores every function that `vi.spyOn` replaced, see [rules for tests](testing.md#rules-for-tests).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Planner statistics                         | A seed that a plan depends on runs `ANALYZE` over every row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| The MinIO test container cuts a connection | `MinioFixture.ReadObjectAsync` reads an object, `MinioFixture.UploadObjectAsync` uploads one, `MinioFixture.CreateBucketAsync` creates a bucket, with object lock and a default retention when asked, `MinioFixture.ListKeysAsync` lists a bucket's keys and `MinioFixture.EncryptionAsync` reads how an object is encrypted. Each tries again from the start up to five times when the connection drops or MinIO answers that the client disconnected, waiting half a second, then 1, 2 and 4 seconds. A create that finds the bucket already owned counts as created, because the S3 client may have sent it once already. The container counts as ready only after the image logs the line `** Starting MinIO **`, which comes after its setup server stops, and the final server answers. Every test reaches MinIO through `MinioFixture`, and `scripts/lint.sh` fails when a test makes its own S3 client |
| A read of the page that does not wait      | A step that acts on what a list shows waits for it with a retrying assertion such as `toHaveCount`, not a single `count()` right after a click or a change of address, a step that picks between page states waits for one of them with `waitForOneOf`, and a step that needs to know which files the server wrote reads them from the folder, and oxlint's `axis/wait-for-state` refuses a branch on `isVisible()`, `isHidden()` or `count()` outside `toPass` and `expect.poll`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A test that sleeps for a fixed time        | `expectNothingHappened` in `web/src/test/nothingHappened.ts` shows that nothing happened, and oxlint's `axis/no-sleep` refuses a sleep in a Vitest test file. Oxlint's `axis/wait-for-state` refuses `waitForTimeout` in every Playwright spec and helper. A .NET test that checks nothing happened waits through `WorkerPolls.WaitForRoundAsync` in `tests/Axis.Integration.Tests/WorkerPolls.cs`, see [rules for tests](testing.md#rules-for-tests)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| A wait for a time                          | A .NET test waits for a state through `Polling.WaitForAsync` in `tests/Axis.Server.Tests/Polling.cs`. `scripts/lint.sh` runs `scripts/check-test-waits.mjs`, which refuses `Task.Delay` and `Thread.Sleep` under `tests/` and `controlplane/tests/` outside `Polling.cs` and `MinioFixture.cs`, see [rules for tests](testing.md#rules-for-tests)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A canvas drawing older than the last save  | The page and form canvases post the draft again after each save, so a label whose texts Save wrote draws without its error, see [page designer](reference/studio-editors-by-kind.md#page-designer)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Widget previews

`npm run dev:design-system --prefix web` serves `http://localhost:5174/design-system.html` from
`web/src/designSystem/`, with React Fast Refresh. It needs no Docker, server, database or sign-in. An edit to a
widget swaps in place in the open page. An edit to the previews or the fixtures reloads the page. An edit to a
platform text in `src/Axis.Presentation/Texts/` reloads the page too, so the open preview shows the new text without
a restart. The query parameters are the ones in [widget previews](reference/widget-previews.md#the-bundle).

The harness loads the app's fonts, `web/src/fonts.css`, so a preview shows its text in IBM Plex Sans, the app's font,
with the same line spacing. The design-system bundle carries no fonts, see
[design tokens and previews](reference/frontend.md#design-tokens-and-previews). `tests/e2e/ui/design-system-dev-server.spec.ts`
starts this server on port 5174 and checks that the font loads, so port 5174 must be free when the `ui` check runs.

The server serves the harness, the modules it loads and the files in `web/`. Paths that begin with `/api` or
`/health` go to the Axis server, and answer `502` while it is not running. Any other path that names none of
these, such as the one Chrome's developer tools request when they open, answers `404`.

## Formatting

Two commands fix the formatting that `scripts/lint.sh` checks: `dotnet format Axis.slnx` and
`npm run format --prefix web`.
