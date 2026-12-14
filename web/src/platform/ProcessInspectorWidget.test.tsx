import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { tabTo, tagOf } from '../test/antd'
import { clickInDialog, pick } from '../test/tableFilter'
import { text } from '../test/texts'
import { designTokensFor } from './designTokens'
import { isSignInNeeded } from './signInNeeded'
import { assignLocation } from './navigation'
import { ProcessInspectorWidget } from './ProcessInspectorWidget'
import type { WidgetMetadata } from './site'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

vi.mock('./navigation')

const instancesPath = '/api/apps/E2eApp/processes/NoteReview/instances'
const deadLettersPath = '/api/apps/E2eApp/processes/NoteReview/dead-letters'

const inspectorWidget: WidgetMetadata = {
  type: 'processInspector',
  entity: null,
  dataSource: null,
  form: null,
  tasksPath: null,
  process: 'NoteReview',
  instancesPath,
  deadLettersPath,
  actions: [],
  rowActions: [],
  toolbarActions: [],
  parameters: {},
  priorities: {},
  access: null,
  detail: null,
  kpi: null,
  chart: null,
}

const waitingId = '0192f4a9-2d3e-7f40-8a1b-2c3d4e5f6a7b'
const completedId = '0192f4a9-2d3e-7f40-8a1b-2c3d4e5f6a7c'
const waitingSubjectId = '0192f4a7-3b1c-7e2d-9a4f-1c2d3e4f5a6b'
const completedSubjectId = '0192f4a7-3b1c-7e2d-9a4f-1c2d3e4f5a6d'

// In the inspection API's order: newest first.
const instancePage = JSON.stringify({
  items: [
    {
      id: waitingId,
      subjectId: waitingSubjectId,
      subjectLabel: 'Replace the worn carpet tiles',
      state: 'waiting',
      step: 'managerApproval',
      releaseId: '0192f49a-1b2c-7d3e-8f40-5b6c7d8e9f01',
      releaseNumber: 1,
      createdAt: '2026-10-10T02:05:00.123456Z',
      endedAt: null,
    },
    {
      id: completedId,
      subjectId: completedSubjectId,
      subjectLabel: null,
      state: 'completed',
      step: 'done',
      releaseId: '0192f49a-1b2c-7d3e-8f40-5b6c7d8e9f01',
      releaseNumber: 1,
      createdAt: '2026-10-09T02:05:00Z',
      endedAt: '2026-10-09T03:05:00Z',
    },
  ],
  page: 1,
  pageSize: 20,
  totalCount: 2,
})

const catalogs = [{ texts: platformEnglish, fallbackTexts: platformEnglish }]

const retryableId = '0192f4b0-1a2b-7c3d-8e4f-5a6b7c8d9e01'
const settledId = '0192f4b0-1a2b-7c3d-8e4f-5a6b7c8d9e02'

// Two open dead letters. The user may take commands on the first only.
const deadLetterPage = JSON.stringify({
  items: [
    {
      id: retryableId,
      kind: 'event.deliver',
      eventId: '0192f4b0-1a2b-7c3d-8e4f-5a6b7c8d9e10',
      triggerId: null,
      processInstanceId: null,
      emailId: null,
      webhookId: null,
      occurrenceAt: null,
      attempts: 5,
      lastError: 'System.InvalidOperationException',
      state: 'open',
      reason: null,
      settledBy: null,
      createdAt: '2026-10-10T02:05:00Z',
      settledAt: null,
      commands: ['redeliver', 'discard'],
    },
    {
      id: settledId,
      kind: 'trigger.fanOut',
      eventId: null,
      triggerId: null,
      processInstanceId: null,
      emailId: null,
      webhookId: null,
      occurrenceAt: null,
      attempts: 3,
      lastError: 'Npgsql.NpgsqlException',
      state: 'open',
      reason: null,
      settledBy: null,
      createdAt: '2026-10-09T02:05:00Z',
      settledAt: null,
      commands: [],
    },
  ],
  page: 1,
  pageSize: 20,
  totalCount: 2,
})

/**
 * Stubs `fetch` with the instance list and the dead letter list. It returns the requested
 * instance list URLs, and `deadLetterRequests` has the requests of the dead letter list.
 */
function stubInstances(body = instancePage, status = 200, deadLetters = deadLetterPage) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) =>
    input.startsWith(deadLettersPath)
      ? new Response(init?.method === 'POST' ? '{}' : deadLetters, { status: 200 })
      : new Response(body, { status }),
  )
  vi.stubGlobal('fetch', fetchMock)
  const deadLetterRequests = () =>
    fetchMock.mock.calls
      .filter(([url]) => url.startsWith(deadLettersPath))
      .map(([url, init]) => ({ url, method: init?.method ?? 'GET', body: init?.body }))
  return Object.assign(() => fetchMock.mock.calls.map(([url]) => url).filter((url) => url.startsWith(instancesPath)), {
    deadLetterRequests,
  })
}

function CurrentSearch() {
  return <output data-testid="search">{useLocation().search}</output>
}

function renderWidget(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/e2e/inspector${search}`]}>
      <TextProvider catalogs={catalogs} development={false}>
        <ProcessInspectorWidget sitePath="e2e" pageName="Inspector" widget={inspectorWidget} locale="en" />
      </TextProvider>
      <CurrentSearch />
    </MemoryRouter>,
  )
}

function renderWidgetInDark() {
  return render(
    <ThemeModeProvider initialMode="dark">
      <MemoryRouter initialEntries={['/e2e/inspector']}>
        <TextProvider catalogs={catalogs} development={false}>
          <ProcessInspectorWidget sitePath="e2e" pageName="Inspector" widget={inspectorWidget} locale="en" />
        </TextProvider>
      </MemoryRouter>
    </ThemeModeProvider>,
  )
}

describe('ProcessInspectorWidget', () => {
  it('lists the instances in the order of the inspection API, each named by its record and linking to its address', async () => {
    stubInstances()

    renderWidget()

    await screen.findByRole('row', { name: /managerApproval/ })
    for (const title of [
      text('shell.inspector.subject'),
      text('shell.inspector.state'),
      text('shell.inspector.step'),
      text('shell.inspector.release'),
      text('shell.inspector.createdAt'),
      text('shell.inspector.endedAt'),
    ]) {
      expect(screen.getByRole('columnheader', { name: title })).toBeInTheDocument()
    }
    expect(screen.queryByRole('columnheader', { name: text('shell.inspector.open') })).not.toBeInTheDocument()
    const [waiting, completed] = screen.getAllByRole('row').slice(1)
    expect(within(waiting).getByText(text('shell.inspector.states.waiting'))).toBeInTheDocument()
    expect(within(waiting).getByRole('link', { name: 'Replace the worn carpet tiles' })).toHaveAttribute(
      'href',
      `/e2e/inspector/${waitingId}`,
    )
    expect(waiting).not.toHaveTextContent(waitingSubjectId)
    expect(within(waiting).getAllByRole('cell')[3]).toHaveTextContent(/^1$/)
    // An instance that has not ended shows a muted dash in its end cell.
    expect(within(waiting).getAllByRole('cell')[5]).toHaveTextContent('—')
    expect(within(within(waiting).getAllByRole('cell')[5]).getByText('—')).toHaveStyle({
      color: designTokensFor('light').colour.textMuted,
    })
    expect(within(completed).getByText(text('shell.inspector.states.completed'))).toBeInTheDocument()
    expect(within(completed).getByText('done')).toBeInTheDocument()
    expect(within(completed).getByRole('link', { name: text('shell.inspector.open') })).toHaveAttribute(
      'href',
      `/e2e/inspector/${completedId}`,
    )
    expect(completed).not.toHaveTextContent(completedSubjectId)
    expect(within(completed).getAllByRole('cell')[5]).not.toHaveTextContent('—')
  })

  it('shows each instance state as a status tag in its tone', async () => {
    const states = [
      ['running', 'progress', text('shell.inspector.states.running')],
      ['waiting', 'progress', text('shell.inspector.states.waiting')],
      ['completed', 'success', text('shell.inspector.states.completed')],
      ['failed', 'danger', text('shell.inspector.states.failed')],
      ['cancelled', 'muted', text('shell.inspector.states.cancelled')],
    ]
    const template = JSON.parse(instancePage).items[0]
    stubInstances(
      JSON.stringify({
        items: states.map(([state], index) => ({
          ...template,
          id: `0192f4a9-2d3e-7f40-8a1b-2c3d4e5f6a8${index}`,
          step: `step${index}`,
          state,
        })),
        page: 1,
        pageSize: 20,
        totalCount: states.length,
      }),
    )

    renderWidget()

    await screen.findByRole('row', { name: /step0/ })
    const rows = screen.getAllByRole('row').slice(1)
    states.forEach(([, tone, words], index) => {
      const tag = within(within(rows[index]).getAllByRole('cell')[1]).getByText(words)
      expect(tagOf(tag)).toHaveAttribute('data-tone', tone)
    })
  })

  it('shows "No subject" as the record link of an instance without a subject', async () => {
    stubInstances(
      JSON.stringify({
        items: [{ ...JSON.parse(instancePage).items[0], subjectId: null, subjectLabel: null }],
        page: 1,
        pageSize: 20,
        totalCount: 1,
      }),
    )

    renderWidget()

    const row = await screen.findByRole('row', { name: /managerApproval/ })
    expect(within(row).getByRole('link', { name: text('shell.inspector.noSubject') })).toHaveAttribute(
      'href',
      `/e2e/inspector/${waitingId}`,
    )
  })

  it('shows a dash in the release cell when the release has no number', async () => {
    stubInstances(
      JSON.stringify({
        items: [{ ...JSON.parse(instancePage).items[0], releaseNumber: null }],
        page: 1,
        pageSize: 20,
        totalCount: 1,
      }),
    )

    renderWidget()

    const row = await screen.findByRole('row', { name: /managerApproval/ })
    expect(within(row).getAllByRole('cell')[3]).toHaveTextContent('—')
    expect(row).not.toHaveTextContent('0192f49a-1b2c-7d3e-8f40-5b6c7d8e9f01')
  })

  it('filters State is Failed through Filter, keeps the filter in the address and goes back to page 1', async () => {
    const requests = stubInstances()
    const user = userEvent.setup()

    renderWidget('?page=2&pageSize=10')

    await screen.findByRole('row', { name: /managerApproval/ })
    // The instance list's Filter comes first, the Dead letters section has its own below it.
    await user.click(screen.getAllByRole('button', { name: text('shell.table.filter') })[0])
    await pick(text('shell.table.filterColumn'), 0, text('shell.inspector.state'))
    await pick(text('shell.table.filterValue'), 0, text('shell.inspector.states.failed'))
    await clickInDialog(text('shell.table.filterApply'))

    const filter = JSON.stringify({ all: [{ field: 'state', op: 'eq', value: 'failed' }] })
    await waitFor(() =>
      expect(requests()).toContain(`${instancesPath}?${new URLSearchParams({ filter, pageSize: '10' })}`),
    )
    const address = new URLSearchParams(screen.getByTestId('search').textContent ?? '')
    expect(JSON.parse(address.get('filter')!)).toEqual({ all: [{ field: 'state', op: 'eq', value: 'failed' }] })
    expect(address.get('page')).toBeNull()
    expect(address.get('pageSize')).toBe('10')
  })

  it('searches, filters by Step and sorts by Release, keeps the view in the address and sends it as it is', async () => {
    const requests = stubInstances()
    const user = userEvent.setup()

    renderWidget()

    await screen.findByRole('row', { name: /managerApproval/ })
    // The dead letters list below has a Search box and Refresh of its own, so the query is scoped to the instances.
    const instances = within(screen.getByTestId('inspector-instances'))
    await user.type(instances.getByRole('searchbox', { name: text('shell.table.search') }), 'carpet{Enter}')
    await user.click(screen.getAllByRole('button', { name: text('shell.table.filter') })[0])
    await pick(text('shell.table.filterColumn'), 0, text('shell.inspector.step'))
    await pick(text('shell.table.filterOperator'), 0, text('shell.table.filterOp.contains'))
    await user.type(
      within(screen.getByRole('dialog')).getByRole('textbox', { name: text('shell.table.filterValue') }),
      'manager',
    )
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: text('shell.table.filterApply') }))
    await user.click(screen.getByRole('columnheader', { name: text('shell.inspector.release') }))

    const filter = JSON.stringify({ all: [{ field: 'step', op: 'contains', value: 'manager' }] })
    await waitFor(() =>
      expect(requests()).toContain(
        `${instancesPath}?${new URLSearchParams({ search: 'carpet', filter, sort: 'releaseNumber' })}`,
      ),
    )
    const address = new URLSearchParams(screen.getByTestId('search').textContent ?? '')
    expect(address.get('search')).toBe('carpet')
    expect(JSON.parse(address.get('filter')!)).toEqual({ all: [{ field: 'step', op: 'contains', value: 'manager' }] })
    expect(address.get('sort')).toBe('releaseNumber')
    expect(screen.getByRole('row', { name: /managerApproval/ })).toBeInTheDocument()
  })

  it('hides the Step column through Columns and keeps the choice in the address', async () => {
    stubInstances()
    const user = userEvent.setup()

    renderWidget()

    await screen.findByRole('row', { name: /managerApproval/ })
    // The dead letters list below has a Columns button of its own, so the query is scoped to the instances.
    const instances = within(screen.getByTestId('inspector-instances'))
    await user.click(instances.getByRole('button', { name: text('shell.table.columns') }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('checkbox', { name: text('shell.inspector.step') }))
    await user.click(within(dialog).getByRole('button', { name: text('shell.table.columnsApply') }))

    expect(screen.queryByRole('columnheader', { name: text('shell.inspector.step') })).not.toBeInTheDocument()
    const address = new URLSearchParams(screen.getByTestId('search').textContent ?? '')
    expect(address.get('columns')).toBe('subjectLabel,state,releaseNumber,createdAt,endedAt')
  })

  it('loads the same instances again on Refresh', async () => {
    const requests = stubInstances()
    const user = userEvent.setup()

    renderWidget()

    await screen.findByRole('row', { name: /managerApproval/ })
    await user.click(
      within(screen.getByTestId('inspector-instances')).getByRole('button', { name: text('shell.table.refresh') }),
    )

    await waitFor(() => expect(requests()).toEqual([instancesPath, instancesPath]))
    expect(await screen.findByRole('row', { name: /managerApproval/ })).toBeInTheDocument()
  })

  it('does not read an old state parameter and lists every instance', async () => {
    const requests = stubInstances()

    renderWidget('?state=waiting')

    await screen.findByRole('row', { name: /managerApproval/ })
    expect(requests()).toEqual([instancesPath])
  })

  it('shows the may-not-inspect message and no table on a 403', async () => {
    stubInstances('', 403)

    renderWidget()

    expect(await screen.findByTestId('inspector-forbidden')).toHaveTextContent(text('shell.inspector.forbidden'))
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('shows a load error on any other failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubInstances('', 500)

    renderWidget()

    expect(await screen.findByTestId('inspector-error')).toHaveTextContent(text('shell.inspector.loadFailed'))
    expect(screen.queryByRole('row', { name: /managerApproval/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: text('shell.table.filter') })).toHaveLength(2)
  })

  it('asks to sign in when nobody is signed in', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(assignLocation).mockReset()
    history.pushState(null, '', '/e2e/inspector')
    stubInstances('', 401)

    renderWidget()

    await waitFor(() => expect(isSignInNeeded()).toBe(true))
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it('shows the empty text when there are no instances', async () => {
    stubInstances(JSON.stringify({ items: [], page: 1, pageSize: 20, totalCount: 0 }))

    renderWidget()

    expect(await screen.findByText(text('shell.inspector.empty'))).toBeInTheDocument()
  })

  it('lists the open dead letters and shows the buttons only on rows whose commands hold them', async () => {
    const requests = stubInstances()

    renderWidget()

    const row = await screen.findByRole('row', { name: /event\.deliver/ })
    expect(requests.deadLetterRequests()[0]).toEqual({ url: `${deadLettersPath}?state=open`, method: 'GET' })
    expect(screen.getByRole('heading', { name: text('shell.inspector.deadLetters.title') })).toBeInTheDocument()
    for (const title of [
      text('shell.inspector.deadLetters.kind'),
      text('shell.inspector.deadLetters.attempts'),
      text('shell.inspector.deadLetters.lastError'),
      text('shell.inspector.deadLetters.createdAt'),
    ]) {
      expect(screen.getByRole('columnheader', { name: title })).toBeInTheDocument()
    }
    expect(within(row).getByText('System.InvalidOperationException')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: text('shell.inspector.commands.redeliver') })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: text('shell.inspector.commands.discard') })).toBeInTheDocument()
    const other = screen.getByRole('row', { name: /trigger\.fanOut/ })
    expect(within(other).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getAllByTestId(/^inspector-dead-letter-/)).toHaveLength(2)
  })

  it('draws the dead letters as a part under the instance list, headed by a level-2 heading with a rule above it', async () => {
    stubInstances()

    renderWidget()

    const part = await screen.findByRole('region', { name: text('shell.inspector.deadLetters.title') })
    expect(
      within(part).getByRole('heading', { level: 2, name: text('shell.inspector.deadLetters.title') }),
    ).toBeInTheDocument()
    expect(part.previousElementSibling).toHaveAttribute('role', 'separator')
  })

  it('shows the name of each dead letter button as a tooltip and opens its reason dialog', async () => {
    stubInstances()
    const user = userEvent.setup()

    renderWidget()

    const row = await screen.findByRole('row', { name: /event\.deliver/ })
    const redeliver = within(row).getByRole('button', { name: text('shell.inspector.commands.redeliver') })
    expect(redeliver.querySelector('.anticon-send')).not.toBeNull()
    const discard = within(row).getByRole('button', { name: text('shell.inspector.commands.discard') })
    expect(discard.querySelector('.anticon-delete')).not.toBeNull()
    await user.hover(redeliver)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(text('shell.inspector.commands.redeliver'))
    await user.click(discard)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(text('shell.inspector.commands.discard'))).toBeInTheDocument()
  })

  it('draws Discard in dangerText and names it on keyboard focus in dark mode', async () => {
    stubInstances()
    renderWidgetInDark()

    const row = await screen.findByRole('row', { name: /event\.deliver/ })
    const discard = within(row).getByRole('button', { name: text('shell.inspector.commands.discard') })
    expect(discard).toHaveStyle({ color: designTokensFor('dark').colour.dangerText })
    await tabTo(discard)

    expect(
      await screen.findByText(text('shell.inspector.commands.discard'), { selector: '[role="tooltip"]' }),
    ).toBeInTheDocument()
  })

  it('shows the empty text when no dead letter is open', async () => {
    stubInstances(instancePage, 200, JSON.stringify({ items: [], page: 1, pageSize: 20, totalCount: 0 }))

    renderWidget()

    expect(await screen.findByText(text('shell.inspector.deadLetters.empty'))).toBeInTheDocument()
  })

  it('shows an error in the dead letter section only, and keeps the instance list', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = vi.fn(async (input: string) =>
      input.startsWith(deadLettersPath) ? new Response('', { status: 500 }) : new Response(instancePage),
    )
    vi.stubGlobal('fetch', fetchMock)

    renderWidget()

    expect(await screen.findByTestId('inspector-dead-letters-error')).toHaveTextContent(
      text('shell.inspector.deadLetters.loadFailed'),
    )
    expect(screen.getByRole('row', { name: /managerApproval/ })).toBeInTheDocument()
  })

  it('redelivers with a reason, closes the dialog and requests the dead letters again', async () => {
    const requests = stubInstances()
    const user = userEvent.setup()

    renderWidget()

    await user.click(await screen.findByTestId(`inspector-dead-letter-redeliver-${retryableId}`))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(text('shell.inspector.commands.redeliver'))).toBeInTheDocument()
    await user.type(
      within(dialog).getByRole('textbox', { name: text('shell.inspector.commands.reason') }),
      'The trigger is back',
    )
    await user.click(within(dialog).getByRole('button', { name: text('shell.inspector.commands.send') }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() =>
      expect(requests.deadLetterRequests().map((request) => `${request.method} ${request.url}`)).toEqual([
        `GET ${deadLettersPath}?state=open`,
        `POST ${deadLettersPath}/${retryableId}/redeliver`,
        `GET ${deadLettersPath}?state=open`,
      ]),
    )
    expect(requests.deadLetterRequests()[1].body).toBe('{"reason":"The trigger is back"}')
  })

  it('sends the dead letters filter and page from the address under their own names, apart from the instance list', async () => {
    const requests = stubInstances()
    const filter = JSON.stringify({ all: [{ field: 'lastError', op: 'contains', value: 'Npgsql' }] })

    renderWidget(
      `?deadLetters.filter=${encodeURIComponent(filter)}&filter=${encodeURIComponent('{"all":[{"field":"step","op":"eq","value":"x"}]}')}`,
    )

    await screen.findByRole('row', { name: /event\.deliver/ })
    const params = new URL(requests.deadLetterRequests()[0].url, 'http://localhost').searchParams
    expect(params.get('state')).toBe('open')
    expect(params.get('filter')).toBe(filter)
    expect(params.get('page')).toBeNull()
    const instanceParams = new URL(requests()[0], 'http://localhost').searchParams
    expect(JSON.parse(instanceParams.get('filter')!)).toEqual({ all: [{ field: 'step', op: 'eq', value: 'x' }] })
  })

  it('sends the dead letters search, filter, sort and page from the address, with state=open', async () => {
    const requests = stubInstances()
    const filter = JSON.stringify({ all: [{ field: 'attempts', op: 'gt', value: 1 }] })

    renderWidget(
      `?deadLetters.search=Npgsql&deadLetters.filter=${encodeURIComponent(filter)}&deadLetters.sort=-attempts&deadLetters.page=2&deadLetters.pageSize=50`,
    )

    await screen.findByRole('row', { name: /event\.deliver/ })
    // The first request is checked alone, because the page past the end may be settled after it.
    const params = new URL(requests.deadLetterRequests()[0].url, 'http://localhost').searchParams
    expect(params.get('state')).toBe('open')
    expect(params.get('search')).toBe('Npgsql')
    expect(params.get('filter')).toBe(filter)
    expect(params.get('sort')).toBe('-attempts')
    expect(params.get('page')).toBe('2')
    expect(params.get('pageSize')).toBe('50')
  })

  it('keeps the toolbar and Refresh when the dead letters fail to load, and loads them again on Refresh', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let failing = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (!input.startsWith(deadLettersPath)) {
          return new Response(instancePage)
        }
        return failing ? new Response('', { status: 500 }) : new Response(deadLetterPage)
      }),
    )
    const user = userEvent.setup()

    renderWidget()

    const part = await screen.findByRole('region', { name: text('shell.inspector.deadLetters.title') })
    expect(await within(part).findByTestId('inspector-dead-letters-error')).toHaveTextContent(
      text('shell.inspector.deadLetters.loadFailed'),
    )
    expect(within(part).queryByRole('row')).not.toBeInTheDocument()
    failing = false

    await user.click(within(part).getByRole('button', { name: text('shell.table.refresh') }))

    expect(await within(part).findByRole('row', { name: /event\.deliver/ })).toBeInTheDocument()
    expect(within(part).queryByTestId('inspector-dead-letters-error')).not.toBeInTheDocument()
  })

  it('draws Search and a pager on the dead letters, and sorts them by Kind from the header', async () => {
    const requests = stubInstances()
    const user = userEvent.setup()

    renderWidget()

    const part = await screen.findByRole('region', { name: text('shell.inspector.deadLetters.title') })
    await within(part).findByRole('row', { name: /event\.deliver/ })
    expect(within(part).getByRole('searchbox', { name: text('shell.table.search') })).toBeInTheDocument()

    await user.click(within(part).getByRole('columnheader', { name: text('shell.inspector.deadLetters.kind') }))

    await waitFor(() =>
      expect(new URLSearchParams(screen.getByTestId('search').textContent ?? '').get('deadLetters.sort')).toBe('kind'),
    )
    await waitFor(() =>
      expect(
        requests.deadLetterRequests().map(({ url }) => new URL(url, 'http://localhost').searchParams.get('sort')),
      ).toContain('kind'),
    )
  })

  it('goes back to the last page with rows when settling empties the current page', async () => {
    const item = (id: string, kind: string) => ({
      ...JSON.parse(deadLetterPage).items[0],
      id,
      kind,
    })
    const first = item(retryableId, 'event.deliver')
    const second = item(settledId, 'trigger.fanOut')
    let settled = false
    const deadLetterGets: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (!input.startsWith(deadLettersPath)) {
          return new Response(instancePage)
        }
        if (init?.method === 'POST') {
          settled = true
          return new Response('{}')
        }
        deadLetterGets.push(input)
        const onSecondPage = input.includes('page=2')
        const items = settled ? (onSecondPage ? [] : [first]) : onSecondPage ? [second] : [first]
        return new Response(
          JSON.stringify({ items, page: onSecondPage ? 2 : 1, pageSize: 10, totalCount: settled ? 10 : 11 }),
        )
      }),
    )
    const user = userEvent.setup()

    renderWidget('?deadLetters.pageSize=10')

    await screen.findByRole('row', { name: /event\.deliver/ })
    await user.click(screen.getByTitle('2'))
    await waitFor(() =>
      expect(new URLSearchParams(screen.getByTestId('search').textContent ?? '').get('deadLetters.page')).toBe('2'),
    )
    await user.click(await screen.findByTestId(`inspector-dead-letter-discard-${settledId}`))
    const dialog = await screen.findByRole('dialog')
    await user.type(
      within(dialog).getByRole('textbox', { name: text('shell.inspector.commands.reason') }),
      'Not needed',
    )
    await user.click(within(dialog).getByRole('button', { name: text('shell.inspector.commands.send') }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('row', { name: /event\.deliver/ })).toBeInTheDocument()
    expect(screen.queryByText(text('shell.inspector.deadLetters.empty'))).not.toBeInTheDocument()
    expect(deadLetterGets).toEqual([
      `${deadLettersPath}?state=open&pageSize=10`,
      `${deadLettersPath}?state=open&page=2&pageSize=10`,
      `${deadLettersPath}?state=open&page=2&pageSize=10`,
      `${deadLettersPath}?state=open&pageSize=10`,
    ])
  })

  it("shows the server's problem title when a command is refused", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ title: 'The dead letter is not open.' }), { status: 409 })
      }
      return new Response(input.startsWith(deadLettersPath) ? deadLetterPage : instancePage)
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()

    renderWidget()

    await user.click(await screen.findByTestId(`inspector-dead-letter-discard-${retryableId}`))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(text('shell.inspector.commands.discard'))).toBeInTheDocument()
    await user.type(
      within(dialog).getByRole('textbox', { name: text('shell.inspector.commands.reason') }),
      'Not needed',
    )
    await user.click(within(dialog).getByRole('button', { name: text('shell.inspector.commands.send') }))

    expect(await within(dialog).findByTestId('inspector-command-error')).toHaveTextContent(
      'The dead letter is not open.',
    )
  })
})
