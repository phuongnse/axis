import { useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TitleRowActions } from './AxisButton'
import { HeadingActionSlot } from './headingActionSlot'

/**
 * Places `children` on the right of the enclosing `SectionPart` or `AxisFieldGroup` heading through `TitleRowActions`,
 * like `PageActions` does for `PageLayout`. Outside any heading slot, renders nothing.
 */
export function HeadingAction({ children }: { children: ReactNode }) {
  const slot = useContext(HeadingActionSlot)
  if (!slot) {
    return null
  }
  return createPortal(<TitleRowActions>{children}</TitleRowActions>, slot)
}
