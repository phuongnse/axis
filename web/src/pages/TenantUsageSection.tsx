import { Flex, Progress, Typography } from 'antd'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { Chart } from '../platform/Chart'
import { EmptyDash } from '../platform/EmptyValue'
import { EmptyState } from '../platform/EmptyState'
import { formatValue } from '../platform/formatValue'
import { numberColumn } from '../platform/numberColumn'
import { SectionPart } from '../platform/SectionParts'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import {
  fetchTenantUsage,
  formatBytes,
  formatQuotaAmount,
  quotaLevel,
  type TenantQuotaUse,
  type TenantUsage,
  type TenantUsageDay,
} from '../platform/tenantUsage'
import { usePlatform } from './context'

/** A quota of the usage table, keyed by the quota's key. */
type QuotaRow = { key: string } & TenantQuotaUse

/** The bytes in a megabyte. The storage chart plots megabytes, so its axis steps fall on round sizes. */
const megabyte = 1024 ** 2

/**
 * The "Usage" section of the users page for an administrator in a cell tenant. It renders nothing unless
 * `GET /api/tenant/usage` answers `200`, so it stays hidden outside a cell and for a non-administrator. Its quota table
 * and its last 30 days follow docs/reference/platform-pages.md#export-data-and-usage.
 */
export function TenantUsageSection() {
  const t = useText()
  const { locale } = usePlatform().current
  const { colour } = useDesignTokens()
  const [usage, setUsage] = useState<TenantUsage | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchTenantUsage(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setUsage(answer)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the usage failed', error)
        }
      },
    )
    return () => controller.abort()
  }, [])

  if (!usage) {
    return null
  }

  const quotas: QuotaRow[] = Object.entries(usage.quotas).map(([key, quota]) => ({ key, ...quota }))
  const columns: AxisColumn<QuotaRow>[] = [
    {
      key: 'quota',
      kind: 'fixed',
      title: t('shell.users.usage.quotas.quota'),
      render: (_value, row) => t(`shell.users.usage.quota.${row.key}`),
    },
    {
      key: 'used',
      kind: 'fixed',
      ...numberColumn,
      title: t('shell.users.usage.quotas.used'),
      render: (_value, row) => (row.used === null ? <EmptyDash /> : formatQuotaAmount(row.key, row.used, locale)),
    },
    {
      key: 'limit',
      kind: 'fixed',
      ...numberColumn,
      title: t('shell.users.usage.quotas.limit'),
      render: (_value, row) =>
        row.limit === null ? t('shell.users.usage.noLimit') : formatQuotaAmount(row.key, row.limit, locale),
    },
    {
      // The last column takes the width the others leave, since the table has no free text.
      key: 'share',
      kind: 'fixed',
      title: t('shell.users.usage.quotas.share'),
      render: (_value, row) => {
        const level = quotaLevel(row)
        if (level === null || row.limit === null || row.used === null) {
          return <EmptyDash />
        }
        return (
          <Progress
            percent={row.limit === 0 ? 100 : Math.min(100, (row.used / row.limit) * 100)}
            showInfo={false}
            size={{ height: 6 }}
            strokeColor={colour[level]}
            aria-label={t(`shell.users.usage.quota.${row.key}`)}
            data-tone={level}
          />
        )
      },
    },
  ]

  return (
    <SectionPart testName="tenant-usage" heading={{ title: t('shell.users.usage.title') }}>
      <Flex vertical gap="middle">
        <AxisTable<QuotaRow>
          testId="tenant-usage-quotas"
          rowKey={(row) => row.key}
          dataSource={quotas}
          columns={columns}
        />
        <TenantUsageDays days={usage.days} locale={locale} />
      </Flex>
    </SectionPart>
  )
}

/**
 * The last 30 days of the usage, under the quotas: two line charts, Storage and Activity, with their names muted above,
 * or the empty state when no day is recorded, see docs/reference/platform-pages.md#export-data-and-usage. The API sends
 * the newest day first, and the charts run oldest first. `data-testid` is `tenant-usage-days`, which holds the heading,
 * the charts and the empty state.
 */
function TenantUsageDays({ days, locale }: { days: TenantUsageDay[]; locale: string }) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const chart = useMemo(() => {
    const oldest = [...days].reverse()
    return {
      categories: oldest.map((day) => formatValue({ name: 'day', type: 'date' }, day.day, {}, { locale, text: t })),
      storage: [
        {
          label: t('shell.users.usage.day.databaseBytes'),
          values: oldest.map((day) => day.databaseBytes / megabyte),
        },
        { label: t('shell.users.usage.day.fileBytes'), values: oldest.map((day) => day.fileBytes / megabyte) },
      ],
      activity: [
        { label: t('shell.users.usage.day.emailsSent'), values: oldest.map((day) => day.emailsSent) },
        { label: t('shell.users.usage.day.connectorCalls'), values: oldest.map((day) => day.connectorCalls) },
        { label: t('shell.users.usage.day.workItemsRun'), values: oldest.map((day) => day.workItemsRun) },
      ],
    }
  }, [days, locale, t])
  // The formats are stable per locale, so the chart does not redraw on each render.
  const storageFormat = useCallback((megabytes: number) => formatBytes(megabytes * megabyte, locale), [locale])
  const countFormat = useCallback((value: number) => value.toLocaleString(locale), [locale])

  return (
    <Flex vertical gap={spacing.lg} data-testid="tenant-usage-days">
      <Typography.Text strong>{t('shell.users.usage.days.title')}</Typography.Text>
      {days.length === 0 ? (
        <EmptyState text={t('shell.users.usage.noDays')} />
      ) : (
        <>
          <div>
            <span style={{ color: colour.textMuted }}>{t('shell.users.usage.days.storage')}</span>
            <Chart
              kind="line"
              title={t('shell.users.usage.days.storage')}
              categories={chart.categories}
              series={chart.storage}
              format={storageFormat}
              categoryTitle={t('shell.users.usage.day.date')}
            />
          </div>
          <div>
            <span style={{ color: colour.textMuted }}>{t('shell.users.usage.days.activity')}</span>
            <Chart
              kind="line"
              title={t('shell.users.usage.days.activity')}
              categories={chart.categories}
              series={chart.activity}
              format={countFormat}
              categoryTitle={t('shell.users.usage.day.date')}
            />
          </div>
        </>
      )}
    </Flex>
  )
}
