import { readFileSync } from 'node:fs';
import { fillText, placeholderPattern } from '../../web/src/platform/fillText.ts';
import { signUpTexts } from '../../web/sign-up/texts.ts';

/** The key of a platform text in `src/Axis.Presentation/Texts/en.json`. A key that is not there fails the type check. */
export type TextKey = keyof typeof import('../../src/Axis.Presentation/Texts/en.json');

const texts: Record<string, string> = JSON.parse(
  readFileSync(new URL('../../src/Axis.Presentation/Texts/en.json', import.meta.url), 'utf8'),
);

// The sign-in theme's English messages. Each line is `key=value`, and the pages draw the texts from these keys.
const signInMessages = new Map<string, string>(
  readFileSync(new URL('../../web/keycloak-theme/messages/messages_en.properties', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at).trim(), line.slice(at + 1).trimStart()] as const;
    }),
);

/** A string as a regular expression's literal text. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function raw(key: TextKey): string {
  if (!Object.hasOwn(texts, key)) throw new Error(`No platform text has the key ${key}`);
  return texts[key];
}

/** The platform text of the key, with its `{name}` placeholders filled as the SPA fills them. */
export function text(key: TextKey, values: Record<string, string | number> = {}): string {
  return fillText(raw(key), values);
}

/**
 * The text of a Keycloak sign-in page by its key, such as `axisSignIn`, from the sign-in theme's
 * `web/keycloak-theme/messages/messages_en.properties`, the source that the pages draw from. A key the theme does not have throws.
 * Its `{0}` placeholders are filled from `values` as `text()` fills its named ones, such as `axisContinueWith`.
 */
export function signInText(key: string, values: Record<string, string | number> = {}): string {
  const value = signInMessages.get(key);
  if (value === undefined) throw new Error(`No sign-in text has the key ${key}`);
  return fillText(value, values);
}

/** The key of a sign-up page text in `web/sign-up/texts.ts`. A key that is not there fails the type check. */
export type SignUpTextKey = keyof (typeof signUpTexts)['en'];

/** The English text of a sign-up page text by its key, from the page's own catalogue in `web/sign-up/texts.ts`. */
export function signUpPageText(key: SignUpTextKey): string {
  if (!Object.hasOwn(signUpTexts.en, key)) throw new Error(`No sign-up page text has the key ${key}`);
  return signUpTexts.en[key];
}

/** An anchored pattern for the platform text of the key. A placeholder with no value matches any text. */
export function textPattern(key: TextKey, values: Record<string, string | number> = {}): RegExp {
  const body = raw(key)
    .split(placeholderPattern)
    .map((piece, index) => {
      if (index % 2 === 0) return escapeRegExp(piece);
      const name = piece.slice(1, -1);
      return Object.hasOwn(values, name) ? escapeRegExp(String(values[name])) : '.*';
    })
    .join('');
  return new RegExp(`^${body}$`);
}
