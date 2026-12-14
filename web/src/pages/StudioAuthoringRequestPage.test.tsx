import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatValue } from '../platform/formatValue'
import type {
  AuthoringPlan,
  AuthoringRequest,
  AuthoringRequestDiff,
  AuthoringRequestLink,
  AuthoringRequestState,
  AuthoringRequestStep,
  ReviewFinding,
  ReviewOutcomeEntry,
  StudioDiagnostic,
  StudioRequest,
  StudioRequestStatus,
  StudioResourceItem,
} from '../platform/studio'
import { studioRequestAddress, studioResourceAddress } from '../platform/studioAddress'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { alertDescription, busyMark } from '../test/antd'
import { platformCatalog, text, textPattern } from '../test/texts'
import { StudioAuthoringRequestPage } from './StudioAuthoringRequestPage'
import { requestName, requestResult } from './studioAuthoringRequest'

// `requestResult` is wrapped, so a test can count its calls. The wrapper answers as the model does.
vi.mock('./studioAuthoringRequest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./studioAuthoringRequest')>()
  return { ...actual, requestResult: vi.fn(actual.requestResult) }
})

const application = 'PurchaseRequests'
const sentAt = '2026-11-18T09:30:00Z'

/** Each state with the key of the words its state tag shows, as `authoringRequestStates` gives them. */
const stateWords = [
  ['blocked', 'shell.studio.aiRequest.state.blocked'],
  ['planning', 'shell.studio.aiRequest.state.planning'],
  ['awaitingApproval', 'shell.studio.aiRequest.state.awaitingApproval'],
  ['working', 'shell.studio.aiRequest.state.working'],
  ['checking', 'shell.studio.aiRequest.state.checking'],
  ['reviewing', 'shell.studio.aiRequest.state.reviewing'],
  ['fixing', 'shell.studio.aiRequest.state.working'],
  ['ready', 'shell.studio.aiRequest.state.ready'],
  ['accepted', 'shell.studio.aiRequest.state.accepted'],
  ['noChange', 'shell.studio.aiRequest.state.noChange'],
  ['dropped', 'shell.studio.aiRequest.state.dropped'],
  ['failed', 'shell.studio.aiRequest.state.failed'],
] as const

/** A plan of the plan's shape: its summary and changes, and every other group empty. */
function planOf(summary: string, changes: string[] = []): AuthoringPlan {
  return { summary, questions: [], changes, decisions: [], risks: [], checks: [], checklist: [], details: [] }
}

function request(overrides: Partial<AuthoringRequest> = {}): AuthoringRequest {
  return {
    id: 'r1',
    application,
    author: 'u2',
    authorName: 'Linh Nguyen',
    text: 'Add a supplier field.',
    title: null,
    state: 'planning',
    plan: null,
    round: 0,
    tokens: 0,
    autoAccept: false,
    sentAt,
    approvedAt: null,
    finishedAt: null,
    draft: null,
    app: { client: 'studio', name: null },
    ...overrides,
  }
}

/** The answer of the read route: the request, or 404 for a request the application does not have. */
function answer(body: AuthoringRequest | null) {
  return body === null
    ? new Response(null, { status: 404 })
    : new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
}

const scenario = {
  name: 'ApprovalBelowThreshold',
  resourceId: 'r1',
  file: 'scenarios/approval.json',
  outcome: 'passed' as const,
  durationMs: 10,
  step: null,
  path: null,
  message: null,
}

/** A `check` step with the checks given, which pass or fail as `outcome` says. */
function checkStep(checks: unknown, outcome: 'passed' | 'failed'): AuthoringRequestStep {
  return {
    kind: 'check',
    summary: null,
    outcome,
    tokens: 0,
    startedAt: sentAt,
    finishedAt: sentAt,
    checks: checks as AuthoringRequestStep['checks'],
    resource: null,
  }
}

const passedChecks = {
  compile: { outcome: 'passed', diagnostics: [] },
  packages: { outcome: 'notRun', items: [] },
  scenarios: { outcome: 'passed', request: null, diagnostics: [], items: [scenario] },
}

const problem = (code: string): StudioDiagnostic => ({
  code,
  severity: 'error',
  message: 'The reference has no target.',
  file: 'entities/cost-centre.json',
  path: '/fields/0',
  resourceId: null,
})

const failedCompile = {
  compile: { outcome: 'failed', diagnostics: [problem('AXIS-E101'), problem('AXIS-E102')] },
  packages: { outcome: 'notRun', items: [] },
  scenarios: { outcome: 'notRun', request: null, diagnostics: [], items: [] },
}

/** The changes of the request: an added entity, and a layer that marks one element of a module entity as each mark says. */
const diff: AuthoringRequestDiff = {
  start: 'c0',
  tip: 'c1',
  cursor: null,
  resources: [
    {
      file: 'entities/cost-centre.json',
      change: 'added',
      id: 'e2',
      kind: 'entity',
      name: 'CostCentre',
      before: null,
      after: '{"name":"CostCentre"}',
      target: null,
    },
    {
      file: 'customizations/purchase-request.json',
      change: 'changed',
      id: 'l1',
      kind: null,
      name: null,
      before: '{"target":"modules/purchasing/entities/request.json"}',
      after: '{"target":"modules/purchasing/entities/request.json"}',
      target: 'modules/purchasing/entities/request.json',
      module: {
        id: 'entity-1',
        kind: 'entity',
        name: 'PurchaseRequest',
        file: 'modules/purchasing/entities/request.json',
        before: '{"name":"PurchaseRequest","fields":[{"name":"amount"},{"name":"notes"}]}',
        after: '{"name":"PurchaseRequest","fields":[{"name":"amount","type":"number"},{"name":"supplier"}]}',
        marks: [
          { path: '/fields/1', mark: 'added' },
          { path: '/fields/0', mark: 'changed' },
        ],
        removed: [{ list: '/fields', key: 'notes', content: null }],
      },
    },
  ],
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** The accept's publish request, as the accept route and the request read route answer it. */
function acceptRequest(status: StudioRequestStatus, diagnostics: StudioDiagnostic[] = []): StudioRequest {
  return {
    id: 'p1',
    application,
    kind: 'accept',
    target: 'tenant',
    status,
    label: null,
    note: null,
    releaseId: null,
    diagnostics,
    scenarios: null,
  }
}

/** The preview of the draft, as the draft preview route and the request read route answer it. */
function previewRequest(status: StudioRequestStatus): StudioRequest {
  return { ...acceptRequest(status), id: 'p2', kind: 'publish', target: 'preview' }
}

const siteId = 'site-1'

/** The application's site, which the preview links name. */
const site: StudioResourceItem = {
  id: siteId,
  kind: 'site',
  name: 'Purchasing',
  file: 'sites/purchasing.json',
  version: 'a',
  usedBy: 0,
  titles: { en: 'Purchasing' },
}

/** The changes of a request whose draft adds the scenario `r1`, which no resource of the application holds. */
const scenarioAdded: AuthoringRequestDiff = {
  start: 'c0',
  tip: 'c1',
  cursor: null,
  resources: [
    {
      file: 'scenarios/approval.json',
      change: 'added',
      id: 'r1',
      kind: 'scenario',
      name: 'ApprovalBelowThreshold',
      before: null,
      after: '{"name":"ApprovalBelowThreshold"}',
      target: null,
      titles: null,
    },
  ],
}

/**
 * A server that answers by URL and method: a read answers the request as `server.current` holds it, and each action
 * answers with the request in the state it moves to, or with a 500 when `refuse` names it. `calls` lists the actions. The
 * diff answers `changed`, which is `diff` unless a test gives its own.
 */
function serverOf(current: AuthoringRequest, refuse: string[] = [], changed: AuthoringRequestDiff = diff) {
  const server = {
    current,
    /** The statuses that reads of the accept's publish request answer in turn, the last one for every read after. */
    accept: ['queued'] as StudioRequestStatus[],
    /** The statuses that reads of the draft's preview answer in turn, the last one for every read after. */
    preview: ['succeeded'] as StudioRequestStatus[],
    /** The diagnostics that the accept's publish request answers once it has failed. */
    acceptDiagnostics: [] as StudioDiagnostic[],
    calls: [] as { action: string; body: unknown }[],
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const action = String(input).split('/').pop() ?? ''
      if (init?.method !== 'POST') {
        // The changes of the request answer the diff, in one page.
        if (String(input).endsWith('/diff')) {
          return new Response(JSON.stringify(changed), { headers: { 'Content-Type': 'application/json' } })
        }
        // The accept's publish request. Once it reads succeeded, the request reads accepted, as the publisher moves it.
        if (String(input).endsWith('/requests/p1')) {
          const status = server.accept.length > 1 ? server.accept.shift()! : server.accept[0]
          if (status === 'succeeded') {
            server.current = { ...server.current, state: 'accepted' }
          }
          return json(acceptRequest(status, status === 'failed' ? server.acceptDiagnostics : []))
        }
        if (String(input).endsWith('/requests/p2')) {
          return json(previewRequest(server.preview.length > 1 ? server.preview.shift()! : server.preview[0]))
        }
        if (String(input).endsWith(`/resources/${siteId}`)) {
          return json({ ...site, content: { path: 'purchasing' } })
        }
        return answer(server.current)
      }
      server.calls.push({ action, body: init.body === undefined ? undefined : JSON.parse(String(init.body)) })
      if (refuse.includes(action)) {
        return new Response(null, { status: 500 })
      }
      // Send again posts a new request, which the server answers in planning.
      if (action === 'authoring-requests') {
        return json({ ...server.current, id: 'r2', state: 'planning' }, 201)
      }
      if (action === 'accept') {
        return json(acceptRequest('queued'), 202)
      }
      if (action === 'preview') {
        return json(previewRequest('queued'), 202)
      }
      const next = {
        approve: 'working',
        'change-plan': 'planning',
        'request-changes': 'working',
        answer: 'working',
        retry: 'working',
        drop: 'dropped',
      }[action] as AuthoringRequestState
      server.current = { ...server.current, state: next }
      return answer(server.current)
    }),
  }
  return server
}

/** Shows the address the router is at, so a test can read where an action opened. */
function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname + location.search}</output>
}

type PageProps = {
  onAskAi?: () => void
  userId?: string
  resources?: StudioResourceItem[]
  previewHost?: string | null
}

/** The page with its props, so a test can rerender it as it was. */
function pageOf(props: PageProps = {}) {
  return (
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <MemoryRouter initialEntries={[`/studio?app=${application}&view=requests&request=r1`]}>
          <StudioAuthoringRequestPage
            application={application}
            requestId="r1"
            userId={props.userId ?? 'u1'}
            onAskAi={props.onAskAi}
            resources={props.resources}
            previewHost={props.previewHost ?? null}
          />
          <Location />
        </MemoryRouter>
      </TextProvider>
    </ThemeModeProvider>
  )
}

function renderPage(props: PageProps = {}) {
  return render(pageOf(props))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('StudioAuthoringRequestPage', () => {
  it('shows the state as it changes, and stops asking once the request waits for its author', async () => {
    vi.useFakeTimers()
    let state: AuthoringRequestState = 'planning'
    const fetchMock = vi.fn(async () => answer(request({ state })))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.planning'),
    )

    state = 'awaitingApproval'
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )

    const reads = fetchMock.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(fetchMock).toHaveBeenCalledTimes(reads)
  })

  it.each([
    ['blocked', 'muted', 'shell.studio.aiRequest.state.blocked'],
    ['planning', 'progress', 'shell.studio.aiRequest.state.planning'],
    ['awaitingApproval', 'attention', 'shell.studio.aiRequest.state.awaitingApproval'],
    ['working', 'progress', 'shell.studio.aiRequest.state.working'],
    ['fixing', 'progress', 'shell.studio.aiRequest.state.working'],
    ['checking', 'progress', 'shell.studio.aiRequest.state.checking'],
    ['reviewing', 'progress', 'shell.studio.aiRequest.state.reviewing'],
    ['ready', 'attention', 'shell.studio.aiRequest.state.ready'],
    ['accepted', 'success', 'shell.studio.aiRequest.state.accepted'],
    ['dropped', 'muted', 'shell.studio.aiRequest.state.dropped'],
    ['failed', 'danger', 'shell.studio.aiRequest.state.failed'],
  ] as const)('shows %s in the %s tone', async (state, tone, key) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(request({ state }))),
    )
    renderPage()

    const tag = await screen.findByTestId('studio-ai-request-state')
    expect(tag.textContent).toBe(text(key))
    expect(tag).toHaveAttribute('data-tone', tone)
    expect(tag).toHaveAttribute('data-state', state)
  })

  it('shows that the request does not exist, with an Ask AI link that opens the request panel', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(null)),
    )
    const onAskAi = vi.fn()
    renderPage({ onAskAi })

    expect(await screen.findByText(text('shell.studio.aiRequest.notFound'))).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.aiRequest.askAi') }))
    expect(onAskAi).toHaveBeenCalledTimes(1)
  })

  it('shows the name cut at 80 characters and the words in full, with the line AI request and no sender line', async () => {
    const sentence =
      'Add a supplier field to the purchase request form so that every request names the supplier it comes from'
    const body = `${sentence}. It must be required for every new request.`
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(request({ text: body }))),
    )
    renderPage()

    const name = `${sentence.slice(0, 80).trimEnd()}…`
    expect(name).toHaveLength(81)
    expect(await screen.findByRole('heading', { level: 1, name })).toBeVisible()
    expect(screen.getByText(body)).toBeVisible()
    expect(screen.getByText(text('shell.studio.aiRequest.kind'))).toBeVisible()
    expect(screen.queryByText(/^Sent by/)).toBeNull()
  })

  it('names the co-authors in the line under the name, in the order they first worked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(request({ coAuthors: ['A', 'B'] }))),
    )
    renderPage()

    expect(await screen.findByText('AI request, co-authored with A and B')).toBeVisible()
    expect(screen.queryByText(text('shell.studio.aiRequest.kind'))).toBeNull()
  })

  it('shows the line AI request alone, with no co-authored text, for a request with no co-authors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(request({ coAuthors: [] }))),
    )
    renderPage()

    expect(await screen.findByText(text('shell.studio.aiRequest.kind'))).toBeVisible()
    expect(screen.queryByText(/co-authored/)).toBeNull()
  })

  it("shows AI's title as the heading once AI has set one, in place of the first sentence of the words", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        answer(request({ title: 'Add a supplier', state: 'awaitingApproval', plan: planOf('Adds a supplier field.') })),
      ),
    )
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Add a supplier' })).toBeVisible()
    expect(screen.queryByRole('heading', { level: 1, name: 'Add a supplier field.' })).not.toBeInTheDocument()
    expect(screen.getByText('Add a supplier field.')).toBeVisible()
  })

  it('shows the first sentence of the words as the heading while the title is null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answer(request({ title: null, text: 'Add a supplier field. It must be required.' }))),
    )
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Add a supplier field.' })).toBeVisible()
  })
})

describe('the plan and the guide', () => {
  const plan = planOf('Add a supplier text field to the Request entity.', [
    'Add a Supplier field.',
    'Show it on the form.',
  ])
  const waiting = () => request({ author: 'u1', state: 'awaitingApproval', plan })
  const button = (name: string) => screen.queryByRole('button', { name })

  it('shows its author the plan, where the request stands and the three actions, with no words', async () => {
    vi.stubGlobal('fetch', serverOf(waiting()).fetch)
    renderPage()

    expect(await screen.findByText('Add a supplier text field to the Request entity.')).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.approve') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.changePlan') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
  })

  it("shows the plan's summary, then each change as a bullet", async () => {
    vi.stubGlobal('fetch', serverOf(waiting()).fetch)
    renderPage()

    const part = await screen.findByTestId('studio-ai-request-plan')
    const summary = within(part).getByText('Add a supplier text field to the Request entity.')
    const items = within(part).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['Add a Supplier field.', 'Show it on the form.'])
    expect(summary.compareDocumentPosition(items[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows another reader the plan with no bar, and so no actions', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u2', state: 'awaitingApproval', plan })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )
    expect(screen.getByText(/Add a supplier text field to the Request entity\./)).toBeVisible()
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.changePlan'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.drop'))).toBeNull()
  })

  it('shows that AI writes the plan, with Drop… for its author only', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'planning' })).fetch)
    renderPage()

    expect(await screen.findByText(text('shell.studio.aiRequest.plan.writing'))).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.planning'),
    )
    expect(button(text('shell.studio.aiRequest.drop'))).not.toBeNull()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.changePlan'))).toBeNull()
  })

  it.each([
    ['working', 'shell.studio.aiRequest.state.working'],
    ['fixing', 'shell.studio.aiRequest.state.working'],
    ['checking', 'shell.studio.aiRequest.state.checking'],
    ['reviewing', 'shell.studio.aiRequest.state.reviewing'],
  ] as const)('shows its author a %s request with no words, and Drop… as its action', async (state, word) => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state, plan })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(text(word))
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
    expect(within(guide).queryByRole('button', { name: text('shell.studio.aiRequest.approve') })).toBeNull()
    expect(within(guide).queryByRole('button', { name: text('shell.studio.aiRequest.accept') })).toBeNull()
  })

  it.each([
    ['accepted', 'shell.studio.aiRequest.state.accepted'],
    ['dropped', 'shell.studio.aiRequest.state.dropped'],
    ['noChange', 'shell.studio.aiRequest.state.noChange'],
  ] as const)('shows its author a %s request with no bar', async (state, word) => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state, plan })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(text(word))
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
  })

  it.each(stateWords)('shows another reader a %s request with no bar', async (state, word) => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u2', state, plan })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(text(word))
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
  })

  it('gives the author of a failed request no words, with Send again and Drop…', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'failed', plan })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.failed'),
    )
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.sendAgain') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
  })

  it("sends a failed request's words and auto-accept choice as a new request, and opens its page", async () => {
    const server = serverOf(request({ author: 'u1', state: 'failed', plan, autoAccept: true }))
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.sendAgain') }))

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe(`/studio?app=${application}&view=requests&request=r2`),
    )
    expect(server.calls).toEqual([
      { action: 'authoring-requests', body: { text: 'Add a supplier field.', autoAccept: true } },
    ])
  })

  it('shows another reader a failed request with no bar, and so no Send again and no Drop…', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u2', state: 'failed', plan })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.failed'),
    )
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(button(text('shell.studio.aiRequest.sendAgain'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.drop'))).toBeNull()
  })

  it('shows "That did not work. Try again." when Send again is refused, and stays on the failed request', async () => {
    const server = serverOf(request({ author: 'u1', state: 'failed', plan }), ['authoring-requests'])
    vi.stubGlobal('fetch', server.fetch)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.sendAgain') }))

    expect(await screen.findByTestId('studio-ai-request-error')).toHaveTextContent(
      text('shell.studio.aiRequest.failed'),
    )
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(text('shell.studio.aiRequest.state.failed'))
    expect(screen.getByTestId('location').textContent).toBe(`/studio?app=${application}&view=requests&request=r1`)
  })

  it('approves the plan and shows the request as Working', async () => {
    const server = serverOf(waiting())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.approve') }))

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.working'),
      ),
    )
    expect(server.calls).toEqual([{ action: 'approve', body: undefined }])
    expect(screen.queryByTestId('studio-ai-request-error')).toBeNull()
  })

  it('shows "That did not work. Try again." above the plan when Approve plan is refused', async () => {
    const server = serverOf(waiting(), ['approve'])
    vi.stubGlobal('fetch', server.fetch)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.approve') }))

    const alert = await screen.findByTestId('studio-ai-request-error')
    expect(alert).toHaveTextContent(text('shell.studio.aiRequest.failed'))
    const planPart = screen.getByTestId('studio-ai-request-plan')
    expect(alert.compareDocumentPosition(planPart) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )
  })

  it('asks for a new plan with a comment and shows the request as Planning', async () => {
    const server = serverOf(waiting())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.changePlan') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.changePlan.title') })
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: text('shell.studio.aiRequest.changePlan.label') }),
      'Use a list',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.changePlan.send') }))

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.planning'),
      ),
    )
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.planning'),
    )
    expect(server.calls).toEqual([{ action: 'change-plan', body: { comment: 'Use a list' } }])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks for the comment before it sends a change of plan', async () => {
    const server = serverOf(waiting())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.changePlan') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.changePlan.title') })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.changePlan.send') }))

    expect(await within(dialog).findByText(text('shell.studio.aiRequest.changePlan.required'))).toBeInTheDocument()
    expect(server.calls).toEqual([])
  })

  it('shows "That did not work. Try again." inside the dialog when a change of plan is refused', async () => {
    const server = serverOf(waiting(), ['change-plan'])
    vi.stubGlobal('fetch', server.fetch)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.changePlan') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.changePlan.title') })
    await userEvent.type(within(dialog).getByRole('textbox'), 'Use a list')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.changePlan.send') }))

    expect(await within(dialog).findByText(text('shell.studio.aiRequest.failed'))).toBeVisible()
    expect(screen.queryByTestId('studio-ai-request-error')).toBeNull()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )
  })

  it('drops the request after a confirmation and shows it as Dropped', async () => {
    const server = serverOf(waiting())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.drop') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.drop.title') })
    expect(within(dialog).getByText(text('shell.studio.aiRequest.drop.body'))).toBeVisible()
    expect(server.calls).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.drop.confirm') }))

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.dropped'),
      ),
    )
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(server.calls).toEqual([{ action: 'drop', body: undefined }])
  })

  it('shows "That did not work. Try again." when a drop is refused', async () => {
    const server = serverOf(waiting(), ['drop'])
    vi.stubGlobal('fetch', server.fetch)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.drop') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.drop.title') })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.drop.confirm') }))

    expect(await screen.findByTestId('studio-ai-request-error')).toHaveTextContent(
      text('shell.studio.aiRequest.failed'),
    )
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )
  })
})

describe('the split a plan proposes', () => {
  const parts = [
    { title: 'Suppliers with their contacts', summary: 'Add the Supplier entity with its contacts.', needs: [] },
    { title: 'A supplier on each purchase request', summary: 'Add the supplier field to the request.', needs: [1] },
    { title: 'A weekly report of spend by supplier', summary: 'Add the spend report.', needs: [1] },
  ]
  const splitPlan: AuthoringPlan = {
    ...planOf('Add suppliers with their contacts, a supplier on each request and a weekly report.', [
      'Add a Supplier entity.',
    ]),
    parts,
  }
  const waitingSplit = (overrides: Partial<AuthoringRequest> = {}) =>
    request({ author: 'u1', state: 'awaitingApproval', plan: splitPlan, ...overrides })
  const button = (name: string) => screen.queryByRole('button', { name })
  const splitGroup = async () => {
    const groups = await screen.findAllByTestId('studio-ai-request-plan-group')
    return groups.find((group) => group.firstElementChild?.textContent === text('shell.studio.aiRequest.plan.split'))
  }

  it('shows its author Suggested split with the part titles, the bar and Approve the split, with Change the plan… and Drop…', async () => {
    const server = serverOf(waitingSplit())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    const group = await splitGroup()
    expect(group).toBeDefined()
    expect(
      within(group!)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(parts.map((part) => part.title))
    expect(screen.queryByText(parts[0].summary)).toBeNull()
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByText(text('shell.studio.aiRequest.guide.split', { count: 3 }))).toBeVisible()
    expect(within(guide).getByTestId('studio-ai-request-approve-split')).toHaveTextContent(
      text('shell.studio.aiRequest.approveSplit'),
    )
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.changePlan') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
  })

  it('approves the split through the approve route and shows the request as Working', async () => {
    const server = serverOf(waitingSplit())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.approveSplit') }))

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.working'),
      ),
    )
    expect(server.calls).toEqual([{ action: 'approve', body: undefined }])
  })

  it('shows no split for a plan with questions: no Suggested split, no split words and no Approve the split', async () => {
    const questions = [{ question: 'Which type is the supplier?', options: ['Text', 'Number'], recommended: 1 }]
    vi.stubGlobal('fetch', serverOf(waitingSplit({ plan: { ...splitPlan, questions } })).fetch)
    renderPage()

    const guide = await screen.findByTestId('studio-ai-request-guide')
    expect(within(guide).getByText(text('shell.studio.aiRequest.guide.questionsOne'))).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.answer') })).toBeVisible()
    expect(screen.queryByText(text('shell.studio.aiRequest.plan.split'))).toBeNull()
    expect(screen.queryByText(textPattern('shell.studio.aiRequest.guide.split', { count: 3 }))).toBeNull()
    expect(button(text('shell.studio.aiRequest.approveSplit'))).toBeNull()
  })

  it('shows another reader Suggested split with no bar, and so no Approve the split', async () => {
    vi.stubGlobal('fetch', serverOf(waitingSplit()).fetch)
    renderPage({ userId: 'u2' })

    expect(await splitGroup()).toBeDefined()
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(button(text('shell.studio.aiRequest.approveSplit'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.drop'))).toBeNull()
  })
})

describe('a split request and its parts', () => {
  const parts = [
    { title: 'Suppliers with their contacts', summary: 'Add the Supplier entity.', needs: [] },
    { title: 'A supplier on each purchase request', summary: 'Add the supplier field.', needs: [1] },
    { title: 'A weekly report of spend by supplier', summary: 'Add the spend report.', needs: [2] },
  ]
  const splitPlan: AuthoringPlan = {
    ...planOf('Add suppliers, a supplier on each request and a weekly report.'),
    parts,
  }
  const splitLink: AuthoringRequestLink = { id: 'r0', title: 'Add suppliers to purchase requests', state: 'working' }
  const splitParts: AuthoringRequestLink[] = [
    { id: 'p1', title: parts[0].title, state: 'accepted' },
    { id: 'p2', title: parts[1].title, state: 'noChange' },
    { id: 'p3', title: parts[2].title, state: 'working' },
  ]
  const button = (name: string) => screen.queryByRole('button', { name })

  it('shows its author Parts with each part as a link and its tag, and the bar reads the parts done, with Drop… and no Work or Result', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(
        request({
          author: 'u1',
          state: 'working',
          approvedAt: sentAt,
          plan: splitPlan,
          parts: splitParts,
        }),
      ).fetch,
    )
    renderPage()

    const section = await screen.findByTestId('studio-ai-request-parts-part')
    expect(within(section).getByRole('heading', { name: text('shell.studio.aiRequest.part.parts') })).toBeVisible()
    expect(within(section).getByText(text('shell.studio.aiRequest.part.parts.line'))).toBeVisible()
    const links = within(section).getAllByTestId('studio-ai-request-parts-link')
    expect(links.map((link) => link.textContent)).toEqual(parts.map((part) => part.title))
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      splitParts.map((part) => studioRequestAddress(application, part.id)),
    )
    expect(
      Array.from(screen.getByTestId('studio-ai-request-parts').querySelectorAll('[data-state]')).map((tag) =>
        tag.getAttribute('data-state'),
      ),
    ).toEqual(['accepted', 'noChange', 'working'])
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByText(text('shell.studio.aiRequest.guide.parts', { done: 2, count: 3 }))).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
    expect(screen.queryByText(text('shell.studio.aiRequest.plan.split'))).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-work-part')).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-result-part')).toBeNull()
  })

  it('shows an accepted split request its Plan and Parts and no Result, and shows another reader no bar', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(
        request({
          author: 'u1',
          state: 'accepted',
          approvedAt: sentAt,
          plan: splitPlan,
          parts: splitParts,
          steps: [checkStep(passedChecks, 'passed')],
        }),
      ).fetch,
    )
    renderPage({ userId: 'u2' })

    expect(await screen.findByTestId('studio-ai-request-parts-part')).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-plan-part')).toBeVisible()
    expect(screen.queryByTestId('studio-ai-request-result-part')).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(button(text('shell.studio.aiRequest.drop'))).toBeNull()
  })

  it('shows a blocked part its facts, Parent request, Blocked by and Blocking, each a line of links with no tag', async () => {
    const blockedBy: AuthoringRequestLink[] = [
      { id: 'p1', title: parts[0].title, state: 'accepted' },
      { id: 'p2', title: parts[1].title, state: 'working' },
    ]
    const blocking: AuthoringRequestLink[] = [{ id: 'p4', title: 'The last part', state: 'blocked' }]
    vi.stubGlobal(
      'fetch',
      serverOf(
        request({
          author: 'u1',
          state: 'blocked',
          text: 'Add a weekly report of spend by supplier.',
          partOf: splitLink,
          blockedBy,
          blocking,
        }),
      ).fetch,
    )
    renderPage()

    const facts = await screen.findByTestId('studio-ai-request-facts')
    expect(screen.getByTestId('studio-ai-request-part-of')).toHaveTextContent(splitLink.title!)
    expect(screen.getByTestId('studio-ai-request-part-of').querySelector('a')).toHaveAttribute(
      'href',
      studioRequestAddress(application, 'r0'),
    )
    expect(screen.getByTestId('studio-ai-request-blocked-by').textContent).toBe(`${parts[0].title}, ${parts[1].title}`)
    expect(
      Array.from(screen.getByTestId('studio-ai-request-blocked-by').querySelectorAll('a')).map((link) =>
        link.getAttribute('href'),
      ),
    ).toEqual(blockedBy.map((part) => studioRequestAddress(application, part.id)))
    expect(screen.getByTestId('studio-ai-request-blocking').textContent).toBe('The last part')
    expect(facts.querySelectorAll('[data-state]')).toHaveLength(0)
    expect(within(facts).getByText(text('shell.studio.aiRequest.fact.partOf'))).toBeVisible()
    expect(within(facts).getByText(text('shell.studio.aiRequest.fact.blockedBy'))).toBeVisible()
    expect(within(facts).getByText(text('shell.studio.aiRequest.fact.blocking'))).toBeVisible()
    expect(screen.getByText(text('shell.studio.aiRequest.part.request'))).toBeVisible()
    expect(screen.getByText(text('shell.studio.aiRequest.part.request.line'))).toBeVisible()
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByText(text('shell.studio.aiRequest.guide.blocked'))).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
  })

  it('shows no Blocked by and no blocked words for a working part that waits for no part', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(
        request({
          author: 'u1',
          state: 'working',
          approvedAt: sentAt,
          plan: planOf('Add the Supplier entity.'),
          partOf: splitLink,
          blockedBy: [],
          blocking: [],
        }),
      ).fetch,
    )
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-part-of')).toBeVisible()
    expect(screen.queryByTestId('studio-ai-request-blocked-by')).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-blocking')).toBeNull()
    expect(screen.queryByText(text('shell.studio.aiRequest.guide.blocked'))).toBeNull()
    expect(screen.getByText(text('shell.studio.aiRequest.part.request'))).toBeVisible()
  })

  it('shows a plain request no facts and no Request heading', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ author: 'u1', state: 'awaitingApproval', plan: planOf('Add a supplier field.') })).fetch,
    )
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-plan-part')).toBeVisible()
    expect(screen.queryByTestId('studio-ai-request-facts')).toBeNull()
    expect(screen.queryByText(text('shell.studio.aiRequest.part.request'))).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-parts-part')).toBeNull()
  })
})

describe("the plan's groups", () => {
  const fullPlan: AuthoringPlan = {
    summary: 'Add a supplier field.',
    questions: [
      { question: 'Which type is the supplier?', options: ['Short answer', 'Reference', 'Pick list'], recommended: 2 },
      { question: 'Is it required?', options: ['Keep it', 'Drop it'], recommended: 0 },
    ],
    changes: ['Add a Supplier field.'],
    decisions: [{ decision: 'Use a reference', reason: 'It keeps one supplier name.' }],
    risks: ['Old requests have no supplier.'],
    checks: ['A request saves with a supplier.'],
    checklist: [{ item: 'The draft does what the plan says.', how: 'It adds only the field.' }],
    details: ['Add the field to the Request entity.'],
  }
  const asking = (overrides: Partial<AuthoringRequest> = {}) =>
    request({ author: 'u1', state: 'awaitingApproval', plan: fullPlan, ...overrides })
  const button = (name: string) => screen.queryByRole('button', { name })

  it('shows the six groups in the documented order, with no Checklist group', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    const groups = await screen.findAllByTestId('studio-ai-request-plan-group')
    expect(groups.map((group) => group.firstElementChild?.textContent)).toEqual([
      text('shell.studio.aiRequest.plan.questions'),
      text('shell.studio.aiRequest.plan.changes'),
      text('shell.studio.aiRequest.plan.decisions'),
      text('shell.studio.aiRequest.plan.risks'),
      text('shell.studio.aiRequest.plan.checks'),
      text('shell.studio.aiRequest.plan.notes'),
    ])
    expect(screen.queryByText(text('shell.studio.aiRequest.gate.checklist'))).toBeNull()
    expect(screen.queryByText('The draft does what the plan says.')).toBeNull()
    expect(screen.queryByText('It adds only the field.')).toBeNull()
  })

  it('shows no heading for an empty group', async () => {
    vi.stubGlobal('fetch', serverOf(asking({ plan: { ...fullPlan, risks: [] } })).fetch)
    renderPage()

    await screen.findAllByTestId('studio-ai-request-plan-group')
    expect(screen.queryByText(text('shell.studio.aiRequest.plan.risks'))).toBeNull()
    expect(screen.getByText(text('shell.studio.aiRequest.plan.decisions'))).toBeVisible()
  })

  it('shows each decision and its reason in one list item, with no line break', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    const items = await screen.findAllByRole('listitem')
    const decision = items.find((item) => item.textContent === 'Use a reference It keeps one supplier name.')
    expect(decision).toBeInTheDocument()
    expect(decision?.querySelector('br')).toBeNull()
  })

  it('lists the acceptance criteria as a plain list of entries', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    const groups = await screen.findAllByTestId('studio-ai-request-plan-group')
    const criteria = groups.find(
      (group) => group.firstElementChild?.textContent === text('shell.studio.aiRequest.plan.checks'),
    )
    expect(criteria).toBeDefined()
    const items = within(criteria as HTMLElement).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['A request saves with a supplier.'])
    expect(items[0].querySelector('br')).toBeNull()
  })

  it('lists the options of each question and marks the recommended one', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    expect(
      await screen.findByText(text('shell.studio.aiRequest.plan.recommended', { option: 'Reference' })),
    ).toBeVisible()
    expect(screen.getByText('Short answer')).toBeVisible()
    expect(screen.getAllByText(textPattern('shell.studio.aiRequest.plan.recommended'))).toHaveLength(1)
  })

  it('shows the implementation notes at first, with no button to fold them', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    expect(await screen.findByText('Add the field to the Request entity.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^(Show|Hide) the / })).toBeNull()
  })

  it('tells its author that two questions wait and offers Answer… in place of Approve plan', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    const guide = await screen.findByTestId('studio-ai-request-guide')
    expect(within(guide).getByText(text('shell.studio.aiRequest.guide.questions', { count: 2 }))).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.answer') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.changePlan'))).toBeNull()
  })

  it('says "1 question to answer" for one question', async () => {
    vi.stubGlobal('fetch', serverOf(asking({ plan: { ...fullPlan, questions: [fullPlan.questions[0]] } })).fetch)
    renderPage()

    expect(await screen.findByText(text('shell.studio.aiRequest.guide.questionsOne'))).toBeVisible()
  })

  it('sends the answers as a change of plan', async () => {
    const server = serverOf(asking())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.answer') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.answer.title') })
    expect(within(dialog).getByText(text('shell.studio.aiRequest.answer.help'))).toBeVisible()
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: text('shell.studio.aiRequest.answer.label') }),
      'A reference, required',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.changePlan.send') }))

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.planning'),
      ),
    )
    expect(server.calls).toEqual([{ action: 'change-plan', body: { comment: 'A reference, required' } }])
  })

  it('asks for the answers before it sends them', async () => {
    const server = serverOf(asking())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.answer') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.answer.title') })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.changePlan.send') }))

    expect(await within(dialog).findByText(text('shell.studio.aiRequest.answer.required'))).toBeInTheDocument()
    expect(server.calls).toEqual([])
  })

  it('shows another reader a plan with questions and no bar, and so no Answer…', async () => {
    vi.stubGlobal('fetch', serverOf(asking({ author: 'u2' })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.awaitingApproval'),
    )
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(button(text('shell.studio.aiRequest.answer'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.approve'))).toBeNull()
    expect(button(text('shell.studio.aiRequest.drop'))).toBeNull()
  })
})

describe('the story of a request', () => {
  const plan = planOf('The plan adds the field.')
  const approvedAt = '2026-11-18T09:05:00Z'
  const approved = { author: 'u1', plan, approvedAt }
  const ready = checkStep(passedChecks, 'passed')
  /** A step of a kind with its comment, as the author's words and the plan's changes give it. */
  const commented = (kind: string, summary: string | null): AuthoringRequestStep => ({
    kind,
    summary,
    outcome: null,
    tokens: 0,
    startedAt: sentAt,
    finishedAt: sentAt,
    checks: null,
    resource: null,
  })

  it('shows the words first with no heading, then Change of plan, Plan, Work and Result as parts in that order', async () => {
    const steps = [
      commented('planChange', 'Add the cost centre.'),
      commented('planChange', 'Also add it to the form.'),
      ready,
    ]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'accepted', steps })).fetch)
    renderPage()

    const feed = await screen.findByTestId('studio-ai-request-feed')
    const words = within(feed).getByTestId('studio-ai-request-words')
    expect(within(words).getByText('Add a supplier field.')).toBeVisible()
    expect(within(words).queryByRole('heading')).toBeNull()
    expect(
      within(feed)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      text('shell.studio.aiRequest.part.changeOfPlan'),
      text('shell.studio.aiRequest.part.changeOfPlan'),
      text('shell.studio.aiRequest.part.plan'),
      text('shell.studio.aiRequest.part.work'),
      text('shell.studio.aiRequest.part.result'),
    ])
    expect(within(feed).queryAllByRole('img')).toHaveLength(0)
  })

  it('gives each part after the words one line under its heading, as the table in the feed gives it', async () => {
    const steps = [commented('planChange', 'Add the cost centre.'), ready]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'accepted', steps })).fetch)
    renderPage()

    const feed = await screen.findByTestId('studio-ai-request-feed')
    const lines = [
      ['studio-ai-request-change-of-plan', 'shell.studio.aiRequest.part.changeOfPlan.line'],
      ['studio-ai-request-plan-part', 'shell.studio.aiRequest.part.plan.line'],
      ['studio-ai-request-work-part', 'shell.studio.aiRequest.part.work.line'],
      ['studio-ai-request-result-part', 'shell.studio.aiRequest.part.result.line'],
    ] as const
    for (const [testId, key] of lines) {
      expect(within(within(feed).getByTestId(testId)).getByText(text(key))).toBeVisible()
    }
  })

  it('shows no mark and no line of who did what and when, and no Dropped part for a dropped request', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ ...approved, state: 'dropped', finishedAt: '2026-11-18T10:00:00Z' })).fetch,
    )
    renderPage()

    const feed = await screen.findByTestId('studio-ai-request-feed')
    expect(screen.getByRole('heading', { level: 1, name: 'Add a supplier field.' })).toBeVisible()
    expect(screen.getByText(text('shell.studio.aiRequest.kind'))).toBeVisible()
    expect(within(feed).queryAllByRole('img')).toHaveLength(0)
    expect(screen.queryByText(/^Sent by/)).toBeNull()
    expect(within(feed).queryByText(/Approved on/)).toBeNull()
    expect(within(feed).queryByText(/^Dropped$/)).toBeNull()
  })

  it.each([
    ['the author', 'u1'],
    ['another reader', 'u9'],
  ])('shows steps, plan notes and checks to %s, with no Show or Hide button', async (_, userId) => {
    const detailed = {
      ...planOf('The plan adds the field.', ['Show it on the form.']),
      details: ['Keep the field optional.'],
    }
    const steps = [commented('work', null), ready]
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'ready', plan: detailed, approvedAt, steps })).fetch)
    renderPage({ userId })

    expect(await screen.findByTestId('studio-ai-request-history')).toBeVisible()
    expect(screen.getByText('Keep the field optional.')).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-checks')).toBeVisible()
    // The page's only folds are the Result's rows, which fold on their own, see docs/reference/ai-authoring-in-studio.md#the-results-groups.
    const folds = screen.queryAllByRole('button', { name: /^(Show|Hide) the / })
    const outside = folds.filter(
      (button) =>
        button.closest('[data-testid="studio-ai-request-checks"], [data-testid="studio-ai-request-review"]') === null,
    )
    expect(outside).toEqual([])
  })

  it('shows the failure of a request that failed after its plan was approved in the Work part, as one alert', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ ...approved, state: 'failed', steps: [checkStep(failedCompile, 'failed')] })).fetch,
    )
    renderPage()

    const work = await screen.findByTestId('studio-ai-request-work-part')
    expect(within(work).getByTestId('studio-ai-request-failure')).toBeVisible()
    expect(
      within(screen.getByTestId('studio-ai-request-plan-part')).queryByTestId('studio-ai-request-failure'),
    ).toBeNull()
    expect(screen.getAllByTestId('studio-ai-request-failure')).toHaveLength(1)
  })

  it('shows the failure of a request that failed before its plan was approved in the Plan part', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'failed' })).fetch)
    renderPage()

    const planPart = await screen.findByTestId('studio-ai-request-plan-part')
    expect(within(planPart).getByTestId('studio-ai-request-failure')).toHaveTextContent(
      text('shell.studio.aiRequest.failure.line', { reason: text('shell.studio.aiRequest.failure.unfinished') }),
    )
  })

  it('shows the accept the page follows, and its conflict, first in the Result part, above its checks', async () => {
    const server = serverOf(request({ ...approved, state: 'ready', steps: [ready] }))
    server.accept = ['failed']
    server.acceptDiagnostics = [{ ...problem('AXC0377'), message: 'Changed.', resourceId: 'e2' }]
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.accept') }))

    const conflict = await screen.findByTestId('studio-ai-request-conflict')
    expect(within(screen.getByTestId('studio-ai-request-result-part')).getByTestId('studio-ai-request-conflict')).toBe(
      conflict,
    )
    const checks = screen.getByTestId('studio-ai-request-checks')
    expect(conflict.compareDocumentPosition(checks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('Preview the draft', () => {
  const ready = (overrides: Partial<AuthoringRequest> = {}) =>
    request({
      state: 'ready',
      author: 'u1',
      plan: planOf('Add a field.'),
      steps: [checkStep(passedChecks, 'passed')],
      draft: 'd1',
      ...overrides,
    })
  const previewHost = 'preview.example.test'

  it.each([
    ['another person', ready({ author: 'u2' }), previewHost],
    ['a deployment without a preview host', ready(), null],
    ['a request that is not ready', ready({ state: 'working' }), previewHost],
    ['a request without a draft', ready({ draft: null }), previewHost],
  ] as const)('is not shown for %s', async (_, shown, host) => {
    vi.stubGlobal('fetch', serverOf(shown).fetch)
    renderPage({ previewHost: host, resources: [site] })

    await screen.findByTestId('studio-ai-request-state')
    expect(screen.queryByTestId('studio-ai-request-preview')).toBeNull()
  })

  it('sends the draft route, is off while the preview runs and ends the status line with a link named by each site', async () => {
    const server = serverOf(ready())
    server.preview = ['running', 'succeeded']
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ previewHost, resources: [site] })

    const button = await screen.findByTestId('studio-ai-request-preview')
    expect(button).toHaveTextContent(text('shell.studio.aiRequest.previewDraft'))
    await userEvent.click(button)

    expect(server.calls).toEqual([{ action: 'preview', body: undefined }])
    expect(server.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/drafts/d1/preview'),
      expect.objectContaining({ method: 'POST' }),
    )
    expect(await screen.findByTestId('studio-request-status')).toHaveAttribute('data-status', 'queued')
    expect(screen.getByTestId('studio-ai-request-preview')).toBeDisabled()

    const link = await screen.findByTestId('studio-preview-link')
    expect(link).toHaveTextContent(text('shell.studio.request.openSite', { site: 'Purchasing' }))
    expect(link.getAttribute('href')).toContain('//preview.example.test')
    expect(link.getAttribute('href')).toMatch(/\/purchasing$/)
    expect(screen.getByTestId('studio-request-status')).toHaveTextContent(
      `${text('shell.studio.request.previewed')} ${text('shell.studio.request.openSite', { site: 'Purchasing' })}`,
    )
    expect(screen.getByTestId('studio-ai-request-preview')).toBeEnabled()
    expect(screen.getByTestId('studio-ai-request-result')).toContainElement(link)
  })

  it('shows an error and no status line when the draft route is refused', async () => {
    vi.stubGlobal('fetch', serverOf(ready(), ['preview']).fetch)
    renderPage({ previewHost, resources: [site] })

    await userEvent.click(await screen.findByTestId('studio-ai-request-preview'))

    expect(await screen.findByTestId('studio-ai-request-preview-error')).toBeVisible()
    expect(screen.queryByTestId('studio-request-status')).toBeNull()
    expect(screen.getByTestId('studio-ai-request-preview')).toBeEnabled()
  })
})

describe('the Work part', () => {
  const approvedAt = '2026-11-18T09:05:00Z'
  const approved = { author: 'u1', plan: planOf('Add a supplier field.'), approvedAt }
  const work = () => screen.findByTestId('studio-ai-request-work-part')

  it.each(['working', 'fixing', 'checking', 'reviewing'] as const)(
    'has no body line while the request is %s, so its body is the History alone',
    async (state) => {
      vi.stubGlobal('fetch', serverOf(request({ ...approved, state, round: 2 })).fetch)
      renderPage()

      // The heading and its line are all the part has while AI works, with no step to show yet.
      expect((await work()).textContent).toBe(
        `${text('shell.studio.aiRequest.part.work')}${text('shell.studio.aiRequest.part.work.line')}`,
      )
    },
  )

  it('shows its steps at first once the request is ready, with no line of their count or duration', async () => {
    const timed = (kind: string, from: string, to: string): AuthoringRequestStep => ({
      ...checkStep(passedChecks, 'passed'),
      kind,
      checks: kind === 'check' ? (passedChecks as unknown as AuthoringRequestStep['checks']) : null,
      startedAt: `2026-11-18T${from}Z`,
      finishedAt: `2026-11-18T${to}Z`,
    })
    const steps = [
      timed('work', '09:06:00', '09:07:00'),
      timed('check', '09:07:00', '09:08:00'),
      timed('review', '09:08:00', '09:09:30'),
    ]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps })).fetch)
    renderPage()

    const part = await work()
    expect(within(part).getByTestId('studio-ai-request-history')).toBeVisible()
    expect(within(part).queryByText(/steps in/)).toBeNull()
    expect(within(part).queryByRole('button')).toBeNull()
  })

  it('is the region named Work while AI fixes, with no Fix round line', async () => {
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'fixing', round: 2 })).fetch)
    renderPage()

    const part = await work()
    expect(within(part).queryByText(/Fix round/)).toBeNull()
    expect(screen.getByRole('region', { name: text('shell.studio.aiRequest.part.work') })).toBe(part)
  })
})

describe('the History', () => {
  const approvedAt = '2026-11-18T09:05:00Z'
  const approved = { author: 'u1', plan: planOf('Add a supplier field.'), approvedAt }
  /** The time a number of minutes after 09:00 on the day of the request. */
  const at = (minutes: number) => new Date(Date.parse('2026-11-18T09:00:00Z') + minutes * 60_000).toISOString()
  /** A step that starts at a minute and runs a minute, unless `overrides` gives it another end. */
  const step = (kind: string, minute: number, overrides: Partial<AuthoringRequestStep> = {}): AuthoringRequestStep => ({
    kind,
    summary: null,
    outcome: null,
    tokens: 0,
    startedAt: at(minute),
    finishedAt: at(minute + 1),
    checks: null,
    resource: null,
    ...overrides,
  })
  /** Returns the History, which shows at first, with no button to fold it. */
  const show = () => screen.findByTestId('studio-ai-request-history')
  /** The words of each body row, its Step and Result cells, newest first. */
  const words = (table: HTMLElement) =>
    within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          .slice(0, 2)
          .map((cell) => cell.textContent),
      )

  it('shows the History at first, with no button to fold it', async () => {
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps: [step('work', 6)] })).fetch)
    renderPage()

    expect(await show()).toBeVisible()
    expect(screen.queryByRole('button', { name: /^(Show|Hide) the / })).toBeNull()
  })

  it('shows the table of its steps with four columns, newest step first', async () => {
    const steps = [
      step('plan', 0),
      step('planChange', 1, { summary: 'Fewer fields' }),
      step('work', 2, { outcome: null }),
      step('check', 3, { outcome: 'passed', checks: passedChecks as AuthoringRequestStep['checks'] }),
      step('review', 4, { outcome: 'passed' }),
      step('check', 5, { outcome: 'failed', checks: failedCompile as AuthoringRequestStep['checks'] }),
      step('review', 6, { outcome: 'findings' }),
    ]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps })).fetch)
    renderPage()

    const table = await show()

    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual([
      text('shell.studio.aiRequest.history.step'),
      text('shell.studio.aiRequest.history.result'),
      text('shell.studio.aiRequest.history.started'),
      text('shell.studio.aiRequest.history.duration'),
    ])
    expect(words(table)).toEqual([
      [text('shell.studio.aiRequest.history.step.review'), text('shell.studio.aiRequest.gate.toFix')],
      [text('shell.studio.aiRequest.history.step.check'), text('shell.studio.aiRequest.checks.compile', { count: 2 })],
      [text('shell.studio.aiRequest.history.step.review'), text('shell.studio.aiRequest.checks.passed')],
      [text('shell.studio.aiRequest.history.step.check'), text('shell.studio.aiRequest.checks.allPass')],
      [text('shell.studio.aiRequest.history.step.work'), text('shell.studio.aiRequest.history.result.saved')],
      [text('shell.studio.aiRequest.history.step.planChange', { comment: 'Fewer fields' }), '—'],
      [text('shell.studio.aiRequest.history.step.plan'), text('shell.studio.aiRequest.history.result.planWritten')],
    ])
  })

  it('shows an em dash in Duration for a step that is still running, and no pager with more than ten steps', async () => {
    const steps = Array.from({ length: 11 }, (_, index) => step('work', index * 2))
    steps.push(step('check', 22, { finishedAt: null }))
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'checking', steps })).fetch)
    renderPage()

    const table = await show()

    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(12)
    expect(within(rows[0]).getAllByRole('cell')[3]).toHaveTextContent('—')
    expect(within(rows[1]).getAllByRole('cell')[3]).not.toHaveTextContent('—')
    expect(within(table).queryByRole('list')).toBeNull()
  })

  /** A saved write at a minute, of the tool given, with its resource. */
  const write = (
    minute: number,
    resource: { kind: string; id: string; name: string },
    summary = 'write_resource',
    overrides: Partial<AuthoringRequestStep> = {},
  ) => step('write', minute, { summary, outcome: 'saved', resource, ...overrides })
  const form = { kind: 'form', id: 'form-1', name: 'RequestForm' }
  const entity = { kind: 'entity', id: 'entity-1', name: 'Supplier' }
  const role = { kind: 'role', id: 'role-1', name: 'approver' }

  it('folds a run of writes into one row, "Wrote 3 resources", that opens to each write', async () => {
    const steps = [
      step('work', 2),
      write(3, form),
      write(4, entity, 'write_layer'),
      write(5, role),
      step('check', 6, { outcome: 'passed', checks: passedChecks as AuthoringRequestStep['checks'] }),
    ]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps })).fetch)
    renderPage({
      resources: [
        { id: 'form-1', kind: 'form', name: 'RequestForm', file: 'forms/request.json', version: 'v1', usedBy: 0 },
      ],
    })

    const table = await show()

    expect(words(table)).toEqual([
      [text('shell.studio.aiRequest.history.step.check'), text('shell.studio.aiRequest.checks.allPass')],
      [
        text('shell.studio.aiRequest.history.step.wroteGroup', { count: 3 }),
        text('shell.studio.aiRequest.history.result.saved'),
      ],
      [text('shell.studio.aiRequest.history.step.work'), text('shell.studio.aiRequest.history.result.saved')],
    ])
    await userEvent.click(within(table).getByRole('button', { name: text('shell.table.showRows') }))
    expect(words(table).slice(2, 5)).toEqual([
      [
        `${text('shell.studio.aiRequest.history.step.write')} approver ${text('shell.studio.nav.kindOne.role')}`,
        text('shell.studio.aiRequest.history.result.saved'),
      ],
      [
        `${text('shell.studio.aiRequest.history.step.write')} Supplier ${text('shell.studio.nav.kindOne.entity')}`,
        text('shell.studio.aiRequest.history.result.saved'),
      ],
      [
        `${text('shell.studio.aiRequest.history.step.write')} RequestForm ${text('shell.studio.nav.kindOne.form')}`,
        text('shell.studio.aiRequest.history.result.saved'),
      ],
    ])
    // The resource the application holds is a link, and one that only the draft holds is plain text.
    expect(within(table).getByRole('link', { name: 'RequestForm' })).toHaveAttribute(
      'href',
      expect.stringContaining('form-1'),
    )
    expect(within(table).getByText('Supplier').closest('a')).toBeNull()
    expect(within(table).queryByRole('list')).toBeNull()
  })

  it('reads "Changed 2 resources" when a delete is among the writes, "Results differ" when the results differ, and keeps one write a plain row', async () => {
    const steps = [
      write(1, form),
      write(2, entity, 'delete_resource', { outcome: 'refused' }),
      step('check', 3),
      write(4, role),
    ]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps })).fetch)
    renderPage()

    const table = await show()

    expect(words(table)).toEqual([
      [
        `${text('shell.studio.aiRequest.history.step.write')} approver ${text('shell.studio.nav.kindOne.role')}`,
        text('shell.studio.aiRequest.history.result.saved'),
      ],
      [text('shell.studio.aiRequest.history.step.check'), '—'],
      [
        text('shell.studio.aiRequest.history.step.changedGroup', { count: 2 }),
        text('shell.studio.aiRequest.history.result.differ'),
      ],
    ])
    await userEvent.click(within(table).getByRole('button', { name: text('shell.table.showRows') }))
    expect(words(table).slice(3, 5)).toEqual([
      [
        `${text('shell.studio.aiRequest.history.step.delete')} Supplier ${text('shell.studio.nav.kindOne.entity')}`,
        text('shell.studio.aiRequest.history.result.refused'),
      ],
      [
        `${text('shell.studio.aiRequest.history.step.write')} RequestForm ${text('shell.studio.nav.kindOne.form')}`,
        text('shell.studio.aiRequest.history.result.saved'),
      ],
    ])
  })

  it("names a resource only the draft adds by the diff's label and links it to its block", async () => {
    const added: AuthoringRequestDiff = {
      start: 'c0',
      tip: 'c1',
      cursor: null,
      resources: [
        {
          file: 'entities/supplier.json',
          change: 'added',
          id: entity.id,
          kind: 'entity',
          name: 'Supplier',
          before: null,
          after: '{"name":"Supplier"}',
          target: null,
          titles: { en: 'Suppliers' },
        },
      ],
    }
    const steps = [
      write(1, entity),
      step('check', 2, { outcome: 'passed', checks: passedChecks as AuthoringRequestStep['checks'] }),
    ]
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps }), [], added).fetch)
    renderPage()

    const table = await show()

    // The diff loads after the History renders, so the link to the draft's block appears once it has loaded.
    const pointer = await within(table).findByRole('link', { name: 'Suppliers' })
    expect(pointer).toHaveAttribute(
      'href',
      `/studio?app=${application}&view=requests&request=r1#change-entities-supplier-json`,
    )
    expect(within(table).queryByText('Supplier', { exact: true })).not.toBeInTheDocument()
  })

  it('shows the History to a reader who is not the author, with no button', async () => {
    vi.stubGlobal('fetch', serverOf(request({ ...approved, state: 'ready', steps: [step('work', 6)] })).fetch)
    renderPage({ userId: 'u9' })

    expect(await show()).toBeVisible()
    expect(screen.queryByRole('button', { name: /^(Show|Hide) the / })).toBeNull()
  })
})

describe('the Plan part of an approved plan', () => {
  const approvedAt = '2026-11-18T09:05:00Z'
  const plan = planOf('Add a supplier field.', ['Show it on the form.'])
  const asked = (comment: string): AuthoringRequestStep => ({
    kind: 'planChange',
    summary: comment,
    outcome: null,
    tokens: 0,
    startedAt: sentAt,
    finishedAt: sentAt,
    checks: null,
    resource: null,
  })
  const planPart = () => screen.findByTestId('studio-ai-request-plan-part')

  it("shows the plan's summary and its changes at first, with no approval line and no button", async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'working', plan, approvedAt })).fetch)
    renderPage()

    const part = await planPart()
    expect(within(part).getByText('Add a supplier field.')).toBeVisible()
    expect(within(part).getByText('Show it on the form.')).toBeVisible()
    expect(within(part).queryByRole('button')).toBeNull()
    expect(within(part).queryByText(/Approved on/)).toBeNull()
  })

  it('shows each comment that asked for another plan as a Change of plan part before the plan, oldest first', async () => {
    const steps = [asked('Add the cost centre.'), asked('Also add it to the form.')]
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'working', plan, approvedAt, steps })).fetch)
    renderPage()

    const [first, second] = await screen.findAllByTestId('studio-ai-request-change-of-plan')
    expect(within(first).getByText('Add the cost centre.')).toBeVisible()
    expect(within(second).getByText('Also add it to the form.')).toBeVisible()
    expect(within(first).queryByText(/Asked for another plan/)).toBeNull()
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(second.compareDocumentPosition(await planPart()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the whole plan while it waits for its author, with no button', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'awaitingApproval', plan })).fetch)
    renderPage()

    const part = await planPart()
    expect(within(part).getByText('Show it on the form.')).toBeVisible()
    expect(within(part).queryByRole('button')).toBeNull()
  })

  it('shows no group for a plan with no changes, and no button', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ author: 'u1', state: 'working', plan: planOf('Add a field.'), approvedAt })).fetch,
    )
    renderPage()

    const part = await planPart()
    expect(within(part).getByText('Add a field.')).toBeVisible()
    expect(within(part).queryByRole('button')).toBeNull()
    expect(within(part).queryByTestId('studio-ai-request-plan-group')).toBeNull()
  })

  it('shows the reason of a waiting plan that finds no change under its summary, with no button', async () => {
    const noChange = { ...planOf('Purchases need no change.'), noChange: 'Purchases already have a cost centre.' }
    vi.stubGlobal(
      'fetch',
      serverOf(request({ author: 'u1', state: 'awaitingApproval', plan: noChange, title: 'Add a cost centre' })).fetch,
    )
    renderPage()

    const part = await planPart()
    expect(within(part).getByText('Purchases need no change.')).toBeVisible()
    expect(within(part).getByText(text('shell.studio.aiRequest.plan.noChange'))).toBeVisible()
    expect(within(part).getByText('Purchases already have a cost centre.')).toBeVisible()
    expect(within(part).queryByRole('button')).toBeNull()
  })
})

describe('requestName', () => {
  it('takes the first sentence and keeps its mark', () => {
    expect(requestName('  Add a field. Then test it!  ')).toBe('Add a field.')
    expect(requestName('Why now?')).toBe('Why now?')
  })

  it('does not end a sentence at a point inside a word', () => {
    expect(requestName('Upgrade to v1.2 now. Then test')).toBe('Upgrade to v1.2 now.')
  })

  it('takes the first line when no sentence ends before it', () => {
    expect(requestName('Add a field\nAlso check the totals')).toBe('Add a field')
    expect(requestName('Add a field\nAlso check the totals.')).toBe('Add a field')
  })

  it('cuts a name longer than 80 characters with an ellipsis', () => {
    const long = 'a'.repeat(100)

    expect(requestName(long)).toBe(`${'a'.repeat(80)}…`)
  })
})

describe('StudioAuthoringRequestPage Result item', () => {
  it('shows a ready request with its checks passed and its review not run, to its author', async () => {
    const server = serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }))
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u1' })

    const checks = await screen.findByTestId('studio-ai-request-checks')
    expect(gateRow(checks, 'compile')).toHaveAttribute('data-verdict', 'passed')
    expect(gateRow(checks, 'scenarios')).toHaveAttribute('data-verdict', 'passed')
    // A passed Scenarios row folds closed, and a passed Compile row has nothing to fold.
    expect(
      within(gateRow(checks, 'scenarios')).getByRole('button', { name: text('shell.table.showDetails') }),
    ).toBeVisible()
    expect(within(gateRow(checks, 'compile')).queryByRole('button')).toBeNull()
    const review = screen.getByTestId('studio-ai-request-review')
    expect(gateRow(review, 'outcome')).toHaveAttribute('data-verdict', 'notReviewed')
    expect(within(review).getByText(text('shell.studio.aiRequest.review.notReviewedAuthor'))).toBeVisible()
  })

  it('tells another author that no second AI reviewed the change, with no actions', async () => {
    const server = serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }))
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u9' })

    const review = await screen.findByTestId('studio-ai-request-review')
    expect(gateRow(review, 'outcome')).toHaveAttribute('data-verdict', 'notReviewed')
    expect(within(review).getByText(text('shell.studio.aiRequest.review.notReviewedOther'))).toBeVisible()
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.drop') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.approve') })).not.toBeInTheDocument()
  })

  it('lists each resource of the diff open, and names a layer by its module resource with its marks', async () => {
    const server = serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }))
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u1' })

    const files = await screen.findAllByTestId('studio-changes-file')
    expect(files).toHaveLength(2)

    const layer = files.find((file) => file.dataset.file === 'customizations/purchase-request.json')!
    expect(within(layer).getByText('PurchaseRequest')).toBeVisible()
    expect(
      within(layer).getByRole('note', { name: text('shell.studio.contract.addedName', { name: 'supplier' }) }),
    ).toHaveTextContent(text('shell.studio.module.added'))
    expect(
      within(layer).getByRole('note', { name: text('shell.studio.module.changedName', { name: 'amount' }) }),
    ).toHaveTextContent(text('shell.studio.module.changed'))
    expect(
      within(layer).getByRole('note', { name: text('shell.studio.module.removedName', { name: 'notes' }) }),
    ).toHaveTextContent(text('shell.studio.module.removed'))
    for (const key of [
      'shell.studio.module.resetAll',
      'shell.studio.module.resetElement',
      'shell.studio.module.resetElementName',
    ] as const) {
      expect(within(layer).queryByRole('button', { name: textPattern(key) })).not.toBeInTheDocument()
    }

    expect(
      within(layer).getByRole('button', {
        name: text('shell.studio.changes.hideDiffName', { name: 'PurchaseRequest' }),
        expanded: true,
      }),
    ).toBeVisible()
    expect(await within(layer).findByRole('textbox', { name: 'PurchaseRequest' })).toBeVisible()
    await waitFor(() =>
      expect(Array.from(layer.querySelectorAll('.cm-changedLine')).map((line) => line.textContent)).toContainEqual(
        expect.stringContaining('"supplier"'),
      ),
    )
  })

  it('shows a changed package file open, drawing its line diff', async () => {
    const packageFile = {
      file: 'packages/approval-rules/adapter.py',
      change: 'changed' as const,
      id: null,
      kind: null,
      name: null,
      before: 'def limit():\n    return 1000\n',
      after: 'def limit():\n    return 5000\n',
      target: null,
    }
    const server = serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }), [], {
      ...diff,
      resources: [...diff.resources, packageFile],
    })
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u1' })

    const files = await screen.findAllByTestId('studio-changes-file')
    const section = files.find((file) => file.dataset.file === packageFile.file)!
    expect(within(section).getByText(text('shell.studio.changes.packageFile'))).toBeVisible()

    expect(await within(section).findByRole('textbox', { name: 'packages/approval-rules/adapter.py' })).toBeVisible()
    await waitFor(() => expect(section.querySelector('.cm-deletedLine')).toHaveTextContent('return 1000'))
    expect(section.querySelector('.cm-changedLine')).toHaveTextContent('return 5000')
  })

  it("links each scenario's name to its Studio address in the checks, and leaves a skipped scenario's name as text", async () => {
    const skipped = {
      name: 'department-budgets/X',
      file: 'scenarios/x.json',
      outcome: 'skipped',
      point: 'Budget/effects/decisionRecorded',
    }
    const withSkipped = { ...passedChecks, scenarios: { ...passedChecks.scenarios, items: [scenario, skipped] } }
    const server = serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(withSkipped, 'passed')] }))
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u1' })

    const checks = await screen.findByTestId('studio-ai-request-checks')
    await userEvent.click(
      within(gateRow(checks, 'scenarios')).getByRole('button', { name: text('shell.table.showDetails') }),
    )
    const [passed, muted] = within(checks).getAllByTestId('studio-test-result')
    expect(within(passed).getByRole('link', { name: 'ApprovalBelowThreshold' })).toHaveAttribute(
      'href',
      studioResourceAddress(application, 'r1'),
    )
    expect(within(muted).getByText('department-budgets/X')).toBeVisible()
    expect(within(muted).queryByRole('link')).not.toBeInTheDocument()
  })

  it('links a scenario only the draft adds to its block in the changes, and opens and scrolls to the block on a click', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      const server = serverOf(
        request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }),
        [],
        scenarioAdded,
      )
      vi.stubGlobal('fetch', server.fetch)
      renderPage({ userId: 'u1' })

      const block = await screen.findByTestId('studio-changes-file')
      const name = { name: text('shell.studio.changes.hideDiffName', { name: 'ApprovalBelowThreshold' }) }
      await userEvent.click(within(block).getByRole('button', name))
      expect(
        within(block).getByRole('button', {
          name: text('shell.studio.changes.showDiffName', { name: 'ApprovalBelowThreshold' }),
          expanded: false,
        }),
      ).toBeVisible()

      const checks = await screen.findByTestId('studio-ai-request-checks')
      await userEvent.click(
        within(gateRow(checks, 'scenarios')).getByRole('button', { name: text('shell.table.showDetails') }),
      )
      const pointer = within(checks).getByRole('link', { name: 'ApprovalBelowThreshold' })
      expect(pointer).toHaveAttribute('href', `/studio?app=${application}&view=requests&request=r1#${block.id}`)
      expect(block.id).toBe('change-scenarios-approval-json')

      await userEvent.click(pointer)

      expect(
        within(block).getByRole('button', {
          name: text('shell.studio.changes.hideDiffName', { name: 'ApprovalBelowThreshold' }),
          expanded: true,
        }),
      ).toBeVisible()
      await waitFor(() => expect(scrollIntoView.mock.contexts).toEqual([block]))
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('links a scenario of an accepted request to its Studio address, with no anchor in the page', async () => {
    const server = serverOf(
      request({ state: 'accepted', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }),
      [],
      scenarioAdded,
    )
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u1' })

    const block = await screen.findByTestId('studio-changes-file')
    expect(block).not.toHaveAttribute('id')
    const checks = await screen.findByTestId('studio-ai-request-checks')
    await userEvent.click(
      within(gateRow(checks, 'scenarios')).getByRole('button', { name: text('shell.table.showDetails') }),
    )
    const pointer = within(checks).getByRole('link', { name: 'ApprovalBelowThreshold' })
    expect(pointer).toHaveAttribute('href', studioResourceAddress(application, 'r1'))
  })

  it('shows a failed request with its reason, its failed checks with both problems, and no review line', async () => {
    const server = serverOf(
      request({ state: 'failed', author: 'u1', round: 1, steps: [checkStep(failedCompile, 'failed')] }),
    )
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ userId: 'u1' })

    const alert = await screen.findByTestId('studio-ai-request-failure')
    expect(alert).toHaveTextContent(
      text('shell.studio.aiRequest.failure.line', { reason: text('shell.studio.aiRequest.failure.checks') }),
    )
    expect(alertDescription(alert)).toBeNull()

    const checks = screen.getByTestId('studio-ai-request-checks')
    const compile = gateRow(checks, 'compile')
    expect(within(compile).getByText(text('shell.studio.aiRequest.checks.failed'))).toBeVisible()
    // A failed Compile row opens at first, and its problems show under it, in the row's details.
    expect(within(checks).getByText('AXIS-E101')).toBeVisible()
    expect(within(checks).getByText('AXIS-E102')).toBeVisible()
    // Scenarios did not run, so its row has nothing to fold.
    expect(within(gateRow(checks, 'scenarios')).queryByRole('button')).toBeNull()

    const review = screen.getByTestId('studio-ai-request-review')
    expect(within(gateRow(review, 'outcome')).getByText(text('shell.studio.aiRequest.gate.notRun'))).toBeVisible()
  })
})

/** A `review` step in the review's shape, with the findings, criteria and checklist given. */
function reviewStep(
  outcome: 'passed' | 'findings',
  findings: ReviewFinding[] = [],
  criteria: ReviewOutcomeEntry[] = [],
  open: ReviewFinding[] = [],
): AuthoringRequestStep {
  return {
    kind: 'review',
    summary: null,
    outcome,
    tokens: 0,
    startedAt: sentAt,
    finishedAt: sentAt,
    checks: {
      review: { outcome, summary: 'The draft does the request.', findings, criteria, checklist: [], open },
    } as AuthoringRequestStep['checks'],
    resource: null,
  }
}

/** The row of a Result group with this key, found by its data attribute. */
function gateRow(group: HTMLElement, key: string): HTMLElement {
  const row = group.querySelector<HTMLElement>(`[data-gate="${key}"]`)
  if (row === null) {
    throw new Error(`The group has no row '${key}'`)
  }
  return row
}

/** The first cell of a Result group's first row, whose start padding lines the names of two groups up. */
function firstCellOf(table: HTMLElement): HTMLElement {
  // The first row of a group is a row with a gate, not Ant Design's hidden row that measures the columns.
  const cell = table.querySelector<HTMLElement>('tr[data-gate] td')
  if (cell === null) {
    throw new Error('The table has no cell')
  }
  return cell
}

/** The scenario of the application that a finding names, which opens at its own Studio address. */
const scenarioResource: StudioResourceItem = {
  id: 'r1',
  kind: 'scenario',
  name: 'ApprovalBelowThreshold',
  file: 'scenarios/approval.json',
  version: 'a',
  usedBy: 0,
}

describe("the Result's groups", () => {
  it('keeps the names of Review in the same column as those of Checks, though Review has no fold', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ state: 'failed', author: 'u1', round: 1, steps: [checkStep(failedCompile, 'failed')] })).fetch,
    )
    renderPage({ userId: 'u1' })

    const checks = await screen.findByTestId('studio-ai-request-checks')
    const review = screen.getByTestId('studio-ai-request-review')
    const startOf = (cell: HTMLElement) => /padding-inline-start:\s*([^;]+)/.exec(cell.getAttribute('style') ?? '')?.[1]
    expect(startOf(firstCellOf(checks))).toBeDefined()
    expect(startOf(firstCellOf(review))).toBe(startOf(firstCellOf(checks)))
  })

  it('lists the findings of Outcome blocking first, each led by its mark and linked to its resource', async () => {
    const findings: ReviewFinding[] = [
      { severity: 'suggestion', text: 'Name the step better.', file: 'scenarios/approval.json', path: '/steps/0' },
      {
        severity: 'blocking',
        text: 'The scenario does not cover the limit.',
        file: 'scenarios/approval.json',
        path: '/steps/1',
      },
    ]
    const steps = [checkStep(passedChecks, 'passed'), reviewStep('findings', findings)]
    vi.stubGlobal('fetch', serverOf(request({ state: 'ready', author: 'u1', steps })).fetch)
    renderPage({ userId: 'u1', resources: [scenarioResource] })

    const review = await screen.findByTestId('studio-ai-request-review')
    // A row's details are the table's next row, so the items are read from the table.
    const items = within(review).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent(
      `${text('shell.studio.aiRequest.finding.blocking')}: The scenario does not cover the limit.`,
    )
    expect(items[0].querySelector('[data-kind="blocking"]')).not.toBeNull()
    expect(items[1].querySelector('[data-kind="suggestion"]')).not.toBeNull()
    expect(within(items[0]).getByRole('link', { name: 'ApprovalBelowThreshold' })).toHaveAttribute(
      'href',
      studioResourceAddress(application, 'r1', '/steps/1'),
    )
  })

  it('shows a finding once, in Outcome, and never under its file in the changes', async () => {
    const findings: ReviewFinding[] = [
      {
        severity: 'blocking',
        text: 'The scenario does not cover the limit.',
        file: 'scenarios/approval.json',
        path: null,
      },
    ]
    const steps = [checkStep(passedChecks, 'passed'), reviewStep('findings', findings)]
    vi.stubGlobal('fetch', serverOf(request({ state: 'ready', author: 'u1', steps }), [], scenarioAdded).fetch)
    renderPage({ userId: 'u1' })

    const block = await screen.findByTestId('studio-changes-file')
    expect(within(block).queryByText(/The scenario does not cover the limit/)).toBeNull()
    const review = screen.getByTestId('studio-ai-request-review')
    expect(within(review).getAllByText(/The scenario does not cover the limit/)).toHaveLength(1)
  })

  it('shows the criteria with only the entries not met or skipped, and each reason on its item', async () => {
    const plan = {
      ...planOf('Add a supplier field.'),
      checks: ['The supplier is saved.', 'The totals match.', 'The limit holds.'],
    }
    const criteria: ReviewOutcomeEntry[] = [
      { check: 'The supplier is saved.', outcome: 'met', note: null },
      { check: 'The totals match.', outcome: 'notMet', note: 'The total is off by one.' },
      { check: 'The limit holds.', outcome: 'skipped', note: 'Not checked by the review.' },
    ]
    const steps = [checkStep(passedChecks, 'passed'), reviewStep('passed', [], criteria)]
    vi.stubGlobal('fetch', serverOf(request({ state: 'ready', author: 'u1', plan, steps })).fetch)
    renderPage({ userId: 'u1' })

    const review = await screen.findByTestId('studio-ai-request-review')
    const criteriaRow = gateRow(review, 'criteria')
    expect(criteriaRow).toHaveAttribute('data-verdict', 'notMet')
    expect(within(review).getAllByRole('listitem')).toHaveLength(2)
    const notMet = within(review).getByText(/The totals match\./)
    expect(notMet.tagName).toBe('LI')
    expect(notMet).toHaveTextContent('The total is off by one.')
    expect(
      within(review)
        .getByText(/The limit holds\./)
        .closest('li'),
    ).toHaveTextContent('Not checked by the review.')
    expect(within(review).queryByText(/The supplier is saved\./)).toBeNull()
  })

  it('shows no Package tests and no Acceptance criteria when no package ran and the plan has none', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(
        request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed'), reviewStep('passed')] }),
      ).fetch,
    )
    renderPage({ userId: 'u1' })

    const checks = await screen.findByTestId('studio-ai-request-checks')
    expect(checks.querySelector('[data-gate="packages"]')).toBeNull()
    expect(screen.getByTestId('studio-ai-request-review').querySelector('[data-gate="criteria"]')).toBeNull()
  })

  it('shows Package tests for a diff that changes a package, though no package was tested', async () => {
    const packageDiff: AuthoringRequestDiff = {
      ...diff,
      resources: [
        ...diff.resources,
        {
          file: 'packages/finance/index.json',
          change: 'changed',
          id: null,
          kind: null,
          name: null,
          before: null,
          after: null,
          target: null,
        },
      ],
    }
    vi.stubGlobal(
      'fetch',
      serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] }), [], packageDiff)
        .fetch,
    )
    renderPage({ userId: 'u1' })

    const checks = await screen.findByTestId('studio-ai-request-checks')
    // The diff loads after the Result draws, and Package tests appears only once it names the package's file.
    await waitFor(() => expect(gateRow(checks, 'packages')).toHaveAttribute('data-verdict', 'notRun'))
  })

  it('computes the Result once for each render of the page', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ state: 'ready', author: 'u1', steps: [checkStep(passedChecks, 'passed')] })).fetch,
    )
    const view = renderPage({ userId: 'u1' })
    await screen.findByTestId('studio-ai-request-result')

    const before = vi.mocked(requestResult).mock.calls.length
    view.rerender(pageOf({ userId: 'u1' }))

    expect(vi.mocked(requestResult).mock.calls.length - before).toBe(1)
  })
})

describe('accepting a ready request', () => {
  const ready = (overrides: Partial<AuthoringRequest> = {}) =>
    request({
      state: 'ready',
      author: 'u1',
      plan: planOf('Add a field.'),
      steps: [checkStep(passedChecks, 'passed')],
      ...overrides,
    })
  const accept = () => screen.findByRole('button', { name: text('shell.studio.aiRequest.accept') })
  /** An `AXC0377` of an accept: the resource's id or `null` for a package file, its file, and who changed it and when. */
  const conflict = (
    resourceId: string | null,
    file: string,
    changedBy: string | null,
    changedAt: string | null,
  ): StudioDiagnostic => ({
    code: 'AXC0377',
    severity: 'error',
    message: 'The resource changed on main since the draft read it.',
    file,
    path: '',
    resourceId,
    changedBy,
    changedAt,
  })
  const employee: StudioResourceItem = {
    id: 'role-1',
    kind: 'role',
    name: 'employee',
    file: 'roles/employee.json',
    version: 'v1',
    usedBy: 0,
    titles: { en: 'Employee' },
  }
  const timeOf = (value: string) =>
    formatValue({ name: 'changedAt', type: 'date-time' }, value, {}, { locale: 'en', text: (key) => key })

  it('gives its author Accept and Drop…, with no words', async () => {
    vi.stubGlobal('fetch', serverOf(ready()).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.ready'),
    )
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.accept') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
  })

  it('shows another reader a ready request with no bar, and so no buttons', async () => {
    vi.stubGlobal('fetch', serverOf(ready({ author: 'u2' })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.ready'),
    )
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.accept') })).toBeNull()
  })

  it('asks for other changes with a comment of 2,000 characters and shows the request as working', async () => {
    const server = serverOf(ready())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()
    const comment = 'a'.repeat(2000)

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.requestChanges') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.requestChanges.title') })
    expect(within(dialog).getByText(/AI works on the same draft with your comment/)).toBeVisible()
    await userEvent.click(
      within(dialog).getByRole('textbox', { name: text('shell.studio.aiRequest.requestChanges.label') }),
    )
    await userEvent.paste(comment)
    await userEvent.click(
      within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.requestChanges.send') }),
    )

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.working'),
      ),
    )
    expect(server.calls).toEqual([{ action: 'request-changes', body: { comment } }])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows another reader no way to ask for other changes', async () => {
    vi.stubGlobal('fetch', serverOf(ready({ author: 'u2' })).fetch)
    renderPage()

    await screen.findByTestId('studio-ai-request-state')
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.requestChanges') })).toBeNull()
  })

  describe('with a blocking finding open', () => {
    const blockingFinding: ReviewFinding = {
      severity: 'blocking',
      text: 'The limit is never checked.',
      file: 'scenarios/approval.json',
      path: null,
    }
    const suggestion: ReviewFinding = {
      severity: 'suggestion',
      text: 'Name the field in full.',
      file: null,
      path: null,
    }
    const found = [blockingFinding, suggestion]
    const withFinding = (overrides: Partial<AuthoringRequest> = {}) =>
      ready({
        steps: [checkStep(passedChecks, 'passed'), reviewStep('findings', found, [], found)],
        ...overrides,
      })
    const fixButton = () => screen.findByRole('button', { name: text('shell.studio.aiRequest.fix') })
    const acceptAnyway = () => screen.findByRole('button', { name: text('shell.studio.aiRequest.acceptAnyway') })

    it('reads the count and gives its author Ask AI to fix it and Accept anyway…, in place of Accept', async () => {
      vi.stubGlobal('fetch', serverOf(withFinding()).fetch)
      renderPage()

      const guide = await screen.findByTestId('studio-ai-request-guide')
      expect(within(guide).getByText(text('shell.studio.aiRequest.guide.blockingOne'))).toBeVisible()
      expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.fix') })).toBeVisible()
      expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.acceptAnyway') })).toBeVisible()
      expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
      expect(within(guide).queryByRole('button', { name: text('shell.studio.aiRequest.accept') })).toBeNull()
    })

    it('reads the number of blocking findings when there are several', async () => {
      const more: ReviewFinding[] = [blockingFinding, { ...blockingFinding, text: 'The role is missing.' }]
      vi.stubGlobal(
        'fetch',
        serverOf(withFinding({ steps: [checkStep(passedChecks, 'passed'), reviewStep('findings', more, [], more)] }))
          .fetch,
      )
      renderPage()

      const guide = await screen.findByTestId('studio-ai-request-guide')
      expect(within(guide).getByText('2 blocking findings')).toBeVisible()
    })

    it('asks AI to fix it with the lead line and each blocking finding, and shows the request as working', async () => {
      const server = serverOf(withFinding())
      vi.stubGlobal('fetch', server.fetch)
      renderPage()

      await userEvent.click(await fixButton())

      await waitFor(() =>
        expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
          text('shell.studio.aiRequest.state.working'),
        ),
      )
      const comment = `${text('shell.studio.aiRequest.fix.comment')}\n- ${blockingFinding.text}`
      expect(server.calls).toEqual([{ action: 'request-changes', body: { comment } }])
    })

    it('cuts the comment of a long finding to the 2,000 characters the route takes', async () => {
      const long: ReviewFinding = { ...blockingFinding, text: 'a'.repeat(3000) }
      const server = serverOf(
        withFinding({ steps: [checkStep(passedChecks, 'passed'), reviewStep('findings', [long], [], [long])] }),
      )
      vi.stubGlobal('fetch', server.fetch)
      renderPage()

      await userEvent.click(await fixButton())

      await waitFor(() => expect(server.calls).toHaveLength(1))
      const sent = server.calls[0].body as { comment: string }
      expect(sent.comment).toHaveLength(2000)
      expect(sent.comment.startsWith(text('shell.studio.aiRequest.fix.comment'))).toBe(true)
    })

    it('lists only the blocking findings in the Accept anyway dialog, and sends the accept from it', async () => {
      const server = serverOf(withFinding())
      vi.stubGlobal('fetch', server.fetch)
      renderPage({ resources: [scenarioResource] })

      await userEvent.click(await acceptAnyway())
      const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.acceptAnyway.title') })
      expect(within(dialog).getByText(text('shell.studio.aiRequest.acceptAnyway.body'))).toBeVisible()
      expect(within(dialog).getByText(blockingFinding.text)).toBeVisible()
      expect(dialog.querySelectorAll('[data-kind="blocking"]')).toHaveLength(1)
      expect(dialog.querySelector('[data-kind="suggestion"]')).toBeNull()
      expect(within(dialog).queryByText(suggestion.text)).toBeNull()
      expect(server.calls).toEqual([])

      await userEvent.click(
        within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.acceptAnyway.confirm') }),
      )

      expect(await screen.findByTestId('studio-request-status')).toHaveAttribute('data-status', 'queued')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(server.calls).toEqual([{ action: 'accept', body: undefined }])
    })

    it('sends nothing when the dialog is cancelled', async () => {
      const server = serverOf(withFinding())
      vi.stubGlobal('fetch', server.fetch)
      renderPage()

      await userEvent.click(await acceptAnyway())
      const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.acceptAnyway.title') })
      await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.cancel') }))

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(server.calls).toEqual([])
    })

    it('gives Accept, not Ask AI to fix it, when the open findings are only suggestions', async () => {
      vi.stubGlobal(
        'fetch',
        serverOf(
          withFinding({
            steps: [checkStep(passedChecks, 'passed'), reviewStep('passed', [suggestion], [], [suggestion])],
          }),
        ).fetch,
      )
      renderPage()

      expect(await accept()).toBeVisible()
      expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.fix') })).toBeNull()
      expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.acceptAnyway') })).toBeNull()
    })

    it('shows another reader neither Ask AI to fix it nor Accept anyway…', async () => {
      vi.stubGlobal('fetch', serverOf(withFinding({ author: 'u2' })).fetch)
      renderPage()

      await screen.findByTestId('studio-ai-request-state')
      expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
      expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.fix') })).toBeNull()
      expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.acceptAnyway') })).toBeNull()
    })
  })

  it('shows no bar while the accept is queued, and the request still reads Ready', async () => {
    const server = serverOf(ready())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await accept())

    expect(await screen.findByTestId('studio-request-status')).toHaveAttribute('data-status', 'queued')
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(text('shell.studio.aiRequest.state.ready'))
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(server.calls).toEqual([{ action: 'accept', body: undefined }])
  })

  it('shows "Not accepted" when the accept fails, keeps the request Ready and shows Accept again', async () => {
    const server = serverOf(ready())
    server.accept = ['queued', 'failed']
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await accept())

    const status = await screen.findByText(text('shell.studio.request.acceptFailed'))
    expect(status).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(text('shell.studio.aiRequest.state.ready'))
    expect(await accept()).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-guide')).toBeVisible()
  })

  it('shows "Not accepted" with no conflict alert when the failed accept has no conflict', async () => {
    const server = serverOf(ready())
    server.accept = ['queued', 'failed']
    server.acceptDiagnostics = [problem('AXIS-E101')]
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await accept())

    expect(await screen.findByText(text('shell.studio.request.acceptFailed'))).toBeVisible()
    const status = screen.getByTestId('studio-request-status')
    expect(status.compareDocumentPosition(screen.getByTestId('studio-ai-request-checks'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(screen.queryByTestId('studio-ai-request-conflict')).toBeNull()
    expect(await accept()).toBeVisible()
  })

  it('shows a conflict alert with a bullet for each changed resource, and Make the change again and Drop… with no Accept', async () => {
    const server = serverOf(ready())
    server.accept = ['queued', 'failed']
    server.acceptDiagnostics = [
      conflict('role-1', 'roles/employee.json', 'Linh Nguyen', '2026-11-18T10:15:00Z'),
      conflict(null, 'packages/tax/rates.json', 'Minh Tran', '2026-11-18T11:40:00Z'),
    ]
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ resources: [employee] })

    await userEvent.click(await accept())

    const alert = await screen.findByTestId('studio-ai-request-conflict')
    expect(alert.compareDocumentPosition(screen.getByTestId('studio-ai-request-checks'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(alert.compareDocumentPosition(screen.getByTestId('studio-ai-request-review'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(within(alert).getByText(text('shell.studio.aiRequest.conflict'))).toBeVisible()
    const items = within(alert).getAllByTestId('studio-ai-request-conflict-item')
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toBe(
      text('shell.studio.aiRequest.conflict.item', {
        name: `Employee ${text('shell.studio.nav.kindOne.role')}`,
        author: 'Linh Nguyen',
        time: timeOf('2026-11-18T10:15:00Z'),
      }),
    )
    expect(within(items[0]).getByRole('link', { name: 'Employee' })).toHaveAttribute(
      'href',
      studioResourceAddress(application, 'role-1'),
    )
    expect(within(items[0]).getByText(timeOf('2026-11-18T10:15:00Z'), { selector: 'time' })).toHaveAttribute(
      'datetime',
      '2026-11-18T10:15:00Z',
    )
    expect(items[1].textContent).toBe(
      text('shell.studio.aiRequest.conflict.item', {
        name: 'packages/tax/rates.json',
        author: 'Minh Tran',
        time: timeOf('2026-11-18T11:40:00Z'),
      }),
    )
    expect(within(items[1]).queryByRole('link')).toBeNull()

    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(within(guide).getByText(text('shell.studio.aiRequest.guide.conflict'))).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.retry') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
    expect(within(guide).queryByRole('button', { name: text('shell.studio.aiRequest.accept') })).toBeNull()
    expect(screen.queryByText(text('shell.studio.request.acceptFailed'))).toBeNull()
    expect(screen.queryByTestId('studio-request-status')).toBeNull()
  })

  it('posts the retry when the author clicks "Make the change again", and then shows the request as working', async () => {
    const server = serverOf(ready())
    server.accept = ['queued', 'failed']
    server.acceptDiagnostics = [conflict('role-1', 'roles/employee.json', 'Linh Nguyen', '2026-11-18T10:15:00Z')]
    vi.stubGlobal('fetch', server.fetch)
    renderPage({ resources: [employee] })
    await userEvent.click(await accept())
    await screen.findByTestId('studio-ai-request-conflict')

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.aiRequest.retry') }))

    expect(server.calls.at(-1)).toEqual({ action: 'retry', body: undefined })
    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.working'),
      ),
    )
    expect(screen.queryByTestId('studio-ai-request-conflict')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.retry') })).toBeNull()
  })

  it('shows "Accepted" and the state Accepted when the accept succeeds', async () => {
    const server = serverOf(ready())
    server.accept = ['queued', 'succeeded']
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await accept())

    expect(await screen.findByText(text('shell.studio.request.accepted'))).toBeVisible()
    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.accepted'),
      ),
    )
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.accept') })).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
  })

  it('shows "That did not work. Try again." when the accept is refused', async () => {
    const server = serverOf(ready(), ['accept'])
    vi.stubGlobal('fetch', server.fetch)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    renderPage()

    await userEvent.click(await accept())

    expect(await screen.findByTestId('studio-ai-request-error')).toHaveTextContent(
      text('shell.studio.aiRequest.failed'),
    )
    expect(screen.queryByTestId('studio-request-status')).toBeNull()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(text('shell.studio.aiRequest.state.ready'))
    expect(await accept()).toBeVisible()
  })
})

describe("an outside app's request", () => {
  const app = { client: 'claude-desktop', name: 'Claude' }
  const approvedAt = '2026-11-18T09:05:00Z'
  const plan = planOf('Add a supplier field.')
  const authorLine = text('shell.studio.aiRequest.app.author', { app: 'Claude' })
  const otherLine = text('shell.studio.aiRequest.app.other', { app: 'Claude' })
  const guideLine = text('shell.studio.aiRequest.guide.app', { app: 'Claude' })
  const held = (overrides: Partial<AuthoringRequest> = {}) =>
    request({ app, author: 'u1', state: 'working', plan, approvedAt, ...overrides })

  it.each(['working', 'fixing'] as const)(
    'gives its author the line in the bar and as the first line of the Work part while the request is %s, with no spinner',
    async (state) => {
      vi.stubGlobal('fetch', serverOf(held({ state })).fetch)
      renderPage()

      // The Work part has no steps yet, so its only body line is the app's line, after the heading and its line.
      const part = await screen.findByTestId('studio-ai-request-work-part')
      expect(part.textContent).toBe(
        `${text('shell.studio.aiRequest.part.work')}${text('shell.studio.aiRequest.part.work.line')}${authorLine}`,
      )
      const guide = screen.getByTestId('studio-ai-request-guide')
      expect(within(guide).getByText(guideLine)).toBeVisible()
      expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.drop') })).toBeVisible()
      expect(within(guide).getAllByRole('button')).toHaveLength(1)
      expect(busyMark()).toBeNull()
    },
  )

  it('shows a reader who is not the author the line in the Work part, and no bar', async () => {
    vi.stubGlobal('fetch', serverOf(held()).fetch)
    renderPage({ userId: 'u2' })

    const part = await screen.findByTestId('studio-ai-request-work-part')
    expect(within(part).getByTestId('studio-ai-request-app-line').textContent).toBe(otherLine)
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
  })

  it('names the app by its client id when the request holds no name', async () => {
    vi.stubGlobal('fetch', serverOf(held({ app: { client: 'claude-desktop', name: null } })).fetch)
    renderPage()

    const part = await screen.findByTestId('studio-ai-request-work-part')
    expect(within(part).getByTestId('studio-ai-request-app-line').textContent).toBe(
      text('shell.studio.aiRequest.app.author', { app: 'claude-desktop' }),
    )
    expect(screen.getByTestId('studio-ai-request-guide')).toHaveTextContent(
      text('shell.studio.aiRequest.guide.app', { app: 'claude-desktop' }),
    )
  })

  it('stands in the Plan part while the app writes the plan, in place of the writing line', async () => {
    vi.stubGlobal('fetch', serverOf(held({ state: 'planning', plan: null, approvedAt: null })).fetch)
    renderPage()

    const part = await screen.findByTestId('studio-ai-request-plan-part')
    expect(within(part).getByTestId('studio-ai-request-app-line').textContent).toBe(authorLine)
    expect(within(part).queryByText(text('shell.studio.aiRequest.plan.writing'))).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-work-part')).toBeNull()
    expect(screen.getByTestId('studio-ai-request-guide')).toHaveTextContent(guideLine)
  })

  it('shows neither line for a request that Studio made while it works', async () => {
    vi.stubGlobal('fetch', serverOf(held({ app: { client: 'studio', name: null } })).fetch)
    renderPage()

    await screen.findByTestId('studio-ai-request-work-part')
    expect(screen.queryByTestId('studio-ai-request-app-line')).toBeNull()
    expect(screen.queryByText(/Go on in|goes on with it/)).toBeNull()
  })
})

describe('a request in its work', () => {
  const approvedAt = '2026-11-18T09:05:00Z'
  const plan = planOf('Add a supplier field.')
  const pausedUntil = '2026-12-14T08:00:00Z'
  const timeOf = (value: string) =>
    formatValue({ name: 'pausedUntil', type: 'date-time' }, value, {}, { locale: 'en', text: (key) => key })
  const drop = text('shell.studio.aiRequest.drop')

  /** A step of the work that holds no outcome, such as a question or an answer. */
  const stepOf = (kind: string, summary: string | null): AuthoringRequestStep => ({
    kind,
    summary,
    outcome: null,
    tokens: 0,
    startedAt: sentAt,
    finishedAt: sentAt,
    checks: null,
    resource: null,
  })
  const questions = [{ question: 'Which list?', options: ['A', 'B'], recommended: 2 }]
  const asking = (overrides: Partial<AuthoringRequest> = {}) =>
    request({
      author: 'u1',
      state: 'awaitingApproval',
      plan,
      approvedAt,
      steps: [stepOf('question', JSON.stringify(questions))],
      ...overrides,
    })

  it('shows a request that ends in no change its reason in the Plan part, with no Work part and no bar', async () => {
    const noChange = { ...plan, noChange: 'The supplier field exists already.' }
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'noChange', plan: noChange, approvedAt })).fetch)
    renderPage()

    const part = await screen.findByTestId('studio-ai-request-plan-part')
    expect(within(part).getByText('The supplier field exists already.')).toBeVisible()
    expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
      text('shell.studio.aiRequest.state.noChange'),
    )
    expect(screen.queryByTestId('studio-ai-request-work-part')).toBeNull()
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
  })

  it('reads "Finding out what failed" in the Work part while a fix round diagnoses', async () => {
    vi.stubGlobal(
      'fetch',
      serverOf(request({ author: 'u2', state: 'fixing', round: 1, plan, approvedAt, diagnosing: true })).fetch,
    )
    renderPage()

    const part = await screen.findByTestId('studio-ai-request-work-part')
    expect(within(part).getByTestId('studio-ai-request-diagnosing')).toHaveTextContent(
      text('shell.studio.aiRequest.work.diagnosing'),
    )
  })

  it('shows no diagnosis line in a fix round that is not diagnosing', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u2', state: 'fixing', round: 1, plan, approvedAt })).fetch)
    renderPage()

    await screen.findByTestId('studio-ai-request-work-part')
    expect(screen.queryByTestId('studio-ai-request-diagnosing')).toBeNull()
  })

  it('says when a paused request carries on, and offers Drop… as its only action', async () => {
    vi.stubGlobal('fetch', serverOf(request({ author: 'u1', state: 'working', plan, approvedAt, pausedUntil })).fetch)
    renderPage()

    const guide = await screen.findByTestId('studio-ai-request-guide')
    expect(guide).toHaveTextContent(text('shell.studio.aiRequest.guide.paused', { time: timeOf(pausedUntil) }))
    expect(
      within(guide)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([drop])
  })

  it('shows the question and its options in the Work part, and Answer… in the bar', async () => {
    vi.stubGlobal('fetch', serverOf(asking()).fetch)
    renderPage()

    const part = await screen.findByTestId('studio-ai-request-work-part')
    expect(within(part).getByTestId('studio-ai-request-question')).toHaveTextContent(
      text('shell.studio.aiRequest.work.question'),
    )
    expect(within(part).getByText('Which list?')).toBeVisible()
    expect(within(part).getByText('A')).toBeVisible()
    expect(within(part).getByText(text('shell.studio.aiRequest.plan.recommended', { option: 'B' }))).toBeVisible()
    const guide = screen.getByTestId('studio-ai-request-guide')
    expect(guide).toHaveTextContent(text('shell.studio.aiRequest.guide.question'))
    expect(within(guide).getByRole('button', { name: text('shell.studio.aiRequest.answer') })).toBeVisible()
    expect(within(guide).getByRole('button', { name: drop })).toBeVisible()
    expect(within(guide).queryByRole('button', { name: text('shell.studio.aiRequest.approve') })).toBeNull()
    expect(within(guide).queryByRole('button', { name: text('shell.studio.aiRequest.changePlan') })).toBeNull()
  })

  it('opens "Answer AI\'s question" with the recommended option picked, and posts the chosen option and note', async () => {
    const server = serverOf(asking())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.answer') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.question.title') })
    expect(
      within(dialog).getByRole('radio', { name: text('shell.studio.aiRequest.plan.recommended', { option: 'B' }) }),
    ).toBeChecked()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'A' }))
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: text('shell.studio.aiRequest.question.note') }),
      'Use the short list',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.question.send') }))

    await waitFor(() =>
      expect(screen.getByTestId('studio-ai-request-state')).toHaveTextContent(
        text('shell.studio.aiRequest.state.working'),
      ),
    )
    expect(server.calls).toEqual([
      { action: 'answer', body: { answers: [{ question: 1, option: 1 }], note: 'Use the short list' } },
    ])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('posts the answers with no note when the note is left empty', async () => {
    const server = serverOf(asking())
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.answer') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.question.title') })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.question.send') }))

    await waitFor(() => expect(server.calls).toHaveLength(1))
    expect(server.calls).toEqual([{ action: 'answer', body: { answers: [{ question: 1, option: 2 }] } }])
  })

  it('asks for a pick before it sends an answer when a question has no recommended option', async () => {
    const server = serverOf(
      asking({ steps: [stepOf('question', JSON.stringify([{ ...questions[0], recommended: 0 }]))] }),
    )
    vi.stubGlobal('fetch', server.fetch)
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.aiRequest.answer') }))
    const dialog = await screen.findByRole('dialog', { name: text('shell.studio.aiRequest.question.title') })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.aiRequest.question.send') }))

    expect(await within(dialog).findByText(text('shell.studio.aiRequest.question.pick'))).toBeVisible()
    expect(server.calls).toEqual([])
  })

  it('shows another reader the question with no bar, and so no Answer…', async () => {
    vi.stubGlobal('fetch', serverOf(asking({ author: 'u2' })).fetch)
    renderPage()

    expect(await screen.findByTestId('studio-ai-request-question')).toBeVisible()
    expect(screen.getByText('Which list?')).toBeVisible()
    expect(screen.queryByTestId('studio-ai-request-guide')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.answer') })).toBeNull()
  })

  it('shows no question and offers no Answer… once an answer step follows it', async () => {
    const answered = asking({
      steps: [
        stepOf('question', JSON.stringify(questions)),
        stepOf('answer', '{"answers":[{"question":1,"option":1}]}'),
      ],
    })
    vi.stubGlobal('fetch', serverOf(answered).fetch)
    renderPage()

    await screen.findByTestId('studio-ai-request-work-part')
    expect(screen.queryByTestId('studio-ai-request-question')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.aiRequest.answer') })).toBeNull()
  })
})
