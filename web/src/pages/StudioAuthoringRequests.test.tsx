import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthoringRequest, AuthoringRequestState } from '../platform/studio'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { optionTexts } from '../test/antd'
import { dialog, pick } from '../test/tableFilter'
import { platformCatalog, text } from '../test/texts'
import { StudioAuthoringRequests } from './StudioAuthoringRequests'

const application = 'PurchaseRequests'
const path = `/api/studio/apps/${application}/authoring-requests`

const request = (
  id: string,
  state: AuthoringRequestState,
  overrides: Partial<AuthoringRequest> = {},
): AuthoringRequest => ({
  id,
  application,
  author: 'u1',
  authorName: 'Linh Nguyen',
  text: 'Add a cost centre to every purchase request.',
  title: null,
  state,
  plan: null,
  round: 0,
  tokens: 0,
  autoAccept: false,
  sentAt: '2026-11-02T09:30:00Z',
  approvedAt: null,
  finishedAt: null,
  draft: null,
  app: { client: 'studio', name: null },
  ...overrides,
})

/** A page of the requests: `items` is the page and `totalCount` how many match in all. */
function answer(items: AuthoringRequest[], totalCount: number) {
  return new Response(JSON.stringify({ items, page: 1, pageSize: 20, totalCount }), {
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Answers the requests with `reply`, and `/api/me` as a person who may not administer users. */
function stubRequests(reply: (url: string) => Response) {
  const fetchMock = vi.fn(async (input: string) =>
    input.startsWith(path)
      ? reply(input)
      : input === '/api/me'
        ? new Response(JSON.stringify({ id: 'author', users: false }), {
            headers: { 'Content-Type': 'application/json' },
          })
        : new Response(null, { status: 404 }),
  )
  vi.stubGlobal('fetch', fetchMock)
  // The table's own choices of columns and views, and the signed-in person, are not a request for its rows.
  return () =>
    fetchMock.mock.calls
      .map(([input]) => input)
      .filter((input) => input !== '/api/me' && !input.startsWith('/api/me/tables/'))
}

const Location = () => <output data-testid="location">{useLocation().search}</output>

function renderRequests(address = '/studio?app=PurchaseRequests&view=requests') {
  render(
    <MemoryRouter initialEntries={[address]}>
      <ThemeModeProvider>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioAuthoringRequests application={application} />
          <Location />
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('StudioAuthoringRequests', () => {
  it('shows a Request, State, Sent by and Sent column', async () => {
    stubRequests(() => answer([request('r1', 'awaitingApproval', { title: 'Cost centre' })], 1))
    renderRequests()

    expect(await screen.findByText('Cost centre')).toBeVisible()
    for (const key of [
      'shell.studio.aiRequests.request',
      'shell.studio.aiRequests.state',
      'shell.studio.aiRequests.sentBy',
      'shell.studio.aiRequests.sent',
    ] as const) {
      expect(screen.getByRole('columnheader', { name: text(key) })).toBeVisible()
    }
  })

  it('shows each state as a status tag with its word, and a fix round as Working', async () => {
    stubRequests(() =>
      answer(
        [
          request('r1', 'awaitingApproval', { title: 'Cost centre' }),
          request('r2', 'fixing', { title: 'Supplier field' }),
        ],
        2,
      ),
    )
    renderRequests()

    const [waiting, fixing] = await screen.findAllByTestId('studio-ai-requests-state')
    expect(waiting).toHaveTextContent(text('shell.studio.aiRequest.state.awaitingApproval'))
    expect(waiting).toHaveAttribute('data-tone', 'attention')
    expect(fixing).toHaveTextContent(text('shell.studio.aiRequest.state.working'))
    expect(fixing).toHaveAttribute('data-tone', 'progress')
  })

  it('shows a blocked request, or one that needs no change, through the state tag with its word and tone', async () => {
    stubRequests(() =>
      answer(
        [request('r1', 'blocked', { title: 'Cost centre' }), request('r2', 'noChange', { title: 'Supplier field' })],
        2,
      ),
    )
    renderRequests()

    const [blocked, noChange] = await screen.findAllByTestId('studio-ai-requests-state')
    expect(blocked).toHaveTextContent(text('shell.studio.aiRequest.state.blocked'))
    expect(blocked).toHaveAttribute('data-tone', 'muted')
    expect(blocked).toHaveAttribute('data-state', 'blocked')
    expect(noChange).toHaveTextContent(text('shell.studio.aiRequest.state.noChange'))
    expect(noChange).toHaveAttribute('data-tone', 'muted')
    expect(noChange).toHaveAttribute('data-state', 'noChange')
  })

  it('offers Blocked first and No change needed after Accepted in the filter on State, and no Split', async () => {
    stubRequests(() => answer([request('r1', 'awaitingApproval', { title: 'Cost centre' })], 1))
    renderRequests()
    expect(await screen.findByText('Cost centre')).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick(text('shell.table.filterColumn'), 0, text('shell.studio.aiRequests.state'))
    await userEvent.click(within(dialog()).getAllByRole('combobox', { name: text('shell.table.filterValue') })[0])

    const options = optionTexts()
    // The column picker's own options may still be listed before the states, so Blocked is first among the states.
    const blocked = options.indexOf(text('shell.studio.aiRequest.state.blocked'))
    expect(blocked).toBeGreaterThanOrEqual(0)
    expect(options[blocked + 1]).toBe(text('shell.studio.aiRequest.state.planning'))
    expect(options.slice(0, blocked)).not.toContain(text('shell.studio.aiRequest.state.planning'))
    expect(options).not.toContain('Split')
    expect(options).toContain(text('shell.studio.aiRequest.state.noChange'))
    expect(options.indexOf(text('shell.studio.aiRequest.state.noChange'))).toBeGreaterThan(
      options.indexOf(text('shell.studio.aiRequest.state.accepted')),
    )
  })

  it('names an untitled request by its first sentence and links it to its page', async () => {
    stubRequests(() => answer([request('r3', 'planning', { text: 'Add a supplier field. Then keep it required.' })], 1))
    renderRequests()

    const link = await screen.findByRole('link', { name: 'Add a supplier field.' })
    expect(link).toHaveAttribute('href', '/studio?app=PurchaseRequests&view=requests&request=r3')
  })

  it('asks the server for the search, the filter, the sort and the page of the address', async () => {
    const filter = JSON.stringify({ all: [{ field: 'state', op: 'eq', value: 'working' }] })
    const requested = stubRequests(() => answer([request('r1', 'working', { title: 'Cost centre' })], 1))

    renderRequests(
      `/studio?app=PurchaseRequests&view=requests&search=cost&filter=${encodeURIComponent(filter)}&sort=-state&page=2&pageSize=50`,
    )

    expect(await screen.findByText('Cost centre')).toBeVisible()
    const [url] = requested()
    const query = new URLSearchParams(url.slice(path.length + 1))
    expect(query.get('search')).toBe('cost')
    expect(query.get('filter')).toBe(filter)
    expect(query.get('sort')).toBe('-state')
    expect(query.get('page')).toBe('2')
    expect(query.get('pageSize')).toBe('50')
    expect(screen.getByRole('searchbox', { name: text('shell.table.search') })).toHaveValue('cost')
  })

  it('keeps a search typed in the Search box in the address and asks the server again', async () => {
    const requested = stubRequests(() => answer([request('r1', 'working', { title: 'Cost centre' })], 1))
    renderRequests()
    await screen.findByText('Cost centre')

    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'report{Enter}')

    await vi.waitFor(() => expect(requested()).toContain(`${path}?search=report`))
    expect(screen.getByTestId('location')).toHaveTextContent('search=report')
  })
})
