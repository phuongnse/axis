import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { designTokensFor } from '../platform/designTokens'
import { TextProvider } from '../platform/TextProvider'
import type { TenantModelKey } from '../platform/tenantModelKey'
import { dialogBox } from '../test/antd'
import { expectNothingHappened } from '../test/nothingHappened'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantModelKeySection } from './TenantModelKeySection'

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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Answers the read with each of `reads` in turn, then the last one again, and every change with `changeStatus`. */
function stubServer(reads: Response[], changeStatus = 204) {
  let read = 0
  const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
    if (init?.method === 'PUT' || init?.method === 'DELETE') {
      return new Response(null, { status: changeStatus })
    }
    return reads[Math.min(read++, reads.length - 1)].clone()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function changes(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT' || init?.method === 'DELETE')
}

function renderSection() {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantModelKeySection />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

async function expectHidden(fetchMock: ReturnType<typeof stubServer>) {
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/tenant/model-key', expect.anything()))
  await expectNothingHappened(() => {
    expect(screen.queryByRole('region', { name: text('shell.users.modelKey.title') })).toBeNull()
    expect(screen.queryByText(text('shell.users.modelKey.title'))).toBeNull()
  })
}

/** The field's label, with the required asterisk that the shared required mark adds after it. */
const fieldLabel = new RegExp(`^${text('shell.users.modelKey.field')}\\*?$`)

const keySet: TenantModelKey = { set: true, ending: '7890' }
const keyNotSet: TenantModelKey = { set: false, ending: null }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TenantModelKeySection', () => {
  it('renders nothing and logs nothing when the route answers 403', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer([new Response(null, { status: 403 })])
    renderSection()

    await expectHidden(fetchMock)
    expect(warn).not.toHaveBeenCalled()
  })

  it('renders nothing when the route answers 404', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const fetchMock = stubServer([new Response(null, { status: 404 })])
    renderSection()

    await expectHidden(fetchMock)
  })

  it('says that the key could not be loaded, and logs a warning, when the route answers 503', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubServer([new Response(null, { status: 503 })])
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.modelKey.title') })
    expect(within(section).getByRole('heading', { name: text('shell.users.modelKey.title'), level: 2 })).toBeVisible()
    expect(await within(section).findByTestId('tenant-model-key-load-failed')).toHaveTextContent(
      text('shell.users.modelKey.loadFailed'),
    )
    expect(within(section).queryByText(text('shell.users.modelKey.none'))).toBeNull()
    expect(within(section).queryByRole('button')).toBeNull()
    expect(warn).toHaveBeenCalledWith('Reading the model key failed with status 503.')
  })

  it('says that the key could not be loaded when the request is rejected', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    renderSection()

    expect(await screen.findByTestId('tenant-model-key-load-failed')).toHaveTextContent(
      text('shell.users.modelKey.loadFailed'),
    )
    expect(screen.queryByText(text('shell.users.modelKey.none'))).toBeNull()
  })

  it('says that the key is loading before the answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    )
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.modelKey.title') })
    expect(within(section).getByRole('heading', { name: text('shell.users.modelKey.title') })).toBeVisible()
    expect(within(section).getByText(text('shell.users.modelKey.loading'))).toBeVisible()
    expect(within(section).queryByText(text('shell.users.modelKey.none'))).toBeNull()
    expect(within(section).queryByRole('button')).toBeNull()
  })

  it('shows a set key masked with its ending and offers Change and Remove', async () => {
    stubServer([json(keySet)])
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.modelKey.title') })
    expect(within(section).getByRole('heading', { name: text('shell.users.modelKey.title') })).toBeVisible()
    expect(within(section).getByTestId('tenant-model-key-masked')).toHaveTextContent(/^••••7890$/)
    expect(within(section).getByRole('button', { name: text('shell.users.modelKey.change') })).toBeVisible()
    expect(within(section).getByRole('button', { name: text('shell.users.modelKey.remove') })).toBeVisible()
    expect(within(section).queryByRole('button', { name: text('shell.users.modelKey.set') })).toBeNull()
  })

  it('shows only the dots for a key of four characters or fewer', async () => {
    stubServer([json({ set: true, ending: null })])
    renderSection()

    expect(await screen.findByTestId('tenant-model-key-masked')).toHaveTextContent(/^••••$/)
  })

  it('says that no key is set and offers Set', async () => {
    stubServer([json(keyNotSet)])
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.modelKey.title') })
    expect(within(section).getByText(text('shell.users.modelKey.none'))).toBeVisible()
    expect(within(section).getByRole('button', { name: text('shell.users.modelKey.set') })).toBeVisible()
    expect(within(section).queryByRole('button', { name: text('shell.users.modelKey.remove') })).toBeNull()
    expect(within(section).queryByTestId('tenant-model-key-masked')).toBeNull()
  })

  it('sends the typed key with PUT only when Save is pressed, then reads the key again', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json(keyNotSet), json(keySet)])
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.set') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.setTitle') })
    const field = within(dialog).getByLabelText(fieldLabel)
    expect(field).toHaveAttribute('type', 'password')
    await user.type(field, 'sk-test-1234567890')
    expect(changes(fetchMock)).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.modelKey.save') }))

    expect(await screen.findByTestId('tenant-model-key-masked')).toHaveTextContent(/^••••7890$/)
    expect(changes(fetchMock)).toHaveLength(1)
    const [input, init] = changes(fetchMock)[0]
    expect(input).toBe('/api/tenant/model-key')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(init?.body as string)).toEqual({ key: 'sk-test-1234567890' })
    expect(screen.queryByText('sk-test-1234567890')).toBeNull()
  })

  it('keeps Save on with an empty key, and a click shows what to enter, focuses the field and sends nothing', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json(keyNotSet), json(keySet)])
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.set') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.setTitle') })
    expect(within(dialog).getByRole('button', { name: text('shell.users.modelKey.save') })).toBeEnabled()
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.modelKey.save') }))

    const message = await within(dialog).findByText(text('shell.users.modelKey.keyRequired'))
    await vi.waitFor(() => expect(message).toBeVisible())
    await vi.waitFor(() => expect(within(dialog).getByLabelText(fieldLabel)).toHaveFocus())
    expect(changes(fetchMock)).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(fieldLabel), 'sk-test-1234567890')
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.modelKey.save') }))
    expect(await screen.findByTestId('tenant-model-key-masked')).toHaveTextContent(/^••••7890$/)
    expect(changes(fetchMock)).toHaveLength(1)
  })

  it('opens the key dialog at the medium width, since it asks for a field', async () => {
    const user = userEvent.setup()
    stubServer([json(keySet)])
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.change') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.changeTitle') })

    expect(dialogBox(dialog)).toHaveStyle({ width: `${designTokensFor('light').size.dialog.medium}px` })
  })

  it('names the dialog Change when a key is set and sends nothing on Cancel', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json(keySet)])
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.change') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.changeTitle') })
    await user.type(within(dialog).getByLabelText(fieldLabel), 'abc')
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.roles.cancel') }))

    expect(changes(fetchMock)).toHaveLength(0)
  })

  it('shows a message when the key was not saved', async () => {
    const user = userEvent.setup()
    stubServer([json(keyNotSet)], 500)
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.set') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.setTitle') })
    await user.type(within(dialog).getByLabelText(fieldLabel), 'sk-test-1234567890')
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.modelKey.save') }))

    const notice = await screen.findByText(text('shell.users.modelKey.saveFailed'))
    expect(notice).toBeVisible()
    expect(notice.compareDocumentPosition(screen.getByText(text('shell.users.modelKey.none')))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(notice.compareDocumentPosition(screen.getByRole('button', { name: text('shell.users.modelKey.set') }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('sends DELETE only after the confirmation, then reads the key again', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json(keySet), json(keyNotSet)])
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.remove') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.removeConfirm') })
    expect(changes(fetchMock)).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.modelKey.remove.ok') }))

    expect(await screen.findByText(text('shell.users.modelKey.none'))).toBeVisible()
    expect(changes(fetchMock)).toHaveLength(1)
    expect(changes(fetchMock)[0][0]).toBe('/api/tenant/model-key')
    expect(changes(fetchMock)[0][1]?.method).toBe('DELETE')
  })

  it('shows a message when the key was not removed', async () => {
    const user = userEvent.setup()
    stubServer([json(keySet)], 500)
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.modelKey.remove') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.users.modelKey.removeConfirm') })
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.modelKey.remove.ok') }))

    expect(await screen.findByText(text('shell.users.modelKey.removeFailed'))).toBeVisible()
    expect(screen.getByTestId('tenant-model-key-masked')).toHaveTextContent(/^••••7890$/)
  })
})
