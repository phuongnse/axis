import { Flex, Typography } from 'antd'
import { useEffect, useState, type HTMLAttributes } from 'react'
import { Link } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { AuthoringRequestStateTag } from '../platform/AuthoringRequestStateTag'
import { authoringRequestStates } from '../platform/authoringRequestStates'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { EventTime } from '../platform/EventTime'
import { PersonName } from '../platform/PersonName'
import { studioRequestAddress } from '../platform/studioAddress'
import {
  fetchAuthoringRequests,
  ServerUnreachableError,
  type AuthoringRequest,
  type AuthoringRequestState,
} from '../platform/studio'
import { useStudioConnection } from '../platform/studioConnection'
import { recordQuery, tablePageSizes } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'
import { requestFields, requestTitle } from './studioAuthoringRequest'

/** The states a filter on State offers. Fixing is left out, because a filter reads a fix round as Working. */
const filterStates = (Object.keys(authoringRequestStates) as AuthoringRequestState[]).filter(
  (state) => state !== 'fixing',
)

/**
 * The AI requests of the open application: one row for each request, newest first unless the view sorts them, paged on the
 * server. A row shows the request's name, which opens its page, its state as a status tag, who sent it and when. The table
 * has Search, Filter, Columns, Views, Refresh, a sort on State, Sent by and Sent and a pager with a page size, all kept in the
 * address, see docs/reference/ai-authoring-in-studio.md#the-request-panel.
 */
export function StudioAuthoringRequests({ application }: { application: string }) {
  const t = useText()
  const { colour } = useDesignTokens()
  const { generation, lost } = useStudioConnection()
  const { view, setView, saved } = useTableView(requestFields, { tableKey: `studio.${application}.requests` })
  const query = recordQuery(view)
  const [requests, setRequests] = useState<{ items: AuthoringRequest[]; totalCount: number } | 'failed'>()
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchAuthoringRequests(application, query, controller.signal).then(setRequests, (error: unknown) => {
      if (controller.signal.aborted) {
        return
      }
      if (error instanceof ServerUnreachableError) {
        lost()
        return
      }
      console.warn(`Loading the AI requests of '${application}' failed`, error)
      setRequests('failed')
    })
    return () => controller.abort()
  }, [application, query, generation, reload, lost])

  const columns: AxisColumn<AuthoringRequest>[] = [
    {
      key: 'title',
      kind: 'freeText',
      title: t('shell.studio.aiRequests.request'),
      render: (_, row) => {
        // Proposed: a split request shows its parts progress and a part shows which request it belongs to (#6118).
        const relation =
          row.partsProgress != null
            ? t('shell.studio.aiRequest.guide.parts')
                .replace('{done}', String(row.partsProgress.done))
                .replace('{count}', String(row.partsProgress.total))
            : row.partOf != null
              ? t('shell.studio.aiRequests.partOf').replace('{title}', row.partOf.title ?? row.partOf.id)
              : null
        return (
          <Flex vertical>
            <Link data-testid="studio-ai-requests-link" to={studioRequestAddress(application, row.id)}>
              {requestTitle(row)}
            </Link>
            {relation !== null && (
              <Typography.Text data-testid="studio-ai-requests-relation" style={{ color: colour.textMuted }}>
                {relation}
              </Typography.Text>
            )}
          </Flex>
        )
      },
    },
    {
      key: 'state',
      kind: 'fixed',
      title: t('shell.studio.aiRequests.state'),
      filter: {
        kind: 'enum',
        options: filterStates.map((state) => ({ value: state, label: t(authoringRequestStates[state].word) })),
      },
      sorter: true,
      render: (_, row) => <AuthoringRequestStateTag state={row.state} testId="studio-ai-requests-state" />,
    },
    {
      key: 'author',
      kind: 'freeText',
      title: t('shell.studio.aiRequests.sentBy'),
      filter: { kind: 'text' },
      sorter: true,
      render: (_, row) => <PersonName id={row.author} name={row.authorName ?? row.author} />,
    },
    {
      key: 'sentAt',
      kind: 'fixed',
      title: t('shell.studio.aiRequests.sent'),
      filter: { kind: 'date' },
      sorter: true,
      render: (_, row) => <EventTime value={row.sentAt} />,
    },
  ]
  const list = typeof requests === 'object' ? requests : undefined

  return (
    <section data-testid="studio-ai-requests">
      <AxisTable<AuthoringRequest>
        columns={columns}
        rowKey={(row) => row.id}
        dataSource={list?.items ?? []}
        loading={requests === undefined}
        emptyText={t('shell.studio.aiRequests.empty')}
        view={{
          query: view,
          onChange: setView,
          saved,
          pageSizes: tablePageSizes(),
          total: list?.totalCount ?? 0,
          search: true,
        }}
        toolbar={{ onRefresh: () => setReload((value) => value + 1) }}
        failure={
          requests === 'failed' ? (
            <AxisAlert
              data-testid="studio-ai-requests-error"
              kind="error"
              message={t('shell.studio.aiRequests.loadFailed')}
            />
          ) : undefined
        }
        rowAttributes={(row) =>
          ({ 'data-testid': 'studio-ai-requests-row', 'data-id': row.id }) as HTMLAttributes<HTMLElement>
        }
      />
    </section>
  )
}
