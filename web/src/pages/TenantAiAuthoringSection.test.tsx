import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import type { TenantAiAuthoring } from '../platform/tenantAiAuthoring'
import type { TenantAnswer } from '../platform/tenantRead'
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

function renderSection(
  initial: TenantAnswer<TenantAiAuthoring> = { kind: 'ok', value: { on: true } },
  onSaved?: (stored: TenantAiAuthoring) => void,
) {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantAiAuthoringSection initial={initial} onSaved={onSaved} />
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
  it('shows an alert in the section for a failed answer, with no GET and no switch', async () => {
    const fetchMock = stubServer(on(true))
    renderSection({ kind: 'failed' })

    const section = await screen.findByRole('region', { name: text('shell.users.aiAuthoring.title') })
    expect(within(section).getByText(text('shell.users.aiAuthoring.line'))).toBeVisible()
    expect(within(section).getByTestId('tenant-ai-authoring-error')).toHaveTextContent(
      text('shell.users.aiAuthoring.loadFailed'),
    )
    expect(within(section).queryByRole('switch')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([true, false])('shows the switch as the server has it, %s', async (value) => {
    const fetchMock = stubServer(on(!value))
    renderSection({ kind: 'ok', value: { on: value } })

    const section = await screen.findByRole('region', { name: text('shell.users.aiAuthoring.title') })
    const control = within(section).getByRole('switch', { name: text('shell.users.aiAuthoring.switch') })
    expect(control.getAttribute('aria-checked')).toBe(String(value))
    expect(within(section).getByText(text('shell.users.aiAuthoring.help'))).toBeVisible()
    expect(within(section).queryByRole('button', { name: /save/i })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('saves a toggle at once with a PUT and announces that it was saved', async () => {
    const fetchMock = stubServer(on(true))
    const onSaved = vi.fn()
    renderSection(undefined, onSaved)
    const control = await screen.findByRole('switch', { name: text('shell.users.aiAuthoring.switch') })

    await userEvent.click(control)

    expect(await screen.findByText(text('shell.users.aiAuthoring.saved'))).toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledExactlyOnceWith({ on: false })
    expect(puts(fetchMock)).toHaveLength(1)
    expect(puts(fetchMock)[0][0]).toBe(path)
    expect(puts(fetchMock)[0][1]?.body).toBe('{"on":false}')
    expect(control.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText(text('shell.users.aiAuthoring.saveFailed'))).toBeNull()
  })

  it('puts the switch back and shows an alert when the save fails', async () => {
    stubServer(on(true), new Response(null, { status: 500 }))
    renderSection({ kind: 'ok', value: { on: true } })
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
    renderSection({ kind: 'ok', value: { on: false } })
    const control = await screen.findByRole('switch', { name: text('shell.users.aiAuthoring.switch') })

    await userEvent.click(control)

    expect(await screen.findByText(text('shell.users.aiAuthoring.saveFailed'))).toBeVisible()
    expect(control.getAttribute('aria-checked')).toBe('false')
  })
})
