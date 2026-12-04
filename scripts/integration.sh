#!/usr/bin/env bash
# Integration tests against real PostgreSQL and Keycloak containers (requires Docker).
# The integration tests also run the test scenarios of every application under samples/apps/.
# The Keycloak theme and Axis's Keycloak provider are built first, because the tests' Keycloak loads them. The Python sample package is installed first too,
# because the tests copy it from artifacts/extensions.
# Before that, scripts/lib/docker-images.mjs loads the container images that setup saved in ~/.cache/axis-docker, so the
# tests pull none that the cache holds, see docs/development.md#integration-tests. Testcontainers' cleanup helper is
# pinned here, because it is one of those images.
# Each application's scenarios are a suite named scenarios-NAME, written by that test.
# The integration tests and the scenarios are skipped when every path changed since NexKit's commit is
# in the `unaffected_by` lists of .nexkit/config.json, which scripts/lib/affected.mjs reads. The smoke
# test of scripts/dev.sh runs in scripts/smoke.sh.
# The control plane has an integration suite of its own, Axis.ControlPlane.Integration.Tests. It is built
# first and then runs in the background beside Axis.Integration.Tests, and it is skipped with it. Its output
# is printed when Axis.Integration.Tests ends. The split counts its seconds toward shard 1.
# Arguments go to dotnet test, for example --filter-class 'Axis.Integration.Tests.Studio*'. With
# arguments only the matching integration tests run and the summary lists only them: the scenario suites
# and the control plane suite are not expected. A filtered run of the control plane suite goes through
# dotnet test --project controlplane/tests/Axis.ControlPlane.Integration.Tests. A change is checked in
# minutes, and the full run stays the check.
# Without arguments the performance tests, whose classes end in PerformanceTests, never run here:
# scripts/performance.sh runs them, in a workflow of its own on main.
# AXIS_INTEGRATION_SHARD, such as 2/3, runs one shard of Axis.Integration.Tests, so CI and NexKit's
# checks can split the suite over parallel jobs. NEXKIT_SHARD takes the same shard when AXIS_INTEGRATION_SHARD
# is unset, and AXIS_INTEGRATION_SHARD wins when both are set. scripts/lib/integration-shard.mjs gives each shard its
# test classes by their durations in tests/Axis.Integration.Tests/class-durations.json. A shard expects
# the scenario suites only when it holds the class that writes them: ScenarioRunnerTests. Shard 1 also
# runs the control plane suite, and runs only that suite when the split gives it no class, which happens
# when that suite alone outweighs a shard's share. The shard cannot be combined with arguments.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/test-results.sh

export TESTCONTAINERS_RYUK_CONTAINER_IMAGE=testcontainers/ryuk:0.14.0

# A shard runs its own classes; without one, every class but the performance tests runs.
filter=(--filter-not-class '*PerformanceTests')
shard_classes=
control_plane=true
integration_suite=true
shard_variable=AXIS_INTEGRATION_SHARD
shard="${AXIS_INTEGRATION_SHARD:-}"
if [ -z "$shard" ] && [ -n "${NEXKIT_SHARD:-}" ]; then
  shard_variable=NEXKIT_SHARD
  shard="$NEXKIT_SHARD"
fi
if [ -n "$shard" ]; then
  if ! [[ "$shard" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || [ "${BASH_REMATCH[1]}" -gt "${BASH_REMATCH[2]}" ]; then
    echo "$shard_variable must be a shard such as 1/3, not '$shard'." >&2
    exit 2
  fi
  shard_index="${BASH_REMATCH[1]}"
  if [ "$#" -gt 0 ]; then
    echo "$shard_variable cannot be combined with arguments: run the matching tests without a shard." >&2
    exit 2
  fi
  shard_classes="$(node scripts/lib/integration-shard.mjs --classes "$shard")"
  if [ -z "$shard_classes" ] && [ "$shard_index" = 1 ]; then
    integration_suite=false
  else
    shard_filter="$(node scripts/lib/integration-shard.mjs "$shard")"
    mapfile -t filter <<<"$shard_filter"
  fi
  [ "$shard_index" = 1 ] || control_plane=false
fi

# Whether this run holds the test class NAME, which writes scenario suites.
holds() { [ -z "$shard" ] || grep -qx "Axis.Integration.Tests.$1" <<<"$shard_classes"; }

scenario_suites=()
if holds ScenarioRunnerTests; then
  for manifest in samples/apps/*/application.json; do
    name="$(node -p "JSON.parse(require('fs').readFileSync('$manifest','utf8')).name")"
    scenario_suites+=("scenarios-$name")
  done
fi

# The integration tests' Keycloak loads the Axis theme from the test output, which copies artifacts/keycloak-theme.
build_theme() { npm run build:keycloak-theme --prefix web; }
# It also loads Axis's Keycloak provider from the test output, which copies artifacts/keycloak-providers. The build needs the JDK and
# Keycloak images, which docker-images.mjs load has restored, see docs/reference/identity-provider.md#axiss-keycloak-provider.
build_provider() { bash scripts/lib/build-keycloak-provider.sh; }
install_sample_packages() { bash scripts/lib/install-sample-packages.sh; }

if [ "$#" -gt 0 ]; then
  node scripts/lib/docker-images.mjs load
  build_theme
  build_provider
  install_sample_packages
  run_suite Axis.Integration.Tests tests/Axis.Integration.Tests dotnet test --project tests/Axis.Integration.Tests -c Release \
    --report-xunit-junit --report-xunit-junit-filename Axis.Integration.Tests.xml --results-directory "$results_dir" "$@"
  finish_report
fi

if affected integration; then
  node scripts/lib/docker-images.mjs load
  build_theme
  build_provider
  install_sample_packages
  for suite in "${scenario_suites[@]}"; do expect_suite "$suite" .; done
  if [ "$control_plane" = true ]; then
    # Build the control plane suite first, so the two dotnet test runs never build the shared projects at once.
    dotnet build controlplane/tests/Axis.ControlPlane.Integration.Tests -c Release
    control_plane_log="$(mktemp)"
    rm -f "$results_dir/Axis.ControlPlane.Integration.Tests.xml"
    suites+=("Axis.ControlPlane.Integration.Tests:controlplane/tests/Axis.ControlPlane.Integration.Tests")
    dotnet test --project controlplane/tests/Axis.ControlPlane.Integration.Tests -c Release --no-build \
      --report-xunit-junit --report-xunit-junit-filename Axis.ControlPlane.Integration.Tests.xml --results-directory "$results_dir" \
      >"$control_plane_log" 2>&1 &
    control_plane_pid=$!
  fi
  if [ "$integration_suite" = true ]; then
    run_suite Axis.Integration.Tests tests/Axis.Integration.Tests dotnet test --project tests/Axis.Integration.Tests -c Release \
      --report-xunit-junit --report-xunit-junit-filename Axis.Integration.Tests.xml --results-directory "$results_dir" "${filter[@]}"
  fi
  if [ "$control_plane" = true ]; then
    wait "$control_plane_pid" || status=1
    cat "$control_plane_log"
    rm -f "$control_plane_log"
  fi
else
  for suite in "${scenario_suites[@]}"; do skip_suite "$suite" .; done
  [ "$integration_suite" = false ] || skip_suite Axis.Integration.Tests tests/Axis.Integration.Tests
  [ "$control_plane" = false ] || skip_suite Axis.ControlPlane.Integration.Tests controlplane/tests/Axis.ControlPlane.Integration.Tests
fi

finish_report
