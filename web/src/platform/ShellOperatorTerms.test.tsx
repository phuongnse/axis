import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, type InitialEntry } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { assignLocation, reloadLocation } from './navigation'
import type { CurrentUser, OperatorTerms } from './currentUser'
import { Shell } from './Shell'
import type { AccountMenuIdentity } from './UserMenu'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { expectNothingHappened } from '../test/nothingHappened'
import { text } from '../test/texts'

vi.mock('./navigation', () => ({ assignLocation: vi.fn(), reloadLocation: vi.fn() }))

const catalogs = [{ texts: { ...platformEnglish, 'site.title': 'Workspace' }, fallbackTexts: {} }]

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

const termsDocument = { version: '4', url: 'https://legal.example.test/terms' }
const dpaDocument = { version: '3', url: 'https://legal.example.test/dpa' }
const privacy = { version: '7', url: 'https://legal.example.test/privacy' }

function waiting(operatorTerms: Partial<OperatorTerms>): CurrentUser {
  return { ...user, operatorTerms: { terms: null, dpa: null, privacy, ...operatorTerms } }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Answers `GET /api/me` with `me` (or fails it), and the acceptance with the next of `accepts`. */
function stubServer(me: CurrentUser | 'fails', accepts: number[] = [204]) {
  const answers = [...accepts]
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url === '/api/me') {
      return me === 'fails' ? json({ title: 'Broken' }, 500) : json(me)
    }
    if (url === '/api/me/operator-terms') {
      return new Response(null, { status: answers.shift() ?? 204 })
    }
    if (url === '/api/sites') {
      return json({ sites: [] })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function meCalls(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([input]) => String(input) === '/api/me')
}

function renderShell(options: { account?: AccountMenuIdentity; initialEntries?: InitialEntry[] } = {}) {
  return render(
    <MemoryRouter initialEntries={options.initialEntries ?? ['/']}>
      <ThemeModeProvider>
        <TextProvider catalogs={catalogs} development={false}>
          <Shell
            titleKey="site.title"
            navigation={[
              { key: 'home', path: '/', labelKey: 'site.title' },
              { key: 'notes', path: '/notes', labelKey: 'site.title' },
            ]}
            locales={['en']}
            locale="en"
            onLocaleChange={() => {}}
            legal={{ privacyUrl: 'https://legal.example.test/privacy', termsUrl: 'https://legal.example.test/terms' }}
            account={options.account}
          >
            <p>the page</p>
          </Shell>
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
}

describe('The operator terms in the shell', () => {
  beforeEach(() => {
    vi.mocked(reloadLocation).mockReset()
    vi.mocked(assignLocation).mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('draws only the acceptance page, names the documents that wait and posts their versions', async () => {
    const fetchMock = stubServer(waiting({ terms: termsDocument, dpa: dpaDocument }))
    renderShell()

    expect(await screen.findByRole('heading', { name: text('shell.operatorTerms.title') })).toBeInTheDocument()
    expect(screen.queryByText('the page')).toBeNull()
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.queryByRole('navigation', { name: text('shell.navigation.menu') })).toBeNull()
    expect(screen.getByRole('button', { name: text('shell.preferences.label') })).toBeInTheDocument()
    const legal = screen.getByRole('navigation', { name: text('shell.legal.label') })
    expect(within(legal).getByRole('link', { name: text('shell.legal.licences') })).toHaveAttribute('href', '/licences')

    const box = screen.getByRole('checkbox')
    expect(box.closest('label')).toHaveTextContent(
      text('shell.operatorTerms.accept.both', {
        terms: text('shell.operatorTerms.termsOfService'),
        dpa: text('shell.operatorTerms.dpa'),
      }),
    )
    expect(screen.getByRole('link', { name: text('shell.operatorTerms.termsOfService') })).toHaveAttribute(
      'href',
      termsDocument.url,
    )
    expect(screen.getByRole('link', { name: text('shell.operatorTerms.dpa') })).toHaveAttribute('href', dpaDocument.url)
    // The Privacy policy is told above the box, never on a line of its own under it.
    const policy = screen.getByRole('link', { name: text('shell.operatorTerms.privacyPolicy') })
    expect(policy).toHaveAttribute('href', privacy.url)
    expect(policy.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.activeElement).toBe(document.body)

    await userEvent.click(screen.getByRole('button', { name: text('shell.operatorTerms.continue') }))
    expect(await screen.findByText(text('shell.operatorTerms.required'))).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/me/operator-terms')).toEqual([])

    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: text('shell.operatorTerms.continue') }))
    await waitFor(() => expect(reloadLocation).toHaveBeenCalledTimes(1))
    const post = fetchMock.mock.calls.find(([input]) => String(input) === '/api/me/operator-terms')
    expect(post?.[1]).toMatchObject({ method: 'POST' })
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      termsVersion: '4',
      dpaVersion: '3',
      privacyVersion: '7',
    })
  })

  it.each([
    [
      'terms',
      waiting({ terms: termsDocument }),
      text('shell.operatorTerms.accept.terms', { terms: text('shell.operatorTerms.termsOfService') }),
      { termsVersion: '4', privacyVersion: '7' },
    ],
    [
      'the data processing agreement',
      waiting({ dpa: dpaDocument }),
      text('shell.operatorTerms.accept.dpa', { dpa: text('shell.operatorTerms.dpa') }),
      { dpaVersion: '3', privacyVersion: '7' },
    ],
  ])('names only the %s while only it waits', async (_name, current, sentence, body) => {
    const fetchMock = stubServer(current)
    renderShell()

    const box = await screen.findByRole('checkbox')
    expect(box.closest('label')).toHaveTextContent(sentence)
    const documentLinks = [text('shell.operatorTerms.termsOfService'), text('shell.operatorTerms.dpa')].flatMap(
      (name) => screen.queryAllByRole('link', { name }),
    )
    expect(documentLinks).toHaveLength(1)
    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: text('shell.operatorTerms.continue') }))
    await waitFor(() => expect(reloadLocation).toHaveBeenCalled())
    const post = fetchMock.mock.calls.find(([input]) => String(input) === '/api/me/operator-terms')
    expect(JSON.parse(String(post?.[1]?.body))).toEqual(body)
  })

  it('shows the error alert as the form message when saving fails, keeps the box ticked and hides it on a new try', async () => {
    stubServer(waiting({ terms: termsDocument }), [500, 204])
    renderShell()

    const box = await screen.findByRole('checkbox')
    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: text('shell.operatorTerms.continue') }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(text('shell.operatorTerms.failed'))
    expect(box).toBeChecked()
    expect(reloadLocation).not.toHaveBeenCalled()
    // The message comes first, under the title, before the text that introduces the task.
    const intro = screen.getByRole('link', { name: text('shell.operatorTerms.privacyPolicy') })
    expect(alert.compareDocumentPosition(intro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: text('shell.operatorTerms.continue') }))
    await waitFor(() => expect(reloadLocation).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('signs out from the page', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url === '/api/me') {
        return json(waiting({ terms: termsDocument }))
      }
      if (url === '/api/auth/sign-out') {
        return json({ signOutUrl: '/signed-out' })
      }
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderShell()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.account.signOut') }))
    await waitFor(() => expect(assignLocation).toHaveBeenCalledWith('/signed-out'))
  })

  it('opens the Licences page while terms wait', async () => {
    stubServer(waiting({ terms: termsDocument }))
    renderShell({ initialEntries: ['/licences'] })

    expect(await screen.findByText('the page')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: text('shell.operatorTerms.title') })).toBeNull()
  })

  it('draws the frame for a user with nothing waiting', async () => {
    stubServer(user)
    renderShell()

    expect(await screen.findByText('the page')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: text('shell.operatorTerms.title') })).toBeNull()
  })

  it('draws nothing before GET /api/me answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    )
    renderShell()

    await expectNothingHappened(() => {
      expect(screen.queryByText('the page')).toBeNull()
      expect(screen.queryByRole('heading', { name: text('shell.operatorTerms.title') })).toBeNull()
    })
  })

  it('draws the frame when GET /api/me fails', async () => {
    stubServer('fails')
    renderShell()

    expect(await screen.findByText('the page')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: text('shell.operatorTerms.title') })).toBeNull()
  })

  it('never asks for the user and draws the frame in a shell given an account', async () => {
    const fetchMock = stubServer(waiting({ terms: termsDocument }))
    renderShell({ account: { displayName: 'Ada Operator', signOut: () => {} } })

    expect(await screen.findByText('the page')).toBeInTheDocument()
    expect(screen.getByText('Ada Operator')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: text('shell.operatorTerms.title') })).toBeNull()
    expect(meCalls(fetchMock)).toHaveLength(0)
  })

  it('asks GET /api/me once for a page', async () => {
    const fetchMock = stubServer(user)
    renderShell()

    expect(await screen.findByText('the page')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: text('shell.appSwitcher.label') })).toBeInTheDocument()
    expect(meCalls(fetchMock)).toHaveLength(1)
  })
})
