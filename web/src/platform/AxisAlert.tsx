import { Alert, type AlertProps, type AlertRef } from 'antd'
import type { ReactNode, RefObject } from 'react'
import { useAlertIconStyles } from './antTheme'

export type AlertKind = 'info' | 'success' | 'warning' | 'error'

type Base = Omit<AlertProps, 'type' | 'showIcon' | 'icon' | 'title' | 'message' | 'role' | 'styles'>

/**
 * A message on a page, a form or a dialog, see docs/reference/shared-widgets.md#which-widget. It always shows the
 * kind's icon, so the kind is never told by colour alone. The icon sits on the first line of a message that wraps, in
 * its kind's text colour. `focusRef` holds the alert's element, so a caller can focus it, see
 * docs/reference/studio-resource-form.md#save-bar.
 */
export function AxisAlert({
  kind,
  message,
  focusRef,
  ...rest
}: Base & { kind: AlertKind; message: ReactNode; focusRef?: RefObject<HTMLElement | null> }) {
  const icons = useAlertIconStyles()
  const ref =
    focusRef &&
    ((alert: AlertRef | null) => {
      focusRef.current = alert?.nativeElement ?? null
    })
  return (
    <Alert
      {...rest}
      ref={ref}
      type={kind}
      showIcon
      title={message}
      styles={{ root: { alignItems: 'flex-start' }, icon: icons[kind] }}
    />
  )
}
