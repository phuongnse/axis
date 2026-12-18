import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { expectTitleAloneInBand } from '../test/pageBand'
import { ShellAsideHost } from '../test/shellAsideHost'
import { text } from '../test/texts'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { PlatformContext, type Platform } from './context'
import { ConsoleInstancePage } from './ConsoleInstancePage'

const instanceId = '0192f4a9-2d3e-7f40-8a1b-2c3d4e5f6a7b'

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

// A failed instance at the step "managerApproval", whose task step, process and outcome have label keys that only the
// texts of its release translate.
const detail = {
  id: instanceId,
  process: 'PurchaseRequestApproval',
  processTitleKey: 'processes.purchaseRequestApproval.title',
  subjectId: null,
  subjectEntity: null,
  subjectLabel: null,
  releaseId: '0192f49a-1b2c-7d3e-8f40-5b6c7d8e9f01',
  releaseNumber: 3,
  state: 'failed',
  step: 'managerApproval',
  createdAt: '2026-10-10T02:05:00.123456Z',
  endedAt: '2026-10-10T02:06:00.000000Z',
  startedBy: { kind: 'person', name: 'Ada Lovelace', id: 'ada', via: 'purchaseRequest.submit' },
  input: null,
  result: null,
  studio: null,
  timerDueAt: null,
  parent: null,
  subProcesses: [],
  variables: [],
  graph: {
    start: 'managerApproval',
    steps: [
      {
        name: 'managerApproval',
        type: 'task',
        labelKey: 'purchaseRequest.managerApproval',
        event: null,
        eventLabelKey: null,
        transitions: [{ next: 'done', on: 'approve', branch: null, labelKey: 'task.approve', after: null }],
      },
      { name: 'done', type: 'end', labelKey: null, event: null, eventLabelKey: null, transitions: [] },
    ],
  },
  path: [
    {
      step: 'managerApproval',
      startedAt: '2026-10-10T02:05:00.000000Z',
      finishedAt: '2026-10-10T02:06:00.000000Z',
      decision: null,
      output: null,
      error: 'System.InvalidOperationException',
      problem: null,
      traceId: null,
    },
  ],
  tasks: [],
  calls: [
    {
      id: 'c-1',
      kind: 'connector',
      step: 'managerApproval',
      connector: 'Purchasing',
      operation: 'createOrder',
      state: 'unknown',
      attempts: [],
      input: null,
      inputHidden: true,
      resolvable: false,
    },
  ],
  commands: [],
}

// The texts of the instance's release, as the console's texts route answers them.
const releaseTexts = {
  locale: 'en',
  texts: {
    'processes.purchaseRequestApproval.title': 'Purchase request approval',
    'purchaseRequest.managerApproval': 'Manager approval',
    'task.approve': 'Approve',
  },
}

const textsUrl = `/api/console/releases/${detail.releaseId}/texts/en`

/**
 * Answers the instance routes with `answer`, and the texts of the instance's release with `texts`: the release's texts
 * by default, which tests that read names answer with a 404.
 */
function stubServer(answer: () => Response, texts: () => Response = () => json(releaseTexts)) {
  const fetchMock = vi.fn(async (url: string) => (url.startsWith('/api/console/releases/') ? texts() : answer()))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

const noTexts = () => new Response(null, { status: 404 })

function renderPage(search = '') {
  render(
    <PlatformContext.Provider value={platform}>
      <ThemeModeProvider>
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          <MemoryRouter initialEntries={[`/console/instances/${instanceId}${search}`]}>
            <ShellAsideHost>
              <Routes>
                <Route path="console/instances/:id" element={<ConsoleInstancePage />} />
              </Routes>
            </ShellAsideHost>
          </MemoryRouter>
        </TextProvider>
      </ThemeModeProvider>
    </PlatformContext.Provider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ConsoleInstancePage', () => {
  it("shows the process's title, a step's label and a transition's label from the texts of the instance's release", async () => {
    const fetchMock = stubServer(() => json(detail))
    renderPage()

    const heading = within(screen.getByTestId('page-heading'))
    expect(await heading.findByRole('heading', { level: 1, name: 'Purchase request approval' })).toBeVisible()
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(textsUrl)
    const step = await screen.findByTestId('rf__node-managerApproval')
    expect(within(step).getByText('Manager approval')).toBeVisible()
    expect(within(step).queryByText('managerApproval')).toBeNull()
    expect(within(screen.getByTestId('rf__edge-managerApproval|0')).getByText('Approve')).toBeVisible()
    expect(screen.queryByTestId('console-instance-error')).toBeNull()
  })

  it('waits for the texts of the release, so a label does not replace a name after the page has drawn', async () => {
    let answerTexts: () => void = () => {}
    const pending = new Promise<void>((resolve) => (answerTexts = resolve))
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/console/releases/')) {
          await pending
          return json(releaseTexts)
        }
        return json(detail)
      }),
    )
    renderPage()

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(textsUrl, expect.anything()))
    expect(screen.queryByTestId('inspector-instance')).toBeNull()
    expect(screen.queryByRole('heading', { level: 1, name: 'PurchaseRequestApproval' })).toBeNull()

    answerTexts()
    expect(await screen.findByRole('heading', { level: 1, name: 'Purchase request approval' })).toBeVisible()
  })

  it('holds the process title alone in the band', async () => {
    stubServer(() => json(detail), noTexts)
    renderPage()

    await screen.findByRole('heading', { level: 1, name: 'PurchaseRequestApproval' })

    expectTitleAloneInBand('PurchaseRequestApproval')
  })

  it('draws the steps by name with the failed step current, and the stored error in the banner and not in History', async () => {
    const fetchMock = stubServer(() => json(detail), noTexts)
    renderPage()

    const step = await screen.findByTestId('rf__node-managerApproval')
    expect(fetchMock.mock.calls[0]).toEqual([`/api/console/instances/${instanceId}`, expect.anything()])
    expect(within(step).getByText('managerApproval')).toBeVisible()
    expect(within(step).getByRole('img', { name: text('shell.inspector.runStates.failed') })).toHaveAttribute(
      'data-tone',
      'danger',
    )
    expect(within(step).getByRole('button', { name: 'managerApproval' })).toHaveAttribute('aria-current', 'true')
    expect(screen.queryByText('purchaseRequest.managerApproval')).toBeNull()
    expect(screen.queryByText('Approve')).toBeNull()
    expect(screen.queryByTestId('console-instance-error')).toBeNull()
    expect(screen.queryByTestId('inspector-error')).toBeNull()

    await userEvent.click(screen.getByRole('tab', { name: text('shell.inspector.tabs.history') }))

    const history = within(screen.getByTestId('inspector-history'))
    expect(
      history.getByText(
        text('shell.inspector.happened.callUnknown', { operation: 'createOrder', target: 'Purchasing' }),
      ),
    ).toBeVisible()
    expect(history.queryByText('System.InvalidOperationException')).toBeNull()
    expect(history.queryByText('Input: Hidden')).toBeNull()
    expect(within(screen.getByTestId('inspector-failure')).getByText(/System.InvalidOperationException/)).toBeVisible()
    expect(screen.queryByTestId('inspector-command-retry')).toBeNull()
  })

  it("opens a step's run in the side panel by the step's name, with the stored error and a sub-process that is not a link", async () => {
    const child = {
      id: '0192f4c0-1a2b-7c3d-8e4f-5a6b7c8d9e02',
      process: 'ChildJob',
      processTitleKey: 'processes.childJob.title',
      step: 'managerApproval',
      state: 'running',
      createdAt: '2026-10-10T02:05:10.000000Z',
      endedAt: null,
    }
    stubServer(() => json({ ...detail, subProcesses: [child] }), noTexts)
    renderPage('?step=managerApproval')

    const panel = within(await screen.findByTestId('inspector-step-run'))
    expect(panel.getByRole('heading', { name: 'managerApproval' })).toBeVisible()
    expect(panel.getByText(text('shell.inspector.runStates.failed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'danger',
    )
    expect(panel.getByText('ChildJob')).toBeVisible()
    expect(panel.queryByRole('link', { name: 'ChildJob' })).toBeNull()
    await userEvent.click(panel.getByRole('tab', { name: text('shell.inspector.run.tabs.error') }))
    expect(panel.getByText('System.InvalidOperationException')).toBeVisible()
  })

  it('is headed by the name of its process, with its state as a tag and Process as its line', async () => {
    stubServer(() => json(detail), noTexts)
    renderPage()

    const heading = within(screen.getByTestId('page-heading'))
    expect(await heading.findByRole('heading', { level: 1, name: 'PurchaseRequestApproval' })).toBeVisible()
    expect(heading.getByText(text('shell.inspector.process'))).toBeVisible()
    expect(heading.getByText(text('shell.inspector.states.failed')).closest('[data-tone]')).toHaveAttribute(
      'data-tone',
      'danger',
    )
  })

  it('shows the instance in parts: its facts, then the tabs, with a rule before every part but the first', async () => {
    stubServer(() => json(detail))
    renderPage('?tab=history')

    const page = await screen.findByTestId('inspector-instance')
    expect(within(page).getByTestId('studio-section-inspector-facts')).toBeVisible()
    expect(within(page).getByTestId('studio-section-inspector-tabs').previousElementSibling).toHaveAttribute(
      'role',
      'separator',
    )
    expect(within(page).getAllByRole('separator')).toHaveLength(1)
    expect(within(page).getByTestId('inspector-history')).toBeVisible()
  })

  it('posts the reason of a retry to the console route and shows the instance read again', async () => {
    let reads = 0
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/console/releases/')) {
        return json(releaseTexts)
      }
      if (init?.method === 'POST') {
        return json({ id: instanceId })
      }
      reads += 1
      return json(reads === 1 ? { ...detail, commands: ['retry'] } : { ...detail, state: 'running', commands: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    await userEvent.click(await screen.findByTestId('inspector-command-retry'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox', { name: text('shell.inspector.commands.reason') }), {
      target: { value: 'The manager is set now' },
    })
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.inspector.commands.send') }))

    await waitFor(() => expect(screen.queryByTestId('inspector-command-retry')).toBeNull())
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(post[0]).toBe(`/api/console/instances/${instanceId}/retry`)
    expect(JSON.parse(post[1]!.body as string)).toEqual({ reason: 'The manager is set now' })
  })

  it('shows the names of the process and its steps, and no error, when the texts of the release cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = stubServer(() => json(detail), noTexts)
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'PurchaseRequestApproval' })).toBeVisible()
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(textsUrl)
    const step = await screen.findByTestId('rf__node-managerApproval')
    expect(within(step).getByText('managerApproval')).toBeVisible()
    expect(screen.queryByTestId('console-instance-error')).toBeNull()
    expect(screen.queryByTestId('inspector-error')).toBeNull()
  })

  it('shows a not-found message when the instance does not exist', async () => {
    stubServer(() => new Response(null, { status: 404 }))
    renderPage()

    const message = await screen.findByTestId('console-instance-not-found')
    expect(within(message).getByText(text('shell.console.instance.notFound'))).toBeVisible()
  })

  it('shows the forbidden page on a 403', async () => {
    stubServer(() => new Response(null, { status: 403 }))
    renderPage()

    const forbidden = await screen.findByTestId('console-forbidden')
    expect(within(forbidden).getByText(text('shell.console.forbidden'))).toBeVisible()
  })

  it('shows an error when the instance cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubServer(() => new Response(null, { status: 500 }))
    renderPage()

    expect(await screen.findByTestId('console-instance-error')).toBeVisible()
  })
})
