#!/usr/bin/env bash
# Unit tests: no Docker or external services needed. The shards: docs/development.md#shards
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/test-results.sh
source scripts/lib/tools.sh

shard_variable=AXIS_TEST_SHARD
shard="${AXIS_TEST_SHARD:-}"
if [ -z "$shard" ] && [ -n "${NEXKIT_SHARD:-}" ]; then
  shard_variable=NEXKIT_SHARD
  shard="$NEXKIT_SHARD"
fi
run_rest=1
run_vitest=1
web_suite=web
vitest_files=()
if [ -n "$shard" ]; then
  if ! [[ "$shard" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || [ "${BASH_REMATCH[1]}" -gt "${BASH_REMATCH[2]}" ]; then
    echo "$shard_variable must be a shard such as 1/3, not '$shard'." >&2
    exit 2
  fi
  shard_index="${BASH_REMATCH[1]}"
  shard_total="${BASH_REMATCH[2]}"
  if [ "$shard_total" -gt 1 ]; then
    if [ "$shard_index" = 1 ]; then
      run_vitest=0
    else
      run_rest=0
      web_suite="web-$shard_index"
      # Every shard computes the same split, so a failed split stops the run rather than leave files out.
      shard_files="$(node scripts/lib/test-shard.mjs "$shard")"
      if [ -z "$shard_files" ]; then
        echo "Shard $shard has no Vitest file. Use fewer shards." >&2
        exit 2
      fi
      mapfile -t vitest_files <<<"$shard_files"
    fi
  fi
fi

if [ "$run_rest" = 1 ]; then
  # The server tests start the server, which reads the built-in modules, sample modules and built-in applications from artifacts/. NexKit
  # runs this script in a job without scripts/build.sh, which installs them too.
  bash scripts/lib/install-modules.sh
  bash scripts/lib/install-sample-templates.sh
  # The unit test of the TypeScript sample package runs in its installed copy, which has its library in node_modules. The Python
  # sample needs pip and the wheel cache, so only the Node.js one is installed.
  bash scripts/lib/install-sample-packages.sh node

  # The server tests read the server's OpenAPI document. NexKit runs this script without scripts/build.sh, which writes it too.
  dotnet run --project tests/Axis.OpenApiDocument -c Release -- artifacts/openapi/axis-server.json || status=1

  for project in Axis.Server.Tests Axis.Admin.Tests Axis.Configuration.Tests Axis.Data.Tests Axis.Expressions.Tests Axis.Tenancy.Tests Axis.Agent.Tests Axis.Hosting.Tests Axis.PackageHost.Tests Axis.Worker.Tests Axis.Processes.Tests Axis.PurchasingStub.Tests; do
    run_suite "$project" "tests/$project" dotnet test --project "tests/$project" -c Release \
      --report-xunit-junit --report-xunit-junit-filename "$project.xml" --results-directory "$results_dir"
  done
  run_suite PaymentReferences.Tests samples/packages/PaymentReferences.Tests dotnet test --project samples/packages/PaymentReferences.Tests -c Release \
    --report-xunit-junit --report-xunit-junit-filename PaymentReferences.Tests.xml --results-directory "$results_dir"
  run_suite Axis.ControlPlane.Tests controlplane/tests/Axis.ControlPlane.Tests dotnet test --project controlplane/tests/Axis.ControlPlane.Tests -c Release \
    --report-xunit-junit --report-xunit-junit-filename Axis.ControlPlane.Tests.xml --results-directory "$results_dir"
fi

if [ "$run_vitest" = 1 ]; then
  run_suite "$web_suite" web npm test --prefix web -- \
    --reporter=default --reporter=junit --outputFile.junit="$results_dir/$web_suite.xml" "${vitest_files[@]}"
fi

# The scripts' own tests, and the helper tests of tests/e2e and tests/load, are found by name, and the smoke tests that
# scripts/smoke.sh names are left out. See docs/development.md#unit-tests.
if [ "$run_rest" = 1 ]; then
  smoke_tests="$(grep -oE 'scripts/[A-Za-z0-9_-]+\.test\.mjs' scripts/smoke.sh | sort -u)"
  test_files="$(
    find scripts -name '*.test.mjs' -not -path 'scripts/fixtures/*'
    if [ -d tests/e2e ]; then find tests/e2e -maxdepth 1 -name '*.test.ts'; fi
    if [ -d tests/load ]; then find tests/load -maxdepth 1 -name '*.test.mjs'; fi
  )"
  # Each file runs in its own call, one after another, and a failed file does not stop the rest.
  while IFS= read -r file; do
    grep -qxF "$file" <<<"$smoke_tests" && continue
    HELM="$helm" node --test "$file" || status=1
  done < <(sort <<<"$test_files")
  # The sample package payment-terms, installed above with its library.
  node --test artifacts/extensions/payment-terms/1.0.0/index.test.mjs || status=1
  "$promtool" test rules tests/alerts/axis-alerts.test.yaml || status=1
fi

finish_report
