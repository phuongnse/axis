import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import type { CurrentUser } from './currentUser'
import { assignLocation } from './navigation'
import { avatarOf } from '../test/antd'
import { expectNothingHappened } from '../test/nothingHappened'
import { text } from '../test/texts'
import { TextProvider } from './TextProvider'
import { UserMenu, type AccountMenuIdentity } from './UserMenu'

vi.mock('./navigation')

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
const author: CurrentUser = {
  id: 'author',
  displayName: 'Author User',
  roles: ['author'],
  studio: true,
  studioPublisher: true,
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
const signOutUrl = 'http://127.0.0.1:8080/realms/axis/protocol/openid-connect/logout?client_id=axis'

const locales = [
  { name: 'en', texts: platformEnglish },
  { name: 'vi', texts: platformVietnamese },
]

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Stubs `fetch` with `GET /api/me` and `POST /api/auth/sign-out`. `current` is `null` for nobody. */
function stubServer(current: CurrentUser | null) {
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input === '/api/me') {
      return current === null ? json({ title: 'Sign in to read or write this data.' }, 401) : json(current)
    }
    if (input === '/api/auth/sign-out') {
      return json({ signOutUrl })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderMenu(
  texts: Record<string, string> = platformEnglish,
  path = '/e2e/notes',
  props: { account?: AccountMenuIdentity | null } = {},
) {
  render(
    <TextProvider catalogs={[{ texts, fallbackTexts: texts }]} development={false}>
      <MemoryRouter initialEntries={[path]}>
        <UserMenu {...props} />
      </MemoryRouter>
    </TextProvider>,
  )
}

beforeEach(() => {
  vi.mocked(assignLocation).mockReset()
  history.pushState(null, '', '/e2e/notes?pageSize=100')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('UserMenu', () => {
  it.each(locales)(
    'shows the sign-in button from the platform $name texts when nobody is signed in',
    async ({ texts }) => {
      stubServer(null)
      renderMenu(texts)

      expect(await screen.findByRole('button', { name: texts['shell.account.signIn'] })).toBeInTheDocument()
    },
  )

  it('shows the avatar, the name and a caret', async () => {
    stubServer(requester)
    renderMenu()

    const button = await screen.findByRole('button', { name: 'Requester User' })

    const avatar = within(button).getByText('RU')
    expect(avatarOf(avatar)).toHaveAttribute('aria-hidden', 'true')
    expect(button.lastElementChild).toHaveClass('anticon-down')
    expect(button.lastElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(button).toHaveAccessibleName('Requester User')
    expect(button).toHaveTextContent('RURequester User')
  })

  it.each([
    ['Requester User', 'RU'],
    ['Cher', 'C'],
    ['ada king lovelace', 'AL'],
    ['  Đỗ  Văn  An ', 'ĐA'],
  ])('shows the initials of %s as %s', async (displayName, expected) => {
    stubServer({ ...requester, displayName })
    renderMenu()

    const button = await screen.findByRole('button', { name: displayName.trim().replace(/\s+/g, ' ') })

    expect(within(button).getByText(expected)).toBeInTheDocument()
  })

  it.each(locales)('shows the name with a sign-out menu from the platform $name texts', async ({ texts }) => {
    stubServer(requester)
    renderMenu(texts)

    await userEvent.click(await screen.findByRole('button', { name: 'Requester User' }))

    expect(await screen.findByRole('menu', { name: texts['shell.account.label'] })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: texts['shell.account.signOut'] })).toBeInTheDocument()
  })

  it.each(locales)(
    'has an Account entry that links to the account page, with the platform $name text',
    async ({ texts }) => {
      stubServer(requester)
      renderMenu(texts)

      await userEvent.click(await screen.findByRole('button', { name: 'Requester User' }))

      const link = within(await screen.findByRole('menu', { name: texts['shell.account.label'] })).getByRole('link', {
        name: texts['shell.account.title'],
      })
      expect(link).toHaveAttribute('href', '/account')
    },
  )

  it('lists the Legal group with Licences between Account and Sign out', async () => {
    stubServer(requester)
    renderMenu()

    await userEvent.click(await screen.findByRole('button', { name: 'Requester User' }))

    const menu = await screen.findByRole('menu', { name: text('shell.account.label') })
    expect(within(menu).getByText(text('shell.legal.label'))).toBeInTheDocument()
    const entries = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((entry) =>
      entry.getAttribute('role') === 'separator' ? 'divider' : entry.textContent,
    )
    expect(entries).toEqual([
      text('shell.account.title'),
      'divider',
      text('shell.legal.licences'),
      'divider',
      text('shell.account.signOut'),
    ])
  })

  describe('given an account of its own', () => {
    it('shows the account without asking who is signed in, and its menu has Legal and Sign out but no Account', async () => {
      const fetchMock = stubServer(requester)
      const signOutOperator = vi.fn()
      renderMenu(platformEnglish, '/', { account: { displayName: 'Ada Operator', signOut: signOutOperator } })

      const button = await screen.findByRole('button', { name: 'Ada Operator' })
      expect(within(button).getByText('AO')).toBeInTheDocument()
      await userEvent.click(button)

      const menu = await screen.findByRole('menu', { name: text('shell.account.label') })
      expect(within(menu).queryByRole('link', { name: text('shell.account.title') })).not.toBeInTheDocument()
      const entries = [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((entry) =>
        entry.getAttribute('role') === 'separator' ? 'divider' : entry.textContent,
      )
      expect(entries).toEqual([text('shell.legal.licences'), 'divider', text('shell.account.signOut')])
      await userEvent.click(within(menu).getByRole('menuitem', { name: text('shell.account.signOut') }))
      expect(signOutOperator).toHaveBeenCalledOnce()
      expect(fetchMock).not.toHaveBeenCalledWith('/api/me', expect.anything())
    })

    it('renders nothing when the account is null', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const fetchMock = stubServer(requester)
      renderMenu(platformEnglish, '/e2e/notes', { account: null })

      await expectNothingHappened(() => expect(screen.queryByRole('button')).not.toBeInTheDocument())
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  it('has its texts in every platform locale', () => {
    for (const { texts } of locales) {
      expect(texts).toHaveProperty(['shell.account.label'])
      expect(texts).toHaveProperty(['shell.account.signIn'])
      expect(texts).toHaveProperty(['shell.account.signOut'])
      expect(texts).toHaveProperty(['shell.account.title'])
    }
  })

  it('shows no Studio link beside the name of an author', async () => {
    stubServer(author)
    renderMenu()

    expect(await screen.findByRole('button', { name: 'Author User' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: text('shell.appSwitcher.studio') })).not.toBeInTheDocument()
  })

  it('shows no sign-in button on the home page, which is the sign-in screen, when nobody is signed in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubServer(null)
    renderMenu(platformEnglish, '/')

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/me', expect.anything()))
    // Let the answer settle, so the absence is not just the loading state.
    await expectNothingHappened(() => expect(screen.queryByRole('button')).not.toBeInTheDocument())
  })

  it('shows the name of a signed-in person on the home page', async () => {
    stubServer(requester)
    renderMenu(platformEnglish, '/')

    expect(await screen.findByRole('button', { name: 'Requester User' })).toBeInTheDocument()
  })

  it('sends the browser to sign in and back to the current page', async () => {
    stubServer(null)
    renderMenu()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.signIn') }))

    expect(assignLocation).toHaveBeenCalledExactlyOnceWith(
      '/api/auth/sign-in?returnUrl=%2Fe2e%2Fnotes%3FpageSize%3D100',
    )
  })

  it('ends the session with the CSRF header, then goes to the sign-out address', async () => {
    const fetchMock = stubServer(requester)
    renderMenu()

    await userEvent.click(await screen.findByRole('button', { name: 'Requester User' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: text('shell.account.signOut') }))

    await waitFor(() => expect(assignLocation).toHaveBeenCalledExactlyOnceWith(signOutUrl))
    const [, init] = fetchMock.mock.calls.find(([input]) => input === '/api/auth/sign-out')!
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('X-Axis-Csrf')).toBe('1')
  })

  it('renders nothing when loading the user fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(requester)
    fetchMock.mockImplementation(async () => new Response(null, { status: 500 }))
    renderMenu()

    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    warn.mockRestore()
  })
})
