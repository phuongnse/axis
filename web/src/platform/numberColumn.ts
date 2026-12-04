import type { AxisColumn } from './AxisTable'

/**
 * Puts a column of numbers on the right in digits of equal width, in its header and its cells, see
 * docs/reference/tables.md#tables. Spread it into a column of an {@link AxisTable}.
 */
export const numberColumn: Pick<AxisColumn<unknown>, 'align' | 'onCell'> = {
  align: 'right',
  onCell: () => ({ style: { fontVariantNumeric: 'tabular-nums' } }),
}
