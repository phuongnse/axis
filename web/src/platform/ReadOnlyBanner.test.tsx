import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import type { CurrentUser } from './currentUser'
import { formatValue } from './formatValue'
import { Shell } from './Shell'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { text } from '../test/texts'

const billingUrl = 'https://billing.example.test/tenants/quiz'
const navigation = [
  { key: 'home', path: '/', labelKey: 'nav.home' },
  { key: 'notes', path: '/e2e/notes', labelKey: 'nav.notes' },
]
const user: CurrentUser = {
  id: 'rita',
  displayName: 'Rita Reader',
  roles: ['reader'],
  studio: false,
  studioPublisher: false,
  studioCreate: false,
  studioPreviewHost: null,
  studioTest: false,
  studioAi: false,
  studioDeveloper: false,
  console: false,
  users: false,
  tenantStatus: 'readOnly',
  billingUrl: null,
  tenantExports: false,
  operatorTerms: null,
  pastDueUntil: null,
}

/** Stubs `GET /api/me` with `current`. Every other request is a 404. */
function stubMe(current: CurrentUser) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      input === '/api/me'
        ? new Response(JSON.stringify(current), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response(null, { status: 404 }),
    ),
  )
}

function renderShell(path: string, locale = 'en', texts: Record<string, string> = platformEnglish) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeModeProvider>
        <TextProvider
          catalogs={[
            {
              texts: { ...texts, 'site.title': 'Workspace', 'nav.home': 'Home', 'nav.notes': 'Notes' },
              fallbackTexts: texts,
            },
          ]}
          development={false}
        >
          <Shell
            titleKey="site.title"
            navigation={navigation}
            locales={['en', 'vi']}
            locale={locale}
            onLocaleChange={() => {}}
          >
            <p>Main content</p>
          </Shell>
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

const pastDueUntil = '2026-12-16T00:00:00Z'
const pastDue: CurrentUser = { ...user, users: true, tenantStatus: 'active', billingUrl, pastDueUntil }

function formattedDate(locale: string, texts: Record<string, string>) {
  return formatValue(
    { name: 'pastDueUntil', type: 'date' },
    '2026-12-16',
    {},
    { locale, text: (key) => texts[key] ?? key },
  )
}

describe('ReadOnlyBanner', () => {
  it.each(['/', '/e2e/notes'])('shows the banner with the billing link on %s for an administrator', async (path) => {
    stubMe({ ...user, users: true, billingUrl })
    renderShell(path)

    const banner = await screen.findByRole('alert')

    expect(banner).toHaveTextContent(text('shell.readOnly.title'))
    expect(banner).toHaveTextContent('nothing can change or run until it is paid')
    expect(screen.getByRole('link', { name: text('shell.readOnly.billing') })).toHaveAttribute('href', billingUrl)
  })

  it.each(['/', '/e2e/notes'])(
    'shows the banner without a link on %s when there is no billing address',
    async (path) => {
      stubMe(user)
      renderShell(path)

      expect(await screen.findByRole('alert')).toHaveTextContent(text('shell.readOnly.title'))
      expect(screen.queryByRole('link', { name: text('shell.readOnly.billing') })).not.toBeInTheDocument()
    },
  )

  it.each(['/', '/e2e/notes'])('shows no banner on %s while the tenant is active', async (path) => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ...user, tenantStatus: 'active' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderShell(path)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/me', expect.anything()))
    await screen.findByText('Main content')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('writes the banner in the locale', async () => {
    stubMe({ ...user, users: true, billingUrl })
    renderShell('/', 'vi', platformVietnamese)

    expect(await screen.findByRole('alert')).toHaveTextContent('Không gian làm việc này đang ở chế độ chỉ xem.')
    expect(screen.getByRole('link', { name: 'Mở trang thanh toán' })).toHaveAttribute('href', billingUrl)
  })

  it.each(['/', '/e2e/notes'])('shows the past-due banner with the date and the billing link on %s', async (path) => {
    stubMe(pastDue)
    renderShell(path)

    const banner = await screen.findByRole('alert')

    expect(banner).toHaveTextContent(text('shell.pastDue.title'))
    expect(banner).toHaveTextContent(text('shell.pastDue.description', { date: formattedDate('en', platformEnglish) }))
    expect(screen.getByRole('link', { name: text('shell.readOnly.billing') })).toHaveAttribute('href', billingUrl)
  })

  it('shows the past-due banner without a link when there is no billing address', async () => {
    stubMe({ ...pastDue, billingUrl: null })
    renderShell('/')

    expect(await screen.findByRole('alert')).toHaveTextContent(text('shell.pastDue.title'))
    expect(screen.queryByRole('link', { name: text('shell.readOnly.billing') })).not.toBeInTheDocument()
  })

  it('shows no banner to a user without a past-due date, such as a person who is not an administrator', async () => {
    stubMe({ ...pastDue, users: false, billingUrl: null, pastDueUntil: null })
    renderShell('/')

    await screen.findByText('Main content')
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('shows no banner for an administrator of an active tenant that is not past due', async () => {
    stubMe({ ...pastDue, pastDueUntil: null })
    renderShell('/')

    await screen.findByText('Main content')
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('shows the read-only banner, not the past-due one, for a read-only tenant', async () => {
    stubMe({ ...pastDue, tenantStatus: 'readOnly' })
    renderShell('/')

    expect(await screen.findByRole('alert')).toHaveTextContent(text('shell.readOnly.title'))
    expect(screen.queryByText(text('shell.pastDue.title'))).not.toBeInTheDocument()
  })

  it('writes the past-due banner in the locale', async () => {
    stubMe(pastDue)
    renderShell('/', 'vi', platformVietnamese)

    const banner = await screen.findByRole('alert')

    expect(banner).toHaveTextContent('Không gian làm việc này đã quá hạn thanh toán.')
    expect(banner).toHaveTextContent(`Hãy thanh toán trước ${formattedDate('vi', platformVietnamese)}`)
    expect(screen.getByRole('link', { name: 'Mở trang thanh toán' })).toHaveAttribute('href', billingUrl)
  })
})
