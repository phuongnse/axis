import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Runs scripts/test.sh in a temporary copy of the files it needs. dotnet and npm are stubs that write
// passing JUnit files. node logs `node --test` calls and runs everything else, so no nested suite runs.
const root = fileURLToPath(new URL('..', import.meta.url))
// The smoke tests that scripts/smoke.sh names. scripts/test.sh must leave each of them out.
const smokeTests = [...new Set(readFileSync(join(root, 'scripts/smoke.sh'), 'utf8').match(/scripts\/[\w-]+\.test\.mjs/g))]

const log = (name) => `echo "${name} $*" >> "$STUB_LOG"\n`
const passing = '<testsuites><testsuite name="s" tests="1"><testcase name="t" time="0"/></testsuite></testsuites>'

const stubs = {
  dotnet: `#!/usr/bin/env bash
${log('dotnet')}if [ "$1" = test ]; then
  name='' dir=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --report-xunit-junit-filename) name="$2"; shift ;;
      --results-directory) dir="$2"; shift ;;
    esac
    shift
  done
  mkdir -p "$dir"
  echo '${passing}' > "$dir/$name"
fi
exit 0
`,
  npm: `#!/usr/bin/env bash
${log('npm')}for argument in "$@"; do
  case "$argument" in
    --outputFile.junit=*) echo '${passing}' > "\${argument#--outputFile.junit=}" ;;
  esac
done
`,
  node: `#!/usr/bin/env bash
${log('node')}if [ "$1" = --test ]; then exit 0; fi
exec "${process.execPath}" "$@"
`,
}

function runTest(extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'axis-test-'))
  try {
    for (const file of [
      'scripts/test.sh',
      'scripts/lib/test-results.sh',
      'scripts/lib/tools.sh',
      'scripts/lib/trivy.sh',
      'scripts/lib/retry.sh',
      'scripts/lib/test-shard.mjs',
      'scripts/lib/shards.mjs',
      'scripts/test-report.mjs',
      'scripts/smoke.sh',
    ]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      copyFileSync(join(root, file), join(dir, file))
    }
    for (const script of ['install-modules.sh', 'install-sample-templates.sh', 'install-sample-packages.sh']) {
      writeFileSync(join(dir, 'scripts/lib', script), '#!/usr/bin/env bash\nexit 0\n')
    }
    // Empty test files that test.sh finds by name: the shard test, a new scripts test, one in lib/docs, the
    // helper tests of tests/e2e and tests/load, a fixture that must stay out, and each smoke test.
    for (const file of [
      'scripts/test-shard.test.mjs',
      'scripts/brand-new.test.mjs',
      'scripts/lib/docs/sample.test.mjs',
      'scripts/fixtures/x/a.test.mjs',
      'tests/e2e/brand-new.test.ts',
      'tests/load/brand-new.test.mjs',
      ...smokeTests,
    ]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), '')
    }
    mkdirSync(join(dir, 'web/src'), { recursive: true })
    writeFileSync(join(dir, 'web/src/a.test.ts'), '')
    writeFileSync(join(dir, 'web/src/b.test.ts'), '')
    writeFileSync(join(dir, 'web/vitest-durations.json'), JSON.stringify({ 'src/a.test.ts': 10, 'src/b.test.ts': 20 }))

    const bin = join(dir, 'bin')
    mkdirSync(bin)
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(join(bin, name), body, { mode: 0o755 })
    }

    // The rule test runs the pinned promtool from the home cache, so a stub stands at its path.
    const home = join(dir, 'home')
    const toolsSh = readFileSync(join(root, 'scripts/lib/tools.sh'), 'utf8')
    const promtool = join(home, '.cache/axis-tools', `prometheus-${toolsSh.match(/^PROMETHEUS_VERSION=(\S+)$/m)[1]}`, 'promtool')
    mkdirSync(dirname(promtool), { recursive: true })
    writeFileSync(promtool, `#!/usr/bin/env bash\n${log('promtool')}`, { mode: 0o755 })

    const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: join(dir, 'log') }
    for (const name of [
      'AXIS_TEST_SHARD',
      'NEXKIT_SHARD',
      'AXIS_TEST_RESULTS_DIR',
      'NODE_TEST_CONTEXT',
      'NEXKIT_BASE_SHA',
      'NEXKIT_VERIFIED_SHA',
      'NEXKIT_CHECK_VERIFIED_SHA',
      'GITHUB_ACTIONS',
      'GITHUB_STEP_SUMMARY',
      'CI',
    ]) {
      delete env[name]
    }
    Object.assign(env, extraEnv)

    const result = spawnSync('bash', ['scripts/test.sh'], { cwd: dir, encoding: 'utf8', timeout: 60_000, env })
    const resultsDir = join(dir, 'artifacts/test-results')
    const calls = existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, 'utf8').trimEnd().split('\n') : []
    const files = existsSync(resultsDir) ? readdirSync(resultsDir) : []
    return { ...result, calls, files }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const vitestCalls = (run) => run.calls.filter((call) => call.startsWith('npm test '))
const vitestFiles = (call) => call.split(' ').filter((token) => token.startsWith('src/'))
const dotnetCalls = (run) => run.calls.filter((call) => call.startsWith('dotnet '))
const nodeTestCalls = (run) => run.calls.filter((call) => call.startsWith('node --test '))
const promtoolCalls = (run) => run.calls.filter((call) => call.startsWith('promtool '))

describe('scripts/test.sh runs the whole suite, or one shard of it with AXIS_TEST_SHARD', () => {
  test('shard 1 of 3 runs the .NET and script tests and no Vitest file', () => {
    const run = runTest({ AXIS_TEST_SHARD: '1/3' })

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.ok(dotnetCalls(run).length > 0)
    assert.ok(nodeTestCalls(run).some((call) => call.includes('scripts/test-shard.test.mjs')))
    assert.deepEqual(vitestCalls(run), [])
    assert.deepEqual(promtoolCalls(run), ['promtool test rules tests/alerts/axis-alerts.test.yaml'])
    assert.ok(run.files.includes('Axis.Server.Tests.xml'))
    assert.ok(!run.files.some((name) => name.startsWith('web')))
  })

  test('shards 2 and 3 of 3 each run one Vitest file, and no .NET or script test', () => {
    const second = runTest({ AXIS_TEST_SHARD: '2/3' })
    assert.equal(second.status, 0, second.stdout + second.stderr)
    assert.deepEqual(vitestCalls(second).map(vitestFiles), [['src/b.test.ts']])
    assert.deepEqual(dotnetCalls(second), [])
    assert.deepEqual(nodeTestCalls(second), [])
    assert.deepEqual(promtoolCalls(second), [])
    assert.deepEqual(second.files, ['web-2.xml'])

    const third = runTest({ AXIS_TEST_SHARD: '3/3' })
    assert.equal(third.status, 0, third.stdout + third.stderr)
    assert.deepEqual(vitestCalls(third).map(vitestFiles), [['src/a.test.ts']])
    assert.deepEqual(third.files, ['web-3.xml'])
  })

  test('without a shard, or with 1 of 1, the whole suite runs in one Vitest call', () => {
    for (const env of [{}, { AXIS_TEST_SHARD: '1/1' }]) {
      const run = runTest(env)
      assert.equal(run.status, 0, run.stdout + run.stderr)
      assert.ok(dotnetCalls(run).length > 0)
      assert.ok(nodeTestCalls(run).length > 0)
      assert.deepEqual(vitestCalls(run).map(vitestFiles), [[]])
      assert.ok(run.files.includes('web.xml'))
    }
  })

  test('NEXKIT_SHARD runs a shard like AXIS_TEST_SHARD, and AXIS_TEST_SHARD wins when both are set', () => {
    const fromNexkit = runTest({ NEXKIT_SHARD: '2/3' })
    assert.equal(fromNexkit.status, 0, fromNexkit.stdout + fromNexkit.stderr)
    assert.deepEqual(vitestCalls(fromNexkit).map(vitestFiles), [['src/b.test.ts']])
    assert.deepEqual(fromNexkit.files, ['web-2.xml'])

    const both = runTest({ AXIS_TEST_SHARD: '3/3', NEXKIT_SHARD: '2/3' })
    assert.equal(both.status, 0, both.stdout + both.stderr)
    assert.deepEqual(vitestCalls(both).map(vitestFiles), [['src/a.test.ts']])
    assert.deepEqual(both.files, ['web-3.xml'])
  })

  test('a malformed shard exits with code 2 before any test runs', () => {
    for (const shard of ['4/3', '0/3', 'abc']) {
      const run = runTest({ AXIS_TEST_SHARD: shard })
      assert.equal(run.status, 2, run.stdout + run.stderr)
      assert.match(run.stderr, new RegExp(`AXIS_TEST_SHARD must be a shard such as 1/3, not '${shard}'`))
      assert.deepEqual(run.calls, [])
    }
    const fromNexkit = runTest({ NEXKIT_SHARD: '4/3' })
    assert.equal(fromNexkit.status, 2)
    assert.match(fromNexkit.stderr, /NEXKIT_SHARD must be a shard such as 1\/3, not '4\/3'/)
    assert.deepEqual(fromNexkit.calls, [])
  })

  test('without a shard it runs each scripts test and helper test found by name, and no smoke test', () => {
    const run = runTest()
    assert.equal(run.status, 0, run.stdout + run.stderr)
    const files = nodeTestCalls(run).map((call) => call.slice('node --test '.length))
    assert.ok(files.includes('scripts/brand-new.test.mjs'), 'a new scripts test runs')
    assert.ok(files.includes('scripts/lib/docs/sample.test.mjs'), 'a test under scripts/lib runs')
    assert.ok(files.includes('scripts/test-shard.test.mjs'), 'the shard test runs')
    assert.ok(files.includes('tests/e2e/brand-new.test.ts'), 'a new tests/e2e test runs')
    assert.ok(files.includes('tests/load/brand-new.test.mjs'), 'a new tests/load test runs')
    assert.ok(files.includes('artifacts/extensions/payment-terms/1.0.0/index.test.mjs'), 'the payment-terms package test still runs')
    assert.deepEqual(
      files.filter((file) => smokeTests.includes(file)),
      [],
      'no smoke test that scripts/smoke.sh names runs',
    )
    assert.deepEqual(
      files.filter((file) => file.startsWith('scripts/fixtures/')),
      [],
      'no fixture runs',
    )
    assert.equal(files.filter((file) => file === 'scripts/brand-new.test.mjs').length, 1, 'each file runs once')
  })

  test('a shard past the Vitest files exits with code 2 and names the fault', () => {
    const run = runTest({ AXIS_TEST_SHARD: '5/5' })
    assert.equal(run.status, 2, run.stdout + run.stderr)
    assert.match(run.stderr, /Shard 5\/5 has no Vitest file\. Use fewer shards\./)
    assert.deepEqual(dotnetCalls(run), [])
  })
})
