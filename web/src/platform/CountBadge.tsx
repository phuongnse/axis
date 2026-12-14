import { Badge } from 'antd'
import type { ReactNode } from 'react'

/**
 * A count drawn on the corner of what it counts, such as the bell's unread count or a table's number of filter
 * conditions, see docs/reference/shared-widgets.md#which-widget. It draws nothing at 0, and it has no margin of its
 * own. The one way to draw a count: no other widget passes `count` to Ant Design's `Badge`.
 */
export function CountBadge({
  count,
  offset,
  children,
}: {
  count: number
  /** Moves the count from the corner, as Ant Design's `Badge` takes it. */
  offset?: [number, number]
  children: ReactNode
}) {
  return (
    <Badge count={count} size="small" offset={offset}>
      {children}
    </Badge>
  )
}
