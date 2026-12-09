import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import type { TenantApplicationPackages } from '../platform/tenantApplicationPackages'
import type { TenantAnswer } from '../platform/tenantRead'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantApplicationPackagesSection } from './TenantApplicationPackagesSection'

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

const path = '/api/tenant/application-packages'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Answers each read after the first, which only a change causes, with each of `reads` in turn, then the last one again, and every change with `change`. */
function stubServer(reads: Response[], change = new Response(null, { status: 204 })) {
  let read = 0
  const fetchMock = vi.fn(async (_input: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      return change.clone()
    }
    return reads[Math.min(read++, reads.length - 1)].clone()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function changes(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
}

function reads(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method !== 'PUT')
}

function renderSection(
  initial: TenantAnswer<TenantApplicationPackages> = { kind: 'ok', value: { on: false } },
  onSaved?: (stored: TenantApplicationPackages) => void,
) {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantApplicationPackagesSection initial={initial} onSaved={onSaved} />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TenantApplicationPackagesSection', () => {
  it('renders from an ok answer with no GET on mount', async () => {
    const fetchMock = stubServer([json({ on: true })])
    renderSection({ kind: 'ok', value: { on: true } })

    expect(await screen.findByRole('region', { name: text('shell.users.applicationPackages.title') })).toBeVisible()
    expect(reads(fetchMock)).toHaveLength(0)
  })

  it('shows the load error under the heading, with no tag and no button, for a failed answer', async () => {
    const fetchMock = stubServer([json({ on: true })])
    renderSection({ kind: 'failed' })

    const section = await screen.findByRole('region', { name: text('shell.users.applicationPackages.title') })
    expect(within(section).getByText(text('shell.users.applicationPackages.line'))).toBeVisible()
    expect(within(section).getByTestId('tenant-application-packages-load-failed')).toHaveTextContent(
      text('shell.users.applicationPackages.loadFailed'),
    )
    expect(within(section).queryByRole('button')).toBeNull()
    expect(within(section).queryByText(text('shell.users.applicationPackages.state.on'))).toBeNull()
    expect(within(section).queryByText(text('shell.users.applicationPackages.state.off'))).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says that packages are off with a muted tag outside the heading, and offers Turn on on the heading row', async () => {
    stubServer([json({ on: false })])
    renderSection({ kind: 'ok', value: { on: false } })

    const section = await screen.findByRole('region', { name: text('shell.users.applicationPackages.title') })
    expect(section).toHaveAccessibleName(text('shell.users.applicationPackages.title'))
    const heading = within(section).getByRole('heading', {
      name: text('shell.users.applicationPackages.title'),
      level: 2,
    })
    expect(heading).toBeVisible()
    const tag = within(section).getByText(text('shell.users.applicationPackages.state.off'))
    expect(tag).toHaveAttribute('data-tone', 'muted')
    expect(heading).not.toContainElement(tag)
    expect(within(section).getByText(text('shell.users.applicationPackages.line'))).toBeVisible()
    const turnOn = within(section).getByRole('button', { name: text('shell.users.applicationPackages.turnOn') })
    expect(turnOn).toBeVisible()
    expect(heading.closest('section')!.firstElementChild).toContainElement(turnOn)
    expect(within(section).queryByRole('button', { name: text('shell.users.applicationPackages.turnOff') })).toBeNull()
  })

  it('says that packages are on with a neutral tag, and offers Turn off on the heading row', async () => {
    stubServer([json({ on: true })])
    renderSection({ kind: 'ok', value: { on: true } })

    const section = await screen.findByRole('region', { name: text('shell.users.applicationPackages.title') })
    expect(within(section).getByText(text('shell.users.applicationPackages.state.on'))).toHaveAttribute(
      'data-tone',
      'neutral',
    )
    const turnOff = within(section).getByRole('button', { name: text('shell.users.applicationPackages.turnOff') })
    expect(section.firstElementChild).toContainElement(turnOff)
    expect(within(section).queryByRole('button', { name: text('shell.users.applicationPackages.turnOn') })).toBeNull()
  })

  it('sends the PUT only from the confirmation, then reads the switch again', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json({ on: true })])
    const onSaved = vi.fn()
    renderSection({ kind: 'ok', value: { on: false } }, onSaved)

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOn') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOnConfirm'),
    })
    expect(changes(fetchMock)).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.applicationPackages.turnOn.ok') }))

    expect(await screen.findByText(text('shell.users.applicationPackages.state.on'))).toBeVisible()
    expect(changes(fetchMock)).toHaveLength(1)
    const [input, init] = changes(fetchMock)[0]
    expect(input).toBe(path)
    expect(JSON.parse(init?.body as string)).toEqual({ on: true })
    expect(reads(fetchMock)).toHaveLength(1)
    expect(onSaved).toHaveBeenCalledExactlyOnceWith({ on: true })
    expect(screen.getByRole('button', { name: text('shell.users.applicationPackages.turnOff') })).toBeVisible()
  })

  it('opens the confirmation from Turn off without a PUT, and only the confirmation sends it', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json({ on: false })])
    renderSection({ kind: 'ok', value: { on: true } })

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOff') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOffConfirm'),
    })
    expect(changes(fetchMock)).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.applicationPackages.turnOff.ok') }))

    expect(await screen.findByText(text('shell.users.applicationPackages.state.off'))).toBeVisible()
    expect(changes(fetchMock)).toHaveLength(1)
    expect(JSON.parse(changes(fetchMock)[0][1]?.body as string)).toEqual({ on: false })
  })

  it('sends nothing on Cancel', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json({ on: false })])
    renderSection({ kind: 'ok', value: { on: false } })

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOn') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOnConfirm'),
    })
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.roles.cancel') }))

    expect(changes(fetchMock)).toHaveLength(0)
    expect(reads(fetchMock)).toHaveLength(0)
  })

  it("shows a quota refusal's title and keeps the state", async () => {
    const user = userEvent.setup()
    stubServer(
      [json({ on: false })],
      json(
        {
          title: 'This tenant has reached its package run time quota.',
          reason: 'quota-exceeded',
          quota: 'packageCpuSecondsPerDay',
          limit: 0,
          used: 0,
        },
        403,
      ),
    )
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOn') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOnConfirm'),
    })
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.applicationPackages.turnOn.ok') }))

    expect(await screen.findByText('This tenant has reached its package run time quota.')).toBeVisible()
    expect(screen.getByText(text('shell.users.applicationPackages.state.off'))).toBeVisible()
  })

  it('shows a message when the change was not saved', async () => {
    const user = userEvent.setup()
    stubServer([json({ on: false })], new Response(null, { status: 500 }))
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOn') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOnConfirm'),
    })
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.applicationPackages.turnOn.ok') }))

    const notice = await screen.findByText(text('shell.users.applicationPackages.changeFailed'))
    expect(notice).toBeVisible()
    // The tag and the button sit on the heading row, so the notice comes after both.
    expect(screen.getByText(text('shell.users.applicationPackages.state.off')).compareDocumentPosition(notice)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(
      screen
        .getByRole('button', { name: text('shell.users.applicationPackages.turnOn') })
        .compareDocumentPosition(notice),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('keeps what was on screen when the read after a change fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const user = userEvent.setup()
    const fetchMock = stubServer([new Response(null, { status: 500 })])
    renderSection({ kind: 'ok', value: { on: false } })

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOn') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOnConfirm'),
    })
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.applicationPackages.turnOn.ok') }))

    await vi.waitFor(() => expect(reads(fetchMock)).toHaveLength(1))
    expect(screen.getByText(text('shell.users.applicationPackages.state.off'))).toBeVisible()
    expect(screen.queryByTestId('tenant-application-packages-load-failed')).toBeNull()
  })
})
