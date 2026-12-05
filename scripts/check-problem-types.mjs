// Checks that no code under src/ or controlplane/src/ builds a problem details answer outside the shared builder.
//
// Usage: node scripts/check-problem-types.mjs
//
// An answer gets its type from ProblemAnswer in src/Axis.Hosting/Problems/, see docs/reference/problem-types.md#how-the-list-stays-true.
// Refuses a line in a .cs file under src/ or controlplane/src/ that builds a problem by hand: Results.Problem, TypedResults.Problem,
// Results.ValidationProblem, TypedResults.ValidationProblem, new ProblemDetails, new HttpValidationProblemDetails or a
// ProblemDetails = { initializer. Skips src/Axis.Hosting/Problems/. A file that the baseline lists, scripts/problem-types-baseline.txt,
// may still build one. The baseline may only shrink: a listed file with no hit is refused, so a file that moved leaves the list.
// Prints the lines and exits 1 when it refuses one.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const builderFolder = 'src/Axis.Hosting/Problems/'
const sourceFile = /^(src|controlplane\/src)\/.+\.cs$/
const baselineFile = 'scripts/problem-types-baseline.txt'
const hits = [
  /(?<![\w.])(?:Typed)?Results\.(?:Validation)?Problem\(/,
  /new\s+(?:HttpValidation)?ProblemDetails(?!\w)/,
  /ProblemDetails\s*=\s*\{/,
]
const guide = 'Build the answer through ProblemAnswer, see docs/reference/problem-types.md#how-the-list-stays-true.'

/**
 * Returns the messages for the source files that build a problem outside the shared builder and for the baseline entries
 * that no longer need to be listed. files is a list of { path, text }, with paths relative to the repository root and forward
 * slashes. baseline is the list of paths that may still build a problem by hand.
 */
export function findProblemBuilds(files, baseline) {
  const listed = new Set(baseline)
  const withHits = new Set()
  const found = []
  for (const file of files) {
    if (!sourceFile.test(file.path) || file.path.startsWith(builderFolder)) continue
    const lines = []
    file.text.split('\n').forEach((line, index) => {
      if (hits.some((hit) => hit.test(line))) lines.push(`${file.path}:${index + 1}: ${line.trim()}`)
    })
    if (lines.length === 0) continue
    withHits.add(file.path)
    if (!listed.has(file.path)) found.push(...lines)
  }
  if (found.length > 0) found.push(guide)
  for (const entry of baseline) {
    if (!withHits.has(entry)) {
      found.push(`${baselineFile}: ${entry} builds no problem by hand or does not exist. Remove the entry, the baseline may only shrink.`)
    }
  }
  return found
}

function main() {
  const listed = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'src/*.cs', 'controlplane/src/*.cs'],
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
  const baseline = readFileSync(path.join(scriptRoot, baselineFile), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
  const problems = findProblemBuilds(files, baseline)
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
