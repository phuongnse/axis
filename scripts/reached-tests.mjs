// Lists the Vitest tests and Playwright specs that a change reaches, with the command that runs each group.
//
// Usage: node scripts/reached-tests.mjs [--base REF]
//
// Compares the working tree, untracked files included, with REF, else NEXKIT_BASE_SHA, else the merge base
// of HEAD with origin/main. A changed platform text key reaches every file that names it, and a changed
// module reaches every file that imports it, directly or through other modules. How it decides:
// docs/development.md#tests-a-change-reaches. Starts nothing, changes no file and exits 0 unless the base is missing.
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedPaths } from './lib/affected.mjs'
import { readSpecs } from './lib/e2e-shard.mjs'
import { readFiles } from './lib/test-shard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const textsPattern = /^src\/Axis\.Presentation\/Texts\/[^/]+\.json$/
const extensions = ['.ts', '.tsx', '.js', '.mjs']
const sourcePatterns = ['web/**/*.{ts,tsx,js,mjs}', 'tests/e2e/**/*.{ts,mjs}']
const skippedFolders = new Set(['node_modules', 'dist', 'build', 'coverage', 'test-results', 'playwright-report'])

const git = (cwd, args) => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 })
  } catch {
    return undefined
  }
}

/** The commit to compare with: the first of `--base`, NEXKIT_BASE_SHA and the merge base with origin/main that git knows. */
export function resolveBase(cwd, args, env = process.env) {
  const flag = args.indexOf('--base')
  const given = flag >= 0 ? args[flag + 1] : undefined
  const candidates = [given, env.NEXKIT_BASE_SHA, () => git(cwd, ['merge-base', 'HEAD', 'origin/main'])?.trim()]
  for (const candidate of candidates) {
    const ref = typeof candidate === 'function' ? candidate() : candidate
    if (ref && git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) return ref
  }
  return undefined
}

function readJson(text) {
  if (text === undefined) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

/** The keys added, removed or reworded in the changed text resources. */
export function changedTextKeys(cwd, base, paths) {
  const keys = new Set()
  for (const changed of paths.filter((filePath) => textsPattern.test(filePath))) {
    const before = readJson(git(cwd, ['show', `${base}:./${changed}`]))
    let after
    try {
      after = readJson(readFileSync(path.join(cwd, changed), 'utf8'))
    } catch {
      after = {}
    }
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[key] !== after[key]) keys.add(key)
    }
  }
  return keys
}

/** The source files of the SPA and the browser tests, as paths relative to cwd. */
function sourceFiles(cwd) {
  return sourcePatterns
    .flatMap((pattern) =>
      globSync(pattern, { cwd, exclude: (name) => skippedFolders.has(String(name?.name ?? name)) }),
    )
    .map((filePath) => filePath.split(path.sep).join('/'))
    .filter((filePath) => !filePath.split('/').some((part) => skippedFolders.has(part)))
    .sort()
}

const specifierPattern =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\bvi\.(?:mock|doMock)\(\s*|\brequire\(\s*)(['"])(\.{1,2}\/[^'"\n]*|\.{1,2})\1/g
const literalPattern = /(['"`])([^'"`\n\\]+)\1/g

function resolveSpecifier(from, specifier, known) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
  const candidates = [base, ...extensions.map((ext) => base + ext), ...extensions.map((ext) => `${base}/index${ext}`)]
  return candidates.find((candidate) => known.has(candidate))
}

/** The paths of the Vitest tests, E2E specs and UI specs that the change since base reaches, each sorted. */
export function reachedTests({ root: cwd = root, base }) {
  const paths = changedPaths(base, cwd)
  const keys = changedTextKeys(cwd, base, paths)
  const files = sourceFiles(cwd)
  const known = new Set(files)

  const importers = new Map()
  const seeds = new Set(paths.filter((filePath) => known.has(filePath)))
  for (const file of files) {
    const source = readFileSync(path.join(cwd, file), 'utf8')
    for (const [, , specifier] of source.matchAll(specifierPattern)) {
      const target = resolveSpecifier(file, specifier, known)
      if (!target) continue
      if (!importers.has(target)) importers.set(target, new Set())
      importers.get(target).add(file)
    }
    if (keys.size > 0) {
      for (const [, , literal] of source.matchAll(literalPattern)) {
        if (keys.has(literal)) seeds.add(file)
      }
    }
  }

  const reached = new Set(seeds)
  const queue = [...seeds]
  while (queue.length > 0) {
    for (const importer of importers.get(queue.shift()) ?? []) {
      if (!reached.has(importer)) {
        reached.add(importer)
        queue.push(importer)
      }
    }
  }

  const vitest = readFiles(path.join(cwd, 'web'), {}).map((file) => `web/${file.path}`)
  const playwright = readSpecs(path.join(cwd, 'tests/e2e'), {}).map((spec) => `tests/e2e/${spec.path}`)
  const ui = files.filter((file) => /^tests\/e2e\/ui\/[^/]+\.spec\.ts$/.test(file))
  const pick = (list) => list.filter((file) => reached.has(file)).sort()
  return {
    vitest: pick(vitest).map((file) => file.slice('web/'.length)),
    playwright: pick(playwright),
    ui: pick(ui),
  }
}

/** The text to print: one line of command for each group that holds a test, or a line that says none does. */
export function formatCommands({ vitest, playwright, ui }) {
  const lines = []
  if (vitest.length > 0) lines.push('Vitest:', `  npm test --prefix web -- ${vitest.join(' ')}`)
  if (playwright.length > 0) lines.push('Playwright:', `  scripts/e2e.sh ${playwright.join(' ')}`)
  if (ui.length > 0) lines.push('UI:', `  scripts/ui.sh ${ui.join(' ')}`)
  return lines.length > 0 ? lines.join('\n') : 'No Vitest test or Playwright spec reaches this change.'
}

/** Runs the command line and returns the exit code. */
export function main(args, env = process.env, cwd = root) {
  const base = resolveBase(cwd, args, env)
  if (!base) {
    console.error('No base commit: pass --base <ref>.')
    return 2
  }
  console.log(formatCommands(reachedTests({ root: cwd, base })))
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The repository that holds the working directory, so the script serves any checkout it is run in.
  const top = git(process.cwd(), ['rev-parse', '--show-toplevel'])?.trim()
  process.exitCode = main(process.argv.slice(2), process.env, top || root)
}
