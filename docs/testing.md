# Testing

This page says how Axis is tested: the test levels, the rules that tests follow, the shared test services, the E2E stack, the purchasing system stub and the smoke test fixtures.

Every acceptance criterion maps to at least one of these levels. The commands that run them are in
[AGENTS.md](../AGENTS.md#commands), and how the runs are split and reported is in
[test runs and reports](development.md#test-runs-and-reports).

| Level         | Tooling                                                   | Scope                                                                                                                                                                                                                                                                                                                                                                       |
| ------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit          | xUnit                                                     | Compiler, expression engine, policy evaluation, pure logic                                                                                                                                                                                                                                                                                                                  |
| Integration   | xUnit + Testcontainers PostgreSQL, PgBouncer and Keycloak | Storage, transactions, concurrency, tenancy isolation, engine recovery, the development realm                                                                                                                                                                                                                                                                               |
| Frontend unit | Vitest + Testing Library                                  | Shared components and metadata rendering                                                                                                                                                                                                                                                                                                                                    |
| End to end    | Playwright                                                | Real server + real database + SPA, user journeys and denied access                                                                                                                                                                                                                                                                                                          |
| Scenario      | Axis.Scenarios + Testcontainers PostgreSQL                | Configuration-level tests of an application. Record actions, process starts, task completions and the `expect` steps run, with `now` fixing the time. Stubs answer the calls to connectors and packages. Event deliveries run, so `async` event triggers start their processes. Schedule triggers run through `advanceTime`, which moves `now` and runs every due work item |

## Rules for tests

These rules keep the tests reliable, and `scripts/lint.sh` enforces the ones a machine can check.

- **Locators.** Tests find elements by role, accessible name and ARIA state, and never select a class
  of the UI library. A Vitest test that needs a part no role tells finds it through a helper of
  `web/src/test/antd.ts`, the one file that may name a class. `scripts/check-ant-classes.mjs`, which
  `scripts/lint.sh` runs, refuses a class that starts with `ant-` in any other file under `tests/` and in
  the code and styles of `web/`, and ignores the package name `@ant-design/`.
- **Exact names.** A string name or text passed to `getByRole`, `getByLabel`, `getByText`,
  `getByTitle` or `getByPlaceholder` comes with `exact: true`, and only a pattern matches part of a
  name: a regular expression, `new RegExp(...)`, `fieldLabel(...)`, `textPattern(...)` or a `const`
  that holds one. The oxlint rule `axis/exact-locators` of Axis's plugin enforces this on
  `tests/e2e`, and `scripts/lint.sh` runs it. A name or options that the rule cannot see, such as a
  function parameter, need `exact: true` where the call shows it.
- **Selects.** Specs pick select options only through the helpers in `tests/e2e/select.ts`. The
  helpers never click an option, because a click can land without choosing it when the open list is
  placed again between the mouse going down and up. They type the option into an editable select,
  move to it with ArrowDown and press Enter.
  - `pickOption` makes a pick that did not land again, for up to 20 seconds, then fails, naming the
    select and the option.
  - `pickOptions` presses Enter only for an option that is not chosen yet, because Enter switches an
    option of a select that allows several on or off. It makes its picks again only when a step
    throws, for up to 20 seconds, then waits up to 5 seconds for each option to show as chosen, and
    does not pick again. A pick that did not land fails, naming the select and the option.
  - `pickAction` serves selects that act and then clear themselves.
- **Dialogs.** Specs reach a dialog only through `waitForDialog` and `confirmDialog` in
  `tests/e2e/dialogs.ts`. A dialog zooms in when it opens, and a click during the zoom is lost, so
  `waitForDialog` returns the dialog once it is fully opaque and its opening animation has ended.
  `confirmDialog` waits the same way before it clicks its button, and retries until the dialog
  closes. The same rule fails when a file under `tests/e2e/specs/` or `tests/e2e/ui/` calls `getByRole('dialog')`
  itself.
- **Elapsed time.** Only `*PerformanceTests` classes may assert on elapsed time, because they run
  alone. Other tests prove a bound with a count, such as the steps used or the nodes inlined, and show
  that nothing waited through an outcome. `scripts/lint.sh` fails when a test file that is not named
  `*PerformanceTests.cs` uses `Stopwatch`, `.Elapsed` or `GetElapsedTime`. A polling deadline built on
  `DateTime.UtcNow` only ends a wait and is allowed.
- **Object store.** A test reaches MinIO only through the helpers of `MinioFixture`, which wait for
  the final server and retry a dropped connection. `scripts/lint.sh` fails when a test file other than
  `MinioFixture.cs` names `IAmazonS3`, `AmazonS3Client` or `AmazonS3Config`, or calls `.NewClient()`.
- **Absent values.** A test that asserts a value is absent from a log entry or a message uses a
  marker that cannot appear there by chance. Record ids are UUIDv7 hex, so a short number or a hex
  word can match one: use a number of ten or more digits.
- **Policy violations.** Every spec imports `test` and `expect` from `tests/e2e/test.ts`. Its `test`
  has an automatic fixture that listens for `securitypolicyviolation` on every page of the test,
  including pages in browser contexts that the spec opens itself, and fails the test that caused a
  violation. `tests/e2e/policy-violations.test.ts` checks the listener, and fails when a spec imports
  `test` from `@playwright/test` instead.
- **Hang guard.** A step that once hung the browser until the test timeout can run through
  `guardStep` in `tests/e2e/hang-guard.ts`. It fails the step after its own limit, and attaches a
  screenshot and a text to the test: the page URL, the console output, the page errors and the failed
  requests since the step began, the load of the machine and its busiest processes. In
  `purchase-request-release.spec.ts` it wraps `editInStudio`, the edit of `texts/en.json` through
  Studio's JSON view in the journey from an edit to activating an earlier release, and
  `openStudio`, which opens Studio before a publish, each with a limit of 60 seconds. The other
  journeys of that spec write their changed files through the Studio resource API, without the
  browser.
- **Label texts.** A journey types a label's texts in the label's Translations… dialog, and keeps
  the key that Studio makes. It types a key into a text resource only for the keys that a label picks
  from a list, and for keys that no label uses.
- **Removals.** A removal deletes the thing and its tests, and adds no test of its own. A test checks
  what the code does now. A guard against a kind of mistake is a lint rule or a check of the current
  rule, such as "every chart import goes through `ChartDrawing`", never a list of removed names.
- **Over the shard budget.** A spec, test class, collection or file that alone takes longer than the
  [shard budget](development.md#shards) is fixed in this order. A test is slow for a reason, and a split
  can drop what it proves, such as a journey's whole flow.
  1. **Faster, with the same proof.** Time spent on what the test does not check goes first. Setup through
     the UI that the test does not assert moves to the API or a fixture, and a wait for time becomes a wait
     for a state.
  2. **Shared state removed at its cause.** Classes that share an xUnit collection only because one of them
     clears what the others use get their own resources, rather than being cut into collections of
     arbitrary size.
  3. **A split only along a seam.** The parts share no state, and together they still prove everything that
     the test's section of the docs says the whole proved. That section then says which part proves what. A
     test whose section or decision asks for one whole flow keeps it.
  4. **Otherwise the owner decides.** When none of these fits, the owner decides, and the test keeps what it
     proves rather than being narrowed.
- **Texts by key.** A test of the platform finds and checks each screen text by
  its key in the text resources, through `text()` or `textPattern()` of its runner's helper, so a
  reworded text changes no test and a removed key fails the type check. The texts of an application,
  which a test or a sample writes, stay as written.
  - **Playwright specs.** `text(key, values?)` and `textPattern(key, values?)` of
    `tests/e2e/texts.ts` give a platform text by its key in `en.json`, and a wrong key fails the type
    check of `tests/e2e`. The oxlint rule `axis/platform-texts` of Axis's plugin refuses a string that
    equals a platform text in a spec or a helper under `tests/e2e`. It checks the `getByRole` name,
    the first argument of `getByText`, `getByLabel`, `getByTitle`, `getByPlaceholder`, `getByAltText` and
    `fieldLabel`, the text of `toHaveText`, `toContainText` and `toHaveAccessibleName`, and the name
    given to `waitForDialog` and `confirmDialog`. Lint fails on each such string in any file under
    `tests/e2e`. An application's text that equals a
    platform text comes through `pickerLabel`, or through `applicationText(folder, key)` of
    `tests/e2e/picker-labels.ts`. `applicationText` reads the key from the application's or module's own
    `texts/en.json`. The design system's fixture application keeps its texts in `siteTexts` of
    `web/src/designSystem/siteTexts.ts`, and the specs under `tests/e2e/ui/` read them from there by key.
    `signInText(key, values?)` gives a text of the Keycloak sign-in pages by its key in
    `web/keycloak-theme/messages/messages_en.properties`, and fills its `{0}` placeholders from `values` as `text()` does, and `signUpPageText(key)` gives a sign-up page
    text by its key in `web/sign-up/texts.ts`. Application data that is not a text, such as a package input
    field name, is read from the file that defines it.
  - **Vitest tests.** `text(key, values?)` and `textPattern(key, values?)` of `web/src/test/texts.ts` give a
    platform text by its key in `en.json`, and a wrong key fails the type check and throws. The pattern
    builder is shared with `tests/e2e/texts.ts`, through `web/src/test/textPattern.ts`. `platformCatalog` of
    `web/src/test/texts.ts` is the one catalogue of the platform texts that a render helper gives the SPA.
    The oxlint rule `axis/platform-texts` also checks the `*.test.ts(x)` files and the shared helpers under
    `web/src/test/`. It checks the `name` of a Role query, the first argument of the other Testing Library
    queries such as `getByLabelText`, `findAllByText` and `getByAltText`, and the text of
    `toHaveTextContent`. Lint fails on every platform text that such a file writes out in those places.
    - **Vitest catalogues.** The Vitest tests render with the real platform texts, not hand-written copies.
      The oxlint rule `axis/no-platform-text-catalogue` refuses an object entry in a
      `*.test.ts(x)` file or under `web/src/test/`. The entry's key is a key of `en.json`, quoted or in
      brackets, and its value is a written-out text. A test that overrides a
      platform text on purpose, such as a site's text that wins, names the key in a typed constant:
      `const key: TextKey = '…'`, then `[key]: '…'`, as `web/src/App.test.tsx` does. The rule does not
      check a key held in a variable. That constant is the documented way to write an override, not an
      exception to the rule.
- **Errors by type.** A .NET test checks a problem answer by its `type`, not its title, as D176 agrees, so
  a reworded title changes no test. `ProblemAssert.HasTypeAsync(response, type)` in
  `tests/Axis.Hosting.Tests/ProblemAssert.cs` checks that the status is the type's status, that the media type
  is `application/problem+json` and that `type` is the type's URI. A failure shows the expected and actual
  status, media type and type, and the whole body. The method returns the parsed body, so a test can check
  `errors` or extensions. `RecordApiFixture.ReadProblemAsync(response, type)` also checks that the answer
  leaks nothing. A test that checks a title's wording on purpose says why in a comment.
  - **Title checks refused.** In every .NET test project, `scripts/check-test-assertions.mjs` refuses
    `Assert.Equal`, `NotEqual`, `Contains`, `DoesNotContain`, `StartsWith` or `EndsWith` whose argument reads a
    problem's title: a top-level `title` read as a string, or `.Title` of a `ProblemDetails`. A title nested in
    another object, such as a record's `values.title`, passes. The script's list of wording checks names, by file
    and test method, each test that checks a problem's title on purpose, and also each test that reads a title
    that is not a problem's, with its reason. Lint fails on an entry whose file or method is gone, or whose
    method no longer compares a problem's title.
- **Waits.** A test waits for a state through the shared helpers of its runner,
  never for a time. In every .NET test project, waits go through `Polling`. `scripts/lint.sh` runs
  `scripts/check-test-waits.mjs`, which refuses `Task.Delay` and `Thread.Sleep` in every `.cs` file under
  `tests/` and `controlplane/tests/`. Only the shared helpers `tests/Axis.Server.Tests/Polling.cs` and the
  retry pause in `tests/Axis.Integration.Tests/MinioFixture.cs` may call them.
  - **.NET waits.** A .NET test waits on a value through `Polling.WaitForAsync` in
    `tests/Axis.Server.Tests/Polling.cs`. It reads the value every 50 ms, for up to 30 seconds unless the
    caller gives a time-out, and returns the first value that meets the condition. On a time-out the test
    fails with one line: the caller's text, then `Last value:` and the last value read. A string prints as
    it is, a sequence as its items in brackets, such as `[a, b]`, and null as `null`.
  - **Nothing happened.** A check that something did not happen first waits for the signal that the
    step it watches has run. A .NET test counts one host's counter through `ScopedCounter`, and for the
    publisher the signal is `axis.publisher.rounds`, see [the publisher](reference/publisher.md#publisher).
    A .NET worker test waits through `WorkerPolls.WaitForRoundAsync` in
    `tests/Axis.Integration.Tests/WorkerPolls.cs` until the host's `axis.worker.polls` count has risen by
    two for each ready tenant it polls, so a whole round ran after the step. A test that listens on `axis_work` checks the
    signals that came before its own marker, through `WorkSignalListener.SignalsBeforeMarkerAsync`. A bound
    on elapsed time stays in a `*PerformanceTests` class.
  - **Leases.** A test that waits out a work item's lease waits through `WorkItemLeases.WaitUntilEndedAsync` in
    `tests/Axis.Integration.Tests/WorkItemLeases.cs`, until the lease has passed by the database clock.
    Oxlint's `axis/wait-for-state` refuses `waitForTimeout` in every Playwright spec and helper under
    `tests/e2e`.
  - **Page states.** A Playwright step that picks between page states waits until one of them shows,
    through `waitForOneOf` in `tests/e2e/states.ts`. It returns the state's key, and an earlier key wins
    when several show. A step that must reach an end state retries inside `toPass`.
  - **Reads that decide.** A read that decides what a Playwright step does next is a retrying assertion,
    a `toPass` block or `waitForOneOf`. Oxlint's `axis/wait-for-state` refuses `isVisible()`, `isHidden()`
    or `count()` written directly in the condition of an `if`, a ternary or a loop. It accepts such a read
    in the callback of `toPass` or `expect.poll`, because that block retries.
  - **Vitest waits.** A Vitest test shows that nothing happened through `expectNothingHappened` in
    `web/src/test/nothingHappened.ts`. With fake timers it runs the pending timers and the promises
    they start, and with real timers it waits for the signal that the watched step has run. Then it
    runs the check. A test that waits for something to happen waits for that state with `waitFor`.
    Testing Library's `asyncUtilTimeout` is set once in `web/src/test/setup.ts`, below Vitest's `testTimeout`, so a
    failed wait reports its last state before the test times out. A wait passes no time-out of its own, so every
    wait uses that one. Only the design system's state previews under `web/src/designSystem/` keep a longer one.
    `web/src/test/waitTimeouts.test.ts` fails when a Vitest test file or a helper in `web/src/test/` defines a
    constant that holds a wait time-out, or when a test file outside `web/src/designSystem/` passes one to a wait.
    Oxlint's `axis/no-sleep` refuses a sleep built on `setTimeout` in every `*.test.ts` and
    `*.test.tsx` file under `web/`. The shared helpers in `web/src/test/` stay outside the rule.
  - **Today's date.** A .NET test that needs today's date takes it from a fixed clock or from the
    server. `scripts/lint.sh` runs `scripts/check-test-clock.mjs`, which fails when a `.cs` file of a
    `*.Tests` project under `tests/`, `controlplane/tests/` or `samples/packages/` takes a year, a date
    or a `yyyy`, `MM` or `dd` format from `DateTime.UtcNow`, `DateTime.Now`, `DateTime.Today`,
    `DateTimeOffset.UtcNow`, `DateTimeOffset.Now` or `TimeProvider.System.GetUtcNow()`. A polling
    deadline, a full timestamp such as `"O"` and a test clock that starts at the real time stay allowed.
- **Failure messages.** An assertion prints its expected and actual values.
  - **JSON comparisons.** In every .NET test project, a JSON comparison goes through `JsonAssert.Equal` in
    `tests/Axis.Configuration.Tests/JsonAssert.cs`. It passes exactly when `JsonNode.DeepEquals` does, so
    the order of an object's properties does not count. A failure names the path of the first difference,
    such as `$.items[1].name`, and prints both documents. `scripts/check-test-assertions.mjs` refuses
    `Assert.True` and `Assert.False` over `DeepEquals`, with or without a message.
  - **Exit codes.** A .NET test checks the exit code of a command through `CommandAssert.Exit` in
    `tests/Axis.Configuration.Tests/CommandAssert.cs`, or through `AdminResult.AssertExit`. A failure prints
    both codes and the command's output and error text. `scripts/check-test-assertions.mjs` refuses
    `Assert.Equal` or `Assert.NotEqual` against `Exit`, `ExitCode`, `exit` or `exitCode`, and `==` or `!=` on
    them in `Assert.True` or `Assert.False`.
  - **Compound conditions.** In every .NET test project, `scripts/check-test-assertions.mjs` refuses
    `Assert.True` or `Assert.False` with no message over `&&`, `||` or a LINQ call. Assert the values with
    `Assert.Contains`, `Assert.Equal` or `Assert.Empty`, split the condition, or add a message that prints them.
  - **Vitest failures.** A failed Vitest query or a timed-out `waitFor` shows the focused element and
    each open dialog, menu or list with its accessible tree, in place of a page dump, through
    `web/src/test/queryErrors.ts`. The oxlint rule `axis/no-compound-boolean-assertion` refuses
    `expect` over `&&`, `||`, `.some(`, `.every(`, `.includes(` or `.has(` with a boolean matcher, and
    `scripts/lint.sh` runs it.
- **Test levels.** Each level proves what it alone can, as
  [D176](decisions/d176-tests-find-what-they-check-by-stable-handles-a-browser-test-runs-once-more-before-it-fails-and-every-failure-shows-its-cause.md)
  says. The design system's previews and contrast, and the select helper's own test, run in the
  [`ui` check](development.md#ui-tests), with no server.
  - **Integration classes.** Every class of an integration test project reaches a test container, except a
    `*PerformanceTests` class, which only `scripts/performance.sh` runs. A class that needs none lives in the
    unit test project of the code it tests. `scripts/check-integration-classes.mjs` fails and names each test
    class whose file leads to no file that builds a container, and each `*PerformanceTests` class that is
    outside the `PerformanceTiming` collection.
  - **Vitest motion.** Every Vitest test runs under reduced motion: the default `matchMedia` stub in
    `web/src/test/setup.ts` answers `(prefers-reduced-motion: reduce)` as matched, so under
    `ThemeModeProvider` dialogs, menus and dropdowns close at once. Most `matchMedia` stubs go through
    `stubMatchMedia` in `web/src/test/matchMedia.ts`, and a test that proves an animation asks for
    motion there with `reducedMotion: false`. The theme test in `web/src/platform/theme.test.tsx` keeps
    its own stubs as the exception.
  - **Vitest state.** After each Vitest test, `web/src/test/setup.ts` resets keyboard-focus tracking, the host
    site of site links, the API guard and the side panel width kept in memory, and puts back the address the
    file started at. It also restores every function that `vi.spyOn` replaced, so a test creates its spies in
    the test or in `beforeEach`. `web/src/test/cleanState.test.tsx` shows each one back at its start in the
    next test.

## Shared test services

The integration tests share their containers, so a run starts each service at most once.

- **Keycloak.** The integration tests share one Keycloak container with the development realm per
  run. It starts the first time a test needs it, so a run with no such test starts none, and it is
  removed when the run ends. A test class never starts its own Keycloak. A test that changes realm
  state must not use the shared container: it keeps its data in a PostgreSQL container of its own,
  with a read-only role that has `SELECT` on the `credential` table.
- **PostgreSQL.** The integration tests share one PostgreSQL 18 container per run, started and
  removed the same way. Each test class works in its own new database on that server, and every
  database a fixture creates has a name unique in the run. A fixture never starts its own container.
  Tenant isolation tests still use one tenant database per tenant. Tests that read
  `pg_stat_activity` filter on `current_database()`, so they neither see nor end other classes'
  sessions. Tests that count or drop scenario databases use the scenario role `axis_scenario_counted`,
  act only on its databases, and share one collection, so they never drop each other's.
- **Control plane.** The control plane's integration tests use the same shared PostgreSQL container
  through the same fixture. Each test gets new databases of its own on it, because those tests expect
  empty tables. `scripts/lint.sh` fails when a file under `controlplane/tests` builds a PostgreSQL
  container. Their test hosts come from one builder, which registers no recurring job unless a test
  passes one in.
- **Models.** No test calls a paid model. Tests that need a model's answer use the scripted adapter,
  see [model bindings](reference/model-bindings.md#bindings).
- **Scenarios.** `scripts/integration.sh` runs the scenarios of every application under
  `samples/apps/` from the integration tests, on their PostgreSQL container, see
  [test scenarios](reference/test-scenarios.md).
- **Doc facts.** `scripts/lint.sh` checks every relative Markdown link and `#anchor` in the
  repository. Unit tests in `Axis.Configuration.Tests` compare the diagnostic code tables and the
  resource kinds in the [configuration pipeline](reference/configuration.md#configuration-pipeline)
  with `DiagnosticCodes`, `ResourceKinds` and the schema files. They find them by heading or table
  header, so the sections may move within `docs/`. `scripts/check-docs.mjs` compares the Studio spec
  folders table with the specs that start their own server over a Studio folder.

## The E2E stack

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
applications folder, `AXIS_E2E_JOURNEY_APPLICATIONS`, see [journeys on the journey tenant](#journeys-on-the-journey-tenant).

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
customization layer in the application. The second test is an outside MCP client. `tenant create` makes the first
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
`run_scenarios`. `validate_draft` reports no error. The scenario run goes through the spec's publisher and ends
`succeeded`, with every scenario `passed`, the module's contract scenarios included. Its `accept_draft` is refused with
"The authoring request is not ready.", because the request is working and not ready, and the newest revision stays the
same. The spec stops
each agent host once its request reads Ready or Failed, because the scripted answers are used up by then. All four AI
authoring specs hold one exclusive lock, `holdAiSpecLock`, for their whole run, because an agent host serves every
directory tenant, so these specs run one after the other.

**The AI authoring own-key journey spec** runs on the tenant `ai-own-key`, with its server on the port offset 18. It proves
that an author's AI request runs on the author's own sealed key, from a plan with a question to a Ready draft. The scripted
binding gets a `KeyFile` on the server and the agent host, and the agent host gets a P-256 host key that the spec generates,
so each session runs only on the author's connection. The first test is the denied case: before the author has a connection,
Ask AI shows the AI connection part and no request form. The host starts first, and the spec waits for `/api/agent-host/key`
before the author adds the secret `ANTHROPIC_KEY` and an Anthropic connection on the Account page. The scripted plan has a
question, so the page shows Questions and '1 question to answer'. The author clicks Answer…, the feed shows a Change of plan
part, and the new plan shows its other groups. The author approves with a publisher running, and the request reaches Ready,
which needs the host to open the sealed key. The Work part's History shows the plan, the writes, the check and the review, and
the Review group's Outcome shows the suggestion that the passed review left open. The last test previews the draft into
`ai-own-key-preview`, checks its link and line diff, and accepts it. The bell's 'Draft ready to accept' row, with no Needs
action tag, opens the request.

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

**The purchasing system.** The E2E run starts the [purchasing system stub](#purchasing-system-stub)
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

## Journeys on the journey tenant

These journeys build or change an application on the journey tenant and use it on its site. Each spec
file holds its steps. This section says what each proves and what it must not do.

- **`service-desk-journey.spec.ts`** builds the service desk with Studio only, except its test scenarios,
  as the [product brief](product-brief.md#third-application-service-desk) asks. It never opens the JSON
  view and uses no file edit. It builds the data model, the data sources of the lists and the dashboard, the
  two-step ticket form on the form's Design tab, the forms of the tasks, the `TicketHandling` process
  with its escalations and its notify step, the pages, the site, the notify processes and their
  schedule and delete triggers, and the policies in the policy matrix, typing every expression in the
  expression editor and every label's texts in its label editor. Each save must report no error diagnostic.
  At the end the built folder must match `samples/apps/service-desk` with no error diagnostic, except its
  `scenarios` folder, as [the folder comparison](#the-folder-comparison) says. The `migrations` folder must
  match the sample's, which holds the one migration that the journey writes when it removes `reopened`. The
  release history must show release 1 as the one active row. On the `service-desk` site the requester, the
  service desk lead and the agent take one ticket to `closed`, the requester opening it from the bell, and
  the lead's bell has no row for that ticket.
- **`service-desk-scenarios.spec.ts`** writes the twelve test scenarios in the scenario editor, on its own
  server over a temporary copy of `samples/apps/service-desk` without its `scenarios` folder. Each save must
  report no error diagnostic. The written folder must then match the whole sample with no error diagnostic,
  and Run tests must pass all twelve scenarios. The spec does not use the journey tenant.
- **`first-application-tutorial.spec.ts`** runs the steps of the
  [first application tutorial](tutorials/first-application.md) on the journey tenant, one test for
  each step. The author builds the application in Studio, from the texts and roles to the process,
  pages, site and policies, then validates and publishes it. An employee submits an expense, and a
  department manager approves it. The manager has only read grants, so the test also checks that the
  manager's expense list has no New button.
- **`module-contract-journey.spec.ts`** creates a blank application that pins the built-in module
  `organization` and the sample module `department-budgets`, through the Studio API. The publish
  succeeds and the release is not off-standard. A process step that approves a budget is refused by
  the contract's `approve` guard, and the platform operator sees the instance in the console's Failed
  work with `named point Budget/transitions/approve`. The platform operator gets Studio's forbidden
  page with no Relax button, and a PATCH that adds a relax entry answers `403`. The author
  relaxes the point with a reason in Studio and publishes, Studio's release history and the console's
  Publishing row both show Off-standard with the module, the point and the reason, and the same step
  then approves a budget within 30 seconds.
- **`approvals-data-business.spec.ts`** creates an application from the built-in `approvals`
  application and maps the `admin` slot of `organization` and `approvals` to a new role. An
  administrator sets up employees, a department and request types in the running application. A
  request never shows in its requester's own To decide list, a one-step request is approved by the
  department head, and a two-step request is decided by a delegate on behalf of the approver, with
  both decisions recorded.
- **`approvals-module-business.spec.ts`** creates an application from the built-in `approvals`
  application, adds a `costCenter` field to `approvals/Request` in the entity designer, and checks
  that Studio saves it as the layer `customizations/approvals/Request.json`. A request type made in
  the running application works, and a department head's own request is absent from their To decide
  list. A step that sets `approved` right after `submit`, saved through the module resource save
  route, fails the publish with `AXC0342` and a failed contract scenario, and the release history
  keeps its one row.
- **`asset-management-journey.spec.ts`** builds the asset management application with Studio only. It
  opens the JSON view only to write the `AssetWithMaintenanceAndSoftware` scenario, because the
  scenario editor cannot add a value to a child collection. Every migration that a save asks about is
  answered, and the `migrations` folder must be empty at the end. It checks the built folder against
  `samples/apps/asset-management` in parts as it goes, its texts excepted, which are checked at the end
  as [the folder comparison](#the-folder-comparison) says. At the end the whole folder must match with
  no error diagnostic and Run tests must pass all six scenarios. It publishes release 1. On the
  `asset-management` site the asset manager registers an asset with an attachment, software and a
  maintenance entry, and imports `tests/e2e/fixtures/asset-management-import.csv` with a dry run that
  shows no row error. The auditor exports the register to CSV, whose data rows must equal the
  `totalCount` that the record API gives the auditor, and to Excel, whose file must have the `.xlsx`
  name and start with the zip signature. The auditor has no New or Import button, and the employee
  sees only the asset it holds and no Export, Import or New button.
- **`approvals-application-journey.spec.ts`** creates `OfficeApprovals` from the built-in Approvals
  application in the New application dialog, with no file edit and no error diagnostic, and publishes
  release 1, the one active row. On the `office-approvals` site an employee opens My requests and is
  refused All requests, by the menu and by a `403` from the page API.

A new trigger starts with an empty `event`, see [new resource](reference/studio.md#new-resource). So a
journey that builds a trigger and must match a sample with no event creates
a temporary event first, and deletes it once the triggers are saved.

### The folder comparison

The service desk and asset management journeys compare the folder they built with the committed
sample. `compareApplicationFolders` in `tests/e2e/folder-comparison.ts` throws at the first difference.

- **Files.** Every file of the sample must exist in the built folder, and the reverse, unless the
  comparison names the files it checks. A named file missing from either folder fails.
- **Ids and order.** A resource's top-level `id` and the key order are ignored. Seed record ids pair by
  position, so a scenario's seed reference must match the record at the same place.
- **Label keys.** A label's text key may differ from the sample's when the sample's key is used at the
  same place, such as a field's label or a step's label. Each built key pairs with the sample key used
  at the same place, and one sample key may pair with a new key at each place where it is used.
- **Texts.** A text resource compares through those pairs. Each built text must equal the sample's text
  for each locale, under the sample key it pairs with, or under its own key when none pairs with it. A
  built key that no label uses fails when the sample's labels use that key, and passes when the sample
  holds it with the same texts. A sample key that no built key covers fails as missing.
- **Excepted folders.** `exceptFolders` leaves out the files under the named top-level folders in both
  folders, and the other folders compare as before. The service desk journey leaves out `scenarios`, which
  `service-desk-scenarios.spec.ts` compares in full.
- **Page element names.** A journey may skip the names of page widgets, actions, columns and tabs with
  `ignorePageElementNames`, because Studio does not name them the way the samples do. Without it, a
  different name fails. With `generatedNames`, a page may hold an extra generated name such as `table1`
  that the sample lacks.

## Purchasing system stub

`tests/Axis.PurchasingStub` stands in for the external purchasing system that the purchase request
sample's connector calls. It is a test fixture, not platform code, and references nothing under
`src/`. The E2E run, `scripts/dev.sh` and Docker Compose start it. The on-premises smoke test serves it over https. Its orders and webhook deliveries
live in memory only.

**Tokens.** `POST /oauth/token` is the token route of the OAuth2 client credentials grant. It reads
the form field `grant_type`, and the client from the `Authorization: Basic` header, as the worker
sends them.

- Any other grant type is a `400` with `unsupported_grant_type`, and a missing or wrong client is a
  `401` with `invalid_client`. Otherwise it answers `200` with `access_token`, `token_type` `Bearer`
  and `expires_in`, and `Cache-Control: no-store`.
- The stub knows one client, `axis-purchasing` with the secret `axis-development-purchasing-secret`.
  The settings `Purchasing:ClientId` and `Purchasing:ClientSecret` change them, but every development
  and test setting uses these defaults.
- A token lives 120 seconds, and the setting `Purchasing:TokenLifetime`, in seconds, changes that.
- `POST /purchase-orders` and `GET /purchase-orders/by-key/{idempotencyKey}` need an
  `Authorization: Bearer` header with a token the stub issued that has not expired. Without one the
  stub answers `401` with `WWW-Authenticate: Bearer error="invalid_token"` and stores nothing. The
  order list, the webhook routes, `/health` and the `/test/*` switches need no token.

**Orders.**

- `POST /purchase-orders` with an `Idempotency-Key` header and a body with `requestNumber`,
  `supplierCode`, `amount` and `lines` creates an order. Each line has a `description`, a
  `quantity`, a `unitPrice` and an `amount`. It answers `201` with an `orderNumber` such as
  `PO-2026-0001`. A repeat with the same key answers `200` with the same order and stores nothing new.
  A create without the key, `requestNumber`, `amount` or `lines`, with an empty `lines`, or with a
  line that lacks a field is a `400`.
- `GET /purchase-orders/by-key/{idempotencyKey}` answers `200` with the `orderNumber`, or `404` when
  the key is unknown.
- `GET /purchase-orders` lists every stored order in creation order. Each order shows its `lines` in
  the order sent and the `clientId` of the token that created it, so a test can tell that the order
  came after a token request with the sample's credentials.

**Webhooks.**

- `POST /webhooks/purchase-request-approved` receives a
  [webhook delivery](reference/outbound-webhooks.md#webhook-delivery) and checks its Standard
  Webhooks signature. The headers `webhook-id`, `webhook-timestamp` and `webhook-signature` are all
  required. A missing header, a signature that matches no secret, or a timestamp more than 5 minutes
  from the stub's clock is a `401` and stores nothing. The header may hold two signatures separated
  by a space, and one matching signature is enough.
- The body must be JSON with a string at `data.fields.number`, or the route answers `400`. A valid
  delivery is stored once per `webhook-id` and answers `204`. A repeat with the same `webhook-id` also
  answers `204` and stores nothing new.
- The stub checks the signature against the secret of the `Webhook:Secret` setting. Its default is
  `whsec_YXhpcy1kZXZlbG9wbWVudC13ZWJob29rLXNlY3JldA==`, and a `whsec_` secret is the key after
  base64-decoding the rest.
- `GET /webhooks/purchase-request-approved` lists the stored deliveries in arrival order. Each shows
  its `webhookId`, its `type`, its `requestNumber`, taken from `data.fields.number`, and its
  `receivedAt` time.

**Test switches.** Each switch answers `204`, and each drop and each hold happens once.

| Stub route                                   | Effect                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /test/fail-webhook/{requestNumber}`    | Every delivery for that request number answers `500` and stores nothing. Other request numbers are unaffected.                                                                                                                                                                                                                                                                  |
| `POST /test/accept-webhook/{requestNumber}`  | Turns `fail-webhook` off, so the deliveries for that request number are accepted again.                                                                                                                                                                                                                                                                                         |
| `POST /test/drop-next`                       | Drops the response of the next create. It affects the whole stub, so specs that run in parallel drop by key or by request number.                                                                                                                                                                                                                                               |
| `POST /test/drop/{idempotencyKey}`           | Drops the response of the first create with that key.                                                                                                                                                                                                                                                                                                                           |
| `POST /test/drop-request/{requestNumber}`    | Drops the response of the first create for that `requestNumber`, such as `PR-2026-00042`. A spec knows the request number as soon as it creates the request, but not the idempotency key, which only the worker knows, so specs that run in parallel can use it.                                                                                                                |
| `POST /test/hold-request/{requestNumber}`    | Holds back the response of the first create for that `requestNumber`. The create stores its order first, then answers only when `POST /test/release-request/{requestNumber}` is called or the caller hangs up. Tests use it to stop or overtake a worker while its call is still running.                                                                                       |
| `POST /test/unknown-request/{requestNumber}` | Makes the purchase order call for that `requestNumber` end `unknown` and stay so: the first create stores its order but answers `201` without an `orderNumber`, and every lookup for the request answers `503`. An operator then [resolves](reference/process-operator-commands.md#resolve) the call. The switch has no off route, since each spec uses its own request number. |

A dropped create stores the order, then closes the connection without answering, so the retry gets
the stored order back, as in the [lost response](reference/connector-and-package-calls.md#lost-response) flow.
A dropped response cannot make a call `unknown`, because the connector declares `idempotency`, so
the worker sends the call again under the same key and it succeeds. Only a `2xx` body that does not
fit the output goes straight to reconciliation, which is why `unknown-request` answers one.

`GET /health` answers `200`.

## Smoke test fixtures

The smoke tests of `scripts/smoke.sh` keep their fixtures in `tests/smoke/`. A fixture is an application
that one smoke test activates, and nothing else uses it.

| Fixture                         | Smoke test                | What it checks                                                                                                                                                                                                           |
| ------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tests/smoke/package-probe-app` | `scripts/onprem.test.mjs` | A package runner's own HTTP client that calls an undeclared host fails its step. The process's one step runs `test-package/probe` in the `ownOtherHost` mode, and the `operator` role may start and inspect the process. |
