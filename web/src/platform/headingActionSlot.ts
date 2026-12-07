import { createContext } from 'react'

/**
 * The element on the right of the heading row of the part or field group that holds the reader, which
 * {@link HeadingAction} draws into, see docs/reference/shared-widgets.md#which-widget. `null` before the row is drawn and
 * wherever no heading row is the reader's own: outside a part or a field group, inside a part with an `action` of its own
 * or with no heading, and inside a `PartBoundary`.
 */
export const HeadingActionSlot = createContext<HTMLElement | null>(null)
