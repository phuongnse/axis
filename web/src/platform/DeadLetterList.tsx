import { AxisAlert } from './AxisAlert'
import { useEffect, useMemo, useState } from 'react'
import { AxisTable, type AxisColumn } from './AxisTable'
import { formatValue } from './formatValue'
import {
  deadLetterActions,
  deadLetterCommands,
  fetchDeadLetters,
  forbidden,
  sendDeadLetterCommand,
  type DeadLetterCommand,
  type DeadLetterItem,
  type DeadLetterPage,
} from './inspection'
import { ReasonDialog } from './ReasonDialog'
import { SectionPart } from './SectionParts'
import { recordQuery, tablePageSizes } from './tableQuery'
import { useText } from './texts'
import { useTableView } from './useTableView'

interface DeadLetterListProps {
  deadLettersPath: string
  /** The UI locale, for formatting the times. */
  locale: string
}

/** The outcome of the last finished request. */
interface LoadState {
  /** The request URL, so a result for an older request shows as loading. */
  url?: string
  /** The last page loaded. It stays while the next page loads. */
  page?: DeadLetterPage
  failed: boolean
}

/** The command a user opened the dialog for, and the dead letter it is for. */
interface OpenCommand {
  command: DeadLetterCommand
  item: DeadLetterItem
}

const createdAtField = { name: 'createdAt', type: 'date-time' } as const

// The route's fields in column order, see docs/reference/process-events.md#routes. useTableView needs stable arrays.
const deadLetterFields = [
  { name: 'kind', type: 'text' },
  { name: 'attempts', type: 'integer' },
  { name: 'lastError', type: 'text' },
  { name: 'createdAt', type: 'date' },
] as const

/**
 * Lists the open dead letters of a process, newest first, under the instance list.
 * Proposed: growing table with full view controls (Search, Filter, Columns, Sort, Paging and Refresh) kept in the
 * address under the `deadLetters.` prefix, matching `ConsoleDeadLetters`, see #5698.
 */
export function DeadLetterList({ deadLettersPath, locale }: DeadLetterListProps) {
  const t = useText()
  const { view, setView } = useTableView(deadLetterFields, { prefix: 'deadLetters.' })
  const [reload, setReload] = useState(0)
  const [open, setOpen] = useState<OpenCommand>()
  const [load, setLoad] = useState<LoadState>({ failed: false })
  const filterQuery = recordQuery(view)
  const query = filterQuery ? `state=open&${filterQuery}` : 'state=open'
  const loadKey = `${deadLettersPath}?${query}#${reload}`
  const loading = load.url !== loadKey
  const totalCount = loading ? undefined : load.page?.totalCount

  // A page past the end, such as after the last row of the last page is settled, becomes the last page once the
  // total is known, so the address and the pager agree.
  useEffect(() => {
    if (totalCount === undefined) {
      return
    }
    const lastPage = Math.max(1, Math.ceil(totalCount / view.pageSize))
    if (view.page > lastPage) {
      setView({ ...view, page: lastPage }, { replace: true })
    }
  }, [totalCount, view, setView])

  useEffect(() => {
    const controller = new AbortController()
    fetchDeadLetters(deadLettersPath, query, controller.signal)
      .then((result) => {
        if (result === forbidden) {
          setLoad({ url: loadKey, failed: true })
          return
        }
        setLoad({ url: loadKey, page: result, failed: false })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        console.warn(`Loading the dead letters of '${deadLettersPath}' failed`, error)
        setLoad({ url: loadKey, failed: true })
      })
    return () => controller.abort()
  }, [deadLettersPath, query, loadKey])

  const columns = useMemo<AxisColumn<DeadLetterItem>[]>(
    () => [
      {
        key: 'kind',
        kind: 'fixed',
        title: t('shell.inspector.deadLetters.kind'),
        sorter: true,
        filter: { kind: 'text' },
        render: (_value, item) => item.kind,
      },
      {
        key: 'attempts',
        kind: 'fixed',
        title: t('shell.inspector.deadLetters.attempts'),
        sorter: true,
        filter: { kind: 'number' },
        render: (_value, item) => item.attempts,
      },
      {
        key: 'lastError',
        kind: 'freeText',
        title: t('shell.inspector.deadLetters.lastError'),
        sorter: true,
        filter: { kind: 'text' },
        render: (_value, item) => item.lastError,
      },
      {
        key: 'createdAt',
        kind: 'fixed',
        title: t('shell.inspector.deadLetters.createdAt'),
        sorter: true,
        filter: { kind: 'date' },
        render: (_value, item) => formatValue(createdAtField, item.createdAt, {}, { locale, text: t }),
      },
    ],
    [locale, t],
  )

  return (
    <>
      <SectionPart testId="inspector-dead-letters" heading={{ title: t('shell.inspector.deadLetters.title') }}>
        <AxisTable<DeadLetterItem>
          rowKey={(item) => item.id}
          columns={columns}
          dataSource={load.page?.items}
          loading={loading}
          emptyText={t('shell.inspector.deadLetters.empty')}
          failure={
            load.failed && !loading ? (
              <AxisAlert
                data-testid="inspector-dead-letters-error"
                kind="error"
                message={t('shell.inspector.deadLetters.loadFailed')}
              />
            ) : undefined
          }
          view={{
            query: view,
            onChange: setView,
            total: load.page?.totalCount ?? 0,
            pageSizes: tablePageSizes(),
            search: true,
          }}
          toolbar={{ onRefresh: () => setReload((count) => count + 1) }}
          rowActions={{
            configured: deadLetterCommands.length,
            actions: (item) => deadLetterActions(item, (command) => setOpen({ command, item }), 'inspector'),
          }}
        />
      </SectionPart>
      {open && (
        <ReasonDialog
          title={t(`shell.inspector.commands.${open.command}`)}
          onSend={(reason) => sendDeadLetterCommand(deadLettersPath, open.item.id, open.command, reason)}
          onClose={() => setOpen(undefined)}
          onChanged={() => setReload((count) => count + 1)}
        />
      )}
    </>
  )
}
