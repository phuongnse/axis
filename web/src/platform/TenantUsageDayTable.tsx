import type { ReactNode } from 'react'
import { EmptyDash } from './EmptyValue'
import { AxisTable, type AxisTableView } from './AxisTable'
import { formatValue } from './formatValue'
import { useText } from './texts'
import { numberColumn } from './numberColumn'
import { formatBytes, type TenantUsageDay } from './tenantUsage'

/**
 * The day table of the cell console's Tenant view, which pages the days on the server. The sizes are formatted for
 * `locale`, the day in the one date format, and `testId` names the table. Every column filters and sorts, for a table
 * that the server pages, see docs/reference/tables.md#tables. `loading` and `failure` are those of {@link AxisTable}.
 */
export function TenantUsageDayTable({
  days,
  locale,
  testId,
  view,
  loading,
  failure,
}: {
  days: TenantUsageDay[]
  locale: string
  testId: string
  view: AxisTableView
  loading?: boolean
  failure?: ReactNode
}) {
  const t = useText()
  const count = (value: number | null) => (value === null ? <EmptyDash /> : value.toLocaleString(locale))

  return (
    <AxisTable<TenantUsageDay>
      testId={testId}
      rowKey={(row) => row.day}
      dataSource={days}
      view={view}
      loading={loading}
      failure={failure}
      emptyText={t('shell.users.usage.noDays')}
      columns={[
        {
          key: 'day',
          kind: 'fixed',
          filter: { kind: 'date' },
          sorter: true,
          title: t('shell.users.usage.day.date'),
          render: (_value, row) => formatValue({ name: 'day', type: 'date' }, row.day, {}, { locale, text: t }),
        },
        {
          key: 'databaseBytes',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.databaseBytes'),
          render: (_value, row) => formatBytes(row.databaseBytes, locale),
        },
        {
          key: 'fileBytes',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.fileBytes'),
          render: (_value, row) => formatBytes(row.fileBytes, locale),
        },
        {
          key: 'users',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.users'),
          render: (_value, row) => count(row.users),
        },
        {
          key: 'applications',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.applications'),
          render: (_value, row) => count(row.applications),
        },
        {
          key: 'emailsSent',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.emailsSent'),
          render: (_value, row) => count(row.emailsSent),
        },
        {
          key: 'connectorCalls',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.connectorCalls'),
          render: (_value, row) => count(row.connectorCalls),
        },
        {
          key: 'workItemsRun',
          kind: 'fixed',
          ...numberColumn,
          filter: { kind: 'number' },
          sorter: true,
          title: t('shell.users.usage.day.workItemsRun'),
          render: (_value, row) => count(row.workItemsRun),
        },
      ]}
    />
  )
}
