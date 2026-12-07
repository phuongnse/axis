import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { axisLicenceUrl, axisSourceUrl, type Licences } from '../platform/licences'
import { expectTitleAloneInBand } from '../test/pageBand'
import { isSignInNeeded } from '../platform/signInNeeded'
import { TextProvider } from '../platform/TextProvider'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { LicencesPage } from './LicencesPage'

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

const publicLicences: Licences = {
  npm: [{ name: 'react', licence: 'MIT' }],
  nuget: [{ name: 'Npgsql', licence: 'PostgreSQL' }],
}

const privateLicences: Licences = {
  npm: [{ name: 'react', version: '19.0.0', licence: 'MIT' }],
  nuget: [{ name: 'Npgsql', version: '2.0.0', licence: 'PostgreSQL' }],
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const unauthorized = () => json({ title: 'Sign in to read or write this data.', status: 401 }, 401)

/** Stubs `fetch` with the three calls the page makes. */
function stubServer({
  licences,
  about,
  fallback = publicLicences,
}: {
  licences: () => Response
  about: () => Response
  fallback?: Licences
}) {
  const fetchMock = vi.fn(async (input: string) => {
    if (input === '/api/licences') {
      return licences()
    }
    if (input === '/api/about') {
      return about()
    }
    if (input === '/licences.json') {
      return json(fallback)
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderPage(address = '/licences') {
  render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <MemoryRouter initialEntries={[address]}>
          <LicencesPage />
        </MemoryRouter>
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

const link = (name: string) => screen.getByRole('link', { name })

describe('LicencesPage', () => {
  it('holds the title alone in the band', async () => {
    stubServer({ licences: unauthorized, about: unauthorized })
    renderPage()

    await screen.findByText('react')

    expectTitleAloneInBand(text('shell.licences.title'))
  })

  it('shows names and licences without versions to an anonymous visitor, and never asks to sign in', async () => {
    const fetchMock = stubServer({ licences: unauthorized, about: unauthorized })

    renderPage()

    expect(await screen.findByText('react')).toBeInTheDocument()
    expect(screen.getByText('Npgsql')).toBeInTheDocument()
    expect(screen.getByText('MIT')).toBeInTheDocument()
    expect(screen.getByText('PostgreSQL')).toBeInTheDocument()
    expect(screen.queryByText('19.0.0')).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: text('shell.licences.version') })).not.toBeInTheDocument()
    expect(link(text('shell.licences.source'))).toHaveAttribute('href', axisSourceUrl)
    expect(link(text('shell.licences.licenceText'))).toHaveAttribute('href', axisLicenceUrl)
    expect(link('MIT')).toHaveAttribute('href', 'https://spdx.org/licenses/MIT.html')
    expect(isSignInNeeded()).toBe(false)
    expect(fetchMock).toHaveBeenCalledWith('/licences.json', expect.anything())
  })

  it('shows the versions to a signed-in person, and links the source at the commit the version names', async () => {
    stubServer({
      licences: () => json(privateLicences),
      about: () => json({ version: '0.1.0+749b198abc' }),
    })

    renderPage()

    expect(await screen.findByText('19.0.0')).toBeInTheDocument()
    expect(screen.getByText('2.0.0')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader', { name: text('shell.licences.version') })).toHaveLength(2)
    expect(link(text('shell.licences.source'))).toHaveAttribute('href', `${axisSourceUrl}/tree/749b198abc`)
  })

  it('names the server version beside the licence and source links of a signed-in person', async () => {
    stubServer({ licences: () => json(privateLicences), about: () => json({ version: '0.1.0' }) })

    renderPage()

    const version = await screen.findByText(text('shell.licences.serverVersion', { version: '0.1.0' }))
    expect(version).toBeVisible()
    expect(version.parentElement).toBe(link(text('shell.licences.source')).parentElement)
  })

  it('shows no server version to an anonymous visitor', async () => {
    stubServer({ licences: unauthorized, about: unauthorized })

    renderPage()

    await screen.findByText('react')
    expect(screen.queryByTestId('licences-server-version')).toBeNull()
  })

  it('links the repository root when the version names no commit', async () => {
    stubServer({ licences: () => json(privateLicences), about: () => json({ version: '0.1.0' }) })

    renderPage()

    await screen.findByText('19.0.0')
    expect(link(text('shell.licences.source'))).toHaveAttribute('href', axisSourceUrl)
  })

  it('filters both lists by name or licence', async () => {
    stubServer({ licences: unauthorized, about: unauthorized })
    renderPage()
    await screen.findByText('react')

    await userEvent.type(screen.getByRole('textbox', { name: text('shell.licences.search') }), 'postgres')

    expect(screen.queryByText('react')).not.toBeInTheDocument()
    expect(screen.getByText('Npgsql')).toBeInTheDocument()

    await userEvent.clear(screen.getByRole('textbox', { name: text('shell.licences.search') }))
    await userEvent.type(screen.getByRole('textbox', { name: text('shell.licences.search') }), 'mit')

    expect(
      within(screen.getByRole('region', { name: text('shell.licences.npm') })).getByText('react'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Npgsql')).not.toBeInTheDocument()
  })

  it('narrows one list by its own filter in the address and leaves the other list whole', async () => {
    stubServer({
      licences: () =>
        json({
          npm: [
            { name: 'react', licence: 'MIT' },
            { name: 'vite', licence: 'MIT' },
          ],
          nuget: [
            { name: 'Npgsql', licence: 'PostgreSQL' },
            { name: 'Serilog', licence: 'Apache-2.0' },
          ],
        }),
      about: unauthorized,
    })
    const filter = encodeURIComponent(JSON.stringify({ all: [{ field: 'name', op: 'eq', value: 'react' }] }))
    renderPage(`/licences?npm.filter=${filter}`)

    await screen.findByText('react')
    const npm = screen.getByRole('region', { name: text('shell.licences.npm') })
    const nuget = screen.getByRole('region', { name: text('shell.licences.nuget') })
    expect(within(npm).getByText('react')).toBeInTheDocument()
    expect(within(npm).queryByText('vite')).not.toBeInTheDocument()
    expect(within(nuget).getByText('Npgsql')).toBeInTheDocument()
    expect(within(nuget).getByText('Serilog')).toBeInTheDocument()
  })

  it('shows the npm and NuGet lists as two parts, one above the other, with a rule between', async () => {
    stubServer({ licences: unauthorized, about: unauthorized })
    renderPage()
    await screen.findByText('react')

    for (const name of [text('shell.licences.npm'), text('shell.licences.nuget')]) {
      expect(within(screen.getByRole('region', { name })).getByRole('heading', { level: 2, name })).toBeVisible()
    }
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('puts the licence link and the source link side by side', async () => {
    stubServer({ licences: unauthorized, about: unauthorized })
    renderPage()
    await screen.findByText('react')

    const parent = link(text('shell.licences.licenceText')).parentElement!

    expect(link(text('shell.licences.source')).parentElement).toBe(parent)
  })

  it('shows an error when the list fails for a reason other than 401', async () => {
    stubServer({
      licences: () => json({ title: 'The licence list was not built.', status: 404 }, 404),
      about: unauthorized,
    })

    renderPage()

    await waitFor(() =>
      expect(screen.getByTestId('licences-error')).toHaveTextContent(text('shell.licences.loadFailed')),
    )
    expect(screen.queryByText('react')).not.toBeInTheDocument()
  })
})
