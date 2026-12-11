import { useEffect, useMemo, useState } from 'react'
import { fetchConsoleReleaseTexts, fetchSiteTexts, useTextCatalogs, type TextCatalog } from './texts'

const noCatalogs: ReadonlyMap<string, TextCatalog> = new Map()

/**
 * Where the texts of a release are read from: a site's route, or the operator console's route for a page outside every
 * site, see docs/reference/operator-console.md#api.
 */
export type ReleaseTextSource = { site: string } | 'console'

// A site path is never empty, so the empty site keys the console.
const requestKey = (site: string | undefined, ids: string, locale: string, fallbackLocale: string) =>
  `${site ?? ''}|${ids}|${locale}|${fallbackLocale}`

/**
 * Loads the texts of the releases a page shows work from, for the current and the fallback locale.
 * It fetches each distinct release once. `catalogs` maps a release id to its texts. The map is
 * replaced only when every release has loaded, so the previous texts stay while a new locale or
 * set of releases loads. `failed` is set when any request failed, until the next request starts.
 */
export function useReleaseTexts(
  source: ReleaseTextSource,
  releaseIds: readonly string[],
  locale: string,
  fallbackLocale: string,
): { catalogs: ReadonlyMap<string, TextCatalog>; failed: boolean } {
  const ids = [...new Set(releaseIds)].sort().join(',')
  // The site as a value, so a new source object for the same site does not load the texts again.
  const site = source === 'console' ? undefined : source.site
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
    const read = (id: string, loc: string) =>
      site === undefined ? fetchConsoleReleaseTexts(id, loc, signal) : fetchSiteTexts(site, loc, signal, id)
    Promise.all(
      ids.split(',').map(async (id) => {
        const [fallbackTexts, texts] = await Promise.all([
          read(id, fallbackLocale),
          locale === fallbackLocale ? undefined : read(id, locale),
        ])
        return [id, { texts: texts ?? fallbackTexts, fallbackTexts }] as const
      }),
    )
      .then((entries) => setCatalogs(new Map(entries)))
      .catch((error: unknown) => {
        if (!signal.aborted) {
          console.warn(`Loading the texts of the releases '${ids}' of '${site ?? 'the console'}' failed`, error)
          setFailedRequest(requestKey(site, ids, locale, fallbackLocale))
        }
      })
    return () => controller.abort()
  }, [site, ids, locale, fallbackLocale])

  return { catalogs, failed: failedRequest === request }
}

/**
 * The catalogs for a page that shows one release: that release's texts before the page's own, and what the page's
 * `TextProvider` needs. `loaded` is set once the release's texts are in, and stays set, with the previous texts, while a
 * new locale loads. `failed` is set when they could not be loaded, and the catalogs are then the page's own, so a label
 * shows its name, see docs/reference/process-inspector-widget.md#instance-page. Call it inside the page's `TextProvider`.
 */
export function useReleaseCatalogs(
  source: ReleaseTextSource,
  releaseId: string | undefined,
  locale: string,
  fallbackLocale: string,
): { catalogs: readonly TextCatalog[]; development: boolean; loaded: boolean; failed: boolean } {
  const outer = useTextCatalogs()
  const releaseIds = useMemo(() => (releaseId === undefined ? [] : [releaseId]), [releaseId])
  const releaseTexts = useReleaseTexts(source, releaseIds, locale, fallbackLocale)
  const releaseCatalog = releaseId === undefined ? undefined : releaseTexts.catalogs.get(releaseId)
  const catalogs = useMemo(
    () => (releaseCatalog ? [releaseCatalog, ...outer.catalogs] : outer.catalogs),
    [releaseCatalog, outer.catalogs],
  )
  return { catalogs, development: outer.development, loaded: releaseCatalog !== undefined, failed: releaseTexts.failed }
}
