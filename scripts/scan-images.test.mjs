import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { findImages, productionTargets, stageText } from './lib/images.mjs'

// Runs scripts/scan-images.sh with stub `docker` and `trivy` commands. The stub Trivy prints recorded
// reports for real advisories, so the tests need no Docker, no network and no change when an
// advisory changes.
const root = fileURLToPath(new URL('..', import.meta.url))
const script = fileURLToPath(new URL('./scan-images.sh', import.meta.url))
const fixtures = fileURLToPath(new URL('./fixtures/scan-images/', import.meta.url))

let stubs
let dockerLog
let trivyLog

before(() => {
  stubs = mkdtempSync(path.join(tmpdir(), 'scan-images-'))
  const docker = path.join(stubs, 'docker')
  writeFileSync(
    docker,
    [
      '#!/usr/bin/env bash',
      'echo "$*" >> "$DOCKER_LOG"',
      'if [ "$1" = "${DOCKER_FAIL:-}" ]; then exit 1; fi',
      'exit 0',
    ].join('\n'),
  )
  // Prints TRIVY_FIXTURE_<name>, where <name> is the image's last path part before the tag with
  // dashes as underscores, such as axis_server or keycloak, else TRIVY_FIXTURE.
  const trivy = path.join(stubs, 'trivy')
  writeFileSync(
    trivy,
    [
      '#!/usr/bin/env bash',
      'reference="${@: -1}"',
      'echo "$reference" >> "$TRIVY_LOG"',
      'name="${reference##*/}"',
      'name="${name%%:*}"',
      'fixture="TRIVY_FIXTURE_${name//-/_}"',
      'cat "${!fixture:-$TRIVY_FIXTURE}"',
      'exit "${TRIVY_EXIT:-0}"',
    ].join('\n'),
  )
  chmodSync(docker, 0o755)
  chmodSync(trivy, 0o755)
})

after(() => rmSync(stubs, { recursive: true, force: true }))

beforeEach(() => {
  dockerLog = path.join(stubs, `docker-${Date.now()}-${Math.random()}.log`)
  trivyLog = path.join(stubs, `trivy-${Date.now()}-${Math.random()}.log`)
  writeFileSync(dockerLog, '')
  writeFileSync(trivyLog, '')
})

// The accepted-list fixtures count their days back from this date. The tests never read the real
// accepted list, whose entries change with each scan and would not fit this date.
const today = '2026-10-28'

function scanEnv({ trivy = 'trivy-clean.json', accepted = 'accepted-empty.json', ...env } = {}) {
  return {
    ...process.env,
    PATH: `${stubs}${path.delimiter}${process.env.PATH}`,
    TRIVY: path.join(stubs, 'trivy'),
    TRIVY_FIXTURE: `${fixtures}${trivy}`,
    DOCKER_LOG: dockerLog,
    TRIVY_LOG: trivyLog,
    AXIS_RETRY_DELAY_SECONDS: '0',
    SCAN_TODAY: today,
    SCAN_IMAGES_ACCEPTED: `${fixtures}${accepted}`,
    ...env,
  }
}

function scan(options) {
  return spawnSync('bash', [script], { encoding: 'utf8', env: scanEnv(options) })
}

const logLines = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean)

describe('scripts/scan-images.sh', () => {
  test('passes when no image has a finding', () => {
    const result = scan()
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /No known vulnerabilities/)
  })

  test('scans every axis-* Dockerfile stage and the identity provider image that KeycloakFixture pins', () => {
    const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8')
    const stages = [...dockerfile.matchAll(/^FROM\s+\S+\s+AS\s+(axis-[\w-]+)\s*$/gim)].map((match) => match[1])
    const fixture = readFileSync(path.join(root, 'tests/Axis.Integration.Tests/KeycloakFixture.cs'), 'utf8')
    const keycloak = fixture.match(/public const string Image = "([^"]+)";/)[1]
    for (const target of [
      'axis-server',
      'axis-worker',
      'axis-agent',
      'axis-admin',
      'axis-controlplane',
      'axis-package-host',
      'axis-package-host-dotnet',
      'axis-package-host-node',
      'axis-package-host-python',
    ]) {
      assert.ok(stages.includes(target), target)
    }
    assert.match(keycloak, /keycloak/)

    const result = scan()
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.deepEqual(logLines(trivyLog), [...stages.map((stage) => `${stage}:scan`), keycloak])
    const docker = logLines(dockerLog)
    for (const stage of stages) {
      assert.ok(
        docker.includes(`build --target ${stage} --build-arg AXIS_VERSION=0.0.0-scan -t ${stage}:scan .`),
        docker.join('\n'),
      )
    }
    assert.ok(docker.includes(`pull ${keycloak}`), docker.join('\n'))
  })

  test('builds from scratch, with no saved PostgreSQL tools layer and no cache source', () => {
    const cache = path.join(stubs, `cache-${Date.now()}`)
    mkdirSync(cache)
    writeFileSync(path.join(cache, 'admin-tools-x.tar'), 'saved')

    const result = scan({ AXIS_DOCKER_CACHE_DIR: cache })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const docker = logLines(dockerLog)
    assert.ok(docker.some((line) => line.startsWith('build --target axis-admin ')), docker.join('\n'))
    assert.deepEqual(
      docker.filter((line) => line.startsWith('load') || line.includes('--cache-from')),
      [],
    )
  })

  test('fails on a high finding and prints the image, the package and the vulnerability id', () => {
    const result = scan({ TRIVY_FIXTURE_axis_worker: `${fixtures}trivy-high.json` })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /axis-worker:scan\s+high\s+libc6 2\.36-9\+deb12u1\s+CVE-2023-4911/)
    assert.match(result.stdout, /1 known vulnerabilities, 1 high or critical/, 'a repeated finding counts once')
  })

  for (const language of ['dotnet', 'node', 'python']) {
    test(`fails on a high finding in the package host image for ${language}`, () => {
      const result = scan({ [`TRIVY_FIXTURE_axis_package_host_${language}`]: `${fixtures}trivy-high.json` })
      assert.equal(result.status, 1)
      assert.match(result.stdout, new RegExp(`axis-package-host-${language}:scan\\s+high\\s+libc6 2\\.36-9\\+deb12u1\\s+CVE-2023-4911`))
    })
  }

  test('fails on a high finding in the package host image with every runtime', () => {
    const result = scan({ TRIVY_FIXTURE_axis_package_host: `${fixtures}trivy-high.json` })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /axis-package-host:scan\s+high\s+libc6 2\.36-9\+deb12u1\s+CVE-2023-4911/)
  })

  test('fails on a critical finding in the identity provider image', () => {
    const result = scan({ TRIVY_FIXTURE_keycloak: `${fixtures}trivy-critical.json` })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /quay\.io\/keycloak\/keycloak:\S+\s+critical\s+zlib1g\s\S+\s+CVE-2023-45853/)
  })

  test('prints medium and low findings but passes', () => {
    const result = scan({ trivy: 'trivy-medium-low.json' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /medium\s+libtinfo6 6\.4-4\s+CVE-2023-50495/)
    assert.match(result.stdout, /low\s+apt 2\.6\.1\s+CVE-2011-3374/)
    assert.match(result.stdout, /0 high or critical/)
  })

  test('passes a high finding that was accepted 20 days ago and prints its deadline', () => {
    const result = scan({ trivy: 'trivy-high.json', accepted: 'accepted-high-20-days.json' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /CVE-2023-4911.*accepted until 2026-11-07/)
  })

  test('fails a high finding that was accepted 31 days ago and prints the missed deadline', () => {
    const result = scan({ trivy: 'trivy-high.json', accepted: 'accepted-high-31-days.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /CVE-2023-4911.*past its time frame since 2026-10-27/)
  })

  test('passes a critical finding accepted 3 days ago and fails one accepted 8 days ago', () => {
    const within = scan({ trivy: 'trivy-critical.json', accepted: 'accepted-critical-3-days.json' })
    assert.equal(within.status, 0, within.stdout + within.stderr)
    assert.match(within.stdout, /CVE-2023-45853.*accepted until 2026-11-01/)
    const past = scan({ trivy: 'trivy-critical.json', accepted: 'accepted-critical-8-days.json' })
    assert.equal(past.status, 1)
    assert.match(past.stdout, /CVE-2023-45853.*past its time frame since 2026-10-27/)
  })

  test('passes a high finding past its time frame on an acceptance until today or 30 days ahead', () => {
    const today = scan({ trivy: 'trivy-high.json', accepted: 'accepted-high-until-today.json' })
    assert.equal(today.status, 0, today.stdout + today.stderr)
    assert.match(today.stdout, /CVE-2023-4911.*accepted past its time frame until 2026-10-28/)
    assert.match(today.stdout, /(\d+) high or critical, 0 accepted within their time frame, \1 accepted past their time frame/)
    const ahead = scan({ trivy: 'trivy-high.json', accepted: 'accepted-high-until-30-days.json' })
    assert.equal(ahead.status, 0, ahead.stdout + ahead.stderr)
    assert.match(ahead.stdout, /CVE-2023-4911.*accepted past its time frame until 2026-11-27/)
  })

  test('fails once the acceptance has ended and prints its date', () => {
    const result = scan({ trivy: 'trivy-high.json', accepted: 'accepted-high-until-ended.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /CVE-2023-4911.*acceptance ended 2026-10-27/)
  })

  test('fails when an accepted finding past its time frame has a fixed version', () => {
    const result = scan({ trivy: 'trivy-high-fixed.json', accepted: 'accepted-high-until-today.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /CVE-2023-4911.*a fix exists: 2\.36-9\+deb12u3/)
  })

  test('passes an accepted finding past its time frame in the identity provider image even when Trivy names a fix', () => {
    const result = scan({ TRIVY_FIXTURE_keycloak: `${fixtures}trivy-high-fixed.json`, accepted: 'accepted-high-until-today.json' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /CVE-2023-4911.*accepted past its time frame until 2026-10-28/)
    assert.doesNotMatch(result.stdout, /a fix exists/)
  })

  test('fails the same acceptance in an Axis image when Trivy names a fix', () => {
    const result = scan({ TRIVY_FIXTURE_axis_server: `${fixtures}trivy-high-fixed.json`, accepted: 'accepted-high-until-today.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /axis-server:scan.*CVE-2023-4911.*a fix exists: 2\.36-9\+deb12u3/)
  })

  test('fails an acceptance in the identity provider image after its until date', () => {
    const result = scan({ TRIVY_FIXTURE_keycloak: `${fixtures}trivy-high-fixed.json`, accepted: 'accepted-high-until-ended.json' })
    assert.equal(result.status, 1)
    assert.match(result.stdout, /CVE-2023-4911.*acceptance ended 2026-10-27/)
  })

  describe('a package that another component bundles', () => {
    const bundledEnv = { TRIVY_FIXTURE_axis_package_host_node: `${fixtures}trivy-bundled-fixed.json` }

    test('passes an accepted finding past its time frame up to until, though Trivy names a fix', () => {
      const result = scan({ ...bundledEnv, accepted: 'accepted-bundled-until-today.json' })
      assert.equal(result.status, 0, result.stdout + result.stderr)
      assert.match(result.stdout, /CVE-2026-140234.*accepted past its time frame until 2026-10-28/)
      assert.match(result.stdout, /CVE-2026-97054.*accepted past its time frame until 2026-10-28/)
      assert.doesNotMatch(result.stdout, /a fix exists/)
    })

    test('fails the acceptance after its until date', () => {
      const result = scan({ ...bundledEnv, accepted: 'accepted-bundled-until-ended.json' })
      assert.equal(result.status, 1)
      assert.match(result.stdout, /CVE-2026-140234.*acceptance ended 2026-10-27/)
      assert.match(result.stdout, /CVE-2026-97054.*acceptance ended 2026-10-27/)
    })
  })

  describe('a package that the image installs directly', () => {
    const npmEnv = { TRIVY_FIXTURE_axis_package_host_node: `${fixtures}trivy-npm-fixed.json` }

    test('fails an accepted finding past its time frame when Trivy names a fix', () => {
      const result = scan({ ...npmEnv, accepted: 'accepted-npm-until-today.json' })
      assert.equal(result.status, 1)
      assert.match(result.stdout, /axis-package-host-node:scan.*npm 11\.21\.2.*a fix exists: 11\.21\.3/)
    })

    test('fails the same way when the accepted entry marks itself bundled', () => {
      const result = scan({ ...npmEnv, accepted: 'accepted-npm-marked-bundled.json' })
      assert.equal(result.status, 1)
      assert.match(result.stdout, /axis-package-host-node:scan.*npm 11\.21\.2.*a fix exists: 11\.21\.3/)
    })
  })

  test('passes a finding within its time frame even when a fixed version exists', () => {
    const result = scan({ trivy: 'trivy-high-fixed.json', accepted: 'accepted-high-20-days.json' })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /CVE-2023-4911.*accepted until 2026-11-07/)
  })

  for (const [trivy, file, days] of [
    ['trivy-high.json', 'accepted-high-until-31-days.json', 30],
    ['trivy-critical.json', 'accepted-critical-until-8-days.json', 7],
  ]) {
    test(`fails when until is more than ${days} days ahead and names the entry`, () => {
      const result = scan({ trivy, accepted: file })
      assert.equal(result.status, 1)
      assert.match(result.stderr, new RegExp(`accepted list: CVE-2023-\\d+ \\S+: until is more than ${days} days after today`))
      assert.doesNotMatch(result.stdout, /accepted past its time frame/)
    })
  }

  test('fails when an acceptance has no assessment and names the entry', () => {
    const result = scan({ trivy: 'trivy-high.json', accepted: 'accepted-high-no-assessment.json' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /accepted list: CVE-2023-4911 libc6: an acceptance needs an assessment/)
  })

  test('does not let an accepted entry cover another package', () => {
    const result = scan({ trivy: 'trivy-high.json', accepted: 'accepted-other-package.json' })
    assert.equal(result.status, 1)
    assert.doesNotMatch(result.stdout, /accepted until/)
  })

  for (const [file, message] of [
    ['accepted-no-package.json', /accepted list: CVE-2023-4911: has no package/],
    ['accepted-missing-date.json', /accepted list: CVE-2023-4911 libc6: found must be a date/],
    ['accepted-invalid-date.json', /accepted list: CVE-2023-4911 libc6: found must be a date/],
    ['accepted-future-date.json', /accepted list: CVE-2023-4911 libc6: found is after today/],
    ['accepted-high-assessment-no-until.json', /accepted list: CVE-2023-4911 libc6: until must be a date as YYYY-MM-DD/],
    ['accepted-high-until-invalid.json', /accepted list: CVE-2023-4911 libc6: until must be a date as YYYY-MM-DD/],
  ]) {
    test(`fails on the bad entry of ${file} and names it`, () => {
      const result = scan({ trivy: 'trivy-high.json', accepted: file })
      assert.equal(result.status, 1)
      assert.match(result.stderr, message)
    })
  }

  test('fails when Trivy prints output that is not JSON after its retries', () => {
    const result = scan({ TRIVY_FIXTURE_axis_admin: `${fixtures}not-json.txt` })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, axis-admin:scan: trivy did not print JSON \(after 3 attempts\)/)
    assert.equal(logLines(trivyLog).filter((line) => line === 'axis-admin:scan').length, 3)
  })

  test('fails when Trivy exits with an error and still scans the other images', () => {
    const result = scan({ TRIVY_EXIT: '1' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, axis-server:scan: trivy exited with status 1/)
    assert.match(result.stderr, /Scan failed, quay\.io\/keycloak/)
  })

  test('prints the whole report when the reader is slower than the scan', () => {
    const vulnerabilities = Array.from({ length: 500 }, (_, index) => ({
      VulnerabilityID: `CVE-2026-${100000 + index}`,
      PkgName: `package-${index}`,
      InstalledVersion: '1.0.0',
      Severity: 'MEDIUM',
      PrimaryURL: `https://avd.aquasec.com/nvd/cve-2026-${100000 + index}`,
      Title: `A medium finding with a title that is long enough to fill the pipe, number ${index}`,
    }))
    const large = path.join(stubs, 'trivy-large.json')
    writeFileSync(large, JSON.stringify({ Results: [{ Target: 'image', Vulnerabilities: vulnerabilities }] }))
    const images = 1 + productionTargets(root).length
    // The reader waits two seconds before it drains the pipe, which holds 64 KB, so Node writes the
    // report to a full pipe.
    const result = spawnSync('bash', ['-c', 'set -o pipefail; bash "$0" | { sleep 2; cat; }', script], {
      encoding: 'utf8',
      env: scanEnv({ TRIVY_FIXTURE: large }),
      maxBuffer: 64 * 1024 * 1024,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.length > 500 * 1024, `${result.stdout.length} bytes`)
    const lines = result.stdout.split('\n').filter(Boolean)
    assert.match(
      lines.at(-1),
      new RegExp(`^${500 * images} known vulnerabilities, 0 high or critical, 0 accepted within their time frame, 0 accepted past their time frame$`),
    )
  })

  test('fails when an image does not build', () => {
    const result = scan({ DOCKER_FAIL: 'build' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Scan failed, axis-server:scan: docker build --target axis-server failed/)
    assert.deepEqual(logLines(trivyLog), [findImages(root).identity], 'only the pulled image is scanned')
  })
})

describe('findImages', () => {
  let folder

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'find-images-'))
    mkdirSync(path.join(folder, 'tests/Axis.Integration.Tests'), { recursive: true })
    writeFileSync(
      path.join(folder, 'Dockerfile'),
      [
        'FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS worker',
        'FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS axis-server',
        'FROM mcr.microsoft.com/dotnet/runtime:10.0 AS axis-extra',
        'FROM mcr.microsoft.com/dotnet/aspnet:10.0',
      ].join('\n'),
    )
  })

  test('finds every axis-* stage and the pinned image', () => {
    writeFileSync(
      path.join(folder, 'tests/Axis.Integration.Tests/KeycloakFixture.cs'),
      '    public const string Image = "quay.io/keycloak/keycloak:1.2";\n',
    )
    assert.deepEqual(findImages(folder), {
      targets: ['axis-server', 'axis-extra'],
      identity: 'quay.io/keycloak/keycloak:1.2',
    })
    rmSync(folder, { recursive: true, force: true })
  })

  test('throws an error that names KeycloakFixture.cs when it has no Image constant', () => {
    writeFileSync(path.join(folder, 'tests/Axis.Integration.Tests/KeycloakFixture.cs'), 'class KeycloakFixture {}\n')
    assert.throws(() => findImages(folder), /KeycloakFixture\.cs has no Image constant/)
    rmSync(folder, { recursive: true, force: true })
  })
})

describe('productionTargets and stageText', () => {
  let folder

  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'stage-text-'))
    writeFileSync(
      path.join(folder, 'Dockerfile'),
      [
        'FROM mcr.microsoft.com/dotnet/runtime:10.0 AS tools',
        '# A comment inside the stage.',
        'RUN apt-get update',
        '',
        '# The comment of the next stage.',
        'FROM tools AS axis-admin',
        'ARG AXIS_VERSION',
      ].join('\n'),
    )
  })

  test('lists the axis-* stages, whatever their base', () => {
    assert.deepEqual(productionTargets(folder), ['axis-admin'])
    rmSync(folder, { recursive: true, force: true })
  })

  test('returns one stage without its comments and blank lines, or throws when it is missing', () => {
    assert.equal(stageText(folder, 'tools'), 'FROM mcr.microsoft.com/dotnet/runtime:10.0 AS tools\nRUN apt-get update')
    assert.throws(() => stageText(folder, 'missing'), /has no missing stage/)
    rmSync(folder, { recursive: true, force: true })
  })
})
