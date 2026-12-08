import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from '../platform/TextProvider'
import { text, textPattern } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantExportSection } from './TenantExportSection'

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

const exportId = '6f1c0d52-8d0e-4a47-9c1b-2f7e5a9d4c01'
const storageKey = 'axis.tenantExport'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function tenantExport(state: string) {
  return {
    id: exportId,
    tenantId: 'quiz',
    state,
    createdAt: '2026-11-06T09:00:00Z',
    expiresAt: state === 'succeeded' ? '2026-11-13T09:00:00Z' : null,
  }
}

/** Answers the current user with the flag, a POST with a queued export and a GET with `read`. */
function stubServer(tenantExports: boolean, read: () => Response = () => json(tenantExport('succeeded'))) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/me') {
      return json({ id: 'me', displayName: 'Admin', roles: [], users: true, tenantExports })
    }
    return init?.method === 'POST' ? json(tenantExport('queued'), 202) : read()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function posts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
}

function renderSection() {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantExportSection />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

/**
 * Checks that the warning is the last message of the part and that Start export follows it with nothing between: the
 * warning's alert is the last child of the message block, and the block's next sibling holds the button.
 */
function expectWarningDirectlyAbove(start: HTMLElement) {
  const warning = screen.getByText(text('shell.users.export.warning')).closest<HTMLElement>('[role="alert"]')!
  const block = warning.parentElement!
  expect(block.lastElementChild).toBe(warning)
  expect(block.nextElementSibling).toContainElement(start)
  expect(block.nextElementSibling!.firstElementChild!.firstElementChild).toContainElement(start)
}

beforeEach(() => localStorage.clear())

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('TenantExportSection', () => {
  it('renders nothing without the flag', async () => {
    const fetchMock = stubServer(false)
    renderSection()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/me', expect.anything()))
    expect(screen.queryByRole('region', { name: text('shell.users.export.sectionTitle') })).toBeNull()
    expect(screen.queryByText(text('shell.users.export.sectionTitle'))).toBeNull()
  })

  it('shows the line, and the warning directly above Start export', async () => {
    stubServer(true)
    renderSection()

    const section = await screen.findByRole('region', { name: text('shell.users.export.sectionTitle') })
    expect(
      within(section).getByRole('heading', { name: text('shell.users.export.sectionTitle'), level: 2 }),
    ).toBeVisible()
    expect(within(section).getByText(text('shell.users.export.line'))).toBeVisible()
    expectWarningDirectlyAbove(within(section).getByRole('button', { name: text('shell.users.export.start') }))
  })

  it('sends the start at once on a click, with no dialog', async () => {
    const fetchMock = stubServer(true)
    renderSection()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.export.start') }))

    expect(screen.queryByRole('dialog')).toBeNull()
    await vi.waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    expect(posts(fetchMock)[0][0]).toBe('/api/tenant/exports')
  })

  it('follows a started export and offers the download once it has succeeded', async () => {
    stubServer(true)
    renderSection()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.export.start') }))

    expect(await screen.findByRole('button', { name: text('shell.users.export.download') })).toBeVisible()
    expect(screen.getByTestId('tenant-export-ready')).toHaveTextContent(textPattern('shell.users.export.ready'))
    expect(localStorage.getItem(storageKey)).toBe(exportId)
  })

  it('shows a stored export again after a remount and forgets one that is gone', async () => {
    localStorage.setItem(storageKey, exportId)
    const fetchMock = stubServer(true)
    const first = renderSection()

    expect(await screen.findByRole('button', { name: text('shell.users.export.download') })).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith(`/api/tenant/exports/${exportId}`, expect.anything())
    expect(screen.queryByRole('button', { name: text('shell.users.export.start') })).toBeNull()
    first.unmount()

    stubServer(true, () => new Response(null, { status: 410 }))
    renderSection()

    expect(await screen.findByRole('button', { name: text('shell.users.export.start') })).toBeVisible()
    expect(localStorage.getItem(storageKey)).toBeNull()
  })

  it('shows a download that has expired above the buttons, and offers to start again', async () => {
    localStorage.setItem(storageKey, exportId)
    let reads = 0
    stubServer(true, () => (reads++ === 0 ? json(tenantExport('succeeded')) : new Response(null, { status: 404 })))
    renderSection()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.export.download') }))

    const notice = await screen.findByTestId('tenant-export-notice')
    expect(notice).toHaveTextContent(text('shell.users.export.expired'))
    expect(notice.compareDocumentPosition(screen.getByRole('button', { name: text('shell.users.export.start') }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('shows a download that could not be fetched above the ready text and the download button', async () => {
    localStorage.setItem(storageKey, exportId)
    let reads = 0
    stubServer(true, () => (reads++ === 0 ? json(tenantExport('succeeded')) : new Response(null, { status: 500 })))
    renderSection()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.users.export.download') }))

    const notice = await screen.findByTestId('tenant-export-notice')
    expect(notice).toHaveTextContent(text('shell.users.export.downloadFailed'))
    expect(notice.compareDocumentPosition(screen.getByTestId('tenant-export-ready'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    // The button's name is read while it is still loading, so its label is found by its text.
    expect(notice.compareDocumentPosition(screen.getByText(text('shell.users.export.download')))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('says a failed export failed and offers to start again, with the warning still directly above Start', async () => {
    localStorage.setItem(storageKey, exportId)
    stubServer(true, () => json(tenantExport('failed')))
    renderSection()

    const failed = await screen.findByText(text('shell.users.export.failed'))
    expect(failed).toBeVisible()
    const start = screen.getByRole('button', { name: text('shell.users.export.start') })
    expect(failed.compareDocumentPosition(start)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expectWarningDirectlyAbove(start)
  })
})
