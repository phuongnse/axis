import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
  AuthoringPlan,
  AuthoringRequest,
  AuthoringRequestChecks,
  AuthoringRequestLink,
  AuthoringRequestReviewChecks,
  AuthoringRequestState,
  AuthoringRequestStep,
  ReviewFinding,
  ReviewOutcomeEntry,
  StudioDiagnostic,
  StudioScenarioResult,
} from '../platform/studio'
import { tablesIn } from '../test/docTables'
import { text, type TextKey } from '../test/texts'
import {
  canDrop,
  failureKeys,
  hasDetails,
  openBlockingFindings,
  opensAtFirst,
  openQuestions,
  partsDone,
  planChanges,
  proposedParts,
  type ResultGate,
  requestFeed,
  requestHistory,
  requestResult,
  requestTitle,
  stoppedAt,
  unfinishedFailureKey,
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

/** The row of a group with this key, or a failed test when the group has none. */
function rowOf(gates: ResultGate[], key: ResultGate['key']): ResultGate {
  const found = gates.find((gate) => gate.key === key)
  if (found === undefined) {
    throw new Error(`The group has no row '${key}'`)
  }
  return found
}

/** A review step in the review's shape, with the given parts. */
function reviewWith(
  outcome: 'passed' | 'findings',
  shape: Partial<Omit<AuthoringRequestReviewChecks['review'], 'outcome'>> = {},
): AuthoringRequestStep {
  return step({
    kind: 'review',
    outcome,
    checks: {
      review: {
        outcome,
        summary: 'The draft does the request.',
        findings: [],
        criteria: [],
        checklist: [],
        open: [],
        ...shape,
      },
    },
  })
}

/** A ready request whose plan has these acceptance criteria. */
function withCriteria(checks: string[], overrides: Partial<AuthoringRequest> = {}): AuthoringRequest {
  const plan = requestOf({}).plan as AuthoringPlan
  return requestOf({ ...overrides, plan: { ...plan, checks } })
}

const blocking: ReviewFinding = { severity: 'blocking', text: 'The scenario is missing.', file: null, path: null }
const suggestion: ReviewFinding = { severity: 'suggestion', text: 'Name it better.', file: null, path: null }

describe('requestResult', () => {
  const noFiles: { file: string }[] = []
  const packageFile = [{ file: 'packages/finance/index.json' }]

  it('shows Compile and Scenarios of a passed check, and the review as Outcome with its checklist', () => {
    const steps = [step({ kind: 'plan' }), check(checksWith()), reviewWith('passed')]
    const result = requestResult(requestOf({ steps }), true, noFiles)

    expect(result.checkGates.map((gate) => [gate.key, gate.verdict, gate.tone])).toEqual([
      ['compile', 'passed', 'success'],
      ['scenarios', 'passed', 'success'],
    ])
    expect(result.reviewGates.map((gate) => [gate.key, gate.verdict])).toEqual([
      ['outcome', 'passed'],
      ['checklist', 'met'],
    ])
  })

  it('shows Package tests for a package that was tested, with its verdict and its results', () => {
    const packageCheck = { package: 'finance', request: null, status: 'succeeded' as const, diagnostics: [], tests: [] }
    const checks = checksWith()
    const result = requestResult(
      requestOf({ steps: [check({ ...checks, packages: { outcome: 'passed', items: [packageCheck] } })] }),
      true,
      noFiles,
    )

    expect(result.checkGates.map((gate) => gate.key)).toEqual(['compile', 'packages', 'scenarios'])
    expect(rowOf(result.checkGates, 'packages')).toMatchObject({
      verdict: 'passed',
      tone: 'success',
      items: [packageCheck],
    })
  })

  it('shows Package tests for a diff that changes a package, even when no check ran', () => {
    const result = requestResult(requestOf({ state: 'failed', steps: [] }), true, packageFile)

    expect(result.checkGates.map((gate) => gate.key)).toEqual(['compile', 'packages', 'scenarios'])
    expect(rowOf(result.checkGates, 'packages')).toMatchObject({ verdict: 'notRun', items: [] })
    expect(hasDetails(rowOf(result.checkGates, 'packages'))).toBe(false)
  })

  it('shows no Package tests for a diff that changes no package and no package was tested', () => {
    const result = requestResult(requestOf({ steps: [check(checksWith())] }), true, [{ file: 'entities/a.json' }])

    expect(result.checkGates.map((gate) => gate.key)).toEqual(['compile', 'scenarios'])
  })

  it('fails Compile with its problems as details, which open at first, and leaves Scenarios not run', () => {
    const checks: AuthoringRequestChecks = {
      compile: { outcome: 'failed', diagnostics: [error, warning] },
      packages: { outcome: 'notRun', items: [] },
      scenarios: { outcome: 'notRun', request: null, diagnostics: [], items: [] },
    }
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checks, 'failed')] }), true, noFiles)
    const compile = rowOf(result.checkGates, 'compile')

    expect(compile).toMatchObject({ verdict: 'failed', tone: 'danger', diagnostics: [error, warning] })
    expect(hasDetails(compile)).toBe(true)
    expect(opensAtFirst(compile)).toBe(true)
    expect(rowOf(result.checkGates, 'scenarios')).toMatchObject({ verdict: 'notRun', tone: 'muted' })
    expect(hasDetails(rowOf(result.checkGates, 'scenarios'))).toBe(false)
  })

  it('reads every check as Not run, with no details, when the request has no check step', () => {
    const result = requestResult(requestOf({ state: 'accepted', steps: [] }), true, noFiles)

    expect(result.checkGates.map((gate) => [gate.key, gate.verdict])).toEqual([
      ['compile', 'notRun'],
      ['scenarios', 'notRun'],
    ])
    expect(result.checkGates.filter((gate) => hasDetails(gate))).toEqual([])
  })

  it('reads the Checks group of the newest check and the Review group after it, not an older round', () => {
    const steps = [
      check(checksWith({ outcome: 'failed', items: [failedScenario] }), 'failed'),
      reviewWith('findings', { findings: [blocking] }),
      check(checksWith()),
    ]
    const result = requestResult(requestOf({ steps }), true, noFiles)

    expect(rowOf(result.checkGates, 'scenarios').verdict).toBe('passed')
    expect(result.reviewGates.map((gate) => gate.key)).toEqual(['outcome', 'checklist'])
    expect(rowOf(result.reviewGates, 'outcome').verdict).toBe('notReviewed')
  })

  it('reads Outcome as To fix, with the findings blocking first and each in its order', () => {
    const findings = [suggestion, blocking, { ...suggestion, text: 'Add a note.' }, { ...blocking, text: 'Two.' }]
    const result = requestResult(
      requestOf({ steps: [check(checksWith()), reviewWith('findings', { findings })] }),
      true,
      noFiles,
    )
    const outcome = rowOf(result.reviewGates, 'outcome')

    expect(outcome).toMatchObject({ verdict: 'toFix', tone: 'attention', summary: 'The draft does the request.' })
    expect(outcome).toMatchObject({ findings: [blocking, { ...blocking, text: 'Two.' }, suggestion, findings[2]] })
    expect(opensAtFirst(outcome)).toBe(true)
  })

  it('reads Outcome as Passed for a passed review, with its suggestions as details', () => {
    const result = requestResult(
      requestOf({ steps: [check(checksWith()), reviewWith('passed', { findings: [suggestion] })] }),
      true,
      noFiles,
    )
    const outcome = rowOf(result.reviewGates, 'outcome')

    expect(outcome).toMatchObject({ verdict: 'passed', tone: 'success', findings: [suggestion] })
    expect(hasDetails(outcome)).toBe(true)
    expect(opensAtFirst(outcome)).toBe(false)
  })

  it('reads Outcome as Not reviewed on a ready request, with the reason of the author or of another reader', () => {
    const steps = [check(checksWith())]
    const asAuthor = rowOf(requestResult(requestOf({ steps }), true, noFiles).reviewGates, 'outcome')
    const asOther = rowOf(requestResult(requestOf({ steps }), false, noFiles).reviewGates, 'outcome')

    expect(asAuthor).toMatchObject({
      verdict: 'notReviewed',
      tone: 'muted',
      reasonKey: 'shell.studio.aiRequest.review.notReviewedAuthor',
    })
    expect(asOther).toMatchObject({ reasonKey: 'shell.studio.aiRequest.review.notReviewedOther' })
    expect(opensAtFirst(asAuthor)).toBe(true)
  })

  it('reads Outcome as Not run on a failed request whose review did not run, with no details', () => {
    const steps = [check(checksWith()), step({ kind: 'fix', outcome: 'unfinished' })]
    const result = requestResult(requestOf({ state: 'failed', steps }), true, noFiles)
    const outcome = rowOf(result.reviewGates, 'outcome')

    expect(outcome).toMatchObject({ verdict: 'notRun', tone: 'muted', reasonKey: null })
    expect(hasDetails(outcome)).toBe(false)
    expect(rowOf(result.reviewGates, 'checklist').verdict).toBe('notRun')
  })

  it('shows no findings of an older review that stored its findings as text', () => {
    const old = step({
      kind: 'review',
      outcome: 'findings',
      // The shape an older agent stored, which the type no longer has.
      checks: { review: { outcome: 'findings', findings: 'Fix it.' } } as unknown as AuthoringRequestReviewChecks,
    })
    const result = requestResult(requestOf({ state: 'failed', steps: [check(checksWith()), old] }), true, noFiles)

    expect(rowOf(result.reviewGates, 'outcome')).toMatchObject({ verdict: 'toFix', summary: null, findings: [] })
  })

  it('shows Acceptance criteria only when the plan has some', () => {
    const without = requestResult(requestOf({ steps: [check(checksWith()), reviewWith('passed')] }), true, noFiles)
    const withSome = requestResult(
      withCriteria(['Totals match.'], { steps: [check(checksWith()), reviewWith('passed')] }),
      true,
      noFiles,
    )

    expect(without.reviewGates.map((gate) => gate.key)).toEqual(['outcome', 'checklist'])
    expect(withSome.reviewGates.map((gate) => gate.key)).toEqual(['outcome', 'criteria', 'checklist'])
  })

  it('reads criteria as Not met, with only the entries not met or skipped kept', () => {
    const criteria: ReviewOutcomeEntry[] = [
      { check: 'Totals match.', outcome: 'met', note: null },
      { check: 'Approver is named.', outcome: 'notMet', note: 'The approver is not named.' },
      { check: 'Limit is kept.', outcome: 'skipped', note: 'Could not check the limit.' },
    ]
    const result = requestResult(
      withCriteria(['Totals match.', 'Approver is named.', 'Limit is kept.'], {
        steps: [check(checksWith()), reviewWith('passed', { criteria })],
      }),
      true,
      noFiles,
    )

    expect(rowOf(result.reviewGates, 'criteria')).toMatchObject({
      verdict: 'notMet',
      tone: 'danger',
      entries: [criteria[1], criteria[2]],
    })
  })

  it('reads criteria as Partly checked when one was skipped, and as Met with no details when all are met', () => {
    const skipped: ReviewOutcomeEntry[] = [{ check: 'Limit is kept.', outcome: 'skipped', note: 'Not checked.' }]
    const partly = requestResult(
      withCriteria(['Limit is kept.'], { steps: [check(checksWith()), reviewWith('passed', { criteria: skipped })] }),
      true,
      noFiles,
    )
    const met = requestResult(
      withCriteria(['Totals match.'], {
        steps: [
          check(checksWith()),
          reviewWith('passed', { criteria: [{ check: 'Totals match.', outcome: 'met', note: null }] }),
        ],
      }),
      true,
      noFiles,
    )

    expect(rowOf(partly.reviewGates, 'criteria')).toMatchObject({ verdict: 'partlyChecked', tone: 'attention' })
    expect(rowOf(met.reviewGates, 'criteria')).toMatchObject({ verdict: 'met', tone: 'success', entries: [] })
    expect(hasDetails(rowOf(met.reviewGates, 'criteria'))).toBe(false)
  })

  it('reads the checklist items that are not met as Not met, with their reasons', () => {
    const checklist: ReviewOutcomeEntry[] = [{ item: 'Cost centre is named', outcome: 'notMet', note: 'It is not.' }]
    const result = requestResult(
      requestOf({ steps: [check(checksWith()), reviewWith('passed', { checklist })] }),
      true,
      noFiles,
    )

    expect(rowOf(result.reviewGates, 'checklist')).toMatchObject({ verdict: 'notMet', entries: checklist })
  })

  it('reads criteria as Not checked on a ready request with no review, and as Not run on a failed one', () => {
    const ready = requestResult(withCriteria(['A'], { steps: [check(checksWith())] }), true, noFiles)
    const failed = requestResult(withCriteria(['A'], { state: 'failed', steps: [check(checksWith())] }), true, noFiles)

    expect(rowOf(ready.reviewGates, 'criteria')).toMatchObject({ verdict: 'notChecked', tone: 'muted' })
    expect(rowOf(ready.reviewGates, 'checklist').verdict).toBe('notChecked')
    expect(rowOf(failed.reviewGates, 'criteria').verdict).toBe('notRun')
  })

  it('names why a failed request failed by its newest step with an outcome', () => {
    const checks = checksWith({ outcome: 'failed', items: [failedScenario] })
    const cases: [AuthoringRequestStep[], string][] = [
      [[check(checks, 'failed')], 'shell.studio.aiRequest.failure.checks'],
      [
        [check(checksWith()), reviewWith('findings', { findings: [blocking] })],
        'shell.studio.aiRequest.failure.review',
      ],
      [[step({ kind: 'work', outcome: 'overBudget' })], 'shell.studio.aiRequest.failure.overBudget'],
      [[step({ kind: 'work', outcome: 'timedOut' })], 'shell.studio.aiRequest.failure.timedOut'],
      [[step({ kind: 'work', outcome: 'tokenEnded' })], 'shell.studio.aiRequest.failure.tokenEnded'],
      [[step({ kind: 'plan', outcome: 'noPlan' })], 'shell.studio.aiRequest.failure.noPlan'],
      [[step({ kind: 'accept', outcome: 'notAccepted' })], 'shell.studio.aiRequest.failure.notAccepted'],
      [[step({ kind: 'fix', outcome: 'interrupted' })], 'shell.studio.aiRequest.failure.unfinished'],
      [[], 'shell.studio.aiRequest.failure.unfinished'],
    ]
    for (const [steps, failureKey] of cases) {
      expect(requestResult(requestOf({ state: 'failed', steps }), true, noFiles).failureKey).toBe(failureKey)
    }
  })

  it('shows no reason for a request that has not ended', () => {
    const result = requestResult(requestOf({ state: 'working', steps: [check(checksWith())] }), true, noFiles)

    expect(result.failureKey).toBeNull()
  })

  it('reads a request with no steps as having no check', () => {
    const result = requestResult(requestOf({ steps: undefined }), true, noFiles)

    expect(result.checkGates.map((gate) => gate.verdict)).toEqual(['notRun', 'notRun'])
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

describe('openBlockingFindings', () => {
  const blocking = { severity: 'blocking' as const, text: 'The scenario is missing.', file: null, path: null }
  const suggestion = { severity: 'suggestion' as const, text: 'Name it in full.', file: null, path: null }
  /** A review step whose `open` list holds `open`, whatever its findings are. */
  const reviewOpening = (open: unknown, outcome: 'passed' | 'findings' = 'findings') =>
    step({
      kind: 'review',
      outcome,
      checks: {
        review: { outcome, summary: 's', findings: [blocking, suggestion], criteria: [], checklist: [], open },
      } as AuthoringRequestStep['checks'],
    })
  const readyWith = (...steps: AuthoringRequestStep[]) => requestOf({ state: 'ready', steps })

  it('gives the blocking findings in the `open` list of the newest review, and not the suggestions', () => {
    const request = readyWith(check(checksWith()), reviewOpening([blocking, suggestion]))
    expect(openBlockingFindings(request)).toEqual([blocking])
  })

  it("does not read the review's `findings` list, which holds findings that are not open", () => {
    expect(openBlockingFindings(readyWith(check(checksWith()), reviewOpening([])))).toEqual([])
  })

  it('gives none for a review before the newest check', () => {
    const request = readyWith(reviewOpening([blocking]), check(checksWith()))
    expect(openBlockingFindings(request)).toEqual([])
  })

  it('reads the newest review only', () => {
    const request = readyWith(check(checksWith()), reviewOpening([blocking]), reviewOpening([], 'passed'))
    expect(openBlockingFindings(request)).toEqual([])
  })

  it('gives none for a review stored without `open`, and for a request with no steps', () => {
    expect(openBlockingFindings(readyWith(check(checksWith()), reviewOpening(undefined)))).toEqual([])
    expect(openBlockingFindings(requestOf({ state: 'ready', steps: undefined }))).toEqual([])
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
  it('reads a review step as Passed or To fix, the words of the Outcome row', () => {
    const steps = [review('passed'), review('findings')]
    const [toFix, passed] = requestHistory(requestOf({ steps })).map((row) => row.result)

    expect(passed).toEqual({ key: 'shell.studio.aiRequest.checks.passed', values: {} })
    expect(toFix).toEqual({ key: 'shell.studio.aiRequest.gate.toFix', values: {} })
  })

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

  it('reads the result of a check from its checks, as the History does', () => {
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

// Vitest runs from the web folder, as `npm test --prefix web` does.
const failureDoc = readFileSync(join(process.cwd(), '../docs/reference/ai-authoring-in-studio.md'), 'utf8')
const failureTables = tablesIn(failureDoc, /^\|\s*Newest step\s*\|\s*Reason\s*\|/)

// The doc's label for each step kind and outcome that has a reason of its own, keyed as `kind:outcome` in failureKeys.
// A new such key with no label here gives an `undefined` row, which fails the test.
const stepLabels: Record<string, string> = {
  'check:failed': 'A check that failed',
  'review:findings': 'A review that asked for changes',
}

// One entry for each row of the table: its label and its English reason.
const documentedReasons = failureTables.flatMap((rows) =>
  rows.map((row) => {
    const [label, reason] = row
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    return `${label} → ${reason}`
  }),
)

// One entry for each key of failureKeys, then the general reason that the table gives other outcomes.
const codedReasons = [
  ...Object.entries(failureKeys).map(([match, key]) => {
    const label = match.includes(':') ? stepLabels[match] : `Outcome \`${match}\``
    return `${label} → ${text(key as TextKey)}`
  }),
  `Any other outcome → ${text(unfinishedFailureKey as TextKey)}`,
]

describe('the failure reasons table of the AI authoring doc', () => {
  it('finds one table with the Newest step and Reason header', () => {
    expect(failureTables).toHaveLength(1)
  })

  it('lists each failure reason of the code in the doc, with its English text', () => {
    expect(codedReasons.filter((entry) => !documentedReasons.includes(entry))).toEqual([])
  })

  it('lists each row of the doc in the code, with its English text', () => {
    expect(documentedReasons.filter((entry) => !codedReasons.includes(entry))).toEqual([])
  })
})
