import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { reauthenticateUrl } from '../platform/api'
import { assignLocation } from '../platform/navigation'
import { TextProvider } from '../platform/TextProvider'
import type { PackageRunner } from '../platform/tenantPackageRunners'
import type { TenantAnswer } from '../platform/tenantRead'
import { isSecondaryText, isSortableHeader } from '../test/antd'
import { expectSmallTable, headingRowOf } from '../test/smallTable'
import { text } from '../test/texts'
import { PlatformContext, type Platform } from './context'
import { TenantPackageRunnersSection } from './TenantPackageRunnersSection'

vi.mock('../platform/navigation', () => ({ assignLocation: vi.fn(), reloadLocation: vi.fn() }))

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

const path = '/api/tenant/package-runners'

const edge = {
  id: 'runner-1',
  name: 'Edge in Hanoi',
  clientId: 'axis-runner-1',
  packages: [
    { id: 'acme.invoices', version: '1.2.0' },
    { id: 'acme.ledger', version: '0.4.1' },
  ],
  lastCallAt: '2026-12-05T10:00:00Z',
  createdAt: '2026-12-01T10:00:00Z',
  // A package registration: the runner's own client, which has no name.
  updatedAt: '2026-12-05T09:59:00Z',
  updatedBy: { id: 'axis-runner-1', name: null },
}
const idle = {
  id: 'runner-2',
  name: 'Idle runner',
  clientId: 'axis-runner-2',
  packages: [],
  lastCallAt: null,
  createdAt: '2026-12-02T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z',
  updatedBy: { id: 'u-admin', name: 'Linh Tran' },
}
const created = { id: 'runner-3', clientId: 'axis-runner-3', clientSecret: 'one-time-secret-value' }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** Answers each read, which only a write causes, with `reads` in turn, then the last again. A `POST` to `path` answers `create`, and a revoke answers `revoke`. */
function stubServer(
  reads: Response[],
  { create = json(created, 201), revoke = new Response(null, { status: 204 }) } = {},
) {
  let read = 0
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return (input === path ? create : revoke).clone()
    }
    return reads[Math.min(read++, reads.length - 1)].clone()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function posts(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
}

function reads(fetchMock: ReturnType<typeof stubServer>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST')
}

function renderSection(
  initial: TenantAnswer<PackageRunner[]> = { kind: 'ok', value: [] },
  onSaved?: (runners: PackageRunner[]) => void,
) {
  return render(
    <PlatformContext.Provider value={platform}>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <TenantPackageRunnersSection initial={initial} onSaved={onSaved} />
      </TextProvider>
    </PlatformContext.Provider>,
  )
}

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: text('shell.users.packageRunners.add') }))
  return screen.findByRole('dialog', { name: text('shell.users.packageRunners.addTitle') })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.mocked(assignLocation).mockClear()
})

describe('TenantPackageRunnersSection', () => {
  it('renders from an ok answer with no GET on mount', async () => {
    const fetchMock = stubServer([json({ items: [] })])
    renderSection({ kind: 'ok', value: [edge] })

    expect(await screen.findByText('Edge in Hanoi')).toBeVisible()
    expect(reads(fetchMock)).toHaveLength(0)
  })

  it('shows the load error under the heading, with no Add runner, for a failed answer', async () => {
    const fetchMock = stubServer([json({ items: [] })])
    renderSection({ kind: 'failed' })

    const section = await screen.findByRole('region', { name: text('shell.users.packageRunners.title') })
    expect(within(section).getByText(text('shell.users.packageRunners.line'))).toBeVisible()
    expect(within(section).getByTestId('tenant-package-runners-load-failed')).toHaveTextContent(
      text('shell.users.packageRunners.loadFailed'),
    )
    expect(within(section).queryByRole('button')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows each runner with its packages, the version muted, and a dash for none and for no call', async () => {
    stubServer([json({ items: [] })])
    renderSection({ kind: 'ok', value: [edge, idle] })

    const section = await screen.findByRole('region', { name: text('shell.users.packageRunners.title') })
    expect(within(section).getByText(text('shell.users.packageRunners.line'))).toBeVisible()
    const edgeRow = within(section).getByText('Edge in Hanoi').closest('tr')!
    const version = within(edgeRow).getByText('1.2.0')
    expect(isSecondaryText(version)).toBe(true)
    expect(version.parentElement).toHaveTextContent('acme.invoices 1.2.0')
    expect(within(edgeRow).getByText('acme.ledger', { exact: false })).toBeVisible()
    expect(isSecondaryText(within(edgeRow).getByText('0.4.1'))).toBe(true)
    const idleRow = within(section).getByText('Idle runner').closest('tr')!
    expect(within(idleRow).getAllByText('—')).toHaveLength(2)
  })

  it('ends with Updated and Updated by before the row actions, with no sorter', async () => {
    stubServer([json({ items: [] })])
    renderSection({
      kind: 'ok',
      value: [edge, idle, { ...idle, id: 'runner-4', name: 'Old runner', updatedAt: null, updatedBy: null }],
    })

    const section = await screen.findByRole('region', { name: text('shell.users.packageRunners.title') })
    const headers = within(section).getAllByRole('columnheader')
    const names = headers.map((header) => header.textContent)
    const updated = names.indexOf(text('shell.table.updated'))
    expect(names.slice(updated - 1)).toEqual([
      text('shell.users.packageRunners.lastCall'),
      text('shell.table.updated'),
      text('shell.table.updatedBy'),
      text('shell.table.rowActions'),
    ])
    expect(headers.filter(isSortableHeader)).toHaveLength(0)

    const edgeRow = within(section).getByText('Edge in Hanoi').closest('tr')!
    expect(edgeRow.cells[updated].querySelector('time')?.getAttribute('datetime')).toBe(edge.updatedAt)
    expect(edgeRow.cells[updated + 1]).toHaveTextContent('axis-runner-1')
    expect(within(edgeRow.cells[updated + 1]).queryByRole('link')).toBeNull()
    const idleRow = within(section).getByText('Idle runner').closest('tr')!
    expect(idleRow.cells[updated + 1]).toHaveTextContent('Linh Tran')
    const oldRow = within(section).getByText('Old runner').closest('tr')!
    expect(oldRow.cells[updated]).toHaveTextContent('—')
    expect(oldRow.cells[updated + 1]).toHaveTextContent('—')
  })

  it('shows the empty text when the tenant has no runner', async () => {
    stubServer([json({ items: [] })])
    renderSection({ kind: 'ok', value: [] })

    expect(await screen.findByText(text('shell.users.packageRunners.empty'))).toBeVisible()
    expect(screen.getByRole('columnheader', { name: text('shell.users.packageRunners.name') })).toBeVisible()
  })

  it('puts Add runner… on the Package runners heading row, and the table is small', async () => {
    stubServer([json({ items: [] })])
    renderSection({ kind: 'ok', value: [edge, idle] })

    const section = await screen.findByRole('region', { name: text('shell.users.packageRunners.title') })
    expect(
      within(headingRowOf(section)).getByRole('button', { name: text('shell.users.packageRunners.add') }),
    ).toBeVisible()
    expect(within(section).getAllByRole('button', { name: text('shell.users.packageRunners.add') })).toHaveLength(1)
    expectSmallTable(section)
  })

  describe('adding a runner', () => {
    it('sends nothing when the dialog opens or is cancelled', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([json({ items: [] })])
      renderSection()

      const dialog = await openAdd(user)
      await user.click(within(dialog).getByRole('button', { name: text('shell.users.roles.cancel') }))

      expect(posts(fetchMock)).toHaveLength(0)
    })

    it('asks for a name and sends nothing while it is empty', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([json({ items: [] })])
      renderSection()

      const dialog = await openAdd(user)
      await user.click(within(dialog).getByRole('button', { name: text('shell.users.packageRunners.create') }))

      expect(await within(dialog).findByText(text('shell.users.packageRunners.nameRequired'))).toBeInTheDocument()
      expect(posts(fetchMock)).toHaveLength(0)
    })

    it('sends one POST for Enter and one for Create', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([json({ items: [] })], { create: json({}, 400) })
      renderSection()

      const dialog = await openAdd(user)
      await user.type(
        within(dialog).getByRole('textbox', { name: text('shell.users.packageRunners.name') }),
        '  Edge  {Enter}',
      )
      await within(dialog).findByText(text('shell.users.packageRunners.createFailed'))
      expect(posts(fetchMock)).toHaveLength(1)
      expect(JSON.parse(posts(fetchMock)[0][1]?.body as string)).toEqual({ name: 'Edge' })

      await user.click(within(dialog).getByRole('button', { name: text('shell.users.packageRunners.create') }))
      await vi.waitFor(() => expect(posts(fetchMock)).toHaveLength(2))
    })

    it('offers Sign in again for a 403 that asks for a fresh sign-in', async () => {
      const user = userEvent.setup()
      stubServer([json({ items: [] })], {
        create: json({ type: 'https://axis.example/problem-types.md#recent-sign-in-required' }, 403),
      })
      renderSection()

      const dialog = await openAdd(user)
      await user.type(
        within(dialog).getByRole('textbox', { name: text('shell.users.packageRunners.name') }),
        'Edge{Enter}',
      )
      await within(dialog).findByText(text('shell.users.packageRunners.signInAgainNeeded'))
      await user.click(within(dialog).getByRole('button', { name: text('shell.users.packageRunners.signInAgain') }))

      expect(assignLocation).toHaveBeenCalledExactlyOnceWith(reauthenticateUrl('/users?section=ai-and-packages'))
    })

    it('shows the form error and no Sign in again for any other refusal', async () => {
      const user = userEvent.setup()
      stubServer([json({ items: [] })], {
        create: json({ type: 'https://axis.example/problem-types.md#no-grant', title: 'Forbidden in English' }, 403),
      })
      renderSection()

      const dialog = await openAdd(user)
      await user.type(
        within(dialog).getByRole('textbox', { name: text('shell.users.packageRunners.name') }),
        'Edge{Enter}',
      )

      expect(await within(dialog).findByText(text('shell.users.packageRunners.createFailed'))).toBeVisible()
      expect(within(dialog).queryByRole('button', { name: text('shell.users.packageRunners.signInAgain') })).toBeNull()
      expect(screen.queryByText('Forbidden in English')).toBeNull()
    })

    it('reports the list read again after a runner is added', async () => {
      const user = userEvent.setup()
      stubServer([json({ items: [edge] })])
      const onSaved = vi.fn()
      renderSection({ kind: 'ok', value: [] }, onSaved)

      const dialog = await openAdd(user)
      await user.type(
        within(dialog).getByRole('textbox', { name: text('shell.users.packageRunners.name') }),
        'Edge{Enter}',
      )

      await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
      expect(onSaved.mock.calls[0][0]).toHaveLength(1)
      expect(onSaved.mock.calls[0][0][0]).toMatchObject({ id: edge.id })
    })

    it('shows the client ID and the secret once, even when the list cannot be read again, and drops them on Close', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([new Response(null, { status: 500 })])
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      renderSection({ kind: 'ok', value: [edge] })

      const dialog = await openAdd(user)
      await user.type(
        within(dialog).getByRole('textbox', { name: text('shell.users.packageRunners.name') }),
        'Edge{Enter}',
      )

      const added = await screen.findByRole('dialog', { name: text('shell.users.packageRunners.addedTitle') })
      expect(within(added).getByText(text('shell.users.packageRunners.copyNow'))).toBeVisible()
      expect(within(added).getByText(text('shell.users.packageRunners.nextStep'))).toBeVisible()
      expect(within(added).getByText(created.clientId)).toBeVisible()
      expect(within(added).getByText(created.clientSecret)).toBeVisible()
      expect(
        within(added).getByRole('button', {
          name: `${text('shell.copy.copy')} ${text('shell.users.packageRunners.clientSecret')}`,
        }),
      ).toBeVisible()
      await vi.waitFor(() => expect(reads(fetchMock)).toHaveLength(1))
      expect(screen.getByText(created.clientSecret)).toBeVisible()
      expect(screen.getByText('Edge in Hanoi')).toBeVisible()

      await user.click(
        within(added)
          .getAllByRole('button', { name: text('shell.users.packageRunners.close') })
          .at(-1)!,
      )

      await vi.waitFor(() => expect(screen.queryByText(created.clientSecret)).toBeNull())
    })
  })

  describe('revoking a runner', () => {
    async function openRevoke(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByTestId('tenant-package-runner-revoke'))
      // In tests every title has the id `test-id`, which the row action's tooltip also takes, so the dialog is found by its title text.
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText(text('shell.users.packageRunners.revokeTitle'))).toBeVisible()
      return dialog
    }

    it('names the runner in bold and sends nothing until the confirmation is accepted', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([json({ items: [] })])
      renderSection({ kind: 'ok', value: [edge] })

      const dialog = await openRevoke(user)

      expect(within(dialog).getByText('Edge in Hanoi').tagName).toBe('STRONG')
      expect(posts(fetchMock)).toHaveLength(0)
      await user.click(within(dialog).getByRole('button', { name: text('shell.users.roles.cancel') }))
      expect(posts(fetchMock)).toHaveLength(0)
    })

    it('keeps the dialog open on a 502 without reading the list, and finishes on the repeat', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([json({ items: [] })], {
        revoke: new Response(null, { status: 502 }),
      })
      renderSection({ kind: 'ok', value: [edge] })

      const dialog = await openRevoke(user)
      await user.click(within(dialog).getByRole('button', { name: text('shell.users.packageRunners.revoke') }))

      expect(await within(dialog).findByText(text('shell.users.packageRunners.revokeNotFinished'))).toBeVisible()
      expect(posts(fetchMock)).toHaveLength(1)
      expect(posts(fetchMock)[0][0]).toBe(`${path}/runner-1/revoke`)
      expect(reads(fetchMock)).toHaveLength(0)

      fetchMock.mockImplementation(async (_input: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Response(null, { status: 204 }) : json({ items: [] }),
      )
      // The spinner icon leaves the accessible name for a moment in jsdom, so the button is found by its test id.
      await user.click(within(dialog).getByTestId('tenant-package-runner-revoke-finish'))

      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await vi.waitFor(() => expect(screen.queryByText('Edge in Hanoi')).toBeNull())
      expect(posts(fetchMock)).toHaveLength(2)
    })

    it('keeps the dialog open with the general failure for any other answer', async () => {
      const user = userEvent.setup()
      const fetchMock = stubServer([json({ items: [] })], { revoke: new Response(null, { status: 404 }) })
      renderSection({ kind: 'ok', value: [edge] })

      const dialog = await openRevoke(user)
      await user.click(within(dialog).getByRole('button', { name: text('shell.users.packageRunners.revoke') }))

      expect(await within(dialog).findByText(text('shell.users.packageRunners.revokeFailed'))).toBeVisible()
      expect(reads(fetchMock)).toHaveLength(0)
    })
  })
})
