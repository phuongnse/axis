import { Alert, type AlertProps } from 'antd'
import type { ReactNode, Ref } from 'react'
import { useAlertIconStyles } from './antTheme'

export type AlertKind = 'info' | 'success' | 'warning' | 'error'

type Base = Omit<AlertProps, 'type' | 'showIcon' | 'icon' | 'title' | 'message' | 'role' | 'styles'>

/**
 * A message on a page, a form or a dialog, see docs/reference/shared-widgets.md#which-widget. It always shows the
 * kind's icon, so the kind is never told by colour alone. The icon sits on the first line of a message that wraps, in
 * its kind's text colour.
 *
 * Proposed (#4253): accepts `focusRef` to render one shared focusable wrapper (`tabIndex={-1}`) around Ant Design's
 * alert instead of callers wrapping `AxisAlert` repeatedly.
 */
export function AxisAlert({
  kind,
  message,
  focusRef,
  'data-testid': testId,
  ...rest
}: Base & {
  kind: AlertKind
  message: ReactNode
  focusRef?: Ref<HTMLDivElement>
  'data-testid'?: string
}) {
  const icons = useAlertIconStyles()
  const alert = (
    <Alert
      {...rest}
      data-testid={focusRef ? undefined : testId}
      type={kind}
      showIcon
      title={message}
      styles={{ root: { alignItems: 'flex-start' }, icon: icons[kind] }}
    />
  )
  return focusRef ? (
    <div ref={focusRef} tabIndex={-1} data-testid={testId}>
      {alert}
    </div>
  ) : (
    alert
  )
}
