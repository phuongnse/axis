// The platform texts of a Vitest test, by their keys in src/Axis.Presentation/Texts/en.json. See docs/testing.md#rules-for-tests.
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { fillText } from '../platform/fillText'
import type { TextCatalog } from '../platform/texts'
import { textPatternOf } from './textPattern.ts'

/** The key of a platform text in `src/Axis.Presentation/Texts/en.json`. A key that is not there fails the type check. */
export type TextKey = keyof typeof platformEnglish

function raw(key: TextKey): string {
  if (!Object.hasOwn(platformEnglish, key)) throw new Error(`No platform text has the key ${key}`)
  return platformEnglish[key]
}

/**
 * The English platform text of the key, with its `{name}` placeholders filled as the SPA fills them. See
 * docs/testing.md#rules-for-tests.
 */
export function text(key: TextKey, values: Record<string, string | number> = {}): string {
  return fillText(raw(key), values)
}

/**
 * An anchored pattern for the platform text of the key. A placeholder with no value matches any text. See
 * docs/testing.md#rules-for-tests.
 */
export function textPattern(key: TextKey, values: Record<string, string | number> = {}): RegExp {
  return textPatternOf(raw(key), values)
}

/**
 * The one catalogue of the platform texts that a render helper gives the SPA, so a test shows the texts people see. See
 * docs/testing.md#rules-for-tests.
 */
export const platformCatalog: TextCatalog = { texts: platformEnglish, fallbackTexts: platformEnglish }
