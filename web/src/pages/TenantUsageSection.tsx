import { Flex, Progress, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { AxisTable } from '../platform/AxisTable'
import { numberColumn } from '../platform/numberColumn'
import { useDesignTokens } from '../platform/themeMode'
import { TenantUsageDayTable } from '../platform/TenantUsageDayTable'
import { SectionPart } from '../platform/SectionParts'
import { useText } from '../platform/texts'
import { StatusTag } from '../platform/StatusTag'
import type { StatusTone } from '../platform/statusTones'
import { TermList } from '../platform/TermList'
import { AxisButton } from '../platform/AxisButton'
import { fetchCurrentUser } from '../platform/currentUser'
import { formatValue } from '../platform/formatValue'
import {
  fetchTenantUsage,
  formatBytes,
  type TenantQuotaUse,
  type TenantSubscription,
  type TenantSubscriptionState,
  type TenantUsage,
} from '../platform/tenantUsage'
import { usePlatform } from './context'

/** Proposed: the tone of each state's tag, by what the state asks of the administrator. */
const stateTones: Record<TenantSubscriptionState, StatusTone> = {
  trialing: 'neutral',
  active: 'success',
  pastDue: 'attention',
  readOnly: 'danger',
  cancelled: 'muted',
}

/** A row of the quota table: the quota's key, its limit and its use. */
type QuotaRow = TenantQuotaUse & { key: string }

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
  const [billingUrl, setBillingUrl] = useState<string | null>(null)
  const { colour, spacing } = useDesignTokens()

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
    // Proposed: the billing link is the current user's `billingUrl`, as the app switcher's and the read-only banner's are.
    fetchCurrentUser(controller.signal).then(
      (user) => {
        if (!controller.signal.aborted) {
          setBillingUrl(user?.billingUrl ?? null)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the current user failed', error)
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
              {subscription.planName[locale] ?? subscription.planName.en ?? Object.values(subscription.planName)[0]}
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
  // share of the limit, see docs/reference/tables.md#tables. The share is a thin bar across that column, `warning` from
  // 80%, and "At limit" is a tag beside the name, so the bar never reads as done. A quota with no counted use, such as one
  // of things at once, shows its limit alone.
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
          render: (_value, { key, limit, used }) => (
            <Flex gap="small" align="center">
              {t(`shell.users.usage.quota.${key}`)}
              {limit !== null && used !== null && used >= limit && (
                <StatusTag tone="attention">{t('shell.users.usage.atLimit')}</StatusTag>
              )}
            </Flex>
          ),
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
                strokeColor={share >= 0.8 ? colour.warning : undefined}
                aria-label={t(`shell.users.usage.quota.${key}`)}
                style={{ margin: 0, minWidth: 120 }}
              />
            )
          },
        },
      ]}
    />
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
        {/* Proposed: the days are open, under the table's own title. */}
        <TenantUsageDayTable
          days={usage.days}
          locale={locale}
          testId="tenant-usage-days"
          title={<Typography.Text strong>{t('shell.users.usage.days.title')}</Typography.Text>}
        />
      </Flex>
    </SectionPart>
  )
}
