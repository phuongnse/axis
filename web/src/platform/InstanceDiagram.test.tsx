import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { chooseOption, selectRoot } from '../test/antd'
import { text } from '../test/texts'
import { colourTokens } from './designTokens'
import InstanceDiagram from './InstanceDiagram'
import {
  runStates,
  stepRuns,
  type GraphStep,
  type InstanceDetail,
  type InstancePath,
  type PathEntry,
  type RunState,
} from './inspection'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

const move = (next: string) => ({ next, on: null, branch: null, labelKey: null, after: null })
const step = (name: string, type: string, next: string | undefined, extra: Partial<GraphStep> = {}): GraphStep => ({
  name,
  type,
  labelKey: null,
  event: null,
  eventLabelKey: null,
  transitions: next === undefined ? [] : [move(next)],
  ...extra,
})
const row = (stepName: string, second: number, extra: Partial<PathEntry> = {}): PathEntry => ({
  step: stepName,
  startedAt: `2026-10-10T02:05:${String(second).padStart(2, '0')}Z`,
  finishedAt: `2026-10-10T02:05:${String(second + 1).padStart(2, '0')}Z`,
  decision: null,
  output: null,
  error: null,
  problem: null,
  traceId: null,
  ...extra,
})
const aPath = (
  patch: Partial<InstancePath> & Pick<InstancePath, 'id' | 'branch' | 'state' | 'step'>,
): InstancePath => ({
  parentPathId: null,
  block: 'review',
  pass: null,
  revision: 1,
  createdAt: '2026-10-10T02:05:00Z',
  endedAt: null,
  commands: [],
  ...patch,
})
const inBranch = (branch: string) => ({ block: 'review', branch })

/**
 * An instance waiting at a `review` block that needs 2 of its branches. `legal` completed, `finance` waits at a task
 * after an operation, `audit` was cancelled and `press` was skipped by its `when`, so it has no path.
 */
function inReview(): InstanceDetail {
  return {
    id: 'i',
    process: 'P',
    processTitleKey: 'p.title',
    subjectId: null,
    subjectEntity: null,
    subjectLabel: null,
    releaseId: 'r',
    releaseNumber: 1,
    state: 'waiting',
    step: 'review',
    timerDueAt: null,
    createdAt: '2026-10-10T02:05:00Z',
    endedAt: null,
    startedBy: null,
    input: null,
    result: null,
    studio: null,
    graph: {
      start: 'intake',
      steps: [
        step('intake', 'operation', 'review'),
        step('review', 'parallel', 'done', { completion: { rule: 'count', count: 2 } }),
        step('legalCheck', 'operation', undefined, inBranch('legal')),
        step('financeCheck', 'operation', 'financeApprove', inBranch('finance')),
        step('financeApprove', 'task', undefined, inBranch('finance')),
        step('auditCheck', 'operation', undefined, inBranch('audit')),
        step('pressCheck', 'operation', undefined, inBranch('press')),
        step('done', 'end', undefined),
      ],
    },
    paths: [
      aPath({ id: 'p1', branch: 'legal', state: 'completed', step: 'legalCheck' }),
      aPath({ id: 'p2', branch: 'finance', state: 'waiting', step: 'financeApprove' }),
      aPath({ id: 'p3', branch: 'audit', state: 'cancelled', step: 'auditCheck' }),
    ],
    path: [
      row('intake', 0),
      row('review', 1, { output: { state: 'waiting' } }),
      row('legalCheck', 2, { pathId: 'p1' }),
      row('financeCheck', 2, { pathId: 'p2' }),
      row('financeApprove', 3, { pathId: 'p2', output: { state: 'waiting' } }),
      row('auditCheck', 2, { pathId: 'p3' }),
    ],
    tasks: [],
    calls: [],
    parent: null,
    subProcesses: [],
    variables: [],
    commands: [],
  }
}

function renderDiagram(instance: InstanceDetail) {
  return render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <div style={{ width: 800, height: 600 }}>
          <InstanceDiagram
            instance={instance}
            runs={stepRuns(instance)}
            chosen={instance.step}
            onChoose={() => {}}
            stepLabel={(name) => name}
            locale="en"
          />
        </div>
      </TextProvider>
    </ThemeModeProvider>,
  )
}

describe('InstanceDiagram', () => {
  it('draws a parallel block as a frame with its progress and a lane with the state of each branch', async () => {
    renderDiagram(inReview())

    expect(await screen.findByRole('button', { name: 'review' })).toBeInTheDocument()
    // Two of three branches are needed: the one the block skipped is not in the total, and one branch is completed.
    expect(
      screen.getByText(text('shell.inspector.graph.needsCountProgress', { count: 2, done: 1 })),
    ).toBeInTheDocument()

    const tags = [
      ['legal', text('shell.inspector.states.completed')],
      ['finance', text('shell.inspector.states.waiting')],
      ['audit', text('shell.inspector.states.cancelled')],
      ['press', text('shell.inspector.graph.branchSkipped')],
    ] as const
    for (const [branch, tag] of tags) {
      expect(within(screen.getByRole('group', { name: branch })).getByText(tag)).toBeInTheDocument()
    }
    expect(
      within(screen.getByRole('group', { name: 'press' })).getByText(text('shell.inspector.graph.branchSkipped')),
    ).toHaveAttribute('data-tone', 'muted')
    expect(screen.getByRole('group', { name: 'audit' })).toHaveStyle({ color: colourTokens.textMuted.light })
    expect(screen.getByRole('group', { name: 'legal' })).toHaveStyle({ color: colourTokens.text.light })
  })

  it('mutes a cancelled step and gives it the Cancelled badge, and a done step its done colour', async () => {
    renderDiagram(inReview())

    const audit = await screen.findByRole('button', { name: 'auditCheck' })

    expect(audit).toHaveStyle({ color: colourTokens.textMuted.light })
    expect(
      within(screen.getByTestId('rf__node-auditCheck')).getByRole('img', {
        name: text('shell.inspector.runStates.cancelled'),
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'legalCheck' })).toHaveStyle({ color: colourTokens.text.light })
  })

  it('gives a block that waits on its branches the neutral Waiting badge, and a task inside waiting for a person', async () => {
    renderDiagram(inReview())

    await screen.findByRole('button', { name: 'review' })

    expect(
      within(screen.getByTestId('rf__node-review')).getByRole('img', {
        name: text('shell.inspector.runStates.waiting'),
      }),
    ).toHaveAttribute('data-tone', 'neutral')
    expect(
      within(screen.getByTestId('rf__node-financeApprove')).getByRole('img', {
        name: text('shell.inspector.runStates.waitingForPerson'),
      }),
    ).toBeInTheDocument()
  })

  it('words the rule alone before any branch runs', async () => {
    const detail = inReview()
    renderDiagram({
      ...detail,
      paths: [],
      path: [row('intake', 0), row('review', 1, { output: { state: 'waiting' } })],
    })

    await screen.findByRole('button', { name: 'review' })

    expect(screen.getByText(text('shell.inspector.graph.needsCount', { count: 2 }))).toBeInTheDocument()
  })
})

function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <div style={{ width: 800, height: 600 }}>{children}</div>
      </TextProvider>
    </ThemeModeProvider>
  )
}

// The Diagram of an instance with a `repeat` block, see docs/reference/process-inspector-widget.md#process-graph.

const pass = (number: number, state: string, at: string): InstancePath => ({
  id: `p${number}`,
  parentPathId: null,
  block: 'loop',
  branch: null,
  pass: number,
  state,
  step: at,
  revision: 1,
  createdAt: '2026-10-10T02:05:00Z',
  endedAt: null,
  commands: [],
})

/** The rows a pass writes at each of the steps it reached. */
const passRows = (number: number, second: number, steps: string[], extra: Partial<PathEntry> = {}): PathEntry[] =>
  steps.map((name, index) => row(name, second + index * 2, { pathId: `p${number}`, pass: number, ...extra }))

/** A `repeat` of a fetch, a review task and an archive, with the passes and the rows given. */
function repeated(paths: InstancePath[], path: PathEntry[], totalPasses?: string): InstanceDetail {
  return {
    id: 'i',
    process: 'P',
    processTitleKey: 'p.title',
    subjectId: null,
    subjectEntity: null,
    subjectLabel: null,
    releaseId: 'r',
    releaseNumber: 1,
    state: 'waiting',
    step: 'loop',
    timerDueAt: null,
    createdAt: '2026-10-10T02:05:00Z',
    endedAt: null,
    startedBy: null,
    input: null,
    result: null,
    studio: null,
    graph: {
      start: 'loop',
      steps: [
        step('loop', 'repeat', 'done'),
        step('fetch', 'operation', 'review', { block: 'loop' }),
        step('review', 'task', 'archive', { block: 'loop' }),
        step('archive', 'operation', undefined, { block: 'loop' }),
        step('done', 'end', undefined),
      ],
    },
    variables: [],
    path: [
      row('loop', 0, { output: totalPasses === undefined ? { state: 'waiting' } : { state: 'waiting', totalPasses } }),
      ...path,
    ],
    paths,
    tasks: [],
    calls: [],
    parent: null,
    subProcesses: [],
    commands: [],
  }
}

function renderRepeat(instance: InstanceDetail) {
  return render(
    <Providers>
      <InstanceDiagram
        instance={instance}
        runs={stepRuns(instance)}
        chosen="loop"
        onChoose={vi.fn()}
        stepLabel={(name) => name}
        locale="en"
      />
    </Providers>,
  )
}

const switcher = () => screen.getByRole('combobox', { name: text('shell.inspector.graph.choosePass') })

const stateOf = (name: string, state: RunState) =>
  within(screen.getByTestId(`rf__node-${name}`)).queryByRole('img', {
    name: text(`shell.inspector.runStates.${state}`),
  })

describe('InstanceDiagram, a repeat block', () => {
  it('shows a forEach repeat as a frame whose header has its progress against the total it recorded', async () => {
    renderRepeat(
      repeated(
        [pass(1, 'completed', 'archive'), pass(2, 'running', 'fetch')],
        [...passRows(1, 1, ['fetch', 'review', 'archive']), ...passRows(2, 8, ['fetch'])],
        '3',
      ),
    )

    expect(await screen.findByRole('button', { name: 'loop' })).toBeInTheDocument()
    expect(screen.getByText('1 of 3 done, 1 active')).toBeInTheDocument()
  })

  it('shows a while repeat as its passes done and active, with no total', async () => {
    renderRepeat(
      repeated(
        [pass(1, 'completed', 'archive'), pass(2, 'completed', 'archive'), pass(3, 'running', 'fetch')],
        [
          ...passRows(1, 1, ['fetch', 'review', 'archive']),
          ...passRows(2, 8, ['fetch', 'review', 'archive']),
          ...passRows(3, 16, ['fetch']),
        ],
      ),
    )

    expect(await screen.findByText('2 done, 1 active')).toBeInTheDocument()
    expect(screen.queryByText(/ of /)).not.toBeInTheDocument()
  })

  it("shows one pass's states alone when it is chosen in the switcher, and mutes the steps it did not reach", async () => {
    // Pass 1 completed all three steps. Pass 2 failed at the review, so it never reached the archive.
    renderRepeat(
      repeated(
        [pass(1, 'completed', 'archive'), pass(2, 'failed', 'review')],
        [
          ...passRows(1, 1, ['fetch', 'review', 'archive']),
          ...passRows(2, 8, ['fetch']),
          row('review', 10, { pathId: 'p2', pass: 2, error: 'It failed' }),
        ],
      ),
    )
    await screen.findByRole('button', { name: 'loop' })
    expect(stateOf('archive', 'done')).toBeInTheDocument()

    await chooseOption('Pass 2 (Failed)', selectRoot(switcher()))

    expect(selectRoot(switcher())).toHaveTextContent('Pass 2 (Failed)')
    expect(stateOf('review', 'failed')).toBeInTheDocument()
    expect(stateOf('fetch', 'done')).toBeInTheDocument()
    for (const state of runStates) {
      expect(stateOf('archive', state)).not.toBeInTheDocument()
    }
  })

  it("shows a step's most severe state across all passes, with the passes that wait", async () => {
    renderRepeat(
      repeated(
        [pass(1, 'waiting', 'review'), pass(2, 'waiting', 'review'), pass(3, 'completed', 'archive')],
        [
          ...passRows(1, 1, ['fetch', 'review']),
          ...passRows(2, 6, ['fetch', 'review']),
          ...passRows(3, 12, ['fetch', 'review', 'archive']),
        ],
      ),
    )

    await screen.findByRole('button', { name: 'loop' })
    expect(stateOf('review', 'waitingForPerson')).toBeInTheDocument()
    expect(within(screen.getByTestId('rf__node-review')).getByText('2 passes waiting')).toBeInTheDocument()
    expect(selectRoot(switcher())).toHaveTextContent(text('shell.inspector.graph.allPasses', { count: 3 }))
  })
})
