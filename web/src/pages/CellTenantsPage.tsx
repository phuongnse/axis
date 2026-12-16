import { Flex } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { AxisButton } from '../platform/AxisButton'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import {
  fetchCellTenants,
  type CellFailedWork,
  type CellTenant,
  type CellTenantPage,
  type CellTenantStatus,
  type CellTenantUsage,
  cellActorText,
  cellTenantAddress,
  cellTenantStatusTones,
} from '../platform/cell'
import { EmptyDash } from '../platform/EmptyValue'
import { PageLayout } from '../platform/PageLayout'
import { StatusTag } from '../platform/StatusTag'
import { useText } from '../platform/texts'
import { updatedColumns } from '../platform/updatedColumns'
import { recordQuery, tablePageSizes } from '../platform/tableQuery'
import { formatQuotaAmount } from '../platform/tenantUsage'
import { useTableView } from '../platform/useTableView'
import { usePlatform } from './context'
import { useCellConsole } from './cellConsoleContext'
import { CreateCellTenantModal } from './CreateCellTenantModal'

const statuses: CellTenantStatus[] = ['active', 'readOnly', 'suspended', 'provisioning', 'deleting']

/** The columns the view's filter and sort can name, in table order, see `docs/reference/tenant-lifecycle.md#routes`. */
const tenantFields = [
  { name: 'id', type: 'text' },
  { name: 'status', type: 'enum' },
  { name: 'application', type: 'text' },
  { name: 'hosts', type: 'text' },
  { name: 'instances', type: 'integer' },
  { name: 'unknownCalls', type: 'integer' },
  { name: 'deadLetters', type: 'integer' },
  { name: 'storage', type: 'integer' },
  { name: 'users', type: 'integer' },
  { name: 'applications', type: 'integer' },
  { name: 'emailsPerDay', type: 'integer' },
  { name: 'newestArchiveAt', type: 'date' },
  { name: 'updatedAt', type: 'date' },
  { name: 'updatedBy', type: 'text' },
] as const

/** An archive older than this is stale, see `docs/reference/cell-console.md#views`. The daily run leaves two hours of slack. */
const staleArchiveMs = 26 * 60 * 60 * 1000

/**
 * The Tenants view of the cell console: one row per tenant of the cell, with its failed work, its usage against its
 * limits and the time of its newest archive, which carries a mark when it is more than 26 hours old. The server searches,
 * filters, sorts and pages the list. The table has Search, which looks in the id and the hosts, Filter on every column,
 * Columns, a sort on every column but Hosts, and a pager with a page size, all kept in the address. It ends with Updated and
 * Updated by, the time and the kind of actor of the tenant's last change, as plain words, see
 * `docs/reference/cell-console.md#views` and `docs/reference/tables.md#tables`. Create tenant opens the
 * dialog that creates a tenant, and the list loads again when the create job ends or Refresh is pressed.
 */
export function CellTenantsPage() {
  const t = useText()
  const { onRefused } = useCellConsole()
  const { locale } = usePlatform().current
  const { view, setView } = useTableView(tenantFields)
  const query = recordQuery(view)
  const [tenants, setTenants] = useState<CellTenantPage | 'failed'>()
  const [creating, setCreating] = useState(false)
  // Counts the create jobs that ended and Refresh, so the list loads again.
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchCellTenants(query, controller.signal).then(
      (result) => {
        if (result.kind === 'ok') {
          setTenants(result.value)
        } else {
          onRefused(result.kind)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the cell tenants failed', error)
          setTenants('failed')
        }
      },
    )
    return () => controller.abort()
  }, [onRefused, query, reload])

  const columns = useMemo<AxisColumn<CellTenant>[]>(() => {
    const statusOptions = statuses.map((value) => ({ value, label: t(`shell.cell.tenants.status.${value}`) }))

    const failedCount = (key: keyof CellFailedWork) => (_value: unknown, tenant: CellTenant) =>
      tenant.failedWork ? tenant.failedWork[key] : <EmptyDash />

    const usageCell = (key: keyof CellTenantUsage) => (_value: unknown, tenant: CellTenant) => {
      const { limit, used } = tenant.usage[key]
      if (used === null) {
        return <EmptyDash />
      }
      const amount = (value: number) => formatQuotaAmount(key, value, locale)
      return limit === null
        ? t('shell.cell.tenants.usedNoLimit').replace('{used}', amount(used))
        : t('shell.cell.tenants.usedOfLimit').replace('{used}', amount(used)).replace('{limit}', amount(limit))
    }

    const archiveCell = (_value: unknown, tenant: CellTenant) => {
      if (tenant.newestArchiveAt === null) {
        return <EmptyDash />
      }
      const stale = Date.now() - Date.parse(tenant.newestArchiveAt) > staleArchiveMs
      return (
        <Flex gap="small" align="center" wrap>
          {new Date(tenant.newestArchiveAt).toLocaleString(locale)}
          {stale && (
            <StatusTag tone="attention" data-testid="cell-tenants-archive-stale">
              {t('shell.cell.tenants.archiveStale')}
            </StatusTag>
          )}
        </Flex>
      )
    }

    return [
      {
        key: 'id',
        kind: 'fixed',
        title: t('shell.cell.tenants.id'),
        sorter: true,
        render: (_value, tenant) => <Link to={cellTenantAddress(tenant.id)}>{tenant.id}</Link>,
        filter: { kind: 'text' },
      },
      {
        key: 'status',
        kind: 'fixed',
        title: t('shell.cell.tenants.status'),
        sorter: true,
        render: (_value, tenant) => (
          <StatusTag tone={cellTenantStatusTones[tenant.status]}>
            {t(`shell.cell.tenants.status.${tenant.status}`)}
          </StatusTag>
        ),
        filter: { kind: 'enum', options: statusOptions },
      },
      {
        key: 'application',
        kind: 'fixed',
        title: t('shell.cell.tenants.application'),
        sorter: true,
        render: (_value, tenant) => tenant.application ?? <EmptyDash />,
        filter: { kind: 'text' },
      },
      {
        key: 'hosts',
        kind: 'freeText',
        title: t('shell.cell.tenants.hosts'),
        render: (_value, tenant) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(tenant.hosts),
        filter: { kind: 'text' },
      },
      {
        key: 'instances',
        kind: 'fixed',
        title: t('shell.cell.tenants.failedInstances'),
        sorter: true,
        render: failedCount('instances'),
        filter: { kind: 'number' },
      },
      {
        key: 'unknownCalls',
        kind: 'fixed',
        title: t('shell.cell.tenants.unknownCalls'),
        sorter: true,
        render: failedCount('unknownCalls'),
        filter: { kind: 'number' },
      },
      {
        key: 'deadLetters',
        kind: 'fixed',
        title: t('shell.cell.tenants.deadLetters'),
        sorter: true,
        render: failedCount('deadLetters'),
        filter: { kind: 'number' },
      },
      {
        key: 'storage',
        kind: 'fixed',
        title: t('shell.cell.tenants.storage'),
        sorter: true,
        render: usageCell('storage'),
        filter: { kind: 'number' },
      },
      {
        key: 'users',
        kind: 'fixed',
        title: t('shell.cell.tenants.users'),
        sorter: true,
        render: usageCell('users'),
        filter: { kind: 'number' },
      },
      {
        key: 'applications',
        kind: 'fixed',
        title: t('shell.cell.tenants.applications'),
        sorter: true,
        render: usageCell('applications'),
        filter: { kind: 'number' },
      },
      {
        key: 'emailsPerDay',
        kind: 'fixed',
        title: t('shell.cell.tenants.emailsToday'),
        sorter: true,
        render: usageCell('emailsPerDay'),
        filter: { kind: 'number' },
      },
      {
        key: 'newestArchiveAt',
        kind: 'fixed',
        title: t('shell.cell.tenants.newestArchive'),
        sorter: true,
        render: archiveCell,
        filter: { kind: 'date' },
      },
      // The server sorts and filters these two, and the cell only gives the kind of actor, so it shows as plain words, see
      // docs/reference/tables.md#tables.
      ...updatedColumns<CellTenant>(t, {
        updatedAt: (tenant) => tenant.updatedAt,
        updatedBy: (tenant) => cellActorText(t, tenant.updatedBy),
        viewControls: true,
        plainActor: true,
      }),
    ]
  }, [locale, t])
  const page = typeof tenants === 'object' ? tenants : undefined

  return (
    <PageLayout title={t('shell.cell.tenants.title')}>
      <AxisTable<CellTenant>
        testId="cell-tenants"
        rowKey={(tenant) => tenant.id}
        dataSource={page?.items ?? []}
        loading={tenants === undefined}
        columns={columns}
        view={{
          query: view,
          onChange: setView,
          pageSizes: tablePageSizes(),
          total: page?.totalCount ?? 0,
          search: true,
        }}
        emptyText={t('shell.cell.tenants.empty')}
        toolbar={{
          onRefresh: () => setReload((count) => count + 1),
          main: (
            <AxisButton role="main" data-testid="cell-tenants-create" onClick={() => setCreating(true)}>
              {t('shell.cell.create.button')}
            </AxisButton>
          ),
        }}
        failure={
          tenants === 'failed' ? (
            <AxisAlert data-testid="cell-tenants-error" kind="error" message={t('shell.cell.tenants.loadFailed')} />
          ) : undefined
        }
      />
      {creating && (
        <CreateCellTenantModal onClose={() => setCreating(false)} onEnded={() => setReload((count) => count + 1)} />
      )}
    </PageLayout>
  )
}
