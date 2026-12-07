import { within } from '@testing-library/react'
import { expect } from 'vitest'
import { isSortableHeader, pager } from './antd'
import { text } from './texts'

/**
 * Checks that the table in the container is a small table: no Search, Filter, Columns, Views or Refresh control, no
 * header sort, no pager and no table toolbar. Pass the element with the table's test id, which holds its toolbar too.
 * Its actions sit on the heading row of their part instead, see docs/reference/tables.md#tables.
 */
export function expectSmallTable(container: HTMLElement) {
  const scope = within(container)

  expect(scope.queryAllByRole('searchbox')).toHaveLength(0)
  for (const key of [
    'shell.table.filter',
    'shell.table.columns',
    'shell.table.views',
    'shell.table.refresh',
  ] as const) {
    expect(scope.queryByRole('button', { name: text(key) })).not.toBeInTheDocument()
  }
  expect(scope.queryAllByRole('columnheader').filter(isSortableHeader)).toHaveLength(0)
  expect(pager(container)).toBeNull()
  expect(scope.queryByTestId('axis-table-actions')).not.toBeInTheDocument()
}

/**
 * The heading row of a part: the row that holds the part's heading and, on its right, its action, see
 * docs/reference/actions-and-controls.md#buttons.
 */
export function headingRowOf(region: HTMLElement): HTMLElement {
  const heading = within(region).getByRole('heading', { level: 2 })
  return heading.parentElement!.parentElement!
}
