// Checks that no .NET test takes a date from the real clock.
//
// Usage: node scripts/check-test-clock.mjs
//
// A test that needs today's date takes it from a fixed clock or from the server, see docs/testing.md#rules-for-tests.
// Covers the .cs files of the *.Tests projects under tests/, controlplane/tests/ and samples/packages/. A real-clock read is
// DateTime.UtcNow, DateTime.Now, DateTime.Today, DateTimeOffset.UtcNow, DateTimeOffset.Now or TimeProvider.System.GetUtcNow().
// Prints the lines and exits 1 when a line
// - wraps a real-clock read in DateOnly.FromDateTime(, or
// - follows a real-clock read, after any .AddX(...) calls, with .Year, .Month, .Day, .Date, .DayOfWeek or .DayOfYear, or
//   with a ToString or interpolation format that holds yyyy, MM or dd, or
// - names DateTime.Today.
// A polling deadline built on DateTime.UtcNow, a full timestamp such as ToString("O") and a test clock that starts at the
// real time stay allowed.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const testFile = /^(tests|controlplane\/tests|samples\/packages)\/[^/]+\.Tests\/.+\.cs$/
const read = String.raw`(?<!\w)(?:DateTime\.(?:UtcNow|Now|Today)|DateTimeOffset\.(?:UtcNow|Now)|TimeProvider\.System\.GetUtcNow\(\))(?!\w)`
const hops = String.raw`(?:\.Add\w*\([^()]*\)|\.(?:UtcDateTime|DateTime|LocalDateTime)(?!\w))*`
const refused = [
  new RegExp(String.raw`DateOnly\.FromDateTime\(.*` + read),
  new RegExp(read + hops + String.raw`\.(?:Year|Month|Day|Date|DayOfWeek|DayOfYear)(?!\w)`),
  new RegExp(read + hops + String.raw`\.ToString\(\s*"[^"]*(?:yyyy|MM|dd)`),
  new RegExp(read + hops + String.raw`:[^}"\s]*(?:yyyy|MM|dd)[^}"]*\}`),
  /(?<!\w)DateTime\.Today(?!\w)/,
]
const message =
  'A test takes a date from the real clock. Take today from a fixed clock or from the server, see docs/testing.md#rules-for-tests.'

/**
 * Returns path:line: text for each line in the test files that takes a date from the real clock. files is a list of
 * { path, text }, with paths relative to the repository root and forward slashes.
 */
export function findRealClockDates(files) {
  const found = []
  for (const file of files) {
    if (!testFile.test(file.path)) continue
    file.text.split('\n').forEach((line, index) => {
      if (refused.some((pattern) => pattern.test(line))) found.push(`${file.path}:${index + 1}: ${line.trim()}`)
    })
  }
  return found
}

function main() {
  const listed = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'tests/*.cs', 'controlplane/tests/*.cs', 'samples/packages/*.cs'],
    { cwd: scriptRoot, encoding: 'utf8' },
  )
  if (listed.status !== 0) {
    process.stderr.write(listed.stderr)
    return 1
  }
  const files = listed.stdout
    .split('\n')
    .filter((name) => name !== '' && existsSync(path.join(scriptRoot, name)))
    .map((name) => ({ path: name, text: readFileSync(path.join(scriptRoot, name), 'utf8') }))
  const problems = findRealClockDates(files)
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  process.stderr.write(`${message}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
