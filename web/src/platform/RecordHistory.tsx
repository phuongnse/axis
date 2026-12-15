import { Flex, Pagination, Space, Spin, Typography } from 'antd'
import { AxisAlert } from './AxisAlert'
import { type ReactNode, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { EmptyState } from './EmptyState'
import { EventTime } from './EventTime'
import { historySummary } from './historySummary'
import { inspectTarget } from './inspection'
import { inspectorPath, useInspectorPages } from './inspectorPages'
import { PersonName } from './PersonName'
import { paginationItems } from './pagination'
import { fetchHistory, historyPageSize, type HistoryItem, type HistoryPage } from './records'
import { SectionPart } from './SectionParts'
import type { FieldMetadata } from './site'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

interface RecordHistoryProps {
  /** The path of the application site the form is on, for the links to its inspector pages. */
  sitePath: string
  /** The names of the site's navigation pages, in navigation order. */
  pages: readonly string[]
  recordsPath: string
  recordId: string
  /** The entity's fields, to show the labels of the fields an entry names. */
  fields: readonly FieldMetadata[]
  /** The UI locale, for the summary of each entry. */
  locale: string
}

/** The outcome of the last finished request. */
interface LoadState {
  /** The page requested, so a result for an older request shows as loading. */
  page?: number
  /** The last page loaded. It stays while the next page loads. */
  result?: HistoryPage
  failed: boolean
}

/** The text of `key`, or `fallback` when no catalog has the key. */
function textOr(t: (key: string) => string, key: string, fallback: string): string {
  const text = t(key)
  return text === key ? fallback : text
}

/**
 * Who did what an entry records: a person by name through `PersonName`, System, Anonymous, or the raw actor id, see
 * docs/reference/actions-and-controls.md#text ("A person by name").
 */
function actorOf({ actor, actorName }: HistoryItem, t: (key: string) => string): ReactNode {
  if (actorName !== null) {
    return <PersonName id={actor} name={actorName} />
  }
  if (actor === 'system') {
    return t('shell.history.system')
  }
  return actor === 'anonymous' ? t('shell.history.anonymous') : actor
}

/**
 * The history of a saved record, the form page's last part: its audit records, newest first, 20 to a page. Each entry
 * shows its action, who did it, when, and a short summary. An entry with an `inspectPath` also links
 * to the instance on the first navigation page whose process inspector names its process. The part
 * loads the pages' metadata only when an entry on screen has an `inspectPath`. The page is the panel's own and stays
 * out of the URL. A failed load shows an error inside the part and leaves the form working.
 */
export function RecordHistory({ sitePath, pages, recordsPath, recordId, fields, locale }: RecordHistoryProps) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const [page, setPage] = useState(1)
  const [state, setState] = useState<LoadState>({ failed: false })
  const loading = state.page !== page
  const failed = state.failed && !loading

  useEffect(() => {
    const controller = new AbortController()
    fetchHistory(recordsPath, recordId, page, controller.signal)
      .then((result) => setState({ page, result, failed: false }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn(`Loading the history of '${recordId}' failed`, error)
          setState({ page, failed: true })
        }
      })
    return () => controller.abort()
  }, [recordsPath, recordId, page])

  const wantsLinks = state.result?.items.some((item) => typeof item.inspectPath === 'string') ?? false
  const inspectors = useInspectorPages(sitePath, pages, wantsLinks)

  const items = state.result?.items ?? []
  const totalCount = state.result?.totalCount ?? 0

  return (
    <SectionPart
      testId="record-history"
      heading={{ title: t('shell.history.title'), line: t('shell.history.line') }}
      busy={loading}
    >
      {failed ? (
        <AxisAlert data-testid="record-history-error" kind="error" message={t('shell.history.loadFailed')} />
      ) : (
        <Spin spinning={loading}>
          {!loading && items.length === 0 ? (
            <EmptyState text={t('shell.history.empty')} />
          ) : (
            <Flex vertical>
              {items.map((item) => {
                const summary = historySummary(item, fields, t, locale)
                const target = typeof item.inspectPath === 'string' ? inspectTarget(item.inspectPath) : null
                const inspectorPage = target === null ? undefined : inspectors?.get(target.process)
                return (
                  <Flex
                    key={item.id}
                    vertical
                    gap={2}
                    data-testid="history-entry"
                    style={{ paddingBlock: spacing.sm, borderBlockEnd: `1px solid ${colour.divider}` }}
                  >
                    <Space wrap size="small">
                      <Typography.Text strong>
                        {textOr(t, `shell.history.action.${item.action}`, item.action)}
                      </Typography.Text>
                      <Typography.Text>{actorOf(item, t)}</Typography.Text>
                      <Typography.Text type="secondary">
                        <EventTime value={item.occurredAt} />
                      </Typography.Text>
                      {target !== null && inspectorPage !== undefined && (
                        <Link
                          to={inspectorPath(sitePath, inspectorPage, target.instanceId)}
                          data-testid="history-inspect-link"
                        >
                          {t('shell.history.openInstance')}
                        </Link>
                      )}
                    </Space>
                    {summary.map((line) => (
                      <Typography.Text key={line} type="secondary">
                        {line}
                      </Typography.Text>
                    ))}
                  </Flex>
                )
              })}
            </Flex>
          )}
          {totalCount > historyPageSize && (
            <Flex justify="end" style={{ marginTop: spacing.lg }}>
              <Pagination
                current={page}
                pageSize={historyPageSize}
                total={totalCount}
                showSizeChanger={false}
                itemRender={paginationItems(page, t)}
                onChange={setPage}
              />
            </Flex>
          )}
        </Spin>
      )}
    </SectionPart>
  )
}
