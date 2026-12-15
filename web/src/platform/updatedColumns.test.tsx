import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text, type TextKey } from '../test/texts'
import type { AxisColumn } from './AxisTable'
import { TextProvider } from './TextProvider'
import { updatedColumns, type UpdatedActor, type UpdatedColumnsOptions } from './updatedColumns'

type Row = { at: string | null; by: UpdatedActor }

const t = (key: string) => text(key as TextKey)
const when = '2026-12-10T10:00:00Z'

function columnsFor(options: Partial<UpdatedColumnsOptions<Row>> = {}): AxisColumn<Row>[] {
  return updatedColumns<Row>(t, { updatedAt: (row) => row.at, updatedBy: (row) => row.by, ...options })
}

function column(columns: AxisColumn<Row>[], key: string): AxisColumn<Row> {
  const found = columns.find((candidate) => candidate.key === key)
  if (found === undefined) {
    throw new Error(`No column ${key}`)
  }
  return found
}

function stubMe(body: object) {
  const fetchMock = vi.fn(
    async (_input: string) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Renders one cell of a column the way AxisTable draws it, inside the router and the text provider. */
function renderCell(cell: AxisColumn<Row>, row: Row) {
  return render(
    <MemoryRouter>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <div data-testid="cell">{cell.render?.(undefined, row, 0)}</div>
      </TextProvider>
    </MemoryRouter>,
  )
}

describe('updatedColumns', () => {
  it('shows a person with a name through PersonName, with (you) after the signed-in person', async () => {
    stubMe({ id: 'u1', displayName: 'Ann', roles: [], users: true })
    renderCell(column(columnsFor(), 'updatedBy'), { at: when, by: { id: 'u1', name: 'Ann' } })

    expect(await screen.findByText(text('shell.person.you'))).toBeInTheDocument()
    expect(screen.getByTestId('cell')).toHaveTextContent(`Ann ${text('shell.person.you')}`)
    expect(screen.getByRole('link', { name: 'Ann' })).toHaveAttribute('href', '/users/u1')
  })

  it('shows another person by name, linked to their page for a reader who may administer users', async () => {
    stubMe({ id: 'u1', displayName: 'Ann', roles: [], users: true })
    renderCell(column(columnsFor(), 'updatedBy'), { at: when, by: { id: 'u2', name: 'Bob' } })

    expect(await screen.findByRole('link', { name: 'Bob' })).toHaveAttribute('href', '/users/u2')
    expect(screen.queryByText(text('shell.person.you'))).not.toBeInTheDocument()
  })

  it('shows the id as plain text, with no link, for a person with no name', () => {
    renderCell(column(columnsFor(), 'updatedBy'), { at: when, by: { id: 'u3', name: null } })

    expect(screen.getByTestId('cell')).toHaveTextContent(/^u3$/)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows a bare text as it is, and system as System', () => {
    const cells = columnsFor()
    const { unmount } = renderCell(column(cells, 'updatedBy'), { at: when, by: 'Nightly import' })
    expect(screen.getByTestId('cell')).toHaveTextContent(/^Nightly import$/)
    unmount()

    renderCell(column(cells, 'updatedBy'), { at: when, by: 'system' })
    expect(screen.getByTestId('cell')).toHaveTextContent(/^System$/)
  })

  it('shows the muted dash for an empty actor and for an empty Updated', () => {
    const cells = columnsFor()
    const { unmount } = renderCell(column(cells, 'updatedBy'), { at: when, by: null })
    expect(screen.getByTestId('cell')).toHaveTextContent(/^—$/)
    unmount()

    renderCell(column(cells, 'updatedAt'), { at: null, by: null })
    expect(screen.getByTestId('cell')).toHaveTextContent(/^—$/)
  })

  it('shows Updated through EventTime, as a time element with the exact instant', () => {
    renderCell(column(columnsFor(), 'updatedAt'), { at: when, by: null })

    expect(screen.getByTestId('cell').querySelector('time')?.getAttribute('datetime')).toBe(when)
  })

  it('shows the actor as plain words with plainActor, never mounting PersonName or calling /api/me', () => {
    const fetchMock = stubMe({ id: 'u1', displayName: 'Ann', roles: [], users: true })
    renderCell(column(columnsFor({ plainActor: true }), 'updatedBy'), { at: when, by: { id: 'u1', name: 'Ann' } })

    expect(screen.getByTestId('cell')).toHaveTextContent(/^Ann$/)
    expect(screen.queryByText(text('shell.person.you'))).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/me')).toHaveLength(0)
  })

  it('shows Updated alone when no updatedBy is given', () => {
    const cells = columnsFor({ updatedBy: undefined })

    expect(cells.map((cell) => cell.key)).toEqual(['updatedAt'])
    expect(cells[0]).toMatchObject({ kind: 'fixed', priority: 'low', title: text('shell.table.updated') })
  })

  it('uses the given keys', () => {
    const cells = columnsFor({ keys: { updatedAt: 'changed', updatedBy: 'changedBy' } })

    expect(cells.map((cell) => cell.key)).toEqual(['changed', 'changedBy'])
  })

  it('gives both columns low priority and no sort or filter without viewControls', () => {
    const cells = columnsFor()

    expect(cells.map((cell) => cell.priority)).toEqual(['low', 'low'])
    for (const cell of cells) {
      expect(cell).not.toHaveProperty('sorter')
      expect(cell).not.toHaveProperty('sortValue')
      expect(cell).not.toHaveProperty('filter')
      expect(cell).not.toHaveProperty('searchText')
    }
  })

  it('sorts and filters Updated as a date and Updated by as text with viewControls', () => {
    const cells = columnsFor({ viewControls: true })
    const updated = column(cells, 'updatedAt')
    const updatedBy = column(cells, 'updatedBy')

    expect(updated).toMatchObject({ sorter: true, filter: { kind: 'date' } })
    expect(updated.sortValue?.({ at: when, by: null })).toBe(when)
    expect(updated.filter?.value?.({ at: when, by: null })).toBe(when)
    expect(updatedBy).toMatchObject({ sorter: true, filter: { kind: 'text' } })
  })

  it('searches, sorts and filters Updated by by the words it shows', () => {
    const updatedBy = column(columnsFor({ viewControls: true }), 'updatedBy')
    const person: Row = { at: when, by: { id: 'u2', name: 'Bob' } }
    const unnamed: Row = { at: when, by: { id: 'u3', name: null } }

    expect(updatedBy.searchText?.(person)).toBe('Bob')
    expect(updatedBy.sortValue?.(person)).toBe('Bob')
    expect(updatedBy.filter?.value?.(person)).toBe('Bob')
    expect(updatedBy.sortValue?.(unnamed)).toBe('u3')
    expect(updatedBy.sortValue?.({ at: when, by: 'system' })).toBe(text('shell.table.system'))
    expect(updatedBy.sortValue?.({ at: when, by: null })).toBeNull()
    expect(updatedBy.searchText?.({ at: when, by: null })).toBe('')
  })

  it('keeps Updated by in plain words with plainActor when viewControls is on', () => {
    const updatedBy = column(columnsFor({ viewControls: true, plainActor: true }), 'updatedBy')

    expect(updatedBy.searchText?.({ at: when, by: { id: 'u2', name: 'Bob' } })).toBe('Bob')
  })
})
