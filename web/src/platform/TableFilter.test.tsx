import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { dialogBox } from '../test/antd'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { platformCatalog, text } from '../test/texts'
import { designTokensFor, sizeTokens } from './designTokens'
import { TableFilterButton, TableFilterChips, type FilterColumn } from './TableFilter'
import { TextProvider } from './TextProvider'
import type { FilterGroup } from './tableFilterModel'

const columns: FilterColumn[] = [
  { key: 'name', title: 'Headline', kind: 'text' },
  {
    key: 'status',
    title: 'Phase',
    kind: 'enum',
    options: [
      { value: 'open', label: 'Unresolved' },
      { value: 'done', label: 'Archived' },
    ],
  },
  { key: 'amount', title: 'Amount', kind: 'number' },
  { key: 'due', title: 'Due', kind: 'date' },
]

const { colour } = designTokensFor('light')

function renderButton(filter?: FilterGroup) {
  const onApply = vi.fn()
  render(
    <TextProvider catalogs={[platformCatalog]} development={false}>
      <TableFilterButton columns={columns} filter={filter} onApply={onApply} />
    </TextProvider>,
  )
  return onApply
}

async function openDialog() {
  await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
}

/** The rows of the dialog, the nested ones too, in the order they are drawn. */
const rows = () => within(dialog()).getAllByTestId('table-filter-row')

/** The conjunction cell of a row: Where, the Match picker, or the word the group repeats. */
const leadOf = (row: HTMLElement) => row.children[0] as HTMLElement

describe('TableFilter', () => {
  it('opens the dialog at the large width of 880 px', async () => {
    renderButton()
    await openDialog()

    expect(dialogBox(dialog()).style.width).toBe(`${sizeTokens.dialog.large}px`)
  })

  it('starts row 1 with a muted Where and shows no Match picker while the group has one row', async () => {
    renderButton()
    await openDialog()

    expect(leadOf(rows()[0])).toHaveTextContent(text('shell.table.filterWhere'))
    expect(leadOf(rows()[0]).firstElementChild).toHaveStyle({ color: colour.textMuted })
    expect(within(dialog()).queryByRole('combobox', { name: text('shell.table.filterJoin') })).not.toBeInTheDocument()
  })

  it('shows the Match picker on row 2 and repeats the chosen word on row 3 and later', async () => {
    renderButton()
    await openDialog()
    await clickInDialog(text('shell.table.filterAddCondition'))
    await clickInDialog(text('shell.table.filterAddCondition'))

    expect(rows()).toHaveLength(3)
    expect(leadOf(rows()[0])).toHaveTextContent(text('shell.table.filterWhere'))
    expect(
      within(leadOf(rows()[1])).getByRole('combobox', { name: text('shell.table.filterJoin') }),
    ).toBeInTheDocument()
    expect(leadOf(rows()[2])).toHaveTextContent(text('shell.table.filterAnd'))
  })

  it('applies the rows as any when Match is set to or, and repeats or on row 3', async () => {
    const onApply = renderButton()
    await openDialog()
    await userEvent.type(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') }), 'pa')
    await clickInDialog(text('shell.table.filterAddCondition'))
    await pick(text('shell.table.filterColumn'), 1, 'Amount')
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: text('shell.table.filterValue') }), '10')
    await clickInDialog(text('shell.table.filterAddCondition'))
    await pick(text('shell.table.filterColumn'), 2, 'Phase')
    await pick(text('shell.table.filterValue'), 0, 'Unresolved')
    await pick(text('shell.table.filterJoin'), 0, text('shell.table.filterOr'))

    expect(leadOf(rows()[2])).toHaveTextContent(text('shell.table.filterOr'))
    await userEvent.click(within(dialog()).getByRole('button', { name: text('shell.table.filterApply') }))
    expect(onApply).toHaveBeenCalledWith({
      any: [
        { field: 'name', op: 'eq', value: 'pa' },
        { field: 'amount', op: 'eq', value: 10 },
        { field: 'status', op: 'eq', value: 'open' },
      ],
    })
  })

  it('offers Add group at the root only, so a nested group has Add condition and no Add group', async () => {
    renderButton()
    await openDialog()
    expect(within(dialog()).getAllByRole('button', { name: text('shell.table.filterAddGroup') })).toHaveLength(1)
    await clickInDialog(text('shell.table.filterAddGroup'))

    const frame = within(dialog()).getByTestId('table-filter-group')
    expect(within(frame).getByRole('button', { name: text('shell.table.filterAddCondition') })).toBeInTheDocument()
    expect(within(frame).queryByRole('button', { name: text('shell.table.filterAddGroup') })).not.toBeInTheDocument()
  })

  it('renders a filter nested two levels deep from the filter prop, frames it, edits it and applies the edit', async () => {
    const onApply = renderButton({
      all: [
        { field: 'name', op: 'contains', value: 'pa' },
        {
          any: [{ field: 'amount', op: 'gt', value: 10 }, { all: [{ field: 'name', op: 'eq', value: 'x' }] }],
        },
      ],
    })
    // The Filter button names the three conditions in force, so its name ends with that count.
    await userEvent.click(screen.getByRole('button', { name: `${text('shell.table.filter')} 3` }))

    const frames = () => within(dialog()).getAllByTestId('table-filter-group')
    expect(frames()).toHaveLength(2)
    expect(frames()[0]).toHaveStyle({ background: colour.fillSubtle })
    expect(frames()[1]).toHaveStyle({ background: colour.surface })
    for (const frame of frames()) {
      expect(within(frame).queryByRole('button', { name: text('shell.table.filterAddGroup') })).not.toBeInTheDocument()
    }

    const deepValue = within(frames()[1]).getByRole('textbox', { name: text('shell.table.filterValue') })
    await userEvent.clear(deepValue)
    await userEvent.type(deepValue, 'y')
    await userEvent.click(within(dialog()).getByRole('button', { name: text('shell.table.filterApply') }))

    expect(onApply).toHaveBeenCalledWith({
      all: [
        { field: 'name', op: 'contains', value: 'pa' },
        {
          any: [{ field: 'amount', op: 'gt', value: 10 }, { all: [{ field: 'name', op: 'eq', value: 'y' }] }],
        },
      ],
    })
  })

  it('gives a one-row nested group no Match picker and frames it in fillSubtle', async () => {
    renderButton()
    await openDialog()
    await clickInDialog(text('shell.table.filterAddGroup'))

    const frames = () => within(dialog()).getAllByTestId('table-filter-group')
    expect(frames()).toHaveLength(1)
    expect(frames()[0]).toHaveStyle({ background: colour.fillSubtle })
    expect(
      within(frames()[0]).queryByRole('combobox', { name: text('shell.table.filterJoin') }),
    ).not.toBeInTheDocument()
  })

  it('wraps a condition onto a second line through flex wrap, with column and operator at least 120 px and value 140 px', async () => {
    renderButton()
    await openDialog()

    const condition = rows()[0].children[1] as HTMLElement
    expect(condition).toHaveStyle({ display: 'flex', flexWrap: 'wrap' })
    const [column, operator, value] = Array.from(condition.children) as HTMLElement[]
    expect(column).toHaveStyle({ minWidth: '120px', flexGrow: '1.1' })
    expect(operator).toHaveStyle({ minWidth: '120px', flexGrow: '1' })
    expect(value).toHaveStyle({ minWidth: '140px', flexGrow: '1.3' })
  })

  it('removes a condition with Remove and a nested group with Remove group, both with the trash icon', async () => {
    renderButton()
    await openDialog()
    await clickInDialog(text('shell.table.filterAddGroup'))

    const groupRemovers = within(dialog()).getAllByRole('button', { name: text('shell.table.filterRemoveGroup') })
    const removers = within(dialog()).getAllByRole('button', { name: text('shell.table.filterRemove') })
    expect(groupRemovers).toHaveLength(1)
    expect(removers).toHaveLength(2)
    for (const button of [...groupRemovers, ...removers]) {
      expect(button.querySelector('.anticon-delete')).not.toBeNull()
    }

    await userEvent.click(groupRemovers[0])
    expect(
      within(dialog()).queryByRole('button', { name: text('shell.table.filterRemoveGroup') }),
    ).not.toBeInTheDocument()
    expect(within(dialog()).getAllByRole('button', { name: text('shell.table.filterRemove') })).toHaveLength(1)
  })

  it('leaves an empty spacer in place of the value for an operator that takes none', async () => {
    renderButton()
    await openDialog()
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.empty'))

    // The spacer is the last track of the condition's row, after the column and operator tracks.
    const condition = rows()[0].children[1] as HTMLElement
    const spacer = condition.lastElementChild as HTMLElement
    expect(spacer).toHaveAttribute('aria-hidden', 'true')
    expect(spacer).toBeEmptyDOMElement()
    expect(spacer).toHaveStyle({ minWidth: '0' })
    expect(condition.children).toHaveLength(3)
  })

  it('names a chip of a nested group Remove group and a chip of a condition Remove', () => {
    const filter: FilterGroup = {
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
    render(
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <TableFilterChips columns={columns} filter={filter} locale="en" onChange={vi.fn()} />
      </TextProvider>,
    )

    expect(screen.getByRole('button', { name: text('shell.table.filterRemove') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.table.filterRemoveGroup') })).toBeInTheDocument()
    expect(screen.getByText(text('shell.table.filterGroupAny', { count: 2 }))).toBeInTheDocument()
  })
})
