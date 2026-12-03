import { stubMatchMedia } from './matchMedia'

/**
 * Stubs `matchMedia` as a window of `width` px answers it, for `max-width` queries such as the narrow-width query. The test
 * sets `window.innerWidth` to the same width itself. Reduced motion stays on, so a width stub never turns motion back on.
 * `vi.unstubAllGlobals()` undoes the stub.
 */
export function stubWindowWidth(width: number) {
  stubMatchMedia((query) => {
    const max = /max-width: ([\d.]+)px/.exec(query)
    return max !== null && width <= Number(max[1])
  })
}
