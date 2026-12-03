// A failed Testing Library query or a timed-out waitFor names the focused element and each open dialog, menu or list with
// its accessible tree, see docs/testing.md#rules-for-tests and D176. The default message dumps the page, and its size
// limit cuts it before the overlays that Ant Design opens in a portal at the end of the body.
import { configure, getConfig, getRoles, isInaccessible } from '@testing-library/react'
import { computeAccessibleName } from 'dom-accessibility-api'

const overlaySelector = '[role=dialog],[role=alertdialog],[role=menu],[role=listbox],dialog[open]'
const plainRoles = new Set(['generic', 'presentation', 'none'])
const maxTreeLines = 60
const focusedLabel = 'Focused element: '

function roleOf(element: Element, roles: Map<Element, string>): string {
  return roles.get(element) ?? element.tagName.toLowerCase()
}

function rolesIn(container: HTMLElement, skipPlain: boolean): Map<Element, string> {
  const roles = new Map<Element, string>()
  for (const [role, elements] of Object.entries(getRoles(container))) {
    if (skipPlain && plainRoles.has(role)) continue
    for (const element of elements) roles.set(element, role)
  }
  return roles
}

function describeElement(element: Element, roles: Map<Element, string>): string {
  return `${roleOf(element, roles)} "${computeAccessibleName(element)}"`
}

function describeFocus(): string {
  const focused = document.activeElement
  if (!(focused instanceof HTMLElement) || focused === document.body) return `${focusedLabel}none`
  return `${focusedLabel}${describeElement(focused, rolesIn(focused, false))}`
}

// The overlay's elements with a role, in document order, one indent per ancestor with a role inside the overlay.
function describeTree(overlay: HTMLElement): string[] {
  const roles = rolesIn(overlay, true)
  const lines: string[] = []
  for (const element of overlay.querySelectorAll('*')) {
    if (!roles.has(element)) continue
    let depth = 1
    for (let parent = element.parentElement; parent && parent !== overlay; parent = parent.parentElement) {
      if (roles.has(parent)) depth++
    }
    lines.push(`${'  '.repeat(depth)}${describeElement(element, roles)}`)
  }
  return lines
}

function describeOverlay(overlay: HTMLElement): string {
  const own = new Map([[overlay, overlay.getAttribute('role') ?? overlay.tagName.toLowerCase()]])
  const lines = describeTree(overlay)
  const shown = lines.slice(0, maxTreeLines)
  if (lines.length > shown.length) shown.push(`  … ${lines.length - shown.length} more`)
  return [`  ${describeElement(overlay, own)}`, ...shown.map((line) => `  ${line}`)].join('\n')
}

function describeOverlays(): string {
  const kept: HTMLElement[] = []
  for (const overlay of document.body.querySelectorAll<HTMLElement>(overlaySelector)) {
    if (isInaccessible(overlay) || kept.some((outer) => outer.contains(overlay))) continue
    kept.push(overlay)
  }
  if (kept.length === 0) return 'Open dialogs, menus and lists: none'
  return ['Open dialogs, menus and lists:', ...kept.map(describeOverlay)].join('\n')
}

/** The focused element and each open dialog, menu or list with its accessible tree, as the text a failure adds. */
export function describeFailureContext(): string {
  return `${describeFocus()}\n${describeOverlays()}`
}

/** Makes every failed query and every timed-out waitFor end with the failure context in place of the page dump. */
export function installQueryErrors(): void {
  configure({
    getElementError(message) {
      const text = message ?? ''
      // waitFor runs its check again and again with this flag on, and only the last failure needs the context.
      const retrying = (getConfig() as { _disableExpensiveErrorDiagnostics?: boolean })
        ._disableExpensiveErrorDiagnostics
      // A waitFor that times out on a failed query passes that query's message through here again.
      const withContext = retrying || text.includes(focusedLabel) ? text : [text, describeFailureContext()].join('\n\n')
      const error = new Error(withContext)
      error.name = 'TestingLibraryElementError'
      return error
    },
  })
}
