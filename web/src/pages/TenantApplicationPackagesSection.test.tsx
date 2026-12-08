import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import { expectNothingHappened } from '../test/nothingHappened'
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

/** Answers the read with each of `reads` in turn, then the last one again, and every change with `change`. */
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

function renderSection() {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantApplicationPackagesSection />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

async function expectHidden(fetchMock: ReturnType<typeof stubServer>) {
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(path, expect.anything()))
  await expectNothingHappened(() => {
    expect(screen.queryByRole('region', { name: text('shell.users.applicationPackages.title') })).toBeNull()
    expect(screen.queryByText(text('shell.users.applicationPackages.title'))).toBeNull()
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TenantApplicationPackagesSection', () => {
  it.each([403, 404])('renders nothing and logs nothing when the route answers %i', async (status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer([new Response(null, { status })])
    renderSection()

    await expectHidden(fetchMock)
    expect(warn).not.toHaveBeenCalled()
  })

  it('renders nothing and logs a warning when the route answers 503', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer([new Response(null, { status: 503 })])
    renderSection()

    await expectHidden(fetchMock)
    expect(warn).toHaveBeenCalledWith('Reading the application packages switch failed with status 503.')
  })

  it('says that packages are off with a muted tag outside the heading, and offers Turn on on the heading row', async () => {
    stubServer([json({ on: false })])
    renderSection()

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
    renderSection()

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
    const fetchMock = stubServer([json({ on: false }), json({ on: true })])
    renderSection()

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
    expect(reads(fetchMock)).toHaveLength(2)
    expect(screen.getByRole('button', { name: text('shell.users.applicationPackages.turnOff') })).toBeVisible()
  })

  it('opens the confirmation from Turn off without a PUT, and only the confirmation sends it', async () => {
    const user = userEvent.setup()
    const fetchMock = stubServer([json({ on: true }), json({ on: false })])
    renderSection()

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
    renderSection()

    await user.click(await screen.findByRole('button', { name: text('shell.users.applicationPackages.turnOn') }))
    const dialog = await screen.findByRole('dialog', {
      name: text('shell.users.applicationPackages.turnOnConfirm'),
    })
    await user.click(within(dialog).getByRole('button', { name: text('shell.users.roles.cancel') }))

    expect(changes(fetchMock)).toHaveLength(0)
    expect(reads(fetchMock)).toHaveLength(1)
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
})
