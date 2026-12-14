import { describe, expect, it } from 'vitest'
import type {
  AuthoringPlan,
  AuthoringRequest,
  AuthoringRequestChecks,
  AuthoringRequestLink,
  AuthoringRequestReviewChecks,
  AuthoringRequestState,
  AuthoringRequestStep,
  StudioDiagnostic,
  StudioScenarioResult,
} from '../platform/studio'
import {
  canDrop,
  openQuestions,
  partsDone,
  planChanges,
  proposedParts,
  requestFeed,
  requestHistory,
  requestResult,
  requestTitle,
  stoppedAt,
} from './studioAuthoringRequest'

const error: StudioDiagnostic = {
  code: 'AXIS-E101',
  severity: 'error',
  message: 'The field has no type.',
  file: 'entities/cost-centre.json',
  path: '/fields/0',
  resourceId: null,
}

const warning: StudioDiagnostic = { ...error, code: 'AXIS-W201', severity: 'warning' }

const passedScenario: StudioScenarioResult = {
  name: 'ApprovalBelowThreshold',
  resourceId: 'r1',
  file: 'scenarios/approval.json',
  outcome: 'passed',
  durationMs: 10,
  step: null,
  path: null,
  message: null,
}

const failedScenario: StudioScenarioResult = { ...passedScenario, name: 'FinanceApproval', outcome: 'failed' }

const compiled = { outcome: 'passed' as const, diagnostics: [] }

/** Checks of a compile that passed, with its scenarios as given. */
function checksWith(scenarios: Partial<AuthoringRequestChecks['scenarios']> = {}): AuthoringRequestChecks {
  return {
    compile: compiled,
    packages: { outcome: 'notRun', items: [] },
    scenarios: { outcome: 'passed', request: null, diagnostics: [], items: [passedScenario], ...scenarios },
  }
}

/** A step, passed by default, with no checks. */
function step(overrides: Partial<AuthoringRequestStep>): AuthoringRequestStep {
  return {
    kind: 'work',
    summary: null,
    outcome: 'passed',
    tokens: 0,
    startedAt: '2026-11-18T09:00:00Z',
    finishedAt: '2026-11-18T09:01:00Z',
    checks: null,
    resource: null,
    ...overrides,
  }
}

/** A check step with the checks given, passed when its compile and scenarios passed. */
function check(checks: AuthoringRequestChecks, outcome = 'passed'): AuthoringRequestStep {
  return step({ kind: 'check', outcome, checks })
}

/** A `review` step with the review's shape: a `findings` review has one blocking finding, and `summary` is its summary. */
function review(outcome: 'passed' | 'findings', summary = 'The draft does the request.'): AuthoringRequestStep {
  const findings =
    outcome === 'findings'
      ? [{ severity: 'blocking' as const, text: 'The scenario is missing.', file: null, path: null }]
      : []
  return step({
    kind: 'review',
    outcome,
    checks: { review: { outcome, summary, findings, criteria: [], checklist: [], open: [] } },
  })
}

function requestOf(overrides: Partial<AuthoringRequest>): AuthoringRequest {
  return {
    id: 'r1',
    application: 'PurchaseRequests',
    author: 'u1',
    authorName: 'Linh Nguyen',
    text: 'Add a cost centre.',
    title: null,
    state: 'ready',
    plan: {
      summary: 'Add a cost centre.',
      questions: [],
      changes: [],
      decisions: [],
      risks: [],
      checks: [],
      checklist: [],
      details: [],
    },
    round: 0,
    tokens: 0,
    autoAccept: false,
    sentAt: '2026-11-18T09:00:00Z',
    approvedAt: null,
    finishedAt: null,
    draft: null,
    app: { client: 'studio', name: null },
    steps: [],
    ...overrides,
  }
}

describe('requestTitle', () => {
  it("is the title AI gave the request, or else the first sentence of the request's words", () => {
    expect(requestTitle(requestOf({ title: 'Add a cost centre', text: 'Please add a cost centre. Thanks.' }))).toBe(
      'Add a cost centre',
    )
    expect(requestTitle(requestOf({ title: null, text: 'Please add a cost centre. Thanks.' }))).toBe(
      'Please add a cost centre.',
    )
  })
})

describe('requestResult', () => {
  it('shows a passed check with all scenarios passing, and a review that was not run for the author', () => {
    const result = requestResult(requestOf({ steps: [step({ kind: 'plan' }), check(checksWith())] }), true)

    expect(result.checks).toMatchObject({
      passed: true,
      summaryKey: 'shell.studio.aiRequest.checks.allPass',
      values: {},
    })
    expect(result.review).toEqual({
      verdict: 'notReviewed',
      tone: 'muted',
      summaryKey: 'shell.studio.aiRequest.review.notReviewedAuthor',
      summary: null,
    })
    expect(result.failureKey).toBeNull()
  })

  it('tells anyone else that no second AI reviewed a change that was not reviewed', () => {
    const result = requestResult(requestOf({ steps: [check(checksWith())] }), false)

    expect(result.review?.summaryKey).toBe('shell.studio.aiRequest.review.notReviewedOther')
  })

  it('shows a passed review with no summary', () => {
    const result = requestResult(requestOf({ steps: [check(checksWith()), review('passed')] }), true)

    expect(result.review).toEqual({ verdict: 'passed', tone: 'success', summaryKey: null, summary: null })
  })

  it('counts the scenarios that pass, leaving the skipped ones out', () => {
    const skipped = { name: 'Relaxed', file: 'scenarios/relaxed.json', outcome: 'skipped' as const, point: 'x' }
    const checks = checksWith({ outcome: 'failed', items: [passedScenario, failedScenario, skipped] })
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true)

    expect(result.checks).toMatchObject({
      passed: false,
      summaryKey: 'shell.studio.aiRequest.checks.somePass',
      values: { passed: 1, total: 2 },
    })
  })

  it('says that the one scenario fails, rather than counting none of one', () => {
    const checks = checksWith({ outcome: 'failed', items: [failedScenario] })
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true)

    expect(result.checks).toMatchObject({ passed: false, summaryKey: 'shell.studio.aiRequest.checks.scenarioFails' })
  })

  it('says that a run failed with no failing scenario, rather than that all pass', () => {
    const checks = checksWith({ outcome: 'failed', items: [] })
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true)

    expect(result.checks?.summaryKey).toBe('shell.studio.aiRequest.checks.runFailed')
  })

  it('counts only the errors of a compile that does not compile', () => {
    const checks: AuthoringRequestChecks = {
      compile: { outcome: 'failed', diagnostics: [error, error, warning] },
      packages: { outcome: 'notRun', items: [] },
      scenarios: { outcome: 'notRun', request: null, diagnostics: [], items: [] },
    }
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true)

    expect(result.checks).toMatchObject({
      passed: false,
      summaryKey: 'shell.studio.aiRequest.checks.compile',
      values: { count: 2 },
    })
    expect(result.review).toBeNull()
  })

  it('uses the one-problem text for a compile with one error', () => {
    const checks: AuthoringRequestChecks = {
      compile: { outcome: 'failed', diagnostics: [error] },
      packages: { outcome: 'notRun', items: [] },
      scenarios: { outcome: 'notRun', request: null, diagnostics: [], items: [] },
    }
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true)

    expect(result.checks?.summaryKey).toBe('shell.studio.aiRequest.checks.compileOne')
  })

  it('says that the package tests fail when they do', () => {
    const checks = checksWith()
    checks.packages = { outcome: 'failed', items: [] }
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true)

    expect(result.checks?.summaryKey).toBe('shell.studio.aiRequest.checks.packages')
  })

  it('reads the checks of the newest check and the review after it, not an older round', () => {
    const steps = [
      check(checksWith({ outcome: 'failed', items: [failedScenario] }), 'failed'),
      review('findings', 'Old finding.'),
      check(checksWith()),
    ]
    const result = requestResult(requestOf({ steps }), true)

    expect(result.checks?.passed).toBe(true)
    expect(result.review).toEqual({
      verdict: 'notReviewed',
      tone: 'muted',
      summaryKey: 'shell.studio.aiRequest.review.notReviewedAuthor',
      summary: null,
    })
  })

  it('shows a review with findings as changes requested, with the summary of the review', () => {
    const steps = [check(checksWith()), review('findings', 'The draft leaves out the cost centre.')]
    const result = requestResult(requestOf({ state: 'failed', steps: [...steps] }), true)

    expect(result.review).toEqual({
      verdict: 'findings',
      tone: 'attention',
      summaryKey: null,
      summary: 'The draft leaves out the cost centre.',
    })
  })

  it('shows no summary for a review with findings that an older agent stored as text', () => {
    const old = step({
      kind: 'review',
      outcome: 'findings',
      // The shape an older agent stored, which the type no longer has.
      checks: { review: { outcome: 'findings', findings: 'Fix it.' } } as unknown as AuthoringRequestReviewChecks,
    })
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checksWith()), old] }), true)

    expect(result.review).toEqual({ verdict: 'findings', tone: 'attention', summaryKey: null, summary: null })
  })

  it('gives a failed request whose last check did not run no review', () => {
    const result = requestResult(
      requestOf({ state: 'failed', steps: [check(checksWith()), step({ kind: 'fix', outcome: 'unfinished' })] }),
      true,
    )

    expect(result.review).toBeNull()
  })

  it('names why a failed request failed by its newest step with an outcome', () => {
    const checks = checksWith({ outcome: 'failed', items: [failedScenario] })
    const cases: [AuthoringRequestStep[], string][] = [
      [[check(checks, 'failed')], 'shell.studio.aiRequest.failure.checks'],
      [[check(checksWith()), review('findings', 'Fix it.')], 'shell.studio.aiRequest.failure.review'],
      [[step({ kind: 'work', outcome: 'overBudget' })], 'shell.studio.aiRequest.failure.overBudget'],
      [[step({ kind: 'work', outcome: 'timedOut' })], 'shell.studio.aiRequest.failure.timedOut'],
      [[step({ kind: 'work', outcome: 'tokenEnded' })], 'shell.studio.aiRequest.failure.tokenEnded'],
      [[step({ kind: 'plan', outcome: 'noPlan' })], 'shell.studio.aiRequest.failure.noPlan'],
      [[step({ kind: 'accept', outcome: 'notAccepted' })], 'shell.studio.aiRequest.failure.notAccepted'],
      [[step({ kind: 'fix', outcome: 'interrupted' })], 'shell.studio.aiRequest.failure.unfinished'],
      [[], 'shell.studio.aiRequest.failure.unfinished'],
    ]
    for (const [steps, failureKey] of cases) {
      expect(requestResult(requestOf({ state: 'failed', steps }), true).failureKey).toBe(failureKey)
    }
  })

  it('shows no reason and no review for a request that has not ended', () => {
    const result = requestResult(requestOf({ state: 'working', steps: [check(checksWith())] }), true)

    expect(result.failureKey).toBeNull()
    expect(result.review).toBeNull()
  })

  it('shows no checks for an accepted request without a check, and the review as not reviewed', () => {
    const result = requestResult(requestOf({ state: 'accepted', steps: [] }), true)

    expect(result.checks).toBeNull()
    expect(result.review?.verdict).toBe('notReviewed')
  })

  it('reads a request with no steps as having no checks', () => {
    const result = requestResult(requestOf({ steps: undefined }), true)

    expect(result.checks).toBeNull()
  })
})

describe('requestFeed', () => {
  const approvedAt = '2026-11-18T09:05:00Z'
  const withChecks = [check(checksWith())]

  it.each([
    ['writing the plan', { state: 'planning', plan: null }, [{ key: 'plan' }]],
    ['a plan that waits', { state: 'awaitingApproval' }, [{ key: 'plan' }]],
    [
      'a plan that is approved and a draft that is changed',
      { state: 'working', approvedAt },
      [{ key: 'plan' }, { key: 'work' }],
    ],
    ['a fix', { state: 'fixing', approvedAt }, [{ key: 'plan' }, { key: 'work' }]],
    ['a draft that is checked', { state: 'checking', approvedAt }, [{ key: 'plan' }, { key: 'work' }]],
    ['a draft that is reviewed', { state: 'reviewing', approvedAt }, [{ key: 'plan' }, { key: 'work' }]],
    [
      'a ready request',
      { state: 'ready', approvedAt, steps: withChecks },
      [{ key: 'plan' }, { key: 'work' }, { key: 'result' }],
    ],
    ['a ready request with no checks', { state: 'ready', approvedAt }, [{ key: 'plan' }, { key: 'work' }]],
    ['an accepted request', { state: 'accepted', approvedAt }, [{ key: 'plan' }, { key: 'work' }, { key: 'result' }]],
    [
      'a request that failed after its checks',
      { state: 'failed', approvedAt, steps: withChecks },
      [{ key: 'plan' }, { key: 'work' }, { key: 'result' }],
    ],
    ['a request that failed before its plan was approved', { state: 'failed', plan: null }, [{ key: 'plan' }]],
    ['a request dropped before approval', { state: 'dropped' }, [{ key: 'plan' }]],
    ['a request dropped after approval', { state: 'dropped', approvedAt }, [{ key: 'plan' }, { key: 'work' }]],
    ['a request dropped while AI wrote the plan', { state: 'dropped', plan: null }, []],
    ['a request that ends in no change after its approval', { state: 'noChange', approvedAt }, [{ key: 'plan' }]],
  ] as const)('lists the parts of %s, with no mark and no part for the drop', (_, overrides, expected) => {
    expect(requestFeed(requestOf(overrides as Partial<AuthoringRequest>))).toEqual(expected)
  })

  describe('a split request', () => {
    const parts: AuthoringRequestLink[] = [
      { id: 'p1', title: 'Suppliers', state: 'accepted' },
      { id: 'p2', title: 'A supplier field', state: 'working' },
    ]

    it.each([
      ['working', { state: 'working' }],
      ['accepted', { state: 'accepted', steps: withChecks }],
      ['ended in no change', { state: 'noChange' }],
      ['dropped', { state: 'dropped' }],
    ] as const)('shows Parts in place of Work and no Result for a split request that is %s', (_, overrides) => {
      const feed = requestFeed(requestOf({ ...overrides, approvedAt, parts }))

      expect(feed).toEqual([{ key: 'plan' }, { key: 'parts' }])
    })

    it('shows no Parts for a request that is not split, and Work in its place', () => {
      expect(requestFeed(requestOf({ state: 'working', approvedAt }))).toEqual([{ key: 'plan' }, { key: 'work' }])
    })
  })

  it('puts one Change of plan part for each comment that asked for another plan, oldest first, before the plan', () => {
    const steps = [
      step({ kind: 'planChange', summary: 'Add the cost centre.' }),
      step({ kind: 'plan', summary: 'A plan.' }),
      step({ kind: 'planChange', summary: 'Also add it to the form.' }),
    ]

    expect(requestFeed(requestOf({ state: 'awaitingApproval', steps }))).toEqual([
      { key: 'changeOfPlan', comment: 'Add the cost centre.' },
      { key: 'changeOfPlan', comment: 'Also add it to the form.' },
      { key: 'plan' },
    ])
  })
})

describe('openQuestions', () => {
  const approvedAt = '2026-11-18T09:05:00Z'
  const questions = [{ question: 'Which list?', options: ['A', 'B'], recommended: 2 }]
  const questionStep = (summary: string) => step({ kind: 'question', outcome: null, summary })
  const answerStep = () => step({ kind: 'answer', outcome: null, summary: '{"answers":[{"question":1,"option":1}]}' })
  const waiting = (steps: AuthoringRequestStep[]) => requestOf({ state: 'awaitingApproval', approvedAt, steps })

  it('gives the questions of the newest question step while no answer follows it', () => {
    expect(openQuestions(waiting([questionStep(JSON.stringify(questions))]))).toEqual(questions)
  })

  it('gives the questions of a newer question after an answer that closed an older one', () => {
    const newer = [{ question: 'Which year?', options: ['2025', '2026'], recommended: 1 }]
    const steps = [questionStep(JSON.stringify(questions)), answerStep(), questionStep(JSON.stringify(newer))]

    expect(openQuestions(waiting(steps))).toEqual(newer)
  })

  it('gives no questions once an answer step follows the question', () => {
    const steps = [questionStep(JSON.stringify(questions)), answerStep()]

    expect(openQuestions(waiting(steps))).toBeNull()
  })

  it('gives no questions for a request that is not awaiting approval after its approval', () => {
    const steps = [questionStep(JSON.stringify(questions))]

    expect(openQuestions(requestOf({ state: 'working', approvedAt, steps }))).toBeNull()
    expect(openQuestions(requestOf({ state: 'awaitingApproval', approvedAt: null, steps }))).toBeNull()
  })

  it.each([
    ['a summary that is not JSON', 'Which list?'],
    ['a summary that is an object and not a list', JSON.stringify({ question: 'Which list?' })],
    ['an empty list', '[]'],
    ['a question with no options list', JSON.stringify([{ question: 'Which list?', recommended: 1 }])],
  ])('gives no questions for %s', (_, summary) => {
    expect(openQuestions(waiting([questionStep(summary)]))).toBeNull()
  })

  it('gives no questions for a request with no steps', () => {
    expect(openQuestions(waiting([]))).toBeNull()
  })
})

describe('the History of a question and an answer', () => {
  it('words a question as AI asking the author, and an answer as the author answering, with no result', () => {
    const rows = requestHistory(
      requestOf({
        steps: [
          step({ kind: 'question', outcome: null, summary: '[]' }),
          step({ kind: 'answer', outcome: null, summary: '{}' }),
        ],
      }),
    )

    expect(rows.map((row) => row.step?.key)).toEqual([
      'shell.studio.aiRequest.history.step.answer',
      'shell.studio.aiRequest.history.step.question',
    ])
    expect(rows.map((row) => row.result)).toEqual([null, null])
  })
})

describe('stoppedAt', () => {
  it('names the plan for a request that failed before its plan was approved, and the work after it', () => {
    expect(stoppedAt(requestOf({ state: 'failed', approvedAt: null }))).toBe('plan')
    expect(stoppedAt(requestOf({ state: 'failed', approvedAt: '2026-11-18T09:05:00Z' }))).toBe('work')
  })

  it('names no part for a request that did not fail', () => {
    expect(stoppedAt(requestOf({ state: 'ready' }))).toBeNull()
    expect(stoppedAt(requestOf({ state: 'dropped' }))).toBeNull()
  })
})

describe('planChanges', () => {
  it('gives the comment of each planChange step in order, and no other summary', () => {
    const steps = [
      step({ kind: 'planChange', summary: 'Add the cost centre.' }),
      step({ kind: 'plan', summary: 'A plan.' }),
      step({ kind: 'planChange', summary: 'Also add it to the form.' }),
      step({ kind: 'planChange', summary: null }),
    ]

    expect(planChanges(requestOf({ steps }))).toEqual(['Add the cost centre.', 'Also add it to the form.'])
    expect(planChanges(requestOf({ steps: undefined }))).toEqual([])
  })
})

describe('requestHistory', () => {
  it('lists the steps newest first, each keyed by its position from the oldest', () => {
    const steps = [
      step({ kind: 'plan', startedAt: '2026-11-18T09:00:00Z', finishedAt: '2026-11-18T09:01:00Z' }),
      step({ kind: 'work', startedAt: '2026-11-18T09:02:00Z', finishedAt: '2026-11-18T09:03:00Z' }),
      step({ kind: 'fix', startedAt: '2026-11-18T09:04:00Z', finishedAt: '2026-11-18T09:05:00Z' }),
    ]

    expect(requestHistory(requestOf({ steps })).map((row) => [row.key, row.startedAt])).toEqual([
      ['2', '2026-11-18T09:04:00Z'],
      ['1', '2026-11-18T09:02:00Z'],
      ['0', '2026-11-18T09:00:00Z'],
    ])
  })

  it('gives a step that has not finished no duration and no result', () => {
    const [row] = requestHistory(requestOf({ steps: [step({ kind: 'work', outcome: null, finishedAt: null })] }))

    expect(row.ms).toBeNull()
    expect(row.result).toBeNull()
    expect(row.step).toEqual({ key: 'shell.studio.aiRequest.history.step.work', values: { comment: '' } })
  })

  it('gives a finished step its duration in milliseconds', () => {
    const [row] = requestHistory(
      requestOf({
        steps: [step({ kind: 'work', startedAt: '2026-11-18T09:00:00Z', finishedAt: '2026-11-18T09:01:30Z' })],
      }),
    )

    expect(row.ms).toBe(90_000)
  })

  it('reads a finished step from its kind and outcome, and a successful work step as saved', () => {
    const [saved, plan] = requestHistory(
      requestOf({ steps: [step({ kind: 'plan', outcome: null }), step({ kind: 'work', outcome: null })] }),
    )

    expect(saved.result).toEqual({ key: 'shell.studio.aiRequest.history.result.saved', values: {} })
    expect(plan.result).toEqual({ key: 'shell.studio.aiRequest.history.result.planWritten', values: {} })
  })

  describe('the writes', () => {
    /** A saved write at a minute past 09:00 that runs a minute, of the tool given. */
    const write = (minute: number, summary = 'write_resource', overrides: Partial<AuthoringRequestStep> = {}) =>
      step({
        kind: 'write',
        summary,
        outcome: 'saved',
        startedAt: `2026-11-18T09:0${minute}:00Z`,
        finishedAt: `2026-11-18T09:0${minute + 1}:00Z`,
        resource: { kind: 'form', id: `r${minute}`, name: `Form${minute}` },
        ...overrides,
      })

    it('folds a run of writes into one group row that holds them newest first, and keeps the other steps beside it', () => {
      const steps = [step({ kind: 'work' }), write(1), write(3), write(5), step({ kind: 'check' })]

      const rows = requestHistory(requestOf({ steps }))

      expect(rows.map((row) => row.key)).toEqual(['4', 'w1', '0'])
      const group = rows[1]
      expect(group.step).toEqual({ key: 'shell.studio.aiRequest.history.step.wroteGroup', values: { count: 3 } })
      expect(group.result).toEqual({ key: 'shell.studio.aiRequest.history.result.saved', values: {} })
      expect(group.startedAt).toBe('2026-11-18T09:01:00Z')
      expect(group.ms).toBe(300_000)
      expect(group.resource).toBeNull()
      expect(group.rows?.map((row) => [row.key, row.resource?.name, row.rows])).toEqual([
        ['w1-3', 'Form5', null],
        ['w1-2', 'Form3', null],
        ['w1-1', 'Form1', null],
      ])
      expect(group.rows?.[0].step).toEqual({
        key: 'shell.studio.aiRequest.history.step.write',
        values: { comment: 'write_resource' },
      })
    })

    it('leaves a single write a plain row with its resource, and reads a delete as a delete', () => {
      const rows = requestHistory(
        requestOf({ steps: [step({ kind: 'work' }), write(1, 'delete_resource'), step({ kind: 'check' })] }),
      )

      expect(rows[1].rows).toBeNull()
      expect(rows[1].resource).toEqual({ kind: 'form', id: 'r1', name: 'Form1' })
      expect(rows[1].step?.key).toBe('shell.studio.aiRequest.history.step.delete')
    })

    it('reads a group with a delete among its writes as changed, and starts a new group after another step', () => {
      const steps = [write(1), write(2, 'delete_resource'), step({ kind: 'check' }), write(4), write(5)]

      const rows = requestHistory(requestOf({ steps }))

      expect(rows.map((row) => [row.key, row.step?.key])).toEqual([
        ['w3', 'shell.studio.aiRequest.history.step.wroteGroup'],
        ['2', 'shell.studio.aiRequest.history.step.check'],
        ['w0', 'shell.studio.aiRequest.history.step.changedGroup'],
      ])
    })

    it('reads the result the writes share, Results differ when they differ, and nothing while one runs', () => {
      const [shared] = requestHistory(requestOf({ steps: [write(1), write(2, 'write_layer', { outcome: 'refused' })] }))
      const [same] = requestHistory(
        requestOf({
          steps: [write(1, 'write_resource', { outcome: 'refused' }), write(2, 'write_layer', { outcome: 'refused' })],
        }),
      )
      const [running] = requestHistory(requestOf({ steps: [write(1), write(2, 'write_layer', { finishedAt: null })] }))

      expect(shared.result).toEqual({ key: 'shell.studio.aiRequest.history.result.differ', values: {} })
      expect(same.result).toEqual({ key: 'shell.studio.aiRequest.history.result.refused', values: {} })
      expect(running.result).toBeNull()
      expect(running.ms).toBeNull()
    })
  })

  it('reads the reason a step stopped by its outcome, and an interrupted step as unfinished', () => {
    const [interrupted, timed] = requestHistory(
      requestOf({
        steps: [step({ kind: 'work', outcome: 'timedOut' }), step({ kind: 'fix', outcome: 'interrupted' })],
      }),
    )

    expect(timed.result).toEqual({ key: 'shell.studio.aiRequest.history.result.timedOut', values: {} })
    expect(interrupted.result).toEqual({ key: 'shell.studio.aiRequest.history.result.unfinished', values: {} })
  })

  it('reads the result of a check from its checks, as the Checks line does', () => {
    const failed = {
      compile: { outcome: 'failed' as const, diagnostics: [error, error] },
      packages: { outcome: 'notRun' as const, items: [] },
      scenarios: { outcome: 'notRun' as const, request: null, diagnostics: [], items: [] },
    }
    const [row] = requestHistory(requestOf({ steps: [check(failed, 'failed')] }))

    expect(row.result).toEqual({ key: 'shell.studio.aiRequest.checks.compile', values: { count: 2 } })
  })

  it('gives a planChange its comment, and no result', () => {
    const [row] = requestHistory(requestOf({ steps: [step({ kind: 'planChange', summary: 'Fewer fields' })] }))

    expect(row.step).toEqual({
      key: 'shell.studio.aiRequest.history.step.planChange',
      values: { comment: 'Fewer fields' },
    })
    expect(row.result).toBeNull()
  })

  it('words a retry step, which has no comment and no result', () => {
    const [row] = requestHistory(requestOf({ steps: [step({ kind: 'retry', summary: null })] }))

    expect(row.step).toEqual({ key: 'shell.studio.aiRequest.history.step.retry', values: { comment: '' } })
    expect(row.result).toBeNull()
  })

  it('gives a step of a kind with no words no step text, so its row shows the dash', () => {
    const [row] = requestHistory(requestOf({ steps: [step({ kind: 'accepted' })] }))

    expect(row.step).toBeNull()
  })

  it('has no rows for a request with no steps', () => {
    expect(requestHistory(requestOf({}))).toEqual([])
  })
})

describe('canDrop', () => {
  it.each([
    ['planning', true],
    ['awaitingApproval', true],
    ['working', true],
    ['checking', true],
    ['reviewing', true],
    ['fixing', true],
    ['ready', true],
    ['failed', true],
    ['blocked', true],
    ['accepted', false],
    ['noChange', false],
    ['dropped', false],
  ] as [AuthoringRequestState, boolean][])('Drop for a %s request with no accept running is %s', (state, drop) => {
    expect(canDrop({ state }, false)).toBe(drop)
  })

  it('refuses Drop for a ready request while its accept runs', () => {
    expect(canDrop({ state: 'ready' }, true)).toBe(false)
  })
})

describe('partsDone', () => {
  const link = (state: AuthoringRequestLink['state']): AuthoringRequestLink => ({ id: state, title: state, state })

  it('counts the parts that are accepted or need no change as done', () => {
    const parts = [link('accepted'), link('noChange'), link('working'), link('blocked'), link('dropped')]

    expect(partsDone({ parts })).toEqual({ done: 2, count: 5 })
  })

  it('counts no part as done while every part runs', () => {
    expect(partsDone({ parts: [link('working'), link('blocked')] })).toEqual({ done: 0, count: 2 })
  })

  it('gives null for a request that is not split', () => {
    expect(partsDone({})).toBeNull()
  })
})

describe('proposedParts', () => {
  const plan: AuthoringPlan = {
    summary: 'Add suppliers.',
    questions: [],
    changes: ['Add a Supplier entity.'],
    decisions: [],
    risks: [],
    checks: [],
    checklist: [],
    details: [],
  }
  const parts = [
    { title: 'Suppliers with their contacts', summary: 'The entity.', needs: [] },
    { title: 'A supplier on each purchase request', summary: 'The field.', needs: [1] },
    { title: 'A weekly report of spend by supplier', summary: 'The report.', needs: [1] },
  ]

  it('gives the parts of a plan with parts and no questions, in order', () => {
    expect(proposedParts({ ...plan, parts })).toEqual(parts)
  })

  it('gives null for a plan with no parts', () => {
    expect(proposedParts(plan)).toBeNull()
  })

  it('gives null for a plan with an empty list of parts', () => {
    expect(proposedParts({ ...plan, parts: [] })).toBeNull()
  })

  it('gives null for a plan with parts and questions, which its author answers first', () => {
    const questions = [{ question: 'Which type?', options: ['Text', 'Number'], recommended: 1 }]
    expect(proposedParts({ ...plan, questions, parts })).toBeNull()
  })

  it('gives null for no plan', () => {
    expect(proposedParts(null)).toBeNull()
  })
})
