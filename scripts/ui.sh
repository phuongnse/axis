#!/usr/bin/env bash
# UI tests: the Playwright specs that need no server, in Chromium. They are the design system's previews, its contrast
# and its dev server, and the select helper's own test, under tests/e2e/ui with tests/e2e/playwright.ui.config.ts.
# This script bundles the SPA without the type check, which the build and lint checks run (D176), because the design
# system spec checks that no fixture reaches the server's web root. It then builds and checks the design-system bundle
# with scripts/design-system.sh. It needs no Docker, no Axis server and no Keycloak. Port 5174 must be free, because
# the dev server spec starts Vite there. The results go to artifacts/test-results/ui.xml.
# The run is skipped when every path changed since NexKit's commit is in the `unaffected_by` lists of the `ui` check in
# .nexkit/config.json, which scripts/lib/affected.mjs reads.
# Arguments go to Playwright, for example tests/e2e/ui/select.spec.ts or --grep 'contrast'. A spec path is relative to
# the repository root.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/test-results.sh

playwright_args=()
for argument in "$@"; do
  case "$argument" in
    tests/e2e/*) playwright_args+=("${argument#tests/e2e/}") ;;
    *) playwright_args+=("$argument") ;;
  esac
done

if affected ui; then
  npm run build:bundle --prefix web
  scripts/design-system.sh
  export AXIS_UI_JUNIT="$results_dir/ui.xml"
  run_suite ui tests/e2e npm test --prefix tests/e2e -- --config playwright.ui.config.ts "${playwright_args[@]}"
else
  skip_suite ui tests/e2e
fi

finish_report
