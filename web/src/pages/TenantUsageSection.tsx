import { Flex, Progress, Typography } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { AxisTable } from '../platform/AxisTable'
import { numberColumn } from '../platform/numberColumn'
import { useDesignTokens } from '../platform/themeMode'
import { Chart } from '../platform/Chart'
import { EmptyState } from '../platform/EmptyState'
import { SectionPart } from '../platform/SectionParts'
import { useText } from '../platform/texts'
import { StatusTag } from '../platform/StatusTag'
import type { StatusTone } from '../platform/statusTones'
import { TermList } from '../platform/TermList'
import { AxisButton } from '../platform/AxisButton'
import { useCurrentUser } from '../platform/currentUser'
import { formatValue } from '../platform/formatValue'
import { localized } from '../platform/site'
import {
  fetchTenantUsage,
  formatBytes,
  type TenantQuotaUse,
  type TenantSubscription,
  type TenantSubscriptionState,
  type TenantUsage,
} from '../platform/tenantUsage'
import { usePlatform } from './context'

/**
 * Proposed: the tone of each state's tag, by what the state asks of the administrator. The tag names the subscription,
 * so `readOnly` reads Expired: its term ended, and the tenant's own read-only status is the shell's banner.
 */
const stateTones: Record<TenantSubscriptionState, StatusTone> = {
  trialing: 'neutral',
  active: 'success',
  pastDue: 'attention',
  readOnly: 'danger',
  cancelled: 'muted',
}

/** A row of the quota table: the quota's key, its limit and its use. */
type QuotaRow = TenantQuotaUse & { key: string }

const megabyte = 1024 * 1024

const dayInMilliseconds = 24 * 60 * 60 * 1000

/**
 * Proposed: the day that the state's sentence names. An active subscription names its paid-through date, the day before
 * its next date; every other state names its next date.
 */
function namedDay({ state, nextAt }: TenantSubscription): Date {
  const next = new Date(nextAt)
  return state === 'active' ? new Date(next.getTime() - dayInMilliseconds) : next
}

/**
 * The "Usage" section of the users page for an administrator in a cell tenant. It renders nothing unless
 * `GET /api/tenant/usage` answers `200`, so it stays hidden outside a cell and for a non-administrator.
 */
export function TenantUsageSection() {
  const t = useText()
  const { locale } = usePlatform().current
  const [usage, setUsage] = useState<TenantUsage | null>(null)
  // Proposed: the billing link is the current user's `billingUrl`, as the app switcher's and the read-only banner's are.
  const billingUrl = useCurrentUser()?.billingUrl ?? null
  const { colour, spacing } = useDesignTokens()
  // The storage chart plots megabytes, so its axis steps fall on round sizes.
  const megabytes = useCallback((value: number) => formatBytes(value * megabyte, locale), [locale])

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

  const amount = (key: string, value: number) =>
    key === 'storage' ? formatBytes(value, locale) : value.toLocaleString(locale)

  const subscription = usage.subscription ?? null

  // Proposed: the plan is a strip of facts: the plan's name with its state's tag, and the next date under a term that
  // names it by the state, as a date that is data reads, see docs/reference/frontend.md#shown-values and
  // docs/reference/subscriptions.md#what-a-tenant-administrator-sees.
  const plan = subscription && (
    <TermList
      row
      terms={[
        {
          key: 'plan',
          term: t('shell.users.usage.plan'),
          value: (
            <Flex gap="small" align="center" wrap>
              {localized(subscription.planName, locale)}
              <StatusTag tone={stateTones[subscription.state]}>
                {t(`shell.users.usage.state.${subscription.state}`)}
              </StatusTag>
            </Flex>
          ),
        },
        {
          key: 'next',
          term: t(`shell.users.usage.nextTerm.${subscription.state}`),
          value: formatValue(
            { name: 'next', type: 'date' },
            namedDay(subscription).toISOString().slice(0, 10),
            {},
            { locale, text: t },
          ),
        },
      ]}
    />
  )

  // Proposed: every quota is one row of one table with no free text, so the width left goes to its last column, the
  // share of the limit, see docs/reference/tables.md#tables. The share is a thin bar across that column with three
  // levels: `primary` under 80%, `warning` from 80% and `danger` at the limit. Used and Limit say the same in figures, so
  // no tag repeats it. A quota with no counted use, such as one of things at once, shows its limit alone.
  const quotas = (
    <AxisTable<QuotaRow>
      testId="tenant-usage-quotas"
      rowKey={(row) => row.key}
      dataSource={Object.entries(usage.quotas).map(([key, quota]) => ({ key, ...quota }))}
      columns={[
        {
          key: 'quota',
          kind: 'fixed',
          title: t('shell.users.usage.column.quota'),
          render: (_value, row) => t(`shell.users.usage.quota.${row.key}`),
        },
        {
          key: 'used',
          kind: 'fixed',
          ...numberColumn,
          title: t('shell.users.usage.column.used'),
          render: (_value, { key, used }) => (used === null ? null : amount(key, used)),
        },
        {
          key: 'limit',
          kind: 'fixed',
          ...numberColumn,
          title: t('shell.users.usage.column.limit'),
          render: (_value, { key, limit }) => (limit === null ? t('shell.users.usage.noLimit') : amount(key, limit)),
        },
        {
          key: 'share',
          kind: 'fixed',
          title: t('shell.users.usage.column.share'),
          render: (_value, { key, limit, used }) => {
            if (used === null || limit === null) {
              return null
            }
            const share = Math.min(used / limit, 1)
            return (
              <Progress
                data-testid={`tenant-usage-quota-${key}`}
                percent={share * 100}
                status="normal"
                showInfo={false}
                size={{ height: 6 }}
                strokeColor={share >= 1 ? colour.danger : share >= 0.8 ? colour.warning : undefined}
                aria-label={t(`shell.users.usage.quota.${key}`)}
                style={{ margin: 0, minWidth: 120 }}
              />
            )
          },
        },
      ]}
    />
  )

  // Proposed: the last 30 days are two charts, one above the other across the section, on one axis of days, oldest
  // first: Storage, the database and the files in bytes, and Activity, the emails, connector calls and background jobs
  // of each day. Each chart holds one unit, so no chart has two value axes. The quotas above show the users and the
  // applications as they are now, so no chart repeats them.
  const oldestFirst = [...usage.days].reverse()
  const categories = oldestFirst.map((entry) =>
    formatValue({ name: 'day', type: 'date' }, entry.day, {}, { locale, text: t }),
  )
  const chart = (titleKey: string, testId: string, content: Omit<Parameters<typeof Chart>[0], 'title'>) => (
    <Flex vertical gap={spacing.xs} data-testid={testId}>
      <Typography.Text type="secondary">{t(titleKey)}</Typography.Text>
      <Chart title={t(titleKey)} {...content} />
    </Flex>
  )
  const days = (
    <Flex vertical gap={spacing.xs}>
      <Typography.Text strong>{t('shell.users.usage.days.title')}</Typography.Text>
      {usage.days.length === 0 ? (
        <EmptyState text={t('shell.users.usage.noDays')} />
      ) : (
        <Flex vertical gap={spacing.lg}>
          {chart('shell.users.usage.chart.storage', 'tenant-usage-storage', {
            kind: 'line',
            categories,
            format: megabytes,
            series: [
              {
                label: t('shell.users.usage.day.databaseBytes'),
                values: oldestFirst.map((entry) => entry.databaseBytes / megabyte),
              },
              {
                label: t('shell.users.usage.day.fileBytes'),
                values: oldestFirst.map((entry) => entry.fileBytes / megabyte),
              },
            ],
          })}
          {chart('shell.users.usage.chart.activity', 'tenant-usage-activity', {
            kind: 'line',
            categories,
            series: [
              { label: t('shell.users.usage.day.emailsSent'), values: oldestFirst.map((entry) => entry.emailsSent) },
              {
                label: t('shell.users.usage.day.connectorCalls'),
                values: oldestFirst.map((entry) => entry.connectorCalls),
              },
              {
                label: t('shell.users.usage.day.workItemsRun'),
                values: oldestFirst.map((entry) => entry.workItemsRun),
              },
            ],
          })}
        </Flex>
      )}
    </Flex>
  )

  return (
    <SectionPart
      testName="tenant-usage"
      heading={{ title: t(subscription ? 'shell.users.usage.titleWithPlan' : 'shell.users.usage.title') }}
      action={
        subscription && billingUrl ? (
          <AxisButton role="secondary" href={billingUrl}>
            {t('shell.users.usage.billing')}
          </AxisButton>
        ) : undefined
      }
    >
      <Flex vertical gap={spacing.lg}>
        {plan}
        {quotas}
        {days}
      </Flex>
    </SectionPart>
  )
}
