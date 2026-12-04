import { vi } from 'vitest'
import { reducedMotionQuery } from '../platform/useReducedMotion'

// Most `matchMedia` stubs of a Vitest test are built here, except the theme test's own stubs in
// web/src/platform/theme.test.tsx. Reduced motion stays on, so a test that proves an animation asks for motion
// with `reducedMotion: false`, see docs/testing.md#rules-for-tests and docs/reference/frontend.md#reduced-motion.

/** A `matchMedia` that answers `matches` for each query. The reduced-motion query is matched unless `reducedMotion` is false. */
export function matchMediaAnswering(
  matches: (query: string) => boolean,
  { reducedMotion = true }: { reducedMotion?: boolean } = {},
) {
  return (query: string) => ({
    matches: (reducedMotion && query === reducedMotionQuery) || matches(query),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })
}

/** Stubs the global `matchMedia` with `matchMediaAnswering`. `vi.unstubAllGlobals()` undoes the stub. */
export function stubMatchMedia(
  matches: (query: string) => boolean = () => false,
  options?: { reducedMotion?: boolean },
) {
  vi.stubGlobal('matchMedia', matchMediaAnswering(matches, options))
}
