// Checks that no .NET test waits for a time.
//
// Usage: node scripts/check-test-waits.mjs
//
// A .NET test waits for a state through Polling.WaitForAsync, never for a time, see docs/testing.md#rules-for-tests.
// Covers the .cs files under tests/ and controlplane/tests/. Refuses a line that names Task.Delay or Thread.Sleep,
// even without a call, such as a method group. Allows the two shared helpers, tests/Axis.Server.Tests/Polling.cs and
// the retry pause in tests/Axis.Integration.Tests/MinioFixture.cs. Prints the lines and exits 1 when it refuses one.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const testFile = /^(tests|controlplane\/tests)\/.+\.cs$/
const allowed = new Set(['tests/Axis.Server.Tests/Polling.cs', 'tests/Axis.Integration.Tests/MinioFixture.cs'])
const refused = /(?<!\w)(?:Task\.Delay|Thread\.Sleep)(?!\w)/
const message =
  'A .NET test waits for a time. Wait for a state through Polling.WaitForAsync in tests/Axis.Server.Tests/Polling.cs, see docs/testing.md#rules-for-tests.'

/**
 * Returns path:line: text for each line in the test files that waits for a time. files is a list of { path, text },
 * with paths relative to the repository root and forward slashes.
 */
export function findTestWaits(files) {
  const found = []
  for (const file of files) {
    if (!testFile.test(file.path) || allowed.has(file.path)) continue
    file.text.split('\n').forEach((line, index) => {
      if (refused.test(line)) found.push(`${file.path}:${index + 1}: ${line.trim()}`)
    })
  }
  return found
}

function main() {
  const listed = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'tests/*.cs', 'controlplane/tests/*.cs'],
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
  const problems = findTestWaits(files)
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  process.stderr.write(`${message}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
