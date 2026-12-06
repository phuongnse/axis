import type { CSSProperties } from 'react'

/**
 * The style of a part of a screen that scrolls on its own: it stops at its end, so what lies under it does not scroll,
 * see docs/reference/actions-and-controls.md#scroll-areas. The shell's menu and page frame, the side panel's body, a
 * dialog's body and the studio's panes use it.
 */
export const scrollArea = { overflowY: 'auto', overscrollBehavior: 'contain' } as const satisfies CSSProperties
