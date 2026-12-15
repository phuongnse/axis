import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { designTokensFor } from '../platform/designTokens'
import { addOwnSecret, changeOwnSecret, fetchOwnSecrets, removeOwnSecret, type OwnSecret } from '../platform/ownSecrets'
import { TextProvider } from '../platform/TextProvider'
import { dialogBox, dialogFooter, formMessages, hasFieldError } from '../test/antd'
import { expectSmallTable, headingRowOf } from '../test/smallTable'
import { text } from '../test/texts'
import { AccountPage } from './AccountPage'
import { PlatformContext, type Platform } from './context'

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

const personId = 'person-1'

const secrets: OwnSecret[] = [
  { name: 'GITHUB_TOKEN', updatedAt: '2026-11-02T10:00:00Z', lastUsedAt: null },
  { name: 'OPENAI_KEY', updatedAt: '2026-11-03T10:00:00Z', lastUsedAt: '2026-11-04T10:00:00Z' },
]

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** `GET /api/me` answers the person's id. The other routes of the page answer 404, so its other tabs stay empty. */
function stubServer() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      input === '/api/me' ? json({ id: personId }) : new Response(null, { status: 404 }),
    ),
  )
}

function renderSecrets() {
  render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <MemoryRouter initialEntries={['/account?tab=secrets']}>
          <AccountPage />
        </MemoryRouter>
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

const addButton = () => screen.findByRole('button', { name: text('shell.account.secrets.add') })

async function openAdd() {
  await userEvent.click(await addButton())
  return screen.findByRole('dialog', { name: text('shell.account.secrets.addTitle') })
}

/** The dialog's field by its label, which carries the required asterisk after the text. */
const field = (dialog: HTMLElement, key: 'shell.account.secrets.name' | 'shell.account.secrets.value') =>
  within(dialog).getByRole('textbox', { name: new RegExp(`^${text(key)}\\*?$`) })

beforeEach(() => {
  vi.mocked(fetchOwnSecrets).mockReset().mockResolvedValue(secrets)
  vi.mocked(addOwnSecret).mockReset().mockResolvedValue(201)
  vi.mocked(changeOwnSecret).mockReset().mockResolvedValue(204)
  vi.mocked(removeOwnSecret).mockReset().mockResolvedValue(204)
  stubServer()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('AccountSecrets', () => {
  it('shows the table as loading with Add on the heading row, then the rows with no part of a value', async () => {
    let finish: (rows: OwnSecret[]) => void = () => {}
    vi.mocked(fetchOwnSecrets).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderSecrets()

    const region = await screen.findByRole('region', { name: text('shell.account.secrets.title') })
    expect(region.querySelector('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
    const add = within(headingRowOf(region)).getByRole('button', { name: text('shell.account.secrets.add') })

    finish(secrets)

    expect(await screen.findByText('OPENAI_KEY')).toBeInTheDocument()
    expect(region.querySelector('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
    expect(within(headingRowOf(region)).getByRole('button', { name: text('shell.account.secrets.add') })).toBe(add)
    expectSmallTable(region)
    expect(screen.getByText('GITHUB_TOKEN')).toBeInTheDocument()
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent)
    expect(headers).toEqual(expect.arrayContaining([text('shell.account.secrets.name')]))
    // Updated is the last data column, right before the row actions, and a person's own secret has no Updated by.
    const updated = headers.indexOf(text('shell.table.updated'))
    expect(updated).toBeGreaterThan(headers.indexOf(text('shell.account.secrets.lastUsed')))
    expect(headers[updated + 1]).toBe(text('shell.table.rowActions'))
    expect(headers).not.toContain(text('shell.table.updatedBy'))
    // GITHUB_TOKEN was never used, so its Last used is a dash, and its Updated is the time through EventTime.
    const github = screen.getByText('GITHUB_TOKEN').closest('tr')!
    expect(within(github).getByText('—')).toBeInTheDocument()
    expect(github.cells[updated].querySelector('time')?.getAttribute('datetime')).toBe(secrets[0].updatedAt)
  })

  it('shows the empty text when the person has no secret', async () => {
    vi.mocked(fetchOwnSecrets).mockResolvedValue([])
    renderSecrets()

    expect(await screen.findByText(text('shell.account.secrets.empty'))).toBeInTheDocument()
  })

  it('shows the failure inside the table and keeps Add on the heading row after a failed load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(fetchOwnSecrets).mockRejectedValue(new Error('down'))
    renderSecrets()

    const failure = await screen.findByTestId('secrets-error')
    expect(failure).toHaveTextContent(text('shell.account.secrets.loadFailed'))
    const region = screen.getByRole('region', { name: text('shell.account.secrets.title') })
    expect(
      within(headingRowOf(region)).getByRole('button', { name: text('shell.account.secrets.add') }),
    ).toBeInTheDocument()
    expectSmallTable(region)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    warn.mockRestore()
  })

  it('adds a secret in a medium dialog, closes it and loads the list again', async () => {
    renderSecrets()
    const dialog = await openAdd()
    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.medium}px` })

    await userEvent.type(field(dialog, 'shell.account.secrets.name'), 'api_key')
    await userEvent.type(field(dialog, 'shell.account.secrets.value'), ' v ')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.addFinish') }),
    )

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(addOwnSecret).toHaveBeenCalledWith(personId, 'api_key', ' v ')
    await waitFor(() => expect(fetchOwnSecrets).toHaveBeenCalledTimes(2))
  })

  it('asks for a name and a value, and a name that breaks the pattern, and sends nothing', async () => {
    renderSecrets()
    const dialog = await openAdd()

    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.addFinish') }),
    )
    expect(await within(dialog).findByText(text('shell.account.secrets.nameRequired'))).toBeInTheDocument()
    expect(within(dialog).getByText(text('shell.account.secrets.valueRequired'))).toBeInTheDocument()

    await userEvent.type(field(dialog, 'shell.account.secrets.name'), '1bad')
    await userEvent.type(field(dialog, 'shell.account.secrets.value'), 'v')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.addFinish') }),
    )

    expect(await within(dialog).findByText(text('shell.account.secrets.namePattern'))).toBeInTheDocument()
    expect(addOwnSecret).not.toHaveBeenCalled()
  })

  it('shows a 409 under Name as a refusal that clears when the name is edited', async () => {
    vi.mocked(addOwnSecret).mockResolvedValue(409)
    renderSecrets()
    const dialog = await openAdd()
    await userEvent.type(field(dialog, 'shell.account.secrets.name'), 'openai_key')
    await userEvent.type(field(dialog, 'shell.account.secrets.value'), 'v')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.addFinish') }),
    )

    const refusal = await within(dialog).findByText(text('shell.account.secrets.nameTaken'))
    const name = field(dialog, 'shell.account.secrets.name')
    expect(hasFieldError(name)).toBe(true)
    expect(formMessages(name)).toContainElement(refusal)
    expect(screen.queryByTestId('secret-error')).not.toBeInTheDocument()
    expect(fetchOwnSecrets).toHaveBeenCalledTimes(1)

    await userEvent.type(name, '2')

    await waitFor(() =>
      expect(within(dialog).queryByText(text('shell.account.secrets.nameTaken'))).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each([
    ['throws, as a missing agent host key does', () => vi.mocked(addOwnSecret).mockRejectedValue(new Error('no key'))],
    ['answers 500', () => vi.mocked(addOwnSecret).mockResolvedValue(500)],
  ])('keeps the Add dialog open with an error when the save %s', async (_name, arrange) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    arrange()
    renderSecrets()
    const dialog = await openAdd()
    await userEvent.type(field(dialog, 'shell.account.secrets.name'), 'api_key')
    await userEvent.type(field(dialog, 'shell.account.secrets.value'), 'v')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.addFinish') }),
    )

    const alert = await within(dialog).findByTestId('secret-error')
    expect(alert).toHaveTextContent(text('shell.account.secrets.saveFailed'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(fetchOwnSecrets).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('clears what was typed when the dialog is closed and opened again', async () => {
    renderSecrets()
    const dialog = await openAdd()
    await userEvent.type(field(dialog, 'shell.account.secrets.name'), 'api_key')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.cancel') }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const again = await openAdd()

    expect(field(again, 'shell.account.secrets.name')).toHaveValue('')
    expect(addOwnSecret).not.toHaveBeenCalled()
  })

  it('changes a value through the row action, with the value alone, and loads the list again', async () => {
    renderSecrets()
    const row = (await screen.findByText('OPENAI_KEY')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: text('shell.account.secrets.change') }))

    // The row button's tooltip shares the dialog's test-time id, so the dialog is found by its role and its title by its text.
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(text('shell.account.secrets.changeTitle', { name: 'OPENAI_KEY' })),
    ).toBeInTheDocument()
    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.medium}px` })
    expect(
      within(dialog).queryByRole('textbox', { name: new RegExp(`^${text('shell.account.secrets.name')}`) }),
    ).toBeNull()
    await userEvent.type(field(dialog, 'shell.account.secrets.value'), 'new')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.save') }),
    )

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(changeOwnSecret).toHaveBeenCalledWith(personId, 'OPENAI_KEY', 'new')
    await waitFor(() => expect(fetchOwnSecrets).toHaveBeenCalledTimes(2))
  })

  it('keeps the Change dialog open with an error when the save fails', async () => {
    vi.mocked(changeOwnSecret).mockResolvedValue(404)
    renderSecrets()
    const row = (await screen.findByText('OPENAI_KEY')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: text('shell.account.secrets.change') }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(field(dialog, 'shell.account.secrets.value'), 'new')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.save') }),
    )

    expect(await within(dialog).findByTestId('secret-error')).toHaveTextContent(
      text('shell.account.secrets.saveFailed'),
    )
    expect(fetchOwnSecrets).toHaveBeenCalledTimes(1)
  })

  it('removes a secret after a small destructive confirmation and loads the list again', async () => {
    renderSecrets()
    const row = (await screen.findByText('GITHUB_TOKEN')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: text('shell.account.secrets.remove') }))

    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(text('shell.account.secrets.removeTitle', { name: 'GITHUB_TOKEN' })),
    ).toBeInTheDocument()
    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.small}px` })
    expect(within(dialog).getByText(text('shell.account.secrets.removeBody'))).toBeInTheDocument()
    expect(removeOwnSecret).not.toHaveBeenCalled()
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.removeFinish') }),
    )

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(removeOwnSecret).toHaveBeenCalledWith('GITHUB_TOKEN')
    await waitFor(() => expect(fetchOwnSecrets).toHaveBeenCalledTimes(2))
  })

  it('keeps the Remove confirmation open with an error when the remove fails, and sends nothing on Cancel', async () => {
    vi.mocked(removeOwnSecret).mockResolvedValue(500)
    renderSecrets()
    const row = (await screen.findByText('GITHUB_TOKEN')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: text('shell.account.secrets.remove') }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.removeFinish') }),
    )

    expect(await within(dialog).findByTestId('secret-remove-error')).toHaveTextContent(
      text('shell.account.secrets.removeFailed'),
    )
    expect(fetchOwnSecrets).toHaveBeenCalledTimes(1)

    await userEvent.click(
      within(dialogFooter(dialog)).getByRole('button', { name: text('shell.account.secrets.cancel') }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(removeOwnSecret).toHaveBeenCalledTimes(1)
  })
})
