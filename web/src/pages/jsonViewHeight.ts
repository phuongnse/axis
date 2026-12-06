import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useDesignTokens } from '../platform/themeMode'

/** The least height of the view, so a tiny window still leaves room to read. */
export const minHeight = 160

export interface JsonViewHeightInput {
  windowHeight: number
  /** The top of the view on the page. */
  top: number
  /** The space that sits below the view: what follows the view, the content's padding and the bar slot. */
  below: number
  /** The gap kept between the view and the foot of the window, or of the page's frame. */
  gap: number
  /** The least height of the view. It defaults to `minHeight`. */
  least?: number
}

/** The height that puts the bottom of the view `gap` above the foot of the window, or of the page's frame. */
export function jsonViewHeight({ windowHeight, top, below, gap, least }: JsonViewHeightInput): number {
  return Math.max(windowHeight - gap - top - below, least ?? minHeight)
}

export interface FillOptions {
  /** The element whose bottom edge ends the content that follows, so what follows stays on screen. */
  boundary?: RefObject<HTMLElement | null>
  /**
   * A design-system frame, which holds its own shell: no bar or gap lies below it. `least` is the frame's
   * `frameHeight` and `below` the space under it, the canvas's padding and the frame's borders. See
   * docs/reference/shell.md#design-system-previews.
   */
  frame?: { least: number; below: number }
}

/**
 * The height that fills the page's frame down to its foot for the element in `ref`, while `fill` is on, which does not
 * change as the frame scrolls, see docs/reference/shell.md#layout. The one
 * measurement behind `CodeEditor`'s `fill`, the package workspace's empty editor area, see
 * docs/reference/studio-packages.md#a-packages-files, and a design-system frame's height, see
 * docs/reference/shell.md#design-system-previews.
 */
export function useFillHeight(
  ref: RefObject<HTMLElement | null>,
  fill: boolean,
  { boundary, frame }: FillOptions = {},
): number {
  const tokens = useDesignTokens()
  const [height, setHeight] = useState(frame?.least ?? minHeight)
  const gap = tokens.spacing.md
  const fit = () => {
    const host = ref.current
    if (!fill || !host || host.offsetParent === null) {
      return
    }
    const rect = host.getBoundingClientRect()
    if (frame) {
      // The frame's own shell fills it, so the measure is the window's bottom less the frame's `below`.
      const next = jsonViewHeight({
        windowHeight: window.innerHeight,
        top: rect.top,
        below: frame.below,
        gap: 0,
        least: frame.least,
      })
      setHeight((current) => (current === next ? current : next))
      return
    }
    const content = host.closest('main')
    // The window does not scroll, the shell's page frame does. The view's top is its place in the frame's content and the
    // frame's foot ends the view, so the height holds as the frame scrolls.
    const scrollFrame = host.closest<HTMLElement>('[data-shell-scroll]')
    const next = jsonViewHeight({
      windowHeight: scrollFrame
        ? scrollFrame.getBoundingClientRect().top + scrollFrame.clientHeight
        : window.innerHeight,
      top: rect.top + (scrollFrame?.scrollTop ?? 0),
      below:
        (boundary?.current ? Math.max(boundary.current.getBoundingClientRect().bottom - rect.bottom, 0) : 0) +
        (content ? parseFloat(getComputedStyle(content).paddingBottom) || 0 : 0) +
        // The bar slot is under the page, so the element ends above the bar that sticks to the page frame's foot.
        (document.querySelector('[data-shell-bar-slot]')?.getBoundingClientRect().height ?? 0),
      gap,
    })
    setHeight((current) => (current === next ? current : next))
  }
  const fitRef = useRef(fit)

  useLayoutEffect(() => {
    fitRef.current = fit
    fit()
  })

  useEffect(() => {
    const onResize = () => fitRef.current()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  return height
}
