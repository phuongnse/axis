import type { ReactNode, Ref } from 'react'
import { AxisAlert } from './AxisAlert'
import { AxisButton } from './AxisButton'

/**
 * Stale-version conflict warning with its Reload action, shared by `FormWidget` and Studio editors.
 *
 * Proposed (#4253): shares one conflict alert layout across every editor instead of repeating `AxisAlert` + Reload.
 */
export function ConflictAlert({
  message,
  reloadText,
  onReload,
  focusRef,
  'data-testid': testId,
}: {
  message: string
  reloadText: string
  onReload: () => void
  focusRef?: Ref<HTMLDivElement>
  'data-testid'?: string
}): ReactNode {
  return (
    <AxisAlert
      focusRef={focusRef}
      data-testid={testId}
      kind="warning"
      message={message}
      action={
        <AxisButton role="secondary" onClick={onReload}>
          {reloadText}
        </AxisButton>
      }
    />
  )
}
