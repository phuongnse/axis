// Checks that no test makes its own S3 client.
//
// Usage: node scripts/check-test-object-store.mjs
//
// A test reaches MinIO only through the helpers of MinioFixture, which wait for the final server and retry a dropped
// connection, see docs/testing.md#rules-for-tests. Prints the lines and exits 1 when a .cs file under tests/ other than
// tests/Axis.Integration.Tests/MinioFixture.cs
// - names IAmazonS3, AmazonS3Client or AmazonS3Config, or
// - calls .NewClient() on a receiver, which makes the client of a storage.
// Throwing AmazonS3Exception in a fake, and calling a NewClient(...) with no receiver or with arguments, stay allowed.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const fixture = 'tests/Axis.Integration.Tests/MinioFixture.cs'
const client = /\b(IAmazonS3|AmazonS3Client|AmazonS3Config)\b|\.NewClient\(\)/
const message =
  "A test makes its own S3 client. Reach MinIO through MinioFixture's helpers, which wait for its final server and retry a dropped connection."

/**
 * Returns path:line: text for each line in the test files that makes or names an S3 client. files is a list of
 * { path, text }, with paths relative to the repository root and forward slashes.
 */
export function findDirectClients(files) {
  const found = []
  for (const file of files) {
    if (!file.path.startsWith('tests/') || !file.path.endsWith('.cs') || file.path === fixture) continue
    file.text.split('\n').forEach((line, index) => {
      if (client.test(line)) found.push(`${file.path}:${index + 1}: ${line.trim()}`)
    })
  }
  return found
}

function main() {
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'tests/*.cs'], {
    cwd: scriptRoot,
    encoding: 'utf8',
  })
  if (listed.status !== 0) {
    process.stderr.write(listed.stderr)
    return 1
  }
  const files = listed.stdout
    .split('\n')
    .filter((name) => name !== '' && existsSync(path.join(scriptRoot, name)))
    .map((name) => ({ path: name, text: readFileSync(path.join(scriptRoot, name), 'utf8') }))
  const problems = findDirectClients(files)
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  process.stderr.write(`${message}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
