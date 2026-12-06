import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import { expectNothingHappened } from '../test/nothingHappened'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantAiAuthoringSection } from './TenantAiAuthoringSection'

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

const path = '/api/tenant/ai-authoring'

/** Answers a `GET` with `read` and a `PUT` with `write`. */
function stubServer(read: Response, write = new Response(null, { status: 204 })) {
  const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => (init?.method === 'PUT' ? write : read).clone())
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function puts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
}

function renderSection() {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantAiAuthoringSection />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

const on = (value: boolean) => new Response(JSON.stringify({ on: value }), { status: 200 })

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TenantAiAuthoringSection', () => {
  it.each([403, 404])('draws nothing and logs nothing when the read answers %i', async (status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(new Response(null, { status }))
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(path, expect.anything()))
    await expectNothingHappened(() => {
      expect(screen.queryByRole('region')).toBeNull()
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('shows an alert in the section when the read fails with another status', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubServer(new Response(null, { status: 500 }))
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.aiAuthoring.title') })
    expect(within(section).getByText(text('shell.users.aiAuthoring.line'))).toBeVisible()
    expect(within(section).getByText(text('shell.users.aiAuthoring.loadFailed'))).toBeVisible()
    expect(within(section).queryByRole('switch')).toBeNull()
  })

  it.each([true, false])('shows the switch as the server has it, %s', async (value) => {
    stubServer(on(value))
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.aiAuthoring.title') })
    const control = within(section).getByRole('switch', { name: text('shell.users.aiAuthoring.switch') })
    expect(control.getAttribute('aria-checked')).toBe(String(value))
    expect(within(section).getByText(text('shell.users.aiAuthoring.help'))).toBeVisible()
    expect(within(section).queryByRole('button', { name: /save/i })).toBeNull()
  })

  it('saves a toggle at once with a PUT and announces that it was saved', async () => {
    const fetchMock = stubServer(on(true))
    renderSection()
    const control = await screen.findByRole('switch', { name: text('shell.users.aiAuthoring.switch') })

    await userEvent.click(control)

    expect(await screen.findByText(text('shell.users.aiAuthoring.saved'))).toBeInTheDocument()
    expect(puts(fetchMock)).toHaveLength(1)
    expect(puts(fetchMock)[0][0]).toBe(path)
    expect(puts(fetchMock)[0][1]?.body).toBe('{"on":false}')
    expect(control.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText(text('shell.users.aiAuthoring.saveFailed'))).toBeNull()
  })

  it('puts the switch back and shows an alert when the save fails', async () => {
    stubServer(on(true), new Response(null, { status: 500 }))
    renderSection()
    const control = await screen.findByRole('switch', { name: text('shell.users.aiAuthoring.switch') })

    await userEvent.click(control)

    expect(await screen.findByText(text('shell.users.aiAuthoring.saveFailed'))).toBeVisible()
    expect(control.getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByText(text('shell.users.aiAuthoring.saved'))).toBeNull()
  })

  it('puts the switch back when the save request throws', async () => {
    const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        throw new Error('offline')
      }
      return on(false)
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderSection()
    const control = await screen.findByRole('switch', { name: text('shell.users.aiAuthoring.switch') })

    await userEvent.click(control)

    expect(await screen.findByText(text('shell.users.aiAuthoring.saveFailed'))).toBeVisible()
    expect(control.getAttribute('aria-checked')).toBe('false')
  })
})
