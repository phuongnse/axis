import { BulbOutlined, CheckOutlined, CloseOutlined, ExclamationOutlined, MinusOutlined } from '@ant-design/icons'
import type { ComponentType } from 'react'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/** The lead of a review's item: a finding's kind or an outcome of a criterion or a checklist item. */
export type ReviewMarkKind = 'blocking' | 'suggestion' | 'met' | 'notMet' | 'skipped'

const icons: Record<ReviewMarkKind, ComponentType<{ style?: React.CSSProperties; 'aria-hidden'?: boolean }>> = {
  blocking: ExclamationOutlined,
  suggestion: BulbOutlined,
  met: CheckOutlined,
  notMet: CloseOutlined,
  skipped: MinusOutlined,
}

/**
 * The lead of a review's item, as an outlined icon and a word with its colon, see
 * docs/reference/ai-authoring-in-studio.md#what-the-review-found: Blocking, Suggestion, Met, Not met or Skipped. Only the
 * icon takes the colour, `spacing-xs` before the word, and it is hidden from assistive technology, which reads the word.
 * The word stays in the text colour and is bold, as a lead is.
 */
export function ReviewMark({ kind }: { kind: ReviewMarkKind }) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const tint: Record<ReviewMarkKind, string> = {
    blocking: colour.dangerText,
    suggestion: colour.warningText,
    met: colour.successText,
    notMet: colour.dangerText,
    skipped: colour.textMuted,
  }
  const Icon = icons[kind]
  return (
    <span style={{ fontWeight: 600 }}>
      <Icon aria-hidden style={{ color: tint[kind], marginRight: spacing.xs }} />
      {t(`shell.studio.aiRequest.reviewMark.${kind}`)}:
    </span>
  )
}
