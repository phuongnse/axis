import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TenantUsageDayTable } from '../platform/TenantUsageDayTable'
import { TextProvider } from '../platform/TextProvider'
import type { TenantUsage } from '../platform/tenantUsage'
import { PlatformContext, type Platform } from './context'
import { TenantUsageSection } from './TenantUsageSection'

vi.mock('../platform/TenantUsageDayTable', async (importOriginal) => {
  const original = await importOriginal<typeof import('../platform/TenantUsageDayTable')>()
  return { TenantUsageDayTable: vi.fn(original.TenantUsageDayTable) }
})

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

/** The text of each cell of a row, in order. */
function cellTexts(row: HTMLElement): string[] {
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '')
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stubServer(answer: Response) {
  const fetchMock = vi.fn(async () => answer)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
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

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('TenantUsageSection', () => {
  it('lists every quota in one table, in the order of the answer', async () => {
    stubServer(json(usage))
    renderSection()

    const table = await screen.findByTestId('tenant-usage-quotas')
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
    expect(headers).toEqual(['Quota', 'Used', 'Limit', 'Share of limit'])
    const keys = Array.from(table.querySelectorAll('tbody tr[data-row-key]')).map((row) =>
      row.getAttribute('data-row-key'),
    )
    expect(keys).toEqual(Object.keys(usage.quotas))
  })

  it('shows the use and the limit of each quota, with a bar at its level', async () => {
    stubServer(json(usage))
    renderSection()

    const storage = await quotaRow('storage')
    expect(cellTexts(storage).slice(0, 3)).toEqual(['Storage', '512 MB', '1 GB'])
    expect(within(storage).getByRole('progressbar', { name: 'Storage' })).toHaveAttribute('data-tone', 'primary')

    const applications = await quotaRow('applications')
    expect(cellTexts(applications).slice(0, 3)).toEqual(['Applications', '8', '10'])
    expect(within(applications).getByRole('progressbar', { name: 'Applications' })).toHaveAttribute(
      'data-tone',
      'warning',
    )

    const users = await quotaRow('users')
    expect(cellTexts(users).slice(0, 3)).toEqual(['Users', '5', '5'])
    expect(within(users).getByRole('progressbar', { name: 'Users' })).toHaveAttribute('data-tone', 'danger')
  })

  it('shows the bars at all three levels and no tag for a quota at its limit', async () => {
    stubServer(json(usage))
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
    stubServer(json(usage))
    renderSection()

    const workerWeight = await quotaRow('workerWeight')
    expect(cellTexts(workerWeight)).toEqual(['Share of background work', '—', 'No limit', '—'])
    expect(within(workerWeight).queryByRole('progressbar')).toBeNull()

    const authoring = await quotaRow('authoringRequests')
    expect(cellTexts(authoring)).toEqual(['AI authoring requests a month', '12', 'No limit', '—'])
    expect(within(authoring).queryByRole('progressbar')).toBeNull()
  })

  it('shows an em dash under Used for a use the server does not count', async () => {
    stubServer(json(usage))
    renderSection()

    const queries = await quotaRow('concurrentQueries')
    expect(cellTexts(queries)).toEqual(['Queries at once', '—', '8', '—'])
    expect(within(queries).queryByRole('progressbar')).toBeNull()
  })

  it('lists one row per day of the answer', async () => {
    stubServer(json(usage))
    renderSection()

    const days = await screen.findByTestId('tenant-usage-days')
    const rows = within(days).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[1]).getByText('3 MB')).toBeVisible()
    expect(vi.mocked(TenantUsageDayTable)).toHaveBeenCalledWith(
      expect.objectContaining({ days: usage.days, locale: 'en', testId: 'tenant-usage-days' }),
      undefined,
    )
  })

  it('renders nothing when the route answers 404', async () => {
    const fetchMock = stubServer(new Response(null, { status: 404 }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/usage', expect.anything()))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.queryByRole('region', { name: 'Usage' })).toBeNull()
    expect(screen.queryByText('Usage')).toBeNull()
  })

  it('renders nothing and logs a warning when the route answers 503', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(new Response(null, { status: 503 }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/usage', expect.anything()))
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('Reading the usage failed with status 503.'))
    expect(screen.queryByRole('region', { name: 'Usage' })).toBeNull()
  })
})
