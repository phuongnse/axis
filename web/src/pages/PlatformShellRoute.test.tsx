import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { CurrentUser } from '../platform/currentUser'
import type { NotificationPage } from '../platform/notifications'
import { ThemeModeProvider } from '../platform/theme'
import { text, textPattern } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { PlatformShellRoute } from './PlatformShellRoute'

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

const user: CurrentUser = {
  id: 'u1',
  displayName: 'Ada Admin',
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
  tenantStatus: 'active',
  billingUrl: null,
  tenantExports: false,
  pastDueUntil: null,
  operatorTerms: null,
}

const notices: NotificationPage = {
  items: [
    {
      id: 'n1',
      releaseId: null,
      subject: text('notices.emailsHeld.subject'),
      body: 'This tenant has sent its 100 emails for today.',
      open: null,
      read: false,
      createdAt: '2026-01-01T00:00:00Z',
      source: 'tenant',
      kind: 'warning',
      done: false,
    },
  ],
  page: 1,
  pageSize: 10,
  totalCount: 1,
  unreadCount: 1,
}

// A person who is not an administrator sees only the notices addressed to them, such as their AI request's plan.
const ownNotices: NotificationPage = {
  items: [
    {
      id: 'n2',
      releaseId: null,
      subject: text('notices.authoringPlanReady.subject'),
      body: 'Your AI request has a plan.',
      open: { page: 'studio', parameters: { app: 'crm', view: 'requests', request: 'r1' } },
      read: false,
      createdAt: '2026-01-01T00:00:00Z',
      source: 'authoringRequest',
      kind: 'action',
      done: false,
    },
  ],
  page: 1,
  pageSize: 10,
  totalCount: 1,
  unreadCount: 1,
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stubApi(current: CurrentUser | null, list: NotificationPage = notices) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input)
    if (url === '/api/me') {
      return Promise.resolve(current ? json(current) : json({ title: 'Sign in' }, 401))
    }
    if (url === '/api/sites') {
      return Promise.resolve(json({ sites: [] }))
    }
    if (url === '/api/notifications?page=1&pageSize=10') {
      return Promise.resolve(json(list))
    }
    return Promise.resolve(new Response(null, { status: 404 }))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderShell(address = '/') {
  render(
    <ThemeModeProvider>
      <PlatformContext.Provider value={platform}>
        <MemoryRouter initialEntries={[address]}>
          <PlatformShellRoute>
            <div />
          </PlatformShellRoute>
        </MemoryRouter>
      </PlatformContext.Provider>
    </ThemeModeProvider>,
  )
}

describe('PlatformShellRoute', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the notification bell with the tenant notices for an administrator', async () => {
    stubApi(user)
    renderShell()

    expect(
      await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }),
    ).toBeInTheDocument()
  })

  it('shows the bell with their own notice for a person who is not an administrator', async () => {
    const fetchMock = stubApi({ ...user, displayName: 'Ann Author', users: false }, ownNotices)
    renderShell()
    const userEvents = userEvent.setup()

    await userEvents.click(await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }))

    const dialog = await screen.findByRole('dialog', { name: text('shell.notifications.label') })
    expect(within(dialog).getByRole('button', { name: text('notices.authoringPlanReady.subject') })).toBeInTheDocument()
    expect(within(dialog).queryByText(text('notices.emailsHeld.subject'))).toBeNull()
    expect(
      fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.startsWith('/api/notifications')),
    ).toEqual(['/api/notifications?page=1&pageSize=10', '/api/notifications?page=1&pageSize=10'])
  })

  it('shows no bell and never asks for notices when nobody is signed in', async () => {
    const fetchMock = stubApi(null)
    // The home page starts sign-in at once and shows no button, so the visitor is on another page.
    renderShell('/studio')

    // The Sign in button shows once the 401 has settled the user as nobody, so the bell has had its chance to appear.
    expect(await screen.findByRole('button', { name: text('shell.account.signIn') })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: textPattern('shell.notifications.label') })).toBeNull()
    expect(fetchMock.mock.calls.filter(([input]) => String(input).startsWith('/api/notifications'))).toEqual([])
  })

  it('asks GET /api/me once for a page, as the header widgets and the bell check share it', async () => {
    const fetchMock = stubApi(user)
    renderShell()

    expect(
      await screen.findByRole('button', { name: text('shell.notifications.named', { count: 1 }) }),
    ).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: text('shell.appSwitcher.label') })).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/me')).toHaveLength(1)
  })
})
