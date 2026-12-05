#!/usr/bin/env bash
# Formatting, analyzers and type checks for backend, frontend and E2E code.
set -euo pipefail
cd "$(dirname "$0")/.."

dotnet format Axis.slnx --verify-no-changes
npm run lint --prefix web
npx --prefix tests/e2e tsc -p tests/e2e/tsconfig.json

# No file but web/src/test/antd.ts names a class of the UI library (D58), see docs/testing.md#rules-for-tests.
node scripts/check-ant-classes.mjs

# Specs match accessible names and texts exactly, and only a pattern matches part of one. The axis/exact-locators rule checks this.
# A platform text comes by its key, and the axis/platform-texts rule refuses one written out, see docs/testing.md#rules-for-tests.
npx --prefix web oxlint --deny-warnings --report-unused-disable-directives -c tests/e2e/.oxlintrc.json tests/e2e

# The SPA's raw HTML, prototype pollution and shared widget rules run in oxlint above. A disable comment never turns off a
# security rule or every rule at once: a security rule's exception is an overrides entry in web/.oxlintrc.json.
if git grep -nE --untracked '(eslint|oxlint)-disable(-next-line|-line)?([[:space:]]*(\*/|--|$)|[^-].*(react/no-danger|no-restricted-(properties|globals)|no-proto|no-extend-native|axis/no-(srcdoc|computed-key-write|prototype-write)))' -- web; then
  echo 'A disable comment names a security rule or no rule. Add an overrides entry in web/.oxlintrc.json with its reason.' >&2
  exit 1
fi

# Oxlint does not read HTML, so the entry pages are matched as text.
if git grep -niE 'dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|insertHTML|createContextualFragment|setHTMLUnsafe|parseHTMLUnsafe|DOMParser|srcdoc|document\.write' -- 'web/*.html'; then
  echo 'An HTML entry page writes raw HTML.' >&2
  exit 1
fi

# A test outside a *PerformanceTests class passes or fails the same way on any runner, so it measures
# no elapsed time. A polling deadline built on DateTime.UtcNow only ends a wait and is allowed.
if git grep -nE --untracked '(^|[^[:alnum:]_])(Stopwatch|GetElapsedTime)([^[:alnum:]_]|$)|\.Elapsed([^[:alnum:]_]|$)' -- 'tests/*.cs' 'controlplane/tests/*.cs' ':(exclude)tests/*PerformanceTests.cs' ':(exclude)controlplane/tests/*PerformanceTests.cs'; then
  echo 'A test outside a *PerformanceTests class measures elapsed time. Assert a count or an outcome, or wait for a state through Polling.' >&2
  exit 1
fi

# A test reaches MinIO only through the helpers of MinioFixture, so no test makes its own S3 client, see docs/testing.md#rules-for-tests.
node scripts/check-test-object-store.mjs

# A JSON comparison in a .NET test goes through JsonAssert.Equal, so a failure names the first difference. An exit code
# goes through CommandAssert.Exit or AdminResult.AssertExit, so a failure prints the command's output. A compound or LINQ
# condition with no message prints its values. A .NET test checks a problem's title only on the script's wording checks,
# and checks a problem by its type otherwise, see docs/testing.md#rules-for-tests.
node scripts/check-test-assertions.mjs
# A .NET test takes today from a fixed clock or from the server, see docs/testing.md#rules-for-tests.
node scripts/check-test-clock.mjs

# A .NET test waits for a state through Polling, never for a time, see docs/testing.md#rules-for-tests.
node scripts/check-test-waits.mjs

# No problem details answer is built outside ProblemAnswer, see docs/reference/problem-types.md#how-the-list-stays-true.
node scripts/check-problem-types.mjs

# Every test class of an integration project reaches a test container, and every performance class there is in the
# performance collection, see docs/testing.md#rules-for-tests.
node scripts/check-integration-classes.mjs

# The control plane's integration tests work in databases of their own on the run's one shared PostgreSQL container, see
# docs/testing.md#shared-test-services. A test class that built a container would start one for each test.
if git grep -nE --untracked 'PostgreSqlBuilder|PostgreSqlContainer' -- 'controlplane/tests/*.cs'; then
  echo "A control plane test starts a PostgreSQL container of its own. Use PostgreSqlFixture on the run's shared container." >&2
  exit 1
fi

# Two paths whose names differ only in letter case collide on a case-insensitive file system such as Windows, where an
# extensionless import then resolves to the wrong file. The extension is left out of the name, so TableFilter.tsx and
# tableFilter.ts collide too. Two files with the same name and different extensions, such as index.ts and index.js, do not.
# A path that the index holds but the working tree has deleted is skipped, so a renamed file counts once, under its new name.
collisions=$(git ls-files --cached --others --exclude-standard | while IFS= read -r path; do
  if [ -e "$path" ]; then printf '%s\n' "$path"; fi
done | awk '
  {
    path = $0; name = path; sub(/.*\//, "", name); stem = path
    if (match(name, /\.[^.]+$/) && name !~ /^\.[^.]+$/) stem = substr(path, 1, length(path) - RLENGTH)
    key = tolower(stem)
    if (!(key in first)) { first[key] = path; firstStem[key] = stem }
    else if (firstStem[key] != stem) print first[key] "  and  " path
  }')
if [ -n "$collisions" ]; then
  printf '%s\n' "$collisions" >&2
  echo 'These paths differ only in letter case and collide on Windows. Rename one path of each pair.' >&2
  exit 1
fi

node scripts/check-links.mjs
node scripts/check-docs.mjs

# The authoring eval's cases and supported models list follow their schemas, see docs/reference/model-bindings.md#the-authoring-eval.
node scripts/check-ai-eval.mjs

# The Helm charts: lint, then validate the rendered manifests against the Kubernetes and cert-manager
# schemas that scripts/setup.sh downloads. No schema is missing-ignored, so a new kind needs its
# schema file.
source scripts/lib/tools.sh
check_chart() {
  local chart=$1
  shift
  "$helm" lint "$chart" --strict -f "$chart/ci/test-values.yaml" "$@"
  "$helm" template "$(basename "$chart")" "$chart" -f "$chart/ci/test-values.yaml" "$@" |
    "$kubeconform" -strict -summary -kubernetes-version "$KUBERNETES_VERSION" \
      -schema-location "$kubernetes_schemas/{{ .ResourceKind }}{{ .KindSuffix }}.json" \
      -schema-location "$crd_schemas/{{ .Group }}/{{ .ResourceKind }}_{{ .ResourceAPIVersion }}.json"
}
check_chart deploy/helm/axis
check_chart deploy/helm/axis-controlplane
# The application package host is off by default, so its objects need a run of their own.
check_chart deploy/helm/axis --set applicationPackageHost.enabled=true
# The alert rules are off by default too.
check_chart deploy/helm/axis --set alerts.enabled=true
