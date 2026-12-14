import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Button } from 'antd'
import { useState, type HTMLAttributes } from 'react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buttonVariant,
  chooseOption,
  compactGroups,
  dialogFooter,
  emptyImage,
  emptyState,
  isDangerItem,
  optionTexts,
  pager,
  searchRoot,
  tableScroller,
  tableWrapper,
  tabTo,
} from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { dialog } from '../test/tableFilter'
import { AxisTable, RowActions, type AxisColumn, type AxisTableProps, type AxisTableToolbar } from './AxisTable'
import { breakpointTokens, designTokensFor } from './designTokens'
import type { AxisAction } from './menuActions'
import { TextProvider } from './TextProvider'
import { platformCatalog, text, textPattern } from '../test/texts'
import type { TableQuery } from './tableQuery'
import { ThemeModeProvider } from './theme'
import { stubWindowWidth } from '../test/windowWidth'
import { useTableView } from './useTableView'

interface Row {
  id: string
  name: string | null
  amount: number | null
  group?: boolean
  note?: string
}

const site = {
  'row.archive': 'Archive',
  'row.delete': 'Erase',
  'row.open': 'Unfold',
  'row.close': 'Collapse',
  'row.revoke': 'Withdraw',
  'row.up': 'Shift up',
  'row.down': 'Shift down',
  'row.end': 'Finish',
}
const catalogs = [{ texts: site, fallbackTexts: site }, platformCatalog]

const rows: Row[] = [
  { id: '1', name: 'Buy paper', amount: 12 },
  { id: '2', name: null, amount: null },
]

const nameColumn: AxisColumn<Row> = { key: 'name', title: 'Headline', dataIndex: 'name', kind: 'freeText' }
const noteColumn: AxisColumn<Row> = { key: 'note', title: 'Comment', dataIndex: 'name', kind: 'freeText' }
const amountColumn: AxisColumn<Row> = { key: 'amount', title: 'Amount', dataIndex: 'amount', kind: 'fixed' }

/** The table inside its router and texts, so a rerender with it keeps the table that is drawn. */
function tableElement(props: Partial<AxisTableProps<Row>> = {}, address = '/') {
  return (
    <MemoryRouter initialEntries={[address]}>
      <TextProvider catalogs={catalogs} development={false}>
        <AxisTable<Row>
          columns={[nameColumn, amountColumn]}
          rowKey={(row) => row.id}
          dataSource={rows}
          loading={false}
          emptyText="Nothing here"
          pagination={{ current: 1, pageSize: 20, total: rows.length, pageSizeOptions: [10, 20] }}
          toolbar={{}}
          {...props}
        />
      </TextProvider>
      <AddressProbe />
    </MemoryRouter>
  )
}

function renderTable(props: Partial<AxisTableProps<Row>> = {}, address = '/') {
  return render(tableElement(props, address))
}

/** Shows the address the router is at, for the tests of a link that the router opens. */
function AddressProbe() {
  const { pathname, search } = useLocation()
  return <output data-testid="address">{`${pathname}${search}`}</output>
}

const deleteAction: AxisAction = {
  key: 'delete',
  labelKey: 'row.delete',
  meaning: 'remove',
  destructive: true,
  onClick: vi.fn(),
}
const openAction: AxisAction = { key: 'open', labelKey: 'row.open', onClick: vi.fn() }
const closeAction: AxisAction = { key: 'close', labelKey: 'row.close', onClick: vi.fn() }
const removeAction: AxisAction = { key: 'remove', labelKey: 'row.delete', meaning: 'remove', onClick: vi.fn() }
const upAction: AxisAction = { key: 'up', labelKey: 'row.up', meaning: 'moveUp', onClick: vi.fn() }
const downAction: AxisAction = { key: 'down', labelKey: 'row.down', meaning: 'moveDown', onClick: vi.fn() }
const endAction: AxisAction = { key: 'end', labelKey: 'row.end', meaning: 'end', onClick: vi.fn() }

/** Draws one list row's actions outside a table, as a list that is not a table does. */
function renderRowActions(actions: AxisAction[], fold?: boolean) {
  return render(
    <TextProvider catalogs={catalogs} development={false}>
      <RowActions actions={actions} fold={fold} />
    </TextProvider>,
  )
}

describe('AxisTable', () => {
  it('keeps its column headers and draws the empty state in its body, with the line in the muted text colour', () => {
    const { container } = renderTable({ dataSource: [], pagination: false })

    expect(screen.getByRole('columnheader', { name: 'Headline' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Amount' })).toBeInTheDocument()
    expect(emptyImage(container.querySelector('tbody')!)).not.toBeNull()
    expect(screen.getByText('Nothing here')).toHaveStyle({ color: designTokensFor('light').colour.textMuted })
  })

  it('draws "No data yet." when the table names no empty text', () => {
    renderTable({ dataSource: [], pagination: false, emptyText: undefined })

    expect(screen.getByText(text('shell.empty.noData'))).toHaveStyle({
      color: designTokensFor('light').colour.textMuted,
    })
  })

  describe('columns', () => {
    it('fits a fixed column to its content without wrapping', () => {
      renderTable()

      for (const cell of [
        screen.getByRole('columnheader', { name: 'Amount' }),
        screen.getByRole('cell', { name: '12' }),
      ]) {
        expect(cell).toHaveStyle({ width: '1%', whiteSpace: 'nowrap' })
      }
    })

    it('shares the width between free-text columns in equal parts and wraps their text at the column edge', () => {
      renderTable({ columns: [nameColumn, noteColumn, amountColumn] })

      expect(screen.getByRole('columnheader', { name: 'Headline' })).toHaveStyle({ width: '50%' })
      expect(screen.getByRole('columnheader', { name: 'Comment' })).toHaveStyle({ width: '50%' })
      const cell = screen.getAllByRole('cell', { name: 'Buy paper' })[0]
      const content = cell.firstElementChild as HTMLElement
      expect(content).toHaveStyle({ whiteSpace: 'normal', overflowWrap: 'anywhere' })
      expect(content.style.maxWidth).toBe('')
    })

    it('gives no column the rest alone when no column is free text, as a table with no width yet shares nothing', () => {
      renderTable({
        columns: [
          { ...amountColumn, key: 'first' },
          { ...amountColumn, key: 'last', title: 'Last' },
        ],
      })

      expect(screen.getByRole('columnheader', { name: 'Last' })).toHaveStyle({ width: '1%' })
      expect(screen.getAllByRole('columnheader', { name: 'Amount' })[0]).toHaveStyle({ width: '1%' })
    })

    it('keeps the styles a column sets for its cells', () => {
      renderTable({
        columns: [nameColumn, { ...amountColumn, onCell: () => ({ style: { fontVariantNumeric: 'tabular-nums' } }) }],
      })

      expect(screen.getByRole('cell', { name: '12' })).toHaveStyle({
        width: '1%',
        fontVariantNumeric: 'tabular-nums',
      })
    })

    it('shows the em dash for an empty cell, and nothing in a blank row', () => {
      renderTable({
        dataSource: [rows[1], { id: '3', name: null, amount: null, group: true }],
        blankRow: (row) => row.group === true,
      })

      expect(screen.getAllByText('—')).toHaveLength(2)
      const [, , groupRow] = screen.getAllByRole('row')
      expect(within(groupRow).queryByText('—')).not.toBeInTheDocument()
    })

    it('shows the em dash when a render gives nothing', () => {
      renderTable({ columns: [{ ...nameColumn, render: () => null }] })

      expect(screen.getAllByText('—')).toHaveLength(2)
    })
  })

  describe('details', () => {
    const detailed = [
      { id: '1', name: 'Buy paper', amount: 12 },
      { id: '2', name: 'Buy ink', amount: 8 },
      { id: '3', name: 'Nothing more', amount: 1 },
    ]
    const details = (row: Row) => (row.id === '3' ? null : <span>{`More about ${row.name}`}</span>)

    it("opens and closes a row's details from the fold in its first cell, and leaves the other rows closed", async () => {
      renderTable({ dataSource: detailed, details })

      expect(screen.queryByText('More about Buy paper')).not.toBeInTheDocument()
      const [first] = screen.getAllByRole('button', { name: text('shell.table.showDetails') })
      expect(first).toHaveAttribute('aria-expanded', 'false')
      expect(within(first.closest('td')!).getByText('Buy paper')).toBeVisible()

      await userEvent.click(first)

      expect(screen.getByText('More about Buy paper')).toBeVisible()
      expect(screen.queryByText('More about Buy ink')).not.toBeInTheDocument()
      const open = screen.getByRole('button', { name: text('shell.table.hideDetails') })
      expect(open).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getAllByRole('button', { name: text('shell.table.showDetails') })).toHaveLength(1)

      await userEvent.click(open)

      expect(screen.queryByText('More about Buy paper')).not.toBeVisible()
      expect(screen.getAllByRole('button', { name: text('shell.table.showDetails') })).toHaveLength(2)
    })

    it('draws no fold, and no column for it, in a row whose details are null', () => {
      renderTable({ dataSource: detailed, details })

      expect(screen.getAllByRole('button', { name: text('shell.table.showDetails') })).toHaveLength(2)
      expect(screen.getAllByRole('columnheader')).toHaveLength(2)
      const row = screen.getByRole('cell', { name: 'Nothing more' }).closest('tr')!
      expect(within(row).queryByRole('button')).not.toBeInTheDocument()
    })

    it('gives the first column its normal padding when no row folds open to details', () => {
      renderTable({ dataSource: detailed, details: () => null })

      expect(screen.getByRole('columnheader', { name: 'Headline' }).style.paddingInlineStart).toBe('')
      expect(screen.getByRole('cell', { name: 'Buy paper' }).style.paddingInlineStart).toBe('')
    })

    it('keeps the fold room on every row when one row folds open to details', () => {
      const onlyFirst = (row: Row) => (row.id === '1' ? <span>{`More about ${row.name}`}</span> : null)
      renderTable({ dataSource: detailed, details: onlyFirst })
      const start = (name: string) => parseFloat(screen.getByRole('cell', { name }).style.paddingInlineStart)

      const { size, spacing } = designTokensFor('light')
      const room = spacing.lg + size.smallControl + spacing.xs
      expect(start('Buy paper')).toBe(room)
      expect(start('Buy ink')).toBe(room)
      expect(parseFloat(screen.getByRole('columnheader', { name: 'Headline' }).style.paddingInlineStart)).toBe(room)
    })

    it('keeps the fold room with foldRoom when no row folds, so the words start where a folding table starts', () => {
      renderTable({ dataSource: detailed, details: () => null, foldRoom: true })
      const start = (name: string) => parseFloat(screen.getByRole('cell', { name }).style.paddingInlineStart)

      const { size, spacing } = designTokensFor('light')
      const room = spacing.lg + size.smallControl + spacing.xs
      expect(start('Buy paper')).toBe(room)
      expect(parseFloat(screen.getByRole('columnheader', { name: 'Headline' }).style.paddingInlineStart)).toBe(room)
      expect(screen.queryByRole('button', { name: text('shell.table.showDetails') })).not.toBeInTheDocument()
    })

    it('opens the rows openAtFirst picks on the first draw, leaves the others closed, and lets a person close one', async () => {
      renderTable({ dataSource: detailed, details, openAtFirst: (row) => row.id === '1' })
      const rowOf = (name: string) => screen.getByText(name).closest('tr')!

      expect(screen.getByText('More about Buy paper')).toBeVisible()
      expect(screen.queryByText('More about Buy ink')).not.toBeInTheDocument()
      expect(within(rowOf('Nothing more')).queryByRole('button')).not.toBeInTheDocument()

      await userEvent.click(within(rowOf('Buy paper')).getByRole('button', { name: text('shell.table.hideDetails') }))

      expect(screen.queryByText('More about Buy paper')).not.toBeVisible()
      expect(within(rowOf('Buy paper')).getByRole('button', { name: text('shell.table.showDetails') })).toBeVisible()
    })

    it('opens a row that openAtFirst picked again from its fold after a person closed it', async () => {
      renderTable({ dataSource: detailed, details, openAtFirst: (row) => row.id === '1' })
      const rowOf = (name: string) => screen.getByText(name).closest('tr')!

      await userEvent.click(within(rowOf('Buy paper')).getByRole('button', { name: text('shell.table.hideDetails') }))
      await userEvent.click(within(rowOf('Buy paper')).getByRole('button', { name: text('shell.table.showDetails') }))

      expect(screen.getByText('More about Buy paper')).toBeVisible()
    })

    it('opens the picked rows once, when the rows first arrive, and a later refresh keeps a closed row closed', async () => {
      const openAtFirst = (row: Row) => row.id === '1'
      const { rerender } = renderTable({ dataSource: [], details, openAtFirst })
      const rowOf = (name: string) => screen.getByText(name).closest('tr')!

      rerender(tableElement({ dataSource: detailed, details, openAtFirst }))
      expect(screen.getByText('More about Buy paper')).toBeVisible()

      await userEvent.click(within(rowOf('Buy paper')).getByRole('button', { name: text('shell.table.hideDetails') }))
      rerender(tableElement({ dataSource: [...detailed], details, openAtFirst }))

      expect(screen.queryByText('More about Buy paper')).not.toBeVisible()
    })
  })

  describe('group rows', () => {
    const inside: Record<string, Row[]> = {
      '1': [
        { id: '1/a', name: 'Sheets', amount: 3 },
        { id: '1/b', name: 'Envelopes', amount: 9 },
      ],
      '1/a': [{ id: '1/a/x', name: 'A4', amount: 1 }],
      '2': [{ id: '2/a', name: 'Cartridges', amount: 2 }],
    }
    const topLevel: Row[] = [
      { id: '1', name: 'Paper', amount: 12 },
      { id: '2', name: 'Ink', amount: 8 },
      { id: '3', name: 'Nothing inside', amount: 1 },
    ]
    const rowsIn = (row: Row) => inside[row.id] ?? null

    it('starts closed, opens its rows from a fold named "Show the rows in it" and closes them from "Hide the rows in it"', async () => {
      renderTable({ dataSource: topLevel, rowsIn })

      expect(screen.queryByText('Sheets')).not.toBeInTheDocument()
      const [first] = screen.getAllByRole('button', { name: text('shell.table.showRows') })
      expect(first).toHaveAttribute('aria-expanded', 'false')
      expect(within(first.closest('td')!).getByText('Paper')).toBeVisible()

      await userEvent.click(first)

      expect(screen.getByText('Sheets')).toBeVisible()
      expect(screen.getByText('Envelopes')).toBeVisible()
      expect(screen.queryByText('Cartridges')).not.toBeInTheDocument()
      const open = screen.getByRole('button', { name: text('shell.table.hideRows') })
      expect(open).toHaveAttribute('aria-expanded', 'true')

      await userEvent.click(open)

      expect(screen.queryByText('Sheets')).not.toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: text('shell.table.showRows') })).toHaveLength(2)
    })

    it('draws no fold in a row with no rows in it', () => {
      renderTable({ dataSource: topLevel, rowsIn })

      const row = screen.getByRole('cell', { name: 'Nothing inside' }).closest('tr')!
      expect(within(row).queryByRole('button')).not.toBeInTheDocument()
    })

    it('gives the first column its normal padding when no row has rows in it', () => {
      renderTable({ dataSource: topLevel, rowsIn: () => [] })

      expect(screen.getByRole('columnheader', { name: 'Headline' }).style.paddingInlineStart).toBe('')
      expect(screen.getByRole('cell', { name: 'Paper' }).style.paddingInlineStart).toBe('')
      expect(screen.queryByRole('button', { name: text('shell.table.showRows') })).not.toBeInTheDocument()
    })

    it('opens the group rows openAtFirst picks on the first draw and leaves the others closed', () => {
      renderTable({ dataSource: topLevel, rowsIn, openAtFirst: (row) => row.id === '1' })

      expect(screen.getByText('Sheets')).toBeVisible()
      expect(screen.getByRole('button', { name: text('shell.table.hideRows') })).toHaveAttribute(
        'aria-expanded',
        'true',
      )
      expect(screen.queryByText('Cartridges')).not.toBeInTheDocument()
    })

    it('opens a nested level on its own and starts each level one fold further in', async () => {
      renderTable({ dataSource: topLevel, rowsIn })
      const start = (name: string) => parseFloat(screen.getByRole('cell', { name }).style.paddingInlineStart)

      await userEvent.click(screen.getAllByRole('button', { name: text('shell.table.showRows') })[0])
      expect(screen.queryByText('A4')).not.toBeInTheDocument()
      await userEvent.click(
        within(screen.getByRole('cell', { name: 'Sheets' })).getByRole('button', {
          name: text('shell.table.showRows'),
        }),
      )

      expect(screen.getByText('A4')).toBeVisible()
      const { size, spacing } = designTokensFor('light')
      expect(start('Sheets') - start('Paper')).toBe(size.smallControl)
      expect(start('A4') - start('Sheets')).toBe(size.smallControl)
      // Every row's words start where the header's do, one fold in from the cell's edge.
      expect(screen.getByRole('columnheader', { name: 'Headline' }).style.paddingInlineStart).toBe(
        `${start('Paper')}px`,
      )
      expect(start('Paper')).toBe(spacing.lg + size.smallControl + spacing.xs)
    })

    it('pages the rows it holds and counts only the rows that are not inside another', async () => {
      const onChange = vi.fn()
      renderTable({
        dataSource: topLevel,
        rowsIn,
        pagination: undefined,
        view: { query: { page: 1, pageSize: 2, sort: null }, onChange, pageSizes: [2, 10] },
      })

      expect(screen.getByText(text('shell.table.range', { from: 1, to: 2, total: 3 }))).toBeInTheDocument()
      expect(screen.queryByText('Nothing inside')).not.toBeInTheDocument()
      await userEvent.click(screen.getAllByRole('button', { name: text('shell.table.showRows') })[0])
      await userEvent.click(
        within(screen.getByRole('cell', { name: 'Sheets' })).getByRole('button', {
          name: text('shell.table.showRows'),
        }),
      )

      // Open rows add no row to the page's count: it still holds two of the three rows.
      expect(screen.getByText('A4')).toBeVisible()
      expect(screen.getByText('Ink')).toBeVisible()
      expect(screen.getByText(text('shell.table.range', { from: 1, to: 2, total: 3 }))).toBeInTheDocument()
      expect(screen.queryByText('Nothing inside')).not.toBeInTheDocument()

      await userEvent.click(screen.getByRole('listitem', { name: '2' }).querySelector('a, button') as HTMLElement)

      expect(onChange).toHaveBeenCalledWith({ page: 2, pageSize: 2, sort: null })
    })
  })

  it('makes every body row and the header row as high as the tableRow size', () => {
    renderTable()

    const { tableRow } = designTokensFor('light').size
    const bodyRows = screen.getAllByRole('row').filter((row) => within(row).queryAllByRole('cell').length > 0)
    expect(bodyRows).toHaveLength(rows.length)
    for (const row of bodyRows) {
      expect(row).toHaveStyle({ height: `${tableRow}px` })
    }
    expect(screen.getAllByRole('columnheader')[0].closest('tr')).toHaveStyle({ height: `${tableRow}px` })
  })

  it('makes the sideways-scrolling region of the table reachable by keyboard', () => {
    const { container } = renderTable()

    expect(tableScroller(container)).toHaveAttribute('tabindex', '0')
  })

  it('shows the empty text when there are no rows', () => {
    renderTable({ dataSource: [] })

    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })

  it("shows what a paged table shows of how many, with the number in the locale's format", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ id: String(index), name: `Row ${index}`, amount: index }))
    renderTable({ dataSource: many, pagination: { current: 1, pageSize: 20, total: 143, pageSizeOptions: [10, 20] } })

    expect(screen.getByText(text('shell.table.range', { from: 1, to: 20, total: 143 }))).toBeInTheDocument()
  })

  it('draws no search box for a table that holds its rows when no column gives searchText', () => {
    renderTable({ view: { query: { page: 1, pageSize: 20, sort: null }, onChange: vi.fn() }, pagination: undefined })

    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('lists every row on one page without paging when pagination is false', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({ id: String(index), name: `Row ${index}`, amount: index }))
    renderTable({ dataSource: many, pagination: false })

    expect(screen.getAllByRole('row').filter((row) => within(row).queryAllByRole('cell').length > 0)).toHaveLength(25)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  describe('paging', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({ id: String(index), name: `Row ${index}`, amount: index }))
    const bodyRows = () => screen.getAllByRole('row').filter((row) => within(row).queryAllByRole('cell').length > 0)

    it('lists every row and draws no pager when pagination is not given', () => {
      renderTable({ dataSource: many, pagination: undefined })

      expect(bodyRows()).toHaveLength(25)
      expect(screen.queryByRole('list')).not.toBeInTheDocument()
    })

    it('shows the page-size picker when page sizes are offered', () => {
      renderTable({ dataSource: many })

      expect(screen.getByRole('combobox')).toBeInTheDocument()
      expect(screen.getByRole('list')).toBeInTheDocument()
    })

    it('shows a pager with no picker when there is more than one page and no page sizes are offered', () => {
      renderTable({ pagination: { current: 1, pageSize: 20, total: 30 } })

      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      expect(screen.getByRole('list')).toBeInTheDocument()
    })

    it('draws no pager when there is no picker and one page', () => {
      renderTable({ pagination: { current: 1, pageSize: 20, total: 2 } })

      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      expect(screen.queryByRole('list')).not.toBeInTheDocument()
    })
  })

  it('renders with no toolbar and no loading state', () => {
    render(
      <TextProvider catalogs={catalogs} development={false}>
        <AxisTable<Row> columns={[nameColumn]} rowKey={(row) => row.id} dataSource={rows} emptyText="Nothing here" />
      </TextProvider>,
    )

    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('table').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
    expect(screen.queryByRole('button', { name: text('shell.table.refresh') })).not.toBeInTheDocument()
  })

  it('puts testId on the outer element of the table', () => {
    renderTable({ testId: 'a-table' })

    expect(screen.getByTestId('a-table')).toContainElement(screen.getByRole('table'))
  })

  it('puts the attributes of rowAttributes on the row element', () => {
    renderTable({
      rowAttributes: (row) =>
        ({ 'data-testid': 'a-row', 'data-amount': row.amount ?? undefined }) as HTMLAttributes<HTMLElement>,
    })

    const found = screen.getAllByTestId('a-row')
    expect(found.map((row) => row.getAttribute('data-amount'))).toEqual(['12', null])
  })

  it('passes the index of each row to rowAttributes', () => {
    renderTable({
      rowAttributes: (_row, index) => ({ 'data-index': String(index) }) as HTMLAttributes<HTMLElement>,
    })

    const found = [...document.querySelectorAll('tbody tr[data-index]')]
    expect(found.map((row) => row.getAttribute('data-index'))).toEqual(['0', '1'])
  })

  it('shows the failure in place of the rows and keeps the toolbar', () => {
    renderTable({ failure: <p>Broken</p>, toolbar: { onRefresh: () => {} } })

    expect(screen.getByText('Broken')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.table.refresh') })).toBeInTheDocument()
  })

  describe('row actions', () => {
    const actionsFor = (...actions: AxisAction[]) => ({
      configured: actions.length,
      actions: (row: Row) => (row.id === '2' ? null : actions),
    })

    it('draws one to three actions that all have a meaning as icon buttons only, with no Actions menu', () => {
      renderTable({ rowActions: actionsFor(upAction, downAction, removeAction) })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(
        within(row)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual(['Shift up', 'Shift down', 'Erase'])
      expect(within(row).getByRole('button', { name: 'Shift up' }).querySelector('.anticon-arrow-up')).not.toBeNull()
      expect(
        within(row).getByRole('button', { name: 'Shift down' }).querySelector('.anticon-arrow-down'),
      ).not.toBeNull()
      expect(within(row).getByRole('button', { name: 'Erase' }).querySelector('.anticon-delete')).not.toBeNull()
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
    })

    it('draws a meaning that removes in dangerText with no border, and one that does not in the text colour', () => {
      renderTable({ rowActions: actionsFor(upAction, endAction) })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      const up = within(row).getByRole('button', { name: 'Shift up' })
      expect(buttonVariant(up)).toBe('text')
      expect(up.style.color).toBe('')
      const end = within(row).getByRole('button', { name: 'Finish' })
      expect(buttonVariant(end)).toBe('text')
      expect(end).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
      expect(end.style.borderColor).toBe('')
    })

    it('folds a lone action with no meaning into one Actions menu of one entry', async () => {
      renderTable({ rowActions: actionsFor(openAction) })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(within(row).getAllByRole('button')).toHaveLength(1)
      expect(within(row).queryByRole('button', { name: 'Unfold' })).not.toBeInTheDocument()
      await userEvent.click(within(row).getByRole('button', { name: text('shell.table.rowActions') }))
      expect(await screen.findAllByRole('menuitem')).toHaveLength(1)
      await userEvent.click(screen.getByRole('menuitem', { name: 'Unfold' }))
      expect(openAction.onClick).toHaveBeenCalled()
    })

    it('folds a row of one action with a meaning and one with none into one menu, never icons and a menu', () => {
      renderTable({ rowActions: actionsFor(openAction, removeAction) })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(within(row).getAllByRole('button')).toHaveLength(1)
      expect(within(row).getByRole('button', { name: text('shell.table.rowActions') })).toBeInTheDocument()
    })

    it('draws an action with a path as an icon link, which a plain click opens in the router', () => {
      const studio: AxisAction = {
        key: 'studio',
        labelKey: 'shell.studio.openInStudio',
        meaning: 'openElsewhere',
        href: '/studio?app=Leave',
      }
      renderTable({ rowActions: actionsFor(studio) }, '/leave')

      const row = screen.getByRole('row', { name: /Buy paper/ })
      const link = within(row).getByRole('link', { name: text('shell.studio.openInStudio') })
      expect(link).toHaveAttribute('href', '/studio?app=Leave')
      expect(link.querySelector('.anticon-export')).not.toBeNull()
      expect(fireEvent.click(link)).toBe(false)
      expect(screen.getByTestId('address')).toHaveTextContent('/studio?app=Leave')
    })

    it('leaves a Ctrl+click on an action with a path to the browser, which opens a new tab', () => {
      const studio: AxisAction = {
        key: 'studio',
        labelKey: 'shell.studio.openInStudio',
        meaning: 'openElsewhere',
        href: '/studio?app=Leave',
      }
      renderTable({ rowActions: actionsFor(studio) }, '/leave')

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(
        fireEvent.click(within(row).getByRole('link', { name: text('shell.studio.openInStudio') }), { ctrlKey: true }),
      ).toBe(true)
      expect(screen.getByTestId('address')).toHaveTextContent('/leave')
    })

    it('appends the name suffix of an icon action to its accessible name only', async () => {
      const user = userEvent.setup()
      renderTable({ rowActions: actionsFor({ ...deleteAction, nameSuffix: '7' }) })

      const button = screen.getByRole('button', { name: 'Erase 7' })
      expect(screen.queryByRole('button', { name: 'Erase' })).not.toBeInTheDocument()
      await user.hover(button)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(/^Erase$/)
    })

    it('names the actions column for screen readers, so its header is not empty', () => {
      renderTable({ rowActions: actionsFor(deleteAction) })

      expect(screen.getByRole('columnheader', { name: text('shell.table.rowActions') })).toBeInTheDocument()
    })

    it('draws nothing in a row that gives no actions', () => {
      renderTable({ rowActions: actionsFor(deleteAction) })

      const row = document.querySelector<HTMLElement>('[data-row-key="2"]')!
      expect(within(row).queryByRole('button')).not.toBeInTheDocument()
    })

    it('folds four actions into one Actions menu, with Delete last after a divider', async () => {
      renderTable({ rowActions: actionsFor(deleteAction, openAction, closeAction, upAction) })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      const buttons = within(row).getAllByRole('button')
      expect(buttons).toHaveLength(1)
      expect(buttons[0]).toHaveAccessibleName(text('shell.table.rowActions'))

      await userEvent.click(buttons[0])
      expect(await screen.findByRole('menuitem', { name: 'Erase' })).toBeInTheDocument()
      const entries = screen.getByRole('menu').querySelectorAll('[role="menuitem"], [role="separator"]')
      expect(
        Array.from(entries, (entry) => (entry.getAttribute('role') === 'separator' ? '---' : entry.textContent)),
      ).toEqual(['Unfold', 'Collapse', 'Shift up', '---', 'Erase'])
      await userEvent.click(screen.getByRole('menuitem', { name: 'Collapse' }))
      expect(closeAction.onClick).toHaveBeenCalled()
    })

    it('puts the destructive entry of a folded row last after a divider, also when the meaning makes it so', async () => {
      renderTable({ rowActions: actionsFor(removeAction, openAction) })

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.rowActions') }))
      await screen.findByRole('menuitem', { name: 'Erase' })
      const entries = screen.getByRole('menu').querySelectorAll('[role="menuitem"], [role="separator"]')
      expect(
        Array.from(entries, (entry) => (entry.getAttribute('role') === 'separator' ? '---' : entry.textContent)),
      ).toEqual(['Unfold', '---', 'Erase'])
    })

    it('names the Actions button in a tooltip on keyboard focus', async () => {
      renderTable({ rowActions: actionsFor(deleteAction, openAction, closeAction, upAction) })

      await tabTo(screen.getByRole('button', { name: text('shell.table.rowActions') }))

      expect(await screen.findByRole('tooltip')).toHaveTextContent(text('shell.table.rowActions'))
    })

    it('draws the one action with a meaning of a row as an icon button in a table set up for three actions', () => {
      renderTable({ rowActions: { configured: 3, actions: (row) => (row.id === '2' ? null : [removeAction]) } })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(within(row).getByRole('button', { name: 'Erase' })).toBeInTheDocument()
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
    })

    it('draws two actions with a meaning as icon buttons in a table set up for three actions', () => {
      renderTable({
        rowActions: { configured: 3, actions: (row) => (row.id === '2' ? null : [upAction, downAction]) },
      })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(within(row).getAllByRole('button')).toHaveLength(2)
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
    })

    it('folds the two actions of a row in a table set up for four actions into one Actions menu', () => {
      renderTable({
        rowActions: { configured: 4, actions: (row) => (row.id === '2' ? null : [upAction, downAction]) },
      })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(within(row).getAllByRole('button')).toHaveLength(1)
      expect(within(row).getByRole('button', { name: text('shell.table.rowActions') })).toBeInTheDocument()
    })

    it('keeps the one action with a meaning of a row in a table set up for four actions as an icon button', () => {
      renderTable({ rowActions: { configured: 4, actions: (row) => (row.id === '2' ? null : [removeAction]) } })

      const row = screen.getByRole('row', { name: /Buy paper/ })
      expect(within(row).getByRole('button', { name: 'Erase' })).toBeInTheDocument()
      expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
    })

    describe('at narrow width', () => {
      beforeEach(() => {
        stubWindowWidth(breakpointTokens.narrowWidth - 1)
      })

      it('folds two actions into one Actions menu', () => {
        renderTable({ rowActions: actionsFor(deleteAction, openAction) })

        const row = screen.getByRole('row', { name: /Buy paper/ })
        expect(within(row).getAllByRole('button')).toHaveLength(1)
        expect(within(row).getByRole('button', { name: text('shell.table.rowActions') })).toBeInTheDocument()
      })

      it('folds two actions with a meaning into one Actions menu', () => {
        renderTable({ rowActions: actionsFor(upAction, downAction) })

        const row = screen.getByRole('row', { name: /Buy paper/ })
        expect(within(row).getAllByRole('button')).toHaveLength(1)
        expect(within(row).getByRole('button', { name: text('shell.table.rowActions') })).toBeInTheDocument()
      })

      it('draws the one action with a meaning of a row as an icon button, with no Actions menu', () => {
        renderTable({ rowActions: actionsFor(upAction) })

        const row = screen.getByRole('row', { name: /Buy paper/ })
        expect(within(row).getAllByRole('button')).toHaveLength(1)
        expect(within(row).getByRole('button', { name: 'Shift up' })).toBeInTheDocument()
      })

      it('draws a lone action with no meaning of a list row as an Actions menu of one entry', () => {
        renderRowActions([openAction])

        expect(screen.getByRole('button', { name: text('shell.table.rowActions') })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Unfold' })).not.toBeInTheDocument()
      })

      it('draws a lone known Remove as the trash icon, even when the row is asked to fold', () => {
        renderRowActions([removeAction], true)

        const remove = screen.getByRole('button', { name: 'Erase' })
        expect(remove.querySelector('.anticon-delete')).not.toBeNull()
        expect(screen.queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
      })
    })

    it('draws a known Remove as the trash icon in dangerText, named by its label', () => {
      renderRowActions([removeAction])

      const remove = screen.getByRole('button', { name: 'Erase' })
      expect(remove.querySelector('.anticon-delete')).not.toBeNull()
      expect(remove).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
      expect(screen.queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
    })

    it('draws a known Remove in a folded menu as a danger entry', async () => {
      renderRowActions([openAction, removeAction], true)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.rowActions') }))
      const entry = await screen.findByRole('menuitem', { name: 'Erase' })
      expect(isDangerItem(entry)).toBe(true)
    })
  })

  describe('bulk actions', () => {
    const archive = (onClick = vi.fn()) => ({ key: 'archive', labelKey: 'row.archive', onClick })

    it('shows no checkboxes without a bulk action', () => {
      renderTable()
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    })

    it('shows no checkboxes with row actions alone', () => {
      renderTable({ rowActions: { configured: 1, actions: () => [deleteAction] } })
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    })

    it('shows no bar until a row is selected', () => {
      renderTable({ bulkActions: [archive()] })

      expect(screen.getAllByRole('checkbox', { name: text('shell.table.selectRow') })).toHaveLength(rows.length)
      expect(screen.queryByText(textPattern('shell.table.selected'))).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument()
    })

    it('counts the selected rows, runs the action on them and clears the selection', async () => {
      const user = userEvent.setup()
      const onClick = vi.fn()
      renderTable({ bulkActions: [archive(onClick)] })

      const bodyRows = screen.getAllByRole('row').slice(1)
      await user.click(within(bodyRows[0]).getByRole('checkbox'))
      await user.click(within(bodyRows[1]).getByRole('checkbox'))
      expect(screen.getByText(text('shell.table.selected', { count: 2 }))).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Archive' }))

      expect(onClick).toHaveBeenCalledWith([rows[0], rows[1]])
      expect(screen.queryByText(textPattern('shell.table.selected'))).not.toBeInTheDocument()
    })

    it('keeps a row action in its row, and the bar holds the bulk action only', async () => {
      const user = userEvent.setup()
      renderTable({ rowActions: { configured: 1, actions: () => [deleteAction] }, bulkActions: [archive()] })

      const bodyRows = screen.getAllByRole('row').slice(1)
      await user.click(within(bodyRows[0]).getByRole('checkbox'))

      expect(screen.getByText(text('shell.table.selected', { count: 1 }))).toBeInTheDocument()
      expect(within(bodyRows[0]).getByRole('button', { name: 'Erase' })).toBeInTheDocument()
      const bar = screen.getByText(text('shell.table.selected', { count: 1 })).parentElement as HTMLElement
      expect(within(bar).getAllByRole('button')).toHaveLength(1)
      expect(within(bar).getByRole('button', { name: 'Archive' })).toBeInTheDocument()
    })
  })

  describe('toolbar', () => {
    it('shows nothing above the rows when the table has no toolbar item', () => {
      renderTable()

      expect(screen.queryByRole('button', { name: text('shell.table.refresh') })).not.toBeInTheDocument()
    })

    it('puts Search, Filter and Refresh last on the left, then the secondary actions and the main action on the right', () => {
      const searchable: AxisColumn<Row> = {
        ...nameColumn,
        searchText: (row) => row.name ?? '',
        filter: { kind: 'text' },
      }
      renderTable({
        columns: [searchable, amountColumn],
        view: { query: { page: 1, pageSize: 20, sort: null }, onChange: vi.fn() },
        pagination: undefined,
        toolbar: {
          onRefresh: () => {},
          secondary: (
            <>
              <Button>Load</Button>
              <Button>Ship</Button>
            </>
          ),
          main: <Button>Attach</Button>,
        },
      })

      const search = screen.getByRole('searchbox', { name: text('shell.table.search') })
      const filter = screen.getByRole('button', { name: text('shell.table.filter') })
      const refresh = screen.getByRole('button', { name: text('shell.table.refresh') })
      // Refresh is the last control of the left group, after Search and Filter.
      expect(refresh.parentElement!.lastElementChild).toBe(refresh)
      expect(search.compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(filter.compareDocumentPosition(refresh) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // The right group holds the actions only, the secondary ones first and the main one last.
      const actions = screen.getByTestId('axis-table-actions')
      expect(
        within(actions)
          .getAllByRole('button')
          .map((button) => button.textContent || button.getAttribute('aria-label')),
      ).toEqual(['Load', 'Ship', 'Attach'])
      expect(within(actions).queryByRole('button', { name: text('shell.table.refresh') })).not.toBeInTheDocument()
      expect(within(actions).queryByRole('searchbox')).not.toBeInTheDocument()
      expect(within(actions).queryByRole('button', { name: text('shell.table.filter') })).not.toBeInTheDocument()
    })

    it('draws no actions group for a table whose toolbar holds only Refresh', () => {
      renderTable({ toolbar: { onRefresh: () => {} } })

      expect(screen.getByRole('button', { name: text('shell.table.refresh') })).toBeInTheDocument()
      expect(screen.queryByTestId('axis-table-actions')).not.toBeInTheDocument()
    })

    describe('search box width', () => {
      withAntdStyles()

      it('keeps the search box at its own width so Filter and Columns follow it on one line, and wrap when there is no room', () => {
        const searchable: AxisColumn<Row> = {
          ...nameColumn,
          searchText: (row) => row.name ?? '',
          filter: { kind: 'text' },
        }
        renderTable({
          columns: [searchable, amountColumn],
          view: { query: { page: 1, pageSize: 20, sort: null }, onChange: vi.fn(), columns: true },
          pagination: undefined,
        })

        const search = searchRoot(screen.getByRole('searchbox', { name: text('shell.table.search') }))
        expect(search).toHaveStyle({ width: '320px', maxWidth: '100%' })
        // Filter and Columns sit in the same wrapping container as the search box, so they wrap with it.
        const controls = search.parentElement as HTMLElement
        expect(within(controls).getByRole('button', { name: text('shell.table.filter') })).toBeInTheDocument()
        expect(within(controls).getByRole('button', { name: text('shell.table.columns') })).toBeInTheDocument()
        expect(controls).toHaveStyle({ flexWrap: 'wrap', minWidth: '0px' })
      })
    })

    it('has no slot for a control of its own', () => {
      // @ts-expect-error A table has no control of its own for a view, see docs/reference/tables.md#tables.
      const toolbar: AxisTableToolbar = { view: <input aria-label="Seek" /> }
      expect(toolbar).toBeDefined()
    })

    it('calls onRefresh from the Refresh button', async () => {
      const onRefresh = vi.fn()
      renderTable({ toolbar: { onRefresh } })

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.refresh') }))

      expect(onRefresh).toHaveBeenCalledOnce()
    })

    it('puts what sits below the toolbar between it and the rows', () => {
      renderTable({ toolbar: { onRefresh: () => {} }, below: <p>Filters</p> })

      const refresh = screen.getByRole('button', { name: text('shell.table.refresh') })
      const filters = screen.getByText('Filters')
      const table = screen.getByRole('table')
      expect(refresh.compareDocumentPosition(filters) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(filters.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
  })

  it('marks the table busy while it loads', () => {
    const { container } = renderTable({ loading: true })

    expect(container.firstElementChild).toHaveAttribute('aria-busy', 'true')
  })

  it('shows the Filter button on a table paged on the server and applies the filter from page 1 without changing the rows', async () => {
    const onChange = vi.fn()
    const filterable: AxisColumn<Row> = {
      key: 'name',
      title: 'Headline',
      dataIndex: 'name',
      kind: 'freeText',
      filter: { kind: 'text' },
    }
    renderTable({
      columns: [filterable, amountColumn],
      view: { query: { page: 3, pageSize: 20, sort: null }, onChange, total: 60 },
      pagination: undefined,
    })

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterOperator') }))
    await chooseOption(text('shell.table.filterOp.contains'))
    await userEvent.type(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') }), 'pa')
    await userEvent.click(within(dialog()).getByRole('button', { name: text('shell.table.filterApply') }))

    expect(onChange).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      sort: null,
      filter: { all: [{ field: 'name', op: 'contains', value: 'pa' }] },
    })
    expect(screen.getByRole('row', { name: /Buy paper/ })).toBeInTheDocument()
    expect(screen.getAllByRole('row').filter((row) => within(row).queryAllByRole('cell').length > 0)).toHaveLength(2)
  })

  it('offers a column whose header is not plain text under its filter title', async () => {
    renderTable({
      columns: [
        {
          ...nameColumn,
          title: (
            <div>
              <span>Headline</span>
              <small>hint</small>
            </div>
          ),
          filter: { kind: 'text', title: 'Cutoff', value: (row) => row.name },
        },
        amountColumn,
      ],
      view: { query: { page: 1, pageSize: 20, sort: null }, onChange: vi.fn() },
    })

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') }))

    expect(optionTexts()).toEqual(['Cutoff'])
  })

  describe('a view with paging off', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({ id: String(index), name: `Row ${index}`, amount: index }))
    const bodyRows = () => screen.getAllByRole('row').filter((row) => within(row).queryAllByRole('cell').length > 0)
    const filterable: AxisColumn<Row> = {
      ...nameColumn,
      filter: { kind: 'text', value: (row) => row.name },
    }

    it('shows every row with no pager even when the rows run past the page size', () => {
      renderTable({
        columns: [filterable, amountColumn],
        dataSource: many,
        view: { query: { page: 1, pageSize: 20, sort: null }, onChange: vi.fn(), paging: false },
      })

      expect(bodyRows()).toHaveLength(25)
      expect(screen.queryByRole('list')).not.toBeInTheDocument()
      expect(screen.queryByText(textPattern('shell.table.range', { total: 25 }))).not.toBeInTheDocument()
    })

    it('shows a kept row that the filter would hide, and still hides the others', () => {
      renderTable({
        columns: [filterable, amountColumn],
        dataSource: many,
        view: {
          query: {
            page: 1,
            pageSize: 20,
            sort: null,
            filter: { all: [{ field: 'name', op: 'eq', value: 'no such row' }] },
          },
          onChange: vi.fn(),
          paging: false,
        },
        keep: (row) => row.id === '24',
      })

      expect(bodyRows()).toHaveLength(1)
      expect(screen.getByRole('row', { name: /Row 24/ })).toBeInTheDocument()
    })
  })

  describe('columns control', () => {
    const idColumn: AxisColumn<Row> = {
      key: 'name',
      title: 'Headline',
      dataIndex: 'name',
      kind: 'freeText',
      searchText: (row) => row.name ?? '',
    }
    const hiddenNote: AxisColumn<Row> = {
      key: 'note',
      title: 'Comment',
      dataIndex: 'note',
      kind: 'freeText',
      searchText: (row) => row.note ?? '',
      filter: { kind: 'text', value: (row) => row.note ?? null },
    }
    const arranged = [idColumn, amountColumn, hiddenNote]
    const noted: Row[] = [
      { id: '1', name: 'Buy paper', amount: 12, note: 'urgent' },
      { id: '2', name: 'Fix door', amount: 5, note: 'later' },
    ]
    const first: TableQuery = { page: 1, pageSize: 20, sort: null }

    /** Holds the view as the address would, with the Columns button on. */
    function Harness({ initial = first, onQuery }: { initial?: TableQuery; onQuery?: (query: TableQuery) => void }) {
      const [query, setQuery] = useState(initial)
      return (
        <ThemeModeProvider>
          <TextProvider catalogs={catalogs} development={false}>
            <AxisTable<Row>
              columns={arranged}
              rowKey={(row) => row.id}
              dataSource={noted}
              view={{
                query,
                onChange: (next) => {
                  setQuery(next)
                  onQuery?.(next)
                },
                columns: true,
              }}
            />
          </TextProvider>
        </ThemeModeProvider>
      )
    }

    const headers = () => screen.getAllByRole('columnheader').map((header) => header.textContent)
    const columnsDialog = () => screen.getByRole('dialog', { name: text('shell.table.columns') })

    it('draws the Move up and Move down buttons with the arrows of meaningLooks', async () => {
      render(<Harness />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      const lines = within(columnsDialog())
      expect(
        lines
          .getByRole('button', { name: `${text('shell.table.columnsMoveUp')} Comment` })
          .querySelector('.anticon-arrow-up'),
      ).not.toBeNull()
      expect(
        lines
          .getByRole('button', { name: `${text('shell.table.columnsMoveDown')} Amount` })
          .querySelector('.anticon-arrow-down'),
      ).not.toBeNull()
    })

    it('hides a column and reorders the rest, keeping the identifying column first and always shown', async () => {
      render(<Harness />)
      expect(headers()).toEqual(['Headline', 'Amount', 'Comment'])

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      const lines = within(columnsDialog())
      expect(lines.getByRole('checkbox', { name: 'Headline' })).toBeChecked()
      expect(lines.getByRole('checkbox', { name: 'Headline' })).toBeDisabled()
      // The pattern finds a move button of a movable column, so the check below cannot pass for want of a match.
      const moveButtonOf = (column: string) =>
        new RegExp(`^(${text('shell.table.columnsMoveUp')}|${text('shell.table.columnsMoveDown')}) ${column}$`)
      expect(lines.getAllByRole('button', { name: moveButtonOf('Comment') }).length).toBeGreaterThan(0)
      expect(lines.queryByRole('button', { name: moveButtonOf('Headline') })).not.toBeInTheDocument()
      await userEvent.click(lines.getByRole('button', { name: `${text('shell.table.columnsMoveUp')} Comment` }))
      await userEvent.click(lines.getByRole('button', { name: text('shell.table.columnsApply') }))

      expect(headers()).toEqual(['Headline', 'Comment', 'Amount'])
      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      await userEvent.click(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsApply') }))

      expect(headers()).toEqual(['Headline', 'Comment'])
      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      expect(within(columnsDialog()).getByRole('checkbox', { name: 'Headline' })).toBeDisabled()
      expect(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' })).not.toBeChecked()
    })

    it('moves a column down', async () => {
      render(<Harness />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      await userEvent.click(
        within(columnsDialog()).getByRole('button', { name: `${text('shell.table.columnsMoveDown')} Amount` }),
      )
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsApply') }))

      expect(headers()).toEqual(['Headline', 'Comment', 'Amount'])
    })

    it('puts a column that is shown again last', async () => {
      render(<Harness initial={{ ...first, columns: ['name', 'note'] }} />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      await userEvent.click(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsApply') }))

      expect(headers()).toEqual(['Headline', 'Comment', 'Amount'])
    })

    it('throws the changes away on Cancel', async () => {
      const onQuery = vi.fn()
      render(<Harness onQuery={onQuery} />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      await userEvent.click(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.form.cancel') }))

      expect(onQuery).not.toHaveBeenCalled()
      expect(headers()).toEqual(['Headline', 'Amount', 'Comment'])
    })

    it('draws Reset, Cancel and Apply in the footer, and Cancel keeps the columns', async () => {
      render(<Harness />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      const footer = dialogFooter(columnsDialog())
      expect(Array.from(footer.querySelectorAll('button'), (button) => button.textContent)).toEqual([
        text('shell.table.columnsReset'),
        text('shell.form.cancel'),
        text('shell.table.columnsApply'),
      ])
      await userEvent.click(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.form.cancel') }))

      expect(screen.queryByRole('dialog')).toBeNull()
      expect(headers()).toEqual(['Headline', 'Amount', 'Comment'])
    })

    it('still finds a row by the text of a hidden column', async () => {
      render(<Harness initial={{ ...first, columns: ['name', 'amount'] }} />)
      expect(headers()).toEqual(['Headline', 'Amount'])

      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'later{Enter}')

      expect(screen.getByRole('row', { name: /Fix door/ })).toBeInTheDocument()
      expect(screen.queryByRole('row', { name: /Buy paper/ })).not.toBeInTheDocument()
    })

    it('still offers a hidden column in the Filter dialog', async () => {
      render(<Harness initial={{ ...first, columns: ['name', 'amount'] }} />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
      await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') }))

      expect(screen.getByRole('option', { name: 'Comment' })).toBeInTheDocument()
    })

    it('brings every column back in its first order on Reset and Apply, and clears the columns of the view', async () => {
      const onQuery = vi.fn()
      render(<Harness initial={{ ...first, columns: ['name', 'note'] }} onQuery={onQuery} />)
      expect(headers()).toEqual(['Headline', 'Comment'])

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsReset') }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsApply') }))

      expect(headers()).toEqual(['Headline', 'Amount', 'Comment'])
      expect(onQuery.mock.lastCall![0].columns).toBeUndefined()
    })

    it('keeps the page when the columns change', async () => {
      const onQuery = vi.fn()
      render(<Harness initial={{ ...first, page: 1, pageSize: 10 }} onQuery={onQuery} />)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
      await userEvent.click(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' }))
      await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsApply') }))

      expect(onQuery).toHaveBeenCalledWith({ page: 1, pageSize: 10, sort: null, columns: ['name', 'note'] })
    })

    it('draws the identifying column first even when the view lists it later', () => {
      render(<Harness initial={{ ...first, columns: ['amount', 'name'] }} />)

      expect(headers()).toEqual(['Headline', 'Amount'])
    })

    it('shows the Columns button by default for a table with a view and more than one column', () => {
      renderTable({ view: { query: first, onChange: () => {} } })

      expect(screen.getByRole('button', { name: text('shell.table.columns') })).toBeInTheDocument()
    })

    it('hides the Columns button when the view says columns: false', () => {
      renderTable({ view: { query: first, onChange: () => {}, columns: false } })

      expect(screen.queryByRole('button', { name: text('shell.table.columns') })).not.toBeInTheDocument()
    })

    it('hides the Columns button for a table with one column', () => {
      renderTable({ columns: [nameColumn], view: { query: first, onChange: () => {} } })

      expect(screen.queryByRole('button', { name: text('shell.table.columns') })).not.toBeInTheDocument()
    })

    it('has no Columns button for a table with no view', () => {
      renderTable({ view: undefined })

      expect(screen.queryByRole('button', { name: text('shell.table.columns') })).not.toBeInTheDocument()
    })

    describe('kept columns', () => {
      const keptFields = [
        { name: 'name', type: 'text' },
        { name: 'amount', type: 'integer' },
        { name: 'note', type: 'text' },
      ] as const
      const tableUrl = '/api/me/tables/test.table'

      /** A server that keeps the columns of one table. `read` is called when the answer to a read is taken. */
      function serveChoices(kept: string[] | null, readStatus = 200) {
        const server = { kept, read: vi.fn() }
        const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
          const method = init?.method ?? 'GET'
          if (url === tableUrl && method === 'GET') {
            const response = new Response(null, { status: readStatus })
            vi.spyOn(response, 'json').mockImplementation(async () => {
              server.read()
              return { columns: server.kept, views: [] }
            })
            return response
          }
          if (url === `${tableUrl}/columns` && method === 'PUT') {
            server.kept = (JSON.parse(String(init?.body)) as { columns: string[] }).columns
          } else if (url === `${tableUrl}/columns` && method === 'DELETE') {
            server.kept = null
          }
          return new Response(null, { status: 204 })
        })
        vi.stubGlobal('fetch', fetchMock)
        return { server, fetchMock }
      }

      function KeptHarness() {
        const { view, setView } = useTableView(keptFields, { pageSize: 20, tableKey: 'test.table' })
        return (
          <TextProvider catalogs={catalogs} development={false}>
            <AxisTable<Row>
              columns={arranged}
              rowKey={(row) => row.id}
              dataSource={noted}
              view={{ query: view, onChange: setView, columns: true }}
            />
          </TextProvider>
        )
      }

      function Probe() {
        return (
          <>
            <output data-testid="address">{useLocation().search}</output>
            <output data-testid="navigation">{useNavigationType()}</output>
          </>
        )
      }

      const open = (address = '/') =>
        render(
          <MemoryRouter initialEntries={[address]}>
            <KeptHarness />
            <Probe />
          </MemoryRouter>,
        )

      const applyColumns = async (change: () => Promise<void>) => {
        await userEvent.click(screen.getByRole('button', { name: text('shell.table.columns') }))
        await change()
        await userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsApply') }))
      }

      const mutations = (fetchMock: ReturnType<typeof serveChoices>['fetchMock']) =>
        fetchMock.mock.calls.filter(([, init]) => init?.method !== undefined)

      it('keeps the columns that Apply sets, and shows them again when the table opens with no columns', async () => {
        const { server, fetchMock } = serveChoices(null)
        const first = open()
        await waitFor(() => expect(server.read).toHaveBeenCalled())

        await applyColumns(() => userEvent.click(within(columnsDialog()).getByRole('checkbox', { name: 'Amount' })))

        await waitFor(() => expect(server.kept).toEqual(['name', 'note']))
        const [url, init] = mutations(fetchMock)[0]
        expect(url).toBe(`${tableUrl}/columns`)
        expect(init?.method).toBe('PUT')
        expect(init?.body).toBe('{"columns":["name","note"]}')
        expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
        first.unmount()

        open()

        await waitFor(() => expect(headers()).toEqual(['Headline', 'Comment']))
        expect(screen.getByTestId('address')).toHaveTextContent('columns=name%2Cnote')
        expect(screen.getByTestId('navigation')).toHaveTextContent('REPLACE')
      })

      it('shows the columns of the address, not the kept ones, and forgets the choice on Reset and Apply', async () => {
        const { server, fetchMock } = serveChoices(['name', 'note'])
        open('/?columns=name,amount')
        await waitFor(() => expect(server.read).toHaveBeenCalled())
        await act(async () => {})

        expect(headers()).toEqual(['Headline', 'Amount'])
        expect(mutations(fetchMock)).toHaveLength(0)

        await applyColumns(() =>
          userEvent.click(within(columnsDialog()).getByRole('button', { name: text('shell.table.columnsReset') })),
        )

        await waitFor(() => expect(server.kept).toBeNull())
        const [url, init] = mutations(fetchMock)[0]
        expect(url).toBe(`${tableUrl}/columns`)
        expect(init?.method).toBe('DELETE')
        expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
        expect(headers()).toEqual(['Headline', 'Amount', 'Comment'])
      })

      it('shows every column and leaves the address alone when the choices are refused', async () => {
        const { fetchMock } = serveChoices(['name', 'note'], 401)
        open()
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(tableUrl, expect.anything()))
        await act(async () => {})

        expect(headers()).toEqual(['Headline', 'Amount', 'Comment'])
        expect(screen.getByTestId('address')).toBeEmptyDOMElement()
        expect(screen.getByTestId('navigation')).toHaveTextContent('POP')
      })
    })

    describe('saved views', () => {
      const keptFields = [
        { name: 'name', type: 'text' },
        { name: 'amount', type: 'integer' },
        { name: 'note', type: 'text' },
      ] as const
      const tableUrl = '/api/me/tables/test.table'
      const filter = JSON.stringify({ all: [{ field: 'note', op: 'contains', value: 'urgent' }] })

      interface Stored {
        id: string
        name: string
        search: string | null
        filter: string | null
        sort: string | null
      }

      /** A server that keeps the views of one table. `saveStatus` is what a POST answers and `replaceStatus` what a PUT answers. */
      function serveViews(views: Stored[], saveStatus = 201) {
        const server = { views, saveStatus, replaceStatus: 204 }
        const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
          const method = init?.method ?? 'GET'
          if (url === tableUrl && method === 'GET') {
            return Response.json({ columns: null, views: server.views })
          }
          if (url === `${tableUrl}/views` && method === 'POST') {
            if (server.saveStatus !== 201) {
              return new Response(null, { status: server.saveStatus })
            }
            const saved = { id: 'new', ...(JSON.parse(String(init?.body)) as Omit<Stored, 'id'>) }
            server.views = [...server.views, saved]
            return Response.json(saved, { status: 201 })
          }
          if (url.startsWith(`${tableUrl}/views/`) && method === 'PUT') {
            return new Response(null, { status: server.replaceStatus })
          }
          return new Response(null, { status: 204 })
        })
        vi.stubGlobal('fetch', fetchMock)
        return { server, fetchMock }
      }

      function ViewsHarness() {
        const { view, setView, saved } = useTableView(keptFields, {
          pageSize: 20,
          columns: false,
          tableKey: 'test.table',
        })
        return (
          <TextProvider catalogs={catalogs} development={false}>
            <AxisTable<Row>
              columns={arranged}
              rowKey={(row) => row.id}
              dataSource={noted}
              view={{ query: view, onChange: setView, saved }}
            />
          </TextProvider>
        )
      }

      function Probe() {
        return (
          <>
            <output data-testid="address">{useLocation().search}</output>
            <output data-testid="navigation">{useNavigationType()}</output>
          </>
        )
      }

      const open = (address = '/') =>
        render(
          <MemoryRouter initialEntries={[address]}>
            <ViewsHarness />
            <Probe />
          </MemoryRouter>,
        )

      const viewsDialog = () => screen.getByRole('dialog', { name: text('shell.table.views') })
      const openViews = async () => {
        await userEvent.click(await screen.findByRole('button', { name: text('shell.table.views') }))
        return viewsDialog()
      }
      // The names of a view's two buttons: its Overwrite button, and the menu button, which holds Rename and Delete.
      const overwriteButton = (view: string) => `${text('shell.table.viewsOverwrite')} ${view}`
      const moreButton = (view: string) => `${text('shell.actionRow.more')} ${view}`
      const lineButton = new RegExp(`^(${text('shell.table.viewsOverwrite')}|${text('shell.actionRow.more')}) `)
      /** Opens the caret's menu of a view's line and chooses an entry. The menu is in a portal, outside the dialog. */
      const chooseFromMenu = async (
        dialog: HTMLElement,
        view: string,
        entry: 'shell.table.viewsRename' | 'shell.table.viewsDelete',
      ) => {
        await userEvent.click(within(dialog).getByRole('button', { name: moreButton(view) }))
        await userEvent.click(await screen.findByRole('menuitem', { name: text(entry) }))
      }
      const mutations = (fetchMock: ReturnType<typeof serveViews>['fetchMock']) =>
        fetchMock.mock.calls.filter(([, init]) => init?.method !== undefined)
      const address = () => new URLSearchParams(screen.getByTestId('address').textContent ?? '')

      it('opens the saved items dialog, whose lines are each one split button with Rename and Delete in its menu', async () => {
        serveViews([
          { id: 'a', name: 'Zed', search: null, filter: null, sort: null },
          { id: 'b', name: 'Abe', search: null, filter: null, sort: null },
        ])
        open()

        const dialog = await openViews()

        expect(dialog.querySelector('[data-saved-items]')).not.toBeNull()
        expect(compactGroups(dialog)).toHaveLength(2)
        expect(
          within(dialog)
            .getAllByRole('button', { name: lineButton })
            .map((button) => button.getAttribute('aria-label')),
        ).toEqual([overwriteButton('Abe'), moreButton('Abe'), overwriteButton('Zed'), moreButton('Zed')])
        expect(
          within(dialog).queryByRole('button', {
            name: new RegExp(`^(${text('shell.table.viewsRename')}|${text('shell.table.viewsDelete')}) `),
          }),
        ).not.toBeInTheDocument()

        await userEvent.click(within(dialog).getByRole('button', { name: moreButton('Abe') }))
        const menu = await screen.findByRole('menu', { name: text('shell.actionRow.more') })
        const entries = within(menu).getAllByRole('menuitem')
        expect(entries.map((entry) => entry.textContent)).toEqual([
          text('shell.table.viewsRename'),
          text('shell.table.viewsDelete'),
        ])
        expect(isDangerItem(entries[0])).toBe(false)
        expect(isDangerItem(entries[1])).toBe(true)
        const divider = within(menu).getByRole('separator')
        expect(divider.compareDocumentPosition(entries[0]) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
        expect(divider.compareDocumentPosition(entries[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      })

      it('saves the address as a view, and opens it again at page 1 with a history entry', async () => {
        const { fetchMock } = serveViews([])
        const first = open(`/?search=pen&filter=${encodeURIComponent(filter)}&sort=-amount&page=2`)

        const dialog = await openViews()
        await userEvent.type(within(dialog).getByRole('textbox', { name: text('shell.table.viewsName') }), 'Mine')
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsSave') }))

        await waitFor(() => expect(mutations(fetchMock)).toHaveLength(1))
        const [url, init] = mutations(fetchMock)[0]
        expect(url).toBe(`${tableUrl}/views`)
        expect(init?.method).toBe('POST')
        expect(JSON.parse(String(init?.body))).toEqual({ name: 'Mine', search: 'pen', filter, sort: '-amount' })
        expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
        first.unmount()

        open('/?page=3&pageSize=50')
        await userEvent.click(within(await openViews()).getByRole('button', { name: 'Mine' }))

        await waitFor(() => expect(address().get('search')).toBe('pen'))
        expect(address().get('filter')).toBe(filter)
        expect(address().get('sort')).toBe('-amount')
        expect(address().get('page')).toBeNull()
        expect(address().get('pageSize')).toBe('50')
        expect(screen.getByTestId('navigation')).toHaveTextContent('PUSH')
      })

      it('clears the parts that a view leaves empty', async () => {
        serveViews([{ id: 'a', name: 'Plain', search: null, filter: null, sort: null }])
        open(`/?search=pen&filter=${encodeURIComponent(filter)}&sort=amount`)

        await userEvent.click(within(await openViews()).getByRole('button', { name: 'Plain' }))

        await waitFor(() => expect(screen.getByTestId('address')).toBeEmptyDOMElement())
      })

      it('drops the filter of a view that names a field the table no longer has', async () => {
        const lost = JSON.stringify({ all: [{ field: 'gone', op: 'eq', value: 'x' }] })
        serveViews([{ id: 'a', name: 'Old', search: 'pen', filter: lost, sort: null }])
        open()

        await userEvent.click(within(await openViews()).getByRole('button', { name: 'Old' }))

        await waitFor(() => expect(address().get('search')).toBe('pen'))
        expect(address().get('filter')).toBeNull()
      })

      it('shows no Views button before the views have loaded', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => new Response(null, { status: 401 })),
        )
        open()
        await act(async () => {})

        expect(screen.queryByRole('button', { name: text('shell.table.views') })).not.toBeInTheDocument()
      })

      it('keeps the dialog open and the table as it was when the server refuses a save', async () => {
        const { server } = serveViews([{ id: 'a', name: 'Old', search: null, filter: null, sort: null }], 409)
        open('/?search=pen')

        const dialog = await openViews()
        await userEvent.type(within(dialog).getByRole('textbox', { name: text('shell.table.viewsName') }), 'Mine')
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsSave') }))

        expect(await within(dialog).findByText(text('shell.table.viewsSaveFailed'))).toBeInTheDocument()
        expect(viewsDialog()).toBe(dialog)
        expect(screen.getByTestId('address')).toHaveTextContent('?search=pen')
        expect(screen.getByTestId('navigation')).toHaveTextContent('POP')
        expect(within(dialog).getAllByRole('button', { name: lineButton })).toHaveLength(2)
        expect(server.views).toHaveLength(1)
      })

      it('refuses an empty name and a name another view has, without sending anything', async () => {
        const { fetchMock } = serveViews([{ id: 'a', name: 'Old', search: null, filter: null, sort: null }])
        open()

        const dialog = await openViews()
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsSave') }))
        expect(await within(dialog).findByText(text('shell.table.viewsNameRequired'))).toBeInTheDocument()

        await userEvent.type(within(dialog).getByRole('textbox', { name: text('shell.table.viewsName') }), ' old ')
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsSave') }))
        expect(await within(dialog).findByText(text('shell.table.viewsNameTaken'))).toBeInTheDocument()
        expect(mutations(fetchMock)).toHaveLength(0)
      })

      it('puts the focus on the empty name and sends nothing', async () => {
        const { fetchMock } = serveViews([{ id: 'a', name: 'Old', search: null, filter: null, sort: null }])
        open()

        const dialog = await openViews()
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsSave') }))

        expect(await within(dialog).findByText(text('shell.table.viewsNameRequired'))).toBeInTheDocument()
        expect(within(dialog).getByRole('textbox', { name: text('shell.table.viewsName') })).toHaveFocus()
        expect(mutations(fetchMock)).toHaveLength(0)
      })

      it('renames a view in its own line', async () => {
        const { fetchMock } = serveViews([{ id: 'a b', name: 'Old', search: 'pen', filter: null, sort: '-amount' }])
        open()

        const dialog = await openViews()
        await chooseFromMenu(dialog, 'Old', 'shell.table.viewsRename')
        const input = within(dialog).getByRole('textbox', { name: text('shell.table.viewsName'), description: '' })
        await userEvent.clear(input)
        await userEvent.type(input, 'Fresh{Enter}')

        expect(await within(dialog).findByRole('button', { name: 'Fresh' })).toBeInTheDocument()
        const [url, init] = mutations(fetchMock)[0]
        expect(url).toBe(`${tableUrl}/views/a%20b`)
        expect(init?.method).toBe('PUT')
        expect(JSON.parse(String(init?.body))).toEqual({ name: 'Fresh', search: 'pen', filter: null, sort: '-amount' })
        expect(within(dialog).queryByRole('button', { name: 'Old' })).not.toBeInTheDocument()
      })

      const viewNames = (dialog: HTMLElement) =>
        within(dialog)
          .getAllByRole('button')
          .map((button) => button.textContent)
          .filter((name) => name === 'Mine' || name === 'Zed')

      it('overwrites a view in its own line with the current search, filter and sort', async () => {
        const { fetchMock } = serveViews([
          { id: 'a b', name: 'Mine', search: null, filter: null, sort: null },
          { id: 'c', name: 'Zed', search: null, filter: null, sort: null },
        ])
        open(`/?search=pen&filter=${encodeURIComponent(filter)}&sort=-amount`)

        const dialog = await openViews()
        await userEvent.click(within(dialog).getByRole('button', { name: overwriteButton('Mine') }))
        expect(
          within(dialog).getByText(text('shell.table.viewsOverwriteConfirm', { name: 'Mine' })),
        ).toBeInTheDocument()
        expect(mutations(fetchMock)).toHaveLength(0)
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsOverwrite') }))

        expect(await within(dialog).findByRole('button', { name: overwriteButton('Mine') })).toBeInTheDocument()
        expect(mutations(fetchMock)).toHaveLength(1)
        const [url, init] = mutations(fetchMock)[0]
        expect(url).toBe(`${tableUrl}/views/a%20b`)
        expect(init?.method).toBe('PUT')
        expect(JSON.parse(String(init?.body))).toEqual({ name: 'Mine', search: 'pen', filter, sort: '-amount' })
        expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
        expect(viewsDialog()).toBe(dialog)
        expect(viewNames(dialog)).toEqual(['Mine', 'Zed'])
        expect(address().get('search')).toBe('pen')
        expect(address().get('sort')).toBe('-amount')
      })

      it('sends nothing and shows the view again when Cancel answers the overwrite question', async () => {
        const { fetchMock } = serveViews([{ id: 'a', name: 'Mine', search: null, filter: null, sort: null }])
        open('/?search=pen')

        const dialog = await openViews()
        await userEvent.click(within(dialog).getByRole('button', { name: overwriteButton('Mine') }))
        // The line's Cancel comes before the dialog's own.
        await userEvent.click(within(dialog).getAllByRole('button', { name: text('shell.form.cancel') })[0])

        expect(within(dialog).getByRole('button', { name: overwriteButton('Mine') })).toBeInTheDocument()
        expect(mutations(fetchMock)).toHaveLength(0)
      })

      it('keeps the dialog open and the list as it was when the server refuses an overwrite', async () => {
        const { server } = serveViews([
          { id: 'a', name: 'Mine', search: null, filter: null, sort: null },
          { id: 'c', name: 'Zed', search: null, filter: null, sort: null },
        ])
        server.replaceStatus = 409
        open('/?search=pen')

        const dialog = await openViews()
        await userEvent.click(within(dialog).getByRole('button', { name: overwriteButton('Mine') }))
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsOverwrite') }))

        expect(await within(dialog).findByText(text('shell.table.viewsOverwriteFailed'))).toBeInTheDocument()
        expect(viewsDialog()).toBe(dialog)
        // The line keeps asking, so the person can try again, and the list has the same views.
        expect(
          within(dialog).getByText(text('shell.table.viewsOverwriteConfirm', { name: 'Mine' })),
        ).toBeInTheDocument()
        expect(viewNames(dialog)).toEqual(['Zed'])
        await userEvent.click(within(dialog).getAllByRole('button', { name: text('shell.form.cancel') })[0])
        expect(viewNames(dialog)).toEqual(['Mine', 'Zed'])
      })

      it('deletes a view in its own line after the question, and keeps it when Cancel answers', async () => {
        const { fetchMock } = serveViews([
          { id: 'a', name: 'Old', search: null, filter: null, sort: null },
          { id: 'b', name: 'Keep', search: null, filter: null, sort: null },
        ])
        open()

        const dialog = await openViews()
        await chooseFromMenu(dialog, 'Old', 'shell.table.viewsDelete')
        expect(within(dialog).getByText(text('shell.table.viewsDeleteConfirm', { name: 'Old' }))).toBeInTheDocument()
        expect(mutations(fetchMock)).toHaveLength(0)
        // The line's Cancel comes before the dialog's own.
        await userEvent.click(within(dialog).getAllByRole('button', { name: text('shell.form.cancel') })[0])
        expect(within(dialog).getByRole('button', { name: 'Old' })).toBeInTheDocument()

        await chooseFromMenu(dialog, 'Old', 'shell.table.viewsDelete')
        await userEvent.click(within(dialog).getByRole('button', { name: text('shell.table.viewsDelete') }))

        await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Old' })).not.toBeInTheDocument())
        const [url, init] = mutations(fetchMock)[0]
        expect(url).toBe(`${tableUrl}/views/a`)
        expect(init?.method).toBe('DELETE')
        expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
        expect(within(dialog).getByRole('button', { name: 'Keep' })).toBeInTheDocument()
      })

      it('lists the views by name', async () => {
        serveViews([
          { id: 'a', name: 'Zed', search: null, filter: null, sort: null },
          { id: 'b', name: 'Abe', search: null, filter: null, sort: null },
        ])
        open()

        const dialog = await openViews()

        const names = within(dialog)
          .getAllByRole('button')
          .map((button) => button.textContent)
          .filter((name) => name === 'Abe' || name === 'Zed')
        expect(names).toEqual(['Abe', 'Zed'])
      })
    })
  })

  // jsdom has no layout, so the widths are faked: the fixed Amount column is 100 px wide, and a free-text column needs
  // 208 px (160 px and its padding).
  describe('too little room', () => {
    const lowAmount: AxisColumn<Row> = { ...amountColumn, priority: 'low' }
    const columns = [nameColumn, lowAmount, noteColumn]

    function fakeWidth(width: number) {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return this.dataset.columnKey === 'amount' ? 100 : 0
      })
    }
    const headerNames = () => screen.getAllByRole('columnheader').map((header) => header.textContent)
    const movedLines = (container: HTMLElement) => [...container.querySelectorAll('[data-moved-cells]')]

    it('moves a column under its row as "Title: value" and leaves out a moved cell with no value', () => {
      fakeWidth(450)
      const { container } = renderTable({ columns })

      expect(headerNames()).toEqual(['Headline', 'Comment'])
      const moved = movedLines(container)
      expect(moved.map((lines) => lines.textContent)).toEqual(['Amount: 12'])
      // The lines sit in the row they belong to.
      expect(moved[0].closest('tr')).toHaveTextContent('Buy paper')
    })

    it('keeps the identifying column in the header however narrow the table is', () => {
      fakeWidth(100)
      const { container } = renderTable({ columns })

      expect(headerNames()).toEqual(['Headline'])
      expect(movedLines(container).map((row) => row.textContent)).toEqual(['Amount: 12Comment: Buy paper'])
    })

    it('leaves the cells that stay room under their content for the moved lines', () => {
      fakeWidth(450)
      const { container } = renderTable({ columns })

      const row = container.querySelector('[data-moved-cells]')!.closest('tr')!
      const [name, note] = row.querySelectorAll('td')
      expect(note.style.paddingBottom).toContain('var(--axis-moved-height')
      // The identifying cell holds the lines itself and needs no room.
      expect(name.style.paddingBottom).toBe('')
      expect(row.style.getPropertyValue('--axis-moved-height')).toBe('0px')
    })

    it.each([
      ['has room', 1000],
      ['moves columns', 450],
    ])('keeps the row actions on the first line of the row when the table %s', (_case, width) => {
      fakeWidth(width)
      const { container } = renderTable({
        columns,
        rowActions: { configured: 1, actions: () => [deleteAction] },
      })

      const cell = container.querySelector('tbody tr:not([aria-hidden]) td:last-child') as HTMLElement
      expect(within(cell).getByRole('button', { name: 'Erase' })).toBeInTheDocument()
      expect(cell.style.verticalAlign).toBe('top')
      expect(cell.style.whiteSpace).toBe('nowrap')
      expect(cell.style.paddingBottom).toContain('var(--axis-moved-height')
    })

    it('shows every column and no moved lines when the columns fit', () => {
      fakeWidth(1000)
      const { container } = renderTable({ columns })

      expect(headerNames()).toEqual(['Headline', 'Amount', 'Comment'])
      expect(movedLines(container)).toEqual([])
    })

    // The name and note need 416 px and the amount 100 px, so 516 px fits in 530 px. The checkbox column's 32 px
    // from the theme does not, so the amount moves.
    it('moves the amount under its row when a bulk action takes the checkbox column', () => {
      fakeWidth(530)
      const { container } = renderTable({
        columns,
        bulkActions: [{ key: 'archive', labelKey: 'row.archive', onClick: vi.fn() }],
      })

      expect(headerNames()).not.toContain('Amount')
      expect(movedLines(container).map((line) => line.textContent)).toEqual(['Amount: 12'])
    })

    it('keeps every column at 530 px when there is no bulk action', () => {
      fakeWidth(530)
      const { container } = renderTable({ columns })

      expect(headerNames()).toEqual(['Headline', 'Amount', 'Comment'])
      expect(movedLines(container)).toEqual([])
    })
  })

  // The widths are faked as in 'too little room': a column needs the px of `needs` by its key, and a header that holds a
  // px width, as a shared one does, is as wide as that.
  describe('sharing the width left', () => {
    const needs: Record<string, number> = { first: 100, second: 100, third: 100, wide: 400, bar: 0 }
    const fixed = (key: string): AxisColumn<Row> => ({ ...amountColumn, key, title: key })
    const bar: AxisColumn<Row> = { ...amountColumn, key: 'bar', title: 'Bar', kind: 'fill' }

    function fakeWidth(width: number, onRead?: (element: HTMLElement) => void) {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
        onRead?.(this)
        const set = this.style.width
        return set.endsWith('px') ? Number.parseFloat(set) : (needs[this.dataset.columnKey ?? ''] ?? 40)
      })
    }
    const header = (name: string) => screen.getByRole('columnheader', { name })

    it('gives the data columns equal widths, while the checkboxes, the drag handles and the row actions keep their own', () => {
      fakeWidth(1000)
      const { container } = renderTable({
        columns: [fixed('first'), fixed('second'), fixed('third')],
        bulkActions: [{ key: 'archive', labelKey: 'row.archive', onClick: vi.fn() }],
        reorder: { onReorder: vi.fn(), nameOf: (row) => row.name ?? '' },
        rowActions: { configured: 1, actions: () => [deleteAction] },
      })

      // 1000 px less 32 px of checkboxes, 40 px of handles and 40 px of actions leaves 888 px for three columns.
      for (const name of ['first', 'second', 'third']) {
        expect(header(name)).toHaveStyle({ width: '296px' })
      }
      const [drag, actions] = [...container.querySelectorAll<HTMLElement>('th[data-column-key^="$"]')]
      expect(drag).toHaveStyle({ width: '1%' })
      expect(actions).toHaveStyle({ width: '1%' })
      // The cells under a shared header have no width of their own, which would stretch the column when it is measured.
      const firstRow = [...container.querySelector('tbody tr[data-row-key]')!.querySelectorAll<HTMLElement>('td')]
      expect(firstRow.map((cell) => cell.style.width)).toEqual(['', '1%', '', '', '', '1%'])
    })

    it('measures the columns with no width on any cell, so a share never counts as a need and the table settles', () => {
      const held: string[] = []
      fakeWidth(1000, (head) => {
        const table = head.closest('table')
        if (table?.style.width === 'max-content') {
          table
            .querySelectorAll<HTMLElement>('th, td')
            .forEach((cell) => cell.style.width && held.push(cell.style.width))
        }
      })
      const { container } = renderTable({ columns: [fixed('first'), fixed('second'), fixed('third')] })

      expect(held).toEqual([])
      // The widths are back when the measure is done.
      expect(header('first')).toHaveStyle({ width: '333px' })
      expect(container.querySelector('table')!.style.width).not.toBe('max-content')
    })

    it('lets a column that needs more than the equal share keep its width while the others share what is left', () => {
      fakeWidth(1000)
      renderTable({ columns: [fixed('first'), fixed('wide'), fixed('second')] })

      expect(header('wide')).toHaveStyle({ width: '1%' })
      expect(header('first')).toHaveStyle({ width: '300px' })
      expect(header('second')).toHaveStyle({ width: '300px' })
    })

    it('shares nothing when the columns fill the width', () => {
      fakeWidth(300)
      renderTable({ columns: [fixed('first'), fixed('second'), fixed('third')] })

      for (const name of ['first', 'second', 'third']) {
        expect(header(name)).toHaveStyle({ width: '1%' })
      }
    })

    it('keeps the fixed cells of a table with no header at their content', () => {
      fakeWidth(1000)
      renderTable({ columns: [fixed('first'), fixed('second')], headless: true })

      for (const cell of screen.getAllByRole('cell', { name: '12' })) {
        expect(cell).toHaveStyle({ width: '1%' })
      }
    })

    it('gives a fill column its share of the width left, nowrap and 120 px at least, and leaves fixed columns at their content', () => {
      fakeWidth(1000)
      renderTable({ columns: [fixed('first'), fixed('second'), bar] })

      expect(header('Bar')).toHaveStyle({ width: '100%', whiteSpace: 'nowrap' })
      const cell = screen.getAllByRole('cell', { name: '12' })[2]
      expect(cell).toHaveStyle({ width: '100%', whiteSpace: 'nowrap' })
      expect((cell.firstElementChild as HTMLElement).style.minWidth).toBe('120px')
      expect(header('first')).toHaveStyle({ width: '1%' })
      expect(header('second')).toHaveStyle({ width: '1%' })
    })

    it('shares the width in equal parts between a fill column and a free-text column', () => {
      fakeWidth(1000)
      renderTable({ columns: [nameColumn, fixed('first'), bar] })

      expect(header('Headline')).toHaveStyle({ width: '50%' })
      expect(header('Bar')).toHaveStyle({ width: '50%' })
      expect(header('first')).toHaveStyle({ width: '1%' })
    })

    it('moves a fill column under its row at narrow width and keeps the columns at their content when room returns', () => {
      // The fill column needs 120 px and its padding, which is 168 px, and each fixed column 100 px.
      fakeWidth(300)
      const props = { columns: [fixed('first'), fixed('second'), bar], pagination: false as const }
      const { container, rerender } = renderTable(props)

      expect(screen.queryByRole('columnheader', { name: 'Bar' })).not.toBeInTheDocument()
      expect(container.querySelector('[data-moved-cells]')).not.toBeNull()
      // The fixed columns that stay share the 300 px.
      expect(header('first')).toHaveStyle({ width: '150px' })

      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
      rerender(tableElement(props))

      expect(header('Bar')).toBeInTheDocument()
      expect(container.querySelector('[data-moved-cells]')).toBeNull()
      expect(header('first')).toHaveStyle({ width: '1%' })
      expect(header('second')).toHaveStyle({ width: '1%' })
    })
  })

  describe('title, compact and headless', () => {
    withAntdStyles()

    it('draws its title first at the left end of the toolbar, before the search box', () => {
      const searchable: AxisColumn<Row> = { ...nameColumn, searchText: (row) => row.name ?? '' }
      renderTable({
        columns: [searchable, amountColumn],
        view: { query: { page: 1, pageSize: 20, sort: null }, onChange: vi.fn() },
        pagination: undefined,
        title: <span>Lines</span>,
      })

      const title = screen.getByText('Lines')
      const search = screen.getByRole('searchbox', { name: text('shell.table.search') })
      expect(title.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(screen.getByTestId('axis-table-title').parentElement?.firstElementChild).toBe(
        screen.getByTestId('axis-table-title'),
      )
    })

    it('draws a toolbar for a table with only a title', () => {
      renderTable({ title: <span>Lines</span> })

      expect(screen.getByText('Lines')).toBeInTheDocument()
    })

    it('draws no header row when it is headless', () => {
      const { container } = renderTable({ headless: true })

      expect(container.querySelector('thead')).toBeNull()
      expect(screen.queryByRole('columnheader')).not.toBeInTheDocument()
      expect(screen.getByRole('cell', { name: 'Buy paper' })).toBeInTheDocument()
    })

    it('pads each side of a cell by spacing-sm when it is compact and spacing-lg otherwise', () => {
      const { spacing } = designTokensFor('light')
      // Ant Design gives the padding through a CSS variable that a rule names by the classes of the table's wrapper.
      const paddings = (compact: boolean) => {
        const { container, unmount } = renderTable({ compact })
        const wrapper = tableWrapper(container)
        const css = [...document.querySelectorAll('style')].map((style) => style.textContent ?? '').join('\n')
        const found = css
          .split('}')
          .filter((rule) =>
            [...wrapper.classList].some(
              (name) => name.startsWith('css-var-') && rule.split('{')[0].includes(`.${name}.`),
            ),
          )
          .map((rule) => rule.match(/--ant-table-cell-padding-inline:\s*([^;]*);/)?.[1])
          .find((value) => value !== undefined)
        unmount()
        return found
      }
      expect(paddings(true)).toBe(`${spacing.sm}px`)
      expect(paddings(false)).toBe(`${spacing.lg}px`)
    })
  })

  describe('spacing', () => {
    withAntdStyles()

    it('draws a paged table with no bottom margin on its pager, so the table ends where the pager ends', () => {
      const manyRows: Row[] = Array.from({ length: 25 }, (_, index) => ({
        id: String(index),
        name: `Item ${index}`,
        amount: index,
      }))
      const { container } = renderTable({
        dataSource: manyRows,
        pagination: { current: 1, pageSize: 20, total: manyRows.length, pageSizeOptions: [10, 20] },
      })

      const paginator = pager(container) as HTMLElement
      expect(paginator).not.toBeNull()
      // Ant Design's pager margin is `var(--ant-margin) 0`, which jsdom does not resolve. Only a bottom margin that the
      // pager's own style sets reads as 0px, so this is strict.
      expect(getComputedStyle(paginator).marginBottom).toBe('0px')
    })

    it('gives the padding around the empty text of an empty table, so the table keeps its height', () => {
      const { spacing } = designTokensFor('light')
      const { container } = renderTable({ dataSource: [], pagination: false })

      const padder = emptyState(container)?.parentElement as HTMLElement
      expect(padder).toBeTruthy()
      const style = getComputedStyle(padder)
      expect(style.paddingTop).toBe(`${spacing.xl}px`)
      expect(style.paddingBottom).toBe(`${spacing.xl}px`)
      expect(style.paddingLeft).toBe(`${spacing.xs}px`)
      expect(style.paddingRight).toBe(`${spacing.xs}px`)
    })
  })
})
