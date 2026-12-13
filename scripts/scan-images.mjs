import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyAccepted, parseJson, printReport, readAccepted, todayFromEnv } from './lib/accepted-findings.mjs'
import { buildImage, runDocker } from './lib/docker-build.mjs'
import { findImages } from './lib/images.mjs'

// Builds the production Axis images, the Dockerfile's axis-* stages, pulls the identity provider image
// that KeycloakFixture.Image pins, and scans each one with Trivy. It prints every finding and fails on
// a high or critical one, and on any build, pull or scan that cannot complete. A high or critical
// finding that scripts/scan-images-accepted.json records with the date it was found passes until its
// time frame ends, with the same rules as the dependency scan, including the owner's acceptance past
// the time frame, which ends when Trivy names a fixed version of a package that an image Axis builds
// installs directly, and on its date alone in a package that another component bundles and in the
// identity provider image that Axis pulls (D174). TRIVY names the scanner, SCAN_IMAGES_ACCEPTED the accepted list and SCAN_TODAY (YYYY-MM-DD) the date, so the tests can
// replace them. AXIS_RETRY_DELAY_SECONDS sets the wait between retries.
const root = fileURLToPath(new URL('..', import.meta.url))
const trivy = process.env.TRIVY ?? 'trivy'
const acceptedPath = process.env.SCAN_IMAGES_ACCEPTED ?? path.join(root, 'scripts/scan-images-accepted.json')
const attempts = 3

const findings = []
const failures = []

// Runs Trivy on the image and parses its report. Trivy downloads its vulnerability database, which
// fails at times, so a failed run or one that prints no JSON is tried again after a pause.
async function scanImage(reference) {
  const args = ['image', '--scanners', 'vuln', '--format', 'json', '--quiet', '--exit-code', '0']
  args.push('--cache-dir', path.join(homedir(), '.cache/trivy'), reference)
  let problem
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const result = spawnSync(trivy, args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    })
    if (result.error) problem = `${trivy}: ${result.error.message}`
    else if (result.status !== 0) problem = `trivy exited with status ${result.status}:\n${result.stderr}`.trimEnd()
    else {
      try {
        return parseJson(result.stdout, 'trivy')
      } catch (error) {
        problem = error.message
      }
    }
    if (attempt === attempts) break
    console.error(`Attempt ${attempt} of ${attempts} failed: trivy image ${reference}`)
    const seconds = Number(process.env.AXIS_RETRY_DELAY_SECONDS ?? 15) * 2 ** (attempt - 1)
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
  }
  throw new Error(`${problem} (after ${attempts} attempts)`)
}

// A package that another component bundles: a module or the standard library of a Go binary, or an npm
// package inside another npm package's folder. Its fix reaches Axis only in that component's release,
// so the finding carries no fixed version and its acceptance ends on `until` alone (D174,
// docs/development.md#dependency-updates). Only Trivy's report decides this, never the accepted list.
function bundled(result, vulnerability) {
  if (result.Type === 'gobinary') return true
  if (result.Type !== 'node-pkg') return false
  return (String(vulnerability.PkgPath ?? '').match(/(?:^|\/)node_modules\//g) ?? []).length > 1
}

// A vendor image is one that the scan pulls instead of building. A fix in a package of it reaches Axis
// only in a new release of the vendor's image, which Trivy cannot see, so the finding carries no fixed
// version and its acceptance ends on `until` alone (D174, docs/development.md#dependency-updates).
function collect(reference, report, vendor) {
  const seen = new Set()
  for (const result of report.Results ?? []) {
    for (const vulnerability of result.Vulnerabilities ?? []) {
      const key = `${vulnerability.PkgName}|${vulnerability.InstalledVersion}|${vulnerability.VulnerabilityID}`
      if (seen.has(key)) continue
      seen.add(key)
      findings.push({
        source: reference,
        severity: String(vulnerability.Severity).toLowerCase(),
        package: vulnerability.PkgName,
        subject: `${vulnerability.PkgName} ${vulnerability.InstalledVersion}`,
        advisory: vulnerability.VulnerabilityID,
        url: vulnerability.PrimaryURL,
        title: vulnerability.Title,
        fixedVersion: vendor || bundled(result, vulnerability) ? undefined : vulnerability.FixedVersion || undefined,
      })
    }
  }
}

let images
try {
  const { targets, identity } = findImages(root)
  images = [
    ...targets.map((target) => ({
      reference: `${target}:scan`,
      vendor: false,
      get: () => buildImage({ target, version: '0.0.0-scan', tag: `${target}:scan` }),
    })),
    { reference: identity, vendor: true, get: () => runDocker(['pull', identity]) },
  ]
} catch (error) {
  failures.push(`images: ${error.message}`)
  images = []
}

for (const { reference, vendor, get } of images) {
  try {
    await get()
    collect(reference, await scanImage(reference), vendor)
  } catch (error) {
    failures.push(`${reference}: ${error.message}`)
  }
}

const today = todayFromEnv()
const { entries, failures: listFailures } = readAccepted(acceptedPath, today)
failures.push(...listFailures)
failures.push(...applyAccepted(findings, entries, today))
const sourceWidth = Math.max(12, ...images.map((image) => image.reference.length))
process.exitCode = printReport(findings, failures, { sourceWidth })
