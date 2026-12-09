import { apiFetch } from './api'
import { fillText } from './fillText'
import { formatDuration } from './formatValue'
import { parseRecordJson, type RecordProblem } from './records'
import type { ActionMeaning, AxisAction } from './menuActions'
import type { StatusTone } from './statusTones'

/** The states of a process instance, as the inspection API's `state` filter takes them. */
export const instanceStates = ['running', 'waiting', 'completed', 'failed', 'cancelled'] as const

/** The states of a task, see docs/reference/process-states.md#task-states. */
export const taskStates = ['open', 'completed', 'closed', 'cancelled', 'expired'] as const

/** The kinds of a call's attempt, see docs/reference/process-inspection.md#attempts. */
export const attemptKinds = ['attempt', 'lookup'] as const

/** The outcomes of an attempt or a lookup, see docs/reference/process-inspection.md#attempts. */
export const attemptOutcomes = ['succeeded', 'retryable', 'unknown', 'failed', 'found', 'notFound'] as const

/** The tone of a known state, or `neutral` for a state this build does not know. */
function toneOf(tones: Record<string, StatusTone>, state: string): StatusTone {
  return Object.hasOwn(tones, state) ? tones[state] : 'neutral'
}

/** The text of a known state under `prefix`, or the state as the API sends it when this build does not know it. */
function textOf(t: (key: string) => string, prefix: string, known: readonly string[], state: string): string {
  return known.includes(state) ? t(`${prefix}${state}`) : state
}

const instanceTones: Record<(typeof instanceStates)[number], StatusTone> = {
  running: 'neutral',
  waiting: 'neutral',
  completed: 'success',
  failed: 'danger',
  cancelled: 'muted',
}

/** The tone of an instance state, see docs/reference/shared-widgets.md#which-widget. An unknown state is `neutral`. */
export function stateTone(state: string): StatusTone {
  return toneOf(instanceTones, state)
}

/** The platform text of an instance state. A state this build does not know shows as the API sends it. */
export function stateText(t: (key: string) => string, state: string): string {
  return textOf(t, 'shell.inspector.states.', instanceStates, state)
}

/**
 * The run states of a step, the vocabulary of its state on the graph, see
 * docs/reference/process-inspector-widget.md#process-graph. A step not reached has none.
 */
export const runStates = [
  'done',
  'running',
  'waiting',
  'waitingForEvent',
  'waitingForPerson',
  'failed',
  'cancelled',
] as const

/** The run state of a step. */
export type RunState = (typeof runStates)[number]

const runTones: Record<RunState, StatusTone> = {
  done: 'success',
  running: 'neutral',
  waiting: 'neutral',
  waitingForEvent: 'neutral',
  waitingForPerson: 'attention',
  failed: 'danger',
  cancelled: 'muted',
}

/** The tone of a run state. An unknown state is `neutral`. */
export function runStateTone(state: string): StatusTone {
  return toneOf(runTones, state)
}

/** The platform text of a run state. A state this build does not know shows as sent. */
export function runStateText(t: (key: string) => string, state: string): string {
  return textOf(t, 'shell.inspector.runStates.', runStates, state)
}

const attemptTones: Record<(typeof attemptOutcomes)[number], StatusTone> = {
  succeeded: 'success',
  found: 'success',
  failed: 'danger',
  retryable: 'muted',
  notFound: 'muted',
  unknown: 'attention',
}

/** The tone of an attempt's outcome. An unknown outcome is `neutral`. */
export function attemptOutcomeTone(outcome: string): StatusTone {
  return toneOf(attemptTones, outcome)
}

/** The platform text of an attempt's outcome. An outcome this build does not know shows as sent. */
export function attemptOutcomeText(t: (key: string) => string, outcome: string): string {
  return textOf(t, 'shell.inspector.attemptOutcomes.', attemptOutcomes, outcome)
}

/** The types of a step, see docs/reference/process-inspection.md#instance-detail. */
export const stepTypes = [
  'decision',
  'task',
  'operation',
  'subProcess',
  'timer',
  'waitEvent',
  'parallel',
  'repeat',
  'end',
] as const

/** The platform text of a step's type. A type this build does not know shows as sent. */
export function stepTypeText(t: (key: string) => string, type: string): string {
  return textOf(t, 'shell.inspector.stepTypes.', stepTypes, type)
}

/** The kinds of a start that no person made, see docs/reference/process-inspection.md#instance-detail. */
export const startKinds = ['trigger', 'endpoint', 'schedule', 'parent'] as const

/** The platform text of a start kind that no person made. A kind this build does not know shows as sent. */
export function startKindText(t: (key: string) => string, kind: string): string {
  return textOf(t, 'shell.inspector.startKinds.', startKinds, kind)
}

/**
 * The text of a process's title in the reader's language, or its name where the release gives none. The release
 * catalog answers the key, and a catalog without it answers the key itself, see docs/reference/shared-widgets.md#which-widget.
 */
export function processTitle(t: (key: string) => string, titleKey: string, name: string): string {
  const text = t(titleKey)
  return text === titleKey ? name : text
}

/**
 * The words of a step's event in the reader's language: the text of its label where the release texts have the key, else
 * the event's name, or `undefined` for a step that names no event. A catalog without the key answers the key itself, see
 * docs/reference/process-inspector-widget.md#instance-page.
 */
export function eventText(t: (key: string) => string, step: GraphStep | undefined): string | undefined {
  const labelKey = step?.eventLabelKey
  if (labelKey) {
    const text = t(labelKey)
    if (text !== labelKey) {
      return text
    }
  }
  return step?.event ?? undefined
}

/** The states of a process call, see docs/reference/process-inspection.md#instance-detail. */
export const callStates = ['pending', 'sending', 'unknown', 'succeeded', 'failed', 'cancelled'] as const

const callTones: Record<(typeof callStates)[number], StatusTone> = {
  pending: 'neutral',
  sending: 'neutral',
  unknown: 'attention',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'muted',
}

/** The tone of a call state. An unknown state is `neutral`. */
export function callStateTone(state: string): StatusTone {
  return toneOf(callTones, state)
}

/** The platform text of a call state. A state this build does not know shows as the API sends it. */
export function callStateText(t: (key: string) => string, state: string): string {
  return textOf(t, 'shell.inspector.callStates.', callStates, state)
}

const taskTones: Record<(typeof taskStates)[number], StatusTone> = {
  open: 'attention',
  completed: 'success',
  closed: 'muted',
  cancelled: 'muted',
  expired: 'muted',
}

/** The tone of a task state. An unknown state is `neutral`. */
export function taskStateTone(state: string): StatusTone {
  return toneOf(taskTones, state)
}

/** The platform text of a task state. A state this build does not know shows as the API sends it. */
export function taskStateText(t: (key: string) => string, state: string): string {
  return textOf(t, 'shell.inspector.taskStates.', taskStates, state)
}

/**
 * Where a run's state comes in History's State sort: Failed, then Waiting, Running and Done, see
 * docs/reference/process-inspector-widget.md#instance-page. A cancelled run comes last.
 */
export function historyStateRank(state: RunState): number {
  switch (state) {
    case 'failed':
      return 0
    case 'waiting':
    case 'waitingForPerson':
    case 'waitingForEvent':
      return 1
    case 'running':
      return 2
    case 'done':
      return 3
    case 'cancelled':
      return 4
  }
}

/** The code of a failed step or attempt with its values, see docs/reference/process-inspection.md#step-errors-in-inspection. */
export interface StepProblem {
  code: string
  values: Record<string, number>
}

/** The codes of a step problem, see docs/reference/process-inspection.md#step-errors-in-inspection. */
export const stepProblems = [
  'unavailable',
  'serverError',
  'refused',
  'timeout',
  'notSent',
  'exception',
  'expressionFailed',
  'writeRefused',
] as const

/**
 * The words of a row's error in the reader's language: the platform text of its `problem`, with `timeout`'s `seconds` as a length of time,
 * or the stored `error` for a row with no `problem` and for a code this build does not know.
 */
export function problemText(
  t: (key: string) => string,
  locale: string,
  problem: StepProblem | null | undefined,
  error: string | null,
): string | null {
  if (!problem || !(stepProblems as readonly string[]).includes(problem.code)) {
    return error
  }
  return fillText(t(`shell.stepProblem.${problem.code}`), {
    seconds: formatDuration((problem.values.seconds ?? 0) * 1000, locale, t),
  })
}

/**
 * The process and the instance an instance detail path names, such as
 * `/api/apps/StepApp/processes/Submit/instances/{id}`, or `null` when the path is not one.
 */
export function inspectTarget(inspectPath: string): { process: string; instanceId: string } | null {
  const match = /\/processes\/([^/]+)\/instances\/([^/]+)$/.exec(inspectPath)
  return match ? { process: decodeURIComponent(match[1]), instanceId: decodeURIComponent(match[2]) } : null
}

/** What the inspection API answers when the signed-in user may not inspect the process. */
export const forbidden = 'forbidden'

/** An instance in the list of a process's instances. `endedAt` is `null` until it is completed or failed. */
export interface InstanceListItem {
  id: string
  /** The subject the instance runs for, or `null` when its process has no subject. */
  subjectId: string | null
  /** The subject's display field value, or `null` without a subject or when the user may not read it. */
  subjectLabel: string | null
  state: string
  /** The step the instance runs next, or waits on. */
  step: string
  releaseId: string
  /** The number of the instance's release in the release history, or `null` when the release has no history row. */
  releaseNumber: number | null
  createdAt: string
  endedAt: string | null
}

/** One page of the instances of a process. */
export interface InstancePage {
  items: InstanceListItem[]
  page: number
  pageSize: number
  totalCount: number
}

/**
 * A transition to the step `next`. `on` is a decision branch's index, `otherwise` for the fallback, a task outcome or
 * `timeout`, and `null` for an operation. `branch` is a decision branch's name. `labelKey` is the key of the label of a
 * branch or an outcome. `after` is a timeout's duration as the process file writes it, such as `PT1H`. Each is `null`
 * where it does not apply, see docs/reference/process-inspection.md#instance-detail.
 */
export interface GraphTransition {
  next: string
  on: string | null
  branch: string | null
  labelKey: string | null
  after: string | null
}

/**
 * Proposed (#4408, D155): the completion rule of a `parallel` block step (`all` | `any` | `count` | `condition`) or a
 * multi-person `task` step (`all` | `any` | `majority` | `count`) on the inspection graph.
 */
export interface BlockCompletion {
  rule: 'all' | 'any' | 'majority' | 'count' | 'condition'
  count?: number
}

/**
 * A step of the graph. `labelKey` is the key of the step's label, or `null` when it has none. `event` is the name of the
 * event a `waitEvent` step waits for or a `raiseEvent` step raises, and `eventLabelKey` the key of that event's label, or
 * `null` when it has none. Both are `null` for any other step.
 * `block` and `branch` are set for steps inside a block, see docs/reference/process-inspection.md#instance-detail.
 */
export interface GraphStep {
  name: string
  type: string
  labelKey: string | null
  event: string | null
  eventLabelKey: string | null
  transitions: GraphTransition[]
  /** Planned for M38: name of the enclosing `parallel` or `repeat` block, or `null` for a top-level step. */
  block?: string | null
  /** Planned for M38: name of the branch inside a `parallel` block, or `null` in a repeat or top-level step. */
  branch?: string | null
  /** Proposed (#4408, D155): completion rule of a `parallel` block step. */
  completion?: BlockCompletion | null
}

/**
 * Planned for M38: one path started by a `parallel` or `repeat` block, see
 * docs/reference/process-inspection.md#instance-detail.
 */
export interface InstancePath {
  id: string
  parentPathId: string | null
  block: string
  branch: string | null
  pass: number | null
  state: string
  step: string
  revision: number
  createdAt: string
  endedAt: string | null
  commands: string[]
}

/** One field a run changed. A `hidden` change has no values, see docs/reference/process-inspection.md#values-and-masking. */
export interface RunChange {
  field: string
  before: unknown
  after: unknown
  hidden: boolean
}

/**
 * One person or address a notification reached. `kind` is `user`, `role` or `email`. `name` is `null` for a `hidden`
 * address, and `id` is a user's id.
 */
export interface RunRecipient {
  kind: string
  name: string | null
  id: string | null
  hidden: boolean
}

/**
 * What a run made, with each part `null` where it made none, see docs/reference/process-inspection.md#instance-detail.
 * The shapes are for the Output tab: `changes` are the record's changed fields, `event` the event it raised with its
 * fields, `notified` the people it reached with the channels and the subject's text key, and `created` the record it made.
 */
export interface RunMade {
  changes: RunChange[] | null
  event: { name: string; fields: InstanceValue[] } | null
  notified: { to: RunRecipient[]; channels: string[]; subject: string } | null
  created: { entity: string; id: string } | null
}

/** One occurrence of a step in the instance's history. */
export interface PathEntry {
  step: string
  startedAt: string
  finishedAt: string
  decision: string | null
  output: unknown
  error: string | null
  /** The code of `error`, or `null` when the entry has none. */
  problem: StepProblem | null
  /** The trace id of the run that wrote the entry, or `null` when it stored none. */
  traceId: string | null
  /** The record fields a decision's conditions read, `null` for another run and for an entry stored before the engine kept them. */
  read?: InstanceValue[] | null
  /** What the run made. A detail from before the API sent it has none. */
  made?: RunMade
  /** Planned for M38: id of the block path this row belongs to, or `null` for the root path. */
  pathId?: string | null
  /** Planned for M38: pass number when the row ran inside a `repeat` block, else `null`. */
  pass?: number | null
}

/**
 * A task of the instance. `outcome`, `completedBy`, `completedById` and `completedAt` are `null` while it is open.
 * `assigneeId` is a user assignee's id, or the id of the person who claimed a role task, and `null` while no one holds it.
 */
export interface InstanceTask {
  id: string
  step: string
  assigneeKind: string
  assignee: string
  assigneeId: string | null
  state: string
  outcome: string | null
  completedBy: string | null
  completedById: string | null
  createdAt: string
  dueAt: string | null
  completedAt: string | null
  /** Planned for M38: id of the block path this task belongs to, or `null` for the root path. */
  pathId?: string | null
  /** Planned for M38: pass number when the task ran inside a `repeat` block, else `null`. */
  pass?: number | null
  /** Planned for M38: operator commands allowed on this task, such as `cancel`. */
  commands?: string[]
}

/** The request of a connector call's last sending attempt. `body` is the text sent, `null` when none was. */
export interface CallRequest {
  method: string
  url: string
  query: Record<string, string>
  headers: Record<string, string>
  body: string | null
  truncated: boolean
}

/** The response of the outside system to an attempt. `body` is the text received, `null` when none came. */
export interface CallResponse {
  status: number
  headers: Record<string, string>
  body: string | null
  truncated: boolean
}

/** An attempt or reconciliation lookup of a call. `kind` is `attempt` or `lookup`. */
export interface CallAttempt {
  kind: string
  number: number
  startedAt: string
  finishedAt: string
  outcome: string
  httpStatus: number | null
  error: string | null
  /** The code of `error`, or `null` when the row has none. */
  problem: StepProblem | null
  /** The trace id of the run that wrote the row, or `null` when it stored none. */
  traceId: string | null
  /** The outside system's answer, or `null` when the attempt got none and where the masking rule hides it. */
  response?: CallResponse | null
}

/** An output the operation of a resolvable call declares. `type` is the field type, such as `text` or `decimal`. */
export interface CallOutput {
  name: string
  type: string
  required: boolean
}

/**
 * A connector or package call of the instance. A connector call has `connector`, and a package call
 * has `package` and `version`. `input` is `null`, and `inputHidden` true, when the user may not see it.
 * The numbers in `input` are source text, so a decimal keeps its digits.
 */
export interface InstanceCall {
  id: string
  kind: string
  step: string
  connector?: string
  package?: string
  version?: string
  /** Whether the package operation is idempotent. Only a package call has it. */
  idempotent?: boolean
  operation: string
  state: string
  attempts: CallAttempt[]
  input: unknown
  inputHidden: boolean
  /** The request of a connector call, or `null` when the call kept none and where the masking rule hides it. */
  request?: CallRequest | null
  /** The values a package call's operation returned, or `null` where it returned none and where the masking rule hides them. */
  returned?: Record<string, unknown> | null
  /** Whether the signed-in user may resolve the call now. The server decides. */
  resolvable: boolean
  /** The outputs the operation declares. Only a resolvable call has them. */
  outputs?: CallOutput[]
  /** Planned for M38: id of the block path this call belongs to, or `null` for the root path. */
  pathId?: string | null
  /** Planned for M38: pass number when the call ran inside a `repeat` block, else `null`. */
  pass?: number | null
}

/** A named value of an instance's input or result. `value` is source text for a number, and `hidden` marks a value the reader may not read. */
export interface InstanceValue {
  name: string
  value: unknown
  hidden: boolean
}

/**
 * Planned for M38: one of the instance's variables, in the order the pinned release declares them, with its `type` and
 * whether it is a `list`, see docs/reference/process-inspection.md#instance-detail.
 */
export interface InstanceVariable extends InstanceValue {
  type: string
  list: boolean
}

/** The instance that started this one, with the sub-process step of the parent that did so. */
export interface InstanceParent {
  id: string
  process: string
  processTitleKey: string
  step: string
}

/** An instance that a sub-process step of this instance started. `endedAt` is `null` until it ends. */
export interface SubProcess {
  id: string
  process: string
  processTitleKey: string
  /** The sub-process step of this instance that started the child. */
  step: string
  state: string
  createdAt: string
  endedAt: string | null
}

/**
 * Who or what started an instance. `kind` is `person`, `trigger`, `endpoint`, `schedule` or `parent`. `name` and `id` are
 * `null` where the detail gives none, and `via` is the text key of the action's label for a person.
 */
export interface InstanceStartedBy {
  kind: string
  name: string | null
  id: string | null
  via: string | null
}

/**
 * One instance of a process, the graph of the release it is pinned to, its path, its tasks and its calls.
 * `parent` and `subProcesses` name only the instances whose process the user may inspect. `studio` is the
 * application and the resource that open the process in Studio, for a person who may author the application.
 */
export interface InstanceDetail {
  id: string
  process: string
  /** The text key of the process's title in the release the instance is pinned to. */
  processTitleKey: string
  /** The subject the instance runs for, or `null` when its process has no subject. */
  subjectId: string | null
  /** The entity of the subject record, or `null` without a subject. */
  subjectEntity: string | null
  /** The subject's display field value, or `null` without a subject or when the user may not read it. */
  subjectLabel: string | null
  releaseId: string
  /** The number of the instance's release in the release history, or `null` when the release has no history row. */
  releaseNumber: number | null
  state: string
  step: string
  /** The time the timer step that the instance waits on goes on, or `null` when the instance does not wait on a timer. */
  timerDueAt: string | null
  createdAt: string
  endedAt: string | null
  /** Who started the instance, or `null` for an instance started before Axis recorded its starter. */
  startedBy: InstanceStartedBy | null
  /** The parameters the instance started with, or `null` for a process with a subject. */
  input: InstanceValue[] | null
  /** The end step and the values the instance ended with once it is completed, else `null`. `values` is `null` for an instance that completed before the engine kept them. */
  result: { step: string; values: InstanceValue[] | null } | null
  studio: { app: string; resource: string } | null
  graph: { start: string; steps: GraphStep[] }
  path: PathEntry[]
  /** Planned for M38: paths started by `parallel` and `repeat` blocks, ordered by `createdAt`, then `id`. */
  paths?: InstancePath[]
  /** Planned for M38: the instance's variables, in the order the pinned release declares them. */
  variables?: InstanceVariable[]
  tasks: InstanceTask[]
  calls: InstanceCall[]
  parent: InstanceParent | null
  subProcesses: SubProcess[]
  /** The operator commands the signed-in user may take on the instance now, such as `cancel` and `retry`. */
  commands: string[]
}

/** One run of a step: the rows of the path that belong together, numbered among the runs of the same step. */
export interface StepRun {
  step: string
  /** The run's number among the runs of its step, from 1. */
  number: number
  state: RunState
  entries: PathEntry[]
  startedAt: string | null
  /** When the run ended, or `null` while it runs or waits. */
  finishedAt: string | null
  /** Planned for M38: id of the block path this run belongs to, or `null` for the root path. */
  pathId?: string | null
}

/** The runs of an instance, the state of each step's latest run and the ids of the transitions taken. */
export interface InstanceRuns {
  runs: StepRun[]
  runStates: Map<string, RunState>
  taken: Set<string>
}

/** The id of a step's transition on the graph, from the step's name and the transition's place among its transitions. */
export function transitionId(step: string, index: number): string {
  return `${step}|${index}`
}

/**
 * Proposed (#4408, D155): picks the most actionable run state when a step ran across several passes of a `repeat`
 * block: `failed` > `waitingForPerson` > `waitingForEvent` > `waiting` > `running` > `done` > `cancelled`.
 */
const runStatePriority: Record<RunState, number> = {
  failed: 0,
  waitingForPerson: 1,
  waitingForEvent: 2,
  waiting: 3,
  running: 4,
  done: 5,
  cancelled: 6,
}

/** Known `onError` kinds from docs/reference/processes.md#error-paths. */
export const errorPathKinds = ['call', 'record', 'expression', 'limit', 'any'] as const

/** Proposed (#4408, D155): the `onError` kind carried by a transition's `on` (`error:<kind>`), or `null` otherwise. */
export function errorPathKind(on: string | null | undefined): string | null {
  return on?.startsWith('error:') ? on.slice('error:'.length) : null
}

/** Proposed (#4408, D155): plain-language label for an `onError` transition kind in the reader's language. */
export function errorPathText(t: (key: string) => string, kind: string): string {
  return (errorPathKinds as readonly string[]).includes(kind)
    ? t(`shell.inspector.graph.error.${kind}`)
    : t('shell.inspector.graph.error.any')
}

export function aggregateRunState(states: readonly RunState[]): RunState | undefined {
  let best: RunState | undefined
  for (const state of states) {
    if (best === undefined || runStatePriority[state] < runStatePriority[best]) {
      best = state
    }
  }
  return best
}

/**
 * Proposed (#4408, D155): effective run state per step across `scopedRuns`. Takes the latest run state per
 * `(step, pathId)` first so a retry on the same path replaces an earlier failure, then aggregates across distinct
 * paths of the same step by severity. Shared by `stepRuns` and `InstanceDiagram`'s per-pass filter.
 */
export function runStatesForRuns(scopedRuns: readonly StepRun[]): Map<string, RunState> {
  const latestByStepAndPath = new Map<string, { step: string; state: RunState }>()
  for (const run of scopedRuns) {
    latestByStepAndPath.set(`${run.step}\0${run.pathId ?? ''}`, { step: run.step, state: run.state })
  }
  const statesByStep = new Map<string, RunState[]>()
  for (const { step, state } of latestByStepAndPath.values()) {
    const list = statesByStep.get(step)
    if (list) list.push(state)
    else statesByStep.set(step, [state])
  }
  const runStates = new Map<string, RunState>()
  for (const [step, list] of statesByStep.entries()) {
    const state = aggregateRunState(list)
    if (state !== undefined) {
      runStates.set(step, state)
    }
  }
  return runStates
}

/**
 * Proposed (#4408, D155): transition ids taken across `scopedRuns` (shared by `stepRuns` and `InstanceDiagram`'s
 * per-pass filter so taken edges always follow one mechanism).
 */
export function takenForRuns(instance: InstanceDetail, scopedRuns: readonly StepRun[]): Set<string> {
  const taken = new Set<string>()
  for (const run of scopedRuns) {
    const { after } = adjacentRuns(instance, scopedRuns, run)
    if (after !== undefined) {
      const place = takenPlace(instance, run, after.step)
      if (place !== undefined) {
        taken.add(transitionId(run.step, place))
      }
    }
  }
  return taken
}
/** Whether an instance or path state is still live (running or waiting). */
export const isActivePathState = (state: string): boolean => state === 'running' || state === 'waiting'

/** Whether a step run state has not ended yet. */
const isOpenRunState = (state: RunState): boolean =>
  state === 'running' || state === 'waiting' || state === 'waitingForEvent' || state === 'waitingForPerson'

/**
 * Proposed (#4408, D155): the active steps an instance is currently running or waiting at. When a block has active
 * child paths, those leaf steps are returned in path order; otherwise the root step is returned while the instance is
 * running or waiting.
 */
export function activePathSteps(instance: InstanceDetail): { id: string; branch?: string }[] {
  const paths = instance.paths ?? []
  const activeParents = new Set(paths.filter((path) => isActivePathState(path.state)).map((path) => path.parentPathId))
  const leaves = paths.filter((path) => isActivePathState(path.state) && !activeParents.has(path.id))
  if (leaves.length > 0) {
    const seen = new Set<string>()
    const result: { id: string; branch?: string }[] = []
    for (const path of leaves) {
      if (!seen.has(path.step)) {
        seen.add(path.step)
        result.push({ id: path.step, branch: path.branch ?? undefined })
      }
    }
    return result
  }
  if (isActivePathState(instance.state)) {
    return [{ id: instance.step }]
  }
  return []
}

/**
 * Proposed (#4408, D155): the runs immediately before and after `run` along its own path (`pathId`). For the first run
 * on a child path, `before` falls back to the enclosing block's run so "Came from" points to the block that started it.
 */
export function adjacentRuns(
  instance: InstanceDetail,
  runs: readonly StepRun[],
  run: StepRun,
): { before: StepRun | undefined; after: StepRun | undefined } {
  const pathKey = run.pathId ?? null
  const along = runs.filter((candidate) => (candidate.pathId ?? null) === pathKey)
  const place = along.indexOf(run)
  if (place === -1) {
    return { before: undefined, after: undefined }
  }
  const pathMeta = pathKey === null ? undefined : instance.paths?.find((candidate) => candidate.id === pathKey)
  const before =
    place > 0
      ? along[place - 1]
      : pathMeta
        ? runs.findLast((candidate) => candidate.step === pathMeta.block)
        : undefined
  return { before, after: along[place + 1] }
}

/**
 * The runs of an instance, worked out from its path, see docs/reference/process-inspector-widget.md#process-graph. A run
 * starts at a path row whose step differs from the row before on the same path, or that follows a failed row of the
 * same step, so a task's created row and its completion row are one run. A run is failed when its last row has an error.
 * The run at a path's current step takes that path's state and has no end while running or waiting, and every other run
 * is done. A path's current step with no row yet has a run of its own. A transition is taken when a run of its step is
 * followed by a run of its target on the same path.
 */
export function stepRuns(instance: InstanceDetail): InstanceRuns {
  const grouped: { pathId: string | null; entries: PathEntry[] }[] = []
  const lastByPath = new Map<string, { pathId: string | null; entries: PathEntry[] }>()
  for (const entry of instance.path) {
    const pathId = entry.pathId ?? null
    const key = pathId ?? ''
    const last = lastByPath.get(key)
    const before = last?.entries.at(-1)
    if (last && before && before.step === entry.step && !before.error && !before.problem) {
      last.entries.push(entry)
    } else {
      const group = { pathId, entries: [entry] }
      grouped.push(group)
      lastByPath.set(key, group)
    }
  }
  const types = new Map(instance.graph.steps.map((step) => [step.name, step.type]))
  const stateFor = (step: string, pathState: string): RunState => {
    switch (pathState) {
      case 'running':
        return 'running'
      case 'waiting': {
        const type = types.get(step)
        if (type === 'task') return 'waitingForPerson'
        if (type === 'parallel' || type === 'repeat') return 'waiting'
        return 'waitingForEvent'
      }
      case 'failed':
        return 'failed'
      case 'cancelled':
        return 'cancelled'
      default:
        return 'done'
    }
  }
  const pathHeads = new Map<string, { step: string; state: string; createdAt: string | null; endedAt: string | null }>([
    ['', { step: instance.step, state: instance.state, createdAt: null, endedAt: instance.endedAt }],
  ])
  for (const path of instance.paths ?? []) {
    pathHeads.set(path.id, {
      step: path.step,
      state: path.state,
      createdAt: path.createdAt,
      endedAt: path.endedAt,
    })
  }
  const lastIndexByPath = new Map<string, number>()
  grouped.forEach((group, index) => lastIndexByPath.set(group.pathId ?? '', index))

  const counts = new Map<string, number>()
  const runs = grouped.map((group, index): StepRun => {
    const step = group.entries[0]!.step
    const key = group.pathId ?? ''
    const number = (counts.get(step) ?? 0) + 1
    counts.set(step, number)
    const last = group.entries.at(-1)!
    const head = pathHeads.get(key)
    const isHead = head !== undefined && index === lastIndexByPath.get(key) && step === head.step
    const state: RunState = isHead ? stateFor(step, head.state) : last.error || last.problem ? 'failed' : 'done'
    return {
      step,
      number,
      state,
      entries: group.entries,
      startedAt: group.entries[0]!.startedAt,
      finishedAt: isOpenRunState(state) ? null : isHead && head.endedAt ? head.endedAt : last.finishedAt,
      pathId: group.pathId,
    }
  })

  for (const [key, head] of pathHeads.entries()) {
    const lastIndex = lastIndexByPath.get(key)
    const lastRun = lastIndex === undefined ? undefined : runs[lastIndex]
    if (lastRun?.step !== head.step) {
      const state = stateFor(head.step, head.state)
      const number = (counts.get(head.step) ?? 0) + 1
      counts.set(head.step, number)
      runs.push({
        step: head.step,
        number,
        state,
        entries: [],
        startedAt: head.createdAt,
        finishedAt: isOpenRunState(state) ? null : head.endedAt,
        pathId: key === '' ? null : key,
      })
    }
  }

  const runStates = runStatesForRuns(runs)
  const taken = takenForRuns(instance, runs)
  return { runs, runStates, taken }
}

/**
 * The place among its step's transitions of the one `run` took to the step `next`: the only one to that target, else
 * the one whose `on` matches the run's `error:<kind>` (falling back to `error:any`), or its last `decision`, else the
 * first. `undefined` when the step has none to `next`.
 */
function takenPlace(instance: InstanceDetail, run: StepRun, next: string): number | undefined {
  const transitions = instance.graph.steps.find((step) => step.name === run.step)?.transitions ?? []
  const leading = transitions.flatMap((transition, place) => (transition.next === next ? [place] : []))
  if (leading.length === 1) {
    return leading[0]
  }
  const last = run.entries.at(-1)
  const decision = last?.decision
  const errorKind =
    last?.output !== null &&
    typeof last?.output === 'object' &&
    'error' in last.output &&
    typeof (last.output as { error?: unknown }).error === 'string'
      ? `error:${(last.output as { error: string }).error}`
      : null
  if (errorKind !== null) {
    return (
      leading.find((candidate) => transitions[candidate]!.on === errorKind) ??
      leading.find((candidate) => transitions[candidate]!.on === 'error:any') ??
      leading[0]
    )
  }
  if (run.state === 'failed') {
    return leading.find((candidate) => errorPathKind(transitions[candidate]!.on) !== null) ?? leading[0]
  }
  return leading.find((candidate) => transitions[candidate]!.on === decision) ?? leading[0]
}

/** The transition `run` took to the step `next`, chosen as {@link stepRuns} chooses the transitions taken. */
export function takenTransition(instance: InstanceDetail, run: StepRun, next: string): GraphTransition | undefined {
  const place = takenPlace(instance, run, next)
  return place === undefined
    ? undefined
    : instance.graph.steps.find((step) => step.name === run.step)?.transitions[place]
}

/** The tasks, calls and sub-processes of one run, see {@link runParts}. */
export interface RunParts {
  tasks: InstanceTask[]
  calls: InstanceCall[]
  subProcesses: SubProcess[]
}

/**
 * Proposed (#4408, D155): expected pass count recorded at runtime on a run of a `forEach` or `times` repeat block, in its
 * latest history output (`output.totalPasses`), or `null` for `while` / `until` repeats whose pass count is not known
 * upfront. Shared by `InstanceDiagram`, which reads the block's latest run, and `StepRunPanel`, which reads the run shown.
 */
export function repeatTotalPasses(run: StepRun | undefined): number | null {
  const output = run?.entries.at(-1)?.output
  if (output !== null && typeof output === 'object' && 'totalPasses' in output) {
    // `fetchInstance` parses numbers as source text via `parseRecordJson`, so accept both numbers and integer strings.
    const raw = (output as { totalPasses?: unknown }).totalPasses
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw !== '' ? Number(raw) : NaN
    if (Number.isInteger(value) && value >= 0) {
      return value
    }
  }
  return null
}

/**
 * Proposed (#4408, D155): the chain of `InstancePath` rows from outermost ancestor to `pathId`.
 * Returns an empty array for the root path (`null` / `undefined`) or an unknown id.
 */
export function pathChain(instance: InstanceDetail, pathId: string | null | undefined): InstancePath[] {
  if (!pathId) {
    return []
  }
  const byId = new Map((instance.paths ?? []).map((path) => [path.id, path]))
  const chain: InstancePath[] = []
  let cur: string | null = pathId
  let guard = 0
  while (cur !== null && guard < 16) {
    guard++
    const path = byId.get(cur)
    if (path === undefined) break
    chain.unshift(path)
    cur = path.parentPathId
  }
  return chain
}

/**
 * Proposed (#4408, D155): human-readable label for a child path (`pathId`), walking `parentPathId` from outer to inner
 * (e.g. `finance`, `Pass 2`, or `finance / Pass 2`). Returns `null` for the root path or an unknown id.
 */
export function pathLabel(
  instance: InstanceDetail,
  pathId: string | null | undefined,
  t: (key: string) => string,
): string | null {
  const parts = pathChain(instance, pathId).map((path) => pathName(path, t))
  return parts.length > 0 ? parts.join(' / ') : null
}

/**
 * Proposed (#4408, D155): where a run on `pathId` ran, as its Branch and its Pass: the branch names and the pass numbers
 * along its path, outer first, each joined with ` / `, or `null` where it ran in none. A pass reads `{pass} of {total}`
 * when its block's run records `totalPasses`. Shared by the run panel's Overview and History's Branch and Pass columns.
 */
export function runPlace(
  instance: InstanceDetail,
  runs: readonly StepRun[],
  pathId: string | null | undefined,
  t: (key: string) => string,
): { branch: string | null; pass: string | null } {
  const chain = pathChain(instance, pathId)
  const branches = chain.flatMap((path) => (path.branch !== null ? [path.branch] : []))
  const passes = chain.flatMap((path) => {
    if (path.pass === null) return []
    const total = repeatTotalPasses(
      runs.findLast((candidate) => candidate.step === path.block && (candidate.pathId ?? null) === path.parentPathId),
    )
    return [total !== null ? fillText(t('shell.inspector.run.passOf'), { pass: path.pass, total }) : String(path.pass)]
  })
  return {
    branch: branches.length > 0 ? branches.join(' / ') : null,
    pass: passes.length > 0 ? passes.join(' / ') : null,
  }
}

/** Proposed (#4408, D155): the name of one path: a branch's name, or `Pass {pass}` for a pass of a `repeat`. */
export function pathName(path: InstancePath, t: (key: string) => string): string {
  return path.branch ?? fillText(t('shell.inspector.graph.passLabel'), { pass: path.pass ?? 0 })
}

/** Proposed (#4408, D155): the order of a `repeat` block's passes, by pass number, in the diagram and the run panel. */
export const byPass = (left: InstancePath, right: InstancePath): number => (left.pass ?? 0) - (right.pass ?? 0)

/**
 * The author's text of a label key in the reader's language, or `undefined` when the release has none: the catalog answers
 * a key it does not hold with the key itself. Shared by the run panel's Branch and Outcome and the diagram's labels.
 */
export function authoredText(t: (key: string) => string, labelKey: string | null | undefined): string | undefined {
  if (!labelKey) {
    return undefined
  }
  const text = t(labelKey)
  return text === labelKey ? undefined : text
}

/**
 * The author's label of a task outcome in the reader's language when the release has it, else the outcome's name.
 */
export function outcomeLabel(
  step: GraphStep | undefined,
  outcome: string | null | undefined,
  t: (key: string) => string,
): string | null {
  if (!outcome) {
    return null
  }
  const labelKey = step?.transitions.find((transition) => transition.on === outcome)?.labelKey
  return authoredText(t, labelKey) ?? outcome
}

/** The rule names a completion text key ends with, as in `shell.inspector.graph.completionAllProgress`. */
export type CompletionRuleName = 'All' | 'Any' | 'Majority' | 'CountOne' | 'Count' | 'Condition'

/**
 * Proposed (#4408, D155): the words of a rule of completion with its progress, shared by a `parallel` block's header
 * (its branches) and a task for several people (its people). `key` names the text of each rule; each text may use
 * `{done}` (also as `{answered}`), `{total}` and `{count}`. With nothing counted yet, a count above the total is kept.
 */
export function completionText(
  t: (key: string) => string,
  completion: BlockCompletion | null | undefined,
  done: number,
  total: number,
  key: (rule: CompletionRuleName) => string,
): string {
  const asked = completion?.count ?? 1
  const count = total === 0 ? asked : Math.min(asked, total)
  const values = { done, answered: done, total, count }
  switch (completion?.rule ?? 'all') {
    case 'any':
      return fillText(t(key('Any')), values)
    case 'majority':
      return fillText(t(key('Majority')), values)
    case 'count':
      return fillText(t(key(count === 1 ? 'CountOne' : 'Count')), values)
    case 'condition':
      return fillText(t(key('Condition')), values)
    default:
      return fillText(t(key('All')), values)
  }
}

/**
 * Proposed (#4408, D155): a `parallel` block's completion rule and progress, on its header in the diagram and as its run's
 * Completion in the run panel.
 * Branches skipped by `when` have no path row and do not count toward `total`, see docs/reference/process-blocks.md.
 */
export function parallelProgress(
  completion: BlockCompletion | null | undefined,
  paths: readonly InstancePath[],
  t: (key: string) => string,
): string {
  const total = paths.length
  const done = paths.filter((path) => path.state === 'completed').length
  return completionText(
    t,
    completion,
    done,
    total,
    (rule) => `shell.inspector.graph.completion${rule}${total === 0 ? '' : 'Progress'}`,
  )
}

/**
 * Proposed (#4408, D155): a `repeat` block's pass progress, on its header in the diagram and as its run's Completion in the
 * run panel.
 * Shows `{done} of {total} done` (with `, {active} active` when passes are open) for `forEach` / `times` when
 * `totalPasses` is known, and falls back to open-ended counts (`{done} done, {active} active`, `{count} passes done`,
 * or `0 passes`) for `while` / `until` so conditional repeats never imply a fixed total.
 */
export function repeatProgress(
  paths: readonly InstancePath[],
  totalPasses: number | null,
  blockState: RunState | undefined,
  t: (key: string) => string,
): string | undefined {
  const done = paths.filter((path) => path.state === 'completed').length
  const active = paths.filter((path) => isActivePathState(path.state)).length
  if (totalPasses !== null) {
    if (totalPasses === 0 && paths.length === 0) {
      return t('shell.inspector.graph.repeatZeroPasses')
    }
    return active > 0
      ? fillText(t('shell.inspector.graph.repeatProgressActive'), { done, total: totalPasses, active })
      : fillText(t('shell.inspector.graph.repeatProgress'), { done, total: totalPasses })
  }
  if (paths.length === 0) {
    return blockState !== undefined ? t('shell.inspector.graph.repeatZeroPasses') : undefined
  }
  if (active > 0) {
    return fillText(t('shell.inspector.graph.repeatOpenProgressActive'), { done, active })
  }
  if (blockState === 'waiting' || blockState === 'running') {
    return fillText(t('shell.inspector.graph.repeatOpenProgress'), { done })
  }
  return done === 1
    ? t('shell.inspector.graph.repeatOnePassDone')
    : fillText(t('shell.inspector.graph.repeatPassesDone'), { count: done })
}

/**
 * Proposed (#4408, D155): the paths that a run of a `parallel` or `repeat` block started, in the detail's order: those of
 * the block that the run's own path reached (`parentPathId`), started while the run was open.
 */
export function blockRunPaths(instance: InstanceDetail, run: StepRun): InstancePath[] {
  const from = run.startedAt === null ? null : Date.parse(run.startedAt)
  const to = run.finishedAt === null ? null : Date.parse(run.finishedAt)
  return (instance.paths ?? [])
    .filter((path) => {
      const at = Date.parse(path.createdAt)
      return (
        path.block === run.step &&
        path.parentPathId === (run.pathId ?? null) &&
        (from === null || at >= from) &&
        (to === null || at <= to)
      )
    })
    .sort(byPass)
}

/**
 * Proposed (#4408, D155): the runs of `step` on one path, `pathId`, the root path for `null`, in the order they began. A
 * run is numbered `(run 2)` only where its step ran more than once on its own path, and a run's tasks and calls are found
 * among these.
 */
export function stepRunsOnPath(runs: readonly StepRun[], step: string, pathId: string | null | undefined): StepRun[] {
  return runs.filter((candidate) => candidate.step === step && (candidate.pathId ?? null) === (pathId ?? null))
}

/**
 * The tasks, calls and sub-processes that belong to `run`, see docs/reference/process-inspector-widget.md#instance-page.
 * When `pathId` is present (M38), rows are scoped to the same path first so concurrent passes never mix; within a path,
 * each is matched by its step and its time: it belongs to the run of its step that began before it and after the step's
 * previous run ended, both ends exclusive. A task or a sub-process uses its `createdAt`, and a call its first attempt's
 * start. A call with no attempts yet belongs to the step's last run.
 */
export function runParts(instance: InstanceDetail, runs: readonly StepRun[], run: StepRun): RunParts {
  const runPathId = run.pathId ?? null
  const samePath = (itemPathId: string | null | undefined): boolean =>
    itemPathId === undefined || (itemPathId ?? null) === runPathId
  const own = stepRunsOnPath(runs, run.step, run.pathId)
  const place = own.indexOf(run)
  const after = own[place - 1]?.finishedAt ?? null
  const before = own[place + 1]?.startedAt ?? null
  const inside = (time: string | undefined): boolean => {
    if (time === undefined) {
      return place === own.length - 1
    }
    const at = Date.parse(time)
    return (after === null || at > Date.parse(after)) && (before === null || at < Date.parse(before))
  }
  return {
    tasks: instance.tasks.filter((task) => task.step === run.step && samePath(task.pathId) && inside(task.createdAt)),
    calls: instance.calls.filter(
      (call) => call.step === run.step && samePath(call.pathId) && inside(call.attempts[0]?.startedAt),
    ),
    subProcesses: instance.subProcesses.filter((child) => child.step === run.step && inside(child.createdAt)),
  }
}

/**
 * The words of why a run failed, in the reader's language, see docs/reference/process-inspector-widget.md#instance-page:
 * the last row of the run with a `problem` or an `error`, else the last attempt with one of the run's last failed call.
 * `null` when the run holds neither.
 */
export function runProblem(
  t: (key: string) => string,
  locale: string,
  instance: InstanceDetail,
  runs: readonly StepRun[],
  run: StepRun,
): string | null {
  const entry = run.entries.findLast((row) => row.problem || row.error)
  if (entry) {
    return problemText(t, locale, entry.problem, entry.error)
  }
  const call = runParts(instance, runs, run).calls.findLast((row) => row.state === 'failed')
  const attempt = call?.attempts.findLast((row) => row.problem || row.error)
  return attempt ? problemText(t, locale, attempt.problem, attempt.error) : null
}

/** The operator commands the instance page offers. */
export const instanceCommands = ['cancel', 'retry'] as const

/** An operator command the instance page offers. */
export type InstanceCommand = (typeof instanceCommands)[number]

/**
 * The row or heading actions of an item, one for each command of `known` that its `allowed` lists, in `known`'s order, see
 * docs/reference/tables.md#tables. `look` gives a command's text key and its meaning, which gives its icon. A command the
 * build does not know is left out. The instance's commands, a dead letter's and a path's or a task's are built with it.
 */
export function commandActions<C extends string>(
  known: readonly C[],
  allowed: readonly string[],
  look: (command: C) => { labelKey: string; meaning?: ActionMeaning },
  onCommand: (command: C) => void,
  testId: (command: C) => string,
): AxisAction[] {
  return known
    .filter((command) => allowed.includes(command))
    .map((command) => ({
      key: command,
      ...look(command),
      onClick: () => onCommand(command),
      attributes: { 'data-testid': testId(command) },
    }))
}

/** Proposed (#4408, D155): the operator commands a path or a task of a group offers on its own. */
export const partCommands = ['cancel'] as const

/** Proposed (#4408, D155): an operator command a path or a task offers on its own. */
export type PartCommand = (typeof partCommands)[number]

/** Proposed (#4408, D155): the text key of a path's command, which names a branch's or a pass's: Cancel branch or Cancel pass. */
export const pathCommandKey = (path: InstancePath) => (command: PartCommand) =>
  `shell.inspector.commands.${command}${path.branch !== null ? 'Branch' : 'Pass'}`

/** Proposed (#4408, D155): the text key of a task's command: Cancel task. */
export const taskCommandKey = (command: PartCommand) => `shell.inspector.commands.${command}Task`

/** The outcome of an operator command, or the problem the server reported. */
export type CommandResult = { ok: true } | { ok: false; problem: RecordProblem }

/** The operator commands the dead letter list offers. */
export const deadLetterCommands = ['redeliver', 'discard'] as const

/** An operator command the dead letter list offers. */
export type DeadLetterCommand = (typeof deadLetterCommands)[number]

/**
 * The row actions of a dead letter, one for each command it lists, see docs/reference/tables.md#tables. Redeliver and
 * Discard take their icons from their meanings. Both dead letter lists build their rows with it.
 */
export function deadLetterActions(
  item: DeadLetterItem,
  onCommand: (command: DeadLetterCommand) => void,
  testIdPrefix: string,
): AxisAction[] {
  return commandActions(
    deadLetterCommands,
    item.commands,
    (command) => ({
      labelKey: `shell.inspector.commands.${command}`,
      meaning: command === 'redeliver' ? 'redeliver' : 'remove',
    }),
    onCommand,
    (command) => `${testIdPrefix}-dead-letter-${command}-${item.id}`,
  )
}

/**
 * A dead letter in the list of a process's dead letters. The ids that its kind lacks are `null`.
 * `commands` holds the operator commands the signed-in user may take on it now. The server decides.
 */
export interface DeadLetterItem {
  id: string
  kind: string
  eventId: string | null
  triggerId: string | null
  processInstanceId: string | null
  emailId: string | null
  webhookId: string | null
  occurrenceAt: string | null
  attempts: number
  lastError: string
  state: string
  reason: string | null
  settledBy: string | null
  createdAt: string
  settledAt: string | null
  commands: string[]
}

/** One page of the dead letters of a process. */
export interface DeadLetterPage {
  items: DeadLetterItem[]
  page: number
  pageSize: number
  totalCount: number
}

/**
 * Whether retrying the instance needs a warning. It does when a call on the instance's current step
 * has failed, and that call is a package call whose operation is not `idempotent: true`. Such an
 * operation may have acted before it failed.
 */
export function retryWarns(instance: InstanceDetail): boolean {
  return instance.calls.some(
    (call) =>
      call.step === instance.step && call.state === 'failed' && call.kind === 'package' && call.idempotent !== true,
  )
}

/**
 * Loads one page of the instances of a process, newest first. `query` holds the inspection API's
 * `state`, `page` and `pageSize`. A 403 returns {@link forbidden}. A 401 shows the sign-in prompt and throws,
 * as any other failure does.
 */
export async function fetchInstances(
  instancesPath: string,
  query: string,
  signal?: AbortSignal,
): Promise<InstancePage | typeof forbidden> {
  const response = await apiFetch(`${instancesPath}${query ? `?${query}` : ''}`, { signal })
  if (response.status === 403) {
    return forbidden
  }
  if (!response.ok) {
    throw new Error(`Loading the instances of '${instancesPath}' failed with status ${response.status}.`)
  }
  return (await response.json()) as InstancePage
}

/**
 * Loads one instance in any state, or returns `null` when the process has none with the id. A 403
 * returns {@link forbidden}. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function fetchInstance(
  instancesPath: string,
  id: string,
  signal?: AbortSignal,
): Promise<InstanceDetail | null | typeof forbidden> {
  const response = await apiFetch(`${instancesPath}/${id}`, { signal })
  if (response.status === 404) {
    return null
  }
  if (response.status === 403) {
    return forbidden
  }
  if (!response.ok) {
    throw new Error(`Loading the instance '${id}' of '${instancesPath}' failed with status ${response.status}.`)
  }
  // A call's input holds field values, so every number is source text. The counts are numbers again.
  const detail = parseRecordJson<InstanceDetail>(await response.text())
  const optionalNumber = (value: number | null | undefined) => (value == null ? value : Number(value))
  return {
    ...detail,
    releaseNumber: detail.releaseNumber === null ? null : Number(detail.releaseNumber),
    graph: {
      ...detail.graph,
      steps: detail.graph.steps.map((step) =>
        step.completion?.count === undefined
          ? step
          : { ...step, completion: { ...step.completion, count: Number(step.completion.count) } },
      ),
    },
    ...(detail.paths !== undefined && {
      paths: detail.paths.map((path) => ({
        ...path,
        pass: optionalNumber(path.pass) ?? null,
        revision: Number(path.revision),
      })),
    }),
    path: detail.path.map((entry) =>
      entry.pass === undefined ? entry : { ...entry, pass: optionalNumber(entry.pass) ?? null },
    ),
    tasks: detail.tasks.map((task) =>
      task.pass === undefined ? task : { ...task, pass: optionalNumber(task.pass) ?? null },
    ),
    calls: detail.calls.map((call) => ({
      ...call,
      ...(call.pass !== undefined && { pass: optionalNumber(call.pass) ?? null }),
      attempts: call.attempts.map((attempt) => ({
        ...attempt,
        number: Number(attempt.number),
        httpStatus: attempt.httpStatus === null ? null : Number(attempt.httpStatus),
      })),
    })),
  }
}

/** Reads a 400, 403, 404 or 409 answer as the problem, or returns `null` for any other status. */
async function readProblem(response: Response): Promise<CommandResult | null> {
  if (![400, 403, 404, 409].includes(response.status)) {
    return null
  }
  const problem = JSON.parse(await response.text()) as Partial<RecordProblem>
  return {
    ok: false,
    problem: { status: response.status, title: problem.title ?? '', errors: problem.errors ?? {} },
  }
}

/**
 * Proposed (#4408, D155): a part of an instance that a command acts on alone, one path a block started or one task of a
 * group, see docs/reference/process-operator-commands.md#cancel-one-path-or-one-task.
 */
export interface CommandTarget {
  kind: 'paths' | 'tasks'
  id: string
}

/**
 * Sends an operator command to an instance, or to one of its paths or tasks when `target` names one, with the reason the
 * audit keeps. A 400, 403, 404 or 409 comes back as the problem. A 401 shows the sign-in prompt and throws, as any other
 * failure does.
 */
export async function sendCommand(
  instancesPath: string,
  id: string,
  command: InstanceCommand,
  reason: string,
  target?: CommandTarget,
): Promise<CommandResult> {
  const part = target === undefined ? '' : `/${target.kind}/${target.id}`
  const response = await apiFetch(`${instancesPath}/${id}${part}/${command}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (response.ok) {
    return { ok: true }
  }
  const problem = await readProblem(response)
  if (problem) {
    return problem
  }
  throw new Error(
    `Sending '${command}' to the instance '${id}'${part} of '${instancesPath}' failed with status ${response.status}.`,
  )
}

/**
 * Loads one page of the dead letters of a process, newest first. `query` holds the dead letter API's
 * `state`, `page` and `pageSize`. A 403 returns {@link forbidden}. A 401 shows the sign-in prompt and throws,
 * as any other failure does.
 */
export async function fetchDeadLetters(
  deadLettersPath: string,
  query: string,
  signal?: AbortSignal,
): Promise<DeadLetterPage | typeof forbidden> {
  const response = await apiFetch(`${deadLettersPath}${query ? `?${query}` : ''}`, { signal })
  if (response.status === 403) {
    return forbidden
  }
  if (!response.ok) {
    throw new Error(`Loading the dead letters of '${deadLettersPath}' failed with status ${response.status}.`)
  }
  return (await response.json()) as DeadLetterPage
}

/**
 * Sends an operator command to a dead letter with the reason the audit keeps. A 400, 403, 404 or 409
 * comes back as the problem. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function sendDeadLetterCommand(
  deadLettersPath: string,
  id: string,
  command: DeadLetterCommand,
  reason: string,
): Promise<CommandResult> {
  const response = await apiFetch(`${deadLettersPath}/${id}/${command}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  if (response.ok) {
    return { ok: true }
  }
  const problem = await readProblem(response)
  if (problem) {
    return problem
  }
  throw new Error(
    `Sending '${command}' to the dead letter '${id}' of '${deadLettersPath}' failed with status ${response.status}.`,
  )
}

/**
 * Sends the resolve of an `unknown` call. `body` is the text {@link buildResolveBody} wrote. A 400,
 * 403, 404 or 409 comes back as the problem. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function resolveCall(
  instancesPath: string,
  instanceId: string,
  callId: string,
  body: string,
): Promise<CommandResult> {
  const response = await apiFetch(`${instancesPath}/${instanceId}/calls/${callId}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  if (response.ok) {
    return { ok: true }
  }
  const problem = await readProblem(response)
  if (problem) {
    return problem
  }
  throw new Error(
    `Resolving the call '${callId}' of the instance '${instanceId}' of '${instancesPath}' failed with status ${response.status}.`,
  )
}
