import { createContext } from 'react'

/** The padding of the shell's content area, which a band takes as its bleed to the page area's edges, see docs/reference/shell.md#layout. A side panel's body gives its own padding, `spacing-sm`, so a section's rule reaches the panel's edges. 0 outside a shell. */
export const ContentInsetContext = createContext(0)
