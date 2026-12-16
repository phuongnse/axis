import { ConfigProvider } from 'antd'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { packageStarter } from '../platform/packageStarters'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { chooseOption, formItem, hasFieldError } from '../test/antd'
import { expectSmallTable } from '../test/smallTable'
import { StudioNewPackage } from './StudioNewPackage'
import { StudioPackages } from './StudioPackages'
import { text } from '../test/texts'
import { NoticeProvider } from '../platform/NoticeProvider'

const files = '/api/studio/apps/Shop/package-files'
const fileRoute = (pkg: string, path: string) => `/api/studio/apps/Shop/packages/${pkg}/files/${path}`

const manifest = (id: string, language: string, label: string, version: string) =>
  JSON.stringify({ id, language, label, version })

afterEach(() => vi.unstubAllGlobals())

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/**
 * Stubs the list of two packages, `tools` with a manifest and two writes and `broken` with a manifest that is not JSON and no
 * write, and their reads.
 */
function stubPackages() {
  const fetchMock = vi.fn(async (input: string): Promise<Response> => {
    if (input === files) {
      return json({
        items: [
          { package: 'broken', path: 'axis-package.json', version: 'v1', updatedAt: null, updatedBy: null },
          { package: 'broken', path: 'index.js', version: 'v2', updatedAt: null, updatedBy: null },
          {
            package: 'tools',
            path: 'adapter.py',
            version: 'v3',
            updatedAt: '2026-11-03T08:00:00Z',
            updatedBy: { id: 'ada', name: 'Ada Lovelace' },
          },
          {
            package: 'tools',
            path: 'axis-package.json',
            version: 'v4',
            updatedAt: '2026-11-02T09:30:00Z',
            updatedBy: { id: 'linh', name: 'Linh Nguyen' },
          },
        ],
      })
    }
    if (input === '/api/me') {
      return json({ id: 'someone', displayName: 'Someone', roles: ['author'], users: false })
    }
    if (input === fileRoute('broken', 'axis-package.json')) {
      return json({ package: 'broken', path: 'axis-package.json', version: 'v1', content: '{ not json' })
    }
    if (input === fileRoute('tools', 'axis-package.json')) {
      return json({
        package: 'tools',
        path: 'axis-package.json',
        version: 'v4',
        content: manifest('tools', 'python', 'Purchasing tools', '1.2.0'),
      })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderInRouter(content: React.ReactNode) {
  return render(
    // Without motion a closed dialog leaves the document at once, as jsdom runs no animations.
    <ConfigProvider theme={{ token: { motion: false } }}>
      <MemoryRouter>
        <NoticeProvider>
          <ThemeModeProvider>
            <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
              {content}
            </TextProvider>
          </ThemeModeProvider>
        </NoticeProvider>
      </MemoryRouter>
    </ConfigProvider>,
  )
}

describe('StudioPackages', () => {
  it('lists one row for each package folder with its label, id, language and version from its manifest', async () => {
    stubPackages()
    renderInRouter(<StudioPackages application="Shop" folderRevision={0} />)

    const table = await screen.findByTestId('studio-packages')
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([
      text('shell.studio.packages.label'),
      text('shell.studio.id'),
      text('shell.studio.packages.language'),
      text('shell.studio.packages.version'),
      text('shell.table.updated'),
      text('shell.table.updatedBy'),
    ])
    const tools = (await within(table).findByTestId('studio-package-tools')).closest('tr')!
    const toolsCells = within(tools).getAllByRole('cell')
    expect(toolsCells.slice(0, 4).map((cell) => cell.textContent)).toEqual([
      'Purchasing tools',
      'tools',
      'Python',
      '1.2.0',
    ])
    // Updated and Updated by come from the newest write of the package's files, and are the last cells.
    expect(toolsCells).toHaveLength(6)
    expect(toolsCells[4].querySelector('time')?.getAttribute('datetime')).toBe('2026-11-03T08:00:00Z')
    expect(toolsCells[5]).toHaveTextContent('Ada Lovelace')
    expect(within(tools).getByRole('link', { name: 'Purchasing tools' })).toHaveAttribute(
      'href',
      '/studio?app=Shop&view=packages&package=tools',
    )
    // A manifest that is not JSON still gives a row, with the id as the label, and a package with no write shows the dash.
    const broken = within(table).getByTestId('studio-package-broken').closest('tr')!
    expect(
      within(broken)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['broken', 'broken', '—', '—', '—', '—'])
    expect(within(table).getAllByTestId(/^studio-package-/)).toHaveLength(2)
  })

  it('shows every package as a small table, with no view controls, header sort or pager', async () => {
    stubPackages()
    renderInRouter(<StudioPackages application="Shop" folderRevision={0} />)

    const table = await screen.findByTestId('studio-packages')
    await within(table).findByTestId('studio-package-tools')
    expectSmallTable(table)
  })

  it('shows the empty text for an application with no package', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ items: [] })),
    )
    renderInRouter(<StudioPackages application="Shop" folderRevision={0} />)

    expect(await screen.findByText(text('shell.studio.packages.empty'))).toBeInTheDocument()
  })

  it('shows the load failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ title: 'No.' }, 500)),
    )
    renderInRouter(<StudioPackages application="Shop" folderRevision={0} />)

    expect(await screen.findByTestId('studio-packages-load-error')).toHaveTextContent(
      text('shell.studio.packages.failed'),
    )
    warn.mockRestore()
  })
})

describe('StudioNewPackage', () => {
  type Write = { path: string; ifNoneMatch: string | null; body: { content: string } }

  /** Stubs the package file routes. `answer` gives each write's status, by the order of the writes. */
  function stubWrites(answer: (index: number) => number = () => 200) {
    const writes: Write[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const index = writes.length
        writes.push({
          path: input.slice(input.indexOf('/files/') + '/files/'.length),
          ifNoneMatch: new Headers(init!.headers).get('If-None-Match'),
          body: JSON.parse(init!.body as string),
        })
        const status = answer(index)
        return status === 200 ? json({ version: `v${index}`, diagnostics: [] }) : json({ title: 'No.' }, status)
      }),
    )
    return writes
  }

  async function fill(id: string, language: string | null) {
    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.newPackage.button') }))
    await userEvent.type(screen.getByRole('textbox', { name: text('shell.studio.newPackage.id') }), id)
    if (language !== null) {
      await chooseOption(
        language,
        formItem(screen.getByRole('combobox', { name: text('shell.studio.newPackage.language') })),
      )
    }
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.newResource.create') }))
  }

  it("writes each file of the language's starter with If-None-Match, the manifest first, and calls onCreated", async () => {
    const writes = stubWrites()
    const onCreated = vi.fn()
    renderInRouter(<StudioNewPackage application="Shop" onCreated={onCreated} />)

    await fill('purchasing-tools', 'TypeScript')

    const starter = packageStarter('node', 'purchasing-tools')
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
    expect(writes.map((write) => write.path)).toEqual([
      'axis-package.json',
      'index.js',
      'package.json',
      'package-lock.json',
    ])
    expect([...writes.map((write) => write.path)].sort()).toEqual(Object.keys(starter).sort())
    for (const write of writes) {
      expect(write.ifNoneMatch).toBe('*')
      expect(write.body.content).toBe(starter[write.path])
    }
    expect(onCreated).toHaveBeenCalledWith([])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('writes a C# starter under the package route, with its project file named after the id', async () => {
    const writes = stubWrites()
    renderInRouter(<StudioNewPackage application="Shop" onCreated={vi.fn()} />)

    await fill('purchasing-tools', 'C#')

    await waitFor(() => expect(writes.length).toBeGreaterThan(1))
    expect(writes[0].path).toBe('axis-package.json')
    expect(writes.map((write) => write.path)).toContain('PurchasingTools.csproj')
  })

  it('shows an existing id under the id field, keeps the dialog open and sends no other file', async () => {
    const writes = stubWrites(() => 409)
    const onCreated = vi.fn()
    renderInRouter(<StudioNewPackage application="Shop" onCreated={onCreated} />)

    await fill('tools', 'Python')

    expect(await screen.findByText(text('shell.studio.newPackage.exists'))).toBeInTheDocument()
    expect(hasFieldError(screen.getByRole('textbox', { name: text('shell.studio.newPackage.id') }))).toBe(true)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(writes.map((write) => write.path)).toEqual(['axis-package.json'])
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('refuses an id the manifest schema does not allow before it sends anything', async () => {
    const writes = stubWrites()
    renderInRouter(<StudioNewPackage application="Shop" onCreated={vi.fn()} />)

    await fill('Tools', 'Python')

    expect(await screen.findByText(text('shell.studio.newPackage.idInvalid'))).toBeInTheDocument()
    expect(writes).toHaveLength(0)
  })

  it('asks for the id and the language on Create and sends nothing', async () => {
    const writes = stubWrites()
    renderInRouter(<StudioNewPackage application="Shop" onCreated={vi.fn()} />)

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.newPackage.button') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.newResource.create') }))

    expect(await screen.findByText(text('shell.studio.newPackage.idRequired'))).toBeInTheDocument()
    expect(screen.getByText(text('shell.studio.newPackage.languageRequired'))).toBeInTheDocument()
    expect(writes).toHaveLength(0)
  })

  it('keeps the dialog open on a failure after the manifest, and still tells the page so the list loads again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubWrites((index) => (index === 0 ? 200 : 500))
    const onCreated = vi.fn()
    renderInRouter(<StudioNewPackage application="Shop" onCreated={onCreated} />)

    await fill('tools', 'Python')

    expect(await screen.findByText(text('shell.studio.newPackage.failed'))).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onCreated).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
