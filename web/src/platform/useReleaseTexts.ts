import { useEffect, useState } from 'react'
import { fetchConsoleReleaseTexts, fetchSiteTexts, type TextCatalog, type TextMap } from './texts'

const noCatalogs: ReadonlyMap<string, TextCatalog> = new Map()

/**
 * Where a page reads its releases' texts: a site's route for a page inside that site, or the operator console's route
 * for the console's page, which is outside every site. Proposed (#4408): the console reads them too.
 */
export type ReleaseTextsSource = { site: string } | 'console'

const sourceKey = (source: ReleaseTextsSource) => (source === 'console' ? 'console' : `site:${source.site}`)

const requestKey = (source: string, ids: string, locale: string, fallbackLocale: string) =>
  `${source}|${ids}|${locale}|${fallbackLocale}`

function fetchReleaseTexts(source: string, release: string, locale: string, signal: AbortSignal): Promise<TextMap> {
  return source === 'console'
    ? fetchConsoleReleaseTexts(release, locale, signal)
    : fetchSiteTexts(source.slice('site:'.length), locale, signal, release)
}

/**
 * Loads the texts of the releases a page shows work from, for the current and the fallback locale.
 * It fetches each distinct release once. `catalogs` maps a release id to its texts. The map is
 * replaced only when every release has loaded, so the previous texts stay while a new locale or
 * set of releases loads. `failed` is set when any request failed, until the next request starts.
 */
export function useReleaseTexts(
  from: ReleaseTextsSource,
  releaseIds: readonly string[],
  locale: string,
  fallbackLocale: string,
): { catalogs: ReadonlyMap<string, TextCatalog>; failed: boolean } {
  const source = sourceKey(from)
  const ids = [...new Set(releaseIds)].sort().join(',')
  const request = requestKey(source, ids, locale, fallbackLocale)
  const [catalogs, setCatalogs] = useState(noCatalogs)
  // The request that failed.
  const [failedRequest, setFailedRequest] = useState<string>()
  // A request that starts again, such as after a switch of locale and back, starts without the failure.
  const [seenRequest, setSeenRequest] = useState(request)
  if (seenRequest !== request) {
    setSeenRequest(request)
    setFailedRequest(undefined)
  }

  useEffect(() => {
    if (ids === '') {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    Promise.all(
      ids.split(',').map(async (id) => {
        const [fallbackTexts, texts] = await Promise.all([
          fetchReleaseTexts(source, id, fallbackLocale, signal),
          locale === fallbackLocale ? undefined : fetchReleaseTexts(source, id, locale, signal),
        ])
        return [id, { texts: texts ?? fallbackTexts, fallbackTexts }] as const
      }),
    )
      .then((entries) => setCatalogs(new Map(entries)))
      .catch((error: unknown) => {
        if (!signal.aborted) {
          console.warn(`Loading the texts of the releases '${ids}' from '${source}' failed`, error)
          setFailedRequest(requestKey(source, ids, locale, fallbackLocale))
        }
      })
    return () => controller.abort()
  }, [source, ids, locale, fallbackLocale])

  return { catalogs, failed: failedRequest === request }
}
