import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { designTokensFor } from './designTokens'
import { platformCatalog, text } from '../test/texts'
import { TextProvider } from './TextProvider'
import { ValueTable } from './ValueTable'
import { JsonNumber, namedValues, valueRows } from './valueRows'

function renderTable(value: unknown) {
  return render(
    <TextProvider catalogs={[platformCatalog]} development={false}>
      <ValueTable value={value} testId="values" />
    </TextProvider>,
  )
}

const { colour } = designTokensFor('light')
const emptyStyle = { fontStyle: 'italic', color: colour.textMuted }

describe('valueRows', () => {
  it('names a member of an object by its key and a member of a list by its index, and gives a nested value a row', () => {
    const names = valueRows({ number: 7, lines: [{ description: 'Paper' }] }).map((row) => row.name)

    expect(names).toEqual(['number', 'lines', 'lines[0]', 'lines[0].description'])
  })

  it('names the members of a list at the root by their index', () => {
    expect(valueRows(['a', 'b']).map((row) => row.name)).toEqual(['[0]', '[1]'])
  })

  it('gives a null value the empty text of a row, not a word', () => {
    expect(valueRows({ a: null })).toEqual([{ id: 0, name: 'a', text: '' }])
  })

  it('shows a number by the digits it was written with', () => {
    expect(valueRows({ big: new JsonNumber('12345678901234567890') })[0].text).toBe('12345678901234567890')
  })
})

describe('ValueTable', () => {
  it('draws no header row', () => {
    const { container } = renderTable({ name: 'Paper' })

    expect(container.querySelector('thead')).toBeNull()
    expect(screen.queryByRole('columnheader')).not.toBeInTheDocument()
  })

  it('gives each name 5 of 12 columns in the muted text colour and each value 7', () => {
    renderTable({ name: 'Paper' })

    expect(screen.getByRole('cell', { name: 'name' })).toHaveStyle({
      width: `${(5 / 12) * 100}%`,
      color: colour.textMuted,
    })
    expect(screen.getByRole('cell', { name: 'Paper' })).toHaveStyle({ width: `${(7 / 12) * 100}%` })
  })

  it('draws a nested value as a row named by its path', () => {
    renderTable({ lines: [{ description: 'Paper' }] })

    const row = screen.getByRole('cell', { name: 'lines[0].description' }).closest('tr') as HTMLElement
    expect(within(row).getByRole('cell', { name: 'Paper' })).toBeInTheDocument()
  })

  it('draws Empty, a count of fields or items and Hidden for a secret in the empty value style', () => {
    renderTable({ object: {}, list: [], secret: '[secret]', pair: { a: 1, b: 2 }, three: [1, 2, 3] })

    const words = [
      text('shell.value.hidden'),
      text('shell.value.fields', { count: 2 }),
      text('shell.value.items', { count: 3 }),
    ]
    for (const word of words) {
      expect(screen.getByText(word)).toHaveStyle(emptyStyle)
    }
    expect(screen.getAllByText(text('shell.value.empty'))).toHaveLength(2)
    for (const word of screen.getAllByText(text('shell.value.empty'))) {
      expect(word).toHaveStyle(emptyStyle)
    }
  })

  it('draws a null value and empty text as the muted dash, never the word null', () => {
    renderTable({ none: null, blank: '' })

    for (const name of ['none', 'blank']) {
      const row = screen.getByRole('cell', { name }).closest('tr') as HTMLElement
      const value = within(row).getAllByRole('cell')[1]
      expect(within(value).getByText('—')).toHaveStyle(emptyStyle)
    }
    expect(screen.queryByText('null')).not.toBeInTheDocument()
  })

  it('reads one field or one item in the singular', () => {
    renderTable({ one: { a: 1 }, list: [1] })

    expect(screen.getByText(text('shell.value.field'))).toBeInTheDocument()
    expect(screen.getByText(text('shell.value.item'))).toBeInTheDocument()
  })

  it('draws a typed value as written, not in the empty value style', () => {
    renderTable({ done: false, count: 3, note: 'Paper' })

    for (const shown of ['false', '3', 'Paper']) {
      expect(screen.getByText(shown)).not.toHaveStyle({ fontStyle: 'italic' })
    }
  })
})

describe('namedValues', () => {
  it("reads a value the API marks hidden as the word Hidden, whatever came in the value's place", () => {
    renderTable(
      namedValues([
        { name: 'title', value: 'Laptops', hidden: false },
        { name: 'budget', value: 'secret figure', hidden: true },
      ]),
    )

    expect(screen.getByRole('cell', { name: 'Laptops' })).toBeInTheDocument()
    const row = screen.getByRole('cell', { name: 'budget' }).closest('tr')!
    expect(within(row).getByText(text('shell.value.hidden'))).toHaveStyle(emptyStyle)
    expect(screen.queryByText('secret figure')).not.toBeInTheDocument()
  })
})
