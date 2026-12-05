import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { checkSkills } from './skills.mjs'
import { useTempRoot } from './testing.mjs'

const fixture = useTempRoot()
const { write } = fixture
const messages = () => fixture.messages(checkSkills)

const linkDocs = 'docs/writing-docs.md#structure'
const target = (name) => `../../.agents/skills/${name}`
const link = (name, to = target(name)) => {
  mkdirSync(path.join(fixture.root(), '.claude/skills'), { recursive: true })
  symlinkSync(to, path.join(fixture.root(), '.claude/skills', name))
}
const relink = (name, to) => {
  unlinkSync(path.join(fixture.root(), '.claude/skills', name))
  link(name, to)
}
const skill = (name, frontmatter = `name: ${name}\ndescription: Runbook for one job. Use when asked. Not for pipelines.`) => {
  write(`.agents/skills/${name}/SKILL.md`, `---\n${frontmatter}\n---\n\n# ${name}\n`)
  link(name)
}

describe('skill links', () => {
  beforeEach(() => {
    skill('axis-one')
    skill('axis-two')
  })

  test('passes a tree where each skill has its link and nothing else is there', () => {
    assert.deepEqual(messages(), [])
  })

  test('reports a skill with no link, named by its path', () => {
    write('.agents/skills/axis-three/SKILL.md', '---\nname: axis-three\ndescription: A skill.\n---\n')

    assert.deepEqual(messages(), [
      `.claude/skills/axis-three:1: is missing: link it to ../../.agents/skills/axis-three for Claude Code, see ${linkDocs}`,
    ])
  })

  test('reports a link that points at another skill', () => {
    relink('axis-one', target('axis-two'))

    assert.deepEqual(messages(), [
      '.claude/skills/axis-one:1: links to ../../.agents/skills/axis-two, not ../../.agents/skills/axis-one',
    ])
  })

  test('reports a link with an absolute target', () => {
    const absolute = path.join(fixture.root(), '.agents/skills/axis-one')
    relink('axis-one', absolute)

    assert.deepEqual(messages(), [
      `.claude/skills/axis-one:1: links to ${absolute}, not ../../.agents/skills/axis-one`,
    ])
  })

  test('reports a real folder in .claude/skills/ named like a skill', () => {
    unlinkSync(path.join(fixture.root(), '.claude/skills/axis-one'))
    write('.claude/skills/axis-one/notes.md', 'Not a link.\n')

    assert.deepEqual(messages(), [
      `.claude/skills/axis-one:1: is not a symlink: replace it with a link to ../../.agents/skills/axis-one, see ${linkDocs}`,
    ])
  })

  test('reports a stray file in .claude/skills/', () => {
    write('.claude/skills/notes.md', 'Notes.\n')

    assert.deepEqual(messages(), [
      '.claude/skills/notes.md:1: is not a link to a skill under .agents/skills/: remove it, or add the skill',
    ])
  })

  test('reports a stray link to a folder that is not a skill', () => {
    link('gone')

    assert.deepEqual(messages(), [
      '.claude/skills/gone:1: is not a link to a skill under .agents/skills/: remove it, or add the skill',
    ])
  })

})

describe('.claude/skills that is not a folder', () => {
  test('reports it once, with no message for each skill', () => {
    write('.agents/skills/axis-one/SKILL.md', '---\nname: axis-one\ndescription: A skill.\n---\n')
    write('.claude/skills', 'Not a folder.\n')

    assert.deepEqual(messages(), [
      `.claude/skills:1: is not a folder: Claude Code reads its skills from it, see ${linkDocs}`,
    ])
  })
})

describe('SKILL.md frontmatter', () => {
  test('passes a skill whose name is its folder and whose description is a block scalar', () => {
    skill('axis-one', 'name: "axis-one"\ndescription: >\n  Runbook for one job.\n  Use when asked.')

    assert.deepEqual(messages(), [])
  })

  test('passes a description written on the lines under its key', () => {
    skill('axis-one', 'name: axis-one\ndescription:\n  Runbook for one job. Use when asked.')

    assert.deepEqual(messages(), [])
  })

  test('reports a skill with no SKILL.md', () => {
    mkdirSync(path.join(fixture.root(), '.agents/skills/axis-one'), { recursive: true })
    link('axis-one')

    assert.deepEqual(messages(), ['.agents/skills/axis-one/SKILL.md:1: is missing'])
  })

  test('reports a name that differs from its folder', () => {
    skill('axis-one', 'name: axis-other\ndescription: A skill.')

    assert.deepEqual(messages(), [
      ".agents/skills/axis-one/SKILL.md:1: has name 'axis-other', not its folder's name 'axis-one'",
    ])
  })

  test('reports a skill with no name', () => {
    skill('axis-one', 'description: A skill.')

    assert.deepEqual(messages(), ['.agents/skills/axis-one/SKILL.md:1: has no name in its frontmatter'])
  })

  test('reports a skill with no description', () => {
    skill('axis-one', 'name: axis-one')

    assert.deepEqual(messages(), ['.agents/skills/axis-one/SKILL.md:1: has no description in its frontmatter'])
  })

  test('reports a block scalar description with no text under it', () => {
    skill('axis-one', 'name: axis-one\ndescription: >\nnext: value')

    assert.deepEqual(messages(), ['.agents/skills/axis-one/SKILL.md:1: has no description in its frontmatter'])
  })
})
