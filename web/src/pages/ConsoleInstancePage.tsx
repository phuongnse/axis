import { Result } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { consoleInstancesPath } from '../platform/console'
import { fetchInstance, forbidden, type InstanceDetail } from '../platform/inspection'
import { InstanceDetailView, InstanceLayout } from '../platform/ProcessInstancePage'
import { TextProvider } from '../platform/TextProvider'
import { useText } from '../platform/texts'
import { useReleaseCatalogs } from '../platform/useReleaseTexts'
import { usePlatform } from './context'

/** The instance read, `null` when none has the id, or why it could not be shown. */
type InstanceState = InstanceDetail | null | typeof forbidden | 'failed'

/**
 * One instance of the operator console, opened from an entry of Failed work. It shows the same diagram, history timeline
 * and data as the process inspector, from `GET /api/console/instances/{id}`. The detail offers the commands the server
 * lists, which the operator sends to the console routes. It is headed by its process's title, with its state as a tag
 * and Process as its line, through the same heading as a site's instance page, see
 * docs/reference/operator-console.md#views. A user without the operator role sees the forbidden page.
 *
 * Labels come from the texts of the instance's release, read from `GET /api/console/releases/{releaseId}/texts/{locale}`
 * for the operator's locale and the platform's fallback locale, before the platform texts, as a site's page shows them.
 * The detail waits for those texts, so a label never replaces a name after the page has drawn. A step or an event
 * without a label shows its name. If the texts cannot be loaded, the page shows the names of the process, its steps and
 * its events, and no error, because labels help the operator but are not needed to find and fix failed work.
 */
export function ConsoleInstancePage() {
  const t = useText()
  const platform = usePlatform()
  const { id = '' } = useParams()
  const [instance, setInstance] = useState<InstanceState>()
  const detail = typeof instance === 'object' && instance !== null ? instance : undefined
  const texts = useReleaseCatalogs(
    'console',
    detail?.releaseId,
    platform.current.locale,
    platform.site.locales.fallback,
  )
  // A failure to load the texts shows the names, so the detail waits for the texts only while they load.
  const ready = detail !== undefined && (texts.loaded || texts.failed) ? detail : undefined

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
    <TextProvider catalogs={texts.catalogs} development={texts.development}>
      <InstanceLayout instance={ready} title={id} band>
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
        {ready && (
          <InstanceDetailView
            instance={ready}
            instancesPath={consoleInstancesPath}
            // The console links to no inspector page, so the site path is never used.
            sitePath=""
            inspectors={undefined}
            locale={platform.current.locale}
            onChanged={() => void load()}
          />
        )}
      </InstanceLayout>
    </TextProvider>
  )
}
