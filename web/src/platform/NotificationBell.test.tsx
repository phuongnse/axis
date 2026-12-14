import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { formatValue } from './formatValue'
import { NotificationBell } from './NotificationBell'
import { notificationAddress, type NotificationItem, type NotificationPage } from './notifications'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { badgeCount, emptyDescription } from '../test/antd'
import { withAntdStyles } from '../test/antdStyles'
import { text } from '../test/texts'

const path = '/api/apps/E2eApp/notifications'
const noteId = '5b0f6c3e-83f1-4b0e-9d6c-0a0e1f9a7a11'

const withPage: NotificationItem = {
  id: '11111111-1111-4111-8111-111111111111',
  releaseId: '22222222-2222-4222-8222-222222222222',
  subject: 'Note ready',
  body: 'The note is ready.',
  open: { page: 'NoteDetail', parameters: { note: noteId } },
  read: false,
  createdAt: '2026-10-26T08:30:00Z',
  source: 'process',
  kind: 'info',
  done: false,
}
const withoutPage: NotificationItem = {
  ...withPage,
  id: '33333333-3333-4333-8333-333333333333',
  subject: 'Heads up',
  body: 'Nothing to open.',
  open: null,
  read: true,
}

function page(items: NotificationItem[], unreadCount: number, extra: Partial<NotificationPage> = {}): NotificationPage {
  return { items, page: 1, pageSize: 10, totalCount: items.length, unreadCount, ...extra }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Stubs the list route with `list()` and every POST with 204, and returns the fetch mock. */
function stubServer(list: () => Response) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'POST') {
      return new Response(null, { status: 204 })
    }
    return input.startsWith(path) ? list() : new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function posts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({ url, csrf: new Headers(init?.headers).get('X-Axis-Csrf') }))
}

function Location() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderBell(texts: Record<string, string> = platformEnglish) {
  return render(
    <MemoryRouter initialEntries={['/e2e/notes']}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <ThemeModeProvider>
          <TextProvider catalogs={[{ texts, fallbackTexts: platformEnglish }]} development={false}>
            <Routes>
              <Route
                path="*"
                element={
                  <>
                    <NotificationBell path={path} sitePath="e2e" />
                    <Location />
                  </>
                }
              />
            </Routes>
          </TextProvider>
        </ThemeModeProvider>
      </ConfigProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('NotificationBell', () => {
  it('names the bell with the unread count and shows the count', async () => {
    stubServer(() => json(page([withPage], 2)))
    renderBell()

    const bell = await screen.findByRole('button', { name: text('shell.notifications.named', { count: 2 }) })
    expect(bell).toHaveTextContent('2')
    expect(within(bell).queryByRole('img')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent(text('shell.notifications.named', { count: 2 }))
  })

  it('names the bell in Vietnamese with the unread count', async () => {
    stubServer(() => json(page([withPage], 2)))
    renderBell(platformVietnamese)

    expect(await screen.findByRole('button', { name: 'Thông báo, 2 chưa đọc' })).toBeInTheDocument()
  })

  it('names the bell without a count when nothing is unread', async () => {
    stubServer(() => json(page([withoutPage], 0)))
    renderBell()

    const bell = await screen.findByRole('button', { name: text('shell.notifications.label') })
    expect(bell).not.toHaveTextContent(/\d/)
    expect(screen.getByRole('status')).toHaveTextContent(text('shell.notifications.label'))
  })

  it('shows nothing before the list loads and when it fails', async () => {
    const fetchMock = stubServer(() => json({ title: 'Sign in' }, 401))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderBell()

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([])
  })

  it('asks for the first page of 10 and reloads when the popover opens', async () => {
    const fetchMock = stubServer(() => json(page([withPage], 1)))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Note ready')).toBeInTheDocument()
    expect(within(dialog).getByText('The note is ready.')).toBeInTheDocument()
    const row = within(dialog).getByRole('button', { name: 'Note ready' })
    expect(row).toHaveAccessibleDescription(expect.stringContaining(text('shell.notifications.unreadItem')))
    const lists = fetchMock.mock.calls.map(([url]) => url).filter((url) => url.startsWith(path))
    expect(lists).toEqual([`${path}?page=1&pageSize=10`, `${path}?page=1&pageSize=10`])
  })

  it('shows how long ago each row arrived, with its exact time as the tooltip, and its date and time after a week', async () => {
    const older: NotificationItem = {
      ...withoutPage,
      id: '44444444-4444-4444-8444-444444444444',
      createdAt: '2026-10-10T08:30:00Z',
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-10-26T08:35:00Z'))
      stubServer(() => json(page([withPage, older], 2)))
      renderBell()
      const user = userEvent.setup()

      await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 2 }) }))

      const dialog = await screen.findByRole('dialog')
      const recent = dialog.querySelector(`time[datetime="${withPage.createdAt}"]`)
      expect(recent).toHaveTextContent('5 minutes ago')
      const exact = formatValue(
        { name: 'time', type: 'date-time' },
        older.createdAt,
        {},
        { locale: 'en', text: (key) => key },
      )
      expect(dialog.querySelector(`time[datetime="${older.createdAt}"]`)).toHaveTextContent(exact)
    } finally {
      vi.useRealTimers()
    }
  })

  it('posts read-all with the CSRF header and clears the count', async () => {
    let unread = 2
    const fetchMock = stubServer(() => json(page([withPage], unread)))
    const post = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      if (init?.method === 'POST') {
        unread = 0
      }
      return post(input, init)
    })
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 2 }) }))
    await user.click(await screen.findByRole('button', { name: text('shell.notifications.markAllRead') }))

    const bell = await screen.findByRole('button', { name: text('shell.notifications.label') })
    await waitFor(() => expect(bell).not.toHaveTextContent(/\d/))
    expect(posts(fetchMock)).toEqual([{ url: `${path}/read-all`, csrf: '1' }])
  })

  describe('with antd styles', () => {
    withAntdStyles()

    it('opens the page of a row with its parameters and marks it read', async () => {
      const fetchMock = stubServer(() => json(page([withPage], 1)))
      renderBell()
      const user = userEvent.setup()

      await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))
      await user.click(await screen.findByRole('button', { name: /Note ready/ }))

      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/e2e/notedetail?note=${noteId}`))
      expect(posts(fetchMock)).toEqual([{ url: `${path}/${withPage.id}/read`, csrf: '1' }])
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })
  })

  it('only marks a row without a page read', async () => {
    const fetchMock = stubServer(() => json(page([withoutPage], 0)))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.label') }))
    await user.click(await screen.findByRole('button', { name: /Heads up/ }))

    await waitFor(() => expect(posts(fetchMock)).toEqual([{ url: `${path}/${withoutPage.id}/read`, csrf: '1' }]))
    expect(screen.getByTestId('location')).toHaveTextContent('/e2e/notes')
  })

  it('still opens the page when marking the row read fails', async () => {
    const fetchMock = stubServer(() => json(page([withPage], 1)))
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === 'POST' ? json({ title: 'Failed' }, 500) : base(input, init),
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))
    await user.click(await screen.findByRole('button', { name: /Note ready/ }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/e2e/notedetail?note=${noteId}`))
  })

  it('pages the list when it holds more than 10 notifications', async () => {
    const fetchMock = stubServer(() => json(page([withPage], 1, { totalCount: 12 })))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))
    await user.click(await screen.findByTitle('2'))

    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => url)).toContain(`${path}?page=2&pageSize=10`))
  })

  it('says so when there are no notifications', async () => {
    stubServer(() => json(page([], 0)))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.label') }))

    await waitFor(() => expect(emptyDescription(text('shell.notifications.empty'))).toBeInTheDocument())
  })

  it('draws an icon button with its count, the filters, both buttons and a Clear on each row', async () => {
    stubServer(() => json(page([withPage, withoutPage], 3)))
    renderBell()
    const user = userEvent.setup()

    const bell = await screen.findByRole('button', { name: text('shell.notifications.named', { count: 3 }) })
    expect(bell).toHaveAttribute('aria-haspopup', 'dialog')
    expect(badgeCount(within(bell).getByRole('img', { hidden: true }))).toBe('3')

    await user.click(bell)

    const dialog = await screen.findByRole('dialog', { name: text('shell.notifications.label') })
    for (const key of [
      'shell.notifications.filterAll',
      'shell.notifications.filterUnread',
      'shell.notifications.needsAction',
    ] as const) {
      expect(within(dialog).getByRole('radio', { name: text(key) })).toBeInTheDocument()
    }
    expect(within(dialog).getByRole('radio', { name: text('shell.notifications.filterAll') })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: text('shell.notifications.markAllRead') })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: text('shell.notifications.clearAll') })).toBeEnabled()
    const rows = within(dialog).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(within(row).getByRole('button', { name: text('shell.notifications.clear') })).toBeInTheDocument()
    }
  })

  it('asks for the unread notifications and for those that need action, and says so when a filter is empty', async () => {
    const fetchMock = stubServer(() => json(page([], 0)))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.label') }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(emptyDescription(text('shell.notifications.empty'))).toBeInTheDocument())
    expect(within(dialog).getByRole('button', { name: text('shell.notifications.clearAll') })).toBeDisabled()

    await user.click(within(dialog).getByRole('radio', { name: text('shell.notifications.filterUnread') }))
    await waitFor(() => expect(emptyDescription(text('shell.notifications.emptyUnread'))).toBeInTheDocument())

    await user.click(within(dialog).getByRole('radio', { name: text('shell.notifications.needsAction') }))
    await waitFor(() => expect(emptyDescription(text('shell.notifications.emptyNeedsAction'))).toBeInTheDocument())

    const lists = fetchMock.mock.calls.map(([url]) => url).filter((url) => url.startsWith(path))
    expect(lists.slice(-2)).toEqual([
      `${path}?page=1&pageSize=10&unread=true`,
      `${path}?page=1&pageSize=10&needsAction=true`,
    ])
  })

  it('posts a clear for one row and a clear-all with the CSRF header, and reloads the list', async () => {
    const fetchMock = stubServer(() => json(page([withPage], 1)))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))
    const dialog = await screen.findByRole('dialog')
    const listsBefore = fetchMock.mock.calls.filter(([url]) => url.startsWith(path) && !url.includes('/clear')).length
    await user.click(
      within(within(dialog).getByRole('listitem')).getByRole('button', { name: text('shell.notifications.clear') }),
    )
    await waitFor(() => expect(posts(fetchMock)).toEqual([{ url: `${path}/${withPage.id}/clear`, csrf: '1' }]))
    await user.click(within(dialog).getByRole('button', { name: text('shell.notifications.clearAll') }))

    await waitFor(() =>
      expect(posts(fetchMock)).toEqual([
        { url: `${path}/${withPage.id}/clear`, csrf: '1' },
        { url: `${path}/clear-all`, csrf: '1' },
      ]),
    )
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url, init]) => url.startsWith(path) && init?.method !== 'POST').length,
      ).toBeGreaterThan(listsBefore),
    )
    // A clear never opens the row's page.
    expect(screen.getByTestId('location')).toHaveTextContent('/e2e/notes')
  })

  it('shows a failed clear and keeps the list', async () => {
    const fetchMock = stubServer(() => json(page([withPage], 1)))
    const base = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) =>
      init?.method === 'POST' ? json({ title: 'Failed' }, 500) : base(input, init),
    )
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: text('shell.notifications.clear') }))

    expect(await within(dialog).findByText(text('shell.notifications.clearFailed'))).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Note ready' })).toBeInTheDocument()
  })

  it('names a row by its subject and describes it by its state, body and exact time', async () => {
    const action: NotificationItem = {
      ...withPage,
      id: '55555555-5555-4555-8555-555555555555',
      subject: text('notices.authoringPlanReady.subject'),
      body: 'Approve the plan.',
      source: 'authoringRequest',
      kind: 'action',
      done: false,
    }
    const done: NotificationItem = {
      ...action,
      id: '66666666-6666-4666-8666-666666666666',
      subject: 'Plan was approved',
      read: true,
      done: true,
    }
    stubServer(() => json(page([action, done], 1)))
    renderBell()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))
    const dialog = await screen.findByRole('dialog')

    const exact = formatValue(
      { name: 'time', type: 'date-time' },
      action.createdAt,
      {},
      { locale: 'en', text: (key) => key },
    )
    const needs = within(dialog).getByRole('button', { name: text('notices.authoringPlanReady.subject') })
    const description = needs
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
    expect(description[0]).toBe(text('shell.notifications.unreadItem'))
    expect(description[1]).toBe(text('shell.notifications.needsAction'))
    expect(description[2]).toBe('Approve the plan.')
    expect(description[3]).toBe(exact)
    expect(
      within(needs).getByText(text('shell.notifications.needsAction'), { selector: '[data-tone]' }),
    ).toBeInTheDocument()

    const finished = within(dialog).getByRole('button', { name: 'Plan was approved' })
    expect(finished).toHaveAccessibleDescription(expect.not.stringContaining(text('shell.notifications.needsAction')))
    expect(finished.querySelector('[data-tone]')).toBeNull()
  })

  it('moves the focus into the popover when it opens and back to the bell on Escape', async () => {
    stubServer(() => json(page([withPage], 1)))
    renderBell()
    const user = userEvent.setup()

    const bell = await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) })
    await user.click(bell)
    const dialog = await screen.findByRole('dialog', { name: text('shell.notifications.label') })
    await waitFor(() =>
      expect(within(dialog).getByRole('radio', { name: text('shell.notifications.filterAll') })).toHaveFocus(),
    )

    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(bell).toHaveFocus()
  })

  it('has Vietnamese texts for every key it uses', () => {
    const keys = Object.keys(platformEnglish).filter((key) => key.startsWith('shell.notifications.'))
    expect(keys).toHaveLength(15)
    for (const key of keys) {
      expect(platformVietnamese).toHaveProperty([key])
    }
  })
})

describe('notificationAddress', () => {
  it('opens the page in lower case with one query entry for each parameter', () => {
    expect(
      notificationAddress('e2e', { page: 'NoteDetail', parameters: { note: noteId, count: 3, done: false } }),
    ).toBe(`/e2e/notedetail?note=${noteId}&count=3&done=false`)
  })

  it('leaves out null parameters and the query when none is left', () => {
    expect(notificationAddress('e2e', { page: 'Notes', parameters: { note: null } })).toBe('/e2e/notes')
    expect(notificationAddress('e2e', { page: 'Notes', parameters: {} })).toBe('/e2e/notes')
  })

  it('opens a page of the platform site at its root', () => {
    expect(
      notificationAddress('/', { page: 'studio', parameters: { app: 'crm', view: 'requests', request: noteId } }),
    ).toBe(`/studio?app=crm&view=requests&request=${noteId}`)
  })
})
