import { AxisTable, type AxisColumn } from './AxisTable'
import type { CellHostRequestState } from './cell'
import type { HostTexts } from './HostRequestDialog'
import { useText } from './texts'
import { updatedColumns } from './updatedColumns'

interface HostRequestTableProps {
  requests: CellHostRequestState[]
  /** The prefix of the texts: `hostRequest.host|state|expiresAt`, `hostRequest.state.*` and `noHostRequests`. */
  texts: HostTexts
  locale: string
  testId: string
  /**
   * Whether the table ends with Updated and Updated by. Only the users page sets it, because only `GET /api/tenant/hosts`
   * answers them. The cell console's table has neither yet, so it never mounts `PersonName`.
   */
  updated?: boolean
}

/**
 * The list of the hosts that a tenant asked for, with each host's state and, while it is pending, the date it expires.
 * The cell console's Tenant view and the users page's Hosts section both draw it, see
 * docs/reference/shared-widgets.md#which-widget. It is a small table with no view controls, so it shows every host, see
 * docs/reference/tables.md#tables. With `updated` it ends with Updated and Updated by through `updatedColumns`, with no view
 * controls, see docs/reference/tables.md#tables.
 */
export function HostRequestTable({ requests, texts, locale, testId, updated = false }: HostRequestTableProps) {
  const t = useText()
  const columns: AxisColumn<CellHostRequestState>[] = [
    {
      key: 'host',
      kind: 'freeText',
      title: t(`${texts}.hostRequest.host`),
      render: (_value, row) => row.host,
    },
    {
      key: 'state',
      kind: 'fixed',
      title: t(`${texts}.hostRequest.state`),
      render: (_value, row) => t(`${texts}.hostRequest.state.${row.state}`),
    },
    {
      key: 'expiresAt',
      kind: 'fixed',
      title: t(`${texts}.hostRequest.expiresAt`),
      render: (_value, row) => (row.state === 'pending' ? new Date(row.expiresAt).toLocaleString(locale) : null),
    },
    ...(updated
      ? updatedColumns<CellHostRequestState>(t, {
          updatedAt: (row) => row.updatedAt ?? null,
          updatedBy: (row) => row.updatedBy ?? null,
        })
      : []),
  ]
  return (
    <AxisTable<CellHostRequestState>
      testId={testId}
      rowKey={(row) => row.host}
      dataSource={requests}
      columns={columns}
      emptyText={t(`${texts}.noHostRequests`)}
    />
  )
}
