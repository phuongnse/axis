# D177. The package hosts that run an installation's packages carry only their runtime, and one package host image carries every runtime with the build tools

Status: **Agreed**

The owner agreed this on 2026-12-02.

## Context

Every package host image holds its runtime and also the build tools: npm, pip and Trivy. The three runner
images run an installation's packages, which take untrusted input, and never use those tools. An
application's packages are another case: the worker sends each attempt of an application's package, in
any language, to `application-package-host`, and a `publish` and a package test send it each package to
build or test. That host ran `axis-package-host-node`, which has no Python 3, no pip and no Python
runner, so an application's Python package could not build or run outside Development.

Findings in the build tools came from the runner images each time: node-tar in npm (#5421), and the Go
code of Trivy (#3935 and #4736).

## Decision

- **The package hosts that run an installation's packages hold only their runtime and runner.**
  `axis-package-host-dotnet`, `axis-package-host-node` and `axis-package-host-python` each hold
  `Axis.PackageHost`, their one runtime and their runner, and no build tool: no npm, no pip and no Trivy.
- **One package host image holds every runtime and the build tools.** `axis-package-host` holds
  `Axis.PackageHost`, the .NET runtime, Node.js 24 with npm, Python 3 with pip, the Node.js runner, the
  Python runner and SDK, and Trivy at the version that `scripts/lib/trivy.sh` pins.
- **`application-package-host` runs `axis-package-host` under gVisor,** because it builds, tests and runs
  an application's packages of every language. The operator builds an installation's package with it too.

## Consequences

- The runners of an installation's packages carry no build tool that they never use. Each finding in npm,
  pip or Trivy lands in one image, which runs under gVisor where it takes untrusted input.
- An application's Python package builds, tests and runs in the image that production uses.
- The operator mirrors one more image.
- Until the images lose their build tools, the three runner images keep npm, pip and Trivy, and a finding
  in them shows up in several images. #5447 takes the tools out and moves the operator's build to
  `axis-package-host`.

## Alternatives

- **Three sandbox hosts, one for each language.** They would triple the gVisor deployments, the
  `Extensions:Runners:Application` settings and the network policies for no extra isolation.
- **One image for every role, as before.** It keeps the build tools in every runner.
