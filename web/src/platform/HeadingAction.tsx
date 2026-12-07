import { createPortal } from 'react-dom'
import { useContext, type ReactNode } from 'react'
import { TitleRowActions } from './AxisButton'
import { HeadingActionSlot } from './headingActionSlot'
import type { AxisAction } from './menuActions'

/**
 * Actions of a widget nested in a part or a field group, drawn on the right of that part's or group's heading row from
 * wherever in it they are written, see docs/reference/shared-widgets.md#which-widget. They are drawn through
 * `TitleRowActions`, so `fold` works as it does there. They draw nothing where {@link HeadingActionSlot} is `null`:
 * `PartBoundary` resets it, so what is inside a dialog or a tile never reaches a heading outside it, and a part or a field
 * group with an `action` of its own keeps that action.
 */
export function HeadingAction({
  children,
  fold,
}: {
  children?: ReactNode
  /** The actions that fold into one More actions menu from three actions on, see `TitleRowActions`. */
  fold?: AxisAction[]
}) {
  const slot = useContext(HeadingActionSlot)
  // The row wraps the actions where the portal is made, as context follows the React tree.
  return slot ? createPortal(<TitleRowActions fold={fold}>{children}</TitleRowActions>, slot) : null
}
