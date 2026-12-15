import { createContext } from 'react'

/**
 * Heading level of a `SectionPart` title: level 2 on a page, and level 3 inside a `SidePanel` whose own title is level 2.
 *
 * Proposed (#5039): preserves assistive-technology heading outline inside side panels while keeping `16px / 24px` sizing.
 */
export const SectionHeadingLevel = createContext<2 | 3>(2)
