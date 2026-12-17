import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text } from '../test/texts'
import { colourTokens } from './designTokens'
import InstanceDiagram from './InstanceDiagram'
import { stepRuns, type GraphStep, type InstanceDetail, type InstancePath, type PathEntry } from './inspection'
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
