import type { StatusTone } from '../platform/StatusTag'
import type {
  AuthoringPackageCheck,
  AuthoringPlan,
  AuthoringRequest,
  AuthoringRequestChecks,
  AuthoringRequestDiffEntry,
  AuthoringRequestReviewChecks,
  AuthoringRequestState,
  AuthoringRequestStep,
  AuthoringRequestStepResource,
  ReviewFinding,
  ReviewOutcomeEntry,
  StudioDiagnostic,
  StudioScenarioResult,
} from '../platform/studio'

/** The columns the AI requests table's search, filter and sort can name, see docs/reference/authoring-requests.md#routes. */
export const requestFields = [
  { name: 'title', type: 'text' },
  { name: 'state', type: 'enum' },
  { name: 'author', type: 'text' },
  { name: 'sentAt', type: 'date' },
] as const

/**
 * The states in which a request has ended for good, whose Next is none, see docs/reference/authoring-requests.md#states. A
 * `blocked` request is not here: it waits on earlier parts, not on its author, and the author can still drop it.
 */
export const finalAuthoringRequestStates: ReadonlySet<AuthoringRequestState> = new Set<AuthoringRequestState>([
  'accepted',
  'noChange',
  'dropped',
])

/** The states in which a request waits for its author or ends, so the page stops asking for it. */
export const endedAuthoringRequestStates: ReadonlySet<AuthoringRequestState> = new Set<AuthoringRequestState>([
  ...finalAuthoringRequestStates,
  'awaitingApproval',
  'ready',
  'failed',
])

/**
 * The parts a plan proposes for a split, in order, or null when it proposes none. A plan with questions proposes no split:
 * its author answers the questions first, see docs/reference/ai-authoring-in-studio.md#when-a-plan-counts-as-too-large.
 */
export function proposedParts(plan: AuthoringPlan | null): NonNullable<AuthoringPlan['parts']> | null {
  if (plan === null || plan.parts === undefined || plan.parts.length === 0 || plan.questions.length > 0) {
    return null
  }
  return plan.parts
}

/**
 * Whether the author can drop a request: it has not reached a final state, and no accept of it is running. See
 * docs/reference/ai-authoring-in-studio.md#the-guide and #replies, where Drop… is offered.
 */
export function canDrop(request: Pick<AuthoringRequest, 'state'>, accepting: boolean): boolean {
  return !finalAuthoringRequestStates.has(request.state) && !accepting
}

/**
 * Whether an outside app holds a request: its client is not `studio`, and the request is in planning, working or fixing, so
 * the app goes on with it, see docs/reference/ai-authoring-in-studio.md#an-outside-apps-request.
 */
export function appHolds(request: Pick<AuthoringRequest, 'app' | 'state'>): boolean {
  return (
    request.app.client !== 'studio' &&
    (request.state === 'planning' || request.state === 'working' || request.state === 'fixing')
  )
}

/**
 * The name of an outside app on the screens: its registered name, or its client id when the request holds no name, see
 * docs/reference/ai-authoring-in-studio.md#an-outside-apps-request.
 */
export function appName(request: Pick<AuthoringRequest, 'app'>): string {
  return request.app.name ?? request.app.client
}

/** The longest name the heading shows before its ellipsis. */
const maxNameLength = 80

/**
 * The name of a request: its first sentence, or its first line when no sentence ends first, cut at 80 characters with an
 * ellipsis. A sentence ends at a `.`, `!` or `?` that a space or the end follows, and keeps its mark.
 */
export function requestName(text: string): string {
  const trimmed = text.trim()
  const sentenceEnd = /[.!?](?=\s|$)/.exec(trimmed)
  const lineBreak = /\r?\n/.exec(trimmed)
  const end = Math.min(
    sentenceEnd === null ? Infinity : sentenceEnd.index + 1,
    lineBreak === null ? Infinity : lineBreak.index,
  )
  const sentence = trimmed.slice(0, end).trimEnd()
  return sentence.length > maxNameLength ? `${sentence.slice(0, maxNameLength).trimEnd()}…` : sentence
}

/**
 * What a request is called on the screens: the title AI gave it with its plan, or the first sentence of its words until then,
 * see docs/reference/ai-authoring-in-studio.md#the-heading.
 */
export function requestTitle(request: Pick<AuthoringRequest, 'title' | 'text'>): string {
  return request.title ?? requestName(request.text)
}

/** The words of one `check` step, which the History's Result column reads. */
interface ChecksResult {
  passed: boolean
  summaryKey: string
  values: Record<string, number>
  checks: AuthoringRequestChecks
}

/**
 * A verdict of a row in the Result: a check's, a review's or a criterion's. Each verdict has its words in `verdictKeys` and
 * its tone in `toneOf`, see docs/reference/ai-authoring-in-studio.md#the-results-groups.
 */
export type GateVerdict =
  'passed' | 'failed' | 'notRun' | 'toFix' | 'notReviewed' | 'met' | 'notMet' | 'partlyChecked' | 'notChecked'

/**
 * The words of each verdict. Passed, Failed, Met, Not met and Not reviewed are the words the Result and the History already
 * had, and the rest are new.
 */
export const verdictKeys: Record<GateVerdict, string> = {
  passed: 'shell.studio.aiRequest.checks.passed',
  failed: 'shell.studio.aiRequest.checks.failed',
  notRun: 'shell.studio.aiRequest.gate.notRun',
  toFix: 'shell.studio.aiRequest.gate.toFix',
  notReviewed: 'shell.studio.aiRequest.review.notReviewed',
  met: 'shell.studio.aiRequest.outcome.met',
  notMet: 'shell.studio.aiRequest.outcome.notMet',
  partlyChecked: 'shell.studio.aiRequest.gate.partlyChecked',
  notChecked: 'shell.studio.aiRequest.gate.notChecked',
}

/** The tone of each verdict: a passed check or met item is `success`, a failure is `danger`, and a verdict that asks for a look is `attention`. */
const toneOf: Record<GateVerdict, StatusTone> = {
  passed: 'success',
  failed: 'danger',
  notRun: 'muted',
  toFix: 'attention',
  notReviewed: 'muted',
  met: 'success',
  notMet: 'danger',
  partlyChecked: 'attention',
  notChecked: 'muted',
}

/**
 * One row of the Result: a name with its verdict, then its details. `key` names the row, and its details are the fields of
 * its key, see docs/reference/ai-authoring-in-studio.md#the-results-groups. The Checks rows are Compile, Package tests and
 * Scenarios. The Review rows are Outcome, Acceptance criteria and Checklist.
 */
export type ResultGate = { verdict: GateVerdict; tone: StatusTone } & (
  | { key: 'compile'; diagnostics: StudioDiagnostic[] }
  | { key: 'packages'; items: AuthoringPackageCheck[] }
  | { key: 'scenarios'; outcome: 'passed' | 'failed' | 'notRun'; items: AuthoringRequestChecks['scenarios']['items'] }
  | { key: 'outcome'; summary: string | null; findings: ReviewFinding[]; reasonKey: string | null }
  | { key: 'criteria' | 'checklist'; entries: ReviewOutcomeEntry[] }
)

/** The name of each row, by its key. Acceptance criteria reuses the plan's words for the same thing. */
export const gateNameKeys: Record<ResultGate['key'], string> = {
  compile: 'shell.studio.aiRequest.gate.compile',
  packages: 'shell.studio.aiRequest.gate.packages',
  scenarios: 'shell.studio.aiRequest.gate.scenarios',
  outcome: 'shell.studio.aiRequest.gate.outcome',
  criteria: 'shell.studio.aiRequest.plan.checks',
  checklist: 'shell.studio.aiRequest.gate.checklist',
}

/** Whether a row has something to show when it folds open, see docs/reference/ai-authoring-in-studio.md#the-results-groups. */
export function hasDetails(gate: ResultGate): boolean {
  switch (gate.key) {
    case 'compile':
      return gate.diagnostics.length > 0
    case 'packages':
      return gate.items.length > 0
    case 'scenarios':
      return gate.outcome !== 'notRun'
    case 'outcome':
      return gate.summary !== null || gate.findings.length > 0 || gate.reasonKey !== null
    default:
      return gate.entries.length > 0
  }
}

/** The verdicts that open a row at first, because a person should look at them. */
const openingVerdicts: ReadonlySet<GateVerdict> = new Set<GateVerdict>([
  'failed',
  'toFix',
  'notMet',
  'partlyChecked',
  'notReviewed',
])

/** Whether a row opens at first, see docs/reference/ai-authoring-in-studio.md#the-results-groups. */
export function opensAtFirst(gate: ResultGate): boolean {
  return openingVerdicts.has(gate.verdict)
}

/** What the Result part of a request shows, see docs/reference/ai-authoring-in-studio.md#the-results-groups. */
export interface RequestResult {
  /** The Checks group, from the newest check step: Compile, then Package tests when a package was tested, then Scenarios. */
  checkGates: ResultGate[]
  /** The Review group, from the newest review after that check step: Outcome, then criteria when the plan has some, then Checklist. */
  reviewGates: ResultGate[]
  /** The text key of why a failed request failed, and null on any other state. */
  failureKey: string | null
}

/**
 * The words that say why a request failed, keyed by a step's kind and outcome, or by its outcome alone. See
 * docs/reference/ai-authoring-in-studio.md#a-failure.
 */
export const failureKeys: Readonly<Record<string, string>> = {
  'check:failed': 'shell.studio.aiRequest.failure.checks',
  'review:findings': 'shell.studio.aiRequest.failure.review',
  overBudget: 'shell.studio.aiRequest.failure.overBudget',
  timedOut: 'shell.studio.aiRequest.failure.timedOut',
  tokenEnded: 'shell.studio.aiRequest.failure.tokenEnded',
  noPlan: 'shell.studio.aiRequest.failure.noPlan',
  notAccepted: 'shell.studio.aiRequest.failure.notAccepted',
}

/** The words of a failed request whose newest step has no outcome, or whose outcome has no words of its own. */
export const unfinishedFailureKey = 'shell.studio.aiRequest.failure.unfinished'

/** The History's words for one `check` step: passed when the step passed, and a summary from the first failing check. */
function checksResult(step: AuthoringRequestStep): ChecksResult {
  const checks = step.checks as AuthoringRequestChecks
  const passed = step.outcome === 'passed'
  const { compile, packages, scenarios } = checks
  if (compile.outcome === 'failed') {
    const count = compile.diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length
    return count === 1
      ? { passed, summaryKey: 'shell.studio.aiRequest.checks.compileOne', values: {}, checks }
      : { passed, summaryKey: 'shell.studio.aiRequest.checks.compile', values: { count }, checks }
  }
  if (packages.outcome === 'failed') {
    return { passed, summaryKey: 'shell.studio.aiRequest.checks.packages', values: {}, checks }
  }
  // A skipped contract scenario is neither passed nor failed, so it counts in neither.
  const run = scenarios.items.filter((item): item is StudioScenarioResult => item.outcome !== 'skipped')
  const failed = run.filter((item) => item.outcome === 'failed').length
  if (failed > 0 && run.length === 1) {
    return { passed, summaryKey: 'shell.studio.aiRequest.checks.scenarioFails', values: {}, checks }
  }
  if (failed > 0) {
    return {
      passed,
      summaryKey: 'shell.studio.aiRequest.checks.somePass',
      values: { passed: run.length - failed, total: run.length },
      checks,
    }
  }
  if (scenarios.outcome === 'failed') {
    return { passed, summaryKey: 'shell.studio.aiRequest.checks.runFailed', values: {}, checks }
  }
  return { passed, summaryKey: 'shell.studio.aiRequest.checks.allPass', values: {}, checks }
}

/** The index of the newest `check` step that has checks, or -1. The Checks group and the Review group after it come from it. */
function newestCheckIndex(steps: AuthoringRequestStep[]): number {
  return steps.findLastIndex((step) => step.kind === 'check' && step.checks !== null)
}

/** The verdict of a check that ran, from its outcome. A check that did not run reads Not run. */
function runVerdict(outcome: 'passed' | 'failed' | 'notRun' | undefined): GateVerdict {
  return outcome === 'failed' ? 'failed' : outcome === 'passed' ? 'passed' : 'notRun'
}

/**
 * The Checks group of a request: Compile, then Package tests when a package was tested or the diff changes a file under
 * `packages/`, then Scenarios. With no check step each check reads Not run and has no details.
 */
function checkGatesOf(
  checks: AuthoringRequestChecks | null,
  files: Pick<AuthoringRequestDiffEntry, 'file'>[],
): ResultGate[] {
  const gates: ResultGate[] = [
    {
      key: 'compile',
      verdict: runVerdict(checks?.compile.outcome),
      tone: toneOf[runVerdict(checks?.compile.outcome)],
      diagnostics: checks?.compile.diagnostics ?? [],
    },
  ]
  const items = checks?.packages.items ?? []
  if (items.length > 0 || files.some((file) => file.file.startsWith('packages/'))) {
    const verdict = runVerdict(checks?.packages.outcome)
    gates.push({ key: 'packages', verdict, tone: toneOf[verdict], items })
  }
  const outcome = checks?.scenarios.outcome ?? 'notRun'
  const verdict = runVerdict(outcome)
  gates.push({ key: 'scenarios', verdict, tone: toneOf[verdict], outcome, items: checks?.scenarios.items ?? [] })
  return gates
}

/**
 * The verdict of a criteria or checklist group. With no review it reads Not checked when the Outcome row reads Not reviewed,
 * and Not run otherwise. With a review it reads Not met if an entry is not met, Partly checked if one was skipped, else Met.
 */
function entriesVerdict(entries: ReviewOutcomeEntry[] | null, outcome: GateVerdict): GateVerdict {
  if (entries === null) {
    return outcome === 'notReviewed' ? 'notChecked' : 'notRun'
  }
  if (entries.some((entry) => entry.outcome === 'notMet')) {
    return 'notMet'
  }
  return entries.some((entry) => entry.outcome === 'skipped') ? 'partlyChecked' : 'met'
}

/** The newest review after the newest check that passed or found something, or undefined. The Review group and the bar read it. */
function newestReviewOf(afterChecks: AuthoringRequestStep[]): AuthoringRequestStep | undefined {
  return afterChecks.findLast(
    (step) => step.kind === 'review' && (step.outcome === 'passed' || step.outcome === 'findings'),
  )
}

/**
 * The blocking findings that the newest review after the newest check still holds open, in its `open` list. An author's bar
 * asks AI to fix them or accepts anyway, see docs/reference/ai-authoring-in-studio.md#the-guide.
 */
export function openBlockingFindings(request: AuthoringRequest): ReviewFinding[] {
  const steps = request.steps ?? []
  const newest = newestReviewOf(steps.slice(newestCheckIndex(steps) + 1))
  const open = (newest?.checks as AuthoringRequestReviewChecks | null | undefined)?.review?.open
  // A review stored by an older agent may lack `open`.
  return Array.isArray(open) ? open.filter((finding) => finding.severity === 'blocking') : []
}

/**
 * The Review group of a request, from the newest review after its check: Outcome, then Acceptance criteria when the plan has
 * some, then Checklist. A ready or accepted request with no such review was not reviewed, and any other request with none
 * did not run its review. Outcome lists every finding, blocking first, and the criteria and checklist list only the entries
 * that were not met or skipped. See docs/reference/ai-authoring-in-studio.md#the-results-groups.
 */
function reviewGatesOf(
  request: AuthoringRequest,
  isAuthor: boolean,
  afterChecks: AuthoringRequestStep[],
): ResultGate[] {
  const newest = newestReviewOf(afterChecks)
  const review = newest === undefined ? null : ((newest.checks as AuthoringRequestReviewChecks | null)?.review ?? null)
  const reviewed = request.state === 'ready' || request.state === 'accepted'
  const outcome: GateVerdict =
    newest === undefined ? (reviewed ? 'notReviewed' : 'notRun') : newest.outcome === 'passed' ? 'passed' : 'toFix'
  // A review stored by an older agent may hold its findings as text, which shows no finding.
  const stored: ReviewFinding[] = review !== null && Array.isArray(review.findings) ? review.findings : []
  const findings = stored.toSorted((a, b) => Number(b.severity === 'blocking') - Number(a.severity === 'blocking'))
  const gates: ResultGate[] = [
    {
      key: 'outcome',
      verdict: outcome,
      tone: toneOf[outcome],
      summary: review?.summary ? review.summary : null,
      findings,
      reasonKey:
        outcome === 'notReviewed'
          ? isAuthor
            ? 'shell.studio.aiRequest.review.notReviewedAuthor'
            : 'shell.studio.aiRequest.review.notReviewedOther'
          : null,
    },
  ]
  if (request.plan !== null && request.plan.checks.length > 0) {
    const criteria = review?.criteria ?? null
    const verdict = entriesVerdict(criteria, outcome)
    gates.push({ key: 'criteria', verdict, tone: toneOf[verdict], entries: judgedEntries(criteria) })
  }
  const checklist = review?.checklist ?? null
  const checklistVerdict = entriesVerdict(checklist, outcome)
  gates.push({
    key: 'checklist',
    verdict: checklistVerdict,
    tone: toneOf[checklistVerdict],
    entries: judgedEntries(checklist),
  })
  return gates
}

/** The entries a criteria or checklist group shows: the ones not met or skipped, in their order. */
function judgedEntries(entries: ReviewOutcomeEntry[] | null): ReviewOutcomeEntry[] {
  return (entries ?? []).filter((entry) => entry.outcome !== 'met')
}

/**
 * Why a failed request failed: the newest step with an outcome names the reason. A failed request with an outcome that
 * has no words of its own shows the general reason. Any other state has no reason.
 */
function failureKeyOf(request: AuthoringRequest, steps: AuthoringRequestStep[]): string | null {
  if (request.state !== 'failed') {
    return null
  }
  const ended = steps.findLast((step) => step.outcome !== null)
  if (ended === undefined) {
    return unfinishedFailureKey
  }
  return failureKeys[`${ended.kind}:${ended.outcome}`] ?? failureKeys[ended.outcome!] ?? unfinishedFailureKey
}

/**
 * What the Result part of a request shows, from its steps and the files of its diff. The Checks group comes from the newest
 * `check` step that has checks, and the Review group from the newest review after it. `isAuthor` picks the text of a review
 * that was not reviewed, and `files` decides whether Package tests shows. Each group's rows are in
 * docs/reference/ai-authoring-in-studio.md#the-results-groups.
 */
export function requestResult(
  request: AuthoringRequest,
  isAuthor: boolean,
  files: Pick<AuthoringRequestDiffEntry, 'file'>[],
): RequestResult {
  const steps = request.steps ?? []
  const checkIndex = newestCheckIndex(steps)
  const checks = checkIndex < 0 ? null : (steps[checkIndex].checks as AuthoringRequestChecks)
  return {
    checkGates: checkGatesOf(checks, files),
    reviewGates: reviewGatesOf(request, isAuthor, steps.slice(checkIndex + 1)),
    failureKey: failureKeyOf(request, steps),
  }
}

/** Whether a value is one question of the work, as its `question` step's summary gives it. */
function isQuestion(value: unknown): value is AuthoringPlan['questions'][number] {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const question = value as Record<string, unknown>
  return (
    typeof question.question === 'string' &&
    Array.isArray(question.options) &&
    question.options.every((option) => typeof option === 'string') &&
    typeof question.recommended === 'number'
  )
}

/**
 * The questions AI asks the author during the work that no answer has closed yet, or null. The newest `question` step holds
 * them as the JSON text of its summary. An `answer` step after it closes them. A request not awaiting approval after its
 * approval, or a summary that is not such a list, shows none. See docs/reference/ai-authoring-in-studio.md#the-work-item.
 */
export function openQuestions(request: AuthoringRequest): AuthoringPlan['questions'] | null {
  if (request.state !== 'awaitingApproval' || request.approvedAt === null) {
    return null
  }
  const steps = request.steps ?? []
  const newest = steps.findLast((step) => step.kind === 'question' || step.kind === 'answer')
  if (newest === undefined || newest.kind !== 'question') {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(newest.summary ?? '')
  } catch {
    return null
  }
  return Array.isArray(parsed) && parsed.length > 0 && parsed.every(isQuestion) ? parsed : null
}

/**
 * A part of a request's story after its words, see docs/reference/ai-authoring-in-studio.md#the-feed. `changeOfPlan` is
 * one comment that asked for another plan. `parts` is the Parts of a split request, and the other keys are the plan, the
 * work and the result.
 */
export type FeedEntry = { key: 'changeOfPlan'; comment: string } | { key: 'plan' | 'work' | 'parts' | 'result' }

/**
 * The parts of a request's story after its words, in order, see docs/reference/ai-authoring-in-studio.md#the-feed. One
 * Change of plan part comes for each comment that asked for another plan, oldest first. Plan shows while AI writes it,
 * once it exists and when the request failed before it was approved. Work shows once the plan is approved, but not on a
 * request that ends in no change. A split request shows Parts in place of Work, in every state, and has no Result, as it
 * has no draft, see docs/reference/ai-authoring-in-studio.md#a-split-request. Result shows on an accepted request and on a
 * ready or failed one that has checks.
 */
export function requestFeed(request: AuthoringRequest): FeedEntry[] {
  const feed: FeedEntry[] = planChanges(request).map((comment) => ({ key: 'changeOfPlan', comment }))
  const approved = request.approvedAt !== null
  if (request.state === 'planning' || request.plan !== null || (request.state === 'failed' && !approved)) {
    feed.push({ key: 'plan' })
  }
  if (request.parts !== undefined) {
    feed.push({ key: 'parts' })
    return feed
  }
  // A request that ends in no change has no work to show, so its Work part is left out, see docs/reference/ai-authoring-in-studio.md#the-feed.
  if (approved && request.state !== 'noChange') {
    feed.push({ key: 'work' })
  }
  const hasChecks =
    (request.state === 'ready' || request.state === 'failed') && newestCheckIndex(request.steps ?? []) >= 0
  if (request.state === 'accepted' || hasChecks) {
    feed.push({ key: 'result' })
  }
  return feed
}

/**
 * How many parts of a split request are done, and how many parts it has, or null when the request is not split. A part is
 * done once it is accepted or needs no change, see docs/reference/ai-authoring-in-studio.md#a-split-request.
 */
export function partsDone(request: Pick<AuthoringRequest, 'parts'>): { done: number; count: number } | null {
  if (request.parts === undefined) {
    return null
  }
  const done = request.parts.filter((part) => part.state === 'accepted' || part.state === 'noChange').length
  return { done, count: request.parts.length }
}

/**
 * The part where a failed request stopped, see docs/reference/ai-authoring-in-studio.md#the-feed: the plan when it failed
 * before its plan was approved, otherwise the work. Null on any other state.
 */
export function stoppedAt(request: AuthoringRequest): 'plan' | 'work' | null {
  if (request.state !== 'failed') {
    return null
  }
  return request.approvedAt === null ? 'plan' : 'work'
}

/** The comments that asked for another plan, oldest first: the summary of each `planChange` step. */
export function planChanges(request: AuthoringRequest): string[] {
  return (request.steps ?? []).flatMap((step) =>
    step.kind === 'planChange' && step.summary !== null && step.summary !== '' ? [step.summary] : [],
  )
}

/**
 * A row of a request's History, one step or a group of writes, see docs/reference/ai-authoring-in-studio.md#the-history. `step`
 * and `result` are the text keys with the values that fill them, and each is null where the step has no words of its own. A
 * write row holds its `resource`, and a group row holds its writes, newest first, in `rows`.
 */
export interface HistoryRow {
  key: string
  startedAt: string
  /** How long the step took in milliseconds, or null while it runs. */
  ms: number | null
  step: { key: string; values: Record<string, string | number> } | null
  /** Null while the step runs, and for a step whose outcome has no words. */
  result: { key: string; values: Record<string, number> } | null
  /** The resource of a write, and null on any other row. */
  resource: AuthoringRequestStepResource | null
  /** The writes of a group row, newest first, and null on any other row. */
  rows: HistoryRow[] | null
}

/** The words of each step by its kind, see docs/reference/ai-authoring-in-studio.md#the-history. */
const historyStepKeys: Record<string, string> = {
  plan: 'shell.studio.aiRequest.history.step.plan',
  planChange: 'shell.studio.aiRequest.history.step.planChange',
  work: 'shell.studio.aiRequest.history.step.work',
  check: 'shell.studio.aiRequest.history.step.check',
  review: 'shell.studio.aiRequest.history.step.review',
  fix: 'shell.studio.aiRequest.history.step.fix',
  changeRequest: 'shell.studio.aiRequest.history.step.changeRequest',
  retry: 'shell.studio.aiRequest.history.step.retry',
  accept: 'shell.studio.aiRequest.history.step.accept',
  write: 'shell.studio.aiRequest.history.step.write',
  question: 'shell.studio.aiRequest.history.step.question',
  answer: 'shell.studio.aiRequest.history.step.answer',
}

/** The words of a `write` step made by the tool `delete_resource`, which remove a resource and do not write it. */
const historyDeleteKey = 'shell.studio.aiRequest.history.step.delete'

/** The words of a group of writes, with a delete among them or not. */
const historyGroupKeys = {
  wrote: 'shell.studio.aiRequest.history.step.wroteGroup',
  changed: 'shell.studio.aiRequest.history.step.changedGroup',
}

/** The result of a group whose writes ended differently. */
const historyDifferKey = 'shell.studio.aiRequest.history.result.differ'

/**
 * The result of a step, keyed by its kind and outcome, as `kind:outcome`, or by its outcome alone. A step with no outcome
 * is keyed as `kind:null`. A check with checks reads its words from `checksResult` first, see `historyResultOf`.
 */
const historyResultKeys: Record<string, string> = {
  'plan:null': 'shell.studio.aiRequest.history.result.planWritten',
  'work:null': 'shell.studio.aiRequest.history.result.saved',
  'write:saved': 'shell.studio.aiRequest.history.result.saved',
  'fix:null': 'shell.studio.aiRequest.history.result.saved',
  'review:passed': verdictKeys.passed,
  'review:findings': verdictKeys.toFix,
  'review:notReviewed': 'shell.studio.aiRequest.review.notReviewed',
  'accept:accepted': 'shell.studio.aiRequest.history.result.accepted',
  'accept:conflict': 'shell.studio.aiRequest.history.result.conflict',
  refused: 'shell.studio.aiRequest.history.result.refused',
  notAccepted: 'shell.studio.aiRequest.history.result.notAccepted',
  timedOut: 'shell.studio.aiRequest.history.result.timedOut',
  overBudget: 'shell.studio.aiRequest.history.result.overBudget',
  tokenEnded: 'shell.studio.aiRequest.history.result.tokenEnded',
  noPlan: 'shell.studio.aiRequest.history.result.noPlan',
  keyRefused: 'shell.studio.aiRequest.history.result.keyRefused',
  noKey: 'shell.studio.aiRequest.history.result.noKey',
  authorDisabled: 'shell.studio.aiRequest.history.result.authorDisabled',
  unfinished: 'shell.studio.aiRequest.history.result.unfinished',
  interrupted: 'shell.studio.aiRequest.history.result.unfinished',
}

/** The words of a step: its kind's words, with the author's comment for a step that carries one. A delete reads as a delete. */
function historyStepOf(step: AuthoringRequestStep): HistoryRow['step'] {
  const key =
    step.kind === 'write' && step.summary === 'delete_resource' ? historyDeleteKey : historyStepKeys[step.kind]
  return key === undefined ? null : { key, values: { comment: step.summary ?? '' } }
}

/** The result of a step, from its checks when it has some, otherwise from its kind and outcome. */
function historyResultOf(step: AuthoringRequestStep): HistoryRow['result'] {
  if (step.finishedAt === null) {
    return null
  }
  if (step.kind === 'check' && step.checks !== null && (step.outcome === 'passed' || step.outcome === 'failed')) {
    const check = checksResult(step)
    return { key: check.summaryKey, values: check.values }
  }
  const key = historyResultKeys[`${step.kind}:${step.outcome}`] ?? historyResultKeys[step.outcome ?? '']
  return key === undefined ? null : { key, values: {} }
}

/**
 * One group row of a run of writes, see docs/reference/ai-authoring-in-studio.md#the-history. Its result is the one its writes
 * share, or Results differ, and null while one runs. Its duration runs from the first write's start to the last write's end.
 */
function writeGroup(key: string, writes: HistoryRow[]): HistoryRow {
  const results = writes.map((write) => write.result?.key)
  const shared = results.every((result) => result === results[0])
    ? writes[0].result
    : { key: historyDifferKey, values: {} }
  const running = writes.some((write) => write.ms === null)
  const first = Date.parse(writes[0].startedAt)
  const last = Math.max(...writes.map((write) => Date.parse(write.startedAt) + (write.ms ?? 0)))
  const deletes = writes.some((write) => write.step?.key === historyDeleteKey)
  return {
    key,
    startedAt: writes[0].startedAt,
    ms: running ? null : Math.max(0, last - first),
    step: { key: deletes ? historyGroupKeys.changed : historyGroupKeys.wrote, values: { count: writes.length } },
    result: running ? null : shared,
    resource: null,
    rows: writes.toReversed(),
  }
}

/** The row of one step. */
function historyRow(step: AuthoringRequestStep, key: string): HistoryRow {
  return {
    key,
    startedAt: step.startedAt,
    ms: step.finishedAt === null ? null : Math.max(0, Date.parse(step.finishedAt) - Date.parse(step.startedAt)),
    step: historyStepOf(step),
    result: historyResultOf(step),
    resource: step.resource,
    rows: null,
  }
}

/**
 * The rows of a request's History, newest first, see docs/reference/ai-authoring-in-studio.md#the-history. A step has no id,
 * so each row is keyed by the step's position, oldest first, which stays the same because steps are only ever added. Two or
 * more writes in a row fold into one group row that holds them, and a single write stays a row of its own.
 */
export function requestHistory(request: AuthoringRequest): HistoryRow[] {
  const steps = request.steps ?? []
  const rows: HistoryRow[] = []
  for (let start = 0, end = 0; start < steps.length; start = end) {
    end = start + 1
    while (steps[start].kind === 'write' && end < steps.length && steps[end].kind === 'write') {
      end++
    }
    rows.push(
      end - start === 1
        ? historyRow(steps[start], String(start))
        : writeGroup(
            `w${start}`,
            steps.slice(start, end).map((step, offset) => historyRow(step, `w${start}-${start + offset}`)),
          ),
    )
  }
  return rows.reverse()
}
