// Checks that no file but web/src/test/antd.ts names a class of the UI library.
//
// Usage: node scripts/check-ant-classes.mjs
//
// Playwright specs, Vitest tests and helpers and the SPA's sources find Ant Design's parts by a role, an accessible name or
// an ARIA state, or through a helper of web/src/test/antd.ts, see docs/testing.md#rules-for-tests and
// docs/decisions/d58-ant-design-is-a-detail-of-the-spa-without-procomponents.md (D58). Prints the lines and exits 1 when a
// file under tests/, or a code or style file under web/, names an `ant-` class. The package name `@ant-design/` and a CSS
// variable such as `--ant-color-text` stay allowed.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const allowed = 'web/src/test/antd.ts'
const webSource = /\.(ts|tsx|js|mjs|cjs|css|html)$/
// The package name, also written with an escaped slash in a regular expression, is not a class.
const packageName = /@ant-design\\?\//g
const antClass = /(^|[^A-Za-z0-9_-])ant-[A-Za-z0-9]/
const message =
  'A file names an Ant Design class. Find the part by a role, an accessible name or an ARIA state, or through a helper of web/src/test/antd.ts.'

/** Whether the check reads the file. path is relative to the repository root, with forward slashes. */
export function checkedPath(path) {
  if (path === allowed || path.includes('/node_modules/')) return false
  return path.startsWith('tests/') || (path.startsWith('web/') && webSource.test(path))
}

/**
 * Returns path:line: text for each line of the checked files that names an `ant-` class. files maps a path, relative to the
 * repository root, to its text.
 */
export function refusedLines(files) {
  const found = []
  for (const [file, text] of Object.entries(files)) {
    if (!checkedPath(file)) continue
    text.split('\n').forEach((line, index) => {
      if (antClass.test(line.replace(packageName, ''))) found.push(`${file}:${index + 1}: ${line.trim()}`)
    })
  }
  return found
}

function main() {
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'tests', 'web'], {
    cwd: scriptRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (listed.status !== 0) {
    process.stderr.write(listed.stderr)
    return 1
  }
  const files = {}
  for (const name of listed.stdout.split('\n')) {
    if (name !== '' && checkedPath(name) && existsSync(path.join(scriptRoot, name))) {
      files[name] = readFileSync(path.join(scriptRoot, name), 'utf8')
    }
  }
  const problems = refusedLines(files)
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  process.stderr.write(`${message}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
