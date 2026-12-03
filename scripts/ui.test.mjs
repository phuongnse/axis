import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Runs scripts/ui.sh in a temporary copy of the files it needs, with npm, docker and dotnet replaced by stubs, and with
// a stub design-system build. Each stub logs its call.
const root = fileURLToPath(new URL('..', import.meta.url))

const log = (name) => `echo "${name} $*" >> "$STUB_LOG"\n`

const stubs = {
  docker: `#!/usr/bin/env bash\n${log('docker')}exit 0\n`,
  dotnet: `#!/usr/bin/env bash\n${log('dotnet')}exit 0\n`,
  // The bundle exits at once. Playwright writes one test to its JUnit file. With STUB_PLAYWRIGHT_FAIL the test fails
  // with the message "Expected: visible" and Playwright exits 1.
  npm: `#!/usr/bin/env bash
${log('npm')}if [ "$1" != "test" ]; then exit 0; fi
if [ -n "$STUB_PLAYWRIGHT_FAIL" ]; then
  echo '<testsuites><testsuite name="s" tests="1"><testcase name="t" time="0"><failure message="Expected: visible"/></testcase></testsuite></testsuites>' > "$AXIS_UI_JUNIT"
  exit 1
fi
echo '<testsuites><testsuite name="s" tests="1"><testcase name="t" time="0"/></testsuite></testsuites>' > "$AXIS_UI_JUNIT"
`,
}

function runUi(args = [], extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'axis-ui-'))
  try {
    for (const file of [
      'scripts/ui.sh',
      'scripts/lib/test-results.sh',
      'scripts/lib/affected.mjs',
      '.nexkit/config.json',
      'scripts/test-report.mjs',
    ]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      copyFileSync(join(root, file), join(dir, file))
    }
    mkdirSync(join(dir, 'tests/e2e/ui'), { recursive: true })
    writeFileSync(join(dir, 'scripts/design-system.sh'), `#!/usr/bin/env bash\n${log('design-system.sh')}exit 0\n`, {
      mode: 0o755,
    })
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(join(bin, name), body, { mode: 0o755 })
    }

    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: join(dir, 'log') }
    for (const name of [
      'NODE_TEST_CONTEXT',
      'NEXKIT_BASE_SHA',
      'NEXKIT_VERIFIED_SHA',
      'NEXKIT_CHECK_VERIFIED_SHA',
      'GITHUB_ACTIONS',
      'GITHUB_STEP_SUMMARY',
      'CI',
      'AXIS_TEST_RESULTS_DIR',
    ]) {
      delete env[name]
    }
    Object.assign(env, extraEnv)

    const result = spawnSync('bash', ['scripts/ui.sh', ...args], { cwd: dir, encoding: 'utf8', timeout: 60_000, env })
    const calls = existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, 'utf8').trimEnd().split('\n') : []
    return { ...result, calls, written: existsSync(join(dir, 'artifacts/test-results/ui.xml')) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('scripts/ui.sh runs the specs that need no server', () => {
  test('bundles the SPA and the design system, then runs the ui config, with no Docker and no .NET', () => {
    const run = runUi()

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.deepEqual(run.calls, [
      'npm run build:bundle --prefix web',
      'design-system.sh ',
      'npm test --prefix tests/e2e -- --config playwright.ui.config.ts',
    ])
    assert.ok(run.written)
    assert.match(run.stdout, /^\| ui \| 1 \| 0 \| 0 \| /m)
  })

  test('passes a spec path to Playwright relative to tests/e2e', () => {
    const run = runUi(['tests/e2e/ui/select.spec.ts', '--grep', 'picks'])

    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.equal(
      run.calls.at(-1),
      'npm test --prefix tests/e2e -- --config playwright.ui.config.ts ui/select.spec.ts --grep picks',
    )
  })

  test('a failed spec fails the run and ends the output with its cause', () => {
    const run = runUi([], { STUB_PLAYWRIGHT_FAIL: '1' })

    assert.equal(run.status, 1, run.stdout + run.stderr)
    assert.equal(run.stdout.trimEnd().split('\n').at(-1), '    Expected: visible', run.stdout)
  })
})
