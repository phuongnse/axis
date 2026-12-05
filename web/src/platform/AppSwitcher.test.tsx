import { render, screen, waitFor, within, type BoundFunctions, type queries } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { isSelectedItem } from '../test/antd'
import { AppSwitcher } from './AppSwitcher'
import type { CurrentUser } from './currentUser'
import type { SiteListItem } from './site'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { text } from '../test/texts'

const requester: CurrentUser = {
  id: 'requester',
  displayName: 'Requester User',
  roles: ['employee'],
  studio: false,
  studioPublisher: false,
  studioCreate: false,
  studioPreviewHost: null,
  studioTest: false,
  studioAi: false,
  studioDeveloper: false,
  console: false,
  users: false,
  tenantStatus: 'active',
  billingUrl: null,
  tenantExports: false,
  pastDueUntil: null,
  operatorTerms: null,
}
const author: CurrentUser = { ...requester, id: 'author', displayName: 'Author User', roles: ['author'], studio: true }
const olga: CurrentUser = { ...requester, id: 'olga', displayName: 'Olga Operator', roles: ['operator'], console: true }

const una: CurrentUser = {
  ...requester,
  id: 'una',
  displayName: 'Una Administrator',
  roles: ['tenant-administrator'],
  console: true,
  users: true,
  tenantStatus: 'active',
  billingUrl: null,
  tenantExports: false,
  pastDueUntil: null,
  operatorTerms: null,
}

const sites: SiteListItem[] = [
  {
    path: 'e2e',
    titleKey: 'site.title',
    titles: { en: 'E2E notes', vi: 'Ghi chú E2E' },
    descriptions: null,
    application: { name: 'e2e', titles: { en: 'E2E notes', vi: 'Ghi chú E2E' }, descriptions: null },
  },
  {
    path: 'purchasing',
    titleKey: 'site.title',
    titles: { en: 'Purchase requests' },
    descriptions: null,
    application: { name: 'purchasing', titles: { en: 'Purchase requests' }, descriptions: null },
  },
]

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Stubs `GET /api/me` and `GET /api/sites`. `current` is `null` for nobody, who gets 401 from both. */
function stubServer(current: CurrentUser | null, listed: SiteListItem[] = sites) {
  const fetchMock = vi.fn(async (input: string) => {
    if (current === null) {
      return json({ title: 'Sign in to read or write this data.' }, 401)
    }
    if (input === '/api/me') {
      return json(current)
    }
    if (input === '/api/sites') {
      return json({ sites: listed })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderSwitcher(locale = 'en', texts: Record<string, string> = platformEnglish, initialEntries = ['/']) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts, fallbackTexts: texts }]} development={false}>
        <MemoryRouter initialEntries={initialEntries}>
          <AppSwitcher locale={locale} />
        </MemoryRouter>
      </TextProvider>
    </ThemeModeProvider>,
  )
}

async function openSwitcher(name = text('shell.appSwitcher.label')) {
  await userEvent.click(await screen.findByRole('button', { name }))
  return within(await screen.findByRole('menu', { name }))
}

/** The names of the entries that the menu marks as the current page. */
function markedNames(menu: BoundFunctions<typeof queries>) {
  return menu
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent)
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('AppSwitcher', () => {
  it('shows no button when nobody is signed in', async () => {
    const fetchMock = stubServer(null)
    renderSwitcher()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/me', expect.anything()))
    await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument())
    expect(fetchMock).not.toHaveBeenCalledWith('/api/sites', expect.anything())
  })

  it('lists the sites of an employee, with neither Studio nor the operator console', async () => {
    stubServer(requester)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: 'E2E notes' })).toHaveAttribute('href', '/e2e')
    expect(menu.getByRole('link', { name: 'Purchase requests' })).toHaveAttribute('href', '/purchasing')
    expect(menu.queryByRole('link', { name: text('shell.appSwitcher.studio') })).not.toBeInTheDocument()
    expect(menu.queryByRole('link', { name: text('shell.appSwitcher.console') })).not.toBeInTheDocument()
  })

  it('lists Studio after the sites for an author', async () => {
    stubServer(author)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: text('shell.appSwitcher.studio') })).toHaveAttribute('href', '/studio')
    expect(menu.getByRole('link', { name: 'E2E notes' })).toBeInTheDocument()
    expect(menu.queryByRole('link', { name: text('shell.appSwitcher.console') })).not.toBeInTheDocument()
    expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'E2E notes',
      'Purchase requests',
      text('shell.appSwitcher.studio'),
    ])
  })

  it('lists the operator console for a user with console access', async () => {
    stubServer(olga)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: text('shell.appSwitcher.console') })).toHaveAttribute('href', '/console')
    expect(menu.queryByRole('link', { name: text('shell.appSwitcher.studio') })).not.toBeInTheDocument()
  })

  it('lists Users after the operator console for an administrator, and only then', async () => {
    stubServer(una)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: text('shell.appSwitcher.users') })).toHaveAttribute('href', '/users')
    expect(
      menu
        .getAllByRole('menuitem')
        .slice(-2)
        .map((item) => item.textContent),
    ).toEqual([text('shell.appSwitcher.console'), text('shell.appSwitcher.users')])
  })

  it('lists Billing after Users for an administrator with a billing address, linking to it', async () => {
    stubServer({ ...una, billingUrl: 'https://billing.example.test/tenants/quiz' })
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: text('shell.appSwitcher.billing') })).toHaveAttribute(
      'href',
      'https://billing.example.test/tenants/quiz',
    )
    expect(
      menu
        .getAllByRole('menuitem')
        .slice(-2)
        .map((item) => item.textContent),
    ).toEqual([text('shell.appSwitcher.users'), text('shell.appSwitcher.billing')])
    expect(markedNames(menu)).toEqual([])
  })

  it('lists no Billing link without a billing address', async () => {
    stubServer(una)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: text('shell.appSwitcher.users') })).toBeInTheDocument()
    expect(menu.queryByRole('link', { name: text('shell.appSwitcher.billing') })).not.toBeInTheDocument()
  })

  it('lists no Users link for a user who is not an administrator', async () => {
    stubServer(olga)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByRole('link', { name: text('shell.appSwitcher.console') })).toBeInTheDocument()
    expect(menu.queryByRole('link', { name: text('shell.appSwitcher.users') })).not.toBeInTheDocument()
  })

  it('marks the site of the current page as the current page, and no other entry', async () => {
    stubServer(requester)
    renderSwitcher('en', platformEnglish, ['/purchasing/requests'])

    const menu = await openSwitcher()

    expect(markedNames(menu)).toEqual(['Purchase requests'])
  })

  it('draws the site of the current page as selected, and no other entry', async () => {
    stubServer(requester)
    renderSwitcher('en', platformEnglish, ['/purchasing/requests'])

    const menu = await openSwitcher()

    expect(isSelectedItem(menu.getByRole('menuitem', { name: 'Purchase requests' }))).toBe(true)
    expect(isSelectedItem(menu.getByRole('menuitem', { name: 'E2E notes' }))).toBe(false)
  })

  it('marks Studio on its own page, and no site', async () => {
    stubServer(author)
    renderSwitcher('en', platformEnglish, ['/studio'])

    const menu = await openSwitcher()

    expect(markedNames(menu)).toEqual([text('shell.appSwitcher.studio')])
  })

  it('marks no entry on the platform home page', async () => {
    stubServer(author)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(markedNames(menu)).toEqual([])
  })

  it('shows the site titles of the locale, and the first title when a site lacks it', async () => {
    stubServer(requester)
    renderSwitcher('vi', platformVietnamese)

    const menu = await openSwitcher('Chuyển đến')

    expect(menu.getByRole('link', { name: 'Ghi chú E2E' })).toHaveAttribute('href', '/e2e')
    expect(menu.getByRole('link', { name: 'Purchase requests' })).toBeInTheDocument()
  })

  it('lists only the tools when loading the sites fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(author)
    fetchMock.mockImplementation(async (input: string) =>
      input === '/api/me' ? json(author) : new Response(null, { status: 500 }),
    )
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([text('shell.appSwitcher.studio')])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('names the button in a tooltip on keyboard focus', async () => {
    stubServer(requester)
    renderSwitcher()

    await screen.findByRole('button', { name: text('shell.appSwitcher.label') })
    await userEvent.tab()

    expect(screen.getByRole('button', { name: text('shell.appSwitcher.label') })).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(text('shell.appSwitcher.label'))
  })

  it('shows the sites under the heading Sites and the tools under the heading Tools', async () => {
    stubServer(author)
    renderSwitcher()

    const menu = await openSwitcher()
    const sites = menu.getByText(text('shell.appSwitcher.sites'))
    const tools = menu.getByText(text('shell.appSwitcher.tools'))

    expect(sites.compareDocumentPosition(menu.getByRole('link', { name: 'E2E notes' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(tools.compareDocumentPosition(menu.getByRole('link', { name: text('shell.appSwitcher.studio') }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(sites.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no Tools heading when the person has no tools', async () => {
    stubServer(requester)
    renderSwitcher()

    const menu = await openSwitcher()

    expect(menu.getByText(text('shell.appSwitcher.sites'))).toBeInTheDocument()
    expect(menu.queryByText(text('shell.appSwitcher.tools'))).not.toBeInTheDocument()
  })

  it('renders nothing when loading the user fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(requester)
    fetchMock.mockImplementation(async () => new Response(null, { status: 500 }))
    renderSwitcher()

    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    warn.mockRestore()
  })
})
