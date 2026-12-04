import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, expect, vi } from 'vitest'
import { setApiGuard } from '../platform/apiGuard'
import { resetCurrentUser } from '../platform/currentUserCache'
import { resetSidePanelWidth } from '../platform/sidePanelWidth'
import { setHostSite } from '../platform/siteLinks'
import { resetSignInNeeded } from '../platform/signInNeeded'
import { resetFocusFollowsTab } from '../platform/tabFocus'
import { recordAntdDeprecation, takeAntdDeprecations } from './antdDeprecations'
import { installStyleSwitch } from './antdStyles'
import { matchMediaAnswering } from './matchMedia'
import { installQueryErrors } from './queryErrors'

// Ant Design 6 keeps deprecated props in its types, so only its runtime warning shows them. Record it to fail the test.
const consoleError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  recordAntdDeprecation(args)
  consoleError(...args)
}

// A wait (`findBy…`, `waitFor`) that passes no time-out of its own uses this one. It stays below Vitest's `testTimeout`
// in web/vite.config.ts, so a failed wait reports its last state before the test times out, see docs/testing.md#rules-for-tests.
configure({ asyncUtilTimeout: 10_000 })

// The address the file starts at. After each test the setup puts it back, so no test starts where an earlier one left the browser,
// see docs/testing.md#rules-for-tests.
const startAddress = window.location.href

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  // A function that a test replaced with `vi.spyOn` gets its original back, see docs/testing.md#rules-for-tests.
  vi.restoreAllMocks()
  localStorage.clear()
  resetSignInNeeded()
  resetCurrentUser()
  // Module state that a test can change, and the address, go back to their start, see docs/testing.md#rules-for-tests.
  setHostSite(null)
  setApiGuard(null)
  resetFocusFollowsTab()
  resetSidePanelWidth()
  window.history.replaceState(null, '', startAddress)
  expect(takeAntdDeprecations(), 'Ant Design deprecation warnings').toEqual([])
})

// Components can leave timers pending when they unmount: the Ant Design menu starts a 400 ms one
// and never clears it. Let them fire while jsdom still provides `window`. Switch back to real
// timers first, so a file that leaves fake timers on cannot stall the wait.
afterAll(() => {
  vi.useRealTimers()
  return new Promise((resolve) => setTimeout(resolve, 500))
})

// Ant Design's styles stay out of jsdom until a test calls withAntdStyles(), see docs/development.md#unit-tests.
installStyleSwitch()

// A failed query shows the focused element and the open overlays, not a page dump, see docs/testing.md#rules-for-tests.
installQueryErrors()

// jsdom does not implement matchMedia, which Ant Design and the theme provider use. Every test asks for reduced motion,
// as Playwright does, so dialogs and menus close at once. A test that proves an animation asks for motion through
// stubMatchMedia, see docs/testing.md#rules-for-tests and docs/reference/frontend.md#reduced-motion.
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: matchMediaAnswering(() => false),
})

// CodeMirror measures text with Range methods that jsdom does not implement.
if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) }) as DOMRect
}

// jsdom does not implement scrollTo, which `ScrollRestoration` calls on each navigation.
window.scrollTo = () => {}

// jsdom has no ResizeObserver, which React Flow uses. The callback never fires, so nothing re-measures.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// jsdom has no DOMMatrixReadOnly, which React Flow reads the zoom from. Parse scale(n) and default to 1.
if (!('DOMMatrixReadOnly' in globalThis)) {
  globalThis.DOMMatrixReadOnly = class {
    m22: number
    constructor(transform?: string) {
      const scale = transform?.match(/scale\(([\d.]+)\)/)?.[1]
      this.m22 = scale === undefined ? 1 : Number(scale)
    }
  } as unknown as typeof DOMMatrixReadOnly
}

// React Flow needs a size for its container and nodes. jsdom reports 0, so give one inside .react-flow only.
for (const [property, style] of [
  ['offsetWidth', 'width'],
  ['offsetHeight', 'height'],
] as const) {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, property)
  Object.defineProperty(HTMLElement.prototype, property, {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.closest('.react-flow')) return original?.get?.call(this) ?? 0
      return parseFloat(this.style[style]) || 1
    },
  })
}

// React Flow calls getBBox to measure edge labels. jsdom does not implement it.
const svgPrototype = SVGElement.prototype as SVGElement & { getBBox?: () => DOMRect }
if (!svgPrototype.getBBox) {
  svgPrototype.getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 }) as DOMRect
}

// ECharts measures text on a canvas. jsdom has none, so return no context and let it estimate the width.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
