import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { ChartDrawingProps } from '../platform/ChartDrawing'
import { TextProvider } from '../platform/TextProvider'
import type { CurrentUser } from '../platform/currentUser'
import {
  subscriptionStateTones,
  type SubscriptionState,
  type TenantSubscription,
  type TenantUsage,
} from '../platform/tenantUsage'
import { expectNothingHappened } from '../test/nothingHappened'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantUsageSection } from './TenantUsageSection'

// The chart library is not under test here. The mock stands in for the drawing, so the real `Chart` and its data table
// render, and it records what each chart is given.
const drawn = vi.hoisted(() => ({ props: [] as unknown[] }))
vi.mock('../platform/ChartDrawing', () => ({
  default: (props: ChartDrawingProps) => {
    drawn.props.push(props)
    return <div role="img" aria-label={props.title} />
  },
}))

const platform: Platform = {
  site: {
    name: 'platform',
    titleKey: 'shell.title',
    locales: { default: 'en', fallback: 'en', available: ['en'] },
    navigation: [],
  },
  fallbackTexts: platformEnglish,
  current: { locale: 'en', texts: platformEnglish },
  setCurrent: () => {},
  development: false,
}

const gigabyte = 1024 ** 3
const megabyte = 1024 ** 2

const usage: TenantUsage = {
  quotas: {
    storage: { limit: gigabyte, used: megabyte * 512 },
    users: { limit: 5, used: 5 },
    applications: { limit: 10, used: 8 },
    emailsPerDay: { limit: 100, used: 0 },
    concurrentImports: { limit: 2, used: null },
    concurrentConnectorCalls: { limit: null, used: null },
    concurrentQueries: { limit: 8, used: null },
    workerWeight: { limit: null, used: null },
    authoringRequests: { limit: null, used: 12 },
  },
  subscription: null,
  days: [
    {
      day: '2026-11-06',
      databaseBytes: megabyte * 3,
      fileBytes: 2048,
      users: 5,
      applications: null,
      emailsSent: 4,
      connectorCalls: 90,
      workItemsRun: 7,
    },
    {
      day: '2026-11-05',
      databaseBytes: megabyte * 3,
      fileBytes: 0,
      users: null,
      applications: 3,
      emailsSent: 0,
      connectorCalls: 0,
      workItemsRun: 0,
    },
  ],
}

/** The row of a quota in the quota table, once the answer has loaded. */
async function quotaRow(key: string): Promise<HTMLElement> {
  const table = await screen.findByTestId('tenant-usage-quotas')
  const row = table.querySelector<HTMLElement>(`tbody tr[data-row-key="${key}"]`)
  if (!row) {
    throw new Error(`No row for the quota ${key}`)
  }
  return row
}

/** The props of the last drawing of each chart, by the chart's title. */
function lastDrawings(): Map<string, ChartDrawingProps> {
  const byTitle = new Map<string, ChartDrawingProps>()
  for (const props of drawn.props as ChartDrawingProps[]) {
    byTitle.set(props.title, props)
  }
  return byTitle
}

/** The text of each cell of a row, in order. */
function cellTexts(row: HTMLElement): string[] {
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '')
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** The `GET /api/me` answer of an administrator: only `billingUrl` matters here. */
function administrator(billingUrl: string | null): CurrentUser {
  return { id: 'u1', displayName: 'Alex', roles: [], billingUrl } as unknown as CurrentUser
}

/** Answers each request by its address, with a fresh `Response` each time, since a body is read once. */
function stubServer(usageAnswer: () => Response, billingUrl: string | null = null) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
    String(input) === '/api/me' ? json(administrator(billingUrl)) : usageAnswer(),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const trial: TenantSubscription = {
  planName: { en: 'Trial', vi: 'Dùng thử' },
  state: 'trialing',
  nextAt: '2026-12-16T00:00:00+00:00',
}

function renderSection() {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantUsageSection />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

beforeEach(() => {
  drawn.props.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TenantUsageSection', () => {
  it('lists every quota in one table, in the order of the answer', async () => {
    stubServer(() => json(usage))
    renderSection()

    const table = await screen.findByTestId('tenant-usage-quotas')
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
    expect(headers).toEqual([
      text('shell.users.usage.quotas.quota'),
      text('shell.users.usage.quotas.used'),
      text('shell.users.usage.quotas.limit'),
      text('shell.users.usage.quotas.share'),
    ])
    const keys = Array.from(table.querySelectorAll('tbody tr[data-row-key]')).map((row) =>
      row.getAttribute('data-row-key'),
    )
    expect(keys).toEqual(Object.keys(usage.quotas))
  })

  it('shows the use and the limit of each quota, with a bar at its level', async () => {
    stubServer(() => json(usage))
    renderSection()

    const storage = await quotaRow('storage')
    expect(cellTexts(storage).slice(0, 3)).toEqual([text('shell.users.usage.quota.storage'), '512 MB', '1 GB'])
    expect(within(storage).getByRole('progressbar', { name: text('shell.users.usage.quota.storage') })).toHaveAttribute(
      'data-tone',
      'primary',
    )

    const applications = await quotaRow('applications')
    expect(cellTexts(applications).slice(0, 3)).toEqual([text('shell.users.usage.quota.applications'), '8', '10'])
    expect(
      within(applications).getByRole('progressbar', { name: text('shell.users.usage.quota.applications') }),
    ).toHaveAttribute('data-tone', 'warning')

    const users = await quotaRow('users')
    expect(cellTexts(users).slice(0, 3)).toEqual([text('shell.users.usage.quota.users'), '5', '5'])
    expect(within(users).getByRole('progressbar', { name: text('shell.users.usage.quota.users') })).toHaveAttribute(
      'data-tone',
      'danger',
    )
  })

  it('shows the bars at all three levels and no tag for a quota at its limit', async () => {
    stubServer(() => json(usage))
    renderSection()

    await screen.findByTestId('tenant-usage-quotas')
    const tones = Array.from(document.querySelectorAll('[role="progressbar"]')).map((bar) =>
      bar.getAttribute('data-tone'),
    )
    expect(tones).toEqual(['primary', 'danger', 'warning', 'primary'])
    expect(screen.queryByText('At limit')).toBeNull()
    expect(screen.queryByText('512 MB of 1 GB')).toBeNull()
  })

  it('shows "No limit" under Limit and an em dash for a quota with no limit or no use', async () => {
    stubServer(() => json(usage))
    renderSection()

    const workerWeight = await quotaRow('workerWeight')
    expect(cellTexts(workerWeight)).toEqual([
      text('shell.users.usage.quota.workerWeight'),
      '—',
      text('shell.users.usage.noLimit'),
      '—',
    ])
    expect(within(workerWeight).queryByRole('progressbar')).toBeNull()

    const authoring = await quotaRow('authoringRequests')
    expect(cellTexts(authoring)).toEqual([
      text('shell.users.usage.quota.authoringRequests'),
      '12',
      text('shell.users.usage.noLimit'),
      '—',
    ])
    expect(within(authoring).queryByRole('progressbar')).toBeNull()
  })

  it('shows an em dash under Used for a use the server does not count', async () => {
    stubServer(() => json(usage))
    renderSection()

    const queries = await quotaRow('concurrentQueries')
    expect(cellTexts(queries)).toEqual([text('shell.users.usage.quota.concurrentQueries'), '—', '8', '—'])
    expect(within(queries).queryByRole('progressbar')).toBeNull()
  })

  it('draws the days as Storage and Activity charts, oldest first', async () => {
    stubServer(() => json(usage))
    renderSection()

    const days = await screen.findByTestId('tenant-usage-days')
    expect(within(days).getByText(text('shell.users.usage.days.title'))).toBeVisible()
    await vi.waitFor(() => expect(lastDrawings().size).toBe(2))

    const drawings = lastDrawings()
    const storage = drawings.get(text('shell.users.usage.days.storage'))
    const activity = drawings.get(text('shell.users.usage.days.activity'))
    expect(storage?.kind).toBe('line')
    expect(activity?.kind).toBe('line')

    const oldestFirst = ['11/05/2026', '11/06/2026']
    expect(storage?.categories).toEqual(oldestFirst)
    expect(activity?.categories).toEqual(oldestFirst)

    expect(storage?.series.map((series) => series.label)).toEqual([
      text('shell.users.usage.day.databaseBytes'),
      text('shell.users.usage.day.fileBytes'),
    ])
    expect(storage?.series[0].values).toEqual([3, 3])
    expect(storage?.format?.(3)).toBe('3 MB')

    expect(activity?.series.map((series) => series.label)).toEqual([
      text('shell.users.usage.day.emailsSent'),
      text('shell.users.usage.day.connectorCalls'),
      text('shell.users.usage.day.workItemsRun'),
    ])
    expect(activity?.series[0].values).toEqual([0, 4])
  })

  it('shows the empty state and no chart when there are no days', async () => {
    stubServer(() => json({ ...usage, days: [] }))
    renderSection()

    await quotaRow('storage')
    const days = screen.getByTestId('tenant-usage-days')
    expect(within(days).getByText(text('shell.users.usage.days.title'))).toBeVisible()
    expect(within(days).getByText(text('shell.users.usage.noDays'))).toBeVisible()
    expect(screen.queryAllByRole('img')).toHaveLength(0)
    expect(drawn.props).toHaveLength(0)
  })

  it('renders nothing when the route answers 404', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubServer(() => new Response(null, { status: 404 }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/usage', expect.anything()))

    await expectNothingHappened(() => {
      expect(screen.queryByRole('region', { name: text('shell.users.usage.title') })).toBeNull()
      expect(screen.queryByText(text('shell.users.usage.title'))).toBeNull()
    })
  })

  it('renders nothing and logs a warning when the route answers 503', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(() => new Response(null, { status: 503 }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/usage', expect.anything()))
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('Reading the usage failed with status 503.'))
    expect(screen.queryByRole('region', { name: text('shell.users.usage.title') })).toBeNull()
  })

  it.each([
    ['trialing', '12/16/2026'],
    ['active', '12/31/2026'],
    ['pastDue', '12/14/2026'],
    ['readOnly', '02/28/2027'],
    ['cancelled', '01/01/2027'],
  ] as const)('shows a %s subscription with its tag and the term over its date', async (state, date) => {
    const nextAt = `${date.slice(6)}-${date.slice(0, 2)}-${date.slice(3, 5)}T00:00:00+00:00`
    stubServer(() => json({ ...usage, subscription: { ...trial, planName: { en: 'Business' }, state, nextAt } }))
    renderSection()

    expect(await screen.findByRole('heading', { name: text('shell.users.usage.titleWithPlan') })).toBeVisible()
    const plan = await screen.findByTestId('tenant-usage-plan')
    expect(within(plan).getByText(text('shell.users.usage.plan'))).toBeVisible()
    expect(within(plan).getByText('Business')).toBeVisible()
    const tagged = within(plan).getByText(text(`shell.users.usage.state.${state}`))
    expect(tagged).toHaveAttribute('data-tone', subscriptionStateTones[state satisfies SubscriptionState])
    expect(within(plan).getByText(text(`shell.users.usage.next.${state}`))).toBeVisible()
    expect(within(plan).getByText(date)).toBeVisible()
  })

  it('tones the Expired tag danger, not the attention of a tenant that is read-only', async () => {
    stubServer(() => json({ ...usage, subscription: { ...trial, state: 'readOnly' } }))
    renderSection()

    const plan = await screen.findByTestId('tenant-usage-plan')
    expect(within(plan).getByText(text('shell.users.usage.state.readOnly'))).toHaveAttribute('data-tone', 'danger')
  })

  it('heads the section Usage with no plan and no billing link for a tenant with no subscription', async () => {
    stubServer(() => json(usage), 'https://billing.example.com/tenants/t1')
    renderSection()

    expect(await screen.findByRole('heading', { name: text('shell.users.usage.title') })).toBeVisible()
    await quotaRow('storage')
    expect(screen.queryByTestId('tenant-usage-plan')).toBeNull()
    expect(screen.queryByText(text('shell.users.usage.plan'))).toBeNull()
    expect(screen.queryByRole('link', { name: text('shell.users.usage.billing') })).toBeNull()
  })

  it('shows Open billing page with the billing address when there is a subscription and a billing address', async () => {
    stubServer(() => json({ ...usage, subscription: trial }), 'https://billing.example.com/tenants/t1')
    renderSection()

    expect(await screen.findByRole('link', { name: text('shell.users.usage.billing') })).toHaveAttribute(
      'href',
      'https://billing.example.com/tenants/t1',
    )
  })

  it('shows no billing link for a subscription when the user has no billing address', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    stubServer(() => json({ ...usage, subscription: trial }), null)
    renderSection()

    await screen.findByTestId('tenant-usage-plan')
    // The current user has loaded, because the page's own request for it has been answered.
    await expectNothingHappened(() =>
      expect(screen.queryByRole('link', { name: text('shell.users.usage.billing') })).toBeNull(),
    )
  })
})
