import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { CellJob } from '../platform/cell'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { cards } from '../test/antd'
import { CellJobsPage } from './CellJobsPage'
import { PlatformContext, type Platform } from './context'
import { text, textPattern } from '../test/texts'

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

const failed: CellJob = {
  id: '2',
  kind: 'create',
  tenantId: 'acme',
  state: 'failed',
  createdAt: '2026-11-04T10:00:00Z',
  steps: [
    { name: 'database', state: 'succeeded', error: null },
    { name: 'realm', state: 'failed', error: 'The realm already exists.' },
  ],
  error: 'The job stopped at realm.',
}
const succeeded: CellJob = {
  id: '1',
  kind: 'suspend',
  tenantId: 'beta',
  state: 'succeeded',
  createdAt: '2026-11-03T10:00:00Z',
  steps: [{ name: 'suspend', state: 'succeeded', error: null }],
  error: null,
}

function jobPage(items: CellJob[], totalCount = items.length) {
  return { items, page: 1, pageSize: 20, totalCount }
}

/** Answers every job list request, and returns the URLs that were asked. */
function stubJobs(status: number, items: CellJob[] = [], totalCount = items.length) {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      urls.push(input)
      return new Response(JSON.stringify(status === 200 ? jobPage(items, totalCount) : { status }), { status })
    }),
  )
  return urls
}

const queryOf = (url: string) => new URL(url, 'http://localhost').searchParams

function Address() {
  return <output data-testid="address">{useLocation().search}</output>
}

const address = () => screen.getByTestId('address').textContent!

async function loadedTable() {
  const table = await screen.findByTestId('cell-jobs')
  await waitFor(() => expect(within(table).getAllByRole('row').length).toBeGreaterThan(1))
  return table
}

/**
 * Answers the job list, then `202` with the queued job for `POST /api/cell/jobs/2/run-again`, and the queued job for
 * its read. It records each request and the Idempotency-Key of the writes.
 */
function stubRunAgain(items: CellJob[], again: { status: number; body?: object }[]) {
  const sent: string[] = []
  const keys: (string | null)[] = []
  const queued = { id: '3', kind: 'create', tenantId: 'acme', state: 'queued', createdAt: '2026-11-05T10:00:00Z' }
  const answers = [...again]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = `${init?.method ?? 'GET'} ${String(input)}`
      sent.push(request)
      if (request.startsWith('GET /api/cell/jobs') && !request.startsWith('GET /api/cell/jobs/')) {
        return new Response(JSON.stringify(jobPage(items)), { status: 200 })
      }
      if (request === 'POST /api/cell/jobs/2/run-again') {
        keys.push(new Headers(init?.headers).get('Idempotency-Key'))
        const answer = answers.shift() ?? { status: 202, body: queued }
        return new Response(JSON.stringify(answer.body ?? queued), { status: answer.status })
      }
      return new Response(JSON.stringify({ ...queued, steps: [], error: null }), { status: 200 })
    }),
  )
  return { sent, keys }
}

function renderPage(onRefused = vi.fn(), path = '/') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeModeProvider>
        <PlatformContext.Provider value={platform}>
          <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
            <Routes>
              <Route element={<Outlet context={{ onRefused }} />}>
                <Route index element={<CellJobsPage />} />
              </Route>
            </Routes>
          </TextProvider>
        </PlatformContext.Provider>
      </ThemeModeProvider>
      <Address />
    </MemoryRouter>,
  )
  return onRefused
}

describe('CellJobsPage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('lists the jobs in the order the API answers, with steps and errors', async () => {
    stubJobs(200, [failed, succeeded])
    renderPage()

    const table = await loadedTable()
    const rows = within(table).getAllByRole('row')
    // The header row comes first.
    expect(rows).toHaveLength(3)
    expect(rows[1]).toHaveTextContent('acme')
    expect(rows[1]).toHaveTextContent('create')
    expect(rows[1]).toHaveTextContent(text('shell.cell.jobs.state.failed'))
    expect(within(rows[1]).getByText(text('shell.cell.jobs.state.failed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'danger',
    )
    expect(rows[2]).toHaveTextContent('beta')
    expect(rows[2]).toHaveTextContent(text('shell.cell.jobs.state.succeeded'))
    expect(within(rows[2]).getByText(text('shell.cell.jobs.state.succeeded')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'success',
    )
    expect(within(rows[1]).getByTestId('cell-job-step-error')).toHaveTextContent('The realm already exists.')
    expect(within(rows[1]).getByTestId('cell-job-error')).toHaveTextContent('The job stopped at realm.')
    expect(within(rows[1]).getAllByTestId('cell-job-step')).toHaveLength(2)
    expect(within(rows[2]).queryByTestId('cell-job-step-error')).not.toBeInTheDocument()
  })

  it("links each job's tenant to the tenant's page", async () => {
    stubJobs(200, [failed, succeeded])
    renderPage()

    const table = await loadedTable()
    expect(within(table).getByRole('link', { name: 'acme' })).toHaveAttribute('href', '/tenants/acme')
    expect(within(table).getByRole('link', { name: 'beta' })).toHaveAttribute('href', '/tenants/beta')
  })

  it('keeps the search, filter, sort and page size in the address and the request', async () => {
    const filter = JSON.stringify({ all: [{ field: 'state', op: 'eq', value: 'failed' }] })
    const urls = stubJobs(200, [failed], 45)
    const user = userEvent.setup()
    renderPage(vi.fn(), `/?${new URLSearchParams({ search: 'acme', filter, sort: '-createdAt' })}`)

    const table = await screen.findByTestId('cell-jobs')
    await waitFor(() => expect(urls).toHaveLength(1))
    const first = queryOf(urls[0])
    expect(first.get('search')).toBe('acme')
    expect(first.get('filter')).toBe(filter)
    expect(first.get('sort')).toBe('-createdAt')
    expect(
      await within(table).findByText(text('shell.table.range', { from: '1', to: '20', total: '45' })),
    ).toBeVisible()
    expect(screen.getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('acme')

    await user.click(within(table).getByRole('combobox'))
    await user.click(await screen.findByTitle('50 / page'))

    await waitFor(() => expect(address()).toContain('pageSize=50'))
    await waitFor(() => expect(urls.map((url) => queryOf(url).get('pageSize'))).toContain('50'))
  })

  it('sorts by a header and keeps the sort in the address', async () => {
    const urls = stubJobs(200, [failed, succeeded])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.cell.jobs.kind') }))

    await waitFor(() => expect(queryOf(urls.at(-1)!).get('sort')).toBe('kind'))
    expect(queryOf(urls.at(-1)!).get('page')).toBeNull()
    expect(address()).toBe('?sort=kind')
  })

  it('has no sort on the steps, which are a list', async () => {
    const urls = stubJobs(200, [failed])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.cell.jobs.steps') }))

    expect(address()).toBe('')
    expect(urls).toHaveLength(1)
  })

  it('loads the page again from Refresh', async () => {
    const urls = stubJobs(200, [failed])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.refresh') }))

    await waitFor(() => expect(urls).toHaveLength(2))
  })

  it('shows the table right under the page heading, with no card', async () => {
    stubJobs(200, [failed])
    renderPage()

    const heading = screen.getByRole('heading', { level: 1, name: text('shell.cell.jobs.title') })
    const table = await screen.findByTestId('cell-jobs')
    expect(heading.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(cards()).toEqual([])
  })

  it('says that no step has run yet for a job with no steps', async () => {
    stubJobs(200, [{ ...succeeded, state: 'queued', steps: [] }, failed])
    renderPage()

    const rows = within(await loadedTable()).getAllByRole('row')
    expect(within(rows[1]).getByTestId('cell-job-no-steps')).toHaveTextContent(text('shell.cell.jobs.noSteps'))
    expect(within(rows[1]).queryByTestId('cell-job-step')).not.toBeInTheDocument()
    expect(within(rows[2]).queryByTestId('cell-job-no-steps')).not.toBeInTheDocument()
  })

  it('says so when the cell has no jobs', async () => {
    stubJobs(200)
    renderPage()

    expect(await screen.findByText(text('shell.cell.jobs.empty'))).toBeInTheDocument()
  })

  it('reports a refusal to the console', async () => {
    stubJobs(401)
    const onRefused = renderPage()

    await waitFor(() => expect(onRefused).toHaveBeenCalledWith('unauthorized'))
  })

  it('shows an error when the jobs fail to load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubJobs(500)
    renderPage()

    expect(await screen.findByTestId('cell-jobs-error')).toHaveTextContent(text('shell.cell.jobs.loadFailed'))
  })

  it('offers Run again on a failed job only, and its confirmation names the job and the tenant', async () => {
    stubRunAgain([failed, succeeded], [])
    const user = userEvent.setup()
    renderPage()

    const table = await loadedTable()
    const rows = within(table).getAllByRole('row')
    expect(
      within(rows[1])
        .getByRole('button', { name: text('shell.cell.jobs.runAgain') })
        .querySelector('.anticon-redo'),
    ).not.toBeNull()
    expect(within(rows[2]).queryByRole('button', { name: text('shell.cell.jobs.runAgain') })).not.toBeInTheDocument()

    await user.click(within(rows[1]).getByRole('button', { name: text('shell.cell.jobs.runAgain') }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(text('shell.cell.jobs.runAgainConfirm', { kind: 'create', tenant: 'acme' }))
    expect(dialog).toHaveTextContent(text('shell.cell.jobs.runAgainBody'))
  })

  it('offers no Run again on a failed purge job', async () => {
    stubRunAgain([{ ...failed, kind: 'purge' }], [])
    renderPage()

    const table = await loadedTable()
    expect(within(table).queryByRole('button', { name: text('shell.cell.jobs.runAgain') })).not.toBeInTheDocument()
  })

  it('posts the run again with an Idempotency-Key and lists the new queued job first', async () => {
    const { sent, keys } = stubRunAgain([failed, succeeded], [])
    const user = userEvent.setup()
    renderPage()

    const table = await loadedTable()
    await user.click(
      within(within(table).getAllByRole('row')[1]).getByRole('button', { name: text('shell.cell.jobs.runAgain') }),
    )
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: text('shell.cell.jobs.runAgainOk') }),
    )

    await waitFor(() => expect(sent).toContain('POST /api/cell/jobs/2/run-again'))
    expect(keys).toHaveLength(1)
    expect(keys[0]).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const rows = within(screen.getByTestId('cell-jobs')).getAllByRole('row')
    expect(rows).toHaveLength(4)
    expect(rows[1]).toHaveTextContent('acme')
    expect(rows[1]).toHaveTextContent(text('shell.cell.jobs.state.queued'))
    expect(within(rows[1]).getByText(text('shell.cell.jobs.state.queued')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'progress',
    )
    expect(rows[2]).toHaveTextContent(text('shell.cell.jobs.state.failed'))
    await waitFor(() => expect(sent).toContain('GET /api/cell/jobs/3'))
  })

  it('keeps the Idempotency-Key for a retry after a 5xx and shows the refusal of a 409', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { keys } = stubRunAgain(
      [failed],
      [{ status: 500 }, { status: 409, body: { title: 'The tenant has a newer job of this kind.' } }],
    )
    const user = userEvent.setup()
    renderPage()

    const table = await loadedTable()
    await user.click(
      within(within(table).getAllByRole('row')[1]).getByRole('button', { name: text('shell.cell.jobs.runAgain') }),
    )
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: text('shell.cell.jobs.runAgainOk') }))
    const alert = await screen.findByTestId('cell-jobs-action-error')
    expect(alert).toHaveTextContent(text('shell.cell.tenant.actionFailed'))
    expect(
      alert.compareDocumentPosition(within(dialog).getByText(text('shell.cell.jobs.runAgainBody'))) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await user.click(await within(dialog).findByRole('button', { name: textPattern('shell.cell.jobs.runAgainOk') }))

    expect(await screen.findByTestId('cell-jobs-action-error')).toHaveTextContent(
      text('shell.cell.tenant.actionRefused', { title: 'The tenant has a newer job of this kind.' }),
    )
    expect(keys).toHaveLength(2)
    expect(keys[1]).toBe(keys[0])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
