import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Runs scripts/build.sh in a temporary copy of the files it needs, with tsc and vite replaced by stubs that log
// their calls. The real npm runs web/package.json's scripts, so `npm run build` reaches the tsc stub and then the
// vite stub. The build stops after the SPA step: scripts/check-bundle.mjs is a stub that logs its call and exits 3,
// so no later step runs and the status shows that the SPA step ended the run.
const root = fileURLToPath(new URL('..', import.meta.url))

const stubs = {
  tsc: `#!/usr/bin/env bash\necho "tsc $*" >> "$STUB_LOG"\n`,
  vite: `#!/usr/bin/env bash\necho "vite $*" >> "$STUB_LOG"\n`,
}

const checkBundle = `import { appendFileSync } from 'node:fs'
appendFileSync(process.env.STUB_LOG, 'check-bundle\\n')
process.exit(3)
`

function runBuild(args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'axis-build-'))
  try {
    mkdirSync(join(dir, 'scripts'))
    mkdirSync(join(dir, 'web'))
    copyFileSync(join(root, 'scripts/build.sh'), join(dir, 'scripts/build.sh'))
    copyFileSync(join(root, 'web/package.json'), join(dir, 'web/package.json'))
    writeFileSync(join(dir, 'scripts/check-bundle.mjs'), checkBundle)
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(join(bin, name), body, { mode: 0o755 })
    }

    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: join(dir, 'log') }
    const result = spawnSync('bash', ['scripts/build.sh', ...args], { cwd: dir, encoding: 'utf8', timeout: 60_000, env })
    const calls = existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, 'utf8').trimEnd().split('\n') : []
    return { ...result, calls }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// The assertion prints the expected and the actual log, so a changed order shows at once.
function assertCalls(run, expected) {
  assert.deepEqual(
    run.calls,
    expected,
    `expected log:\n${expected.join('\n')}\nactual log:\n${run.calls.join('\n')}\nstderr:\n${run.stderr}`,
  )
}

describe('scripts/build.sh builds the SPA with or without the type check', () => {
  test('--no-type-check bundles with vite and never runs tsc', () => {
    const run = runBuild(['--no-type-check'])

    assert.equal(run.status, 3, run.stdout + run.stderr)
    assertCalls(run, ['vite build', 'check-bundle'])
  })

  test('the default run type-checks with tsc -b before it bundles with vite', () => {
    const run = runBuild()

    assert.equal(run.status, 3, run.stdout + run.stderr)
    assertCalls(run, ['tsc -b', 'vite build', 'check-bundle'])
  })

  test('an unknown option stops the build with status 2 before any step runs', () => {
    const run = runBuild(['--bogus'])

    assert.equal(run.status, 2, run.stdout + run.stderr)
    assert.match(run.stderr, /Unknown option '--bogus'\. The only option is --no-type-check\./, run.stderr)
    assertCalls(run, [])
  })
})
