// Checks the structure of the docs, so that they stay small, indexed and free of conflicts.
//
// Usage: node scripts/check-docs.mjs [--root DIR]
//
// The rules live in scripts/lib/docs/, one module for each, with a test of its own.
//
// Prints one line per problem on stderr as file:line and exits 1 when there is any.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkAgents } from './lib/docs/agents.mjs'
import { checkAsvs } from './lib/docs/asvs.mjs'
import { checkCapabilities } from './lib/docs/capabilities.mjs'
import { checkDecisions } from './lib/docs/decisions.mjs'
import { checkCodeReferences } from './lib/docs/code-references.mjs'
import { checkDevelopmentUsers } from './lib/docs/development-users.mjs'
import { checkDocsMap } from './lib/docs/docs-map.mjs'
import { gitBaseWordCount, relativePath } from './lib/docs/helpers.mjs'
import { checkPlannedMarkers } from './lib/docs/planned-markers.mjs'
import { checkRepositoryLayout } from './lib/docs/repository-layout.mjs'
import { checkSizes } from './lib/docs/sizes.mjs'
import { checkSkills } from './lib/docs/skills.mjs'
import { checkStudioSpecFolders } from './lib/docs/studio-spec-folders.mjs'
import { checkThreatTables } from './lib/docs/threat-tables.mjs'

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const rules = [
  checkSizes,
  checkSkills,
  checkAgents,
  checkDocsMap,
  checkAsvs,
  checkThreatTables,
  checkDevelopmentUsers,
  checkStudioSpecFolders,
  checkRepositoryLayout,
  checkPlannedMarkers,
  checkCapabilities,
  checkDecisions,
  checkCodeReferences,
]

/** Checks the docs under root and returns the problems as { file, line, message }. */
export function checkDocs(root, options = {}) {
  const problems = []
  const report = (file, line, message) => problems.push({ file: relativePath(root, file), line, message })
  for (const rule of rules) rule(root, report, options)
  return problems
}

function main(args) {
  const rootIndex = args.indexOf('--root')
  const root = rootIndex >= 0 ? path.resolve(args[rootIndex + 1]) : scriptRoot
  const baseWordCount = gitBaseWordCount(root)
  const problems = checkDocs(root, { baseWordCount }).sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
  )
  for (const { file, line, message } of problems) process.stderr.write(`${file}:${line}: ${message}\n`)
  if (problems.length > 0) return 1
  console.log('The docs map, the decisions index, the planned markers and where they sit, the homes of the capability map, the ASVS tables, the threat model tables, the development users, the Studio spec folders table, the repository layout tree, the decisions, sections and milestones the code cites and the doc sizes, the skill word limit, the skill links in .claude/skills and the name and description of each SKILL.md, the AGENTS.md word limits and the scripts it names are in order.')
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
