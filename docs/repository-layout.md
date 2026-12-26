# Repository layout

This page shows where each part of Axis lives in the repository and the rules that every module
follows, so that a new project or folder lands in the right place. How the hosts fit together is in
[architecture](architecture.md).

## Repository layout

The tree below names each top-level folder and the projects in it. A project is created when the
first issue needs it, and the tree lists only folders that exist. The .NET projects are in the
solution `Axis.slnx`.

```text
src/
  Axis.Server/            ASP.NET Core host: API, BFF, SPA hosting
  Axis.Worker/            background host
  Axis.Agent/             the agent host, which runs authoring requests
  Axis.Hosting/           code that the hosts share: the health endpoints, the tenant rounds and the problem types
  Axis.Admin/             console host for tenant provisioning, migrations, activation, backup and
                          restore, and the publisher
  Axis.Administration/    library behind the Axis.Admin commands, such as the tenant setting commands
                          and the platform audit records
  Axis.Studio/            library behind Studio's application folders: the folder list and settings, the write
                          lock, revisions and drafts
  Axis.Scenarios.Runner/  library that runs an application's test scenarios, from a folder or from
                          files in memory; used by Axis.Scenarios and the publisher
  Axis.Scenarios/         console host over Axis.Scenarios.Runner
  Axis.PackageHost/       console host of the package build: checks, scans and writes a C#, Node.js or Python package,
                          and of the package runners: the host that starts them and the C# runner
  Axis.Core/              shared primitives: the tenant context and telemetry
  Axis.Configuration/     resource model, file loader, JSON Schemas, compiler, diagnostics, releases,
                          extension package catalog
  Axis.Expressions/       expression parser, type checker, interpreter, SQL translation
  Axis.Data/              entity storage mapping, schema planning, record commands, data sources
  Axis.Processes/         work items, steps, the task API, the record command, connector calls,
                          package operations, events, triggers, schedules and inbound endpoint starts
  Axis.Policy/            policy evaluation: entity, data source and process grants, record filters,
                          field sets
  Axis.Presentation/      the platform site, its texts and the site, page and widget metadata served
                          to the SPA
  Axis.Tenancy/           tenant resolution, connection factory, platform schema
  Axis.Extensions/        contracts for extension packages: operation interface, operation context
sdk/                      the runner protocol's JSON Schema, and the Node.js and Python runners and SDKs
web/                      React + TypeScript SPA (Vite), Ant Design, and the Keycloak login theme
tests/
  Axis.<Module>.Tests/    unit tests per module
  Axis.Integration.Tests/ PostgreSQL and Keycloak (Testcontainers) and API integration tests
  Axis.LoadData/          generator of the load test's typical-size application with seeds
  Axis.OpenApiDocument/   console that writes the server's OpenAPI document with the unit tests' host settings
  Axis.PurchasingStub/    purchasing system stub for tests, scripts/dev.sh and Docker Compose
  Axis.PurchasingStub.Tests/ tests of the purchasing system stub
  ai-eval/                the cases of the authoring eval, and the JSON Schemas that they and the supported models list follow
  alerts/                 tests of the alert rules in deploy/helm/axis/alerts, run with promtool
  packages/               test-only extension packages:
    InitializerPackage/   a C# package whose code writes marker files when it runs
    TestPackage/          the C# sources of the test package, which covers the capability limits
    TestPackage.V1/       version 1.0.0 of the test package
    TestPackage.V1_1/     version 1.1.0 of the test package
    TestPackage.V2/       version 2.0.0 of the test package
    PythonPackage/        a Python test package of plain files, with a local dependency
    node-probe-package/   a Node.js package of probe operations, for the runner tests
    node-test-package/    a Node.js package with a local dependency
  load/                   the k6 scenarios of the load tests
  smoke/                  fixture applications and packages that the smoke tests activate, publish or build
  e2e/                    Playwright journeys against the running server, and their fixtures
controlplane/
  src/Axis.ControlPlane/  the control plane service: its settings, its own schema and migrations,
                          its job queue and audit records, health and telemetry
  src/Axis.ControlPlane.Admin/  the operator's commands of the control plane
  tests/
    Axis.ControlPlane.Tests/ its unit tests
    Axis.ControlPlane.Integration.Tests/ its integration tests on PostgreSQL (Testcontainers)
modules/                  built-in modules, as configuration, installed with Axis: organization and
                          approvals
applications/             built-in applications, as configuration, installed with Axis: approvals
samples/
  apps/                   the sample applications, as configuration only
  modules/                the sample module department-budgets, as configuration
  packages/               the sample extension packages:
    PaymentReferences/    the C# package with a creditor reference operation
    PaymentReferences.Tests/ unit tests of PaymentReferences
    payment-terms/        the TypeScript package
    phone-numbers/        the Python package
  keycloak/               the development Keycloak realms and their keys
  postgres/               init-roles.sql: the development database roles and the preview tenant's
                          database
deploy/
  compose/                production Compose example
  helm/axis/              Helm chart for Kubernetes
  helm/axis-controlplane/ Helm chart that installs the Axis control plane of a region on Kubernetes
  keycloak/               the breached-password list that tenant realms check and the source of Axis's Keycloak provider
benchmarks/
  access-rules/           an experiment that no check runs: hidden tests of apps that AI agents build on Supabase
docs/                     the docs, and the map of them in README.md
scripts/                  the scripts of AGENTS.md and the checks that lint runs
```

Sample templates, as configuration, go in `samples/templates/`. That folder does not exist yet, so the
tree does not list it.

- **`src/Axis.PackageHost/`**. The package host. Its `build` command checks, scans and writes a C#, Node.js or
  Python package, see [building a package](reference/extension-packages.md#building-a-package). Its `host`
  mode listens for runner protocol connections, starts a runner process for each and also builds a package that a
  `build` message sends, and builds and tests one that a `test` message sends, and its `runner` mode
  runs one installed C# package version over [the runner protocol](reference/package-runners.md#the-runner-protocol).
  For a Node.js package the host starts the runner in `sdk/node/` instead, and for a Python package the runner in
  `sdk/python/`.
- **`axis-package-host-<language>` images.** The `Dockerfile` builds one for each language. Each holds
  `Axis.PackageHost`, one runtime and its runner, and no build tool, and runs the `host` mode. `build` in one is refused, see
  [images](reference/installation.md#images) and [package runners](reference/package-runners.md#package-runners).
- **`axis-package-host` image.** The `Dockerfile` builds one image that holds `Axis.PackageHost`, Trivy, npm, pip, every runtime and
  every runner. The operator builds packages with it and `application-package-host` runs it, see
  [images](reference/installation.md#images).
- **`sdk/`**. The runner protocol's schema, `package-runner-protocol.schema.json`.
- **`sdk/node/`**. The Node.js runner and its SDK, which the package host starts for a `node` package.
- **`sdk/python/`**. The Python runner, `axis_runner.py`, and the SDK module `axis_sdk`, which uses only the Python
  standard library. The package host starts it for a `python` package, and the `axis-package-host-python` and `axis-package-host` images
  copy the folder to `/app/sdk/python`.

## Module rules

These rules keep the modules apart, so that each one can change behind its contracts.

- **Ownership.** Each module owns its tables and its public contracts. Other modules use only those
  contracts and never read another module's tables directly.
- **Dependency direction.** Dependencies point inward:
  - Hosts depend on modules.
  - Modules depend on `Axis.Core` and on other modules' contracts.
  - Nothing depends on a host.
- **Shared transactions.** A module that takes part in a step transaction receives the shared
  connection and transaction through a unit-of-work contract, so writes through EF Core and through
  Npgsql commit together.
- **Persistence boundary.** Engine logic does not depend on ASP.NET Core or on persistence details.
  It depends on small interfaces with infrastructure implementations (ports and adapters).
- **Commands and queries.** Commands enforce state transitions, and queries return authorized
  projections. Both use the same tenant database, with no separate read store.
