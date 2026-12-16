import { createContext } from 'react'

/**
 * The heading level a `SectionPart` draws its title at: 2 on a page, 3 inside a side panel, whose own title is the level-two
 * heading, see docs/reference/shell.md#layout ('A side panel's title'). `SidePanel` sets it to 3.
 */
export const SectionHeadingLevel = createContext<2 | 3>(2)
