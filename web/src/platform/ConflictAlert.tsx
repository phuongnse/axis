import type { ReactNode } from 'react'
import { AxisAlert } from './AxisAlert'
import { AxisButton } from './AxisButton'
import { useText } from './texts'

/**
 * The stale-version message with Reload, see docs/reference/actions-and-controls.md#messages. Someone else saved the
 * `subject` since it was loaded, a record on a site's form or a file in Studio, and Reload reads it again. It owns its text,
 * so a caller names the subject and builds none, see docs/reference/shared-widgets.md#the-rule.
 */
export function ConflictAlert({
  subject,
  onReload,
  'data-testid': testId,
}: {
  subject: 'record' | 'file'
  onReload: () => void
  'data-testid'?: string
}): ReactNode {
  const t = useText()
  const record = subject === 'record'
  return (
    <AxisAlert
      data-testid={testId}
      kind="warning"
      message={t(record ? 'shell.form.conflict' : 'shell.studio.conflict')}
      action={
        <AxisButton role="secondary" onClick={onReload}>
          {t(record ? 'shell.form.reload' : 'shell.studio.reload')}
        </AxisButton>
      }
    />
  )
}
