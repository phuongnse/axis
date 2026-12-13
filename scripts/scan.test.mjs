import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Runs scripts/scan.sh with stub `dotnet` and `npm` commands that print recorded scan output for
// real advisories, so the tests need no network and do not change when an advisory changes. They read
// an empty accepted list, so an entry in the real scripts/scan-accepted.json does not change them.
const script = fileURLToPath(new URL('./scan.sh', import.meta.url))
const fixtures = fileURLToPath(new URL('./fixtures/scan/', import.meta.url))

let stubs

before(() => {
  stubs = mkdtempSync(path.join(tmpdir(), 'scan-'))
  const dotnet = path.join(stubs, 'dotnet')
  writeFileSync(
    dotnet,
    [
      '#!/usr/bin/env bash',
      'case "$1" in',
      '  restore) exit "${DOTNET_RESTORE_EXIT:-0}" ;;',
      '  list) cat "$DOTNET_FIXTURE"; exit "${DOTNET_LIST_EXIT:-0}" ;;',
      'esac',
      'exit 2',
    ].join('\n'),
  )
  const npm = path.join(stubs, 'npm')
  writeFileSync(
    npm,
    [
      '#!/usr/bin/env bash',
      'if [ "$1" != audit ]; then exit 2; fi',
      'fixture="NPM_FIXTURE_$(basename "$PWD")"',
      'cat "${!fixture:-$NPM_FIXTURE}"',
      '# npm audit exits non-zero when it finds something.',
      'exit "${NPM_EXIT:-1}"',
    ].join('\n'),
  )
  chmodSync(dotnet, 0o755)
  chmodSync(npm, 0o755)
})

after(() => rmSync(stubs, { recursive: true, force: true }))

// The accepted-list fixtures count their days back from this date.
const today = '2026-10-28'

function scanEnv({ dotnet = 'dotnet-clean.json', npm = 'npm-clean.json', accepted, ...env } = {}) {
  return {
    ...process.env,
    DOTNET: path.join(stubs, 'dotnet'),
    NPM: path.join(stubs, 'npm'),
    DOTNET_FIXTURE: `${fixtures}${dotnet}`,
    NPM_FIXTURE: `${fixtures}${npm}`,
    SCAN_TODAY: today,
    SCAN_ACCEPTED: `${fixtures}${accepted ?? 'accepted-empty.json'}`,
    ...env,
  }
}

function scan(options) {
  return spawnSync('bash', [script], { encoding: 'utf8', env: scanEnv(options) })
}

describe('scripts/scan.sh', () => {
  test('passes when no scan finds anything', () => {
    const result = scan()
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /No known vulnerabilities/)
  })

  test('prints the whole report when the reader is slower than the scan', () => {
    const vulnerabilities = Object.fromEntries(
      Array.from({ length: 3000 }, (_, index) => {
        const name = `package-${index}`
        const via = {
          name,
          url: `https://github.com/advisories/GHSA-aaaa-${String(index).padStart(4, '0')}-bbbb`,
          severity: 'moderate',
          title: `A moderate finding with a title that is long enough to fill the pipe, number ${index}`,
        }
        return [name, { name, severity: 'moderate', via: [via] }]
      }),
    )
    const large = path.join(stubs, 'npm-large.json')
    writeFileSync(large, JSON.stringify({ auditReportVersion: 2, vulnerabilities }))
    // The reader waits two seconds before it drains the pipe, which holds 64 KB, so Node writes the
    // report to a full pipe. Both npm folders print the same report.
    const result = spawnSync('bash', ['-c', 'set -o pipefail; bash "$0" | { sleep 2; cat; }', script], {
      encoding: 'utf8',
      env: scanEnv({ NPM_FIXTURE: large }),
      maxBuffer: 64 * 1024 * 1024,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.length > 500 * 1024, `${result.stdout.length} bytes`)
    const lines = result.stdout.split('\n').filter(Boolean)
    assert.match(
      lines.at(-1),
      /^6000 known vulnerabilities, 0 high or critical, 0 accepted within their time frame, 0 accepted past their time frame$/,
    )
  })

  test('fails on a high NuGet advisory and prints the package and the advisory id', () => {
    const result = scan({ dotnet: 'dotnet-high.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /Newtonsoft\.Json 12\.0\.1/)
    assert.match(result.stdout, /GHSA-5crp-9r3c-p9vr/)
    assert.match(result.stdout, /1 high or critical/)
  })

  test('fails on a critical npm advisory and prints the package and the advisory id', () => {
    const result = scan({
      npm: 'npm-clean.json',
      NPM_FIXTURE_e2e: `${fixtures}npm-critical.json`,
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /npm tests\/e2e\s+critical\s+minimist\s+GHSA-xvch-5gv4-984h/)
    assert.doesNotMatch(result.stdout, /mkdirp/, 'a via entry that names another package is not a finding')
  })

  test('prints moderate findings but passes', () => {
    const result = scan({ dotnet: 'dotnet-moderate.json', npm: 'npm-moderate.json' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /System\.Text\.Encodings\.Web 4\.5\.0/)
    assert.match(result.stdout, /GHSA-ghhp-997w-qr28/)
    assert.match(result.stdout, /postcss/)
    assert.match(result.stdout, /0 high or critical/)
  })

  test('fails when dotnet restore fails', () => {
    const result = scan({ DOTNET_RESTORE_EXIT: '1' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, nuget/)
  })

  test('fails when dotnet list package fails', () => {
    const result = scan({ DOTNET_LIST_EXIT: '1' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, nuget/)
  })

  test('fails when dotnet list package prints output that is not JSON', () => {
    const result = scan({ dotnet: 'not-json.txt' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /did not print JSON/)
  })

  test('fails when npm audit prints output that is not JSON', () => {
    const result = scan({ npm: 'not-json.txt' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, npm web/)
    assert.match(result.stderr, /Scan failed, npm tests\/e2e/)
  })

  test('fails when npm audit reports an error', () => {
    const result = scan({ npm: 'npm-error.json' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /advisory service failed/)
  })

  test('still reports findings of the other scans when one scan fails', () => {
    const result = scan({ dotnet: 'dotnet-high.json', npm: 'not-json.txt' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GHSA-5crp-9r3c-p9vr/)
    assert.match(result.stderr, /Scan failed, npm web/)
  })

  test('passes a high finding that was accepted 20 days ago and prints its deadline', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-high-20-days.json' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /GHSA-5crp-9r3c-p9vr.*accepted until 2026-11-07/)
    assert.match(result.stdout, /1 high or critical, 1 accepted within their time frame/)
  })

  test('fails a high finding that was accepted 31 days ago and prints the missed deadline', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-high-31-days.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GHSA-5crp-9r3c-p9vr.*past its time frame since 2026-10-27/)
  })

  test('fails a critical finding that was accepted 8 days ago', () => {
    const result = scan({
      npm: 'npm-clean.json',
      NPM_FIXTURE_e2e: `${fixtures}npm-critical.json`,
      accepted: 'accepted-critical-8-days.json',
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GHSA-xvch-5gv4-984h.*past its time frame since 2026-10-27/)
  })

  test('passes a critical finding that was accepted 3 days ago', () => {
    const result = scan({
      npm: 'npm-clean.json',
      NPM_FIXTURE_e2e: `${fixtures}npm-critical.json`,
      accepted: 'accepted-critical-3-days.json',
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /GHSA-xvch-5gv4-984h.*accepted until 2026-11-01/)
  })

  test('passes a high NuGet finding past its time frame on an acceptance until today or 30 days ahead', () => {
    for (const [file, until] of [
      ['accepted-high-until-today.json', '2026-10-28'],
      ['accepted-high-until-30-days.json', '2026-11-27'],
    ]) {
      const result = scan({ dotnet: 'dotnet-high.json', accepted: file })
      assert.equal(result.status, 0, result.stdout + result.stderr)
      assert.match(result.stdout, new RegExp(`GHSA-5crp-9r3c-p9vr.*accepted past its time frame until ${until}`))
      assert.match(result.stdout, /1 high or critical, 0 accepted within their time frame, 1 accepted past their time frame/)
    }
  })

  test('fails a NuGet finding once its acceptance has ended and prints the date', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-high-until-ended.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GHSA-5crp-9r3c-p9vr.*acceptance ended 2026-10-27/)
  })

  test('fails when until is more than 30 days ahead and names the entry', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-high-until-31-days.json' })
    assert.equal(result.status, 1)
    assert.match(
      result.stderr,
      /accepted list: GHSA-5crp-9r3c-p9vr Newtonsoft\.Json: until is more than 30 days after today/,
    )
  })

  test('fails when until is more than 7 days ahead for a critical finding', () => {
    const result = scan({
      npm: 'npm-clean.json',
      NPM_FIXTURE_e2e: `${fixtures}npm-critical-no-fix.json`,
      accepted: 'accepted-critical-until-8-days.json',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /accepted list: GHSA-xvch-5gv4-984h minimist: until is more than 7 days after today/)
  })

  test('fails when an acceptance has no assessment and names the entry', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-high-no-assessment.json' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /accepted list: GHSA-5crp-9r3c-p9vr Newtonsoft\.Json: an acceptance needs an assessment/)
  })

  test('passes an accepted npm finding when npm audit names no fix and fails once its acceptance ended', () => {
    const run = (accepted) =>
      scan({ npm: 'npm-clean.json', NPM_FIXTURE_e2e: `${fixtures}npm-critical-no-fix.json`, accepted })
    const within = run('accepted-critical-until-today.json')
    assert.equal(within.status, 0, within.stdout + within.stderr)
    assert.match(within.stdout, /GHSA-xvch-5gv4-984h.*accepted past its time frame until 2026-10-28/)
    const ended = run('accepted-critical-until-ended.json')
    assert.equal(ended.status, 1)
    assert.match(ended.stdout, /GHSA-xvch-5gv4-984h.*acceptance ended 2026-10-27/)
  })

  test('fails an accepted npm finding when npm audit names a fixed version', () => {
    const result = scan({
      npm: 'npm-clean.json',
      NPM_FIXTURE_e2e: `${fixtures}npm-critical-fixed.json`,
      accepted: 'accepted-critical-until-today.json',
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GHSA-xvch-5gv4-984h.*a fix exists: 0\.2\.4/)
  })

  test('fails an accepted npm finding when npm can fix it with npm audit fix', () => {
    const result = scan({
      npm: 'npm-clean.json',
      NPM_FIXTURE_e2e: `${fixtures}npm-critical.json`,
      accepted: 'accepted-critical-until-today.json',
    })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /GHSA-xvch-5gv4-984h.*a fix exists: npm audit fix/)
  })

  test('does not let an accepted entry cover another package or advisory', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-critical-3-days.json' })
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stdout, /accepted until/)
  })

  test('fails when an accepted entry has no date and names the entry', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-missing-date.json' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /accepted list: GHSA-5crp-9r3c-p9vr Newtonsoft\.Json: found must be a date/)
  })

  test('fails when an accepted entry has an invalid date and names the entry', () => {
    const result = scan({ dotnet: 'dotnet-high.json', accepted: 'accepted-invalid-date.json' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /accepted list: GHSA-5crp-9r3c-p9vr Newtonsoft\.Json: found must be a date/)
  })

  for (const file of ['accepted-high-assessment-no-until.json', 'accepted-high-until-invalid.json']) {
    test(`fails on the bad acceptance of ${file} and names the entry`, () => {
      const result = scan({ dotnet: 'dotnet-high.json', accepted: file })
      assert.equal(result.status, 1)
      assert.match(
        result.stderr,
        /accepted list: GHSA-5crp-9r3c-p9vr Newtonsoft\.Json: until must be a date as YYYY-MM-DD/,
      )
    })
  }

  test('fails when the accepted list cannot be read', () => {
    const result = scan({ accepted: 'missing.json' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, accepted list/)
  })
})

// The advisories that failed the scan of web on main (run 42099816054) name these ranges. The scan
// itself needs the advisory database, so this test checks the lockfile against the recorded ranges
// without the network.
describe('web/package-lock.json', () => {
  const lockfile = JSON.parse(readFileSync(fileURLToPath(new URL('../web/package-lock.json', import.meta.url)), 'utf8'))

  function version(name) {
    return lockfile.packages[`node_modules/${name}`].version.split('.').map(Number)
  }

  function compare(a, b) {
    return a.reduce((difference, part, index) => difference || part - b[index], 0)
  }

  test('resolves undici outside the ranges of GHSA-xjj6-f33q-929c and the advisories listed with it', () => {
    // Every undici advisory of the run lists >=8.0.0 <8.12.2.
    assert.ok(compare(version('undici'), [8, 12, 2]) >= 0, `undici ${version('undici').join('.')}`)
  })

  test('resolves vite outside the ranges of GHSA-587h-7wmj-h5pm and the advisories listed with it', () => {
    // Every vite advisory of the run lists >=8.3.0 <=8.3.2.
    assert.ok(compare(version('vite'), [8, 3, 2]) > 0, `vite ${version('vite').join('.')}`)
  })
})
