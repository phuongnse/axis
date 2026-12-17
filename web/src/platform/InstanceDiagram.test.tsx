import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { chooseOption, selectRoot } from '../test/antd'
import { text } from '../test/texts'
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

// The Diagram of an instance with a `repeat` block, see docs/reference/process-inspector-widget.md#process-graph.

function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <div style={{ width: 800, height: 600 }}>{children}</div>
      </TextProvider>
    </ThemeModeProvider>
  )
}

const move = (next: string) => ({ next, on: null, branch: null, labelKey: null, after: null })

const step = (name: string, type: string, next: string | null, block: string | null = null): GraphStep => ({
  name,
  type,
  labelKey: null,
  event: null,
  eventLabelKey: null,
  transitions: next === null ? [] : [move(next)],
  block,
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
        step('fetch', 'operation', 'review', 'loop'),
        step('review', 'task', 'archive', 'loop'),
        step('archive', 'operation', null, 'loop'),
        step('done', 'end', null),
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

function renderDiagram(instance: InstanceDetail) {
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
    renderDiagram(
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
    renderDiagram(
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
    renderDiagram(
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
    renderDiagram(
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
