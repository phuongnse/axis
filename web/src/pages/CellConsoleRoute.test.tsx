import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { appRoutes } from '../appRoutes'
import { assignLocation } from '../platform/navigation'
import { ThemeModeProvider } from '../platform/theme'
import type { SiteMetadata } from '../platform/site'
import { text } from '../test/texts'

vi.mock('../platform/navigation')

const site: SiteMetadata = {
  name: 'platform',
  titleKey: 'shell.title',
  locales: { default: 'en', fallback: 'en', available: ['en'] },
  navigation: [{ key: 'home', path: '/', labelKey: 'shell.nav.home' }],
  cellConsole: true,
}

const cell = { id: 'vn-1', region: 'vn', tenants: 12, cap: 50, restoreCheck: null }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const licenceList = { npm: [{ name: 'react', version: '19.0.0', licence: 'MIT' }], nuget: [] }
const publicLicenceList = {
  npm: [{ name: 'react', licence: 'MIT' }],
  nuget: [{ name: 'Npgsql', licence: 'PostgreSQL' }],
}

/**
 * Answers the console host's routes. `session` is the status of `GET /api/cell/session`. `GET /api/licences` and
 * `GET /api/about` answer only an operator, as the server does, and the public list is `/licences.json`.
 */
function stubServer(session: number, jobsStatus = 200) {
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    switch (input) {
      case '/api/licences':
        return session === 200 ? json(licenceList) : json({ status: 401 }, 401)
      case '/api/about':
        return session === 200 ? json({ version: '1.2.3' }) : json({ status: 401 }, 401)
      case '/licences.json':
        return json(publicLicenceList)
      case '/api/cell/auth/sign-out':
        return new Response(null, { status: 204, headers: { 'Clear-Site-Data': '"cache", "storage"' } })
      case '/api/site':
        return json(site)
      case '/api/texts/en':
        return json({ locale: 'en', texts: platformEnglish })
      case '/api/cell/session':
        return session === 200 ? json({ displayName: 'Ada Operator' }) : json({ status: session }, session)
      case '/api/cell':
        return json(cell)
      case '/api/cell/jobs':
        return jobsStatus === 200 ? json({ items: [] }) : json({ status: jobsStatus }, jobsStatus)
      default:
        return json({ title: 'Not found', status: 404 }, 404)
    }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderApp(path: string) {
  const router = createMemoryRouter(appRoutes(false), { initialEntries: [path] })
  return render(
    <ThemeModeProvider>
      <RouterProvider router={router} />
    </ThemeModeProvider>,
  )
}

describe('CellConsoleRoute', () => {
  beforeEach(() => vi.mocked(assignLocation).mockClear())
  afterEach(() => vi.unstubAllGlobals())

  it('sends a person with no session to the console sign-in, back to the page they asked for', async () => {
    stubServer(401)
    renderApp('/jobs')

    await waitFor(() =>
      expect(assignLocation).toHaveBeenCalledExactlyOnceWith('/api/cell/auth/sign-in?returnUrl=%2Fjobs'),
    )
    expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument()
  })

  it('shows the sign-in card after a refused sign-in instead of redirecting again', async () => {
    stubServer(401)
    renderApp('/?signIn=failed')

    expect(await screen.findByTestId('card-page-card')).toBeInTheDocument()
    expect(screen.getByTestId('sign-in-failed')).toBeInTheDocument()
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it('starts the console sign-in from the card, with a return to the home page', async () => {
    stubServer(401)
    window.history.replaceState(null, '', '/?signIn=failed')
    renderApp('/?signIn=failed')

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.signIn') }))

    expect(assignLocation).toHaveBeenCalledExactlyOnceWith('/api/cell/auth/sign-in?returnUrl=%2F')
    window.history.replaceState(null, '', '/')
  })

  it('shows the forbidden page and no console page to a person without the operator role', async () => {
    const fetchMock = stubServer(403)
    renderApp('/')

    expect(await screen.findByTestId('cell-forbidden')).toHaveTextContent(text('shell.cell.forbidden'))
    expect(screen.queryByTestId('cell-overview')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/cell', expect.anything())
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it("shows the operator's account button in the header and the console's own navigation", async () => {
    const fetchMock = stubServer(200)
    renderApp('/')

    expect(await screen.findByRole('button', { name: 'Ada Operator' })).toBe(await screen.findByTestId('account-menu'))
    expect(screen.getByTestId('account-menu')).toHaveTextContent('AOAda Operator')
    expect(await screen.findByTestId('cell-overview')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: text('shell.cell.title') })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: text('shell.cell.nav.jobs') })).toHaveAttribute('href', '/jobs')
    expect(screen.getByRole('link', { name: text('shell.cell.nav.tenants') })).toHaveAttribute('href', '/tenants')
    expect(screen.queryByRole('button', { name: text('shell.appSwitcher.label') })).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/me', expect.anything())
    expect(fetchMock).toHaveBeenCalledWith('/api/cell/session', expect.anything())
  })

  it('reads the session once while the operator moves between pages', async () => {
    const fetchMock = stubServer(200)
    renderApp('/')
    await screen.findByTestId('cell-overview')

    await userEvent.click(screen.getByRole('link', { name: text('shell.cell.nav.jobs') }))

    expect(await screen.findByRole('heading', { name: text('shell.cell.jobs.title') })).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/cell/session')).toHaveLength(1)
  })

  it('sends the operator to sign in when a page call answers 401', async () => {
    stubServer(200, 401)
    renderApp('/jobs')

    await waitFor(() =>
      expect(assignLocation).toHaveBeenCalledExactlyOnceWith('/api/cell/auth/sign-in?returnUrl=%2Fjobs'),
    )
  })

  it('shows the forbidden page when a page call answers 403', async () => {
    stubServer(200, 403)
    renderApp('/jobs')

    expect(await screen.findByTestId('cell-forbidden')).toBeInTheDocument()
  })

  it('shows the not-found page inside the console for any other path', async () => {
    stubServer(200)
    renderApp('/tenants/a')

    expect(await screen.findByTestId('not-found')).toBeInTheDocument()
    expect(screen.getByTestId('account-menu')).toBeInTheDocument()
  })

  it('opens a menu with Licences, a divider and Sign out, and no Account entry', async () => {
    stubServer(200)
    renderApp('/')

    await userEvent.click(await screen.findByTestId('account-menu'))

    const menu = await screen.findByRole('menu', { name: text('shell.account.label') })
    expect(within(menu).getByText(text('shell.legal.label'))).toBeInTheDocument()
    const entries = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((entry) =>
      entry.getAttribute('role') === 'separator' ? 'divider' : entry.textContent,
    )
    expect(entries).toEqual([text('shell.legal.licences'), 'divider', text('shell.account.signOut')])
    expect(within(menu).getByRole('link', { name: text('shell.legal.licences') })).toHaveAttribute('href', '/licences')
    expect(screen.queryByRole('button', { name: text('shell.appSwitcher.label') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.notifications.label') })).not.toBeInTheDocument()
  })

  it('signs out with the CSRF header and loads the signed-out address', async () => {
    const fetchMock = stubServer(200)
    renderApp('/')

    await userEvent.click(await screen.findByTestId('account-menu'))
    await userEvent.click(await screen.findByRole('menuitem', { name: text('shell.account.signOut') }))

    await waitFor(() => expect(assignLocation).toHaveBeenCalledExactlyOnceWith('/?signedOut'))
    const [, init] = fetchMock.mock.calls.find(([input]) => input === '/api/cell/auth/sign-out')!
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
  })

  it('stays on the page and logs a warning when signing out fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(200)
    const answer = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) =>
      input === '/api/cell/auth/sign-out' ? json({ status: 500 }, 500) : answer(input, init),
    )
    renderApp('/')

    await userEvent.click(await screen.findByTestId('account-menu'))
    await userEvent.click(await screen.findByRole('menuitem', { name: text('shell.account.signOut') }))

    await waitFor(() => expect(warn).toHaveBeenCalledWith('Signing out failed', 500))
    expect(assignLocation).not.toHaveBeenCalled()
    expect(screen.getByTestId('account-menu')).toBeInTheDocument()
    warn.mockRestore()
  })

  it('shows the signed-out card at /?signedOut, with a button that starts the console sign-in', async () => {
    stubServer(401)
    window.history.replaceState(null, '', '/?signedOut')
    renderApp('/?signedOut')

    expect(await screen.findByRole('heading', { name: text('shell.home.signedOut.title') })).toBeInTheDocument()
    expect(screen.queryByTestId('sign-in-failed')).not.toBeInTheDocument()
    expect(assignLocation).not.toHaveBeenCalled()
    expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.home.signedOut.signIn') }))

    expect(assignLocation).toHaveBeenCalledExactlyOnceWith('/api/cell/auth/sign-in?returnUrl=%2F')
    window.history.replaceState(null, '', '/')
  })

  it('opens /licences with the package versions and the server version for a signed-in operator', async () => {
    stubServer(200)
    renderApp('/licences')

    expect(await screen.findByRole('heading', { name: text('shell.licences.title') })).toBeInTheDocument()
    expect(await screen.findByText('19.0.0')).toBeInTheDocument()
    expect(await screen.findByText(/1\.2\.3/)).toBeInTheDocument()
    expect(screen.getByTestId('account-menu')).toBeInTheDocument()
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it.each([401, 403])(
    'opens /licences without versions or an account button when the session answers %s',
    async (session) => {
      stubServer(session)
      renderApp('/licences')

      expect(await screen.findByRole('heading', { name: text('shell.licences.title') })).toBeInTheDocument()
      expect(await screen.findByText('Npgsql')).toBeInTheDocument()
      expect(screen.queryByText('19.0.0')).not.toBeInTheDocument()
      expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument()
      expect(screen.queryByTestId('cell-forbidden')).not.toBeInTheDocument()
      expect(assignLocation).not.toHaveBeenCalled()
    },
  )

  it('marks Licences as the current page in the menu on /licences', async () => {
    stubServer(200)
    renderApp('/licences')

    await userEvent.click(await screen.findByTestId('account-menu'))

    const menu = await screen.findByRole('menu', { name: text('shell.account.label') })
    expect(within(menu).getByRole('link', { name: text('shell.legal.licences') })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})
