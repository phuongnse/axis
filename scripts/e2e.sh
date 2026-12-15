#!/usr/bin/env bash
# End-to-end tests: real server, real PostgreSQL and the built SPA in Chromium (requires Docker).
# Keycloak runs with the development realm from samples/keycloak, and Playwright starts the
# server only once the realm answers. Keycloak imports the organization realm company too. It listens on
# AXIS_E2E_KEYCLOAK_PORT (default 8180) inside and outside its container, so the axis realm reaches the company
# realm at the address the browser uses. This script then adds the axis first login flow to the axis realm through the
# admin API, before the server starts. The server signs people in through that realm at
# /api/auth/sign-in. The SPA does not offer it yet. The realm signs people in on the Axis theme, which this script
# builds into artifacts/keycloak-theme and mounts read-only before Keycloak starts. Keycloak also loads Axis's Keycloak
# provider, which this script builds into artifacts/keycloak-providers and mounts read-only the same way.
# The axis realm sends its emails, such as a password reset link, to Mailpit. This script starts Mailpit on a Docker
# network of its own with the alias mailpit, joins Keycloak to that network, and removes both at the end. Mailpit also
# publishes its SMTP and API ports on 127.0.0.1: the control plane sends its emails to the SMTP port, and Playwright
# reads them through the API at AXIS_E2E_MAILPIT_URL. Playwright also gets the SMTP port as AXIS_E2E_MAILPIT_SMTP_PORT, for
# the control plane that the sign-up journey starts.
# This script also starts MinIO, an S3-compatible store, with the bucket axis-exports and a KMS key, because the export
# job stores its ZIP encrypted in a bucket that exists. It gives Playwright the five settings of Cell:ExportStorage as
# AXIS_E2E_EXPORT_STORAGE_URL, _BUCKET, _REGION, _ACCESS_KEY and _SECRET_KEY, and removes the container at the end. Only
# the two cell specs (the cell console spec and the cell quota journey) give them to their server and publisher, and
# export a tenant.
# NexKit's engine, which the agent host and Studio's routes call, runs from NexKit's pinned image in a container with the limits of the
# Compose service engine. It publishes its port on a free loopback port, and this script waits until its describe call answers.
# Playwright gets the address as AXIS_E2E_ENGINE_URL, which tests/e2e/server-settings.ts gives every server and agent host as
# Ai__EngineUrl. The container is removed at the end.
# Keycloak also gets the axis-admin bootstrap client and the breached-password list, which Axis.Admin tenant create needs.
# This script creates the PostgreSQL role axis_admin and gives Playwright AXIS_E2E_ADMIN_DATABASE and
# AXIS_E2E_IDENTITY_ADMIN_SECRET. tests/e2e/admin-tool.ts runs Axis.Admin with them, and the realm emails go to
# mailpit:1025.
# The server starts with nine applications active: the generic E2E test application in
# tests/e2e/fixtures/e2e-app, the purchase request sample in samples/apps/purchase-requests, the
# leave request sample in samples/apps/leave-requests, the service desk sample in
# samples/apps/service-desk, the asset management sample in samples/apps/asset-management and the
# sub-process fixture in tests/e2e/fixtures/subprocess-app, the host site fixture in tests/e2e/fixtures/host-site-app, the organization fixture in tests/e2e/fixtures/organization-app and the approvals fixture in tests/e2e/fixtures/approvals-app.
# The host site's site has the host hostsite.localhost, one of the main tenant's hosts, which serves only that site.
# A spec can activate another folder during the run: tests/e2e/activate.ts starts the built server
# once more on a spare port with that folder in ActivateOnStartup, waits until it is ready and
# stops it. The main server then serves the new release. The release-pinning spec activates
# tests/e2e/fixtures/release-app that way. The purchase request release spec activates a changed copy
# of the purchase request sample, and activates the committed sample again when it ends.
# The main E2E server's Studio edits a copy of the purchase request sample, which this script makes in a temporary
# folder for each run and deletes on exit, so a saved resource never changes a file under samples/. No spec writes to
# that copy.
# The worker runs against the same database while Playwright runs, with a 5 second lease. A spec
# can restart it: it writes the restart file, then stops the worker process. The run fails if the
# worker exits without a restart request, or never finds the tenant database migrated.
# One publisher, `axis-admin publisher`, runs against the same database and writes
# artifacts/logs/e2e-publisher.log. It waits until the server has migrated the database, then runs the
# publish requests of Studio. The run fails if it exits during the run or never finds the database migrated.
# One Node.js package host, `Axis.PackageHost host`, runs from the build output on a free loopback port and reads
# artifacts/extensions. It writes artifacts/logs/e2e-package-host.log. The worker sends its `node` calls to it through
# Extensions__Runners__Node, see docs/reference/package-runners.md#package-runners. The run fails if it exits during the run.
# The purchase request release spec also holds the Studio journey: edit, validate, preview on localhost, publish and
# activation, all through the publisher and with no admin command.
# The purchasing system stub from tests/Axis.PurchasingStub runs from the build output on
# $AXIS_E2E_PURCHASING_PORT (default 5281). Specs find it at $AXIS_E2E_PURCHASING_URL. The run
# fails if it never answers. The server and the worker run in Development, because only
# Development lets a connector call the stub over http. Their purchasing system bindings point at
# the stub, so an approved purchase request creates its purchase order there.
# The control plane runs from the build output on $AXIS_E2E_CONTROL_PLANE_PORT (default 5290) in Testing, with its
# own database axis_controlplane and the region directory's database axis_directory. Specs find it at
# $AXIS_E2E_CONTROL_PLANE_URL. It sends its emails to Mailpit, and the links in them start with that address. The run
# fails if it never answers.
# PostgreSQL loads samples/postgres/init-roles.sql on its first start, which creates the database
# roles axis_schema and axis_runtime. The server runs startup activation as axis_schema and serves
# requests as axis_runtime. The worker runs only as axis_runtime and gets no schema connection string.
# The same file creates the preview tenant's database axis_preview and its roles axis_preview_schema and
# axis_preview_runtime. The server and the worker serve the preview tenant default-preview on localhost,
# while the main tenant stays on 127.0.0.1, so one server serves both. The preview tenant has no
# deployment bindings, and the worker gets only its runtime connection string.
# The same file creates axis_scenario, a role with CREATEDB that owns no database. Only the publisher gets it, as
# Scenarios__ServerConnectionString, to run test scenarios, and the server sets Studio__Tests=true. Playwright gets it
# too, as AXIS_E2E_SCENARIO_DATABASE, for the publishers that the AI authoring specs start.
# A third tenant, journey, is for Studio journeys. This script creates its database axis_journey and its roles
# axis_journey_schema and axis_journey_runtime through psql, because the init script is shared with Compose. A
# second server serves it on 127.0.0.2, in the Testing environment, with Studio:ApplicationsPath set to a
# temporary folder. Only the empty application tests/e2e/fixtures/journey-base is active at start, because only
# startup activation migrates a tenant database. Playwright starts that server after the main one, which
# shares the platform database. The worker and the publisher serve the journey tenant too, and the run fails if
# either log never reports it ready. The setup step signs the author, the requester, the service desk lead,
# the agent, the approver, the asset manager, the employee, the auditor, the department managers and the
# platform operator in on its host.
# The tenant create spec signs a person in on the host of the tenant it creates, over https and with no port. This script
# makes a throwaway certificate with openssl for the run, in a temporary folder that it removes at the end, and gives
# Playwright its paths as AXIS_E2E_TLS_CERT and AXIS_E2E_TLS_KEY. It also gives AXIS_E2E_TENANT_HTTPS_PORT (default
# 5283), the https port of the server that the spec starts after tenant create. The tenant terms spec serves its own
# tenant on the next port, so the two can run at the same time. That server reads its tenants from the
# tenant directory and stops when the test ends. The spec's browser maps the tenant host on port 443 to it. The same
# spec runs the users and hosts journey on that tenant: its first administrator disables a person on the users page,
# the person's sign-in is refused until the administrator enables them, and after tenant host add a person signs in on
# the added host.
# Keycloak imports the operator realm axis-operators too. The cell console spec serves a cell on the offset 3 of that port,
# with the console host console.localhost, and signs the development operator in to the cell console through that realm.
# The cell quota journey serves a cell on the offset 4 and signs in an operator account of its own. Both start their cell
# through tests/e2e/cell.ts. The sign-up journey serves a cell on the offset 13 and starts a control plane of its own, which
# provisions its tenant in that cell, see docs/testing-e2e-stack.md.
# The operator's new terms journey serves its tenant on the offset 14, from a directory server with the cell settings.
# The billing journey serves a cell on the offset 15 and starts a control plane of its own, see docs/testing-e2e-stack.md.
# The Ask AI agent spec serves its directory tenant on the offset 9, the AI authoring journey spec on the offset 10 and the AI
# authoring refusals spec on the offset 16 and the AI authoring own-key journey spec on the offset 18. Each makes its own
# certificate for `*.eval.localhost` and starts its own agent host and tunnel proxy, and stops them when it ends. The four AI
# authoring specs hold one lock, see docs/testing-e2e-stack.md.
# Before the first container starts, scripts/lib/docker-images.mjs loads the container images that setup saved in
# ~/.cache/axis-docker, so the run pulls none that the cache holds, see docs/development.md#end-to-end-tests.
# Playwright and the services it starts are skipped when every path changed since NexKit's commit is in the
# `unaffected_by` lists of .nexkit/config.json, which scripts/lib/affected.mjs reads. The smoke tests run in scripts/smoke.sh.
# The specs that need no server, such as the design system's, run in scripts/ui.sh.
# Arguments go to Playwright, for example tests/e2e/specs/studio.spec.ts or --grep 'publishes'. A spec path
# is relative to the repository root. With arguments only the matching specs run, after the setup project.
# A change is checked in minutes, and the full run stays the check.
# AXIS_E2E_SHARD, such as 2/3, runs that shard of Playwright, so CI and NexKit's checks can split the suite
# over several machines. NEXKIT_SHARD takes the same shard when AXIS_E2E_SHARD is unset, and AXIS_E2E_SHARD wins
# when both are set. Without arguments a shard runs the specs that scripts/lib/e2e-shard.mjs gives it,
# split by the durations in tests/e2e/spec-durations.json. With arguments Playwright's --shard splits the
# matching tests. A shard's Playwright results go to playwright-<n>.xml, so no two shards share a file.
# Without it the whole suite runs.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/test-results.sh

# Playwright runs in tests/e2e, so a spec path given from the repository root is made relative to it.
playwright_args=()
for argument in "$@"; do
  case "$argument" in
    tests/e2e/*) playwright_args+=("${argument#tests/e2e/}") ;;
    *) playwright_args+=("$argument") ;;
  esac
done

# AXIS_E2E_SHARD, such as 2/3, runs one shard of Playwright. NEXKIT_SHARD does the same when AXIS_E2E_SHARD is unset.
playwright_suite=playwright
shard_variable=AXIS_E2E_SHARD
shard="${AXIS_E2E_SHARD:-}"
if [ -z "$shard" ] && [ -n "${NEXKIT_SHARD:-}" ]; then
  shard_variable=NEXKIT_SHARD
  shard="$NEXKIT_SHARD"
fi
if [ -n "$shard" ]; then
  if ! [[ "$shard" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || [ "${BASH_REMATCH[1]}" -gt "${BASH_REMATCH[2]}" ]; then
    echo "$shard_variable must be a shard such as 1/3, not '$shard'." >&2
    exit 2
  fi
  playwright_suite="playwright-${BASH_REMATCH[1]}"
  if [ "${#playwright_args[@]}" -eq 0 ]; then
    # Every shard computes the same split, so a failed split stops the run rather than leave specs out.
    shard_specs="$(node scripts/lib/e2e-shard.mjs "$shard")"
    if [ -z "$shard_specs" ]; then
      echo "Shard $shard has no spec. Use fewer shards." >&2
      exit 2
    fi
    mapfile -t playwright_args <<<"$shard_specs"
  else
    playwright_args=("--shard=$shard" "${playwright_args[@]}")
  fi
fi

image="postgres:18-alpine"
container="axis-e2e-postgres-$$"
password="e2e-$RANDOM$RANDOM"
identity_admin_secret="e2e-$RANDOM$RANDOM"
keycloak_image="quay.io/keycloak/keycloak:26.8.2"
keycloak_container="axis-e2e-keycloak-$$"
mailpit_image="axllent/mailpit:v1.32.0"
mailpit_container="axis-e2e-mailpit-$$"
# The last Bitnami build, which the integration tests pin too: MinIO no longer publishes its images on Docker Hub.
minio_image="bitnamilegacy/minio:2025.7.23"
minio_container="axis-e2e-minio-$$"
minio_bucket="axis-exports"
minio_user="axis-e2e"
minio_password="e2e-$RANDOM$RANDOM$RANDOM"
# NexKit's engine, the image that scripts/docker-images.json lists and the Compose service engine runs.
engine_image="ghcr.io/phuongnse/nexkit-engine:7.3.2"
engine_container="axis-e2e-engine-$$"
network="axis-e2e-$$"

purchasing_pid=""
control_plane_pid=""
publisher_pid=""
package_host_pid=""
worker_pid=""
worker_dir="$(mktemp -d)"
export AXIS_E2E_WORKER_PID_FILE="$worker_dir/worker.pid"
export AXIS_E2E_WORKER_RESTART_FILE="$worker_dir/restart"
studio_dir="$(mktemp -d)"
cp -R samples/apps/purchase-requests "$studio_dir/purchase-requests"
export AXIS_E2E_STUDIO_FOLDER="$studio_dir/purchase-requests"
# Studio creates the journey tenant's applications folder when its server starts.
journey_dir="$(mktemp -d)"
export AXIS_E2E_JOURNEY_APPLICATIONS="$journey_dir/applications"
# The certificate of the https server for a created tenant. Only the tenant create spec uses it.
tls_dir="$(mktemp -d)"

# stop_worker: stops the restart loop first, so it starts no new worker, then the worker itself.
stop_worker() {
  if [ -n "$worker_pid" ]; then
    kill "$worker_pid" 2>/dev/null || true
    if [ -s "$AXIS_E2E_WORKER_PID_FILE" ]; then kill "$(cat "$AXIS_E2E_WORKER_PID_FILE")" 2>/dev/null || true; fi
    wait "$worker_pid" 2>/dev/null || true
    worker_pid=""
  fi
  rm -rf "$worker_dir"
}

cleanup() {
  stop_worker
  if [ -n "$publisher_pid" ]; then
    kill "$publisher_pid" 2>/dev/null || true
    wait "$publisher_pid" 2>/dev/null || true
  fi
  if [ -n "$package_host_pid" ]; then
    kill "$package_host_pid" 2>/dev/null || true
    wait "$package_host_pid" 2>/dev/null || true
  fi
  rm -rf "$studio_dir" "$journey_dir" "$tls_dir"
  if [ -n "$purchasing_pid" ]; then
    kill "$purchasing_pid" 2>/dev/null || true
    wait "$purchasing_pid" 2>/dev/null || true
  fi
  if [ -n "$control_plane_pid" ]; then
    kill "$control_plane_pid" 2>/dev/null || true
    wait "$control_plane_pid" 2>/dev/null || true
  fi
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker rm -f "$keycloak_container" >/dev/null 2>&1 || true
  docker rm -f "$mailpit_container" >/dev/null 2>&1 || true
  docker rm -f "$minio_container" >/dev/null 2>&1 || true
  docker rm -f "$engine_container" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if affected playwright; then
  node scripts/lib/docker-images.mjs load
  docker run -d --name "$container" -e POSTGRES_USER=axis -e POSTGRES_DB=axis \
    -e POSTGRES_PASSWORD="$password" -p 127.0.0.1::5432 \
    -v "$PWD/samples/postgres/init-roles.sql:/docker-entrypoint-initdb.d/init-roles.sql:ro" "$image" >/dev/null
  port="$(docker port "$container" 5432/tcp | head -n1 | sed 's/.*://')"

  # Keycloak starts now and imports the realm while PostgreSQL and the build get ready. It mounts the folder of the
  # theme, so the rebuild in scripts/build.sh later is fine. Axis's Keycloak provider is mounted the same way.
  npm run build:keycloak-theme --prefix web
  bash scripts/lib/build-keycloak-provider.sh
  keycloak_port="${AXIS_E2E_KEYCLOAK_PORT:-8180}"
  # The realm names Mailpit by its alias, so both containers join a network of their own.
  docker network create "$network" >/dev/null
  docker run -d --name "$mailpit_container" --network "$network" --network-alias mailpit \
    -p 127.0.0.1::1025 -p 127.0.0.1::8025 "$mailpit_image" >/dev/null
  mailpit_smtp_port="$(docker port "$mailpit_container" 1025/tcp | head -n1 | sed 's/.*://')"
  mailpit_api_port="$(docker port "$mailpit_container" 8025/tcp | head -n1 | sed 's/.*://')"
  export AXIS_E2E_MAILPIT_URL="http://127.0.0.1:$mailpit_api_port" AXIS_E2E_MAILPIT_SMTP_PORT="$mailpit_smtp_port"
  # MinIO accepts the server-side encryption of the export upload only when it has a KMS key.
  minio_kms_key="$(openssl rand -base64 32)"
  docker run -d --name "$minio_container" -e MINIO_ROOT_USER="$minio_user" -e MINIO_ROOT_PASSWORD="$minio_password" \
    -e MINIO_DEFAULT_BUCKETS="$minio_bucket" -e MINIO_KMS_SECRET_KEY="axis-e2e:$minio_kms_key" \
    -p 127.0.0.1::9000 "$minio_image" >/dev/null
  minio_port="$(docker port "$minio_container" 9000/tcp | head -n1 | sed 's/.*://')"
  minio_url="http://127.0.0.1:$minio_port"
  # The engine runs with the limits of the Compose service engine: read-only, /tmp as tmpfs and no capability.
  docker run -d --name "$engine_container" --read-only --tmpfs /tmp --cap-drop ALL \
    -p 127.0.0.1::8080 "$engine_image" >/dev/null
  engine_port="$(docker port "$engine_container" 8080/tcp | head -n1 | sed 's/.*://')"
  engine_url="http://127.0.0.1:$engine_port"
  # The breached-password list is a Bloom filter that refuses one random password in 10,000 by default. The specs make
  # many random passwords, so this run asks for one in ten million.
  docker run -d --name "$keycloak_container" --network "$network" \
    -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=admin \
    -e KC_BOOTSTRAP_ADMIN_CLIENT_ID=axis-admin -e KC_BOOTSTRAP_ADMIN_CLIENT_SECRET="$identity_admin_secret" \
    -v "$PWD/deploy/keycloak/password-blacklists:/opt/keycloak/data/password-blacklists:ro" \
    -v "$PWD/samples/keycloak:/opt/keycloak/data/import:ro" \
    -v "$PWD/artifacts/keycloak-theme:/opt/keycloak/themes:ro" \
    -v "$PWD/artifacts/keycloak-providers:/opt/keycloak/providers:ro" -p "127.0.0.1:$keycloak_port:$keycloak_port" \
    "$keycloak_image" start-dev --import-realm --features=cimd --http-port="$keycloak_port" \
    --spi-password-policy-password-blacklist-false-positive-probability=0.0000001 >/dev/null

  # Check over TCP: the image's initialization server listens only on the Unix socket, so the check
  # succeeds only after the init scripts have run.
  timeout="${AXIS_E2E_POSTGRES_TIMEOUT:-60}"
  ready=0
  reason="was not ready after $timeout seconds"
  last=""
  for _ in $(seq 1 "$timeout"); do
    if last="$(docker exec "$container" pg_isready -h 127.0.0.1 -U axis -d axis 2>&1)"; then
      ready=1
      break
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" != "true" ]; then
      reason="stopped before it was ready"
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    {
      echo "PostgreSQL in $container $reason."
      echo "Last pg_isready output: ${last:-<none>}"
      echo "Container logs:"
      docker logs "$container" 2>&1 || true
    } >&2
    exit 1
  fi

  # The journey tenant's database and roles, and the control plane's two databases. CREATE DATABASE cannot run in a
  # multi-statement transaction, so each statement has its own -c.
  docker exec "$container" psql -U axis -d axis -v ON_ERROR_STOP=1 \
    -c "CREATE ROLE axis_journey_schema LOGIN PASSWORD 'axis'" \
    -c "CREATE ROLE axis_journey_runtime LOGIN PASSWORD 'axis'" \
    -c "CREATE ROLE axis_admin LOGIN PASSWORD 'axis' CREATEDB CREATEROLE" \
    -c "CREATE DATABASE axis_journey OWNER axis_journey_schema" \
    -c "CREATE ROLE axis_controlplane LOGIN PASSWORD 'axis'" \
    -c "CREATE ROLE axis_directory LOGIN PASSWORD 'axis'" \
    -c "CREATE DATABASE axis_controlplane OWNER axis_controlplane" \
    -c "CREATE DATABASE axis_directory OWNER axis_directory" >/dev/null

  # The tenant create spec's server answers https on *.localhost with this certificate, and Chromium accepts it there.
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=localhost' \
    -addext 'subjectAltName=DNS:localhost,DNS:*.localhost,DNS:operator-made.localhost' \
    -keyout "$tls_dir/tls.key" -out "$tls_dir/tls.crt" 2>/dev/null
  export AXIS_E2E_TLS_CERT="$tls_dir/tls.crt" AXIS_E2E_TLS_KEY="$tls_dir/tls.key"
  export AXIS_E2E_TENANT_HTTPS_PORT="${AXIS_E2E_TENANT_HTTPS_PORT:-5283}"

  # The type check belongs to the build and lint checks, which run it on every change, so the E2E run bundles without it (D176).
  scripts/build.sh --no-type-check

  mkdir -p artifacts/logs
  purchasing_log="$root/artifacts/logs/e2e-purchasing.log"
  : >"$purchasing_log"
  export AXIS_E2E_PURCHASING_URL="http://127.0.0.1:${AXIS_E2E_PURCHASING_PORT:-5281}"
  ASPNETCORE_URLS="$AXIS_E2E_PURCHASING_URL" \
    dotnet tests/Axis.PurchasingStub/bin/Release/net10.0/Axis.PurchasingStub.dll >>"$purchasing_log" 2>&1 &
  purchasing_pid=$!

  ready=0
  reason="did not answer after 30 seconds"
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null "$AXIS_E2E_PURCHASING_URL/health"; then
      ready=1
      break
    fi
    if ! kill -0 "$purchasing_pid" 2>/dev/null; then
      reason="stopped before it answered"
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    {
      echo "The purchasing system stub at $AXIS_E2E_PURCHASING_URL $reason."
      echo "Last 100 lines of artifacts/logs/e2e-purchasing.log:"
      tail -n 100 "$purchasing_log"
    } >&2
    exit 1
  fi

  control_plane_log="$root/artifacts/logs/e2e-controlplane.log"
  : >"$control_plane_log"
  export AXIS_E2E_CONTROL_PLANE_URL="http://127.0.0.1:${AXIS_E2E_CONTROL_PLANE_PORT:-5290}"
  # The control plane is up when /health/live answers. ControlPlane__SignUp__ChallengeKey is a test key: the sign-up page solves a real challenge.
  # The document settings let the page send the document versions, without which a sign-up answers 503. So does a catalogue without a trial plan.
  ASPNETCORE_URLS="$AXIS_E2E_CONTROL_PLANE_URL" ASPNETCORE_ENVIRONMENT=Testing \
    ControlPlane__Region=vn ControlPlane__TenantDomain=vn.example.com \
    ControlPlane__ConnectionString="Host=127.0.0.1;Port=$port;Database=axis_controlplane;Username=axis_controlplane;Password=axis" \
    ControlPlane__DirectoryConnectionString="Host=127.0.0.1;Port=$port;Database=axis_directory;Username=axis_directory;Password=axis" \
    ControlPlane__Dns__Provider=InMemory ControlPlane__MailFrom=no-reply@vn.example.com \
    ControlPlane__Mail__Host=127.0.0.1 ControlPlane__Mail__Port="$mailpit_smtp_port" ControlPlane__Mail__UseTls=false \
    ControlPlane__PublicUrl="$AXIS_E2E_CONTROL_PLANE_URL" \
    ControlPlane__SignUp__ChallengeKey=ZTJlLXNpZ24tdXAtY2hhbGxlbmdlLWtleS1mb3ItdGVzdHM= \
    ControlPlane__SignUp__Terms__Version=2026-01 ControlPlane__SignUp__Terms__Urls__en=https://example.com/terms/en \
    ControlPlane__SignUp__Terms__Urls__vi=https://example.com/terms/vi \
    ControlPlane__SignUp__Dpa__Version=2026-01 ControlPlane__SignUp__Dpa__Urls__en=https://example.com/dpa/en \
    ControlPlane__SignUp__Dpa__Urls__vi=https://example.com/dpa/vi \
    ControlPlane__SignUp__Privacy__Version=2026-01 ControlPlane__SignUp__Privacy__Urls__en=https://example.com/privacy/en \
    ControlPlane__SignUp__Privacy__Urls__vi=https://example.com/privacy/vi \
    ControlPlane__SignUp__LicencesUrl=https://example.com/licences \
    ControlPlane__Plans__0__Code=trial ControlPlane__Plans__0__Version=1 ControlPlane__Plans__0__Name__en=Trial \
    ControlPlane__Plans__0__Name__vi="Dùng thử" ControlPlane__Plans__0__IncludedUsers=10 ControlPlane__Plans__0__Trial=true \
    ControlPlane__Plans__0__Quotas__storage=1073741824 ControlPlane__Plans__0__Quotas__applications=10 \
    ControlPlane__Plans__0__Quotas__emailsPerDay=500 ControlPlane__Plans__0__Quotas__packageCpuSecondsPerDay=0 \
    ControlPlane__Plans__0__Quotas__concurrentImports=2 ControlPlane__Plans__0__Quotas__concurrentConnectorCalls=5 \
    ControlPlane__Plans__0__Quotas__concurrentQueries=10 ControlPlane__Plans__0__Quotas__workerWeight=2 \
    dotnet controlplane/src/Axis.ControlPlane/bin/Release/net10.0/Axis.ControlPlane.dll \
    --contentRoot "$root/controlplane/src/Axis.ControlPlane" >>"$control_plane_log" 2>&1 &
  control_plane_pid=$!

  ready=0
  reason="did not answer after 30 seconds"
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null "$AXIS_E2E_CONTROL_PLANE_URL/health/live"; then
      ready=1
      break
    fi
    if ! kill -0 "$control_plane_pid" 2>/dev/null; then
      reason="stopped before it answered"
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    {
      echo "The control plane at $AXIS_E2E_CONTROL_PLANE_URL $reason."
      echo "Last 100 lines of artifacts/logs/e2e-controlplane.log:"
      tail -n 100 "$control_plane_log"
    } >&2
    exit 1
  fi

  discovery="http://127.0.0.1:$keycloak_port/realms/axis/.well-known/openid-configuration"
  timeout="${AXIS_E2E_KEYCLOAK_TIMEOUT:-180}"
  ready=0
  reason="did not answer after $timeout seconds"
  for _ in $(seq 1 "$timeout"); do
    if curl -fs -o /dev/null "$discovery"; then
      ready=1
      break
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$keycloak_container" 2>/dev/null)" != "true" ]; then
      reason="stopped before it answered"
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    {
      echo "The axis realm of Keycloak in $keycloak_container $reason."
      echo "Container logs:"
      docker logs "$keycloak_container" 2>&1 || true
    } >&2
    exit 1
  fi

  # Keycloak imports every realm before it answers for one, so a single check is enough.
  if ! curl -fs -o /dev/null "http://127.0.0.1:$keycloak_port/realms/company/.well-known/openid-configuration"; then
    {
      echo "The company realm of Keycloak in $keycloak_container did not answer."
      echo "Container logs:"
      docker logs "$keycloak_container" 2>&1 || true
    } >&2
    exit 1
  fi

  if ! curl -fs -o /dev/null "http://127.0.0.1:$keycloak_port/realms/axis-operators/.well-known/openid-configuration"; then
    {
      echo "The axis-operators realm of Keycloak in $keycloak_container did not answer."
      echo "Container logs:"
      docker logs "$keycloak_container" 2>&1 || true
    } >&2
    exit 1
  fi

  # The image starts a set-up server that creates the bucket before the final server, so the health check can pass early.
  # The final check asks for the bucket without credentials: MinIO answers 403 for a bucket it holds and 404 for one it
  # does not. curl prints 000 when it cannot connect.
  ready=0
  reason="did not answer after 60 seconds"
  for _ in $(seq 1 60); do
    if curl -fs -o /dev/null "$minio_url/minio/health/ready"; then
      bucket_code="$(curl -s -o /dev/null -w '%{http_code}' "$minio_url/$minio_bucket/" || true)"
      if [ "$bucket_code" != "404" ] && [ "$bucket_code" != "000" ]; then
        ready=1
        break
      fi
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$minio_container" 2>/dev/null)" != "true" ]; then
      reason="stopped before it answered"
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    {
      echo "MinIO in $minio_container $reason."
      echo "Container logs:"
      docker logs "$minio_container" 2>&1 || true
    } >&2
    exit 1
  fi
  export AXIS_E2E_EXPORT_STORAGE_URL="$minio_url" AXIS_E2E_EXPORT_STORAGE_BUCKET="$minio_bucket" \
    AXIS_E2E_EXPORT_STORAGE_REGION=us-east-1 AXIS_E2E_EXPORT_STORAGE_ACCESS_KEY="$minio_user" \
    AXIS_E2E_EXPORT_STORAGE_SECRET_KEY="$minio_password"

  # The engine has no health check, because its image has no curl. It is ready when its describe call answers.
  ready=0
  reason="did not answer after 60 seconds"
  for _ in $(seq 1 60); do
    if curl -fs -o /dev/null -X POST -H 'Content-Type: application/json' -d '{"protocol":1}' "$engine_url/describe"; then
      ready=1
      break
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$engine_container" 2>/dev/null)" != "true" ]; then
      reason="stopped before it answered"
      break
    fi
    sleep 1
  done

  if [ "$ready" -ne 1 ]; then
    {
      echo "NexKit's engine in $engine_container $reason."
      echo "Container logs:"
      docker logs "$engine_container" 2>&1 || true
    } >&2
    exit 1
  fi
  export AXIS_E2E_ENGINE_URL="$engine_url"

  # The realm sync names the axis first login flow on every brokered provider, and the import of axis-realm.json cannot
  # hold it. This adds it through the admin API before Playwright starts the server.
  node scripts/lib/development-realm.mjs "http://127.0.0.1:$keycloak_port"

  export AXIS_E2E_SERVER_LOG="$root/artifacts/logs/e2e-server.log"
  export AXIS_E2E_JUNIT="$results_dir/$playwright_suite.xml"
  export AXIS_E2E_WORKER_LOG="$root/artifacts/logs/e2e-worker.log"
  export AXIS_E2E_JOURNEY_SERVER_LOG="$root/artifacts/logs/e2e-journey-server.log"
  publisher_log="$root/artifacts/logs/e2e-publisher.log"
  : >"$AXIS_E2E_SERVER_LOG"
  : >"$AXIS_E2E_WORKER_LOG"
  : >"$AXIS_E2E_JOURNEY_SERVER_LOG"
  : >"$publisher_log"
  package_host_log="$root/artifacts/logs/e2e-package-host.log"
  : >"$package_host_log"

  # The Node.js package host listens on a free loopback port, so a host under scripts/dev.sh does not hold the address.
  package_host_port="$(node --input-type=module -e "import { freePort } from './scripts/lib/free-ports.mjs'; console.log(await freePort())")"
  DOTNET_ENVIRONMENT=Development Extensions__Path="$root/artifacts/extensions" PackageHost__Address=127.0.0.1 \
    PackageHost__Port="$package_host_port" \
    dotnet src/Axis.PackageHost/bin/Release/net10.0/Axis.PackageHost.dll host >>"$package_host_log" 2>&1 &
  package_host_pid=$!

  # The init script gives both roles the development password axis. The bootstrap superuser axis keeps $password.
  export AXIS_E2E_DATABASE="Host=127.0.0.1;Port=$port;Database=axis;Username=axis_runtime;Password=axis"
  # Only Playwright, which starts the server, gets the schema role. It is not exported here, so the
  # worker below never inherits it.
  schema_database="Host=127.0.0.1;Port=$port;Database=axis;Username=axis_schema;Password=axis"
  # The preview tenant has its own database and roles. Only Playwright gets its schema role as well.
  export AXIS_E2E_PREVIEW_DATABASE="Host=127.0.0.1;Port=$port;Database=axis_preview;Username=axis_preview_runtime;Password=axis"
  preview_schema_database="Host=127.0.0.1;Port=$port;Database=axis_preview;Username=axis_preview_schema;Password=axis"
  # The journey tenant has its own database and roles too. Only Playwright gets its schema role.
  export AXIS_E2E_JOURNEY_DATABASE="Host=127.0.0.1;Port=$port;Database=axis_journey;Username=axis_journey_runtime;Password=axis"
  journey_schema_database="Host=127.0.0.1;Port=$port;Database=axis_journey;Username=axis_journey_schema;Password=axis"
  # The worker and the publisher reject two tenants that share a host, so the journey tenant takes the loopback
  # address 127.0.0.2, which needs no DNS.
  export AXIS_E2E_JOURNEY_URL="http://127.0.0.2:${AXIS_E2E_JOURNEY_PORT:-5282}"
  export AXIS_E2E_KEYCLOAK_URL="http://127.0.0.1:$keycloak_port"
  # What Axis.Admin tenant create needs, for Playwright only: the connection string of axis_admin, which can create
  # databases and roles and is no superuser, and the secret of the axis-admin client. tests/e2e/admin-tool.ts turns
  # them into the tool's own settings, so the server, the worker and the publisher never see them.
  export AXIS_E2E_ADMIN_DATABASE="Host=127.0.0.1;Port=$port;Database=postgres;Username=axis_admin;Password=axis"
  export AXIS_E2E_IDENTITY_ADMIN_SECRET="$identity_admin_secret"
  # The role spec asks PostgreSQL for the roles in this container.
  export AXIS_E2E_POSTGRES_CONTAINER="$container"
  # The role that creates the databases of test scenarios. Only the publisher and Playwright get it, below, and it connects to
  # the postgres maintenance database because it owns no database.
  scenario_database="Host=127.0.0.1;Port=$port;Database=postgres;Username=axis_scenario;Password=axis"
  # The AI authoring specs start a publisher of their own, which runs the scenarios of their requests' checks, so Playwright
  # gets this role too.
  export AXIS_E2E_SCENARIO_DATABASE="$scenario_database"

  # The worker waits until the server, which Playwright starts, has migrated the database. It runs
  # from the built dll, because dotnet run starts a child process that kill would miss.
  # The loop starts the worker again only when a spec wrote the restart file before it stopped the
  # worker, so a worker that exits on its own still ends the loop and fails the run. Each worker
  # writes its pid to the pid file for the spec to stop. A worker stopped in the middle of a step
  # keeps its claim until the lease runs out, so the lease is 5 seconds instead of 30, and a restart
  # delays the other specs' work only briefly.
  # A delivery dead-letters after 2 failures instead of 5, so the webhook journey waits one 30 second
  # backoff for the dead letter of a failing receiver instead of four.
  # The worker runs in Development, as the server does, because only Development lets a connector
  # call the stub over http. It gets the same purchasing system bindings as the server.
  # Its health endpoints and its egress proxy listen on free ports, so a worker under scripts/dev.sh does not hold the addresses.
  # It sends each attempt of a node package to the Node.js package host.
  # Bash cannot export a name with a hyphen, so the preview tenant's settings go through env.
  # It serves the journey tenant with only its runtime connection string and no bindings.
  run_worker() {
    local child
    while true; do
      env 'Tenants__default-preview__PreviewOf=default' 'Tenants__default-preview__Hosts__0=localhost' \
        "Tenants__default-preview__ConnectionString=$AXIS_E2E_PREVIEW_DATABASE" \
        'Tenants__default-preview__DataKeys__1=AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM=' 'Tenants__default-preview__LookupKeys__1=BAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ=' \
        Tenants__journey__DataKeys__1=BQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU= Tenants__journey__LookupKeys__1=BgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgY= \
        Tenants__default__DataKeys__1=AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE= Tenants__default__LookupKeys__1=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI= \
        Tenants__journey__Hosts__0=127.0.0.2 Tenants__journey__ConnectionString="$AXIS_E2E_JOURNEY_DATABASE" \
        DOTNET_ENVIRONMENT=Development Health__Urls=http://127.0.0.1:0 Tenants__default__Hosts__0=127.0.0.1 \
        Tenants__default__ConnectionString="$AXIS_E2E_DATABASE" Worker__LeaseDuration=00:00:05 Worker__DeliveryAttempts=2 Worker__IdlePollCeiling=00:00:01 \
        Extensions__Path="$root/artifacts/extensions" Extensions__Isolation=inProcess Modules__Path="$root/artifacts/modules" \
        Extensions__Runners__Node="127.0.0.1:$package_host_port" Extensions__Runners__ProxyPort=0 \
        Tenants__default__Bindings__PurchasingSystemUrl__Kind=url \
        Tenants__default__Bindings__PurchasingSystemUrl__Value="$AXIS_E2E_PURCHASING_URL" \
        Tenants__default__Bindings__PurchasingSystemTokenUrl__Kind=url \
        Tenants__default__Bindings__PurchasingSystemTokenUrl__Value="$AXIS_E2E_PURCHASING_URL/oauth/token" \
        Tenants__default__Bindings__PurchasingSystemClientId__Kind=secret \
        Tenants__default__Bindings__PurchasingSystemClientId__Value=axis-purchasing \
        Tenants__default__Bindings__PurchasingSystemClientSecret__Kind=secret \
        Tenants__default__Bindings__PurchasingSystemClientSecret__Value=axis-development-purchasing-secret \
        Tenants__default__Bindings__PurchaseRequestApprovedWebhookUrl__Kind=url \
        Tenants__default__Bindings__PurchaseRequestApprovedWebhookUrl__Value="$AXIS_E2E_PURCHASING_URL/webhooks/purchase-request-approved" \
        Tenants__default__Bindings__PurchaseRequestApprovedWebhookSecret__Kind=secret \
        Tenants__default__Bindings__PurchaseRequestApprovedWebhookSecret__Value=whsec_YXhpcy1kZXZlbG9wbWVudC13ZWJob29rLXNlY3JldA== \
        dotnet src/Axis.Worker/bin/Release/net10.0/Axis.Worker.dll >>"$AXIS_E2E_WORKER_LOG" 2>&1 &
      child=$!
      echo "$child" >"$AXIS_E2E_WORKER_PID_FILE"
      wait "$child" || true
      if [ ! -e "$AXIS_E2E_WORKER_RESTART_FILE" ]; then break; fi
      rm -f "$AXIS_E2E_WORKER_RESTART_FILE"
    done
  }
  run_worker &
  worker_pid=$!

  # The publisher waits for the server's migration as the worker does. The admin host reads no appsettings
  # file, so the tenant settings are here. It gets the schema role for its steps and the runtime role for
  # seeding, and runs in Development for the http stub, as the worker does. It runs from the built dll, so
  # that kill stops it. It serves the preview tenant default-preview too, so it runs preview requests, and the
  # journey tenant. Bash
  # cannot export a name with a hyphen, so the preview tenant's settings go through env.
  env 'Tenants__default-preview__PreviewOf=default' 'Tenants__default-preview__Hosts__0=localhost' \
    "Tenants__default-preview__ConnectionString=$AXIS_E2E_PREVIEW_DATABASE" \
    "Tenants__default-preview__SchemaConnectionString=$preview_schema_database" \
    Tenants__journey__Hosts__0=127.0.0.2 Tenants__journey__ConnectionString="$AXIS_E2E_JOURNEY_DATABASE" \
    Tenants__journey__SchemaConnectionString="$journey_schema_database" \
    DOTNET_ENVIRONMENT=Development Tenants__default__Hosts__0=127.0.0.1 \
    Tenants__default__ConnectionString="$AXIS_E2E_DATABASE" \
    Tenants__default__SchemaConnectionString="$schema_database" \
    Scenarios__ServerConnectionString="$scenario_database" \
    Extensions__Path="$root/artifacts/extensions" Modules__Path="$root/artifacts/modules" \
    Tenants__default__Bindings__PurchasingSystemUrl__Kind=url \
    Tenants__default__Bindings__PurchasingSystemUrl__Value="$AXIS_E2E_PURCHASING_URL" \
    Tenants__default__Bindings__PurchasingSystemTokenUrl__Kind=url \
    Tenants__default__Bindings__PurchasingSystemTokenUrl__Value="$AXIS_E2E_PURCHASING_URL/oauth/token" \
    Tenants__default__Bindings__PurchasingSystemClientId__Kind=secret \
    Tenants__default__Bindings__PurchasingSystemClientId__Value=axis-purchasing \
    Tenants__default__Bindings__PurchasingSystemClientSecret__Kind=secret \
    Tenants__default__Bindings__PurchasingSystemClientSecret__Value=axis-development-purchasing-secret \
    Tenants__default__Bindings__PurchaseRequestApprovedWebhookUrl__Kind=url \
    Tenants__default__Bindings__PurchaseRequestApprovedWebhookUrl__Value="$AXIS_E2E_PURCHASING_URL/webhooks/purchase-request-approved" \
    Tenants__default__Bindings__PurchaseRequestApprovedWebhookSecret__Kind=secret \
    Tenants__default__Bindings__PurchaseRequestApprovedWebhookSecret__Value=whsec_YXhpcy1kZXZlbG9wbWVudC13ZWJob29rLXNlY3JldA== \
    Tenants__default__Bindings__CompanyIssuer__Kind=url \
    Tenants__default__Bindings__CompanyIssuer__Value="http://127.0.0.1:$keycloak_port/realms/company" \
    Tenants__default__Bindings__CompanyClientId__Kind=secret \
    Tenants__default__Bindings__CompanyClientId__Value=axis-broker \
    Tenants__default__Bindings__CompanyClientSecret__Kind=secret \
    Tenants__default__Bindings__CompanyClientSecret__Value=axis-broker-development-secret \
    dotnet src/Axis.Admin/bin/Release/net10.0/Axis.Admin.dll publisher >>"$publisher_log" 2>&1 &
  publisher_pid=$!


  AXIS_E2E_SCHEMA_DATABASE="$schema_database" AXIS_E2E_PREVIEW_SCHEMA_DATABASE="$preview_schema_database" \
    AXIS_E2E_JOURNEY_SCHEMA_DATABASE="$journey_schema_database" \
    run_suite "$playwright_suite" tests/e2e npm test --prefix tests/e2e -- "${playwright_args[@]}"
  playwright_status=$status

  worker_failed=0
  if ! kill -0 "$worker_pid" 2>/dev/null; then
    echo "The Axis worker exited before Playwright finished, with no restart requested." >&2
    worker_failed=1
  elif ! grep -qF 'Tenant default is ready for work' "$AXIS_E2E_WORKER_LOG"; then
    echo "The Axis worker never found the E2E database migrated." >&2
    worker_failed=1
  elif ! grep -qF 'Tenant journey is ready for work' "$AXIS_E2E_WORKER_LOG"; then
    echo "The Axis worker never found the journey tenant database migrated." >&2
    worker_failed=1
  fi
  if [ "$worker_failed" -ne 0 ]; then status=1; fi
  stop_worker

  publisher_failed=0
  if ! kill -0 "$publisher_pid" 2>/dev/null; then
    echo "The Axis publisher exited before Playwright finished." >&2
    publisher_failed=1
  elif ! grep -qF 'default ready' "$publisher_log"; then
    echo "The Axis publisher never found the E2E database migrated." >&2
    publisher_failed=1
  elif ! grep -qF 'journey ready' "$publisher_log"; then
    echo "The Axis publisher never found the journey tenant database migrated." >&2
    publisher_failed=1
  fi
  if [ "$publisher_failed" -ne 0 ]; then status=1; fi

  package_host_failed=0
  if ! kill -0 "$package_host_pid" 2>/dev/null; then
    echo "The Node.js package host exited before Playwright finished." >&2
    package_host_failed=1
    status=1
  fi

  # print_log TITLE FILE
  print_log() {
    if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
      echo "::group::$1 (last 100 lines)"
    else
      echo "$1 (last 100 lines of ${2#"$root/"}):"
    fi
    tail -n 100 "$2"
    if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
      echo "::endgroup::"
    fi
  }

  if [ "$playwright_status" -ne 0 ]; then
    print_log "Axis server log" "$AXIS_E2E_SERVER_LOG"
    print_log "Axis journey server log" "$AXIS_E2E_JOURNEY_SERVER_LOG"
    print_log "Axis control plane log" "$control_plane_log"
  fi
  if [ "$playwright_status" -ne 0 ] || [ "$worker_failed" -ne 0 ]; then
    print_log "Axis worker log" "$AXIS_E2E_WORKER_LOG"
  fi
  if [ "$playwright_status" -ne 0 ] || [ "$publisher_failed" -ne 0 ]; then
    print_log "Axis publisher log" "$publisher_log"
  fi
  if [ "$package_host_failed" -ne 0 ]; then
    print_log "Node.js package host log" "$package_host_log"
  fi
else
  skip_suite "$playwright_suite" tests/e2e
fi

finish_report
