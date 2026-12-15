import { useCallback, useEffect, useState, type RefObject } from 'react'

/** The boxes a person types into or picks from. */
const focusable = 'input:not([type=hidden]), textarea, [role=combobox], button'

/**
 * Scrolls `element` into the centre of the viewport and gives it focus, when it is mounted.
 *
 * Proposed (#4253): shared focus helper for jumping from a save bar's problem count to an error or alert.
 */
export function focusElement(element: HTMLElement | null | undefined): void {
  if (!element) return
  element.scrollIntoView?.({ block: 'center' })
  element.focus({ preventScroll: true })
}

/**
 * Focuses the first enabled box marked `aria-invalid="true"` in `root`, and scrolls it into view. Returns whether it
 * found one, and leaves the focus where it was when there is none. A screen that holds its fields calls it after a
 * refused action, see docs/reference/actions-and-controls.md#fields.
 */
export function focusFirstError(root: ParentNode | null | undefined): boolean {
  const box = Array.from(root?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? []).find(
    (element) => !element.matches(':disabled'),
  )
  if (box === undefined) return false
  focusElement(box)
  return true
}

/**
 * Focuses the first box in `root` that is neither disabled nor read-only, and returns whether one took the focus. A
 * screen that opens a part of what it edits calls it, so the person can type at once, see
 * docs/reference/shell.md#layout.
 */
export function focusFirstBox(root: ParentNode | null | undefined): boolean {
  const box = Array.from(root?.querySelectorAll<HTMLElement>(focusable) ?? []).find(
    (element) => !element.matches(':disabled, [readonly]'),
  )
  if (box === undefined) return false
  box.focus()
  return box.ownerDocument.activeElement === box
}

/**
 * Gives a screen that holds its fields one way to the first error after a refused action, see
 * docs/reference/actions-and-controls.md#fields. It returns a function the screen calls on each refusal. The first
 * box in error then takes the focus. A box the screen draws a render later is not there yet, so the hook waits for a box
 * marked in error and stops once one has the focus.
 */
export function useFocusFirstError(root: RefObject<HTMLElement | null>): () => void {
  // Counts the refusals, so each one asks for the focus once more.
  const [requests, setRequests] = useState(0)
  useEffect(() => {
    const element = root.current
    if (requests === 0 || element === null) return
    if (focusFirstError(element)) return
    const observer = new MutationObserver(() => {
      if (focusFirstError(element)) observer.disconnect()
    })
    observer.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-invalid'] })
    return () => observer.disconnect()
  }, [requests, root])
  return useCallback(() => setRequests((count) => count + 1), [])
}
