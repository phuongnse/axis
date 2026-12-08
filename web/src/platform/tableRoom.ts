/** Which columns move under their row first, see docs/reference/tables.md#tables. */
export type ColumnPriority = 'low' | 'high'

/** A shown column as the room measures it: its key, the width it needs in px and its priority. */
export interface RoomColumn {
  key: string
  width: number
  priority?: ColumnPriority
}

const rank = { low: 0, unset: 1, high: 2 }

/**
 * Decides which columns move under their row when a table is too narrow, see
 * docs/reference/tables.md#tables. `available` is the table's width and `others` the width of what is
 * not a data column, such as the checkboxes and the row actions. Columns move `low` first, then those without a
 * priority, then `high`, and within each group from the right. The first column never moves. `scrolls` is true when
 * the columns that stay still do not fit. A table with no width yet moves nothing. `moved` is in moving order.
 */
export function makeRoom(
  available: number,
  others: number,
  columns: readonly RoomColumn[],
): { moved: string[]; scrolls: boolean } {
  if (available <= 0) {
    return { moved: [], scrolls: false }
  }
  const order = columns
    .map((column, index) => ({ column, index }))
    .filter(({ index }) => index > 0)
    .sort((a, b) => rank[a.column.priority ?? 'unset'] - rank[b.column.priority ?? 'unset'] || b.index - a.index)
  let needed = others + columns.reduce((sum, column) => sum + column.width, 0)
  const moved: string[] = []
  for (const { column } of order) {
    if (needed <= available) {
      break
    }
    moved.push(column.key)
    needed -= column.width
  }
  return { moved, scrolls: needed > available }
}

/**
 * Shares the width a table has left between its fixed data columns so they are of equal width, see
 * docs/reference/tables.md#tables. `available` is the table's width, `others` the width of what takes no share, such as
 * the checkboxes, the drag handles and the row actions, and `columns` the staying data columns with the width each needs.
 * A column that needs more than the equal share keeps its own width, and the others share what is left, until none
 * needs more. The result holds a whole number of px, rounded down, for the columns that share. It is empty when no
 * width is left.
 */
export function shareFixedWidths(
  available: number,
  others: number,
  columns: readonly RoomColumn[],
): Map<string, number> {
  const shares = new Map<string, number>()
  const total = columns.reduce((sum, column) => sum + column.width, 0)
  if (available <= 0 || columns.length === 0 || available - others <= total) {
    return shares
  }
  let sharing = columns
  let left = available - others
  let share = left / sharing.length
  for (;;) {
    const wide = sharing.filter((column) => column.width > share)
    if (wide.length === 0) {
      break
    }
    left -= wide.reduce((sum, column) => sum + column.width, 0)
    sharing = sharing.filter((column) => column.width <= share)
    share = left / sharing.length
  }
  for (const column of sharing) {
    shares.set(column.key, Math.floor(share))
  }
  return shares
}
