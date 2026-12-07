import { HolderOutlined } from '@ant-design/icons'
import { useContext } from 'react'
import { AxisButton } from './AxisButton'
import { RowGripContext } from './tableReorderGrip'

/**
 * The handle that starts a row's drag, by mouse or keyboard, see docs/reference/tables.md#tables. It is a subtle icon
 * button named Drag to reorder. It is off while the table's search or filter hides rows, and then its name and tooltip
 * give the reason, because a disabled button cannot take focus and its name is all a screen reader user can learn. It is
 * also off until the drag code has loaded.
 */
export function ReorderHandle({ off }: { off: boolean }) {
  const grip = useContext(RowGripContext)
  const active = grip !== null && !off
  return (
    <AxisButton
      role="subtle"
      size="small"
      icon={<HolderOutlined />}
      nameKey={off ? 'shell.table.reorderOff' : 'shell.table.dragToReorder'}
      disabled={!active}
      ref={active ? grip.ref : undefined}
      style={{ touchAction: 'none', ...(active ? { cursor: 'grab' } : {}) }}
      {...(active ? grip.handlers : {})}
    />
  )
}
