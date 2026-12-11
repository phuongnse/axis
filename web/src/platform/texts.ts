import { createContext, useContext } from 'react'
import { apiFetch } from './api'

/** A flat map from text key to text, for one locale. */
export type TextMap = Record<string, string>

/** Reads the `texts` of a text route's answer, or throws for a refusal, naming `what` it was loading. */
async function fetchTextMap(url: string, what: string, signal?: AbortSignal): Promise<TextMap> {
  const response = await apiFetch(url, { signal })
  if (!response.ok) {
    throw new Error(`Loading ${what} failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { texts: TextMap }
  return body.texts
}

const enc = encodeURIComponent

export function fetchTexts(locale: string, signal?: AbortSignal): Promise<TextMap> {
  return fetchTextMap(`/api/texts/${enc(locale)}`, `the texts of '${locale}'`, signal)
}

/**
 * Loads the texts of an application site for one locale. With `release`, it loads the texts of that
 * stored release of the site's application, active or not, instead of the active release's.
 */
export function fetchSiteTexts(path: string, locale: string, signal?: AbortSignal, release?: string): Promise<TextMap> {
  const query = release === undefined ? '' : `?release=${enc(release)}`
  return fetchTextMap(
    `/api/sites/${enc(path)}/texts/${enc(locale)}${query}`,
    `the texts of site '${path}' in '${locale}'`,
    signal,
  )
}

/**
 * Loads the texts of one stored release of the tenant, active or not, for one locale, from the operator console's
 * route, see docs/reference/operator-console.md#api.
 */
export function fetchConsoleReleaseTexts(release: string, locale: string, signal?: AbortSignal): Promise<TextMap> {
  return fetchTextMap(
    `/api/console/releases/${enc(release)}/texts/${enc(locale)}`,
    `the texts of release '${release}' in '${locale}'`,
    signal,
  )
}

/** The texts of one site: the current locale and the fallback locale. */
export interface TextCatalog {
  texts: TextMap
  fallbackTexts: TextMap
}

/**
 * Resolves a text key through the catalogs in order, such as the site texts and then the platform
 * texts. Within a catalog, a key missing from the current locale shows its name in development
 * builds, so it gets noticed, and the fallback-locale text otherwise. A key missing from both
 * locales of a catalog moves on to the next catalog. A key no catalog has shows its name.
 */
export function resolveText(key: string, catalogs: readonly TextCatalog[], development: boolean): string {
  for (const { texts, fallbackTexts } of catalogs) {
    if (Object.hasOwn(texts, key)) {
      return texts[key]
    }
    if (Object.hasOwn(fallbackTexts, key)) {
      return development ? key : fallbackTexts[key]
    }
  }
  return key
}

/**
 * The text of an author's label in the reader's language, or `undefined` where the catalogs hold no text for the key,
 * so the caller shows the name. A catalog without the key answers the key itself, see
 * docs/reference/process-inspector-widget.md#instance-page.
 */
export function authoredText(t: (key: string) => string, key: string | null | undefined): string | undefined {
  if (!key) {
    return undefined
  }
  const text = t(key)
  return text === key ? undefined : text
}

export const TextContext = createContext<((key: string) => string) | null>(null)

/** Returns the function that turns a text key into the text of the current locale. */
export function useText(): (key: string) => string {
  const text = useContext(TextContext)
  if (!text) {
    throw new Error('useText must be used inside TextProvider.')
  }
  return text
}

/** The catalogs a key resolves through, and whether a missing current-locale key shows its name. */
export interface TextCatalogs {
  catalogs: readonly TextCatalog[]
  development: boolean
}

export const TextCatalogsContext = createContext<TextCatalogs | null>(null)

/** Returns the catalogs behind {@link useText}, to resolve a key through more catalogs first. */
export function useTextCatalogs(): TextCatalogs {
  const catalogs = useContext(TextCatalogsContext)
  if (!catalogs) {
    throw new Error('useTextCatalogs must be used inside TextProvider.')
  }
  return catalogs
}
