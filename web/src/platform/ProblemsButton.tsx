import type { ReactNode } from 'react'
import { AxisButton } from './AxisButton'
import { fillText } from './fillText'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/**
 * Interactive problem-count control shown on an action or tab bar to jump to the first problem.
 *
 * Proposed (#4253): shared by `SaveBar` and `StudioEditor`'s JSON toolbar so both format and colour the count alike.
 */
export function ProblemsButton({
  count,
  onClick,
  'data-testid': testId,
}: {
  count: number
  onClick: () => void
  'data-testid'?: string
}): ReactNode {
  const t = useText()
  const { colour } = useDesignTokens()
  if (count <= 0) {
    return null
  }
  return (
    <AxisButton role="subtle" data-testid={testId} style={{ color: colour.dangerText }} onClick={onClick}>
      {count === 1 ? t('shell.studio.jsonView.problem') : fillText(t('shell.studio.jsonView.problems'), { count })}
    </AxisButton>
  )
}
