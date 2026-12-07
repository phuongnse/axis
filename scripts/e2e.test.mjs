import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Runs scripts/e2e.sh in a temporary copy of the files it needs, with docker, curl, dotnet and npm
// replaced by stubs, and with stub build scripts. Passing smoke tests sit beside it, so a run that
// started one would write its results. Each stub logs its call.
const root = fileURLToPath(new URL('..', import.meta.url))

const log = (name) => `echo "${name} $*" >> "$STUB_LOG"\n`

const stubs = {
  docker: `#!/usr/bin/env bash
${log('docker')}case "$1" in
  run) echo stub-container ;;
  port) case "$3" in 1025/tcp) echo 127.0.0.1:41025 ;; 8025/tcp) echo 127.0.0.1:48025 ;; *) echo 127.0.0.1:5432 ;; esac ;;
  inspect) case "$*" in *axis-e2e-engine-*) [ -z "$STUB_ENGINE_DOWN" ] || { echo false; exit 0; } ;; esac; echo true ;;
  image) [ -z "$STUB_IMAGES_MISSING" ] || exit 1 ;;
esac
exit 0
`,
  // With STUB_ENGINE_DOWN the engine never answers describe.
  curl: `#!/usr/bin/env bash
${log('curl')}if [ -n "$STUB_ENGINE_DOWN" ]; then case "$*" in */describe) exit 22 ;; esac; fi
exit 0
`,
  // The worker and the publisher report every tenant ready, then run until the script stops them.
  dotnet: `#!/usr/bin/env bash
${log('dotnet')}case "$*" in
  *Axis.ControlPlane.dll*) echo "control-plane-env ControlPlane__Mail__Port=$ControlPlane__Mail__Port ControlPlane__PublicUrl=$ControlPlane__PublicUrl" >> "$STUB_LOG" ;;
  *Axis.Worker.dll*)
    echo "worker-env Extensions__Runners__Node=$Extensions__Runners__Node Extensions__Runners__ProxyPort=$Extensions__Runners__ProxyPort" >> "$STUB_LOG"
    echo 'Tenant default is ready for work'; echo 'Tenant journey is ready for work' ;;
  *Axis.PackageHost.dll*)
    echo "package-host-env PackageHost__Port=$PackageHost__Port PackageHost__Address=$PackageHost__Address Extensions__Path=$Extensions__Path" >> "$STUB_LOG"
    [ -z "$STUB_PACKAGE_HOST_EXIT" ] || exit 1 ;;
  *Axis.Admin.dll*) echo 'default ready'; echo 'journey ready' ;;
esac
exec sleep 60
`,
  // The theme build exits at once. Playwright waits until the worker and the publisher have reported
  // ready, as the real run does, then writes one test to its JUnit file. With STUB_PLAYWRIGHT_FAIL
  // the test fails with the message "Expected: visible" and Playwright exits 1.
  npm: `#!/usr/bin/env bash
${log('npm')}if [ "$1 $2" = "run build:keycloak-theme" ]; then exit 0; fi
if [ "$1" = "test" ]; then echo "playwright-env AXIS_E2E_MAILPIT_URL=$AXIS_E2E_MAILPIT_URL AXIS_E2E_ENGINE_URL=$AXIS_E2E_ENGINE_URL" >> "$STUB_LOG"; fi
for _ in $(seq 1 100); do
  if grep -q 'journey is ready' "$AXIS_E2E_WORKER_LOG" 2>/dev/null &&
    grep -q 'journey ready' "$PWD/artifacts/logs/e2e-publisher.log" 2>/dev/null; then break; fi
  sleep 0.1
done
if [ -n "$STUB_PLAYWRIGHT_FAIL" ]; then
  echo '<testsuites><testsuite name="s" tests="1"><testcase name="t" time="0"><failure message="Expected: visible"/></testcase></testsuite></testsuites>' > "$AXIS_E2E_JUNIT"
  exit 1
fi
echo '<testsuites><testsuite name="s" tests="1"><testcase name="t" time="0"/></testsuite></testsuites>' > "$AXIS_E2E_JUNIT"
`,
}

function runE2e(shard, args = [], extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-'))
  try {
    for (const file of [
      'scripts/e2e.sh',
      'scripts/lib/test-results.sh',
      'scripts/lib/build-keycloak-provider.sh',
      'scripts/lib/retry.sh',
      'scripts/lib/affected.mjs',
      '.nexkit/config.json',
      'scripts/lib/e2e-shard.mjs',
      'scripts/lib/shards.mjs',
      'scripts/lib/free-ports.mjs',
      'scripts/test-report.mjs',
      'scripts/lib/docker-images.mjs',
      'scripts/lib/docker-build.mjs',
      'scripts/docker-images.json',
    ]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      copyFileSync(join(root, file), join(dir, file))
    }
    mkdirSync(join(dir, 'samples/apps/purchase-requests'), { recursive: true })
    // The script that adds the axis first login flow logs its arguments instead of calling Keycloak.
    writeFileSync(
      join(dir, 'scripts/lib/development-realm.mjs'),
      "import { appendFileSync } from 'node:fs'\nappendFileSync(process.env.STUB_LOG, `development-realm ${process.argv.slice(2).join(' ')}\\n`)\n",
    )
    // A long serial journey and two short specs: the split gives the journey the first shard.
    mkdirSync(join(dir, 'tests/e2e/specs'), { recursive: true })
    writeFileSync(join(dir, 'tests/e2e/specs/journey.spec.ts'), "test.describe.configure({ mode: 'serial' })\n")
    writeFileSync(join(dir, 'tests/e2e/specs/a.spec.ts'), '')
    writeFileSync(join(dir, 'tests/e2e/specs/b.spec.ts'), '')
    writeFileSync(
      join(dir, 'tests/e2e/spec-durations.json'),
      JSON.stringify({ 'specs/journey.spec.ts': 300, 'specs/a.spec.ts': 10, 'specs/b.spec.ts': 10 }),
    )
    // The build logs its arguments, so a test can see the mode that the E2E run asks for.
    writeFileSync(join(dir, 'scripts/build.sh'), '#!/usr/bin/env bash\necho "build.sh $*" >> "$STUB_LOG"\nexit 0\n', {
      mode: 0o755,
    })
    for (const suite of ['compose', 'images', 'onprem']) {
      writeFileSync(
        join(dir, `scripts/${suite}.test.mjs`),
        `import { test } from 'node:test'\ntest('${suite}', () => {})\n`,
      )
    }
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(join(bin, name), body, { mode: 0o755 })
    }

    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: join(dir, 'log') }
    // NODE_TEST_CONTEXT would make a smoke suite's node --test skip its file.
    for (const name of [
      'NODE_TEST_CONTEXT',
      'NEXKIT_BASE_SHA',
      'NEXKIT_VERIFIED_SHA',
      'NEXKIT_CHECK_VERIFIED_SHA',
      'GITHUB_ACTIONS',
      'GITHUB_STEP_SUMMARY',
      'CI',
      'AXIS_TEST_RESULTS_DIR',
      'AXIS_E2E_SHARD',
      'NEXKIT_SHARD',
    ]) {
      delete env[name]
    }
    if (shard !== undefined) env.AXIS_E2E_SHARD = shard
    Object.assign(env, extraEnv)

    const result = spawnSync('bash', ['scripts/e2e.sh', ...args], { cwd: dir, encoding: 'utf8', timeout: 60_000, env })
    const calls = existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, 'utf8').trimEnd().split('\n') : []
    const written = new Set(
      ['playwright', 'playwright-1', 'playwright-2', 'compose', 'images', 'onprem'].filter((name) =>
        existsSync(join(dir, 'artifacts/test-results', `${name}.xml`)),
      ),
    )
    return { ...result, calls, results: (name) => written.has(name) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const playwrightCall = (run) => {
  const calls = run.calls.filter((call) => call.startsWith('npm test '))
  assert.equal(calls.length, 1, run.calls.join('\n'))
  return calls[0]
}

const smokeSuites = ['compose', 'images', 'onprem']

describe('scripts/e2e.sh loads the saved container images', () => {
  test('loads the archive before the first container starts and pulls no image', () => {
    const cache = mkdtempSync(join(tmpdir(), 'axis-e2e-cache-'))
    try {
      writeFileSync(join(cache, 'images.tar'), 'archive')
      writeFileSync(join(cache, 'images.json'), '["postgres:18-alpine"]')
      const run = runE2e(undefined, [], { AXIS_DOCKER_CACHE_DIR: cache, STUB_IMAGES_MISSING: '1' })

      assert.equal(run.status, 0, run.stdout + run.stderr)
      const load = run.calls.indexOf(`docker load -i ${join(cache, 'images.tar')}`)
      const first = run.calls.findIndex((call) => call.startsWith('docker run '))
      assert.ok(load >= 0, run.calls.join('\n'))
      assert.ok(first > load, run.calls.join('\n'))
      assert.ok(!run.calls.some((call) => call.startsWith('docker pull ')), run.calls.join('\n'))
    } finally {
      rmSync(cache, { recursive: true, force: true })
    }
  })

  test('loads nothing when Docker holds every saved image', () => {
    const cache = mkdtempSync(join(tmpdir(), 'axis-e2e-cache-'))
    try {
      writeFileSync(join(cache, 'images.tar'), 'archive')
      writeFileSync(join(cache, 'images.json'), '["postgres:18-alpine"]')
      const run = runE2e(undefined, [], { AXIS_DOCKER_CACHE_DIR: cache })

      assert.equal(run.status, 0, run.stdout + run.stderr)
      assert.ok(!run.calls.some((call) => call.startsWith('docker load ')), run.calls.join('\n'))
    } finally {
      rmSync(cache, { recursive: true, force: true })
    }
  })
})

describe('scripts/e2e.sh ends a failed run with the failure block after the logs', () => {
  test('prints the server log before the failure block, and the block ends the output', () => {
    const run = runE2e(undefined, [], { STUB_PLAYWRIGHT_FAIL: '1' })

    assert.equal(run.status, 1, run.stdout + run.stderr)
    const log = run.stdout.indexOf('Axis server log')
    const block = run.stdout.indexOf('Failed tests, with their causes:')
    assert.ok(log !== -1 && log < block, run.stdout)
    assert.equal(run.stdout.trimEnd().split('\n').at(-1), '    Expected: visible', run.stdout)
  })
})

describe('scripts/e2e.sh runs Playwright, or one shard of it with AXIS_E2E_SHARD', () => {
  test('a shard runs the specs that the split by duration gives it, and no smoke test', () => {
    const run = runE2e('2/3')

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(playwrightCall(run), / -- specs\/a\.spec\.ts$/)
    assert.ok(run.results('playwright-2'))
    assert.ok(!run.results('playwright'))
    for (const suite of smokeSuites) assert.ok(!run.results(suite), suite)
    assert.match(run.stdout, /^\| playwright-2 \| 1 \| 0 \| 0 \| /m)
  })

  test('the first shard runs no smoke test either, because scripts/smoke.sh runs them', () => {
    const run = runE2e('1/3')

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(playwrightCall(run), / -- specs\/journey\.spec\.ts$/)
    assert.ok(run.results('playwright-1'))
    for (const suite of smokeSuites) assert.ok(!run.results(suite), suite)
    assert.match(run.stdout, /^\| playwright-1 \| 1 \| 0 \| 0 \| /m)
  })

  test('NEXKIT_SHARD runs the same shard as AXIS_E2E_SHARD', () => {
    const run = runE2e(undefined, [], { NEXKIT_SHARD: '2/3' })

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.equal(playwrightCall(run), playwrightCall(runE2e('2/3')))
    assert.ok(run.results('playwright-2'))
  })

  test('AXIS_E2E_SHARD wins over NEXKIT_SHARD when both are set', () => {
    const run = runE2e('1/3', [], { NEXKIT_SHARD: '2/3' })

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(playwrightCall(run), / -- specs\/journey\.spec\.ts$/)
    assert.ok(run.results('playwright-1'))
  })

  test("a shard with arguments leaves the split to Playwright's --shard over the matching tests", () => {
    const run = runE2e('2/3', ['tests/e2e/specs/a.spec.ts'])

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(playwrightCall(run), / -- --shard=2\/3 specs\/a\.spec\.ts$/)
  })

  test('without a shard the whole of Playwright runs, and no smoke test', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.doesNotMatch(playwrightCall(run), /--shard/)
    assert.ok(run.results('playwright'))
    for (const suite of smokeSuites) assert.ok(!run.results(suite), suite)
  })

  test('the theme is built before Keycloak starts, and Keycloak mounts it read-only', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const build = run.calls.findIndex((call) => call.startsWith('npm run build:keycloak-theme '))
    const keycloak = run.calls.findIndex(
      (call) => call.startsWith('docker run ') && call.includes('/opt/keycloak/themes:ro'),
    )
    assert.ok(build >= 0, run.calls.join('\n'))
    assert.ok(keycloak > build, run.calls.join('\n'))
  })

  test("Axis's Keycloak provider is built before Keycloak starts, and Keycloak mounts it read-only", () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const build = run.calls.findIndex((call) => call.startsWith('docker build --target keycloak-provider '))
    const keycloak = run.calls.findIndex(
      (call) => call.startsWith('docker run ') && call.includes('/opt/keycloak/themes:ro'),
    )
    assert.ok(build >= 0, run.calls.join('\n'))
    assert.ok(keycloak > build, run.calls.join('\n'))
    assert.match(run.calls[keycloak], /artifacts\/keycloak-providers:\/opt\/keycloak\/providers:ro/)
  })

  test('the build bundles the SPA without the type check, which the build and lint checks run', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const builds = run.calls.filter((call) => call.startsWith('build.sh '))
    assert.deepEqual(builds, ['build.sh --no-type-check'], run.calls.join('\n'))
  })

  test('Keycloak mounts the breached-password list and gets the axis-admin client, and PostgreSQL gets the role axis_admin', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const keycloak = run.calls.find((call) => call.startsWith('docker run ') && call.includes('/opt/keycloak/themes:ro'))
    assert.ok(keycloak, run.calls.join('\n'))
    assert.match(keycloak, /password-blacklists:\/opt\/keycloak\/data\/password-blacklists:ro/)
    assert.match(keycloak, /--spi-password-policy-password-blacklist-false-positive-probability=0\.0000001/)
    assert.match(keycloak, /KC_BOOTSTRAP_ADMIN_CLIENT_ID=axis-admin/)
    assert.match(keycloak, /KC_BOOTSTRAP_ADMIN_CLIENT_SECRET=\S+/)
    // Keycloak's Client ID Metadata Document feature is on, by the name that the fixture holds, see docs/reference/identity-provider.md#installation.
    const features = readFileSync(join(root, 'tests/Axis.Integration.Tests/KeycloakFixture.cs'), 'utf8').match(/public const string Features = "([^"]+)";/)?.[1]
    assert.ok(features, 'KeycloakFixture.cs has no Features constant')
    assert.match(keycloak, new RegExp(` --features=${features} `))
    const role = run.calls.find((call) => call.startsWith('docker exec ') && call.includes('CREATE ROLE axis_admin'))
    assert.ok(role, run.calls.join('\n'))
    assert.match(role, /CREATE ROLE axis_admin LOGIN PASSWORD 'axis' CREATEDB CREATEROLE/)
  })

  test('Mailpit runs with the alias mailpit on the network of Keycloak, and both are removed at the end', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const mailpit = run.calls.findIndex((call) => call.startsWith('docker run ') && call.includes('axllent/mailpit'))
    const keycloak = run.calls.findIndex((call) => call.startsWith('docker run ') && call.includes('/opt/keycloak/themes:ro'))
    assert.ok(mailpit >= 0, run.calls.join('\n'))
    assert.ok(keycloak >= 0, run.calls.join('\n'))
    assert.match(run.calls[mailpit], /--network-alias mailpit /)
    const network = /--network (\S+)/.exec(run.calls[mailpit])?.[1]
    assert.ok(network, run.calls[mailpit])
    assert.match(run.calls[keycloak], new RegExp(`--network ${network} `))
    const created = run.calls.indexOf(`docker network create ${network}`)
    assert.ok(created >= 0 && created < mailpit && created < keycloak, run.calls.join('\n'))
    const mailpitName = /--name (\S+)/.exec(run.calls[mailpit])?.[1]
    assert.ok(run.calls.includes(`docker rm -f ${mailpitName}`), run.calls.join('\n'))
    assert.ok(run.calls.includes(`docker network rm ${network}`), run.calls.join('\n'))
  })

  test('Mailpit publishes its SMTP and API ports on 127.0.0.1, the control plane sends its mail there, and Playwright gets the API address', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const mailpit = run.calls.find((call) => call.startsWith('docker run ') && call.includes('axllent/mailpit'))
    assert.ok(mailpit, run.calls.join('\n'))
    assert.match(mailpit, / -p 127\.0\.0\.1::1025 /)
    assert.match(mailpit, / -p 127\.0\.0\.1::8025 /)
    assert.ok(
      run.calls.includes('control-plane-env ControlPlane__Mail__Port=41025 ControlPlane__PublicUrl=http://127.0.0.1:5290'),
      run.calls.join('\n'),
    )
    assert.ok(run.calls.some((call) => call.startsWith('playwright-env AXIS_E2E_MAILPIT_URL=http://127.0.0.1:48025 ')), run.calls.join('\n'))
  })

  test('MinIO starts with a default bucket and a KMS key before the build and Playwright, and is removed at the end', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const minio = run.calls.findIndex((call) => call.startsWith('docker run ') && call.includes('bitnamilegacy/minio'))
    const playwright = run.calls.findIndex((call) => call.startsWith('npm test '))
    assert.ok(minio >= 0, run.calls.join('\n'))
    assert.match(run.calls[minio], /MINIO_DEFAULT_BUCKETS=\S+/)
    assert.match(run.calls[minio], /MINIO_KMS_SECRET_KEY=\S+:\S+/)
    assert.ok(playwright > minio, run.calls.join('\n'))
    const name = /--name (\S+)/.exec(run.calls[minio])?.[1]
    assert.ok(name, run.calls[minio])
    assert.ok(run.calls.includes(`docker rm -f ${name}`), run.calls.join('\n'))
  })

  test("NexKit's pinned engine starts on a loopback port before Playwright, Playwright gets its address, and it is removed at the end", () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const images = JSON.parse(readFileSync(join(root, 'scripts/docker-images.json'), 'utf8'))
    const image = images.find((name) => name.startsWith('ghcr.io/phuongnse/nexkit-engine:'))
    assert.ok(image, 'scripts/docker-images.json lists no engine image')
    const engine = run.calls.findIndex((call) => call.startsWith('docker run ') && call.includes('ghcr.io/phuongnse/nexkit-engine'))
    const playwright = run.calls.findIndex((call) => call.startsWith('npm test '))
    assert.ok(engine >= 0, run.calls.join('\n'))
    assert.ok(playwright > engine, run.calls.join('\n'))
    assert.match(run.calls[engine], new RegExp(` ${image.replaceAll('.', '\\.')}$`))
    assert.match(run.calls[engine], / -p 127\.0\.0\.1::8080 /)
    assert.match(run.calls[engine], / --read-only /)
    assert.match(run.calls[engine], / --cap-drop ALL /)
    const name = /--name (\S+)/.exec(run.calls[engine])?.[1]
    assert.ok(name, run.calls[engine])
    assert.ok(run.calls.includes(`docker port ${name} 8080/tcp`), run.calls.join('\n'))
    assert.ok(run.calls.includes(`docker rm -f ${name}`), run.calls.join('\n'))
    // The describe call answered before Playwright started, and the stub's docker port answers 127.0.0.1:5432.
    const describe = run.calls.findIndex((call) => call.startsWith('curl ') && call.endsWith('http://127.0.0.1:5432/describe'))
    assert.ok(describe > engine && describe < playwright, run.calls.join('\n'))
    assert.ok(run.calls.some((call) => call.endsWith('AXIS_E2E_ENGINE_URL=http://127.0.0.1:5432')), run.calls.join('\n'))
  })

  test("an engine that never answers describe stops the run before Playwright starts, prints its log and still removes its container", () => {
    const run = runE2e(undefined, [], { STUB_ENGINE_DOWN: '1' })

    assert.notEqual(run.status, 0, run.stdout + run.stderr)
    assert.match(run.stderr, /NexKit's engine in axis-e2e-engine-\d+ stopped before it answered\./)
    const engine = run.calls.find((call) => call.startsWith('docker run ') && call.includes('ghcr.io/phuongnse/nexkit-engine'))
    const name = /--name (\S+)/.exec(engine ?? '')?.[1]
    assert.ok(name, run.calls.join('\n'))
    assert.ok(run.calls.includes(`docker logs ${name}`), run.calls.join('\n'))
    assert.ok(!run.calls.some((call) => call.startsWith('npm test ')), run.calls.join('\n'))
    assert.ok(run.calls.includes(`docker rm -f ${name}`), run.calls.join('\n'))
  })

  test('the Node.js package host listens on a free loopback port, reads the extensions, and the worker is pointed at the same port', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const host = run.calls.filter((call) => call.startsWith('package-host-env '))
    assert.equal(host.length, 1, run.calls.join('\n'))
    const [, port, address, extensions] = /^package-host-env PackageHost__Port=(\d+) PackageHost__Address=(\S+) Extensions__Path=(\S+)$/.exec(host[0]) ?? []
    assert.ok(port, host[0])
    assert.ok(Number(port) >= 1 && Number(port) <= 65535, host[0])
    assert.equal(address, '127.0.0.1')
    assert.match(extensions, /\/artifacts\/extensions$/)
    const worker = run.calls.filter((call) => call.startsWith('worker-env '))
    assert.deepEqual(worker, [`worker-env Extensions__Runners__Node=127.0.0.1:${port} Extensions__Runners__ProxyPort=0`])
    const call = run.calls.findIndex((c) => c.startsWith('dotnet ') && c.includes('Axis.PackageHost.dll host'))
    const playwright = run.calls.findIndex((c) => c.startsWith('npm test '))
    assert.ok(call >= 0 && call < playwright, run.calls.join('\n'))
  })

  test('a Node.js package host that exits early fails the run and its log is printed', () => {
    const run = runE2e(undefined, [], { STUB_PACKAGE_HOST_EXIT: '1' })

    assert.notEqual(run.status, 0, run.stdout + run.stderr)
    assert.match(run.stderr, /The Node\.js package host exited before Playwright finished\./)
    assert.match(run.stdout, /Node\.js package host log \(last 100 lines of artifacts\/logs\/e2e-package-host\.log\)/)
  })

  test('the axis first login flow is added through the Keycloak address before Playwright starts', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const realm = run.calls.indexOf('development-realm http://127.0.0.1:8180')
    const playwright = run.calls.findIndex((call) => call.startsWith('npm test '))
    assert.ok(realm >= 0, run.calls.join('\n'))
    assert.ok(playwright > realm, run.calls.join('\n'))
  })

  test('the control plane gets its two databases, then starts before Playwright', () => {
    const run = runE2e()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    const databases = run.calls.findIndex(
      (call) =>
        call.startsWith('docker exec ') &&
        call.includes('CREATE DATABASE axis_controlplane OWNER axis_controlplane') &&
        call.includes('CREATE DATABASE axis_directory OWNER axis_directory'),
    )
    const controlPlane = run.calls.findIndex(
      (call) => call.startsWith('dotnet ') && call.includes('Axis.ControlPlane.dll') && call.includes('--contentRoot'),
    )
    const playwright = run.calls.findIndex((call) => call.startsWith('npm test '))
    assert.ok(databases >= 0, run.calls.join('\n'))
    assert.ok(controlPlane > databases, run.calls.join('\n'))
    assert.ok(playwright > controlPlane, run.calls.join('\n'))
  })

  for (const shard of ['4/3', '0/3', 'abc']) {
    test(`a shard of ${shard} stops the script before any container starts`, () => {
      const run = runE2e(shard)

      assert.equal(run.status, 2)
      assert.match(run.stderr, /AXIS_E2E_SHARD must be a shard such as 1\/3/)
      assert.ok(!run.calls.some((call) => call.startsWith('docker ')), run.calls.join('\n'))
    })
  }

  test('a malformed NEXKIT_SHARD stops the script and names NEXKIT_SHARD', () => {
    const run = runE2e(undefined, [], { NEXKIT_SHARD: '4/3' })

    assert.equal(run.status, 2)
    assert.match(run.stderr, /NEXKIT_SHARD must be a shard such as 1\/3, not '4\/3'/)
    assert.ok(!run.calls.some((call) => call.startsWith('docker ')), run.calls.join('\n'))
  })
})

describe('docs/development.md lists the E2E logs that scripts/e2e.sh writes', () => {
  test('the log table under Results and logs has one row for each e2e-*.log file', () => {
    const development = readFileSync(join(root, 'docs/development.md'), 'utf8')
    const section = /### Results and logs\n([\s\S]*?)(?=\n##)/.exec(development)?.[1]
    assert.ok(section, 'docs/development.md has no Results and logs section')
    const documented = [...section.matchAll(/^\| `(e2e-[a-z-]+\.log)` /gm)].map((match) => match[1]).sort()
    const script = readFileSync(join(root, 'scripts/e2e.sh'), 'utf8')
    const written = [...new Set([...script.matchAll(/artifacts\/logs\/(e2e-[a-z-]+\.log)/g)].map((match) => match[1]))].sort()
    assert.ok(written.length > 0, 'scripts/e2e.sh writes no E2E log')
    assert.deepEqual(documented, written)
  })
})
