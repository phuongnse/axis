import type { ReactNode } from 'react'
import { AxisButton } from './AxisButton'
import { fillText } from './fillText'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/**
 * A count of problems in the danger tone, see docs/reference/studio-resource-form.md#save-bar. It reads "1 problem" or
 * "{count} problems", and draws nothing at zero. A click goes to the first problem, which the caller decides. The save
 * bar and a Studio JSON view's toolbar both draw it, so the count reads alike.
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
    <AxisButton role="subtle" style={{ color: colour.dangerText }} data-testid={testId} onClick={onClick}>
      {count === 1 ? t('shell.studio.jsonView.problem') : fillText(t('shell.studio.jsonView.problems'), { count })}
    </AxisButton>
  )
}
