import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { designTokensFor } from '../platform/designTokens'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import type { TenantConnectedApp, TenantOutsideClients } from '../platform/tenantOutsideClients'
import { isSortableHeader } from '../test/antd'
import { expectSmallTable } from '../test/smallTable'
import { text } from '../test/texts'
import { ConnectedAppsTab } from './ConnectedAppsTab'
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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

interface Server {
  /** The status of a PUT of the setting. */
  put: number
  stored: TenantOutsideClients
  /** The answers to the reads of the list, one for each read, the last one repeating. */
  apps: (() => Response)[]
  /** The status of a revoke. */
  revoke: number
}

const noApps = () => json({ items: [] })

/** Routes a request by its path and method. */
function stubServer(server: Partial<Server> = {}) {
  const { put = 204, stored = none, apps = [noApps], revoke = 204 } = server
  let reads = 0
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/tenant/connected-apps') {
      return apps[Math.min(reads++, apps.length - 1)]()
    }
    if (input.endsWith('/revoke')) {
      return new Response(null, { status: revoke })
    }
    return init?.method === 'PUT' ? new Response(null, { status: put }) : json(stored)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function puts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
}

function appReads(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([input]) => input === '/api/tenant/connected-apps')
}

const draftHelper: TenantConnectedApp = {
  clientId: 'claude/desktop',
  name: 'Draft helper',
  lastUsedAt: '2026-03-04T10:15:00Z',
  people: [{ userId: 'u1', displayName: 'Mai Tran', email: 'mai@example.test', consentedAt: '2026-03-01T08:00:00Z' }],
  updatedAt: '2026-03-01T08:00:00Z',
  updatedBy: { id: 'u1', name: 'Mai Tran' },
}

/** Opens the Revoke dialog of the row of `clientId`. */
async function openRevoke(user: ReturnType<typeof userEvent.setup>, clientId: string) {
  const row = (await screen.findByText(clientId)).closest('tr')!
  await user.click(within(row).getByRole('button', { name: text('shell.users.connectedApps.revoke') }))
  return screen.findByRole('dialog')
}

/** The Revoke… button of the row of `clientId`, which is an icon button named by its tooltip. */
async function revokeButton(clientId: string) {
  const row = (await screen.findByText(clientId)).closest('tr')!
  expect(within(row).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  return within(row).getByRole('button', { name: text('shell.users.connectedApps.revoke') })
}

const none: TenantOutsideClients = { outsideClients: 'none', allowedClients: [], clientDocumentDomains: [] }

/** Renders the tab from the page's answer: the setting it read, or `'failed'` for a read that failed. */
function renderTab(
  initial: TenantOutsideClients | 'failed',
  address = '/users',
  onSaved?: (stored: TenantOutsideClients) => void,
) {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <MemoryRouter initialEntries={[address]}>
          <ConnectedAppsTab
            initial={initial === 'failed' ? { kind: 'failed' } : { kind: 'ok', value: initial }}
            onSaved={onSaved}
          />
        </MemoryRouter>
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

/** Chooses Allow list and adds `clientId` to the list. */
async function allowClient(user: ReturnType<typeof userEvent.setup>, clientId: string) {
  await user.click(
    screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.allowList')) }),
  )
  await user.type(
    await screen.findByRole('combobox', { name: text('shell.users.connectedApps.clients') }),
    `${clientId}{Enter}`,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ConnectedAppsTab', () => {
  it('shows the stored mode, and the list of client ids only under Allow list', async () => {
    const user = userEvent.setup()
    renderTab({ outsideClients: 'allowList', allowedClients: ['claude'], clientDocumentDomains: [] })

    expect(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.allowList')) }),
    ).toBeChecked()
    expect(screen.getByText('claude')).toBeVisible()
    await user.click(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.none')) }),
    )
    expect(screen.queryByRole('combobox', { name: text('shell.users.connectedApps.clients') })).toBeNull()
  })

  it('draws the choice with a hidden label that still names it, no help, and the help of each option', () => {
    renderTab(none)

    const group = screen.getByRole('radiogroup', { name: text('shell.users.connectedApps.mode') })
    expect(group).not.toHaveAccessibleDescription()
    expect(screen.getByText(text('shell.users.connectedApps.mode'), { selector: 'label' })).toHaveStyle({
      position: 'absolute',
      width: '1px',
    })
    expect(screen.queryByText(text('shell.users.connectedApps.modeHelp'), { selector: 'label' })).toBeNull()
    const [all, allowList, noClients] = within(group).getAllByRole('radio')
    expect(all).toHaveAccessibleDescription(text('shell.users.connectedApps.allHelp'))
    expect(allowList).toHaveAccessibleDescription(text('shell.users.connectedApps.allowListHelp'))
    expect(noClients).toHaveAccessibleDescription(text('shell.users.connectedApps.noneHelp'))
  })

  it('puts the mode choice in an Outside MCP clients part with its line, and the apps in an Apps with consent part with its line', () => {
    renderTab(none)

    const mode = screen.getByRole('region', { name: text('shell.users.connectedApps.mode') })
    expect(screen.getByTestId('studio-section-connected-apps-mode')).toBe(mode)
    expect(within(mode).getByRole('heading', { level: 2, name: text('shell.users.connectedApps.mode') })).toBeVisible()
    expect(within(mode).getByText(text('shell.users.connectedApps.modeHelp'))).toBeVisible()

    const apps = screen.getByRole('region', { name: text('shell.users.connectedApps.apps') })
    expect(screen.getByTestId('connected-apps-list')).toBe(apps)
    expect(within(apps).getByText(text('shell.users.connectedApps.appsLine'))).toBeVisible()
  })

  it('keeps the apps list in a part with the test id connected-apps-list, under its heading', () => {
    renderTab(none)

    const list = screen.getByTestId('connected-apps-list')
    expect(within(list).getByRole('heading', { name: text('shell.users.connectedApps.apps') })).toBeVisible()
    expect(within(list).getByRole('table')).toBeVisible()
  })

  it('sends both values, then reads them again and shows what the server stored', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer({
      stored: {
        outsideClients: 'allowList',
        allowedClients: ['claude', 'stored-by-server'],
        clientDocumentDomains: [],
      },
    })
    const onSaved = vi.fn()
    renderTab(none, '/users', onSaved)

    await allowClient(user, 'claude')
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.saved'))).toBeVisible()
    expect(onSaved).toHaveBeenCalledExactlyOnceWith({
      outsideClients: 'allowList',
      allowedClients: ['claude', 'stored-by-server'],
      clientDocumentDomains: [],
    })
    expect(puts(fetchMock)).toHaveLength(1)
    const [input, init] = puts(fetchMock)[0]
    expect(input).toBe('/api/tenant/outside-clients')
    expect(JSON.parse(init?.body as string)).toEqual({
      outsideClients: 'allowList',
      allowedClients: ['claude'],
      clientDocumentDomains: [],
    })
    expect(fetchMock).toHaveBeenLastCalledWith('/api/tenant/outside-clients', expect.anything())
    expect(screen.getByText('claude')).toBeVisible()
    expect(screen.getByText('stored-by-server')).toBeVisible()
  })

  it('shows the trusted domains only under All and sends them with Save', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer()
    renderTab({ outsideClients: 'all', allowedClients: [], clientDocumentDomains: ['apps.example.com'] })

    const domains = screen.getByRole('combobox', { name: text('shell.users.connectedApps.domains') })
    expect(screen.getByText('apps.example.com')).toBeVisible()
    await user.type(domains, 'docs.example.org{Enter}')
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.saved'))).toBeVisible()
    expect(JSON.parse(puts(fetchMock)[0][1]?.body as string)).toEqual({
      outsideClients: 'all',
      allowedClients: [],
      clientDocumentDomains: ['apps.example.com', 'docs.example.org'],
    })
    await user.click(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.none')) }),
    )
    expect(screen.queryByRole('combobox', { name: text('shell.users.connectedApps.domains') })).toBeNull()
  })

  it('sends the list under every mode', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer({
      stored: { outsideClients: 'none', allowedClients: ['claude'], clientDocumentDomains: [] },
    })
    renderTab({ outsideClients: 'allowList', allowedClients: ['claude'], clientDocumentDomains: [] })

    await user.click(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.none')) }),
    )
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.saved'))).toBeVisible()
    expect(JSON.parse(puts(fetchMock)[0][1]?.body as string)).toEqual({
      outsideClients: 'none',
      allowedClients: ['claude'],
      clientDocumentDomains: [],
    })
  })

  it('shows the not-saved text and keeps the chosen mode and the edited ids when the save answers 500', async () => {
    const user = userEvent.setup()
    stubServer({ put: 500 })
    renderTab(none)

    await allowClient(user, 'claude')
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    const notice = await screen.findByTestId('connected-apps-notice')
    expect(notice).toHaveTextContent(text('shell.users.connectedApps.saveFailed'))
    expect(
      notice.compareDocumentPosition(
        screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.allowList')) }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.allowList')) }),
    ).toBeChecked()
    expect(screen.getByText('claude')).toBeVisible()
  })

  it('says that the change is stored but not applied when the save answers 502', async () => {
    const user = userEvent.setup()
    stubServer({ put: 502 })
    renderTab(none)

    await allowClient(user, 'claude')
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.notApplied'))).toBeVisible()
    expect(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.allowList')) }),
    ).toBeChecked()
    expect(screen.getByText('claude')).toBeVisible()
  })

  it('shows the not-saved text when the request throws', async () => {
    const user = userEvent.setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network')
      }),
    )
    renderTab(none)

    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.saveFailed'))).toBeVisible()
    expect(warn).toHaveBeenCalled()
  })

  it('lists each client with its name, client ID, people and last use, and a client with no name shows the em dash', async () => {
    stubServer({
      apps: [
        () =>
          json({
            items: [draftHelper, { ...draftHelper, clientId: 'unnamed', name: null, lastUsedAt: null, people: [] }],
          }),
      ],
    })
    renderTab(none)

    const row = (await screen.findByText('claude/desktop')).closest('tr')!
    expect(within(row).getByText('Draft helper')).toBeVisible()
    // Mai Tran is in People, and again in Updated by.
    expect(within(row).getAllByText('Mai Tran')).toHaveLength(2)
    expect(within(row).getByText('mai@example.test')).toBeVisible()
    expect(within(row).getByText(new Date('2026-03-04T10:15:00Z').toLocaleString('en'))).toBeVisible()
    const unnamed = screen.getByText('unnamed').closest('tr')!
    expect(within(unnamed).getAllByText('—')).toHaveLength(2)
  })

  it('ends with Updated and Updated by before the row actions, with no sorter', async () => {
    stubServer({ apps: [() => json({ items: [draftHelper] })] })
    renderTab(none)

    const row = (await screen.findByText('claude/desktop')).closest('tr')!
    const region = screen.getByRole('region', { name: text('shell.users.connectedApps.apps') })
    const headers = within(region).getAllByRole('columnheader')
    const names = headers.map((header) => header.textContent)
    const updated = names.indexOf(text('shell.table.updated'))
    expect(names.slice(updated - 1)).toEqual([
      text('shell.users.connectedApps.lastUsedAt'),
      text('shell.table.updated'),
      text('shell.table.updatedBy'),
      text('shell.table.rowActions'),
    ])
    expect(headers.filter(isSortableHeader)).toHaveLength(0)
    expect(row.cells[updated].querySelector('time')?.getAttribute('datetime')).toBe(draftHelper.updatedAt)
    expect(row.cells[updated + 1]).toHaveTextContent('Mai Tran')
  })

  it('shows Apps with consent as a part under a rule, with a level-two heading and a small table', async () => {
    stubServer({ apps: [() => json({ items: [draftHelper] })] })
    renderTab(none)

    const region = await screen.findByRole('region', { name: text('shell.users.connectedApps.apps') })
    expect(
      within(region).getByRole('heading', { level: 2, name: text('shell.users.connectedApps.apps') }),
    ).toBeVisible()
    expect(screen.getAllByRole('separator')).toHaveLength(1)
    expect(region.previousElementSibling).toHaveAttribute('role', 'separator')
    expectSmallTable(region)
  })

  it('says that no app has consent when the list is empty', async () => {
    stubServer()
    renderTab(none)

    expect(await screen.findByText(text('shell.users.connectedApps.empty'))).toBeVisible()
  })

  it('draws Revoke… as the disconnect icon in dangerText, with no Actions menu', async () => {
    stubServer({ apps: [() => json({ items: [draftHelper] }), noApps] })
    renderTab(none)

    const revoke = await revokeButton('claude/desktop')

    expect(revoke.querySelector('.anticon-disconnect')).not.toBeNull()
    expect(revoke).toHaveStyle({ color: designTokensFor('light').colour.dangerText })
  })

  it('finishes the Revoke dialog in a solid red Revoke', async () => {
    const user = userEvent.setup()
    stubServer({ apps: [() => json({ items: [draftHelper] }), noApps] })
    renderTab(none)

    const dialog = await openRevoke(user, 'claude/desktop')

    expect(within(dialog).getByRole('button', { name: text('shell.users.connectedApps.revokeOk') })).toHaveStyle({
      background: designTokensFor('light').colour.danger,
    })
  })

  it('names the client in the confirmation, posts the revoke to its encoded path and loads the list again', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer({ apps: [() => json({ items: [draftHelper] }), noApps] })
    renderTab(none)

    const dialog = await openRevoke(user, 'claude/desktop')
    expect(within(dialog).getByText('Draft helper')).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.connectedApps.revokeOk') }))

    await waitFor(() => expect(screen.queryByText('claude/desktop')).toBeNull())
    const revokes = fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/revoke'))
    expect(revokes).toHaveLength(1)
    expect(revokes[0][0]).toBe('/api/tenant/connected-apps/claude%2Fdesktop/revoke')
    expect(revokes[0][1]?.method).toBe('POST')
    expect(appReads(fetchMock)).toHaveLength(2)
  })

  it('names a client with no name by its client ID in the confirmation', async () => {
    const user = userEvent.setup()
    stubServer({ apps: [() => json({ items: [{ ...draftHelper, name: null }] })] })
    renderTab(none)

    const dialog = await openRevoke(user, 'claude/desktop')

    expect(within(dialog).getByText('claude/desktop')).toBeVisible()
  })

  it('shows the not-revoked text and keeps the row when the revoke answers 500', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer({ apps: [() => json({ items: [draftHelper] })], revoke: 500 })
    renderTab(none)

    const dialog = await openRevoke(user, 'claude/desktop')
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.connectedApps.revokeOk') }))

    expect(await screen.findByText(text('shell.users.connectedApps.revokeFailed'))).toBeVisible()
    expect(screen.getByText('claude/desktop')).toBeVisible()
    expect(appReads(fetchMock)).toHaveLength(1)
  })

  it('says that the revoke is not finished and keeps the row when the revoke answers 502', async () => {
    const user = userEvent.setup()
    stubServer({ apps: [() => json({ items: [draftHelper] })], revoke: 502 })
    renderTab(none)

    const dialog = await openRevoke(user, 'claude/desktop')
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.connectedApps.revokeOk') }))

    expect(await screen.findByText(text('shell.users.connectedApps.revokeNotFinished'))).toBeVisible()
    expect(screen.getByText('claude/desktop')).toBeVisible()
  })

  it('shows the not-revoked text when the revoke request throws', async () => {
    const user = userEvent.setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input === '/api/tenant/connected-apps') {
          return json({ items: [draftHelper] })
        }
        throw new TypeError('network')
      }),
    )
    renderTab(none)

    const dialog = await openRevoke(user, 'claude/desktop')
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.connectedApps.revokeOk') }))

    expect(await screen.findByText(text('shell.users.connectedApps.revokeFailed'))).toBeVisible()
    expect(warn).toHaveBeenCalled()
  })

  it('shows the load-failed text when the list answers 502, and the switch still saves', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer({ apps: [() => new Response(null, { status: 502 })] })
    renderTab(none)

    expect(await screen.findByText(text('shell.users.connectedApps.loadFailed'))).toBeVisible()
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.saved'))).toBeVisible()
    expect(puts(fetchMock)).toHaveLength(1)
  })

  it('reads the apps with consent on mount and not the outside clients setting', async () => {
    const fetchMock = stubServer({ stored: { ...none, outsideClients: 'all' } })
    renderTab(none)

    await vi.waitFor(() => expect(appReads(fetchMock)).toHaveLength(1))
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/tenant/outside-clients')).toHaveLength(0)
    expect(
      screen.getByRole('radio', { name: (name) => name.startsWith(text('shell.users.connectedApps.none')) }),
    ).toBeChecked()
  })

  it('shows the load error in place of the choice for a failed answer, and still lists the apps with consent', async () => {
    const fetchMock = stubServer({ apps: [() => json({ items: [draftHelper] })] })
    renderTab('failed')

    const mode = screen.getByRole('region', { name: text('shell.users.connectedApps.mode') })
    expect(within(mode).getByText(text('shell.users.connectedApps.modeHelp'))).toBeVisible()
    expect(within(mode).getByTestId('connected-apps-mode-load-failed')).toHaveTextContent(
      text('shell.users.connectedApps.modeLoadFailed'),
    )
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.users.connectedApps.save') })).toBeNull()
    expect(await screen.findByText('claude/desktop')).toBeVisible()
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/tenant/outside-clients')).toHaveLength(0)
  })

  it('keeps the edited values when the read after a save fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/tenant/connected-apps') {
        return noApps()
      }
      return init?.method === 'PUT' ? new Response(null, { status: 204 }) : new Response(null, { status: 500 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderTab(none)

    await allowClient(user, 'claude')
    await user.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))

    expect(await screen.findByText(text('shell.users.connectedApps.saved'))).toBeVisible()
    expect(screen.getByText('claude')).toBeVisible()
    expect(screen.queryByTestId('connected-apps-mode-load-failed')).toBeNull()
  })
})
