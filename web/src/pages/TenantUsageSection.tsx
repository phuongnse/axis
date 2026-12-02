import { Flex, Progress } from 'antd'
import { useEffect, useState } from 'react'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { EmptyDash } from '../platform/EmptyValue'
import { numberColumn } from '../platform/numberColumn'
import { TenantUsageDayTable } from '../platform/TenantUsageDayTable'
import { SectionPart } from '../platform/SectionParts'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import {
  fetchTenantUsage,
  formatQuotaAmount,
  quotaLevel,
  type TenantQuotaUse,
  type TenantUsage,
} from '../platform/tenantUsage'
import { usePlatform } from './context'

/** A quota of the usage table, keyed by the quota's key. */
type QuotaRow = { key: string } & TenantQuotaUse

/**
 * The "Usage" section of the users page for an administrator in a cell tenant. It renders nothing unless
 * `GET /api/tenant/usage` answers `200`, so it stays hidden outside a cell and for a non-administrator. Its quota table
 * follows docs/reference/platform-pages.md#export-data-and-usage.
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
        <TenantUsageDayTable days={usage.days} locale={locale} testId="tenant-usage-days" />
      </Flex>
    </SectionPart>
  )
}
