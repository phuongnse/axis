import { BulbOutlined, CheckOutlined, CloseOutlined, ExclamationOutlined, MinusOutlined } from '@ant-design/icons'
import type { ComponentType } from 'react'
import { fillText } from './fillText'
import type { StatusTone } from './StatusTag'
import { toneIconColours } from './statusTones'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/** The kinds of a review's item: a finding that blocks or only suggests, and an outcome that is met, not met or skipped. */
export type ReviewMarkKind = 'blocking' | 'suggestion' | 'met' | 'notMet' | 'skipped'

/** Each kind's icon, tone and words. The words are a text key, and the colon after them comes from the lead text. */
const marks: Record<ReviewMarkKind, { icon: ComponentType; tone: StatusTone; word: string }> = {
  blocking: { icon: ExclamationOutlined, tone: 'danger', word: 'shell.studio.aiRequest.finding.blocking' },
  suggestion: { icon: BulbOutlined, tone: 'attention', word: 'shell.studio.aiRequest.finding.suggestion' },
  met: { icon: CheckOutlined, tone: 'success', word: 'shell.studio.aiRequest.outcome.met' },
  notMet: { icon: CloseOutlined, tone: 'danger', word: 'shell.studio.aiRequest.outcome.notMet' },
  skipped: { icon: MinusOutlined, tone: 'muted', word: 'shell.studio.aiRequest.outcome.skipped' },
}

/**
 * The lead of a review's item, see docs/reference/ai-authoring-in-studio.md#what-the-review-found: an outlined icon in its
 * tone's icon colour, then the kind's word and a colon in the text colour. The icon is hidden from assistive technology,
 * which reads the word. The word and its colon come from one text, `{word}:`, and the icon takes its colour from
 * `toneIconColours`, see docs/reference/shared-widgets.md#which-widget. Data attributes pass to the lead, and `data-kind`
 * names the kind.
 */
export function ReviewMark({ kind, ...data }: { kind: ReviewMarkKind } & Record<`data-${string}`, string | undefined>) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const { icon: Icon, tone, word } = marks[kind]
  return (
    <span data-kind={kind} {...data}>
      <span aria-hidden="true" style={{ color: colour[toneIconColours[tone]], marginInlineEnd: spacing.xs }}>
        <Icon />
      </span>
      {fillText(t('shell.studio.aiRequest.reviewMark.lead'), { word: t(word) })}
    </span>
  )
}
