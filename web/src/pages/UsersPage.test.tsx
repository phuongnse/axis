import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import type { UserList, UserRoles } from '../platform/users'
import { ShellSidebarContext } from '../platform/shellSidebarContext'
import { TextProvider } from '../platform/TextProvider'
import {
  chooseRowAction,
  datePicker,
  formItems,
  hasFieldError,
  isRequiredLabel,
  isVerticalForm,
  openDropdown,
  optionTexts,
} from '../test/antd'
import { expectTitleAloneInBand } from '../test/pageBand'
import { expectNothingHappened } from '../test/nothingHappened'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { escapeRegExp } from '../test/textPattern'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { UsersPage } from './UsersPage'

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

const users: UserList = {
  page: 1,
  pageSize: 20,
  totalCount: 45,
  items: [
    {
      id: 'u1',
      displayName: 'Ann Invited',
      email: 'ann@axis.local',
      provider: null,
      status: 'invited',
      lastSignedInAt: null,
      updatedAt: '2026-10-20T08:00:00Z',
      updatedBy: { id: 'a1', name: 'Root Administrator' },
    },
    {
      id: 'u2',
      displayName: 'Bob Active',
      email: 'bob@axis.local',
      provider: 'google',
      status: 'active',
      lastSignedInAt: '2026-10-28T09:00:00Z',
      updatedAt: '2026-10-21T08:00:00Z',
      updatedBy: { id: 'tenant create', name: null },
    },
    {
      id: 'u3',
      displayName: 'Cid Disabled',
      email: 'cid@axis.local',
      provider: null,
      status: 'disabled',
      lastSignedInAt: '2026-10-27T09:00:00Z',
      updatedAt: null,
      updatedBy: null,
    },
  ],
}

const applicationId = '5b0d1f52-8d0e-4a47-9c1b-2f7e5a9d4c01'

const roles: UserRoles = {
  displayName: 'Admin',
  email: 'admin@axis.local',
  given: [
    { applicationId, role: 'buyer', declared: true },
    { applicationId, role: 'dropped', declared: false },
  ],
  applications: [{ id: applicationId, name: 'Purchasing', roles: ['approver', 'buyer'] }],
  platformRoles: ['author', 'publisher', 'developer', 'operator', 'administrator'],
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const outsideClientsPath = '/api/tenant/outside-clients'
const applicationPackagesPath = '/api/tenant/application-packages'
const aiAuthoringPath = '/api/tenant/ai-authoring'
const hostsPath = '/api/tenant/hosts'
const packageRunnersPath = '/api/tenant/package-runners'
const usagePath = '/api/tenant/usage'

/** The six routes the page reads, once each. */
const tenantPaths = [
  usagePath,
  hostsPath,
  aiAuthoringPath,
  applicationPackagesPath,
  packageRunnersPath,
  outsideClientsPath,
]

/** What each of the six routes answers when it is `200`. */
const tenantAnswers: Record<string, () => Response> = {
  [usagePath]: () => json({ quotas: { users: { limit: 5, used: 2 } }, subscription: null, days: [] }),
  [hostsPath]: () => json({ items: [] }),
  [aiAuthoringPath]: () => json({ on: true }),
  [applicationPackagesPath]: () => json({ on: false }),
  [packageRunnersPath]: () => json({ items: [] }),
  [outsideClientsPath]: () => json({ outsideClients: 'none', allowedClients: [], clientDocumentDomains: [] }),
}

/**
 * Stubs `fetch` for the users page: the list answers `list`, `/api/me` the administrator, the apps with consent none, and each
 * tenant route its answer in `tenant`, or `404` when `tenant` has none.
 */
function stubTenantRoutes(tenant: Record<string, () => Response>, list: () => Response = () => json(users)) {
  const fetchMock = vi.fn(async (input: string) => {
    if (input === '/api/me') {
      return json(administrator)
    }
    if (input === '/api/tenant/connected-apps') {
      return json({ items: [] })
    }
    if (input.startsWith('/api/tenant/')) {
      return tenant[input]?.() ?? new Response(null, { status: 404 })
    }
    return list()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** The requests that went to `path` with no body to write, whatever their query. */
function readsOf(fetchMock: { mock: { calls: unknown[][] } }, path: string) {
  return calledPaths(fetchMock, path).filter(([, init]) => (init as RequestInit | undefined)?.method === undefined)
}

/** The requests that went to `path`, whatever their query. */
function calledPaths(fetchMock: { mock: { calls: unknown[][] } }, path: string) {
  return fetchMock.mock.calls.filter(([input]) => String(input).split('?')[0] === path)
}

/** Stubs `fetch`. `/api/me` answers `me`, the administrator unless a test says otherwise. */
function stubServer(answer: (input: string, init?: RequestInit) => Response, me: object = administrator) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) =>
    input === '/api/tenant/usage' ||
    input === hostsPath ||
    input === outsideClientsPath ||
    input === applicationPackagesPath ||
    input === aiAuthoringPath ||
    input === packageRunnersPath
      ? new Response(null, { status: 404 })
      : input === '/api/me'
        ? json(me)
        : answer(input, init),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const administrator = {
  id: 'me',
  displayName: 'Admin',
  roles: [],
  studio: false,
  studioPublisher: false,
  studioCreate: false,
  studioPreviewHost: null,
  studioTest: false,
  studioAi: false,
  studioDeveloper: false,
  console: false,
  users: true,
}

/** Answers the current user, the list and the roles by their address, and a POST with `status`. */
function stubInvitations(status = 201) {
  return stubServer((input, init) => {
    if (init?.method === 'POST') {
      return status === 201 ? json({ id: 'u9' }, 201) : new Response(null, { status })
    }
    if (input === '/api/me') {
      return json(administrator)
    }
    return isList(input) ? json(users) : json(roles)
  })
}

/** Whether the address is the list route, with or without a query. Another route under /api/users has a path after it. */
function isList(input: string) {
  return /^\/api\/users(\?|$)/.test(input)
}

/** Chooses the command of a row, which is an icon button named by its tooltip. */
async function chooseCommand(row: HTMLElement, name: string) {
  await chooseRowAction(row, name)
}

function posts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
}

/** The label of a form field, with the `*` that marks a required field left out, as the form draws it. */
const requiredLabel = (label: string) => new RegExp(`^${escapeRegExp(label)}\\*?$`)

/** Opens the invite form, fills it and asks to invite, which opens the confirmation. */
async function fillInvitation(vietnamese = false) {
  renderPage('/users', vietnamese)
  const words: Record<string, string> = vietnamese ? platformVietnamese : platformEnglish
  await userEvent.click(await screen.findByRole('button', { name: words['shell.users.invite'] }))
  const form = await confirmation(words['shell.users.invite.title'])
  await userEvent.type(within(form).getByLabelText(requiredLabel(words['shell.users.invite.email'])), 'new@axis.local')
  await userEvent.type(
    within(form).getByLabelText(requiredLabel(words['shell.users.invite.displayName'])),
    'New Person',
  )
  return form
}

/** The confirmation dialog with this title. Another dialog may be open, so the role alone does not find it. */
async function confirmation(title: string) {
  return (await screen.findByText(title)).closest<HTMLElement>('[role="dialog"]')!
}

function requested(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.map(([input]) => input)
}

function LocationProbe() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname + search}</output>
}

/** The element the page's sidebar draws into, as the shell gives it. */
let sidebarTarget: HTMLElement | null = null

/** The sidebar's entries, in order, or nothing when the page claimed no sidebar. */
function sidebarLinks() {
  return within(sidebarTarget!).queryAllByRole('link')
}

function renderPage(initialEntry = '/users', vietnamese = false) {
  const current: Platform = vietnamese
    ? { ...platform, current: { locale: 'vi', texts: platformVietnamese } }
    : platform
  sidebarTarget = document.body.appendChild(document.createElement('div'))
  render(
    <PlatformContext.Provider value={current}>
      <TextProvider
        catalogs={[{ texts: vietnamese ? platformVietnamese : platformEnglish, fallbackTexts: platformEnglish }]}
        development={false}
      >
        <ShellSidebarContext.Provider value={{ target: sidebarTarget, collapsed: false, claim: () => () => {} }}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <UsersPage />
            <LocationProbe />
          </MemoryRouter>
        </ShellSidebarContext.Provider>
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

/** Opens a view of the page through its link in the sidebar. */
async function openView(name: string) {
  await userEvent.click(await within(sidebarTarget!).findByRole('link', { name }))
}

afterEach(() => {
  sidebarTarget?.remove()
  sidebarTarget = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('UsersPage', () => {
  it('holds the title alone in the band', async () => {
    stubServer(() => json(users))
    renderPage()

    await screen.findByText('Ann Invited')

    expectTitleAloneInBand(text('shell.users.people'))
  })

  it('shows the columns and a row of each kind', async () => {
    stubServer(() => json(users))
    renderPage()

    const row = (await screen.findByText('Ann Invited')).closest('tr')!
    expect(screen.getAllByText(text('shell.users.people')).length).toBeGreaterThan(0)
    for (const title of [
      text('shell.users.displayName'),
      text('shell.users.email'),
      text('shell.users.signIn'),
      text('shell.users.status'),
      text('shell.users.lastSignedInAt'),
      text('shell.table.updated'),
      text('shell.table.updatedBy'),
    ]) {
      expect(screen.getByRole('columnheader', { name: title })).toBeVisible()
    }
    expect(within(row).getByText('ann@axis.local')).toBeVisible()
    expect(within(row).getByText(text('shell.users.account'))).toBeVisible()
    expect(within(row).getByText(text('shell.users.status.invited'))).toBeVisible()
    expect(within(row).getByText(text('shell.users.status.invited')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'attention',
    )
    expect(within(row).getByText('—')).toBeVisible()
    const other = screen.getByText('Bob Active').closest('tr')!
    expect(within(other).getByText('google')).toBeVisible()
    expect(within(other).getByText(text('shell.users.status.active'))).toBeVisible()
    expect(within(other).getByText(text('shell.users.status.active')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'neutral',
    )
    const disabled = screen.getByText('Cid Disabled').closest('tr')!
    expect(within(disabled).getByText(text('shell.users.status.disabled')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'muted',
    )
  })

  it('lists only the views the tenant has in the sidebar, in order, and marks People', async () => {
    stubTenantRoutes({ ...tenantAnswers, [hostsPath]: () => new Response(null, { status: 403 }) })
    renderPage()

    await screen.findByText('Ann Invited')
    await vi.waitFor(() => expect(sidebarLinks().map((link) => link.textContent)).toHaveLength(4))
    expect(sidebarLinks().map((link) => link.textContent)).toEqual([
      text('shell.users.people'),
      text('shell.users.usage.title'),
      text('shell.users.nav.aiAndPackages'),
      text('shell.users.connectedApps.title'),
    ])
    expect(sidebarLinks().map((link) => link.getAttribute('href'))).toEqual([
      '/users',
      '/users?section=usage',
      '/users?section=ai-and-packages',
      '/users?section=connected-apps',
    ])
    expect(within(sidebarTarget!).getByRole('link', { name: text('shell.users.people') })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(sidebarTarget!).queryByRole('link', { name: text('shell.users.hosts.title') })).toBeNull()
  })

  it('names the usage view for the plan when the tenant has a subscription', async () => {
    stubTenantRoutes({
      ...tenantAnswers,
      [usagePath]: () =>
        json({
          quotas: { users: { limit: 5, used: 2 } },
          subscription: { planName: { en: 'Team' }, state: 'active', nextAt: '2027-01-01T00:00:00Z' },
          days: [],
        }),
    })
    renderPage()

    expect(
      await within(sidebarTarget!).findByRole('link', { name: text('shell.users.usage.titleWithPlan') }),
    ).toBeVisible()
  })

  it('shows the Users quota strip above the People table, with the plan linking to the Plan and usage view', async () => {
    stubTenantRoutes({
      ...tenantAnswers,
      [usagePath]: () =>
        json({
          quotas: { users: { limit: 5, used: 2 } },
          subscription: { planName: { en: 'Team' }, state: 'active', nextAt: '2027-01-01T00:00:00Z' },
          days: [],
        }),
    })
    renderPage()

    const strip = await screen.findByTestId('users-quota-strip')
    const table = screen.getByTestId('users-people')
    expect(strip.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(strip).getByText(text('shell.users.quota.usedOfLimit', { used: 2, limit: 5 }))).toBeVisible()
    expect(within(strip).getByRole('link', { name: 'Team' })).toHaveAttribute('href', '/users?section=usage')
    expect(within(strip).getByText(text('shell.users.usage.plan'))).toBeVisible()
  })

  it('shows no Plan term without a subscription, and links the Users value to the Plan and usage view', async () => {
    stubTenantRoutes(tenantAnswers)
    renderPage()

    const strip = await screen.findByTestId('users-quota-strip')
    expect(within(strip).queryByText(text('shell.users.usage.plan'))).toBeNull()
    expect(
      within(strip).getByRole('link', { name: text('shell.users.quota.usedOfLimit', { used: 2, limit: 5 }) }),
    ).toHaveAttribute('href', '/users?section=usage')
  })

  it('shows the Users amount with (No limit) for a users quota with no limit', async () => {
    stubTenantRoutes({
      ...tenantAnswers,
      [usagePath]: () => json({ quotas: { users: { limit: null, used: 2 } }, subscription: null, days: [] }),
    })
    renderPage()

    const strip = await screen.findByTestId('users-quota-strip')
    expect(
      within(strip).getByRole('link', { name: text('shell.users.quota.usedUnlimited', { used: 2 }) }),
    ).toBeVisible()
  })

  it.each([
    [
      'the users quota is not counted',
      () => json({ quotas: { users: { limit: 5, used: null } }, subscription: null, days: [] }),
      5,
    ],
    ['the usage route answers 403', () => new Response(null, { status: 403 }), 4],
  ])('shows no Users quota strip when %s', async (_reason, usage, links) => {
    stubTenantRoutes({ ...tenantAnswers, [usagePath]: usage })
    renderPage()

    expect(await screen.findByTestId('users-people')).toBeVisible()
    await vi.waitFor(() => expect(sidebarLinks()).toHaveLength(links))
    expect(screen.queryByTestId('users-quota-strip')).toBeNull()
  })

  it('shows no sidebar when only People is available, and no tenant link when every route refuses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // Running every timer never ends while EventTime ticks, so the rows here have no Updated time.
    const untouched = { ...users, items: users.items.map((item) => ({ ...item, updatedAt: null, updatedBy: null })) }
    const fetchMock = stubTenantRoutes(
      {
        ...Object.fromEntries(tenantPaths.map((path) => [path, () => new Response(null, { status: 403 })])),
      },
      () => json(untouched),
    )
    renderPage()

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(outsideClientsPath, expect.anything()))
    await expectNothingHappened(() => {
      expect(sidebarLinks()).toEqual([])
      expect(screen.queryByRole('region')).toBeNull()
    })
  })

  it('shows the Connected apps view with the saved mode when the outside clients route answers 200', async () => {
    stubTenantRoutes({
      ...tenantAnswers,
      [outsideClientsPath]: () =>
        json({ outsideClients: 'allowList', allowedClients: ['claude'], clientDocumentDomains: [] }),
    })
    renderPage()

    await openView(text('shell.users.connectedApps.title'))

    expect(await screen.findByTestId('connected-apps')).toBeVisible()
    expect(screen.getByTestId('location')).toHaveTextContent('/users?section=connected-apps')
    expectTitleAloneInBand(text('shell.users.connectedApps.title'))
    expect(
      screen.getByRole('radio', { name: new RegExp(`^${text('shell.users.connectedApps.allowList')}`) }),
    ).toBeChecked()
    expect(screen.getByText('claude')).toBeVisible()
    expect(screen.queryByText('Ann Invited')).toBeNull()
  })

  it('keeps a mode saved in Connected apps after the administrator opens People and comes back', async () => {
    let stored = { outsideClients: 'none', allowedClients: [] as string[], clientDocumentDomains: [] as string[] }
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/me') {
        return json(administrator)
      }
      if (input === '/api/tenant/connected-apps') {
        return json({ items: [] })
      }
      if (input === outsideClientsPath) {
        if (init?.method === 'PUT') {
          stored = JSON.parse(init.body as string) as typeof stored
          return new Response(null, { status: 204 })
        }
        return json(stored)
      }
      if (input.startsWith('/api/tenant/')) {
        return tenantAnswers[input]?.() ?? new Response(null, { status: 404 })
      }
      return json(users)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage('/users?section=connected-apps')

    await userEvent.click(
      await screen.findByRole('radio', { name: new RegExp(`^${text('shell.users.connectedApps.allowList')}`) }),
    )
    await userEvent.click(screen.getByRole('button', { name: text('shell.users.connectedApps.save') }))
    await screen.findByTestId('connected-apps-notice')
    const reads = () => readsOf(fetchMock, outsideClientsPath)
    const readsBefore = reads().length

    await openView(text('shell.users.people'))
    expect(await screen.findByText('Ann Invited')).toBeVisible()
    await openView(text('shell.users.connectedApps.title'))

    expect(
      await screen.findByRole('radio', { name: new RegExp(`^${text('shell.users.connectedApps.allowList')}`) }),
    ).toBeChecked()
    expect(reads()).toHaveLength(readsBefore)
  })

  it('shows the Connected apps view with its load error when the outside clients route answers 500', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubTenantRoutes({ ...tenantAnswers, [outsideClientsPath]: () => new Response(null, { status: 500 }) })
    renderPage()

    await openView(text('shell.users.connectedApps.title'))
    expect(await screen.findByTestId('connected-apps-mode-load-failed')).toHaveTextContent(
      text('shell.users.connectedApps.modeLoadFailed'),
    )
    expect(screen.getByRole('region', { name: text('shell.users.connectedApps.apps') })).toBeVisible()
  })

  it('keeps its entry for a route that answers 500 and shows the section load error in the view', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubTenantRoutes({ ...tenantAnswers, [hostsPath]: () => new Response(null, { status: 500 }) })
    renderPage()

    await openView(text('shell.users.hosts.title'))

    const hosts = await screen.findByRole('region', { name: text('shell.users.hosts.sectionTitle') })
    expect(within(hosts).getByTestId('tenant-hosts-load-failed')).toHaveTextContent(
      text('shell.users.hosts.loadFailed'),
    )
    expectTitleAloneInBand(text('shell.users.hosts.title'))
  })

  it('requests each of the six tenant routes once, also after the people are loaded again and views change', async () => {
    const fetchMock = stubTenantRoutes(tenantAnswers)
    renderPage()

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    await vi.waitFor(() => expect(sidebarLinks()).toHaveLength(5))

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.refresh') }))
    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toEqual(['/api/users', '/api/users']))
    await openView(text('shell.users.hosts.title'))
    await screen.findByRole('region', { name: text('shell.users.hosts.sectionTitle') })
    await openView(text('shell.users.people'))
    await screen.findByText('Ann Invited')

    for (const path of tenantPaths) {
      expect(calledPaths(fetchMock, path), path).toHaveLength(1)
    }
  })

  it.each([403, 404])('asks no tenant route after the people answer %i', async (status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubTenantRoutes(tenantAnswers, () => new Response(null, { status }))
    renderPage()

    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toEqual(['/api/users']))

    await expectNothingHappened(() => {
      expect(requested(fetchMock).filter((input) => input.startsWith('/api/tenant/'))).toEqual([])
      expect(sidebarLinks()).toEqual([])
    })
  })

  it('asks no tenant route when it opens on a view and the people answer 403, and shows People instead', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubTenantRoutes(tenantAnswers, () => new Response(null, { status: 403 }))
    renderPage('/users?section=usage')

    expect(await screen.findByTestId('users-forbidden')).toBeVisible()
    await vi.waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/users$/))
    await expectNothingHappened(() => {
      expect(requested(fetchMock).filter((input) => input.startsWith('/api/tenant/'))).toEqual([])
    })
  })

  it('replaces an address that names an unavailable view with /users and shows the people table', async () => {
    stubTenantRoutes({ ...tenantAnswers, [hostsPath]: () => new Response(null, { status: 403 }) })
    renderPage('/users?section=hosts')

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    await vi.waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/users$/))
  })

  it('replaces an address that names no view with /users', async () => {
    stubTenantRoutes(tenantAnswers)
    renderPage('/users?section=nothing')

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    await vi.waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/users$/))
  })

  it('replaces ?section=export with /users when the current user has no tenant export,', async () => {
    stubTenantRoutes(tenantAnswers)
    renderPage('/users?section=export')

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    await vi.waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/users$/))
  })

  it('opens the Export data view for a current user with tenant exports, with the band holding its title alone', async () => {
    const fetchMock = stubTenantRoutes(tenantAnswers)
    fetchMock.mockImplementation(async (input: string) => {
      if (input === '/api/me') {
        return json({ ...administrator, tenantExports: true })
      }
      if (input === '/api/tenant/connected-apps') {
        return json({ items: [] })
      }
      if (input.startsWith('/api/tenant/')) {
        return tenantAnswers[input]?.() ?? new Response(null, { status: 404 })
      }
      return json(users)
    })
    renderPage('/users?section=export')

    expect(await screen.findByRole('region', { name: text('shell.users.export.sectionTitle') })).toBeVisible()
    expectTitleAloneInBand(text('shell.users.export.title'))
    expect(screen.getByTestId('location')).toHaveTextContent('/users?section=export')
    expect(screen.queryByText('Ann Invited')).toBeNull()
  })

  it('shows no table request and no table address change in a view other than People', async () => {
    const fetchMock = stubTenantRoutes(tenantAnswers)
    renderPage('/users?section=usage')

    expect(await screen.findByRole('region', { name: text('shell.users.usage.quotasTitle') })).toBeVisible()
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/users\?section=usage$/)
    // The page asked `/api/users` once for access, and the People view never mounted.
    expect(requested(fetchMock).filter(isList)).toEqual(['/api/users'])
  })

  it('shows Daily usage and Quotas in the Usage view, with a rule between them', async () => {
    stubTenantRoutes(tenantAnswers)
    renderPage('/users?section=usage')

    for (const name of [text('shell.users.usage.quotasTitle'), text('shell.users.usage.days.title')]) {
      const region = await screen.findByRole('region', { name })
      expect(within(region).getByRole('heading', { level: 2, name })).toBeVisible()
    }
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('shows AI authoring, Application packages and Package runners as the parts of AI and packages, with a rule between each', async () => {
    stubTenantRoutes(tenantAnswers)
    renderPage('/users?section=ai-and-packages')

    for (const name of [
      text('shell.users.aiAuthoring.title'),
      text('shell.users.applicationPackages.title'),
      text('shell.users.packageRunners.title'),
    ]) {
      const region = await screen.findByRole('region', { name })
      expect(within(region).getByRole('heading', { level: 2, name })).toBeVisible()
    }
    expectTitleAloneInBand(text('shell.users.nav.aiAndPackages'))
    expect(screen.getAllByRole('separator')).toHaveLength(2)
  })

  it('mounts only the available parts of AI and packages', async () => {
    stubTenantRoutes({
      ...tenantAnswers,
      [applicationPackagesPath]: () => new Response(null, { status: 403 }),
      [packageRunnersPath]: () => new Response(null, { status: 404 }),
    })
    renderPage('/users?section=ai-and-packages')

    await screen.findByRole('region', { name: text('shell.users.aiAuthoring.title') })
    expect(screen.queryByRole('region', { name: text('shell.users.applicationPackages.title') })).toBeNull()
    expect(screen.queryByRole('region', { name: text('shell.users.packageRunners.title') })).toBeNull()
    expect(screen.queryAllByRole('separator')).toHaveLength(0)
  })

  it('never requests the tenant model key route and shows no Model key region in AI and packages', async () => {
    const fetchMock = stubTenantRoutes({
      ...tenantAnswers,
      '/api/tenant/model-key': () => json({ set: true, ending: '7890' }),
    })
    renderPage('/users?section=ai-and-packages')

    await screen.findByRole('region', { name: text('shell.users.packageRunners.title') })
    expect(calledPaths(fetchMock, '/api/tenant/model-key')).toHaveLength(0)
    expect(screen.queryByRole('region', { name: /model key/i })).toBeNull()
  })

  it('keeps a change saved in Hosts when the administrator leaves the view and comes back', async () => {
    let hosts: object[] = []
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/me') {
        return json(administrator)
      }
      if (input === '/api/tenant/connected-apps') {
        return json({ items: [] })
      }
      if (input === hostsPath) {
        if (init?.method === 'POST') {
          hosts = [{ host: 'apps.example.com', state: 'pending', expiresAt: '2026-12-01T10:00:00Z' }]
          return json(
            {
              host: 'apps.example.com',
              token: 'token',
              state: 'pending',
              expiresAt: '2026-12-01T10:00:00Z',
              txt: { name: '_axis-challenge.apps.example.com', value: 'axis-verify=abc' },
              cname: { name: 'apps.example.com', target: 'cell.axis.example' },
            },
            201,
          )
        }
        return json({ items: hosts })
      }
      if (input.startsWith('/api/tenant/')) {
        return tenantAnswers[input]?.() ?? new Response(null, { status: 404 })
      }
      return json(users)
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage('/users?section=hosts')

    await screen.findByRole('region', { name: text('shell.users.hosts.sectionTitle') })
    await userEvent.click(screen.getByRole('button', { name: text('shell.users.hosts.addHost') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.hosts.addHostTitle') })
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: text('shell.users.hosts.addHostField') }),
      'apps.example.com',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.hosts.addHostOk') }))
    await screen.findByTestId('tenant-hosts-records')
    await vi.waitFor(() => expect(calledPaths(fetchMock, hostsPath)).toHaveLength(3))
    const readsBefore = readsOf(fetchMock, hostsPath).length

    await openView(text('shell.users.people'))
    await screen.findByText('Ann Invited')
    await openView(text('shell.users.hosts.title'))

    expect(await screen.findByText('apps.example.com')).toBeVisible()
    expect(readsOf(fetchMock, hostsPath)).toHaveLength(readsBefore)
  })

  it('searches from page 1 and pages from the server', async () => {
    const fetchMock = stubServer(() => json(users))
    renderPage()
    await screen.findByText('Ann Invited')
    expect(requested(fetchMock).filter(isList)).toEqual(['/api/users'])

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'ann{Enter}')
    await vi.waitFor(() => expect(requested(fetchMock)).toContain('/api/users?search=ann'))

    await userEvent.click(await screen.findByTitle('2'))
    await vi.waitFor(() => expect(requested(fetchMock)).toContain('/api/users?search=ann&page=2'))
  })

  it('keeps a search typed in the Search box in the address and asks the server for it', async () => {
    const ann: UserList = { page: 1, pageSize: 20, totalCount: 1, items: [users.items[0]] }
    const fetchMock = stubServer((input) => (input.includes('search=ann') ? json(ann) : json(users)))
    renderPage()
    await screen.findByText('Bob Active')

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'ann{Enter}')

    await vi.waitFor(() => expect(requested(fetchMock)).toContain('/api/users?search=ann'))
    expect(screen.getByTestId('location')).toHaveTextContent('search=ann')
    expect(await screen.findByText('Ann Invited')).toBeVisible()
    expect(screen.queryByText('Bob Active')).toBeNull()
  })

  it('opens at the search and the page of the address and shows the search in the box', async () => {
    const fetchMock = stubServer(() => json(users))
    renderPage('/users?search=ann&page=2')

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    expect(requested(fetchMock).find(isList)).toBe('/api/users?search=ann&page=2')
    expect(screen.getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('ann')
  })

  it('keeps the search, filter, sort and page size in the address and the request', async () => {
    const filter = JSON.stringify({ all: [{ field: 'status', op: 'eq', value: 'invited' }] })
    const fetchMock = stubServer(() => json(users))
    renderPage(`/users?${new URLSearchParams({ search: 'ann', filter, sort: '-lastSignedInAt' })}`)

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    const first = new URLSearchParams(requested(fetchMock).find(isList)!.split('?')[1])
    expect(first.get('search')).toBe('ann')
    expect(first.get('filter')).toBe(filter)
    expect(first.get('sort')).toBe('-lastSignedInAt')
    expect(screen.getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('ann')
    expect(await screen.findByText(text('shell.table.range', { from: 1, to: 20, total: 45 }))).toBeVisible()

    await userEvent.click(screen.getByRole('combobox'))
    await userEvent.click(await screen.findByTitle('50 / page'))

    await vi.waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('pageSize=50'))
    await vi.waitFor(() =>
      expect(requested(fetchMock).filter(isList)).toContainEqual(expect.stringContaining('pageSize=50')),
    )
  })

  it('offers every column in the filter, each with the value control of its kind', async () => {
    stubServer(() => json(users))
    renderPage()
    await screen.findByText('Ann Invited')

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    const column = () => within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') })
    await userEvent.click(column())
    expect([...optionTexts(await openDropdown())].sort()).toEqual(
      [
        text('shell.users.displayName'),
        text('shell.users.email'),
        text('shell.users.signIn'),
        text('shell.users.status'),
        text('shell.users.lastSignedInAt'),
        text('shell.table.updated'),
        text('shell.table.updatedBy'),
      ].sort(),
    )
    // The list is closed again, so the picks below open it as a person does.
    await userEvent.click(column())

    await pick(text('shell.table.filterColumn'), 0, text('shell.users.displayName'))
    expect(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') })).toBeInTheDocument()
    await pick(text('shell.table.filterColumn'), 0, text('shell.users.status'))
    expect(within(dialog()).getByRole('combobox', { name: text('shell.table.filterValue') })).toBeInTheDocument()
    await pick(text('shell.table.filterColumn'), 0, text('shell.users.lastSignedInAt'))
    expect(datePicker(dialog())).not.toBeNull()
    await pick(text('shell.table.filterColumn'), 0, text('shell.table.updatedBy'))
    expect(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') })).toBeInTheDocument()
    await pick(text('shell.table.filterColumn'), 0, text('shell.table.updated'))
    expect(datePicker(dialog())).not.toBeNull()
  })

  it('ends with Updated and Updated by before the row actions and sorts both from the header', async () => {
    const fetchMock = stubServer(() => json(users))
    renderPage()
    const ann = (await screen.findByText('Ann Invited')).closest('tr')!

    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent)
    const updated = headers.indexOf(text('shell.table.updated'))
    expect(updated).toBeGreaterThan(headers.indexOf(text('shell.users.lastSignedInAt')))
    expect(headers.slice(updated)).toEqual([
      text('shell.table.updated'),
      text('shell.table.updatedBy'),
      text('shell.table.rowActions'),
    ])
    expect(ann.cells[updated].querySelector('time')?.getAttribute('datetime')).toBe(users.items[0].updatedAt)
    expect(within(ann).getByRole('link', { name: 'Root Administrator' })).toHaveAttribute('href', '/users/a1')
    const tenantCreate = screen.getByText('Bob Active').closest('tr')!
    expect(tenantCreate.cells[updated + 1]).toHaveTextContent('tenant create')
    expect(within(tenantCreate.cells[updated + 1]).queryByRole('link')).toBeNull()
    expect(screen.getByText('Cid Disabled').closest('tr')!.cells[updated + 1]).toHaveTextContent('—')

    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.table.updated') }))
    await vi.waitFor(() => {
      const query = new URLSearchParams(requested(fetchMock).filter(isList).at(-1)!.split('?')[1])
      expect(query.get('sort')).toBe('updatedAt')
    })
    await userEvent.click(screen.getByRole('columnheader', { name: text('shell.table.updatedBy') }))
    await vi.waitFor(() => {
      const query = new URLSearchParams(requested(fetchMock).filter(isList).at(-1)!.split('?')[1])
      expect(query.get('sort')).toBe('updatedBy')
    })
  })

  it('sends the filter built in Filter to the server as filter, from page 1', async () => {
    const fetchMock = stubServer(() => json(users))
    renderPage('/users?page=2')
    await screen.findByText('Ann Invited')

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterColumn'), 0, text('shell.users.status'))
    await pick(text('shell.table.filterValue'), 0, text('shell.users.status.invited'))
    await clickInDialog(text('shell.table.filterApply'))

    const filter = JSON.stringify({ all: [{ field: 'status', op: 'eq', value: 'invited' }] })
    await vi.waitFor(() => {
      const query = new URLSearchParams(requested(fetchMock).filter(isList).at(-1)!.split('?')[1])
      expect(query.get('filter')).toBe(filter)
      expect(query.get('page')).toBeNull()
    })
    expect(new URLSearchParams(screen.getByTestId('location').textContent!.replace(/^[^?]*/, '')).get('filter')).toBe(
      filter,
    )
  })

  it('says the page is for administrators on a 403', async () => {
    stubServer(() => new Response(null, { status: 403 }))
    renderPage()

    expect(await screen.findByText(text('shell.users.forbidden'))).toBeVisible()
    expect(screen.getByTestId('users-forbidden')).toBeVisible()
  })

  it('loads the people again when Refresh is pressed in their table', async () => {
    const fetchMock = stubServer(() => json(users))
    renderPage()
    await screen.findByText('Ann Invited')

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.refresh') }))

    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toEqual(['/api/users', '/api/users']))
  })

  it('draws no people table and no Refresh when the list is refused', async () => {
    stubServer(() => new Response(null, { status: 403 }))
    renderPage()

    expect(await screen.findByTestId('users-forbidden')).toBeVisible()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.table.refresh') })).toBeNull()
  })

  it('shows the not-found page on a 404', async () => {
    stubServer(() => new Response(null, { status: 404 }))
    renderPage()

    expect(await screen.findByTestId('not-found')).toBeVisible()
  })

  it('shows an error on any other failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubServer(() => new Response(null, { status: 500 }))
    renderPage()

    expect(await screen.findByTestId('users-error')).toHaveTextContent(text('shell.users.loadFailed'))
  })

  it('links the name to the page of the person and offers no Edit button', async () => {
    stubServer((input) => (isList(input) ? json(users) : json(roles)))
    renderPage()

    const link = await screen.findByRole('link', { name: 'Ann Invited' })

    expect(link).toHaveAttribute('href', '/users/u1')
    expect(screen.queryByRole('button', { name: /edit/i })).toBeNull()
  })

  it("follows the signed-in administrator's own name with (you) and no other name", async () => {
    stubServer(() =>
      json({
        ...users,
        items: [{ ...users.items[0], id: 'me', displayName: 'Admin', status: 'active' }, users.items[0]],
      }),
    )
    renderPage()

    const own = await screen.findByRole('link', { name: 'Admin' })
    expect(own.closest('td')).toHaveTextContent(`Admin ${text('shell.person.you')}`)
    expect(screen.getByRole('link', { name: 'Ann Invited' }).closest('td')).not.toHaveTextContent(
      text('shell.person.you'),
    )
  })

  it('shows the name as plain text, with no link, to a reader who may not administer users', async () => {
    stubServer(() => json(users), { ...administrator, users: false })
    renderPage()

    expect(await screen.findByText('Ann Invited')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Ann Invited' })).toBeNull()
  })

  it('invites a person with the chosen roles after a confirmation and loads the list again', async () => {
    const fetchMock = stubInvitations()
    const form = await fillInvitation()
    expect(requested(fetchMock)).toContain('/api/users/me/roles')
    await userEvent.click(
      within(await within(form).findByRole('group', { name: 'Purchasing' })).getByRole('checkbox', {
        name: 'approver',
      }),
    )
    // The platform's roles are a group inside Roles, not a part of their own.
    expect(within(form).queryByRole('region', { name: text('shell.users.roles.platform') })).toBeNull()
    await userEvent.click(
      within(within(form).getByRole('group', { name: text('shell.users.roles.platform') })).getByRole('checkbox', {
        name: 'operator',
      }),
    )
    await userEvent.click(within(form).getByRole('button', { name: text('shell.users.invite.send') }))

    const dialog = await confirmation(text('shell.users.invite.confirm'))
    expect(within(dialog).getByTestId('users-invite-confirm')).toHaveTextContent(
      `${text('shell.users.invite.email')}: new@axis.local`,
    )
    expect(dialog).toHaveTextContent(`${text('shell.users.displayName')}: New Person`)
    expect(dialog).toHaveTextContent(
      `${text('shell.users.invite.roles')}: approver (Purchasing) and operator (${text('shell.users.roles.platform')})`,
    )
    expect(posts(fetchMock)).toHaveLength(0)
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.invite.send') }))

    expect(await screen.findByTestId('users-done')).toHaveTextContent(text('shell.users.invite.done'))
    const [post] = posts(fetchMock)
    expect(post[0]).toBe('/api/users/invite')
    expect(JSON.parse(post[1]!.body as string)).toEqual({
      email: 'new@axis.local',
      displayName: 'New Person',
      roles: [{ applicationId, role: 'approver' }, { role: 'operator' }],
    })
    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toHaveLength(2))
  })

  it('joins the chosen roles with the Vietnamese "và" in the invite confirmation', async () => {
    stubInvitations()
    const form = await fillInvitation(true)
    const words: Record<string, string> = platformVietnamese
    await userEvent.click(
      within(await within(form).findByRole('group', { name: 'Purchasing' })).getByRole('checkbox', {
        name: 'approver',
      }),
    )
    await userEvent.click(
      within(within(form).getByRole('group', { name: words['shell.users.roles.platform'] })).getByRole('checkbox', {
        name: 'operator',
      }),
    )
    await userEvent.click(within(form).getByRole('button', { name: words['shell.users.invite.send'] }))

    const dialog = await confirmation(words['shell.users.invite.confirm'])
    expect(dialog).toHaveTextContent(`approver (Purchasing) và operator (${words['shell.users.roles.platform']})`)
  })

  it('invites without roles when the roles cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer((input, init) => {
      if (init?.method === 'POST') {
        return json({ id: 'u9' }, 201)
      }
      return isList(input) ? json(users) : new Response(null, { status: 500 })
    })
    const form = await fillInvitation()
    expect(await within(form).findByTestId('users-invite-roles-failed')).toHaveTextContent(
      text('shell.users.invite.rolesFailed'),
    )
    await userEvent.click(within(form).getByRole('button', { name: text('shell.users.invite.send') }))
    const dialog = await confirmation(text('shell.users.invite.confirm'))
    expect(dialog).toHaveTextContent(`${text('shell.users.invite.roles')}: —`)
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.invite.send') }))

    await screen.findByTestId('users-done')
    expect(JSON.parse(posts(fetchMock)[0][1]!.body as string).roles).toEqual([])
  })

  it('lays the invite form out with each label above its input', async () => {
    stubInvitations()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.invite') }))
    const form = await confirmation(text('shell.users.invite.title'))

    expect(isVerticalForm(form.querySelector('form')!)).toBe(true)
  })

  it('gives the email and the display name of the invite form their help', async () => {
    stubInvitations()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.invite') }))
    const form = await confirmation(text('shell.users.invite.title'))

    expect(within(form).getByLabelText(requiredLabel(text('shell.users.invite.email')))).toHaveAccessibleDescription(
      text('shell.users.invite.email.help'),
    )
    expect(
      within(form).getByLabelText(requiredLabel(text('shell.users.invite.displayName'))),
    ).toHaveAccessibleDescription(text('shell.users.invite.displayName.help'))
  })

  it('marks the email and the display name of the invite form required, and groups the roles with their help', async () => {
    stubInvitations()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.invite') }))
    const form = await confirmation(text('shell.users.invite.title'))

    expect(isRequiredLabel(within(form).getByText(text('shell.users.invite.email')))).toBe(true)
    expect(isRequiredLabel(within(form).getByText(text('shell.users.invite.displayName')))).toBe(true)
    const group = await within(form).findByRole('group', { name: text('shell.users.invite.roles') })
    expect(group).toHaveAccessibleDescription(text('shell.users.invite.roles.help'))
    expect(within(group).getByRole('checkbox', { name: 'approver' })).toBeInTheDocument()
  })

  it('asks for the fields of the form before it asks to invite', async () => {
    const fetchMock = stubInvitations()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.invite') }))
    const form = await confirmation(text('shell.users.invite.title'))
    await userEvent.type(within(form).getByLabelText(requiredLabel(text('shell.users.invite.email'))), 'not-an-email')
    await userEvent.click(within(form).getByRole('button', { name: text('shell.users.invite.send') }))

    await vi.waitFor(() => expect(formItems(form).filter(hasFieldError)).toHaveLength(2))
    expect(await within(form).findByText(text('shell.users.invite.displayNameRequired'))).toBeInTheDocument()
    expect(screen.queryByText(text('shell.users.invite.confirm'))).toBeNull()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('puts the focus on the empty email and sends nothing', async () => {
    const fetchMock = stubInvitations()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.invite') }))
    const form = await confirmation(text('shell.users.invite.title'))
    await userEvent.click(within(form).getByRole('button', { name: text('shell.users.invite.send') }))

    expect(await within(form).findByText(text('shell.users.invite.emailRequired'))).toBeInTheDocument()
    expect(within(form).getByLabelText(requiredLabel(text('shell.users.invite.email')))).toHaveFocus()
    expect(screen.queryByText(text('shell.users.invite.confirm'))).toBeNull()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it.each([
    [403, 'shell.users.invite.forbidden'],
    [409, 'shell.users.invite.conflict'],
  ] as const)('shows a fixed text when the invite answers %i', async (status, key) => {
    stubInvitations(status)
    const form = await fillInvitation()
    await userEvent.click(within(form).getByRole('button', { name: text('shell.users.invite.send') }))
    const dialog = await confirmation(text('shell.users.invite.confirm'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.invite.send') }))

    expect(await screen.findByTestId('users-invite-problem')).toHaveTextContent(text(key))
    expect(screen.queryByTestId('users-done')).toBeNull()
    expect(within(form).getByLabelText(requiredLabel(text('shell.users.invite.email')))).toHaveValue('new@axis.local')
  })

  it('shows a generic text and loads the list again when the invite fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubInvitations(502)
    const form = await fillInvitation()
    await userEvent.click(within(form).getByRole('button', { name: text('shell.users.invite.send') }))
    const dialog = await confirmation(text('shell.users.invite.confirm'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.invite.send') }))

    const problem = await screen.findByTestId('users-invite-problem')
    expect(problem).toHaveTextContent(text('shell.users.invite.failed'))
    expect(
      problem.compareDocumentPosition(within(form).getByLabelText(requiredLabel(text('shell.users.invite.email')))) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toHaveLength(2))
  })

  it('offers Resend invitation on an invited account only and sends it after a confirmation', async () => {
    const fetchMock = stubInvitations()
    renderPage()
    const row = (await screen.findByText('Ann Invited')).closest('tr')!
    expect(screen.getAllByRole('button', { name: text('shell.users.resend') })).toHaveLength(1)
    expect(within(row).getByRole('button', { name: text('shell.users.resend') })).toBeInTheDocument()

    await chooseCommand(row, text('shell.users.resend'))
    const dialog = await confirmation(text('shell.users.resend.confirm'))
    expect(dialog).toHaveTextContent(`${text('shell.users.roles.person')}: Ann Invited`)
    expect(dialog).toHaveTextContent(`${text('shell.users.email')}: ann@axis.local`)
    expect(posts(fetchMock)).toHaveLength(0)
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.resend.ok') }))

    expect(await screen.findByTestId('users-done')).toHaveTextContent(text('shell.users.resend.done'))
    const [post] = posts(fetchMock)
    expect(post[0]).toBe('/api/users/u1/resend-invitation')
    expect(post[1]!.body).toBeUndefined()
    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toHaveLength(2))
    expect(requested(fetchMock)).not.toContain('/api/users/u1/roles')
    expect(screen.queryByTestId('user-roles')).toBeNull()
  })

  it.each([
    [403, 'shell.users.forbidden'],
    [409, 'shell.users.resend.conflict'],
    [502, 'shell.users.invite.failed'],
  ] as const)('shows a fixed text when the resend answers %i', async (status, key) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubInvitations(status)
    renderPage()
    await chooseCommand((await screen.findByText('Ann Invited')).closest('tr')!, text('shell.users.resend'))
    const dialog = await confirmation(text('shell.users.resend.confirm'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.resend.ok') }))

    expect(await screen.findByTestId('users-command-problem')).toHaveTextContent(text(key))
    expect(screen.queryByTestId('users-done')).toBeNull()
  })

  it('offers Resend invitation, Disable, Enable and Reset authenticator as icon buttons, by status and sign-in', async () => {
    stubInvitations()
    renderPage()
    await screen.findByText('Ann Invited')
    const icons = (person: string) => {
      const row = within(screen.getByText(person).closest('tr')!)
      expect(row.queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
      return row.getAllByRole('button').filter((button) => button.querySelector('.anticon') !== null)
    }
    const named = (buttons: HTMLElement[]) => buttons.map((button) => button.getAttribute('aria-label'))

    const ann = icons('Ann Invited')
    expect(named(ann)).toEqual([text('shell.users.resend'), text('shell.users.disable'), text('shell.users.reset')])
    expect(ann[0].querySelector('.anticon-mail')).not.toBeNull()
    expect(ann[1].querySelector('.anticon-stop')).not.toBeNull()
    expect(ann[2].querySelector('.anticon-key')).not.toBeNull()
    const cid = icons('Cid Disabled')
    expect(named(cid)).toEqual([text('shell.users.enable'), text('shell.users.reset')])
    expect(cid[0].querySelector('.anticon-check-circle')).not.toBeNull()
    // A person who signs in through a provider has one command, which is an icon button and no menu.
    const bob = within(screen.getByText('Bob Active').closest('tr')!)
    expect(bob.getByRole('button', { name: text('shell.users.disable') })).toBeInTheDocument()
    expect(bob.queryByRole('button', { name: text('shell.table.rowActions') })).not.toBeInTheDocument()
  })

  it.each([
    ['Ann Invited', 'u1', 'shell.users.disable', 'shell.users.disable.confirm', 'disable', 'shell.users.disable.done'],
    ['Cid Disabled', 'u3', 'shell.users.enable', 'shell.users.enable.confirm', 'enable', 'shell.users.enable.done'],
    [
      'Cid Disabled',
      'u3',
      'shell.users.reset',
      'shell.users.reset.confirm',
      'reset-authenticator',
      'shell.users.reset.done',
    ],
  ] as const)(
    'asks before %s gets %s, then calls the route and loads the list again',
    async (person, id, button, title, route, done) => {
      const fetchMock = stubInvitations()
      renderPage()
      const row = (await screen.findByText(person)).closest('tr')!

      await chooseCommand(row, text(button))
      const dialog = await confirmation(text(title))
      expect(within(dialog).getByTestId('users-command-confirm')).toHaveTextContent(
        `${text('shell.users.roles.person')}: ${person}`,
      )
      expect(dialog).toHaveTextContent(
        `${text('shell.users.email')}: ${users.items.find((user) => user.id === id)!.email}`,
      )
      expect(posts(fetchMock)).toHaveLength(0)
      await userEvent.click(within(dialog).getByRole('button', { name: text(`${button}.ok`) }))

      expect(await screen.findByTestId('users-done')).toHaveTextContent(text(done))
      const [post] = posts(fetchMock)
      expect(post[0]).toBe(`/api/users/${id}/${route}`)
      expect(post[1]!.body).toBeUndefined()
      await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toHaveLength(2))
    },
  )

  it.each([
    [403, 'shell.users.disable.forbidden'],
    [409, 'shell.users.disable.conflict'],
    [502, 'shell.users.command.failed'],
  ] as const)('shows a fixed text when the disable answers %i', async (status, key) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubInvitations(status)
    renderPage()
    const row = (await screen.findByText('Bob Active')).closest('tr')!
    await chooseCommand(row, text('shell.users.disable'))
    const dialog = await confirmation(text('shell.users.disable.confirm'))
    expect(dialog).toHaveTextContent(text('shell.users.disable.effect'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.disable.ok') }))

    expect(await screen.findByTestId('users-command-problem')).toHaveTextContent(text(key))
    expect(screen.queryByTestId('users-done')).toBeNull()
    await vi.waitFor(() => expect(requested(fetchMock).filter(isList)).toHaveLength(2))
  })

  it('shows the generic text when an enable or a reset is refused', async () => {
    stubInvitations(403)
    renderPage()
    const row = (await screen.findByText('Cid Disabled')).closest('tr')!
    await chooseCommand(row, text('shell.users.reset'))
    const dialog = await confirmation(text('shell.users.reset.confirm'))
    expect(dialog).toHaveTextContent(text('shell.users.reset.effect'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.users.reset.ok') }))

    expect(await screen.findByTestId('users-command-problem')).toHaveTextContent(text('shell.users.command.failed'))
  })

  it('offers the Vietnamese lock action on an active person', async () => {
    stubServer(() => json(users))
    const vietnamese: Platform = { ...platform, current: { locale: 'vi', texts: platformVietnamese } }
    render(
      <PlatformContext.Provider value={vietnamese}>
        <TextProvider catalogs={[{ texts: platformVietnamese, fallbackTexts: platformEnglish }]} development={false}>
          <MemoryRouter>
            <UsersPage />
          </MemoryRouter>
        </TextProvider>
      </PlatformContext.Provider>,
    )

    const words: Record<string, string> = platformVietnamese
    const row = (await screen.findByText('Bob Active')).closest('tr')!
    expect(within(row).getByRole('button', { name: words['shell.users.disable'] })).toBeVisible()
    expect(within(row).queryByRole('button', { name: words['shell.table.rowActions'] })).toBeNull()
  })
})
