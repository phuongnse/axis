import type { StatusTone } from '../platform/StatusTag'
import type {
  AuthoringRequest,
  AuthoringRequestChecks,
  AuthoringRequestReviewChecks,
  AuthoringRequestState,
  AuthoringRequestStep,
  AuthoringRequestStepResource,
  StudioScenarioResult,
} from '../platform/studio'

/** The columns the AI requests table's search, filter and sort can name, see docs/reference/authoring-requests.md#routes. */
export const requestFields = [
  { name: 'title', type: 'text' },
  { name: 'state', type: 'enum' },
  { name: 'author', type: 'text' },
  { name: 'sentAt', type: 'date' },
] as const

/** The word and the tone of each state, from the states in docs/reference/ai-authoring-in-studio.md#the-states. */
export const authoringRequestStates: Record<AuthoringRequestState, { word: string; tone: StatusTone }> = {
  planning: { word: 'shell.studio.aiRequest.state.planning', tone: 'neutral' },
  awaitingApproval: { word: 'shell.studio.aiRequest.state.awaitingApproval', tone: 'attention' },
  working: { word: 'shell.studio.aiRequest.state.working', tone: 'neutral' },
  fixing: { word: 'shell.studio.aiRequest.state.working', tone: 'neutral' },
  checking: { word: 'shell.studio.aiRequest.state.checking', tone: 'neutral' },
  reviewing: { word: 'shell.studio.aiRequest.state.reviewing', tone: 'neutral' },
  ready: { word: 'shell.studio.aiRequest.state.ready', tone: 'attention' },
  accepted: { word: 'shell.studio.aiRequest.state.accepted', tone: 'success' },
  blocked: { word: 'shell.studio.aiRequest.state.blocked', tone: 'muted' },
  noChange: { word: 'shell.studio.aiRequest.state.noChange', tone: 'muted' },
  dropped: { word: 'shell.studio.aiRequest.state.dropped', tone: 'muted' },
  failed: { word: 'shell.studio.aiRequest.state.failed', tone: 'danger' },
}

/** The states in which a request waits for its author or ends, so the page stops asking for it. */
export const endedAuthoringRequestStates: ReadonlySet<AuthoringRequestState> = new Set<AuthoringRequestState>([
  'awaitingApproval',
  'ready',
  'accepted',
  'noChange',
  'dropped',
  'failed',
])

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

/** The summary of a `check` step in one sentence, as its History row shows it: a text key and the values that fill it. */
interface ChecksSummary {
  summaryKey: string
  values: Record<string, number>
}

/** A text key and the values that fill it. */
export interface FilledKey {
  key: string
  values: Record<string, number>
}

/** The review of a request as its `review` step stores it, see docs/reference/authoring-requests.md#states. */
export type RequestReview = AuthoringRequestReviewChecks['review']

/**
 * Proposed (#4012): one row of the Result's Checks or Review, which an author reads before Accept, as a pull request's
 * checks and reviews are read beside its merge button: what was checked or judged, its verdict as a status tag and a
 * summary that says what the tag cannot, such as how many passed. `open` is true for a row that failed or asks for a look, which shows its details at
 * first. Each `key` names the detail the row folds open to.
 */
export interface ResultGate {
  key: 'compile' | 'packages' | 'scenarios' | 'criteria' | 'checklist' | 'review'
  nameKey: string
  tone: StatusTone
  verdictKey: string
  /** The summary's parts, which read as one list in the locale's words, such as "1 to fix and 1 suggestion". */
  summary: FilledKey[]
  open: boolean
}

/** What the Result item of a request shows, see docs/reference/ai-authoring-in-studio.md#checks-and-review. */
export interface RequestResult {
  /** The newest `check` step's checks, or null when no check ran. */
  checks: AuthoringRequestChecks | null
  /** The newest review after those checks that gave a verdict, or null when none did. */
  review: RequestReview | null
  /**
   * Proposed (#4012): the rows of the Result's Checks, what a machine checked: Compile, Package tests and Scenarios, in the
   * order they ran.
   */
  checkGates: ResultGate[]
  /**
   * Proposed (#4012): the rows of the Result's Review, what a second AI judged: its findings, then the plan's Acceptance
   * criteria and Axis's Checklist, so a judgement never reads as a check that ran.
   */
  reviewGates: ResultGate[]
  /** The text key of why a failed request failed, and null on any other state. */
  failureKey: string | null
}

/** The words that say why a request failed, keyed by a step's kind and outcome, or by its outcome alone. */
const failureKeys: Record<string, string> = {
  'check:failed': 'shell.studio.aiRequest.failure.checks',
  'review:findings': 'shell.studio.aiRequest.failure.review',
  overBudget: 'shell.studio.aiRequest.failure.overBudget',
  timedOut: 'shell.studio.aiRequest.failure.timedOut',
  tokenEnded: 'shell.studio.aiRequest.failure.tokenEnded',
  noPlan: 'shell.studio.aiRequest.failure.noPlan',
  notAccepted: 'shell.studio.aiRequest.failure.notAccepted',
}

/** The summary of one `check` step, as its History row shows it: from the first failing check. */
function checksSummary(step: AuthoringRequestStep): ChecksSummary {
  const checks = step.checks as AuthoringRequestChecks
  const { compile, packages, scenarios } = checks
  if (compile.outcome === 'failed') {
    const count = compile.diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length
    return count === 1
      ? { summaryKey: 'shell.studio.aiRequest.checks.compileOne', values: {} }
      : { summaryKey: 'shell.studio.aiRequest.checks.compile', values: { count } }
  }
  if (packages.outcome === 'failed') {
    return { summaryKey: 'shell.studio.aiRequest.checks.packages', values: {} }
  }
  // A skipped contract scenario is neither passed nor failed, so it counts in neither.
  const run = scenarios.items.filter((item): item is StudioScenarioResult => item.outcome !== 'skipped')
  const failed = run.filter((item) => item.outcome === 'failed').length
  if (failed > 0 && run.length === 1) {
    return { summaryKey: 'shell.studio.aiRequest.checks.scenarioFails', values: {} }
  }
  if (failed > 0) {
    return {
      summaryKey: 'shell.studio.aiRequest.checks.somePass',
      values: { passed: run.length - failed, total: run.length },
    }
  }
  if (scenarios.outcome === 'failed') {
    return { summaryKey: 'shell.studio.aiRequest.checks.runFailed', values: {} }
  }
  return { summaryKey: 'shell.studio.aiRequest.checks.allPass', values: {} }
}

const gateKey = (name: string) => `shell.studio.aiRequest.gate.${name}`

/** A count's words: the `one` key for one, else the key with `{count}`. */
function counted(key: string, count: number, values: Record<string, number> = {}): FilledKey {
  return count === 1 ? { key: `${key}One`, values } : { key, values: { ...values, count } }
}

/** A row whose check did not run, because the one before it failed or did not run. */
function notRun(key: ResultGate['key'], nameKey: string, summaryKey: string | null): ResultGate {
  return {
    key,
    nameKey,
    tone: 'muted',
    verdictKey: gateKey('notRun'),
    summary: summaryKey === null ? [] : [{ key: summaryKey, values: {} }],
    open: false,
  }
}

/** Proposed (#4012): the Compile row: Passed or Failed, with how many errors, or warnings when it passed. */
function compileGate(checks: AuthoringRequestChecks | null): ResultGate {
  const nameKey = gateKey('compile')
  if (checks === null) return notRun('compile', nameKey, null)
  const { outcome, diagnostics } = checks.compile
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length
  const warnings = diagnostics.length - errors
  const failed = outcome === 'failed'
  return {
    key: 'compile',
    nameKey,
    tone: failed ? 'danger' : 'success',
    verdictKey: failed ? 'shell.studio.aiRequest.checks.failed' : 'shell.studio.aiRequest.checks.passed',
    summary: [
      failed
        ? counted(gateKey('compile.errors'), errors)
        : warnings > 0
          ? counted(gateKey('compile.warnings'), warnings)
          : { key: gateKey('compile.clean'), values: {} },
    ],
    open: failed,
  }
}

/**
 * Proposed (#4012): the Package tests row: how many of the changed packages' tests passed, or Not run when no package
 * changed or the draft does not compile.
 */
function packagesGate(checks: AuthoringRequestChecks | null): ResultGate {
  const nameKey = gateKey('packages')
  if (checks === null) return notRun('packages', nameKey, null)
  const { outcome, items } = checks.packages
  if (outcome === 'notRun') {
    return notRun(
      'packages',
      nameKey,
      checks.compile.outcome === 'failed' ? gateKey('waitsCompile') : gateKey('packages.none'),
    )
  }
  const tests = items.flatMap((item) => item.tests)
  const failedTests = tests.filter((test) => test.outcome === 'failed').length
  const failed = outcome === 'failed'
  return {
    key: 'packages',
    nameKey,
    tone: failed ? 'danger' : 'success',
    verdictKey: failed ? 'shell.studio.aiRequest.checks.failed' : 'shell.studio.aiRequest.checks.passed',
    summary: [
      failed
        ? { key: gateKey('packages.fail'), values: { failed: failedTests, total: tests.length } }
        : counted(gateKey('packages.pass'), tests.length),
    ],
    open: failed,
  }
}

/**
 * Proposed (#4012): the Scenarios row: how many scenarios passed, out of how many ran. A pass with no scenario says that
 * none ran, so it never reads as a pass of something. A skipped contract scenario counts in neither.
 */
function scenariosGate(checks: AuthoringRequestChecks | null): ResultGate {
  const nameKey = gateKey('scenarios')
  if (checks === null) return notRun('scenarios', nameKey, null)
  const { outcome, items } = checks.scenarios
  if (outcome === 'notRun') return notRun('scenarios', nameKey, gateKey('waitsCompile'))
  const run = items.filter((item): item is StudioScenarioResult => item.outcome !== 'skipped')
  const failedCount = run.filter((item) => item.outcome === 'failed').length
  const failed = outcome === 'failed'
  return {
    key: 'scenarios',
    nameKey,
    tone: failed ? 'danger' : 'success',
    verdictKey: failed ? 'shell.studio.aiRequest.checks.failed' : 'shell.studio.aiRequest.checks.passed',
    summary: [
      failed
        ? failedCount > 0
          ? { key: gateKey('scenarios.fail'), values: { failed: failedCount, total: run.length } }
          : { key: gateKey('scenarios.runFailed'), values: {} }
        : run.length === 0
          ? { key: gateKey('scenarios.none'), values: {} }
          : counted(gateKey('scenarios.pass'), run.length),
    ],
    open: failed,
  }
}

/**
 * Proposed (#4012): the Acceptance criteria or Checklist row: how many of the review's outcomes are met. Not met when one
 * is not and Partly checked when the review could not check one. With no review, they are Not run while the review waits
 * for the checks, as its row says, and Not checked when no review will run. The plan's criteria may be none, and then
 * the row does not show.
 */
function outcomesGate(
  key: 'criteria' | 'checklist',
  nameKey: string,
  entries: RequestReview['criteria'] | null,
  planned: number,
  reviewWaits: boolean,
): ResultGate | null {
  if (entries === null) {
    if (planned === 0) return null
    if (reviewWaits) return notRun(key, nameKey, gateKey('review.waits'))
    return { key, nameKey, tone: 'muted', verdictKey: gateKey('notChecked'), summary: [], open: false }
  }
  if (entries.length === 0) return null
  const met = entries.filter((entry) => entry.outcome === 'met').length
  const notMet = entries.some((entry) => entry.outcome === 'notMet')
  const skipped = entries.some((entry) => entry.outcome === 'skipped')
  return {
    key,
    nameKey,
    tone: notMet ? 'danger' : skipped ? 'attention' : 'success',
    verdictKey: gateKey(notMet ? 'notMet' : skipped ? 'partlyChecked' : 'met'),
    summary: [{ key: gateKey('outcomes'), values: { met, total: entries.length } }],
    open: notMet || skipped,
  }
}

/**
 * Proposed (#4012): the Findings row, the first of Review: Changes requested while a blocking finding is open, else No changes requested, with how
 * many findings are left to look at. A ready or accepted request with no review was not reviewed, and `isAuthor` picks its
 * words. On a failed request whose review did not run, the review waits for the checks.
 */
function reviewGate(request: AuthoringRequest, review: RequestReview | null, isAuthor: boolean): ResultGate {
  const nameKey = gateKey('findings')
  if (review === null) {
    if (request.state !== 'ready' && request.state !== 'accepted') {
      return notRun('review', nameKey, gateKey('review.waits'))
    }
    return {
      key: 'review',
      nameKey,
      tone: 'muted',
      verdictKey: 'shell.studio.aiRequest.review.notReviewed',
      summary: [
        {
          key: isAuthor
            ? 'shell.studio.aiRequest.review.notReviewedAuthor'
            : 'shell.studio.aiRequest.review.notReviewedOther',
          values: {},
        },
      ],
      open: false,
    }
  }
  const findings = reviewFindings(review)
  const blocking = findings.filter((finding) => finding.severity === 'blocking').length
  const suggestions = findings.length - blocking
  const requested = review.outcome === 'findings' || blocking > 0
  return {
    key: 'review',
    nameKey,
    tone: requested ? 'attention' : 'success',
    verdictKey: requested ? 'shell.studio.aiRequest.review.findings' : 'shell.studio.aiRequest.review.passed',
    summary: [
      ...(blocking > 0 ? [counted(gateKey('review.blocking'), blocking)] : []),
      ...(suggestions > 0 ? [counted(gateKey('review.suggestions'), suggestions)] : []),
    ],
    open: requested,
  }
}

/**
 * Proposed (#4012): the findings a review leaves to look at, blocking ones first: those of a review that asked for changes,
 * else its open ones, the suggestions of a review that passed.
 */
export function reviewFindings(review: RequestReview): RequestReview['findings'] {
  const findings = review.outcome === 'findings' ? review.findings : review.open
  return [...findings].sort(
    (first, second) => Number(second.severity === 'blocking') - Number(first.severity === 'blocking'),
  )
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
    return 'shell.studio.aiRequest.failure.unfinished'
  }
  return (
    failureKeys[`${ended.kind}:${ended.outcome}`] ??
    failureKeys[ended.outcome!] ??
    'shell.studio.aiRequest.failure.unfinished'
  )
}

/**
 * What the Result item of a request shows, from its steps: the newest `check` step that has checks, the newest review after
 * it that gave a verdict, and Proposed (#4012) the rows of Checks and review they make, in the order the request ran
 * them, in two groups: what a machine checked and what the review judged. `isAuthor` picks the words of a review that did not run. See docs/reference/ai-authoring-in-studio.md#checks-and-review.
 */
export function requestResult(request: AuthoringRequest, isAuthor: boolean): RequestResult {
  const steps = request.steps ?? []
  const checkIndex = steps.findLastIndex((step) => step.kind === 'check' && step.checks !== null)
  const checks = checkIndex < 0 ? null : (steps[checkIndex].checks as AuthoringRequestChecks)
  const verdict = steps
    .slice(checkIndex + 1)
    .findLast((step) => step.kind === 'review' && (step.outcome === 'passed' || step.outcome === 'findings'))
  const review = (verdict?.checks as AuthoringRequestReviewChecks | null | undefined)?.review ?? null
  // The review waits for the checks on a request that has not reached it, as its row says.
  const reviewWaits = review === null && request.state !== 'ready' && request.state !== 'accepted'
  const checkGates = [compileGate(checks), packagesGate(checks), scenariosGate(checks)]
  const reviewGates = [
    reviewGate(request, review, isAuthor),
    outcomesGate(
      'criteria',
      'shell.studio.aiRequest.plan.checks',
      review?.criteria ?? null,
      request.plan?.checks.length ?? 0,
      reviewWaits,
    ),
    outcomesGate('checklist', 'shell.studio.aiRequest.plan.checklist', review?.checklist ?? null, 1, reviewWaits),
  ].filter((gate): gate is ResultGate => gate !== null)
  return { checks, review, checkGates, reviewGates, failureKey: failureKeyOf(request, steps) }
}

/** A part of a request's page, see docs/reference/ai-authoring-in-studio.md#the-feed. */
export type FeedKey = 'plan' | 'work' | 'parts' | 'result'

/**
 * The parts of a request's page in order, see docs/reference/ai-authoring-in-studio.md#the-feed. Plan shows while AI writes
 * it, once it exists and when the request failed before it was approved. Work shows once the plan is approved, or Parts
 * once a split is. Result shows on an accepted request and on a ready or failed one that has checks.
 */
export function requestFeed(request: AuthoringRequest): FeedKey[] {
  const feed: FeedKey[] = []
  const approved = request.approvedAt !== null
  if (request.state === 'planning' || request.plan !== null || (request.state === 'failed' && !approved)) {
    feed.push('plan')
  }
  // Proposed (#4012): a split request shows its Parts in place of Work, as it has no draft of its own.
  if (approved) {
    feed.push(isSplitRequest(request) ? 'parts' : 'work')
  }
  const hasChecks =
    (request.state === 'ready' || request.state === 'failed') && requestResult(request, false).checks !== null
  // Proposed (#4012): a split request has no Result of its own, as it has no draft: each part has its own.
  if ((request.state === 'accepted' && !isSplitRequest(request)) || hasChecks) {
    feed.push('result')
  }
  return feed
}

/** Proposed (#4012): whether a request is a split request, whose read route gives its parts. */
export function isSplitRequest(request: AuthoringRequest): boolean {
  return request.parts !== undefined
}

/**
 * Proposed (#4012): how many parts of a split request are done, which are those accepted or that found no change is
 * needed, and how many it has.
 */
export function partsDone(request: AuthoringRequest): { done: number; count: number } {
  const parts = request.parts ?? []
  return {
    done: parts.filter((part) => part.state === 'accepted' || part.state === 'noChange').length,
    count: parts.length,
  }
}

/** The part where a failure stopped the request: Plan before its approval and Work after it, or null. */
export function stoppedPart(request: AuthoringRequest): 'plan' | 'work' | null {
  if (request.state !== 'failed') return null
  return request.approvedAt === null ? 'plan' : 'work'
}

/** The steps that asked for another plan, oldest first, each with its comment as its summary. */
export function planChanges(request: AuthoringRequest): (AuthoringRequestStep & { summary: string })[] {
  return (request.steps ?? []).filter(
    (step): step is AuthoringRequestStep & { summary: string } =>
      step.kind === 'planChange' && step.summary !== null && step.summary !== '',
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
  'review:passed': 'shell.studio.aiRequest.review.passed',
  'review:findings': 'shell.studio.aiRequest.review.findings',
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
    const check = checksSummary(step)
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
