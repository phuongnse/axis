import { Flex, Progress, Typography } from 'antd'
import { useEffect, useId, useState } from 'react'
import { ColumnGrid, ColumnGridCell } from '../platform/ColumnGrid'
import { FoldButton } from '../platform/FoldButton'
import { useDesignTokens } from '../platform/themeMode'
import { TenantUsageDayTable } from '../platform/TenantUsageDayTable'
import { SectionPart } from '../platform/SectionParts'
import { useText } from '../platform/texts'
import { StatusTag } from '../platform/StatusTag'
import type { StatusTone } from '../platform/statusTones'
import { TermList } from '../platform/TermList'
import { AxisButton } from '../platform/AxisButton'
import { fetchCurrentUser } from '../platform/currentUser'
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

const dayInMilliseconds = 24 * 60 * 60 * 1000

/**
 * Proposed: the day that the state's sentence names. An active subscription names its paid-through date, the day before
 * its next date; every other state names its next date.
 */
function namedDay({ state, nextAt }: TenantSubscription): Date {
  const next = new Date(nextAt)
  return state === 'active' ? new Date(next.getTime() - dayInMilliseconds) : next
}

/** The whole days from now to `at`, at least 0, for the relative words of the state's sentence. */
function daysUntil(at: string): number {
  return Math.max(0, Math.ceil((new Date(at).getTime() - Date.now()) / dayInMilliseconds))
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
  const [daysOpen, setDaysOpen] = useState(false)
  const daysId = useId()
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
  const quotaName = (key: string) => t(`shell.users.usage.quota.${key}`)

  /**
   * Proposed: a quota whose use the server counts is a meter: its name and "{used} of {limit}" on one line over a thin bar.
   * The bar turns to `warning` from 80% and stays `warning` at the limit, where the "At limit" tag says so in words, so the
   * bar never reads as done. A quota with no limit shows its use and "No limit".
   */
  function meter(key: string, { limit, used }: TenantQuotaUse & { used: number }) {
    const name = quotaName(key)
    const atLimit = limit !== null && used >= limit
    const share = limit === null ? 0 : Math.min(used / limit, 1)
    const figure =
      limit === null
        ? `${amount(key, used)} · ${t('shell.users.usage.noLimit')}`
        : t('shell.users.usage.usedOfLimit').replace('{used}', amount(key, used)).replace('{limit}', amount(key, limit))
    return (
      <ColumnGridCell key={key} width={6}>
        <Flex vertical gap={spacing.xs / 2} data-testid={`tenant-usage-quota-${key}`}>
          <Flex justify="space-between" align="center" gap="small" wrap>
            <Typography.Text strong>{name}</Typography.Text>
            <Flex gap="small" align="center">
              {atLimit && <StatusTag tone="attention">{t('shell.users.usage.atLimit')}</StatusTag>}
              <Typography.Text style={{ fontVariantNumeric: 'tabular-nums' }}>{figure}</Typography.Text>
            </Flex>
          </Flex>
          {limit !== null && (
            <Progress
              percent={share * 100}
              status="normal"
              showInfo={false}
              size={{ height: 6 }}
              strokeColor={share >= 0.8 ? colour.warning : undefined}
              aria-label={name}
            />
          )}
        </Flex>
      </ColumnGridCell>
    )
  }

  const counted = Object.entries(usage.quotas).filter(
    (entry): entry is [string, TenantQuotaUse & { used: number }] => entry[1].used !== null,
  )
  const limitsOnly = Object.entries(usage.quotas).filter(([, quota]) => quota.used === null)

  const subscription = usage.subscription ?? null
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })

  // Proposed: the plan first, as a block with no frame, see docs/reference/subscriptions.md#what-a-tenant-administrator-sees.
  const plan = subscription && (
    <Flex vertical gap={spacing.xs / 2} data-testid="tenant-usage-plan">
      <Flex gap="small" align="center" wrap>
        <Typography.Text style={{ fontSize: 20, lineHeight: '28px', fontWeight: 600 }}>
          {subscription.planName[locale] ?? subscription.planName.en ?? Object.values(subscription.planName)[0]}
        </Typography.Text>
        <StatusTag tone={stateTones[subscription.state]}>
          {t(`shell.users.usage.state.${subscription.state}`)}
        </StatusTag>
      </Flex>
      <Typography.Text type="secondary">
        {t(`shell.users.usage.next.${subscription.state}`)
          .replace('{date}', day.format(namedDay(subscription)))
          .replace('{relative}', relative.format(daysUntil(subscription.nextAt), 'day'))}
      </Typography.Text>
    </Flex>
  )

  // Proposed: the limits that the server counts no use for are the plan's limits, a strip of facts under the meters.
  const limits = limitsOnly.length > 0 && (
    <Flex vertical gap="small" data-testid="tenant-usage-limits">
      <Typography.Text strong>{t('shell.users.usage.limits')}</Typography.Text>
      <TermList
        row
        terms={limitsOnly.map(([key, { limit }]) => ({
          key,
          term: quotaName(key),
          value: limit === null ? t('shell.users.usage.noLimit') : amount(key, limit),
        }))}
      />
    </Flex>
  )

  // Proposed: the days fold, closed at first, so the section reads as the plan and its use.
  const days = (
    <Flex vertical gap="small">
      <Flex align="center" gap={spacing.xs / 2}>
        <FoldButton
          open={daysOpen}
          onToggle={() => setDaysOpen((open) => !open)}
          names={{ show: 'shell.users.usage.days.show', hide: 'shell.users.usage.days.hide' }}
          controls={daysId}
        />
        <Typography.Text strong>{t('shell.users.usage.days.title')}</Typography.Text>
      </Flex>
      <div id={daysId}>
        {daysOpen && <TenantUsageDayTable days={usage.days} locale={locale} testId="tenant-usage-days" />}
      </div>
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
        <ColumnGrid>{counted.map(([key, quota]) => meter(key, quota))}</ColumnGrid>
        {limits}
        {days}
      </Flex>
    </SectionPart>
  )
}
