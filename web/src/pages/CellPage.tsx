import { AxisAlert } from '../platform/AxisAlert'
import { useEffect, useState } from 'react'
import { fetchCell, type Cell } from '../platform/cell'
import { EmptyDash } from '../platform/EmptyValue'
import { PageLayout } from '../platform/PageLayout'
import { TermList } from '../platform/TermList'
import { useText } from '../platform/texts'
import { useCellConsole } from './cellConsoleContext'
import { usePlatform } from './context'

/** The Cell view of the cell console: the cell's id and region, its number of tenants against the cap and its newest restore check. It is read only. */
export function CellPage() {
  const t = useText()
  const { onRefused } = useCellConsole()
  const { locale } = usePlatform().current
  const [cell, setCell] = useState<Cell>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchCell(controller.signal).then(
      (result) => {
        if (result.kind === 'ok') {
          setCell(result.value)
        } else {
          onRefused(result.kind)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the cell failed', error)
          setFailed(true)
        }
      },
    )
    return () => controller.abort()
  }, [onRefused])

  return (
    <PageLayout title={t('shell.cell.overview.title')}>
      {failed && <AxisAlert data-testid="cell-error" kind="error" message={t('shell.cell.loadFailed')} />}
      {cell && (
        <div data-testid="cell-overview">
          <TermList
            row
            terms={[
              { key: 'id', term: t('shell.cell.overview.id'), value: cell.id },
              { key: 'region', term: t('shell.cell.overview.region'), value: cell.region },
              {
                key: 'tenants',
                term: t('shell.cell.overview.tenants'),
                value:
                  cell.cap === null
                    ? cell.tenants
                    : t('shell.cell.overview.tenantsOfCap')
                        .replace('{tenants}', String(cell.tenants))
                        .replace('{cap}', String(cell.cap)),
              },
              {
                key: 'restoreCheck',
                term: t('shell.cell.overview.restoreCheck'),
                full: true,
                value: (
                  <span data-testid="cell-restore-check">
                    {cell.restoreCheck === null ? (
                      <EmptyDash />
                    ) : (
                      t(
                        cell.restoreCheck.passed
                          ? 'shell.cell.overview.restoreCheck.passed'
                          : 'shell.cell.overview.restoreCheck.failed',
                      )
                        .replace('{tenant}', cell.restoreCheck.tenantId)
                        .replace('{time}', new Date(cell.restoreCheck.ranAt).toLocaleString(locale))
                    )}
                  </span>
                ),
              },
            ]}
          />
        </div>
      )}
    </PageLayout>
  )
}
