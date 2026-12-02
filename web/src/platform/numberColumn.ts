/**
 * What a column of numbers in `AxisTable` spreads in: its cells on the right, in digits of equal width, so the digits
 * line up, see docs/reference/tables.md#tables.
 */
export const numberColumn = {
  align: 'right',
  onCell: () => ({ style: { fontVariantNumeric: 'tabular-nums' } }),
} as const
