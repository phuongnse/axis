import { Result } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router'
import { consoleInstancesPath } from '../platform/console'
import { fetchInstance, forbidden, type InstanceDetail } from '../platform/inspection'
import { InstanceDetailView, InstanceLayout } from '../platform/ProcessInstancePage'
import { TextProvider } from '../platform/TextProvider'
import { useText, useTextCatalogs } from '../platform/texts'
import { useReleaseTexts } from '../platform/useReleaseTexts'
import { usePlatform } from './context'

/** The instance read, `null` when none has the id, or why it could not be shown. */
type InstanceState = InstanceDetail | null | typeof forbidden | 'failed'

/**
 * One instance of the operator console, opened from an entry of Failed work. It shows the same diagram, history timeline
 * and data as the process inspector, from `GET /api/console/instances/{id}`. The page is outside every site, so it reads
 * the texts of the instance's release by its id, for the operator's locale and the platform's fallback locale, and shows
 * the process's title and the steps' labels as a site's page does. A step without a label shows its name. When those
 * texts cannot be loaded, it shows the names of the process and its steps. Proposed (#4408): the console shows labels.
 * The detail offers the commands the server lists, which the
 * operator sends to the console routes. It is headed by its process's name, with its state as a tag and Process as its
 * line, through the same heading as a site's instance page, see docs/reference/operator-console.md#views. A user
 * without the operator role sees the forbidden page.
 */
export function ConsoleInstancePage() {
  const t = useText()
  const platform = usePlatform()
  const { id = '' } = useParams()
  const [instance, setInstance] = useState<InstanceState>()
  const detail = typeof instance === 'object' && instance !== null ? instance : undefined
  const outer = useTextCatalogs()
  const releaseIds = useMemo(() => (detail ? [detail.releaseId] : []), [detail])
  const releaseTexts = useReleaseTexts('console', releaseIds, platform.current.locale, platform.site.locales.fallback)
  const releaseCatalog = detail ? releaseTexts.catalogs.get(detail.releaseId) : undefined
  const catalogs = useMemo(
    () => (releaseCatalog ? [releaseCatalog, ...outer.catalogs] : outer.catalogs),
    [releaseCatalog, outer.catalogs],
  )
  // The detail waits for the release texts, so its labels never swap in after its names. It shows names when they fail.
  const shown = releaseCatalog || releaseTexts.failed ? detail : undefined

  const load = useCallback(
    (signal?: AbortSignal) =>
      fetchInstance(consoleInstancesPath, id, signal)
        .then(setInstance)
        .catch((error: unknown) => {
          if (!signal?.aborted) {
            console.warn(`Loading the console instance '${id}' failed`, error)
            setInstance('failed')
          }
        }),
    [id],
  )

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  return (
    <TextProvider catalogs={catalogs} development={outer.development}>
      <InstanceLayout instance={shown} title={id} band>
        {instance === forbidden && (
          <div data-testid="console-forbidden">
            <Result status="403" title={t('shell.console.forbidden')} />
          </div>
        )}
        {instance === null && (
          <AxisAlert
            data-testid="console-instance-not-found"
            kind="warning"
            message={t('shell.console.instance.notFound')}
          />
        )}
        {instance === 'failed' && (
          <AxisAlert
            data-testid="console-instance-error"
            kind="error"
            message={t('shell.console.instance.loadFailed')}
          />
        )}
        {shown && (
          <InstanceDetailView
            instance={shown}
            instancesPath={consoleInstancesPath}
            // The console links to no inspector page, so the site path is never used.
            sitePath=""
            inspectors={undefined}
            locale={platform.current.locale}
            onChanged={() => void load()}
            stepNames={!releaseCatalog}
          />
        )}
      </InstanceLayout>
    </TextProvider>
  )
}
