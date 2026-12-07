import { useContext, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ContentInsetContext } from './contentInsetContext'
import { ShellAsideContext } from './shellAsideContext'

/**
 * Claims the shell's right column for a page, see docs/reference/shell.md#layout. The column is as wide as the panel in it
 * and runs from under the header. The shell draws the children in it, and the claim ends when this
 * component unmounts. One claim shows at a time: the newest one that is `closable`, which a person opened and can close,
 * or, when none is, the newest. A claim that is `closable` also ends the other claims that have `onEnded`, which closes
 * their panels, so the old one does not come back when the new one closes. A claim with no `onEnded`, such as a panel
 * with no close button, does not show and comes back when the claim that hid it ends.
 * The column is outside the content area's padding, so what it holds reads an inset of 0, and a `SidePanel`'s body gives its own `spacing-sm` padding.
 * At narrow width the column stacks under the content, see docs/reference/shell.md#layout.
 */
export function ShellAside({
  closable = true,
  onEnded,
  children,
}: {
  closable?: boolean
  /** Called when another claim that is `closable` takes the column, so the owner closes this one. */
  onEnded?: () => void
  children: ReactNode
}) {
  const { target, claim, current } = useContext(ShellAsideContext)
  const id = useId()
  // The claim reads the newest callback, so a new function on each render does not register the claim again.
  const ended = useRef(onEnded)
  useLayoutEffect(() => {
    ended.current = onEnded
  })
  const endable = onEnded !== undefined
  useLayoutEffect(
    () => claim(id, closable, endable ? () => ended.current?.() : undefined),
    [claim, id, closable, endable],
  )
  return target && (current === undefined || current === id)
    ? createPortal(<ContentInsetContext.Provider value={0}>{children}</ContentInsetContext.Provider>, target)
    : null
}
