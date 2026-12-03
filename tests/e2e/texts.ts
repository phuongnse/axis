import { readFileSync } from 'node:fs';
import { fillText, placeholderPattern } from '../../web/src/platform/fillText.ts';

/** The key of a platform text in `src/Axis.Presentation/Texts/en.json`. A key that is not there fails the type check. */
export type TextKey = keyof typeof import('../../src/Axis.Presentation/Texts/en.json');

const texts: Record<string, string> = JSON.parse(
  readFileSync(new URL('../../src/Axis.Presentation/Texts/en.json', import.meta.url), 'utf8'),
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
