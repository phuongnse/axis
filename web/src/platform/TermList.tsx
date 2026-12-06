import type { ReactNode } from 'react'
import { ColumnGrid, ColumnGridCell } from './ColumnGrid'
import { useDesignTokens } from './themeMode'

export interface Term {
  key: string
  term: ReactNode
  value: ReactNode
  /** The columns the fact spans on the grid of twelve. Unset it is 12, one fact to a row. Not used with `row`. */
  width?: number
  /**
   * Proposed (#5120): Takes a full line of its own inside a `row` strip, for a prose or long value such as a release's
   * Note, while the short facts stay side by side in the same list. Ignored when `row` is false.
   */
  full?: boolean
}

interface TermListProps {
  terms: readonly Term[]
  /**
   * Proposed (#5120): A strip of short heading facts in one wrapping line, each as wide as its content (with `full`
   * facts on a line of their own), instead of one fact to a row on the 12-column grid.
   */
  row?: boolean
}

/**
 * A list of facts, each a term over its value, see docs/reference/actions-and-controls.md#fields and #5120. With `row`
 * it draws a horizontal wrapping strip of facts (each short fact sized to its content, wrapping safely when wider than
 * its container, and any `full` fact spanning a full line). Without `row` it lays out one fact to a row (or by `width`)
 * on the shared {@link ColumnGrid}, for blocks, dialogs, narrow side panels and `DetailWidget`.
 */
export function TermList({ terms, row = false }: TermListProps) {
  const { spacing, colour, type } = useDesignTokens()
  const termStyle = { fontWeight: 500, color: colour.textMuted, fontSize: type.fontSize, lineHeight: '22px' }
  const valueStyle = {
    margin: '6px 0 0',
    fontSize: type.fontSize,
    lineHeight: '22px',
    color: colour.text,
    overflowWrap: 'anywhere' as const,
  }

  if (row) {
    return (
      <dl
        style={{
          margin: 0,
          display: 'flex',
          flexWrap: 'wrap',
          columnGap: spacing.xl,
          rowGap: spacing.md,
        }}
      >
        {terms.map((fact) => (
          <div key={fact.key} style={fact.full ? { flex: '1 0 100%', minWidth: 0 } : { flex: '0 1 auto', minWidth: 0 }}>
            <dt style={termStyle}>{fact.term}</dt>
            <dd style={valueStyle}>{fact.value}</dd>
          </div>
        ))}
      </dl>
    )
  }

  return (
    <ColumnGrid as="dl">
      {terms.map((fact) => (
        <ColumnGridCell key={fact.key} width={fact.width ?? 12}>
          <dt style={termStyle}>{fact.term}</dt>
          <dd style={valueStyle}>{fact.value}</dd>
        </ColumnGridCell>
      ))}
    </ColumnGrid>
  )
}
