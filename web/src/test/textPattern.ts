// The pattern builder of the platform text helpers. It has no JSON import, so the Playwright helper in tests/e2e can load it.
// The extension is kept because node --test loads this file without a bundler, see docs/testing.md#rules-for-tests.
import { placeholderPattern } from '../platform/fillText.ts'

/** A string as a regular expression's literal text. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * An anchored pattern for a platform text. A placeholder with a value matches that value only, and a placeholder with no
 * value matches any text. See docs/testing.md#rules-for-tests.
 */
export function textPatternOf(raw: string, values: Record<string, string | number> = {}): RegExp {
  const body = raw
    .split(placeholderPattern)
    .map((piece, index) => {
      if (index % 2 === 0) return escapeRegExp(piece)
      const name = piece.slice(1, -1)
      return Object.hasOwn(values, name) ? escapeRegExp(String(values[name])) : '.*'
    })
    .join('')
  return new RegExp(`^${body}$`)
}
