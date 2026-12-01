import { Flex, Progress, Typography } from 'antd'
import { useEffect, useState } from 'react'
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

/**
 * The "Usage" section of the users page for an administrator in a cell tenant. It renders nothing unless
 * `GET /api/tenant/usage` answers `200`, so it stays hidden outside a cell and for a non-administrator.
 */
export function TenantUsageSection() {
  const t = useText()
  const { locale } = usePlatform().current
  const [usage, setUsage] = useState<TenantUsage | null>(null)
  const [billingUrl, setBillingUrl] = useState<string | null>(null)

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

  function quotaRow(key: string, { limit, used }: TenantQuotaUse) {
    const name = t(`shell.users.usage.quota.${key}`)
    const atLimit = limit !== null && used !== null && used >= limit
    let lines: string[]
    if (limit === null) {
      lines = used === null ? [t('shell.users.usage.noLimit')] : [t('shell.users.usage.noLimit'), amount(key, used)]
    } else if (used === null) {
      lines = [amount(key, limit)]
    } else {
      lines = [
        t('shell.users.usage.usedOfLimit').replace('{used}', amount(key, used)).replace('{limit}', amount(key, limit)),
      ]
    }
    return (
      <Flex key={key} vertical gap="small" data-testid={`tenant-usage-quota-${key}`}>
        <Typography.Text strong>{name}</Typography.Text>
        {limit !== null && used !== null && (
          <Progress percent={atLimit ? 100 : (used / limit) * 100} showInfo={false} aria-label={name} />
        )}
        <Flex gap="small" align="center" wrap>
          <Flex vertical>
            {lines.map((line, index) => (
              <Typography.Text key={index}>{line}</Typography.Text>
            ))}
          </Flex>
          {atLimit && <StatusTag tone="attention">{t('shell.users.usage.atLimit')}</StatusTag>}
        </Flex>
      </Flex>
    )
  }

  const subscription = usage.subscription ?? null
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })

  // Proposed: the plan and the subscription first, see docs/reference/subscriptions.md#what-a-tenant-administrator-sees.
  const plan = subscription && (
    <TermList
      row
      terms={[
        {
          key: 'plan',
          term: t('shell.users.usage.plan'),
          value: subscription.planName[locale] ?? subscription.planName.en ?? Object.values(subscription.planName)[0],
        },
        {
          key: 'status',
          term: t('shell.users.usage.status'),
          value: (
            <Flex gap="small" align="center" wrap>
              <StatusTag tone={stateTones[subscription.state]}>
                {t(`shell.users.usage.state.${subscription.state}`)}
              </StatusTag>
              <Typography.Text>
                {t(`shell.users.usage.next.${subscription.state}`).replace(
                  '{date}',
                  day.format(namedDay(subscription)),
                )}
              </Typography.Text>
            </Flex>
          ),
        },
      ]}
    />
  )

  return (
    <SectionPart
      testName="tenant-usage"
      heading={{ title: t('shell.users.usage.title') }}
      action={
        subscription && billingUrl ? (
          <AxisButton role="secondary" href={billingUrl}>
            {t('shell.users.usage.billing')}
          </AxisButton>
        ) : undefined
      }
    >
      <Flex vertical gap="middle">
        {plan}
        <Flex vertical gap="middle">
          {Object.entries(usage.quotas).map(([key, quota]) => quotaRow(key, quota))}
        </Flex>
        <TenantUsageDayTable days={usage.days} locale={locale} testId="tenant-usage-days" />
      </Flex>
    </SectionPart>
  )
}
