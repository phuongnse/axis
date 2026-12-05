// Checks that no code under src/ or controlplane/src/ builds a problem details answer outside the shared builder.
//
// Usage: node scripts/check-problem-types.mjs
//
// An answer gets its type from ProblemAnswer in src/Axis.Hosting/Problems/, see docs/reference/problem-types.md#how-the-list-stays-true.
// Refuses a line in a .cs file under src/ or controlplane/src/ that builds a problem by hand: Results.Problem, TypedResults.Problem,
// Results.ValidationProblem, TypedResults.ValidationProblem, new ProblemDetails, new HttpValidationProblemDetails or a
// ProblemDetails = { initializer. Skips src/Axis.Hosting/Problems/.
// Prints the lines and exits 1 when it refuses one.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const builderFolder = 'src/Axis.Hosting/Problems/'
const sourceFile = /^(src|controlplane\/src)\/.+\.cs$/
const hits = [
  /(?<![\w.])(?:Typed)?Results\.(?:Validation)?Problem\(/,
  /new\s+(?:HttpValidation)?ProblemDetails(?!\w)/,
  /ProblemDetails\s*=\s*\{/,
]
const guide = 'Build the answer through ProblemAnswer, see docs/reference/problem-types.md#how-the-list-stays-true.'

/**
 * Returns the messages for the source files that build a problem outside the shared builder. files is a list of
 * { path, text }, with paths relative to the repository root and forward slashes.
 */
export function findProblemBuilds(files) {
  const found = []
  for (const file of files) {
    if (!sourceFile.test(file.path) || file.path.startsWith(builderFolder)) continue
    file.text.split('\n').forEach((line, index) => {
      if (hits.some((hit) => hit.test(line))) found.push(`${file.path}:${index + 1}: ${line.trim()}`)
    })
  }
  if (found.length > 0) found.push(guide)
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
  const problems = findProblemBuilds(files)
  if (problems.length === 0) return 0
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  return 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
