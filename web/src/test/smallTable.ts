import { within } from '@testing-library/react'
import { expect } from 'vitest'
import { isSortableHeader, pager } from './antd'
import { text } from './texts'

/**
 * Asserts that the table in `element` is a small table: no Search, Filter, Columns, Views or Refresh, no header sort and
 * no pager, see docs/reference/tables.md#tables. Pass the element with the table's test id, which holds its toolbar too.
 */
export function expectNoViewControls(element: HTMLElement) {
  const scope = within(element)
  expect(scope.queryByRole('searchbox')).toBeNull()
  for (const key of [
    'shell.table.filter',
    'shell.table.columns',
    'shell.table.views',
    'shell.table.refresh',
  ] as const) {
    expect(scope.queryByRole('button', { name: text(key) })).toBeNull()
  }
  expect(scope.queryAllByRole('columnheader').filter(isSortableHeader)).toEqual([])
  expect(pager(element)).toBeNull()
}
