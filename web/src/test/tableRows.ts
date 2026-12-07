import { vi } from 'vitest'

/**
 * jsdom has no layout, so each row of a table stands 40 px under the one before it, which a keyboard move of a reordered
 * table measures, see docs/reference/tables.md#tables. The caller restores the spy with `vi.restoreAllMocks`.
 */
export function stackRows() {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = this.matches('tr[data-row-key]')
      ? [...document.querySelectorAll('tr[data-row-key]')].indexOf(this)
      : 0
    const top = this.matches('tr[data-row-key]') ? index * 40 : 0
    const height = this.matches('tr[data-row-key]') ? 40 : 0
    return { top, bottom: top + height, left: 0, right: 600, width: 600, height, x: 0, y: top, toJSON: () => ({}) }
  })
}
