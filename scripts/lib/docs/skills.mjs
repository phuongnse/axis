// Checks that Claude Code finds each project skill, see docs/writing-docs.md#structure.
//
// A skill is a folder under .agents/skills/ with a SKILL.md. Claude Code reads skills only from .claude/skills/, so each
// skill has a symlink there, named as the skill and pointing at ../../.agents/skills/<name>, and nothing else is there.
// Each SKILL.md has a name equal to its folder and a description. The links are read from the file system, not from git.
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import path from 'node:path'

const linkDocs = 'docs/writing-docs.md#structure'
const blockScalar = /^[|>][+-]?$/

/** Checks the skill links in .claude/skills/ and the frontmatter of each skill under root/.agents/skills/. */
export function checkSkills(root, report) {
  const skills = path.join(root, '.agents', 'skills')
  const links = path.join(root, '.claude', 'skills')
  const names = skillNames(skills)

  if (existsSync(links) && !lstatSync(links).isDirectory()) {
    report(links, 1, `is not a folder: Claude Code reads its skills from it, see ${linkDocs}`)
    return
  }
  for (const name of names) {
    checkLink(links, name, report)
    checkSkillFile(skills, name, report)
  }
  if (existsSync(links)) {
    for (const entry of readdirSync(links).sort()) {
      if (!names.includes(entry)) {
        report(path.join(links, entry), 1, 'is not a link to a skill under .agents/skills/: remove it, or add the skill')
      }
    }
  }
}

/** Returns the sorted names of the skill folders under skills, or none when the folder is missing. */
function skillNames(skills) {
  if (!existsSync(skills)) return []
  return readdirSync(skills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

function checkLink(links, name, report) {
  const link = path.join(links, name)
  const target = `../../.agents/skills/${name}`
  if (!hasEntry(link)) {
    report(link, 1, `is missing: link it to ${target} for Claude Code, see ${linkDocs}`)
    return
  }
  if (!lstatSync(link).isSymbolicLink()) {
    report(link, 1, `is not a symlink: replace it with a link to ${target}, see ${linkDocs}`)
    return
  }
  const actual = readlinkSync(link)
  if (actual !== target) report(link, 1, `links to ${actual}, not ${target}`)
}

/** Tells whether a path exists, without following a symlink, so a broken link counts. */
function hasEntry(file) {
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}

function checkSkillFile(skills, name, report) {
  const file = path.join(skills, name, 'SKILL.md')
  if (!existsSync(file)) {
    report(file, 1, 'is missing')
    return
  }
  const body = frontmatter(readFileSync(file, 'utf8').split(/\r?\n/))
  const keys = new Map(body.keys.map((key) => [key.name, key]))

  const nameKey = keys.get('name')
  const skillName = nameKey ? unquote(nameKey.value) : ''
  if (!skillName) report(file, 1, 'has no name in its frontmatter')
  else if (skillName !== name) report(file, 1, `has name '${skillName}', not its folder's name '${name}'`)

  const descriptionKey = keys.get('description')
  if (!descriptionKey || !hasDescription(body.lines, descriptionKey)) {
    report(file, 1, 'has no description in its frontmatter')
  }
}

/** Returns the frontmatter lines between the opening and the closing --- line, and the top-level keys in them. */
function frontmatter(allLines) {
  if (allLines[0] !== '---') return { lines: [], keys: [] }
  const end = allLines.indexOf('---', 1)
  const lines = allLines.slice(1, end < 0 ? allLines.length : end)
  const keys = []
  lines.forEach((line, index) => {
    const match = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(line)
    if (match) keys.push({ name: match[1], value: (match[2] ?? '').trim(), index })
  })
  return { lines, keys }
}

/** Tells whether a key has a value: text on its line, or indented text under it when it is empty or a block scalar. */
function hasDescription(lines, key) {
  if (key.value && !blockScalar.test(key.value)) return true
  for (let index = key.index + 1; index < lines.length; index++) {
    const line = lines[index]
    if (/^\s/.test(line) && line.trim()) return true
    if (/^\S/.test(line)) return false
  }
  return false
}

function unquote(value) {
  return value.replace(/^(['"])(.*)\1$/, '$2')
}
