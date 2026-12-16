import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { OwnAuthenticators } from '../platform/ownAuthenticators'
import type { OwnNotificationPreferences } from '../platform/ownNotificationPreferences'
import type { OwnSessions } from '../platform/ownSessions'
import { designTokensFor } from '../platform/designTokens'
import { assignLocation } from '../platform/navigation'
import { buttonColor, buttonVariant, chooseOption, isStartAlignedFlex, selectRoot } from '../test/antd'
import { expectTitleAloneInBand } from '../test/pageBand'
import { expectSmallTable, headingRowOf } from '../test/smallTable'
import { text } from '../test/texts'
import { TextProvider } from '../platform/TextProvider'
import { AccountPage } from './AccountPage'
import { PlatformContext, type Platform } from './context'

vi.mock('../platform/navigation')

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

const sessions = (endAllowed: boolean): OwnSessions => ({
  endAllowed,
  sessions: [
    { id: 'current-id', signedInAt: '2026-10-28T09:00:00Z', lastRequestAt: '2026-10-28T09:30:00Z', current: true },
    { id: 'other id/1', signedInAt: '2026-10-27T08:00:00Z', lastRequestAt: '2026-10-27T08:10:00Z', current: false },
  ],
})

const authenticator = (id: string, label: string | null = 'Work laptop') => ({
  id,
  label,
  createdAt: '2026-10-20T10:00:00Z',
})

const authenticatorsOf = (...ids: string[]): OwnAuthenticators => ({
  account: true,
  authenticators: ids.map((id) => authenticator(id)),
})

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const preferencesBody = (): OwnNotificationPreferences => ({
  sources: {
    task: { channels: { application: true, email: true }, digest: false },
    mention: { channels: { application: true, email: true }, digest: false },
    process: { channels: { application: true, email: true }, digest: false },
    authoringRequest: { channels: { application: true, email: true }, digest: false },
  },
  digestHour: 8,
  timeZone: 'UTC',
})

/** What the stub answers for the notification preferences and `GET /api/me`, and the bodies that `PUT` received. */
interface NotificationsStub {
  /** The `users` of `GET /api/me`. */
  users?: boolean
  /** The status `PUT` answers. */
  replaceStatus?: number
  load?: () => Response
  bodies?: unknown[]
}

/**
 * Stubs `fetch` with the list, which answers `list()`, the end routes, which answer `end()`, and the
 * authenticators, which answer `ownAuthenticators()`. `notifications` sets the preferences and `GET /api/me`.
 */
function stubServer(
  list: () => Response | Promise<Response>,
  end: () => Response = () => new Response(null, { status: 204 }),
  ownAuthenticators: () => Response = () => json(authenticatorsOf('totp-1')),
  notifications: NotificationsStub = {},
) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/me') {
      return json({ users: notifications.users ?? false })
    }
    if (input === '/api/me/notification-preferences') {
      if (init?.method === 'PUT') {
        notifications.bodies?.push(JSON.parse(init.body as string))
        return new Response(null, { status: notifications.replaceStatus ?? 204 })
      }
      return (notifications.load ?? (() => json(preferencesBody())))()
    }
    if (input === '/api/me/authenticators') {
      return ownAuthenticators()
    }
    if (input === '/api/me/secrets') {
      return json({ secrets: [] })
    }
    if (input === '/api/me/ai-connections') {
      return json({ connections: [] })
    }
    if (input === '/api/me/sessions' && (init?.method ?? 'GET') === 'GET') {
      return list()
    }
    if (input.startsWith('/api/me/sessions') && init?.method === 'DELETE') {
      return end()
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function deleteCalls(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')
}

/** Shows the address, so a test reads the `tab` the page keeps in it. */
function AddressProbe() {
  const location = useLocation()
  return <output data-testid="address">{location.pathname + location.search}</output>
}

function renderPage(address = '/account') {
  render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <MemoryRouter initialEntries={[address]}>
          <AccountPage />
          <AddressProbe />
        </MemoryRouter>
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

beforeEach(() => {
  vi.mocked(assignLocation).mockReset()
})

describe('AccountPage', () => {
  describe('tabs in the address', () => {
    const selectedTab = async () =>
      (await screen.findAllByRole('tab', { selected: true })).map((tab) => tab.textContent)

    it('opens Secrets for tab=secrets', async () => {
      stubServer(() => json(sessions(true)))
      renderPage('/account?tab=secrets')

      expect(await selectedTab()).toEqual([text('shell.account.tabs.secrets')])
      expect(await screen.findByRole('button', { name: text('shell.account.secrets.add') })).toBeInTheDocument()
    })

    it('opens AI for tab=ai', async () => {
      stubServer(() => json(sessions(true)))
      renderPage('/account?tab=ai')

      expect(await selectedTab()).toEqual([text('shell.account.tabs.ai')])
      expect(await screen.findByRole('button', { name: text('shell.account.ai.add') })).toBeInTheDocument()
    })

    it.each(['bogus', ''])('opens Security for the unknown tab "%s" and leaves the address as it is', async (tab) => {
      stubServer(() => json(sessions(true)))
      renderPage(`/account?tab=${tab}`)

      expect(await selectedTab()).toEqual([text('shell.account.tabs.security')])
      expect(screen.getByTestId('address')).toHaveTextContent(`/account?tab=${tab}`)
    })

    it('puts the tab in the address on a switch and leaves it out for Security', async () => {
      stubServer(() => json(sessions(true)))
      renderPage()

      await userEvent.click(await screen.findByRole('tab', { name: text('shell.account.tabs.secrets') }))
      expect(screen.getByTestId('address')).toHaveTextContent('/account?tab=secrets')
      await userEvent.click(screen.getByRole('tab', { name: text('shell.account.tabs.security') }))

      expect(screen.getByTestId('address')).toHaveTextContent(/^\/account$/)
      expect(await selectedTab()).toEqual([text('shell.account.tabs.security')])
    })
  })

  it('holds the title alone in the band', async () => {
    stubServer(() => json(sessions(true)))
    renderPage()

    await screen.findAllByRole('button', { name: text('shell.account.sessions.end') })

    expectTitleAloneInBand(text('shell.account.title'))
  })

  it('disables every end button and offers Sign in again when the session may not end sessions', async () => {
    const fetchMock = stubServer(() => json(sessions(false)))
    renderPage()

    const endButtons = await screen.findAllByRole('button', { name: text('shell.account.sessions.end') })
    expect(endButtons).toHaveLength(1)
    expect(endButtons[0]).toBeDisabled()
    expect(screen.getByRole('button', { name: text('shell.account.sessions.endOthers') })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: text('shell.account.sessions.signInAgain') }))

    expect(assignLocation).toHaveBeenCalledExactlyOnceWith('/api/auth/sign-in?returnUrl=%2Faccount&reauthenticate=true')
    expect(deleteCalls(fetchMock)).toHaveLength(0)
  })

  it('marks the current session and gives it no End button', async () => {
    stubServer(() => json(sessions(true)))
    renderPage()

    const current = (await screen.findByText(text('shell.account.sessions.current'))).closest('tr')!

    expect(within(current).getByText(text('shell.account.sessions.current')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'neutral',
    )

    expect(within(current).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.account.sessions.signInAgain') })).not.toBeInTheDocument()
    expect(within(current).getByText(text('shell.account.sessions.current')).closest('td')).toBe(
      within(current).getAllByRole('cell')[0],
    )
  })

  it('draws End on another session as the only button in its row, in the destructive tone, in the last cell', async () => {
    stubServer(() => json(sessions(true)))
    renderPage()

    const end = await screen.findByRole('button', { name: text('shell.account.sessions.end') })
    const row = end.closest('tr')!

    expect(within(row).getAllByRole('button')).toEqual([end])
    expect(end.closest('td')).toBe(within(row).getAllByRole('cell').at(-1))
    expect(end).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
    // End is the sign-out icon named by its tooltip, with no Actions menu.
    expect(end.querySelector('.anticon-logout')).not.toBeNull()
    expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
  })

  it('ends one session with the CSRF header, then loads the list again', async () => {
    const fetchMock = stubServer(() => json(sessions(true)))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.sessions.end') }))

    await waitFor(() => expect(deleteCalls(fetchMock)).toHaveLength(1))
    const [input, init] = deleteCalls(fetchMock)[0]
    expect(input).toBe('/api/me/sessions/other%20id%2F1')
    expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([input, init]) => input === '/api/me/sessions' && !init?.method),
      ).toHaveLength(2),
    )
  })

  it('ends all other sessions, then loads the list again', async () => {
    const fetchMock = stubServer(() => json(sessions(true)))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.sessions.endOthers') }))

    await waitFor(() => expect(deleteCalls(fetchMock)).toHaveLength(1))
    const [input, init] = deleteCalls(fetchMock)[0]
    expect(input).toBe('/api/me/sessions')
    expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([input, init]) => input === '/api/me/sessions' && !init?.method),
      ).toHaveLength(2),
    )
  })

  it('loads the list again after a 403, which now shows Sign in again', async () => {
    let allowed = true
    stubServer(
      () => json(sessions(allowed)),
      () => {
        allowed = false
        return json({ title: 'Sign in again.' }, 403)
      },
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.sessions.end') }))

    expect(await screen.findByRole('button', { name: text('shell.account.sessions.signInAgain') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.account.sessions.end') })).toBeDisabled()
    expect(screen.queryByTestId('sessions-end-error')).not.toBeInTheDocument()
  })

  it('shows an error when ending a session fails with another status', async () => {
    stubServer(
      () => json(sessions(true)),
      () => new Response(null, { status: 500 }),
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.sessions.end') }))

    const notice = await screen.findByText(text('shell.account.sessions.endFailed'))
    expect(
      notice.compareDocumentPosition(screen.getByRole('button', { name: text('shell.account.sessions.end') })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('disables End all other sessions when the current session is the only one', async () => {
    stubServer(() => json({ endAllowed: true, sessions: [sessions(true).sessions[0]] }))
    renderPage()

    expect(await screen.findByRole('button', { name: text('shell.account.sessions.endOthers') })).toBeDisabled()
  })

  it('shows an error when the list cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubServer(() => new Response(null, { status: 500 }))
    renderPage()

    expect(await screen.findByText(text('shell.account.sessions.loadFailed'))).toBeInTheDocument()
    warn.mockRestore()
  })

  it('disables Remove on the only authenticator and enables it on each of two', async () => {
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => json(authenticatorsOf('totp-1')),
    )
    renderPage()

    const remove = await screen.findByRole('button', { name: text('shell.account.authenticators.remove') })
    expect(remove).toBeDisabled()
    expect(remove.querySelector('.anticon-delete')).not.toBeNull()
  })

  it('enables Remove when the person has two authenticators', async () => {
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => json(authenticatorsOf('totp-1', 'totp-2')),
    )
    renderPage()

    const buttons = await screen.findAllByRole('button', { name: text('shell.account.authenticators.remove') })
    expect(buttons).toHaveLength(2)
    buttons.forEach((button) => {
      expect(button).toBeEnabled()
      expect(button.querySelector('.anticon-delete')).not.toBeNull()
    })
  })

  it('sends Change password, Add and Remove to the identity provider through the sign-in route', async () => {
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => json(authenticatorsOf('totp-1', 'totp-2')),
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.password.change') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.account.authenticators.add') }))
    await userEvent.click(screen.getAllByRole('button', { name: text('shell.account.authenticators.remove') })[1])

    expect(vi.mocked(assignLocation).mock.calls).toEqual([
      ['/api/auth/sign-in?returnUrl=%2Faccount&action=UPDATE_PASSWORD'],
      ['/api/auth/sign-in?returnUrl=%2Faccount&action=CONFIGURE_TOTP'],
      ['/api/auth/sign-in?returnUrl=%2Faccount&action=delete_credential%3Atotp-2'],
    ])
  })

  it('shows neither action to a user who is not an account, but still lists the sessions', async () => {
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => json({ account: false, authenticators: [] }),
    )
    renderPage()

    expect(await screen.findByText(text('shell.account.sessions.current'))).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: text('shell.account.password.change') })).not.toBeInTheDocument(),
    )
    expect(screen.queryByText(text('shell.account.authenticators.title'))).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.account.authenticators.add') })).not.toBeInTheDocument()
  })

  it('shows the em dash for an authenticator with no added date', async () => {
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => json({ account: true, authenticators: [{ id: 'totp-1', label: 'Work laptop', createdAt: null }] }),
    )
    renderPage()

    const row = (await screen.findByText('Work laptop')).closest('tr')!

    expect(within(row).getByText('—')).toBeVisible()
  })

  it('shows an error and no actions when the authenticators cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => new Response(null, { status: 500 }),
    )
    renderPage()

    expect(await screen.findByTestId('authenticators-error')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.account.password.change') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.account.authenticators.add') })).not.toBeInTheDocument()
    warn.mockRestore()
  })

  it('shows Password, Authenticators and Active sessions as parts with a rule between them', async () => {
    stubServer(() => json(sessions(true)))
    renderPage()

    for (const name of [
      text('shell.account.password.title'),
      text('shell.account.authenticators.title'),
      text('shell.account.sessions.heading'),
    ]) {
      const region = await screen.findByRole('region', { name })
      expect(within(region).getByRole('heading', { level: 2, name })).toBeVisible()
    }
    expect(screen.getAllByRole('separator')).toHaveLength(2)
  })

  it('puts Add on the Authenticators heading row and End all other sessions on the Sessions heading row, and fills each part', async () => {
    stubServer(() => json(sessions(true)))
    renderPage()

    const authenticators = await screen.findByRole('region', { name: text('shell.account.authenticators.title') })
    const add = within(headingRowOf(authenticators)).getByRole('button', {
      name: text('shell.account.authenticators.add'),
    })
    expect(buttonColor(add)).toBe('primary')
    expect(buttonVariant(add)).toBe('outlined')
    expect(
      within(authenticators).getAllByRole('button', { name: text('shell.account.authenticators.add') }),
    ).toHaveLength(1)
    expectSmallTable(authenticators)

    const active = screen.getByRole('region', { name: text('shell.account.sessions.heading') })
    const end = within(headingRowOf(active)).getByRole('button', {
      name: text('shell.account.sessions.endOthers'),
    })
    expect(buttonVariant(end)).toBe('outlined')
    expect(end).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
    expect(within(active).getAllByRole('button', { name: text('shell.account.sessions.endOthers') })).toHaveLength(1)
    expectSmallTable(active)

    // No wrapper between a table and its part sizes the table to its content.
    for (const part of [authenticators, active]) {
      const table = within(part).getByRole('table')
      const wrappers: Element[] = []
      for (let node = table.parentElement; node && node !== part; node = node.parentElement) {
        wrappers.push(node)
      }
      expect(wrappers.filter(isStartAlignedFlex)).toEqual([])
    }
  })

  it('shows End all other sessions on the heading only once the sessions have loaded', async () => {
    stubServer(() => new Promise<Response>(() => {}))
    renderPage()

    const active = await screen.findByRole('region', { name: text('shell.account.sessions.heading') })
    expect(
      within(headingRowOf(active)).queryByRole('button', { name: text('shell.account.sessions.endOthers') }),
    ).not.toBeInTheDocument()
  })

  it('shows only Active sessions, with no rule, to a user who is not an account', async () => {
    stubServer(
      () => json(sessions(true)),
      undefined,
      () => json({ account: false, authenticators: [] }),
    )
    renderPage()

    const region = await screen.findByRole('region', { name: text('shell.account.sessions.heading') })
    expect(within(region).getByRole('heading', { level: 2 })).toBeVisible()
    await waitFor(() => expect(screen.getAllByRole('region')).toHaveLength(1))
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })

  describe('Notifications tab', () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

    async function openNotifications(notifications: NotificationsStub = {}) {
      const stub = stubServer(() => json(sessions(true)), undefined, undefined, notifications)
      renderPage()
      await userEvent.click(await screen.findByRole('tab', { name: text('shell.account.tabs.notifications') }))
      return stub
    }

    async function choose(name: string, option: string) {
      await userEvent.click(await screen.findByRole('combobox', { name }))
      await chooseOption(option)
    }

    function savedAnnouncement() {
      return screen
        .getAllByRole('status')
        .find((region) => region.textContent === text('shell.account.notifications.saved'))
    }

    it('opens Security first, with Password, Authenticators and Active sessions', async () => {
      stubServer(() => json(sessions(true)))
      renderPage()

      expect(
        await screen.findByRole('tab', { name: text('shell.account.tabs.security'), selected: true }),
      ).toBeVisible()
      for (const name of [
        text('shell.account.password.title'),
        text('shell.account.authenticators.title'),
        text('shell.account.sessions.heading'),
      ]) {
        expect(await screen.findByRole('region', { name })).toBeVisible()
      }
      expect(screen.getByRole('heading', { level: 1, name: text('shell.account.title') })).toBeVisible()
    })

    it('is one part named Notifications, with its line', async () => {
      await openNotifications()

      const part = await screen.findByRole('region', { name: text('shell.account.notifications.title') })
      expect(within(part).getByText(text('shell.account.notifications.line'))).toBeVisible()
      expect(within(part).getByRole('table')).toBeVisible()
    })

    it('shows a row for each source, each control named by its row and column', async () => {
      await openNotifications()

      for (const source of [
        text('shell.account.notifications.task.title'),
        text('shell.account.notifications.mention.title'),
        text('shell.account.notifications.process.title'),
        text('shell.account.notifications.authoringRequest.title'),
      ]) {
        expect(
          await screen.findByRole('switch', {
            name: text('shell.account.notifications.controlName', {
              source,
              column: text('shell.account.notifications.application'),
            }),
          }),
        ).toBeChecked()
        expect(
          screen.getByRole('combobox', {
            name: text('shell.account.notifications.controlName', {
              source,
              column: text('shell.account.notifications.email'),
            }),
          }),
        ).toBeVisible()
      }
      expect(screen.queryByText(text('shell.account.notifications.digestHour'))).not.toBeInTheDocument()
    })

    it('sends the whole changed preferences at once for a switch and then for an email choice, and announces Saved.', async () => {
      const bodies: unknown[] = []
      await openNotifications({ bodies })

      await userEvent.click(
        await screen.findByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      )

      await waitFor(() => expect(savedAnnouncement()).toBeDefined())
      const first = preferencesBody()
      first.sources.mention.channels.application = false
      first.timeZone = zone
      expect(bodies).toEqual([first])
      expect(
        screen.getByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      ).not.toBeChecked()

      await choose(
        text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.task.title'),
          column: text('shell.account.notifications.email'),
        }),
        text('shell.account.notifications.email.off'),
      )

      await waitFor(() => expect(bodies).toHaveLength(2))
      const second = structuredClone(first)
      second.sources.task.channels.email = false
      expect(bodies[1]).toEqual(second)
      await waitFor(() => expect(savedAnnouncement()).toBeDefined())
    })

    it('keeps the digest when Off is chosen, and sets both flags for the daily digest', async () => {
      const bodies: unknown[] = []
      await openNotifications({ bodies })

      await choose(
        text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.process.title'),
          column: text('shell.account.notifications.email'),
        }),
        text('shell.account.notifications.email.digest'),
      )
      await waitFor(() => expect(bodies).toHaveLength(1))
      expect((bodies[0] as OwnNotificationPreferences).sources.process).toEqual({
        channels: { application: true, email: true },
        digest: true,
      })

      await waitFor(() =>
        expect(
          screen.getByRole('combobox', {
            name: text('shell.account.notifications.controlName', {
              source: text('shell.account.notifications.process.title'),
              column: text('shell.account.notifications.email'),
            }),
          }),
        ).toBeEnabled(),
      )
      await choose(
        text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.process.title'),
          column: text('shell.account.notifications.email'),
        }),
        text('shell.account.notifications.email.off'),
      )
      await waitFor(() => expect(bodies).toHaveLength(2))
      expect((bodies[1] as OwnNotificationPreferences).sources.process).toEqual({
        channels: { application: true, email: false },
        digest: true,
      })
    })

    it('puts the last value back and shows an alert when the save is refused', async () => {
      const bodies: unknown[] = []
      await openNotifications({ bodies, replaceStatus: 500 })

      await userEvent.click(
        await screen.findByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      )

      expect(await screen.findByRole('alert')).toHaveTextContent(text('shell.account.notifications.refused'))
      expect(
        screen.getByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      ).toBeChecked()
      expect(savedAnnouncement()).toBeUndefined()
      expect(bodies).toHaveLength(1)
    })

    it('puts the last email choice back when the save is refused', async () => {
      await openNotifications({ replaceStatus: 400 })

      await choose(
        text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.task.title'),
          column: text('shell.account.notifications.email'),
        }),
        text('shell.account.notifications.email.off'),
      )

      expect(await screen.findByRole('alert')).toHaveTextContent(text('shell.account.notifications.refused'))
      expect(
        screen.getByRole('combobox', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.task.title'),
            column: text('shell.account.notifications.email'),
          }),
        }),
      ).toBeEnabled()
      expect(
        selectRoot(
          screen.getByRole('combobox', {
            name: text('shell.account.notifications.controlName', {
              source: text('shell.account.notifications.task.title'),
              column: text('shell.account.notifications.email'),
            }),
          }),
        ),
      ).toHaveTextContent(text('shell.account.notifications.email.now'))
    })

    it('disables the other controls while a save runs, and shows only the changed one busy', async () => {
      let finish: (response: Response) => void = () => {}
      const fetchMock = await openNotifications()
      const answer = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async (input, init) =>
        init?.method === 'PUT' ? new Promise<Response>((resolve) => (finish = resolve)) : answer(input, init),
      )

      await userEvent.click(
        await screen.findByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      )

      await waitFor(() =>
        expect(
          screen.getByRole('switch', {
            name: text('shell.account.notifications.controlName', {
              source: text('shell.account.notifications.task.title'),
              column: text('shell.account.notifications.application'),
            }),
          }),
        ).toBeDisabled(),
      )
      expect(
        screen.getByRole('combobox', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.email'),
          }),
        }),
      ).toBeDisabled()
      expect(
        screen.getByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.mention.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      ).toHaveAttribute('aria-busy', 'true')

      finish(new Response(null, { status: 204 }))

      await waitFor(() =>
        expect(
          screen.getByRole('switch', {
            name: text('shell.account.notifications.controlName', {
              source: text('shell.account.notifications.task.title'),
              column: text('shell.account.notifications.application'),
            }),
          }),
        ).toBeEnabled(),
      )
    })

    it('shows the administrators row, always on and with no email choice, only when users is true', async () => {
      await openNotifications({ users: true })

      const row = (await screen.findByText(text('shell.account.notifications.administrators.title'))).closest('tr')!
      const always = within(row).getByRole('switch', {
        name: text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.administrators.title'),
          column: text('shell.account.notifications.application'),
        }),
      })
      expect(always).toBeChecked()
      expect(always).toBeDisabled()
      expect(within(row).getByText(text('shell.account.notifications.alwaysOn'))).toBeVisible()
      expect(within(row).queryByRole('combobox')).not.toBeInTheDocument()
    })

    it('shows no administrators row when users is false', async () => {
      await openNotifications({ users: false })

      expect(
        await screen.findByRole('switch', {
          name: text('shell.account.notifications.controlName', {
            source: text('shell.account.notifications.task.title'),
            column: text('shell.account.notifications.application'),
          }),
        }),
      ).toBeVisible()
      expect(screen.queryByText(text('shell.account.notifications.administrators.title'))).not.toBeInTheDocument()
      expect(screen.queryByText(text('shell.account.notifications.alwaysOn'))).not.toBeInTheDocument()
    })

    it('shows Daily digest at only while a source is in the daily digest, and saves the hour at once', async () => {
      const bodies: unknown[] = []
      await openNotifications({ bodies })
      expect(screen.queryByText(text('shell.account.notifications.digestHour'))).not.toBeInTheDocument()

      await choose(
        text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.task.title'),
          column: text('shell.account.notifications.email'),
        }),
        text('shell.account.notifications.email.digest'),
      )

      const hour = await screen.findByRole('combobox', { name: text('shell.account.notifications.digestHour') })
      expect(hour).toHaveAccessibleDescription(expect.stringContaining(zone.replaceAll('_', ' ')))
      expect(screen.getByText('8:00 AM')).toBeVisible()
      await waitFor(() => expect(hour).toBeEnabled())

      await choose(text('shell.account.notifications.digestHour'), '6:00 AM')

      await waitFor(() => expect(bodies).toHaveLength(2))
      expect(bodies[1]).toMatchObject({ digestHour: 6, timeZone: zone })

      await waitFor(() =>
        expect(
          screen.getByRole('combobox', {
            name: text('shell.account.notifications.controlName', {
              source: text('shell.account.notifications.task.title'),
              column: text('shell.account.notifications.email'),
            }),
          }),
        ).toBeEnabled(),
      )
      await choose(
        text('shell.account.notifications.controlName', {
          source: text('shell.account.notifications.task.title'),
          column: text('shell.account.notifications.email'),
        }),
        text('shell.account.notifications.email.now'),
      )
      await waitFor(() =>
        expect(screen.queryByText(text('shell.account.notifications.digestHour'))).not.toBeInTheDocument(),
      )
    })

    it('shows an error and no table when the preferences cannot be loaded', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await openNotifications({ load: () => new Response(null, { status: 500 }) })

      expect(await screen.findByRole('alert')).toHaveTextContent(text('shell.account.notifications.loadFailed'))
      expect(screen.queryByRole('switch')).not.toBeInTheDocument()
      warn.mockRestore()
    })
  })
})
