import { createContext } from 'react'

/**
 * The action slot on the right of an enclosing `SectionPart` or `AxisFieldGroup` heading, or `null` outside one.
 * Proposed: one shared heading-action slot so nested controls (such as `ObjectListTable` and `StudioPolicyMatrix`'s
 * grants panel) place their action in the enclosing heading without prop-drilling or duplicating `createPortal`,
 * see #5698.
 */
export const HeadingActionSlot = createContext<HTMLElement | null>(null)
