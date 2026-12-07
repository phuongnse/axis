import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import { badgeCount } from '../test/antd'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { AxisTable, type AxisColumn } from './AxisTable'
import { TextProvider } from './TextProvider'
import { platformCatalog, text } from '../test/texts'
import { useTableView, type TableViewOptions } from './useTableView'

interface Row {
  id: string
  name: string
  amount: number | null
  status: 'open' | 'done'
}

const catalogs = [platformCatalog]
const fields = [
  { name: 'name', type: 'text' },
  { name: 'amount', type: 'integer' },
  { name: 'status', type: 'enum' },
] as const
const statuses = [
  { value: 'open', label: 'Unresolved' },
  { value: 'done', label: 'Archived' },
]
const columns: AxisColumn<Row>[] = [
  {
    key: 'name',
    title: 'Headline',
    dataIndex: 'name',
    kind: 'freeText',
    searchText: (row) => row.name,
    sortValue: (row) => row.name,
    filter: { kind: 'text', value: (row) => row.name },
  },
  {
    key: 'amount',
    title: 'Amount',
    dataIndex: 'amount',
    kind: 'fixed',
    filter: { kind: 'number', value: (row) => row.amount },
  },
  {
    key: 'status',
    title: 'Phase',
    dataIndex: 'status',
    kind: 'fixed',
    filter: { kind: 'enum', value: (row) => row.status, options: statuses },
  },
]

function Harness({ rows }: { rows: Row[] }) {
  const { view, setView } = useTableView(fields, { pageSize: 20, columns: false })
  return (
    <AxisTable<Row>
      columns={columns}
      rowKey={(row) => row.id}
      dataSource={rows}
      view={{ query: view, onChange: setView, pageSizes: [10, 20] }}
    />
  )
}

function Address() {
  return <output data-testid="address">{useLocation().search}</output>
}

function mount(address = '/', rows: Row[] = notes) {
  return render(
    <MemoryRouter initialEntries={[address]}>
      <TextProvider catalogs={catalogs} development={false}>
        <Harness rows={rows} />
      </TextProvider>
      <Address />
    </MemoryRouter>,
  )
}

const notes: Row[] = [
  { id: '1', name: 'Pear', amount: 12, status: 'open' },
  { id: '2', name: 'Apple', amount: null, status: 'done' },
  { id: '3', name: 'Papaya', amount: 3, status: 'open' },
]

const parcels: Row[] = [
  { id: '1', name: 'Pear', amount: 12, status: 'open' },
  { id: '2', name: 'Papaya', amount: 3, status: 'open' },
  { id: '3', name: 'Paste', amount: 20, status: 'done' },
  { id: '4', name: 'Parsley', amount: null, status: 'open' },
  { id: '5', name: 'Panel', amount: 10, status: 'done' },
]

const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent)
const address = () => screen.getByTestId('address').textContent
const filterInAddress = () => JSON.parse(new URLSearchParams(address()!).get('filter')!) as unknown

/** Shows the view that the hook reads from the address, with the options the test gives. */
function ViewOnly({ options }: { options?: TableViewOptions }) {
  const { view } = useTableView(fields, options)
  return <output data-testid="view">{JSON.stringify(view)}</output>
}

function readView(search: string, options?: TableViewOptions) {
  render(
    <MemoryRouter initialEntries={[`/${search}`]}>
      <ViewOnly options={options} />
    </MemoryRouter>,
  )
  return JSON.parse(screen.getByTestId('view').textContent!) as {
    search?: string
    filter?: unknown
    columns?: string[]
  }
}

const nameFilter = JSON.stringify({ all: [{ field: 'name', op: 'contains', value: 'pa' }] })

describe('useTableView', () => {
  it('sorts from a header and searches the rows, keeps both in the address and shows the same rows again from it', async () => {
    const first = mount()
    expect(names()).toEqual(['Pear', 'Apple', 'Papaya'])

    await userEvent.click(screen.getByRole('columnheader', { name: 'Headline' }))
    expect(names()).toEqual(['Apple', 'Papaya', 'Pear'])
    expect(address()).toBe('?sort=name')

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'pa{Enter}')
    expect(names()).toEqual(['Papaya'])
    expect(address()).toBe('?search=pa&sort=name')
    first.unmount()

    mount('/?search=pa&sort=name')
    expect(names()).toEqual(['Papaya'])
    expect(screen.getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('pa')
  })

  it('sorts a header again in descending order', async () => {
    mount()

    await userEvent.click(screen.getByRole('columnheader', { name: 'Headline' }))
    await userEvent.click(screen.getByRole('columnheader', { name: 'Headline' }))
    expect(names()).toEqual(['Pear', 'Papaya', 'Apple'])
    expect(address()).toBe('?sort=-name')
  })

  it('goes back to page 1 on a new search', async () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      id: String(index),
      name: `Row ${index}`,
      amount: null,
      status: 'open' as const,
    }))
    mount('/?page=2', many)
    expect(names()).toHaveLength(5)
    expect(screen.getByText(text('shell.table.range', { from: 21, to: 25, total: 25 }))).toBeInTheDocument()

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'Row 1{Enter}')
    expect(address()).toBe('?search=Row+1')
    expect(screen.getByText(text('shell.table.range', { from: 1, to: 11, total: 11 }))).toBeInTheDocument()
  })

  it('applies a search on Enter, not on each key', async () => {
    mount()

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'pa')
    expect(names()).toHaveLength(3)
    expect(address()).toBe('')
  })

  it('applies a nested filter, keeps it in the address and shows the same rows again from it', async () => {
    const first = mount('/', parcels)
    expect(names()).toHaveLength(5)

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.contains'))
    await userEvent.type(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') }), 'pa')
    await clickInDialog(text('shell.table.filterAddGroup'))
    // The root group's switch comes first, so the nested group's is the last.
    await userEvent.click(
      within(dialog())
        .getAllByRole('radio', { name: text('shell.table.filterAny') })
        .at(-1)!,
    )
    await pick(text('shell.table.filterColumn'), 1, 'Amount')
    await pick(text('shell.table.filterOperator'), 1, text('shell.table.filterOp.gt'))
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: text('shell.table.filterValue') }), '10')
    // The nested group's buttons come before the root group's.
    await clickInDialog(text('shell.table.filterAddCondition'), 0)
    await pick(text('shell.table.filterColumn'), 2, 'Amount')
    await pick(text('shell.table.filterOperator'), 2, text('shell.table.filterOp.empty'))
    await userEvent.click(within(dialog()).getByRole('button', { name: text('shell.table.filterApply') }))

    await waitFor(() => expect(names()).toEqual(['Paste', 'Parsley']))
    const filter = {
      all: [
        { field: 'name', op: 'contains', value: 'pa' },
        {
          any: [
            { field: 'amount', op: 'gt', value: 10 },
            { field: 'amount', op: 'empty' },
          ],
        },
      ],
    }
    expect(filterInAddress()).toEqual(filter)
    first.unmount()

    mount(`/?${new URLSearchParams({ filter: JSON.stringify(filter) })}`, parcels)
    expect(names()).toEqual(['Paste', 'Parsley'])
    expect(screen.getByText(`Headline ${text('shell.table.filterOp.contains')} pa`)).toBeInTheDocument()
    expect(screen.getByText(text('shell.table.filterGroupAny', { count: 2 }))).toBeInTheDocument()
  })

  it('counts the conditions in force on the Filter button and leaves out a condition with no value', async () => {
    mount('/', parcels)
    expect(screen.getByRole('button', { name: text('shell.table.filter') })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.contains'))
    await userEvent.type(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') }), 'pa')
    await clickInDialog(text('shell.table.filterAddCondition'))
    await userEvent.click(within(dialog()).getByRole('button', { name: text('shell.table.filterApply') }))

    const filterButton = `${text('shell.table.filter')} 1`
    await waitFor(() => expect(screen.getByRole('button', { name: filterButton })).toBeInTheDocument())
    expect(badgeCount(screen.getByRole('button', { name: filterButton }))).toBe('1')
    expect(filterInAddress()).toEqual({ all: [{ field: 'name', op: 'contains', value: 'pa' }] })
    expect(screen.getAllByText(/^Headline /)).toHaveLength(1)
  })

  it('removes every chip and the filter from the address on Clear all', async () => {
    const filter = {
      all: [
        { field: 'name', op: 'contains', value: 'pa' },
        {
          any: [
            { field: 'amount', op: 'gt', value: 10 },
            { field: 'status', op: 'eq', value: 'open' },
          ],
        },
      ],
    }
    mount(`/?${new URLSearchParams({ filter: JSON.stringify(filter) })}`, parcels)
    expect(screen.getByText(`Headline ${text('shell.table.filterOp.contains')} pa`)).toBeInTheDocument()
    expect(screen.getByText(text('shell.table.filterGroupAny', { count: 2 }))).toBeInTheDocument()
    expect(names()).toEqual(['Papaya', 'Paste', 'Parsley'])

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filterClearAll') }))

    expect(screen.queryByText(`Headline ${text('shell.table.filterOp.contains')} pa`)).not.toBeInTheDocument()
    expect(screen.queryByText(text('shell.table.filterGroupAny', { count: 2 }))).not.toBeInTheDocument()
    expect(address()).toBe('')
    expect(names()).toHaveLength(5)
  })

  it('removes one chip with its close button', async () => {
    const filter = {
      all: [
        { field: 'name', op: 'contains', value: 'pa' },
        { field: 'status', op: 'eq', value: 'done' },
      ],
    }
    mount(`/?${new URLSearchParams({ filter: JSON.stringify(filter) })}`, parcels)
    expect(names()).toEqual(['Paste', 'Panel'])

    await userEvent.click(screen.getAllByRole('button', { name: text('shell.table.filterRemove') })[0])

    expect(screen.queryByText(`Headline ${text('shell.table.filterOp.contains')} pa`)).not.toBeInTheDocument()
    expect(screen.getByText(`Phase ${text('shell.table.filterOp.eq')} Archived`)).toBeInTheDocument()
    expect(filterInAddress()).toEqual({ all: [{ field: 'status', op: 'eq', value: 'done' }] })
  })
  it('reads search, filter and columns from the address when no option is given', () => {
    const view = readView(`?search=pa&filter=${encodeURIComponent(nameFilter)}&columns=status`)

    expect(view.search).toBe('pa')
    expect(view.filter).toEqual({ all: [{ field: 'name', op: 'contains', value: 'pa' }] })
    expect(view.columns).toEqual(['name', 'status'])
  })

  it('drops the search from the address with { search: false } and still reads the filter', () => {
    const view = readView(`?search=pa&filter=${encodeURIComponent(nameFilter)}`, { search: false })

    expect(view.search).toBeUndefined()
    expect(view.filter).toEqual({ all: [{ field: 'name', op: 'contains', value: 'pa' }] })
  })

  it('drops the columns from the address with { columns: false } and still reads the search', () => {
    const view = readView('?search=pa&columns=status', { columns: false })

    expect(view.search).toBe('pa')
    expect(view.columns).toBeUndefined()
  })
})
