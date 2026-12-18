import type { ReactNode } from 'react'
import { ColumnGrid, ColumnGridCell } from './ColumnGrid'
import { useDesignTokens } from './themeMode'

export interface Term {
  key: string
  term: ReactNode
  value: ReactNode
  /** The columns the fact spans on the grid of twelve. Unset it is 12, one fact to a row. Not used with `row`. */
  width?: number
  /** A long or prose fact that takes a full line of its own inside a `row` strip, beneath the short facts. Without `row` it has no effect. */
  full?: boolean
}

interface TermListProps {
  terms: readonly Term[]
  /** A strip of facts in one wrapping line, each as wide as its content, instead of one fact to a row. */
  row?: boolean
}

/**
 * A list of facts, each a term over its value, see docs/reference/actions-and-controls.md#facts. It gives each fact a
 * row of its own on the shared {@link ColumnGrid}, or with `row` draws a strip of facts in one line. A `full` fact in a
 * strip takes a line of its own, so a strip's facts keep their order and a `full` fact goes last.
 */
export function TermList({ terms, row = false }: TermListProps) {
  const { spacing, colour, type } = useDesignTokens()
  const termStyle = {
    fontWeight: 500,
    color: colour.textMuted,
    fontSize: type.fontSize,
    lineHeight: `${type.lineHeight}px`,
  }
  // A long unbroken value wraps inside its fact, so it cannot push the page sideways.
  const valueStyle = {
    margin: '6px 0 0',
    fontSize: type.fontSize,
    lineHeight: `${type.lineHeight}px`,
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
          <div key={fact.key} style={{ flex: fact.full ? '1 0 100%' : '0 1 auto', minWidth: 0 }}>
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
