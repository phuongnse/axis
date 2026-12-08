import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { CellHostRequest, CellHostRequestState } from '../platform/cell'
import { TextProvider } from '../platform/TextProvider'
import { expectNothingHappened } from '../test/nothingHappened'
import { expectSmallTable } from '../test/smallTable'
import { text, textPattern } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantHostsSection } from './TenantHostsSection'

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

const expiresAt = '2026-12-01T10:00:00Z'
const expiry = new Date(expiresAt).toLocaleString('en')

const added: CellHostRequest = {
  host: 'portal.example.com',
  token: 'token',
  state: 'pending',
  expiresAt,
  txt: { name: '_axis-challenge.portal.example.com', value: 'axis-verify=abc' },
  cname: { name: 'portal.example.com', target: 'cell.axis.example' },
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Answers `GET /api/tenant/hosts` with `list` and `POST /api/tenant/hosts` with `post`. */
function stubServer(list: Response | (() => Response), post: Response = json(added, 201)) {
  const fetchMock = vi.fn(async (_input: string, init?: RequestInit) =>
    init?.method === 'POST' ? post.clone() : typeof list === 'function' ? list() : list.clone(),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function posts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
}

function renderSection() {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantHostsSection />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TenantHostsSection', () => {
  it('lists each host with its state, and the expiry of a pending one', async () => {
    const items: CellHostRequestState[] = [
      { host: 'a.example.com', state: 'pending', expiresAt },
      { host: 'b.example.com', state: 'verified', expiresAt },
      { host: 'c.example.com', state: 'expired', expiresAt },
    ]
    stubServer(json({ items }))
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.hosts.sectionTitle') })
    expect(
      within(section).getByRole('heading', { name: text('shell.users.hosts.sectionTitle'), level: 2 }),
    ).toBeVisible()
    expect(within(section).getByText(text('shell.users.hosts.line'))).toBeVisible()
    const rows = within(screen.getByTestId('tenant-hosts')).getAllByRole('row')
    expect(rows).toHaveLength(4)
    expect(within(rows[1]).getByText('a.example.com')).toBeVisible()
    expect(within(rows[1]).getByText(text('shell.users.hosts.hostRequest.state.pending'))).toBeVisible()
    expect(within(rows[1]).getByText(expiry)).toBeVisible()
    expect(within(rows[2]).getByText(text('shell.users.hosts.hostRequest.state.verified'))).toBeVisible()
    expect(within(rows[2]).queryByText(expiry)).toBeNull()
    expect(within(rows[3]).getByText(text('shell.users.hosts.hostRequest.state.expired'))).toBeVisible()
    expect(within(rows[3]).queryByText(expiry)).toBeNull()
  })

  it('puts Add a host… on the heading row, and the hosts table has no view controls', async () => {
    stubServer(json({ items: [{ host: 'a.example.com', state: 'pending', expiresAt }] }))
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.hosts.sectionTitle') })
    const heading = within(section).getByRole('heading', { name: text('shell.users.hosts.sectionTitle'), level: 2 })
    const add = within(section).getByRole('button', { name: text('shell.users.hosts.addHost') })
    // The heading's block and the action sit side by side in the heading row, above the table.
    const row = heading.parentElement!.parentElement!
    expect(row).toContainElement(add)
    const table = screen.getByTestId('tenant-hosts')
    expect(table).not.toContainElement(add)
    expectSmallTable(table)
    expect(within(table).queryByTestId('axis-table-actions')).toBeNull()
    expect(within(table).queryByTestId('axis-table-title')).toBeNull()
  })

  it('says that no host has been added when the list is empty', async () => {
    stubServer(json({ items: [] }))
    renderSection()

    expect(await screen.findByText(textPattern('shell.users.hosts.noHostRequests'))).toBeVisible()
  })

  it('adds a host, shows the TXT and CNAME records and the expiry, and loads the list again', async () => {
    let listed: CellHostRequestState[] = []
    const fetchMock = stubServer(() => json({ items: listed }))
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.hosts.addHost') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.hosts.addHostTitle') })
    await user.type(
      within(dialog).getByRole('textbox', { name: text('shell.users.hosts.addHostField') }),
      ' portal.example.com ',
    )
    listed = [{ host: 'portal.example.com', state: 'pending', expiresAt }]
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.hosts.addHostOk') }))

    const records = await screen.findByTestId('tenant-hosts-records')
    const rows = within(records).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[1]).getByText('TXT')).toBeVisible()
    expect(within(rows[1]).getByText('_axis-challenge.portal.example.com')).toBeVisible()
    expect(within(rows[1]).getByText('axis-verify=abc')).toBeVisible()
    expect(within(rows[2]).getByText('CNAME')).toBeVisible()
    expect(within(rows[2]).getByText('cell.axis.example')).toBeVisible()
    expect(screen.getByText(text('shell.users.hosts.hostExpires', { date: expiry }))).toBeVisible()

    expect(posts(fetchMock)).toHaveLength(1)
    const [path, init] = posts(fetchMock)[0]
    expect(path).toBe('/api/tenant/hosts')
    expect(JSON.parse(init?.body as string)).toEqual({ host: 'portal.example.com' })
    await waitFor(() =>
      expect(
        within(screen.getByTestId('tenant-hosts')).getByText(text('shell.users.hosts.hostRequest.state.pending')),
      ).toBeVisible(),
    )
  })

  it('sends nothing and names the missing host when the field is empty', async () => {
    const fetchMock = stubServer(json({ items: [] }))
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.hosts.addHost') }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: text('shell.users.hosts.addHostOk') }),
    )

    expect(await screen.findByText(text('shell.users.hosts.addHostRequired'))).toBeInTheDocument()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it.each([
    [400, text('shell.users.hosts.invalid')],
    [409, text('shell.users.hosts.taken')],
    [403, text('shell.users.hosts.refused')],
  ])('keeps the dialog open with a message in the person’s words when the add answers %i', async (status, message) => {
    stubServer(json({ items: [] }), json({ title: 'A server title in English only.' }, status))
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.hosts.addHost') }))
    const dialog = await screen.findByRole('dialog')
    await user.type(
      within(dialog).getByRole('textbox', { name: text('shell.users.hosts.addHostField') }),
      'portal.example.com',
    )
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.hosts.addHostOk') }))

    expect(await within(screen.getByTestId('tenant-hosts-error')).findByText(message)).toBeVisible()
    expect(screen.queryByText('A server title in English only.')).toBeNull()
    expect(screen.getByTestId('tenant-hosts-dialog')).toBeVisible()
  })

  it('renders nothing when the route answers 404', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubServer(new Response(null, { status: 404 }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/hosts', expect.anything()))

    await expectNothingHappened(() => {
      expect(screen.queryByRole('region')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
    })
  })

  it('renders nothing when the route answers 403', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubServer(new Response(null, { status: 403 }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/hosts', expect.anything()))

    await expectNothingHappened(() => expect(screen.queryByRole('region')).toBeNull())
  })

  it('opens the dialog, fills the host, adds it and closes the dialog with the keyboard alone', async () => {
    const fetchMock = stubServer(json({ items: [] }))
    const user = userEvent.setup()
    renderSection()

    const addButton = await screen.findByRole('button', { name: text('shell.users.hosts.addHost') })
    for (let presses = 0; presses < 10 && document.activeElement !== addButton; presses++) {
      await user.tab()
    }
    expect(addButton).toHaveFocus()
    await user.keyboard('{Enter}')

    const dialog = await screen.findByRole('dialog', { name: text('shell.users.hosts.addHostTitle') })
    const field = within(dialog).getByRole('textbox', { name: text('shell.users.hosts.addHostField') })
    for (let presses = 0; presses < 10 && document.activeElement !== field; presses++) {
      await user.tab()
    }
    expect(field).toHaveFocus()
    await user.keyboard('portal.example.com{Enter}')

    expect(await screen.findByTestId('tenant-hosts-records')).toBeVisible()
    expect(posts(fetchMock)).toHaveLength(1)

    // The header's cross is also named Close, so the footer button is the one with the text.
    const close = within(dialog)
      .getAllByRole('button', { name: text('shell.users.hosts.close') })
      .find((button) => button.textContent === text('shell.users.hosts.close'))!
    for (let presses = 0; presses < 10 && document.activeElement !== close; presses++) {
      await user.tab()
    }
    expect(close).toHaveFocus()
    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
