import { useEffect, useMemo, useState } from 'react'
import { fetchConsoleReleaseTexts, fetchSiteTexts, useTextCatalogs, type TextCatalog, type TextCatalogs } from './texts'

const noCatalogs: ReadonlyMap<string, TextCatalog> = new Map()

/**
 * Where a page reads its releases' texts: a site's route for a page inside that site, or the operator console's route
 * for the console's page, which is outside every site. Proposed (#4408): the console reads them too.
 */
export type ReleaseTextsSource = { site: string } | 'console'

const requestKey = (site: string | undefined, ids: string, locale: string, fallbackLocale: string) =>
  `${site ?? ''}|${ids}|${locale}|${fallbackLocale}`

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
  // The site whose route reads the texts, or none for the console's route.
  const site = from === 'console' ? undefined : from.site
  const ids = [...new Set(releaseIds)].sort().join(',')
  const request = requestKey(site, ids, locale, fallbackLocale)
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
    const load = (id: string, textsLocale: string) =>
      site === undefined
        ? fetchConsoleReleaseTexts(id, textsLocale, signal)
        : fetchSiteTexts(site, textsLocale, signal, id)
    Promise.all(
      ids.split(',').map(async (id) => {
        const [fallbackTexts, texts] = await Promise.all([
          load(id, fallbackLocale),
          locale === fallbackLocale ? undefined : load(id, locale),
        ])
        return [id, { texts: texts ?? fallbackTexts, fallbackTexts }] as const
      }),
    )
      .then((entries) => setCatalogs(new Map(entries)))
      .catch((error: unknown) => {
        if (!signal.aborted) {
          console.warn(`Loading the texts of the releases '${ids}' from '${site ?? 'the console'}' failed`, error)
          setFailedRequest(requestKey(site, ids, locale, fallbackLocale))
        }
      })
    return () => controller.abort()
  }, [site, ids, locale, fallbackLocale])

  return { catalogs, failed: failedRequest === request }
}

/**
 * The texts of the one release a page shows, put before the page's own catalogs: `catalog` once it has loaded,
 * `catalogs` and `development` for the page's `TextProvider`, and `failed` when it could not be loaded. Shared by a
 * site's instance and task pages and the operator console's instance page.
 */
export function useReleaseCatalogs(
  from: ReleaseTextsSource,
  releaseId: string | undefined,
  locale: string,
  fallbackLocale: string,
): TextCatalogs & { catalog: TextCatalog | undefined; failed: boolean } {
  const outer = useTextCatalogs()
  const releaseIds = useMemo(() => (releaseId === undefined ? [] : [releaseId]), [releaseId])
  const releaseTexts = useReleaseTexts(from, releaseIds, locale, fallbackLocale)
  const catalog = releaseId === undefined ? undefined : releaseTexts.catalogs.get(releaseId)
  const catalogs = useMemo(() => (catalog ? [catalog, ...outer.catalogs] : outer.catalogs), [catalog, outer.catalogs])
  return { catalog, catalogs, development: outer.development, failed: releaseTexts.failed }
}
