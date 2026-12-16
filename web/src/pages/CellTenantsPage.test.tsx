import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import type { CellJob, CellTenant } from '../platform/cell'
import {
  cards,
  chooseOption,
  datePicker,
  dropdownListHolder,
  formItem,
  openDropdown,
  optionTexts,
  shownDropdown,
} from '../test/antd'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { escapeRegExp } from '../test/textPattern'
import { text, type TextKey } from '../test/texts'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { CellTenantsPage } from './CellTenantsPage'
import { PlatformContext, type Platform } from './context'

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

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
const noUse = { limit: null, used: null }
const noUsage = { storage: noUse, users: noUse, applications: noUse, emailsPerDay: noUse }

const acme: CellTenant = {
  id: 'acme',
  status: 'active',
  application: 'crm',
  hosts: ['acme.example.com', 'portal.acme.test'],
  failedWork: { instances: 2, unknownCalls: 0, deadLetters: 1 },
  usage: {
    storage: { limit: 1024 ** 3 * 10, used: 1024 ** 2 * 512 },
    users: { limit: 50, used: null },
    applications: { limit: null, used: 3 },
    emailsPerDay: { limit: 1000, used: 1200 },
  },
  newestArchiveAt: hoursAgo(30),
  deleteAfter: null,
  updatedAt: '2026-12-01T09:30:00Z',
  updatedBy: 'operator',
}
const beta: CellTenant = {
  id: 'beta',
  status: 'suspended',
  application: null,
  hosts: ['beta.example.com'],
  failedWork: null,
  usage: noUsage,
  newestArchiveAt: null,
  deleteAfter: null,
  updatedAt: null,
  updatedBy: null,
}
const gamma: CellTenant = {
  id: 'gamma',
  status: 'readOnly',
  application: 'hr',
  hosts: ['gamma.example.com'],
  failedWork: { instances: 0, unknownCalls: 0, deadLetters: 0 },
  usage: noUsage,
  newestArchiveAt: hoursAgo(2),
  deleteAfter: null,
  updatedAt: '2026-12-02T09:30:00Z',
  updatedBy: 'tenant-administrator',
}

// The publisher adds a verified host, so a tenant changed by the platform itself shows System.
const delta: CellTenant = { ...gamma, id: 'delta', updatedAt: '2026-12-03T09:30:00Z', updatedBy: 'system' }

const tenantPage = (items: CellTenant[], totalCount = items.length) => ({ items, page: 1, pageSize: 20, totalCount })

/** Answers every tenant list read with one page of `items`, and returns the addresses it was asked for. */
function stubTenants(status: number, items: CellTenant[] = [], totalCount = items.length) {
  const urls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      urls.push(input)
      return new Response(JSON.stringify(status === 200 ? tenantPage(items, totalCount) : { status }), { status })
    }),
  )
  return urls
}

const queryOf = (url: string) => new URL(url, 'http://localhost').searchParams

function Address() {
  return <output data-testid="address">{useLocation().search}</output>
}

function renderPage(onRefused = vi.fn(), address = '/', vietnamese = false) {
  const current: Platform = vietnamese
    ? { ...platform, current: { locale: 'vi', texts: platformVietnamese } }
    : platform
  render(
    <MemoryRouter initialEntries={[address]}>
      <ThemeModeProvider>
        <PlatformContext.Provider value={current}>
          <TextProvider
            catalogs={[{ texts: vietnamese ? platformVietnamese : platformEnglish, fallbackTexts: platformEnglish }]}
            development={false}
          >
            <Routes>
              <Route element={<Outlet context={{ onRefused }} />}>
                <Route index element={<CellTenantsPage />} />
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

interface Post {
  key: string | null
  contentType: string | null
  body: unknown
}

const queued = { id: '7', kind: 'create', tenantId: 'delta', state: 'queued', createdAt: hoursAgo(0) }

function createJob(state: CellJob['state']): CellJob {
  return {
    ...queued,
    state,
    steps: ['tenant', 'database', 'realm', 'application', 'invite'].map((name) => ({
      name,
      state: state === 'succeeded' ? 'succeeded' : 'pending',
      error: null,
    })),
    error: null,
  }
}

/**
 * Answers the create dialog's page. Each POST takes the next of `posts`, and each job read the next of `reads`, the
 * last one for good. `lists` counts the reads of the tenant list.
 */
function stubCreate(posts: { status: number; body: unknown }[], reads: CellJob[] = []) {
  const sent: Post[] = []
  const counts = { lists: 0 }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const headers = new Headers(init.headers)
        sent.push({
          key: headers.get('Idempotency-Key'),
          contentType: headers.get('Content-Type'),
          body: JSON.parse(init.body as string),
        })
        const answer = posts.shift()!
        return new Response(JSON.stringify(answer.body), { status: answer.status })
      }
      if (input.startsWith('/api/cell/jobs/')) {
        const job = reads.length > 1 ? reads.shift()! : reads[0]
        return new Response(JSON.stringify(job), { status: 200 })
      }
      counts.lists += 1
      return new Response(JSON.stringify(tenantPage([acme])), { status: 200 })
    }),
  )
  return { sent, counts }
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId('cell-tenants-create'))
  return screen.findByRole('dialog')
}

async function fillDialog(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, id = 'delta') {
  await user.clear(within(dialog).getByLabelText(fieldLabel('shell.cell.create.id')))
  await user.type(within(dialog).getByLabelText(fieldLabel('shell.cell.create.id')), id)
  await user.clear(within(dialog).getByLabelText(fieldLabel('shell.cell.create.application')))
  await user.type(within(dialog).getByLabelText(fieldLabel('shell.cell.create.application')), ' approvals ')
  await user.clear(within(dialog).getByLabelText(fieldLabel('shell.cell.create.administrator')))
  await user.type(within(dialog).getByLabelText(fieldLabel('shell.cell.create.administrator')), 'admin@delta.test')
}

// The dialog's corner icon has the same name, so the footer button is the last.
const closeButton = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole('button', { name: text('shell.cell.create.close') })
    .at(-1)!
const createButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: text('shell.cell.create.ok') })
/** The label of a field of the create dialog, with the `*` of a required field left out, as the form draws it. */
const fieldLabel = (key: TextKey) => new RegExp(`^${escapeRegExp(text(key))}\\*?$`)

function dataRows() {
  return within(screen.getByTestId('cell-tenants')).getAllByRole('row').slice(1)
}

/** The table is there at once, so a test waits for its first row. */
async function loadedTable() {
  const table = await screen.findByTestId('cell-tenants')
  await waitFor(() => expect(dataRows().length).toBeGreaterThan(0))
  return table
}

const address = () => screen.getByTestId('address').textContent!

/** Scrolls the open dropdown's list, which antd draws only in part, to `top`. */
function scrollOpenList(top: number) {
  fireEvent.scroll(dropdownListHolder(shownDropdown()!), { target: { scrollTop: top } })
}

/** The options of the open list, read at the bottom and then at the top, as antd draws only the options in view. */
function allOptionTexts() {
  const texts = new Set<string>()
  for (const top of [128, 0]) {
    scrollOpenList(top)
    optionTexts().forEach((option) => texts.add(option))
  }
  return texts
}

describe('CellTenantsPage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('joins the hosts of a tenant in the list words of the Vietnamese locale', async () => {
    stubTenants(200, [acme])
    renderPage(vi.fn(), '/', true)

    await loadedTable()
    expect(dataRows()[0]).toHaveTextContent('acme.example.com và portal.acme.test')
  })

  it('lists one row per tenant, with dashes for the failed work not yet counted', async () => {
    stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    const rows = dataRows()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent(text('shell.cell.tenants.status.active'))
    expect(within(rows[0]).getByText(text('shell.cell.tenants.status.active')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'neutral',
    )
    expect(
      within(rows[1]).getByText(text('shell.cell.tenants.status.suspended')).closest('[data-tone]'),
    ).toHaveAttribute('data-tone', 'attention')
    expect(
      within(rows[2]).getByText(text('shell.cell.tenants.status.readOnly')).closest('[data-tone]'),
    ).toHaveAttribute('data-tone', 'attention')
    expect(rows[0]).toHaveTextContent('crm')
    expect(rows[0]).toHaveTextContent('acme.example.com and portal.acme.test')
    expect(
      within(rows[0])
        .getAllByRole('cell')
        .slice(4, 7)
        .map((cell) => cell.textContent),
    ).toEqual(['2', '0', '1'])
    expect(
      within(rows[1])
        .getAllByRole('cell')
        .slice(4, 7)
        .map((cell) => cell.textContent),
    ).toEqual(['—', '—', '—'])
    expect(within(rows[0]).getByRole('link', { name: 'acme' })).toHaveAttribute('href', '/tenants/acme')
  })

  it('shows the usage against the limits, with a dash for a count not yet filled', async () => {
    stubTenants(200, [acme, beta])
    renderPage()

    await loadedTable()
    const rows = dataRows()
    expect(
      within(rows[0])
        .getAllByRole('cell')
        .slice(7, 11)
        .map((cell) => cell.textContent),
    ).toEqual([
      text('shell.cell.tenants.usedOfLimit', { used: '512 MB', limit: '10 GB' }),
      '—',
      text('shell.cell.tenants.usedNoLimit', { used: '3' }),
      text('shell.cell.tenants.usedOfLimit', { used: '1,200', limit: '1,000' }),
    ])
    expect(
      within(rows[1])
        .getAllByRole('cell')
        .slice(7, 11)
        .map((cell) => cell.textContent),
    ).toEqual(['—', '—', '—', '—'])
  })

  it('marks an archive more than 26 hours old and no other, and shows a dash for none', async () => {
    stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    const rows = dataRows()
    expect(within(rows[0]).getByTestId('cell-tenants-archive-stale')).toHaveTextContent(
      text('shell.cell.tenants.archiveStale'),
    )
    expect(within(rows[0]).getByTestId('cell-tenants-archive-stale')).toHaveAttribute('data-tone', 'attention')
    expect(within(rows[1]).queryByTestId('cell-tenants-archive-stale')).toBeNull()
    expect(within(rows[1]).getAllByRole('cell')[11]).toHaveTextContent('—')
    expect(within(rows[2]).queryByTestId('cell-tenants-archive-stale')).toBeNull()
    expect(within(rows[2]).getAllByRole('cell')[11]).not.toHaveTextContent('—')
  })

  it('sends the search on Enter, and not on each key, and keeps it in the address', async () => {
    const urls = stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    const search = screen.getByRole('searchbox', { name: text('shell.table.search') })
    await userEvent.type(search, 'portal')
    expect(urls.filter((url) => queryOf(url).has('search'))).toEqual([])

    await userEvent.type(search, '{Enter}')

    await waitFor(() => expect(queryOf(urls.at(-1)!).get('search')).toBe('portal'))
    expect(address()).toBe('?search=portal')
  })

  it('sends the status filter after Apply and keeps it in the address', async () => {
    const urls = stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterColumn'), 0, text('shell.cell.tenants.status'))
    await pick(text('shell.table.filterValue'), 0, text('shell.cell.tenants.status.suspended'))
    await clickInDialog(text('shell.table.filterApply'))

    const filter = { all: [{ field: 'status', op: 'eq', value: 'suspended' }] }
    await waitFor(() => expect(queryOf(urls.at(-1)!).get('filter')).toBe(JSON.stringify(filter)))
    expect(JSON.parse(new URLSearchParams(address()).get('filter')!)).toEqual(filter)
  })

  it('offers every column in the filter, each with the value control of its kind', async () => {
    stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    const column = () => within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') })
    await userEvent.click(column())
    const titles: TextKey[] = [
      'shell.cell.tenants.id',
      'shell.cell.tenants.status',
      'shell.cell.tenants.application',
      'shell.cell.tenants.hosts',
      'shell.cell.tenants.failedInstances',
      'shell.cell.tenants.unknownCalls',
      'shell.cell.tenants.deadLetters',
      'shell.cell.tenants.storage',
      'shell.cell.tenants.users',
      'shell.cell.tenants.applications',
      'shell.cell.tenants.emailsToday',
      'shell.cell.tenants.newestArchive',
      'shell.table.updated',
      'shell.table.updatedBy',
    ]
    await openDropdown()
    expect([...allOptionTexts()].sort()).toEqual(titles.map((key) => text(key)).sort())
    // The list is closed again, so the picks below open it as a person does.
    await userEvent.click(column())

    await pick(text('shell.table.filterColumn'), 0, text('shell.cell.tenants.application'))
    expect(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') })).toBeInTheDocument()
    await pick(text('shell.table.filterColumn'), 0, text('shell.cell.tenants.failedInstances'))
    expect(within(dialog()).getByRole('spinbutton', { name: text('shell.table.filterValue') })).toBeInTheDocument()
    await userEvent.click(column())
    await openDropdown()
    scrollOpenList(128)
    await chooseOption(text('shell.cell.tenants.newestArchive'))
    expect(datePicker(dialog())).not.toBeNull()
    // The list keeps its scroll when it opens again, so it goes back to the top before Status is picked.
    await userEvent.click(column())
    await openDropdown()
    scrollOpenList(0)
    await chooseOption(text('shell.cell.tenants.status'))
    expect(within(dialog()).getByRole('combobox', { name: text('shell.table.filterValue') })).toBeInTheDocument()
  })

  it('sends a number filter after Apply and keeps it in the address', async () => {
    const urls = stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterColumn'), 0, text('shell.cell.tenants.failedInstances'))
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.gt'))
    await userEvent.type(within(dialog()).getByRole('spinbutton', { name: text('shell.table.filterValue') }), '1')
    await clickInDialog(text('shell.table.filterApply'))

    const filter = { all: [{ field: 'instances', op: 'gt', value: 1 }] }
    await waitFor(() => expect(queryOf(urls.at(-1)!).get('filter')).toBe(JSON.stringify(filter)))
    expect(JSON.parse(new URLSearchParams(address()).get('filter')!)).toEqual(filter)
  })

  it('sends the sort of a header, starting again at page 1, and keeps it in the address', async () => {
    const urls = stubTenants(200, [acme, beta, gamma])
    renderPage(vi.fn(), '/?page=2')

    await loadedTable()
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.cell.tenants.id') }))

    await waitFor(() => expect(queryOf(urls.at(-1)!).get('sort')).toBe('id'))
    expect(queryOf(urls.at(-1)!).get('page')).toBeNull()
    expect(address()).toBe('?sort=id')
  })

  it('ends with Updated and Updated by, shows the kind of actor as plain words and never asks who the person is', async () => {
    const urls = stubTenants(200, [acme, beta, gamma, delta])
    renderPage()

    await loadedTable()
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent)
    expect(headers.slice(-2)).toEqual([text('shell.table.updated'), text('shell.table.updatedBy')])
    const updated = headers.indexOf(text('shell.table.updated'))
    const rows = dataRows()
    expect(within(rows[0]).getAllByRole('cell')[updated].querySelector('time')?.getAttribute('datetime')).toBe(
      acme.updatedAt,
    )
    const actors = rows.map((row) => within(row).getAllByRole('cell')[updated + 1])
    expect(actors.map((cell) => cell.textContent)).toEqual([
      text('shell.cell.actor.operator'),
      '—',
      text('shell.cell.actor.tenantAdministrator'),
      text('shell.table.system'),
    ])
    for (const cell of actors) {
      expect(within(cell).queryByRole('link')).toBeNull()
    }
    expect(within(rows[1]).getAllByRole('cell')[updated]).toHaveTextContent('—')
    expect(urls.filter((url) => url.startsWith('/api/me'))).toEqual([])
  })

  it('sorts both closing columns from the header', async () => {
    const urls = stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.table.updated') }))
    await waitFor(() => expect(queryOf(urls.at(-1)!).get('sort')).toBe('updatedAt'))
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.table.updatedBy') }))
    await waitFor(() => expect(queryOf(urls.at(-1)!).get('sort')).toBe('updatedBy'))
  })

  it('sends a filter on Updated by as the text typed, which the server compares with the kind code', async () => {
    const filter = JSON.stringify({ all: [{ field: 'updatedBy', op: 'contains', value: 'operator' }] })
    const urls = stubTenants(200, [acme])
    renderPage(vi.fn(), `/?${new URLSearchParams({ filter })}`)

    await loadedTable()
    expect(queryOf(urls[0]).get('filter')).toBe(filter)
  })

  it('has no sort on the hosts, which are a list', async () => {
    const urls = stubTenants(200, [acme])
    renderPage()

    await loadedTable()
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.cell.tenants.hosts') }))

    expect(address()).toBe('')
    expect(urls).toHaveLength(1)
  })

  it('keeps the search, filter, sort and page size in the address and the request', async () => {
    const filter = JSON.stringify({ all: [{ field: 'status', op: 'eq', value: 'suspended' }] })
    const urls = stubTenants(200, [acme], 45)
    const user = userEvent.setup()
    renderPage(vi.fn(), `/?${new URLSearchParams({ search: 'example', filter, sort: '-newestArchiveAt' })}`)

    const table = await screen.findByTestId('cell-tenants')
    await waitFor(() => expect(urls).toHaveLength(1))
    const first = queryOf(urls[0])
    expect(first.get('search')).toBe('example')
    expect(first.get('filter')).toBe(filter)
    expect(first.get('sort')).toBe('-newestArchiveAt')
    expect(
      await within(table).findByText(text('shell.table.range', { from: '1', to: '20', total: '45' })),
    ).toBeVisible()
    expect(screen.getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('example')

    await user.click(within(table).getByRole('combobox'))
    await user.click(await screen.findByTitle('50 / page'))

    await waitFor(() => expect(address()).toContain('pageSize=50'))
    await waitFor(() => expect(urls.map((url) => queryOf(url).get('pageSize'))).toContain('50'))
  })

  it('shows the table right under the page heading, with no card', async () => {
    stubTenants(200, [acme])
    renderPage()

    const heading = screen.getByRole('heading', { level: 1, name: text('shell.cell.tenants.title') })
    const table = await screen.findByTestId('cell-tenants')
    expect(heading.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(cards()).toEqual([])
  })

  it('loads the tenants again when Refresh is pressed', async () => {
    const urls = stubTenants(200, [acme, beta, gamma])
    renderPage()

    await loadedTable()
    await userEvent.click(
      within(screen.getByTestId('cell-tenants')).getByRole('button', { name: text('shell.table.refresh') }),
    )

    await waitFor(() => expect(urls).toHaveLength(2))
    expect(urls[1]).toBe(urls[0])
  })

  it('reports a refusal to the console', async () => {
    stubTenants(401)
    const onRefused = renderPage()

    await waitFor(() => expect(onRefused).toHaveBeenCalledWith('unauthorized'))
  })

  it('shows an error when the tenants fail to load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubTenants(500)
    renderPage()

    expect(await screen.findByTestId('cell-tenants-error')).toHaveTextContent(text('shell.cell.tenants.loadFailed'))
  })

  it('sends the fields trimmed as JSON with an Idempotency-Key', async () => {
    const { sent } = stubCreate([{ status: 202, body: queued }], [createJob('running')])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))

    await within(dialog).findByTestId('cell-jobs')
    expect(sent).toHaveLength(1)
    expect(sent[0].key).toBeTruthy()
    expect(sent[0].contentType).toBe('application/json')
    expect(sent[0].body).toEqual({ id: 'delta', application: 'approvals', administrator: 'admin@delta.test' })
  })

  it('does not send a request until every field is valid', async () => {
    const { sent } = stubCreate([])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await user.type(within(dialog).getByLabelText(fieldLabel('shell.cell.create.id')), 'Not Valid')
    await user.click(createButton(dialog))

    expect(await within(dialog).findAllByText(/required|not match|valid/i)).not.toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('gives the tenant id, the application and the administrator their help', async () => {
    stubCreate([])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)

    expect(within(dialog).getByLabelText(fieldLabel('shell.cell.create.id'))).toHaveAccessibleDescription(
      text('shell.cell.create.id.help'),
    )
    expect(within(dialog).getByLabelText(fieldLabel('shell.cell.create.application'))).toHaveAccessibleDescription(
      text('shell.cell.create.application.help'),
    )
    expect(within(dialog).getByLabelText(fieldLabel('shell.cell.create.administrator'))).toHaveAccessibleDescription(
      text('shell.cell.create.administrator.help'),
    )
  })

  it('marks the tenant id, the application and the administrator as required', async () => {
    stubCreate([])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)

    for (const key of [
      'shell.cell.create.id',
      'shell.cell.create.application',
      'shell.cell.create.administrator',
    ] as const) {
      const field = within(dialog).getByLabelText(fieldLabel(key))
      const labelText = formItem(field).querySelector('label')
      expect(labelText?.textContent).toBe(`${text(key)}*`)
      expect(labelText?.querySelector('[aria-hidden="true"]')?.textContent).toBe('*')
    }
  })

  it('says what to enter in each empty field and sends nothing', async () => {
    const { sent } = stubCreate([])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await user.click(createButton(dialog))

    expect(await within(dialog).findByText(text('shell.cell.create.idRequired'))).toBeInTheDocument()
    expect(within(dialog).getByText(text('shell.cell.create.applicationRequired'))).toBeInTheDocument()
    expect(within(dialog).getByText(text('shell.cell.create.administratorRequired'))).toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })

  it('puts the focus on the tenant ID when Create finds it empty, and sends nothing', async () => {
    const { sent } = stubCreate([])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await user.click(createButton(dialog))

    expect(await within(dialog).findByText(text('shell.cell.create.idRequired'))).toBeInTheDocument()
    expect(within(dialog).getByLabelText(fieldLabel('shell.cell.create.id'))).toHaveFocus()
    expect(sent).toHaveLength(0)
  })

  it('shows the title of a refusal in the open dialog', async () => {
    stubCreate([{ status: 409, body: { title: 'A tenant of the cell already has this id.' } }])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))

    const alert = await within(dialog).findByTestId('cell-create-error')
    expect(alert).toHaveTextContent('A tenant of the cell already has this id.')
    expect(
      alert.compareDocumentPosition(within(dialog).getByRole('textbox', { name: text('shell.cell.create.id') })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(within(dialog).queryByTestId('cell-jobs')).not.toBeInTheDocument()
  })

  it('sends the same Idempotency-Key for a retry after a 5xx', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { sent } = stubCreate([
      { status: 500, body: {} },
      { status: 202, body: queued },
    ])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))
    expect(await within(dialog).findByTestId('cell-create-error')).toHaveTextContent(
      text('shell.cell.tenant.actionFailed'),
    )
    await user.click(createButton(dialog))

    await within(dialog).findByTestId('cell-jobs')
    expect(sent).toHaveLength(2)
    expect(sent[0].key).toBeTruthy()
    expect(sent[1].key).toBe(sent[0].key)
  })

  it('sends a new Idempotency-Key when a field changed after a 5xx', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { sent } = stubCreate([
      { status: 500, body: {} },
      { status: 202, body: queued },
    ])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))
    await within(dialog).findByTestId('cell-create-error')
    await user.type(within(dialog).getByLabelText(fieldLabel('shell.cell.create.id')), '2')
    await user.click(createButton(dialog))

    await within(dialog).findByTestId('cell-jobs')
    expect(sent).toHaveLength(2)
    expect(sent[1].body).toEqual({ id: 'delta2', application: 'approvals', administrator: 'admin@delta.test' })
    expect(sent[1].key).not.toBe(sent[0].key)
  })

  it('follows the job until it ends and then loads the list again', async () => {
    const { counts } = stubCreate([{ status: 202, body: queued }], [createJob('running'), createJob('succeeded')])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))

    const jobs = await within(dialog).findByTestId('cell-jobs')
    expect(jobs).toHaveTextContent('create')
    expect(counts.lists).toBe(1)
    await waitFor(() => expect(jobs).toHaveTextContent(text('shell.cell.jobs.state.succeeded')))
    await waitFor(() => expect(counts.lists).toBe(2))
    expect(within(dialog).queryByRole('button', { name: text('shell.cell.create.ok') })).not.toBeInTheDocument()
    await user.click(closeButton(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(counts.lists).toBe(2)
  })

  it('loads the list again when the dialog closes before the job ends', async () => {
    const { counts } = stubCreate([{ status: 202, body: queued }], [createJob('running')])
    const user = userEvent.setup()
    renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))
    await within(dialog).findByTestId('cell-jobs')
    await user.click(closeButton(dialog))

    await waitFor(() => expect(counts.lists).toBe(2))
  })

  it('reports a refusal of the create to the console', async () => {
    stubCreate([{ status: 403, body: {} }])
    const user = userEvent.setup()
    const onRefused = renderPage()

    const dialog = await openDialog(user)
    await fillDialog(user, dialog)
    await user.click(createButton(dialog))

    await waitFor(() => expect(onRefused).toHaveBeenCalledWith('forbidden'))
  })
})
