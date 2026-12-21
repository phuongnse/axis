// Holds the states table of docs/reference/ai-authoring-in-studio.md#the-states to authoringRequestStates, the map of each state to its word and tone.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tablesIn } from '../test/docTables'
import { text, type TextKey } from '../test/texts'
import { authoringRequestStates } from './authoringRequestStates'

// Vitest runs from the web folder, as `npm test --prefix web` does.
const doc = readFileSync(join(process.cwd(), '../docs/reference/ai-authoring-in-studio.md'), 'utf8')
const tables = tablesIn(doc, /^\|\s*State\s*\|\s*Word\s*\|\s*Tone\s*\|/)

// One entry for each state: the state, its English word and its tone. A row that names several states gives one entry for each.
const documented = tables.flatMap((rows) =>
  rows.flatMap((row) => {
    const [states, word, tone] = row
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    return [...states.matchAll(/`([^`]+)`/g)].map((state) => `${state[1]}: ${word}, ${tone.replaceAll('`', '')}`)
  }),
)

const coded = Object.entries(authoringRequestStates).map(
  ([state, { word, tone }]) => `${state}: ${text(word as TextKey)}, ${tone}`,
)

describe('the states table of the AI authoring doc', () => {
  it('finds one table with the State, Word and Tone header, and the table has rows', () => {
    expect(tables).toHaveLength(1)
    expect(tables[0]?.length).toBeGreaterThan(0)
  })

  it('lists each state of the code in the doc, with its word and tone', () => {
    expect(coded.filter((entry) => !documented.includes(entry))).toEqual([])
  })

  it('lists each state of the doc in the code, with its word and tone', () => {
    expect(documented.filter((entry) => !coded.includes(entry))).toEqual([])
  })
})
