import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { designTokensFor } from '../platform/designTokens'
import {
  addOwnAiConnection,
  changeOwnAiConnection,
  fetchOwnAiConnections,
  removeOwnAiConnection,
  type OwnAiConnection,
} from '../platform/ownAiConnections'
import { fetchOwnSecrets, type OwnSecret } from '../platform/ownSecrets'
import { TextProvider } from '../platform/TextProvider'
import { dialogBox, dialogFooter, formMessages, hasFieldError } from '../test/antd'
import { expectSmallTable, headingRowOf } from '../test/smallTable'
import { text } from '../test/texts'
import { AccountPage } from './AccountPage'
import { PlatformContext, type Platform } from './context'

vi.mock('../platform/ownAiConnections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../platform/ownAiConnections')>()),
  addOwnAiConnection: vi.fn(),
  changeOwnAiConnection: vi.fn(),
  fetchOwnAiConnections: vi.fn(),
  removeOwnAiConnection: vi.fn(),
}))
vi.mock('../platform/ownSecrets')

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

const connections: OwnAiConnection[] = [
  {
    id: '0198f3a0-0000-7000-8000-000000000001',
    name: 'Claude work',
    provider: 'anthropic',
    endpoint: null,
    secretName: 'OPENAI_KEY',
    updatedAt: '2026-11-03T10:00:00Z',
    lastUsedAt: '2026-11-04T10:00:00Z',
  },
  {
    id: '0198f3a0-0000-7000-8000-000000000002',
    name: 'Local',
    provider: 'openai-compatible',
    endpoint: 'http://localhost:11434',
    secretName: 'OLD_KEY',
    updatedAt: '2026-11-02T10:00:00Z',
    lastUsedAt: null,
  },
]

// OLD_KEY was removed after Local named it.
const secrets: OwnSecret[] = [{ name: 'OPENAI_KEY', updatedAt: '2026-11-03T10:00:00Z', lastUsedAt: null }]

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** `GET /api/me` answers the person's id. The other routes of the page answer 404, so its other tabs stay empty. */
function stubServer() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      input === '/api/me' ? json({ id: 'person-1' }) : new Response(null, { status: 404 }),
    ),
  )
}

function Location() {
  const { pathname, search } = useLocation()
  return <output data-testid="location">{pathname + search}</output>
}

function renderAi(entry = '/account?tab=ai') {
  render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <MemoryRouter initialEntries={[entry]}>
          <AccountPage />
          <Location />
        </MemoryRouter>
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

const addButton = () => screen.findByRole('button', { name: text('shell.account.ai.add') })
const location = () => screen.getByTestId('location').textContent

/** The dialog's field by its label, which carries the required asterisk after the text. */
const textbox = (dialog: HTMLElement, key: 'shell.account.ai.name' | 'shell.account.ai.endpoint') =>
  within(dialog).getByRole('textbox', { name: new RegExp(`^${text(key)}\\*?$`) })

async function openAdd() {
  await userEvent.click(await addButton())
  return screen.findByRole('dialog', { name: text('shell.account.ai.addTitle') })
}

const finish = (dialog: HTMLElement, key: 'shell.account.ai.addFinish' | 'shell.account.ai.save') =>
  userEvent.click(within(dialogFooter(dialog)).getByRole('button', { name: text(key) }))

beforeEach(() => {
  vi.mocked(fetchOwnAiConnections).mockReset().mockResolvedValue(connections)
  vi.mocked(addOwnAiConnection).mockReset().mockResolvedValue(201)
  vi.mocked(changeOwnAiConnection).mockReset().mockResolvedValue(204)
  vi.mocked(removeOwnAiConnection).mockReset().mockResolvedValue(204)
  vi.mocked(fetchOwnSecrets).mockReset().mockResolvedValue(secrets)
  stubServer()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AccountAi', () => {
  it('shows the table as loading with Add on the heading row, then the rows with every column', async () => {
    let done: (rows: OwnAiConnection[]) => void = () => {}
    vi.mocked(fetchOwnAiConnections).mockReturnValue(new Promise((resolve) => (done = resolve)))
    renderAi()

    const region = await screen.findByRole('region', { name: text('shell.account.ai.title') })
    expect(region.querySelector('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
    const add = within(headingRowOf(region)).getByRole('button', { name: text('shell.account.ai.add') })

    done(connections)

    expect(await screen.findByText('Claude work')).toBeInTheDocument()
    expect(region.querySelector('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
    expect(within(headingRowOf(region)).getByRole('button', { name: text('shell.account.ai.add') })).toBe(add)
    expectSmallTable(region)
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent)
    expect(headers).toEqual(
      expect.arrayContaining(
        (['name', 'provider', 'endpoint', 'secret', 'lastUsed'] as const).map((key) => text(`shell.account.ai.${key}`)),
      ),
    )
    // Updated is the last data column, right before the row actions, and a person's own connection has no Updated by.
    const updated = headers.indexOf(text('shell.table.updated'))
    expect(updated).toBeGreaterThan(headers.indexOf(text('shell.account.ai.lastUsed')))
    expect(headers[updated + 1]).toBe(text('shell.table.rowActions'))
    expect(headers).not.toContain(text('shell.table.updatedBy'))
    const work = screen.getByText('Claude work').closest('tr')!
    expect(work.cells[updated].querySelector('time')?.getAttribute('datetime')).toBe(connections[0].updatedAt)
    expect(within(work).getByText(text('shell.account.ai.providerAnthropic'))).toBeInTheDocument()
    expect(within(work).getByText('OPENAI_KEY')).toBeInTheDocument()
    // Work has no endpoint, so its endpoint is a dash.
    expect(within(work).getByText('—')).toBeInTheDocument()
    const local = screen.getByText('Local').closest('tr')!
    expect(within(local).getByText(text('shell.account.ai.providerOpenAiCompatible'))).toBeInTheDocument()
    expect(within(local).getByText('http://localhost:11434')).toBeInTheDocument()
  })

  it('shows the empty text when the person has no connection', async () => {
    vi.mocked(fetchOwnAiConnections).mockResolvedValue([])
    renderAi()

    expect(await screen.findByText(text('shell.account.ai.empty'))).toBeInTheDocument()
  })

  it('shows the failure inside the table and keeps Add on the heading row after a failed load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(fetchOwnAiConnections).mockRejectedValue(new Error('down'))
    renderAi()

    expect(await screen.findByTestId('ai-connections-error')).toHaveTextContent(text('shell.account.ai.loadFailed'))
    const region = screen.getByRole('region', { name: text('shell.account.ai.title') })
    expect(within(headingRowOf(region)).getByRole('button', { name: text('shell.account.ai.add') })).toBeInTheDocument()
    expectSmallTable(region)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    warn.mockRestore()
  })

  it('adds a connection in a medium dialog with an empty endpoint and secret sent as null, then loads the list again', async () => {
    renderAi()
    const dialog = await openAdd()
    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.medium}px` })

    await userEvent.type(textbox(dialog, 'shell.account.ai.name'), '  Personal ')
    await finish(dialog, 'shell.account.ai.addFinish')

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(addOwnAiConnection).toHaveBeenCalledWith({
      name: 'Personal',
      provider: 'anthropic',
      endpoint: null,
      secretName: null,
    })
    await waitFor(() => expect(fetchOwnAiConnections).toHaveBeenCalledTimes(2))
  })

  it('asks for a name and refuses an endpoint that is not http or https, and sends nothing', async () => {
    renderAi()
    const dialog = await openAdd()

    await finish(dialog, 'shell.account.ai.addFinish')
    expect(await within(dialog).findByText(text('shell.account.ai.nameRequired'))).toBeInTheDocument()

    await userEvent.type(textbox(dialog, 'shell.account.ai.name'), 'Bad')
    await userEvent.type(textbox(dialog, 'shell.account.ai.endpoint'), 'ftp://example.test')
    await finish(dialog, 'shell.account.ai.addFinish')

    expect(await within(dialog).findByText(text('shell.account.ai.endpointInvalid'))).toBeInTheDocument()
    expect(addOwnAiConnection).not.toHaveBeenCalled()
  })

  it('shows a 409 under Name as a refusal that clears when the name is edited', async () => {
    vi.mocked(addOwnAiConnection).mockResolvedValue(409)
    renderAi()
    const dialog = await openAdd()
    await userEvent.type(textbox(dialog, 'shell.account.ai.name'), 'Claude work')
    await finish(dialog, 'shell.account.ai.addFinish')

    const refusal = await within(dialog).findByText(text('shell.account.ai.nameTaken'))
    const name = textbox(dialog, 'shell.account.ai.name')
    expect(hasFieldError(name)).toBe(true)
    expect(formMessages(name)).toContainElement(refusal)
    expect(screen.queryByTestId('ai-connection-error')).not.toBeInTheDocument()

    await userEvent.type(name, '2')

    await waitFor(() => expect(within(dialog).queryByText(text('shell.account.ai.nameTaken'))).not.toBeInTheDocument())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each([
    ['throws', () => vi.mocked(addOwnAiConnection).mockRejectedValue(new Error('down'))],
    ['answers 500', () => vi.mocked(addOwnAiConnection).mockResolvedValue(500)],
  ])('keeps the Add dialog open with an error when the save %s', async (_name, arrange) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    arrange()
    renderAi()
    const dialog = await openAdd()
    await userEvent.type(textbox(dialog, 'shell.account.ai.name'), 'Claude work')
    await finish(dialog, 'shell.account.ai.addFinish')

    expect(await within(dialog).findByTestId('ai-connection-error')).toHaveTextContent(
      text('shell.account.ai.saveFailed'),
    )
    expect(fetchOwnAiConnections).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('opens Edit from the Name link with the values filled in, and Save clears connection from the address', async () => {
    renderAi()
    const link = await screen.findByRole('link', { name: 'Local' })
    expect(link).toHaveAttribute('href', `/account?tab=ai&connection=${connections[1].id}`)

    await userEvent.click(link)

    const dialog = await screen.findByRole('dialog', { name: text('shell.account.ai.editTitle', { name: 'Local' }) })
    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.medium}px` })
    expect(location()).toBe(`/account?tab=ai&connection=${connections[1].id}`)
    expect(textbox(dialog, 'shell.account.ai.name')).toHaveValue('Local')
    expect(textbox(dialog, 'shell.account.ai.endpoint')).toHaveValue('http://localhost:11434')
    expect(within(dialog).getByText(text('shell.account.ai.providerOpenAiCompatible'))).toBeInTheDocument()
    // The secret was removed, so the select still shows the name it was saved with.
    expect(within(dialog).getByText('OLD_KEY')).toBeInTheDocument()

    await userEvent.clear(textbox(dialog, 'shell.account.ai.endpoint'))
    await finish(dialog, 'shell.account.ai.save')

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(changeOwnAiConnection).toHaveBeenCalledWith(connections[1].id, {
      name: 'Local',
      provider: 'openai-compatible',
      endpoint: null,
      secretName: 'OLD_KEY',
    })
    expect(location()).toBe('/account?tab=ai')
    await waitFor(() => expect(fetchOwnAiConnections).toHaveBeenCalledTimes(2))
  })

  it("keeps the address's other parameters in the Name link, and Cancel clears only connection", async () => {
    renderAi('/account?tab=ai&other=1')
    const link = await screen.findByRole('link', { name: 'Claude work' })
    expect(link).toHaveAttribute('href', `/account?tab=ai&other=1&connection=${connections[0].id}`)

    await userEvent.click(link)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.ai.cancel') }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(location()).toBe('/account?tab=ai&other=1')
    expect(changeOwnAiConnection).not.toHaveBeenCalled()
  })

  it('opens Edit from an address with a known connection', async () => {
    renderAi(`/account?tab=ai&connection=${connections[0].id}`)

    expect(
      await screen.findByRole('dialog', { name: text('shell.account.ai.editTitle', { name: 'Claude work' }) }),
    ).toBeInTheDocument()
  })

  it('opens no dialog when the connection in the address is not in the list', async () => {
    renderAi('/account?tab=ai&connection=missing')

    expect(await screen.findByText('Claude work')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('gives each row Remove alone, with no Edit button', async () => {
    renderAi()
    const row = (await screen.findByText('Claude work')).closest('tr')!

    expect(within(row).getByRole('button', { name: text('shell.account.ai.remove') })).toBeInTheDocument()
    expect(within(row).getAllByRole('button')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^(edit|sửa)/i })).not.toBeInTheDocument()
  })

  it('ends the Secret list with Manage secrets…, a link to the Secrets tab that closes Add', async () => {
    renderAi()
    const dialog = await openAdd()

    await userEvent.click(
      within(dialog).getByRole('combobox', { name: new RegExp(`^${text('shell.account.ai.secret')}`) }),
    )
    const manage = await screen.findByRole('link', { name: text('shell.account.ai.manageSecrets') })
    expect(manage).toHaveAttribute('href', '/account?tab=secrets')
    expect(screen.getAllByTitle('OPENAI_KEY').length).toBeGreaterThan(0)

    await userEvent.click(manage)

    await waitFor(() => expect(location()).toBe('/account?tab=secrets'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows a Missing tag beside a secret that was removed, and none beside one that exists', async () => {
    renderAi()
    const local = (await screen.findByText('Local')).closest('tr')!
    const work = screen.getByText('Claude work').closest('tr')!

    expect(within(local).getByText('OLD_KEY')).toBeInTheDocument()
    expect(await within(local).findByText(text('shell.account.ai.missing'))).toHaveAttribute('data-tone', 'attention')
    expect(within(work).queryByText(text('shell.account.ai.missing'))).not.toBeInTheDocument()
  })

  it('shows no Missing tag when the secrets could not be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(fetchOwnSecrets).mockRejectedValue(new Error('down'))
    renderAi()

    expect(await screen.findByText('OLD_KEY')).toBeInTheDocument()
    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(screen.queryByText(text('shell.account.ai.missing'))).not.toBeInTheDocument()
    warn.mockRestore()
  })

  it('removes a connection after a small destructive confirmation and loads the list again', async () => {
    renderAi()
    const row = (await screen.findByText('Claude work')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: text('shell.account.ai.remove') }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(text('shell.account.ai.removeTitle', { name: 'Claude work' }))).toBeInTheDocument()
    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.small}px` })
    expect(within(dialog).getByText(text('shell.account.ai.removeBody'))).toBeInTheDocument()
    expect(removeOwnAiConnection).not.toHaveBeenCalled()
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.ai.removeFinish') }),
    )

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(removeOwnAiConnection).toHaveBeenCalledWith(connections[0].id)
    await waitFor(() => expect(fetchOwnAiConnections).toHaveBeenCalledTimes(2))
  })

  it('keeps the Remove confirmation open with an error when the remove fails, and sends nothing more on Cancel', async () => {
    vi.mocked(removeOwnAiConnection).mockResolvedValue(500)
    renderAi()
    const row = (await screen.findByText('Claude work')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: text('shell.account.ai.remove') }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.ai.removeFinish') }),
    )

    expect(await within(dialog).findByTestId('ai-connection-remove-error')).toHaveTextContent(
      text('shell.account.ai.removeFailed'),
    )
    expect(fetchOwnAiConnections).toHaveBeenCalledTimes(1)

    await userEvent.click(within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.ai.cancel') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(removeOwnAiConnection).toHaveBeenCalledTimes(1)
  })
})
