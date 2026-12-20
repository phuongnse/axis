import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text } from '../test/texts'
import {
  attemptOutcomeText,
  attemptOutcomeTone,
  callStateText,
  callStateTone,
  completionText,
  deadLetterActions,
  inspectTarget,
  fetchInstance,
  isActivePathState,
  isOpenRunState,
  parallelBranches,
  passesOf,
  pathName,
  pathOptionText,
  problemText,
  processTitle,
  repeatProgress,
  takenForRuns,
  totalPasses,
  runAfter,
  runBefore,
  runStateRank,
  runStateText,
  runStateTone,
  startKindText,
  stateText,
  stateTone,
  stepProblems,
  stepRuns,
  stepTypeText,
  takenTransition,
  taskStateText,
  taskStateTone,
  transitionId,
  runParts,
  runProblem,
  runStates,
  type BlockBranch,
  type DeadLetterItem,
  type GraphStep,
  type InstanceCall,
  type InstanceTask,
  type InstanceDetail,
  type InstancePath,
  type PathEntry,
  type RunState,
} from './inspection'

describe('processTitle', () => {
  const texts = { 'processes.purchaseRequestApproval.title': 'Purchase request approval' }
  const t = (key: string) => (Object.hasOwn(texts, key) ? texts[key as keyof typeof texts] : key)

  it('gives the title of the process in its release', () => {
    expect(processTitle(t, 'processes.purchaseRequestApproval.title', 'PurchaseRequestApproval')).toBe(
      'Purchase request approval',
    )
  })

  it('gives the name of the process where its release gives no title', () => {
    expect(processTitle(t, 'processes.childJob.title', 'ChildJob')).toBe('ChildJob')
  })
})

describe('startKindText', () => {
  it('gives the platform text of each start kind that no person made', () => {
    expect(startKindText((key) => platformEnglish[key as keyof typeof platformEnglish], 'parent')).toBe(
      'Parent process',
    )
    expect(startKindText((key) => platformEnglish[key as keyof typeof platformEnglish], 'schedule')).toBe('Schedule')
  })

  it('shows a start kind this build does not know as the API sends it', () => {
    expect(startKindText((key) => key, 'webhook')).toBe('webhook')
  })
})

describe('inspectTarget', () => {
  it('reads the process and the instance of an instance detail path', () => {
    expect(inspectTarget('/api/apps/StepApp/processes/Submit/instances/0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f01')).toEqual({
      process: 'Submit',
      instanceId: '0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f01',
    })
  })

  it('decodes the segments', () => {
    expect(inspectTarget('/api/apps/StepApp/processes/Big%20Order/instances/abc')).toEqual({
      process: 'Big Order',
      instanceId: 'abc',
    })
  })

  it('returns null for a path that is not an instance detail path', () => {
    expect(inspectTarget('/api/apps/StepApp/processes/Submit/instances')).toBeNull()
    expect(inspectTarget('/api/apps/StepApp/entities/Request/records/abc')).toBeNull()
  })
})

/** A stub text lookup that gives the English platform text of a key. */
const t = (key: string) => (platformEnglish as Record<string, string>)[key] ?? key

describe('the tones and words of a process state', () => {
  it.each([
    ['running', 'progress', 'Running'],
    ['waiting', 'progress', 'Waiting'],
    ['completed', 'success', 'Completed'],
    ['failed', 'danger', 'Failed'],
    ['cancelled', 'muted', 'Cancelled'],
  ])('gives the instance state %s the tone %s and the words %s', (state, tone, words) => {
    expect(stateTone(state)).toBe(tone)
    expect(stateText(t, state)).toBe(words)
  })

  it.each([
    ['done', 'success', 'Done'],
    ['running', 'progress', 'Running'],
    ['waitingForEvent', 'progress', 'Waiting for an event'],
    ['waitingForPerson', 'attention', 'Waiting for a person'],
    ['failed', 'danger', 'Failed'],
    ['cancelled', 'muted', 'Cancelled'],
  ])('gives the run state %s the tone %s and the words %s', (state, tone, words) => {
    expect(runStateTone(state)).toBe(tone)
    expect(runStateText(t, state)).toBe(words)
  })

  it.each([
    ['succeeded', 'success', 'Succeeded'],
    ['found', 'success', 'Found'],
    ['failed', 'danger', 'Failed'],
    ['retryable', 'muted', 'Retryable'],
    ['notFound', 'muted', 'Not found'],
    ['unknown', 'attention', 'Outcome unknown'],
  ])('gives the attempt outcome %s the tone %s and the words %s', (outcome, tone, words) => {
    expect(attemptOutcomeTone(outcome)).toBe(tone)
    expect(attemptOutcomeText(t, outcome)).toBe(words)
  })

  it.each([
    ['pending', 'progress', 'Pending'],
    ['sending', 'progress', 'Sending'],
    ['unknown', 'attention', 'Outcome unknown'],
    ['succeeded', 'success', 'Succeeded'],
    ['failed', 'danger', 'Failed'],
    ['cancelled', 'muted', 'Cancelled'],
  ])('gives the call state %s the tone %s and the words %s', (state, tone, words) => {
    expect(callStateTone(state)).toBe(tone)
    expect(callStateText(t, state)).toBe(words)
  })

  it.each([
    ['open', 'attention', 'Open'],
    ['completed', 'success', 'Completed'],
    ['cancelled', 'muted', 'Cancelled'],
    ['expired', 'muted', 'Expired'],
  ])('gives the task state %s the tone %s and the words %s', (state, tone, words) => {
    expect(taskStateTone(state)).toBe(tone)
    expect(taskStateText(t, state)).toBe(words)
  })

  it('ranks every run state as failed, waiting for a person, waiting for an event, waiting, running, done, cancelled', () => {
    const states: RunState[] = [
      'cancelled',
      'done',
      'running',
      'waiting',
      'waitingForEvent',
      'waitingForPerson',
      'failed',
    ]
    expect([...states].sort((a, b) => runStateRank[a] - runStateRank[b])).toEqual([
      'failed',
      'waitingForPerson',
      'waitingForEvent',
      'waiting',
      'running',
      'done',
      'cancelled',
    ])
  })

  it('tells an active path state and an open run state from the others', () => {
    expect(['running', 'waiting', 'completed', 'failed', 'cancelled'].filter(isActivePathState)).toEqual([
      'running',
      'waiting',
    ])
    expect(runStates.filter(isOpenRunState)).toEqual(['running', 'waitingForEvent', 'waitingForPerson', 'waiting'])
  })

  it.each([
    ['decision', 'Decision'],
    ['task', 'Task'],
    ['operation', 'Operation'],
    ['subProcess', 'Sub-process'],
    ['timer', 'Timer'],
    ['waitEvent', 'Wait for an event'],
    ['parallel', 'Parallel'],
    ['repeat', 'Repeat'],
    ['end', 'End'],
  ])('gives the step type %s the words %s', (type, words) => {
    expect(stepTypeText(t, type)).toBe(words)
  })

  it('shows a state or a type this build does not know as the API sends it, in neutral', () => {
    expect(stateTone('paused')).toBe('neutral')
    expect(stateText(t, 'paused')).toBe('paused')
    expect(runStateTone('skipped')).toBe('neutral')
    expect(runStateText(t, 'skipped')).toBe('skipped')
    expect(attemptOutcomeTone('timedOut')).toBe('neutral')
    expect(attemptOutcomeText(t, 'timedOut')).toBe('timedOut')
    expect(callStateTone('queued')).toBe('neutral')
    expect(callStateText(t, 'queued')).toBe('queued')
    expect(taskStateTone('escalated')).toBe('neutral')
    expect(taskStateText(t, 'escalated')).toBe('escalated')
    expect(stepTypeText(t, 'script')).toBe('script')
  })

  it('does not take an inherited property for a known state', () => {
    expect(stateTone('toString')).toBe('neutral')
    expect(callStateTone('constructor')).toBe('neutral')
  })
})

describe('stepRuns', () => {
  const move = (next: string, on: string | null = null) => ({ next, on, branch: null, labelKey: null, after: null })
  const step = (
    name: string,
    type: string,
    transitions: ReturnType<typeof move>[],
    extra: Partial<GraphStep> = {},
  ): GraphStep => ({
    name,
    type,
    labelKey: null,
    event: null,
    eventLabelKey: null,
    transitions,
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
  function instance(patch: Partial<InstanceDetail>): InstanceDetail {
    return {
      id: 'i',
      process: 'P',
      processTitleKey: 'p.title',
      subjectId: null,
      subjectEntity: null,
      subjectLabel: null,
      releaseId: 'r',
      releaseNumber: 1,
      state: 'completed',
      step: 'done',
      timerDueAt: null,
      createdAt: '2026-10-10T02:05:00Z',
      endedAt: null,
      startedBy: null,
      input: null,
      result: null,
      studio: null,
      graph: {
        start: 'approve',
        steps: [
          step('approve', 'task', [move('register', 'approve'), move('done', 'reject')]),
          step('register', 'operation', [move('done')]),
          step('done', 'end', []),
        ],
      },
      path: [],
      tasks: [],
      calls: [],
      parent: null,
      subProcesses: [],
      variables: [],
      commands: [],
      ...patch,
    }
  }

  it("makes a task's created row and its completion row one run", () => {
    const { runs } = stepRuns(
      instance({
        path: [
          row('approve', 0, { output: { state: 'waiting' } }),
          row('approve', 5, { decision: 'approve' }),
          row('register', 6),
          row('done', 7),
        ],
      }),
    )

    expect(runs.map((run) => [run.step, run.number])).toEqual([
      ['approve', 1],
      ['register', 1],
      ['done', 1],
    ])
    expect(runs[0]).toMatchObject({ startedAt: '2026-10-10T02:05:00Z', finishedAt: '2026-10-10T02:05:06Z' })
    expect(runs[0].entries).toHaveLength(2)
  })

  it('numbers the runs of a step that a decision loops back to', () => {
    const loop = instance({
      graph: {
        start: 'a',
        steps: [
          step('a', 'operation', [move('b')]),
          step('b', 'decision', [move('a', '0'), move('done', 'otherwise')]),
          step('done', 'end', []),
        ],
      },
      path: [
        row('a', 0),
        row('b', 2, { decision: '0' }),
        row('a', 4),
        row('b', 6, { decision: 'otherwise' }),
        row('done', 8),
      ],
    })

    const { runs } = stepRuns(loop)

    expect(runs.map((run) => `${run.step}${run.number}`)).toEqual(['a1', 'b1', 'a2', 'b2', 'done1'])
  })

  it('counts a failed row and the retried row after it as two runs, the first failed and the second the instance state', () => {
    const { runs, runStates } = stepRuns(
      instance({
        state: 'running',
        step: 'register',
        path: [
          row('approve', 0, { decision: 'approve' }),
          row('register', 1, { error: 'It failed' }),
          row('register', 5),
        ],
      }),
    )

    expect(runs.filter((run) => run.step === 'register').map((run) => [run.number, run.state])).toEqual([
      [1, 'failed'],
      [2, 'running'],
    ])
    expect(runStates.get('register')).toBe('running')
    expect(runStates.get('approve')).toBe('done')
  })

  it('gives the run at the current step the state of the instance, and leaves it open', () => {
    const waitingAtTask = stepRuns(
      instance({ state: 'waiting', step: 'approve', path: [row('approve', 0, { output: { state: 'waiting' } })] }),
    )
    expect(waitingAtTask.runs[0]).toMatchObject({ state: 'waitingForPerson', finishedAt: null })

    const waitingAtTimer = stepRuns(instance({ state: 'waiting', step: 'register', path: [row('register', 0)] }))
    expect(waitingAtTimer.runStates.get('register')).toBe('waitingForEvent')

    const failed = stepRuns(instance({ state: 'failed', step: 'register', path: [row('register', 0, { error: 'x' })] }))
    expect(failed.runStates.get('register')).toBe('failed')

    const cancelled = stepRuns(instance({ state: 'cancelled', step: 'approve', path: [row('approve', 0)] }))
    expect(cancelled.runStates.get('approve')).toBe('cancelled')
  })

  it('gives a current step with no row an open run of its own, and leaves a step not reached out', () => {
    const { runs, runStates } = stepRuns(
      instance({ state: 'waiting', step: 'register', path: [row('approve', 0, { decision: 'approve' })] }),
    )

    expect(runs.map((run) => [run.step, run.number, run.state, run.startedAt, run.finishedAt])).toEqual([
      ['approve', 1, 'done', '2026-10-10T02:05:00Z', '2026-10-10T02:05:01Z'],
      ['register', 1, 'waitingForEvent', null, null],
    ])
    expect(runStates.get('done')).toBeUndefined()
  })

  it("marks the transition that a run's decision took when two lead to the same step", () => {
    const { taken } = stepRuns(
      instance({
        graph: {
          start: 'check',
          steps: [step('check', 'decision', [move('done', '0'), move('done', 'otherwise')]), step('done', 'end', [])],
        },
        path: [row('check', 0, { decision: 'otherwise' }), row('done', 2)],
      }),
    )

    expect([...taken]).toEqual([transitionId('check', 1)])
  })

  it('marks the only transition to the next run, and none between two runs of the same step', () => {
    const { taken } = stepRuns(
      instance({
        state: 'completed',
        path: [
          row('approve', 0, { decision: 'reject', error: 'x' }),
          row('approve', 2, { decision: 'approve' }),
          row('register', 4),
          row('done', 6),
        ],
      }),
    )

    expect([...taken].sort()).toEqual([transitionId('approve', 0), transitionId('register', 0)])
  })

  it("marks the entry a wait's history output names, or the timeout, when several lead to the same step", () => {
    const waitingForEither = [move('done', 'event:A'), move('done', 'event:B'), move('done', 'timeout')]
    const withOutput = (output: unknown) =>
      stepRuns(
        instance({
          state: 'completed',
          graph: { start: 'wait', steps: [step('wait', 'waitEvent', waitingForEither), step('done', 'end', [])] },
          path: [row('wait', 0, { output }), row('done', 2)],
        }),
      ).taken

    expect([...withOutput({ next: 'done', event: 'B', eventId: 'x' })]).toEqual([transitionId('wait', 1)])
    expect([...withOutput({ next: 'done', timeout: true })]).toEqual([transitionId('wait', 2)])
  })

  const task = (stepName: string, second: number): InstanceTask => ({
    id: `task-${stepName}-${second}`,
    step: stepName,
    assigneeKind: 'role',
    assignee: 'manager',
    assigneeId: null,
    state: 'completed',
    outcome: 'approve',
    completedBy: null,
    completedById: null,
    createdAt: `2026-10-10T02:05:${String(second).padStart(2, '0')}Z`,
    dueAt: null,
    completedAt: null,
  })
  const call = (stepName: string, second: number | null, state = 'succeeded'): InstanceCall => ({
    id: `call-${stepName}-${second}`,
    kind: 'connector',
    step: stepName,
    connector: 'ERP',
    operation: 'send',
    state,
    attempts:
      second === null
        ? []
        : [
            {
              kind: 'attempt',
              number: 1,
              startedAt: `2026-10-10T02:05:${String(second).padStart(2, '0')}Z`,
              finishedAt: `2026-10-10T02:05:${String(second).padStart(2, '0')}.5Z`,
              outcome: state === 'failed' ? 'failed' : 'succeeded',
              httpStatus: null,
              error: state === 'failed' ? 'refused by ERP' : null,
              problem: null,
              traceId: null,
            },
          ],
    input: null,
    inputHidden: false,
    resolvable: false,
  })
  const inBlock = (block: string, branch: string | null = null) => ({ block, branch })
  const aPath = (
    patch: Partial<InstancePath> & Pick<InstancePath, 'id' | 'block' | 'step' | 'state'>,
  ): InstancePath => ({
    parentPathId: null,
    branch: null,
    pass: null,
    revision: 1,
    createdAt: '2026-10-10T02:05:00Z',
    endedAt: null,
    commands: [],
    ...patch,
  })
  // A `review` block of two branches: legal waits at a task, finance has done its operation and waits at a task.
  const inParallel = (patch: Partial<InstanceDetail> = {}) =>
    instance({
      state: 'waiting',
      step: 'review',
      graph: {
        start: 'review',
        steps: [
          step('review', 'parallel', [move('done')], { completion: { rule: 'all' } }),
          step('legalCheck', 'task', [move('legalEnd')], inBlock('review', 'legal')),
          step('legalEnd', 'end', [], inBlock('review', 'legal')),
          step('financeCheck', 'operation', [move('financeApprove')], inBlock('review', 'finance')),
          step('financeApprove', 'task', [move('financeEnd')], inBlock('review', 'finance')),
          step('financeEnd', 'end', [], inBlock('review', 'finance')),
          step('done', 'end', []),
        ],
      },
      paths: [
        aPath({ id: 'p1', block: 'review', branch: 'legal', state: 'waiting', step: 'legalCheck' }),
        aPath({ id: 'p2', block: 'review', branch: 'finance', state: 'waiting', step: 'financeApprove' }),
      ],
      path: [
        row('review', 0, { output: { state: 'waiting' } }),
        row('legalCheck', 1, { pathId: 'p1', output: { state: 'waiting' } }),
        row('financeCheck', 2, { pathId: 'p2' }),
        row('financeApprove', 3, { pathId: 'p2', output: { state: 'waiting' } }),
      ],
      ...patch,
    })

  it('gives each branch of a parallel block its runs, both current steps and a waiting block', () => {
    const { runs, runStates, currents } = stepRuns(inParallel())

    expect(runs.map((run) => [run.step, run.pathId, run.state])).toEqual([
      ['review', null, 'waiting'],
      ['legalCheck', 'p1', 'waitingForPerson'],
      ['financeCheck', 'p2', 'done'],
      ['financeApprove', 'p2', 'waitingForPerson'],
    ])
    expect(currents).toEqual([
      { step: 'legalCheck', pathId: 'p1' },
      { step: 'financeApprove', pathId: 'p2' },
    ])
    expect(runStates.get('review')).toBe('waiting')
    expect(runStates.get('legalCheck')).toBe('waitingForPerson')
    expect(runStates.get('financeCheck')).toBe('done')
    expect(runs[0]).toMatchObject({ finishedAt: null })
  })

  it('lists the branches of a block in graph order with their latest path, and marks one without a path skipped', () => {
    const detail = inParallel({
      graph: {
        start: 'review',
        steps: [
          step('review', 'parallel', [move('done')], { completion: { rule: 'all' } }),
          step('legalCheck', 'task', [], inBlock('review', 'legal')),
          step('financeCheck', 'task', [], inBlock('review', 'finance')),
          step('financeApprove', 'task', [], inBlock('review', 'finance')),
          step('pressCheck', 'task', [], inBlock('review', 'press')),
          step('rootStep', 'end', []),
        ],
      },
      paths: [
        aPath({ id: 'p1', block: 'review', branch: 'legal', state: 'waiting', step: 'legalCheck' }),
        aPath({ id: 'p2', block: 'review', branch: 'finance', state: 'failed', step: 'financeCheck' }),
        aPath({ id: 'p3', block: 'review', branch: 'finance', state: 'completed', step: 'financeApprove' }),
      ],
    })

    expect(parallelBranches(detail, 'review', true).map((b) => [b.name, b.path?.id, b.skipped])).toEqual([
      ['legal', 'p1', false],
      ['finance', 'p3', false],
      ['press', undefined, true],
    ])
    expect(parallelBranches(detail, 'review', false).map((b) => b.skipped)).toEqual([false, false, false])
  })

  describe('completionText', () => {
    const t = (key: string) => (platformEnglish as Record<string, string>)[key] ?? key
    const path = (state: string) => aPath({ id: state, block: 'review', branch: 'b', state, step: 'x' })
    const branch = (name: string, state?: string, skipped = false): BlockBranch => ({
      name,
      path: state === undefined ? undefined : path(state),
      skipped,
    })
    const before = [branch('a'), branch('b'), branch('c')]
    const after = [branch('a', 'completed'), branch('b', 'waiting'), branch('c', 'cancelled')]
    const skipping = [branch('a', 'completed'), branch('b', 'completed'), branch('c', undefined, true)]

    it.each<[string, GraphStep['completion'], BlockBranch[], string]>([
      ['all before', { rule: 'all' }, before, text('shell.inspector.graph.needsAll')],
      ['null before', null, before, text('shell.inspector.graph.needsAll')],
      ['any before', { rule: 'any' }, before, text('shell.inspector.graph.needsAny')],
      ['count 1 before', { rule: 'count', count: 1 }, before, text('shell.inspector.graph.needsOne')],
      ['count 3 before', { rule: 'count', count: 3 }, before, text('shell.inspector.graph.needsCount', { count: 3 })],
      ['condition before', { rule: 'condition' }, before, text('shell.inspector.graph.untilCondition')],
      ['all after', { rule: 'all' }, after, text('shell.inspector.graph.needsAllProgress', { done: 1, total: 3 })],
      ['null after', null, after, text('shell.inspector.graph.needsAllProgress', { done: 1, total: 3 })],
      ['any after', { rule: 'any' }, after, text('shell.inspector.graph.needsAnyProgress', { done: 1 })],
      [
        'count 1 after',
        { rule: 'count', count: 1 },
        after,
        text('shell.inspector.graph.needsOneProgress', { done: 1 }),
      ],
      [
        'count 3 after',
        { rule: 'count', count: 3 },
        after,
        text('shell.inspector.graph.needsCountProgress', { count: 3, done: 1 }),
      ],
      [
        'condition after',
        { rule: 'condition' },
        after,
        text('shell.inspector.graph.untilConditionProgress', { done: 1, total: 3 }),
      ],
      [
        'a skipped branch is left out of the total',
        { rule: 'all' },
        skipping,
        text('shell.inspector.graph.needsAllProgress', { done: 2, total: 2 }),
      ],
      [
        'count is clamped to the total',
        { rule: 'count', count: 3 },
        skipping,
        text('shell.inspector.graph.needsCountProgress', { count: 2, done: 2 }),
      ],
      [
        'count clamped to 1 reads as one branch',
        { rule: 'count', count: 5 },
        [branch('a', 'waiting'), branch('b', undefined, true)],
        text('shell.inspector.graph.needsOneProgress', { done: 0 }),
      ],
    ])('words %s', (_name, completion, branches, expected) => {
      expect(completionText(t, completion, branches)).toBe(expected)
    })

    it('words nothing for a rule this build does not know', () => {
      expect(completionText(t, { rule: 'quorum' }, after)).toBeUndefined()
    })
  })

  it('works out the taken transitions and the neighbours of a run on its own path', () => {
    const detail = inParallel()
    const { runs, taken } = stepRuns(detail)
    const [review, legalCheck, financeCheck, financeApprove] = runs

    expect([...taken]).toEqual([transitionId('financeCheck', 0)])
    expect(runBefore(detail, runs, legalCheck!)).toBe(review)
    expect(runBefore(detail, runs, financeCheck!)).toBe(review)
    expect(runBefore(detail, runs, financeApprove!)).toBe(financeCheck)
    expect(runBefore(detail, runs, review!)).toBeUndefined()
    expect(runAfter(runs, financeCheck!)).toBe(financeApprove)
    expect(runAfter(runs, legalCheck!)).toBeUndefined()
    expect(runAfter(runs, review!)).toBeUndefined()
  })

  it('keeps the current step of an instance with only a root path', () => {
    expect(stepRuns(instance({ state: 'waiting', step: 'approve', path: [row('approve', 0)] })).currents).toEqual([
      { step: 'approve', pathId: null },
    ])
    expect(stepRuns(instance({ path: [row('done', 0)] })).currents).toEqual([{ step: 'done', pathId: null }])
  })

  it('makes a run of a block that completed one done run', () => {
    const { runs, runStates, currents } = stepRuns(
      inParallel({
        state: 'completed',
        step: 'done',
        paths: [
          aPath({ id: 'p1', block: 'review', branch: 'legal', state: 'completed', step: 'legalEnd' }),
          aPath({ id: 'p2', block: 'review', branch: 'finance', state: 'cancelled', step: 'financeApprove' }),
        ],
        path: [
          row('review', 0, { output: { state: 'waiting' } }),
          row('legalCheck', 1, { pathId: 'p1' }),
          row('legalEnd', 2, { pathId: 'p1' }),
          row('financeCheck', 2, { pathId: 'p2' }),
          row('financeApprove', 3, { pathId: 'p2' }),
          row('review', 5, { output: { next: 'done' } }),
          row('done', 6),
        ],
      }),
    )

    expect(runs.map((run) => [run.step, run.pathId, run.state, run.entries.length])).toEqual([
      ['review', null, 'done', 2],
      ['legalCheck', 'p1', 'done', 1],
      ['legalEnd', 'p1', 'done', 1],
      ['financeCheck', 'p2', 'done', 1],
      ['financeApprove', 'p2', 'cancelled', 1],
      ['done', null, 'done', 1],
    ])
    expect(runStates.get('financeApprove')).toBe('cancelled')
    expect(currents).toEqual([{ step: 'done', pathId: null }])
  })

  it('gives each run of a repeat its pass and does not merge the rows of two passes', () => {
    const { runs, runStates, currents } = stepRuns(
      instance({
        state: 'waiting',
        step: 'loop',
        graph: {
          start: 'loop',
          steps: [
            step('loop', 'repeat', [move('done')]),
            step('work', 'operation', [], inBlock('loop')),
            step('done', 'end', []),
          ],
        },
        paths: [
          aPath({ id: 'p1', block: 'loop', pass: 1, state: 'completed', step: 'work' }),
          aPath({ id: 'p2', block: 'loop', pass: 2, state: 'waiting', step: 'work' }),
        ],
        path: [
          row('loop', 0, { output: { state: 'waiting' } }),
          row('work', 1, { pathId: 'p1', pass: 1 }),
          row('work', 2, { pathId: 'p2', pass: 2 }),
        ],
      }),
    )

    expect(runs.map((run) => [run.step, run.number, run.pathId, run.pass, run.state])).toEqual([
      ['loop', 1, null, null, 'waiting'],
      ['work', 1, 'p1', 1, 'done'],
      ['work', 2, 'p2', 2, 'waitingForEvent'],
    ])
    expect(runStates.get('work')).toBe('waitingForEvent')
    expect(currents).toEqual([{ step: 'work', pathId: 'p2' }])
  })

  // A `repeat` whose passes each take a decision: pass 1 goes to `yes`, pass 2 to `no`.
  const decidedPasses = () =>
    instance({
      state: 'waiting',
      step: 'loop',
      graph: {
        start: 'loop',
        steps: [
          step('loop', 'repeat', [move('done')]),
          step('check', 'decision', [move('yes', 'accept'), move('no', 'reject')], inBlock('loop')),
          step('yes', 'operation', [], inBlock('loop')),
          step('no', 'operation', [], inBlock('loop')),
          step('done', 'end', []),
        ],
      },
      paths: [
        aPath({ id: 'p1', block: 'loop', pass: 1, state: 'completed', step: 'yes' }),
        aPath({ id: 'p2', block: 'loop', pass: 2, state: 'completed', step: 'no' }),
      ],
      path: [
        row('loop', 0, { output: { state: 'waiting', totalPasses: '2' } }),
        row('check', 1, { pathId: 'p1', pass: 1, decision: 'accept' }),
        row('yes', 3, { pathId: 'p1', pass: 1 }),
        row('check', 5, { pathId: 'p2', pass: 2, decision: 'reject' }),
        row('no', 7, { pathId: 'p2', pass: 2 }),
      ],
    })

  it("works out the transitions taken over one pass's runs and drops those of another pass", () => {
    const detail = decidedPasses()
    const { runs, taken } = stepRuns(detail)

    expect([...taken].sort()).toEqual([transitionId('check', 0), transitionId('check', 1)])
    expect([
      ...takenForRuns(
        detail,
        runs.filter((run) => run.pathId === 'p1'),
      ),
    ]).toEqual([transitionId('check', 0)])
    expect([
      ...takenForRuns(
        detail,
        runs.filter((run) => run.pathId === 'p2'),
      ),
    ]).toEqual([transitionId('check', 1)])
  })

  it('gives the passes of a block in order, and the words of a pass and of its choice', () => {
    const detail = decidedPasses()
    const { runs } = stepRuns(detail)
    const t = (key: string) => (platformEnglish as Record<string, string>)[key] ?? key
    const passes = passesOf(detail, 'loop', runs[0])

    expect(passes.map((path) => path.id)).toEqual(['p1', 'p2'])
    expect(passesOf(detail, 'loop', runs[1])).toEqual([])
    expect(pathName(t, passes[0]!)).toBe('Pass 1')
    expect(pathOptionText(t, { ...passes[1]!, state: 'failed' })).toBe('Pass 2 (Failed)')
    expect(pathName(t, aPath({ id: 'b', block: 'review', branch: 'legal', state: 'waiting', step: 's' }))).toBe('legal')
  })

  it("reads a repeat's total from the last row that records it, as a number or as the text the record reader keeps", () => {
    const totalOf = (...outputs: unknown[]) =>
      totalPasses(
        stepRuns(
          instance({
            state: 'waiting',
            step: 'approve',
            path: outputs.map((output, index) => row('approve', index, { output })),
          }),
        ).runs[0],
      )

    expect(totalOf({ state: 'waiting', totalPasses: '5' })).toBe(5)
    expect(totalOf({ state: 'waiting', totalPasses: 0 })).toBe(0)
    expect(totalOf({ totalPasses: '3' }, { next: 'x' })).toBe(3)
    expect(totalOf({ state: 'waiting', totalPasses: null })).toBeNull()
    expect(totalOf({ state: 'waiting' })).toBeNull()
    expect(totalOf(null)).toBeNull()
    expect(totalPasses(undefined)).toBeNull()
  })

  describe('the pass progress of a repeat', () => {
    const t = (key: string) => (platformEnglish as Record<string, string>)[key] ?? key
    const progress = (
      output: unknown,
      states: string[],
      state: InstanceDetail['state'] = 'waiting',
    ): string | undefined => {
      const paths = states.map((passState, index) =>
        aPath({ id: `p${index + 1}`, block: 'loop', pass: index + 1, state: passState, step: 'work' }),
      )
      const { runs } = stepRuns(
        instance({
          state,
          step: 'loop',
          graph: { start: 'loop', steps: [step('loop', 'repeat', [move('done')]), step('done', 'end', [])] },
          paths,
          path: [row('loop', 0, { output })],
        }),
      )
      return repeatProgress(t, runs[0], paths)
    }

    it('shows a total only where the repeat recorded one', () => {
      expect(progress({ totalPasses: '5' }, ['completed', 'completed', 'running'])).toBe('2 of 5 done, 1 active')
      expect(progress({ totalPasses: '5' }, ['completed'], 'completed')).toBe('1 of 5 done')
      expect(progress({ totalPasses: '0' }, [])).toBe('0 passes')
    })

    it('never implies a total for a repeat without one', () => {
      expect(progress({ state: 'waiting' }, ['completed', 'completed', 'running'])).toBe('2 done, 1 active')
      expect(progress({ state: 'waiting' }, ['completed', 'completed'])).toBe('2 done')
      expect(progress({ state: 'waiting' }, ['completed', 'completed', 'completed'], 'completed')).toBe('3 passes done')
      expect(progress({ state: 'waiting' }, ['completed'], 'completed')).toBe('1 pass done')
      expect(progress({ state: 'waiting' }, [])).toBe('0 passes')
    })

    it('counts a failed or cancelled pass as neither done nor active, and has no note for a block never reached', () => {
      expect(progress({ totalPasses: '3' }, ['completed', 'failed', 'cancelled'])).toBe('1 of 3 done')
      expect(repeatProgress(t, undefined, [])).toBeUndefined()
    })
  })

  it('gives a path that is at a step with no row an open run of its own', () => {
    const { runs } = stepRuns(inParallel({ path: [row('review', 0)] }))

    expect(runs.map((run) => [run.step, run.pathId, run.state, run.startedAt])).toEqual([
      ['review', null, 'waiting', '2026-10-10T02:05:00Z'],
      ['legalCheck', 'p1', 'waitingForPerson', null],
      ['financeApprove', 'p2', 'waitingForPerson', null],
    ])
  })

  it('gives the tasks and calls of a run only those of its own path', () => {
    const detail = inParallel({
      tasks: [
        { ...task('legalCheck', 1), pathId: 'p1' },
        { ...task('legalCheck', 1), id: 'other', pathId: 'p2' },
      ],
    })
    const { runs } = stepRuns(detail)

    expect(runParts(detail, runs, runs[1]!).tasks.map((item) => item.id)).toEqual(['task-legalCheck-1'])
  })

  const looping = (patch: Partial<InstanceDetail> = {}) =>
    instance({
      state: 'completed',
      step: 'done',
      path: [row('register', 0), row('approve', 2), row('register', 4), row('done', 6)],
      ...patch,
    })

  it('gives each run of a step that looped its own tasks, calls and sub-processes, by the time they began', () => {
    const detail = looping({
      tasks: [task('approve', 2)],
      calls: [call('register', 0), call('register', 4)],
      subProcesses: [
        {
          id: 'c1',
          process: 'Child',
          processTitleKey: 'child.title',
          step: 'register',
          state: 'completed',
          createdAt: '2026-10-10T02:05:04Z',
          endedAt: null,
        },
      ],
    })
    const { runs } = stepRuns(detail)

    expect(runParts(detail, runs, runs[0]!).calls.map((item) => item.id)).toEqual(['call-register-0'])
    expect(runParts(detail, runs, runs[2]!).calls.map((item) => item.id)).toEqual(['call-register-4'])
    expect(runParts(detail, runs, runs[0]!).subProcesses).toEqual([])
    expect(runParts(detail, runs, runs[2]!).subProcesses.map((item) => item.id)).toEqual(['c1'])
    expect(runParts(detail, runs, runs[1]!).tasks.map((item) => item.id)).toEqual(['task-approve-2'])
    expect(runParts(detail, runs, runs[1]!).calls).toEqual([])
  })

  it("gives a call with no attempts to its step's last run", () => {
    const detail = looping({ calls: [call('register', null)] })
    const { runs } = stepRuns(detail)

    expect(runParts(detail, runs, runs[0]!).calls).toEqual([])
    expect(runParts(detail, runs, runs[2]!).calls).toHaveLength(1)
  })

  it('words the problem of the last row of a run, and of the last failed attempt when no row has one', () => {
    const failed = looping({
      state: 'failed',
      step: 'register',
      path: [row('register', 0, { problem: { code: 'refused', values: {} }, error: 'x' })],
    })
    const { runs } = stepRuns(failed)
    expect(runProblem(t, 'en', failed, runs, runs[0]!)).toBe('The outside system refused the call.')

    const viaCall = looping({
      state: 'failed',
      step: 'register',
      path: [row('register', 0)],
      calls: [call('register', 0, 'failed')],
    })
    const viaRuns = stepRuns(viaCall).runs
    expect(runProblem(t, 'en', viaCall, viaRuns, viaRuns[0]!)).toBe('refused by ERP')

    const none = looping({ path: [row('register', 0), row('done', 2)] })
    const noneRuns = stepRuns(none).runs
    expect(runProblem(t, 'en', none, noneRuns, noneRuns[0]!)).toBeNull()
  })

  it("gives the transition a run took to its next step, by the run's decision", () => {
    const detail = instance({
      graph: {
        start: 'check',
        steps: [step('check', 'decision', [move('done', '0'), move('done', 'otherwise')]), step('done', 'end', [])],
      },
      path: [row('check', 0, { decision: 'otherwise' }), row('done', 2)],
    })
    const { runs } = stepRuns(detail)

    expect(takenTransition(detail, runs[0]!, 'done')?.on).toBe('otherwise')
    expect(takenTransition(detail, runs[0]!, 'nowhere')).toBeUndefined()
  })

  it('takes the error path of the kind its history output names, even when another is listed first', () => {
    const detail = instance({
      graph: {
        start: 'call',
        steps: [
          step('call', 'operation', [move('notify', 'error:any'), move('notify', 'error:record'), move('done', null)]),
          step('notify', 'operation', [move('done')]),
          step('done', 'end', []),
        ],
      },
      path: [row('call', 0, { error: 'x', output: { error: 'record', next: 'notify' } }), row('notify', 2)],
    })
    const { runs, taken } = stepRuns(detail)

    expect(takenTransition(detail, runs[0]!, 'notify')?.on).toBe('error:record')
    expect([...taken]).toContain('call|1')
    expect([...taken]).not.toContain('call|0')
  })

  it('takes the error:any path to the same step when no path names the output kind', () => {
    const detail = instance({
      graph: {
        start: 'call',
        steps: [
          step('call', 'operation', [move('notify', null), move('notify', 'error:any'), move('done', null)]),
          step('notify', 'operation', [move('done')]),
          step('done', 'end', []),
        ],
      },
      path: [row('call', 0, { error: 'x', output: { error: 'record', next: 'notify' } }), row('notify', 2)],
    })
    const { runs } = stepRuns(detail)

    expect(takenTransition(detail, runs[0]!, 'notify')?.on).toBe('error:any')
  })
})

describe('deadLetterActions', () => {
  const item = (commands: string[]): DeadLetterItem => ({
    id: 'd1',
    kind: 'event',
    eventId: null,
    triggerId: null,
    processInstanceId: null,
    emailId: null,
    webhookId: null,
    occurrenceAt: null,
    attempts: 1,
    lastError: 'boom',
    state: 'open',
    reason: null,
    settledBy: null,
    createdAt: '2026-01-01T00:00:00Z',
    settledAt: null,
    commands,
  })

  it('gives Redeliver and Discard a meaning and no icon', () => {
    const actions = deadLetterActions(item(['redeliver', 'discard']), vi.fn(), 'inspector')

    expect(actions.map((action) => action.key)).toEqual(['redeliver', 'discard'])
    expect(actions.map((action) => action.meaning)).toEqual(['redeliver', 'remove'])
    for (const action of actions) {
      expect(action).not.toHaveProperty('icon')
    }
    expect(actions[0].attributes).toEqual({ 'data-testid': 'inspector-dead-letter-redeliver-d1' })
  })

  it('reports the command of the action that is clicked', () => {
    const onCommand = vi.fn()
    deadLetterActions(item(['redeliver', 'discard']), onCommand, 'console')[1].onClick?.()

    expect(onCommand).toHaveBeenCalledWith('discard')
  })

  it('keeps only the commands the item lists', () => {
    const actions = deadLetterActions(item(['discard']), vi.fn(), 'console')

    expect(actions.map((action) => action.key)).toEqual(['discard'])
  })
})

describe('the step problem codes', () => {
  // Vitest runs from the web folder, as `npm test --prefix web` does.
  const root = join(process.cwd(), '..')

  // The codes of the Problem codes list in step errors, see docs/reference/process-inspection.md#step-errors-in-inspection.
  const documentedCodes = () => {
    const doc = readFileSync(join(root, 'docs/reference/process-inspection.md'), 'utf8')
    const start = doc.indexOf('**Problem codes.**')
    const end = doc.indexOf('\n### ', start + 1)
    const section = doc.slice(start, end === -1 ? undefined : end)
    return [...section.matchAll(/^- `([A-Za-z]+)`:/gm)].map((match) => match[1])
  }

  // The codes that StepProblem builds, such as `new("timeout", wait.TotalSeconds)`.
  const engineCodes = () =>
    [
      ...readFileSync(join(root, 'src/Axis.Processes/Instances/StepProblem.cs'), 'utf8').matchAll(
        /new\("([A-Za-z]+)"/g,
      ),
    ].map((match) => match[1])

  it('words the limit code through shell.stepProblem.limit, not the stored text', () => {
    const t = (key: string) => (key === 'shell.stepProblem.limit' ? 'limit text' : key)

    expect(problemText(t, 'en', { code: 'limit', values: {} }, 'stored')).toBe('limit text')
  })

  it('lists the same codes in the doc, in StepProblem and in the SPA', () => {
    const documented = documentedCodes()
    expect(documented.length).toBeGreaterThan(0)

    const lacking = (from: readonly string[], side: readonly string[]) => from.filter((code) => !side.includes(code))
    expect({
      notInDocFromEngine: lacking(engineCodes(), documented),
      notInDocFromSpa: lacking(stepProblems, documented),
      notInEngine: lacking(documented, engineCodes()),
      notInSpa: lacking(documented, stepProblems),
    }).toEqual({ notInDocFromEngine: [], notInDocFromSpa: [], notInEngine: [], notInSpa: [] })
  })
})

describe('fetchInstance', () => {
  it('gives the passes, the revisions and the completion count back as numbers, and keeps null', async () => {
    const detail = {
      id: 'i',
      releaseNumber: 3,
      graph: {
        start: 'review',
        steps: [
          { name: 'review', type: 'parallel', completion: { rule: 'count', count: 2 }, transitions: [] },
          { name: 'done', type: 'end', transitions: [] },
        ],
      },
      path: [
        { step: 'review', pathId: null, pass: null },
        { step: 'work', pathId: 'p1', pass: 4 },
      ],
      paths: [{ id: 'p1', parentPathId: null, block: 'loop', branch: null, pass: 4, revision: 7 }],
      tasks: [{ id: 't', pathId: 'p1', pass: 4 }],
      calls: [{ id: 'c', pathId: 'p1', pass: 4, attempts: [] }],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(detail))),
    )

    const result = await fetchInstance('/api/apps/A/processes/P/instances', 'i')

    expect(result).toMatchObject({
      graph: { steps: [{ completion: { rule: 'count', count: 2 } }, { name: 'done' }] },
      path: [{ pass: null }, { pass: 4 }],
      paths: [{ pass: 4, revision: 7 }],
      tasks: [{ pass: 4 }],
      calls: [{ pass: 4 }],
    })
    vi.unstubAllGlobals()
  })
})
