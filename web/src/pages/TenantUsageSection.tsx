import { Flex, Progress } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { Chart } from '../platform/Chart'
import { useCurrentUser } from '../platform/currentUser'
import { EmptyDash } from '../platform/EmptyValue'
import { EmptyState } from '../platform/EmptyState'
import { formatValue } from '../platform/formatValue'
import { numberColumn } from '../platform/numberColumn'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { localized } from '../platform/site'
import { StatusTag } from '../platform/StatusTag'
import { TermList } from '../platform/TermList'
import { TimeRangePicker } from '../platform/TimeRangePicker'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import {
  fetchTenantUsage,
  formatBytes,
  formatQuotaAmount,
  nextDay,
  quotaLevel,
  subscriptionStateTones,
  usageRetentionMonths,
  type TenantSubscription,
  type TenantQuotaUse,
  type TenantUsage,
  type TenantUsageDay,
} from '../platform/tenantUsage'
import type { TenantAnswer } from '../platform/tenantRead'
import { type TimeRange, type TimeRangePreset, useTimeRange, utcToday } from '../platform/timeRange'
import { usePlatform } from './context'

/** A quota of the usage table, keyed by the quota's key. */
type QuotaRow = { key: string } & TenantQuotaUse

/** The bytes in a megabyte. The storage chart plots megabytes, so its axis steps fall on round sizes. */
const megabyte = 1024 ** 2

/** The spans that the Usage charts offer besides Custom. The default, 30 days, sends no dates to the route. */
const usagePresets: readonly TimeRangePreset[] = ['7d', '30d', '3m']
const usageDefaultPreset: TimeRangePreset = '30d'

/**
 * The plan and usage of the users page for an administrator in a cell tenant. The page reads `GET /api/tenant/usage` once
 * and mounts the section with that answer, for `200` or a failure and not for a `403` or `404`, see
 * docs/reference/platform-pages.md#users-page. The section asks again only when the address names a span other than the
 * default, and when the person picks another span. A failed answer has no subscription and no days, so the section shows
 * the Quotas part with the load error. Up to three parts make a loaded
 * section, each with its own heading and line, see docs/reference/platform-pages.md#export-data-and-usage: Plan, only with
 * a subscription, with Open billing page on its heading row when `GET /api/me` gives a `billingUrl`; Quotas; and Daily
 * usage, with the time range picker on its heading row. A tenant with no subscription has no Plan part, see
 * docs/reference/subscriptions.md#what-a-tenant-administrator-sees.
 */
export function TenantUsageSection({ initial }: { initial: TenantAnswer<TenantUsage> }) {
  const t = useText()
  const { locale } = usePlatform().current
  const { colour } = useDesignTokens()
  const user = useCurrentUser()
  const [usage, setUsage] = useState<TenantUsage | null>(initial.kind === 'ok' ? initial.value : null)
  // No span starts before the retention allows or ends after today in UTC, see docs/reference/tenant-quotas.md#usage.
  const maxDate = utcToday()
  const minDate = dayjs(maxDate).subtract(usageRetentionMonths, 'month').format('YYYY-MM-DD')
  const { range, setRange } = useTimeRange({
    presets: usagePresets,
    defaultPreset: usageDefaultPreset,
    minDate,
    maxDate,
  })
  // The default span sends no dates, so its request stays the one that the route has always answered.
  const askedFrom = range.preset === usageDefaultPreset ? '' : range.from
  const askedTo = range.preset === usageDefaultPreset ? '' : range.to
  const span = `${askedFrom}/${askedTo}`
  // The span of the answer on screen. The page asked the default span, which is `/`, so only another span asks again.
  const answeredSpan = useRef('/')

  useEffect(() => {
    if (span === answeredSpan.current) {
      return
    }
    const controller = new AbortController()
    // A new span keeps the previous answer on screen until its own answer comes, so the plan and quotas stay mounted.
    fetchTenantUsage(controller.signal, askedFrom ? { from: askedFrom, to: askedTo } : undefined).then(
      (answer) => {
        if (!controller.signal.aborted && answer.kind === 'ok') {
          answeredSpan.current = span
          setUsage(answer.value)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the usage failed', error)
        }
      },
    )
    return () => controller.abort()
  }, [span, askedFrom, askedTo])

  if (!usage) {
    return (
      <SectionParts>
        <SectionPart
          testName="tenant-quotas"
          heading={{ title: t('shell.users.usage.quotasTitle'), line: t('shell.users.usage.quotasLine') }}
          message={
            <AxisAlert
              data-testid="tenant-usage-load-failed"
              kind="error"
              message={t('shell.users.usage.loadFailed')}
            />
          }
        />
      </SectionParts>
    )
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
      // A measure bar takes the width the other columns leave, see docs/reference/tables.md#tables.
      key: 'share',
      kind: 'fill',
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

  const { subscription } = usage
  const billingUrl = subscription ? user?.billingUrl : null

  return (
    <SectionParts>
      {subscription && (
        <SectionPart
          testName="tenant-plan"
          heading={{ title: t('shell.users.usage.plan'), line: t('shell.users.usage.planLine') }}
          action={
            billingUrl ? (
              <AxisButton role="secondary" href={billingUrl}>
                {t('shell.users.usage.billing')}
              </AxisButton>
            ) : undefined
          }
        >
          <TenantPlan subscription={subscription} locale={locale} />
        </SectionPart>
      )}
      <SectionPart
        testName="tenant-quotas"
        heading={{ title: t('shell.users.usage.quotasTitle'), line: t('shell.users.usage.quotasLine') }}
      >
        <AxisTable<QuotaRow>
          testId="tenant-usage-quotas"
          rowKey={(row) => row.key}
          dataSource={quotas}
          columns={columns}
        />
      </SectionPart>
      <TenantUsageDays
        days={usage.days}
        range={range}
        onRangeChange={setRange}
        minDate={minDate}
        maxDate={maxDate}
        locale={locale}
      />
    </SectionParts>
  )
}

/**
 * The plan strip: Plan, the plan's name with its state's tag, and the next date under the term that the state names, see
 * docs/reference/subscriptions.md#what-a-tenant-administrator-sees. The date is the UTC day of `nextAt`, shown as data
 * through `formatValue`. `data-testid` is `tenant-usage-plan`.
 */
function TenantPlan({ subscription, locale }: { subscription: TenantSubscription; locale: string }) {
  const t = useText()
  const { state } = subscription
  return (
    <div data-testid="tenant-usage-plan">
      <TermList
        row
        terms={[
          {
            key: 'plan',
            term: t('shell.users.usage.plan'),
            value: (
              <Flex gap="small" align="center">
                {localized(subscription.planName, locale)}
                <StatusTag tone={subscriptionStateTones[state]}>{t(`shell.users.usage.state.${state}`)}</StatusTag>
              </Flex>
            ),
          },
          {
            key: 'next',
            term: t(`shell.users.usage.next.${state}`),
            value: formatValue({ name: 'nextAt', type: 'date' }, nextDay(subscription.nextAt), {}, { locale, text: t }),
          },
        ]}
      />
    </div>
  )
}

/**
 * The Daily usage part: the days of the chosen span of the usage, with the time range picker on its heading row, see
 * docs/reference/platform-pages.md#export-data-and-usage. It holds two line charts, Storage and Activity, with their names
 * muted above, or the empty state when no day is recorded. The API sends the newest day first, and the charts run oldest
 * first. `data-testid` is `tenant-usage-days`, which holds the charts and the empty state.
 */
function TenantUsageDays({
  days,
  range,
  onRangeChange,
  minDate,
  maxDate,
  locale,
}: {
  days: TenantUsageDay[]
  range: TimeRange
  onRangeChange: (next: TimeRange) => void
  minDate: string
  maxDate: string
  locale: string
}) {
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
    <SectionPart
      testId="tenant-usage-days"
      heading={{ title: t('shell.users.usage.days.title'), line: t('shell.users.usage.days.line') }}
      action={
        <TimeRangePicker
          value={range}
          onChange={onRangeChange}
          presets={usagePresets}
          minDate={minDate}
          maxDate={maxDate}
          locale={locale}
        />
      }
    >
      <Flex vertical gap={spacing.lg}>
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
    </SectionPart>
  )
}
