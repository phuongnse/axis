import { apiFetch } from './api'
import { fillText } from './fillText'
import { formatDuration } from './formatValue'
import { parseRecordJson, type RecordProblem } from './records'
import type { AxisAction } from './menuActions'
import type { StatusTone } from './statusTones'
import { authoredText } from './texts'

/** The states of a process instance, as the inspection API's `state` filter takes them. */
export const instanceStates = ['running', 'waiting', 'completed', 'failed', 'cancelled'] as const

/** The states of a task, see docs/reference/process-states.md#task-states. */
export const taskStates = ['open', 'completed', 'cancelled', 'expired'] as const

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
  running: 'progress',
  waiting: 'progress',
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
  'waitingForEvent',
  'waitingForPerson',
  'waiting',
  'failed',
  'cancelled',
] as const

/** The run state of a step. */
export type RunState = (typeof runStates)[number]

const runTones: Record<RunState, StatusTone> = {
  done: 'success',
  running: 'progress',
  waitingForEvent: 'progress',
  waitingForPerson: 'attention',
  waiting: 'neutral',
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

/**
 * The kinds of error an `onError` entry names, see docs/reference/process-inspector-widget.md#process-graph (Error paths).
 */
export const errorPathKinds = ['call', 'record', 'expression', 'limit', 'any'] as const

const errorPrefix = 'error:'

/**
 * The kind of error a transition's `on` names, such as `call` for `error:call`, or `undefined` when `on` names no error.
 * See docs/reference/process-inspector-widget.md#process-graph (Error paths).
 */
export function errorPathKind(on: string | null): string | undefined {
  return on !== null && on.startsWith(errorPrefix) ? on.slice(errorPrefix.length) : undefined
}

/**
 * The platform text of an error kind, such as "Call error". A kind this build does not know shows as sent. See
 * docs/reference/process-inspector-widget.md#process-graph (Error paths).
 */
export function errorPathText(t: (key: string) => string, kind: string): string {
  return textOf(t, 'shell.inspector.errorPaths.', errorPathKinds, kind)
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
  return authoredText(t, titleKey) ?? name
}

/**
 * The words of a step's event in the reader's language: the text of its label where the release texts have the key, else
 * the event's name, or `undefined` for a step that names no event. A catalog without the key answers the key itself, see
 * docs/reference/process-inspector-widget.md#instance-page.
 */
export function eventText(t: (key: string) => string, step: GraphStep | undefined): string | undefined {
  return authoredText(t, step?.eventLabelKey) ?? step?.event ?? undefined
}

const eventPrefix = 'event:'

/**
 * The name of the event a transition of a `waitEvent` step with several events is on, or `undefined` for any other
 * transition.
 */
export function transitionEvent(transition: GraphTransition): string | undefined {
  return transition.on?.startsWith(eventPrefix) ? transition.on.slice(eventPrefix.length) : undefined
}

/**
 * The words of the events a wait waits for, joined by the locale's "or": the event of a step with one event, else the
 * label of each entry's event, or its name where it has none. `undefined` for a step that waits for no event.
 * See docs/reference/process-inspector-widget.md#process-graph.
 */
export function waitedEventsText(
  t: (key: string) => string,
  step: GraphStep | undefined,
  locale: string,
): string | undefined {
  if (step?.event) {
    return eventText(t, step)
  }
  const names = (step?.transitions ?? []).flatMap((transition) => {
    const name = transitionEvent(transition)
    return name === undefined ? [] : [authoredText(t, transition.labelKey) ?? name]
  })
  return names.length === 0 ? undefined : new Intl.ListFormat(locale, { type: 'disjunction' }).format(names)
}

/**
 * The words of the event a wait matched, named by `name` from the history output: the label of its entry where it has
 * one, else the entry's name. A name no entry has falls back to the step's own event, or to the name as it is.
 */
export function matchedEventText(t: (key: string) => string, step: GraphStep | undefined, name: string): string {
  const lower = name.toLowerCase()
  const entry = step?.transitions.find((transition) => transitionEvent(transition)?.toLowerCase() === lower)
  if (entry !== undefined) {
    return authoredText(t, entry.labelKey) ?? transitionEvent(entry) ?? name
  }
  return eventText(t, step) ?? name
}

/** The states of a process call, see docs/reference/process-inspection.md#instance-detail. */
export const callStates = ['pending', 'sending', 'unknown', 'succeeded', 'failed', 'cancelled'] as const

const callTones: Record<(typeof callStates)[number], StatusTone> = {
  pending: 'progress',
  sending: 'progress',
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
 * How severe a run state is, the lowest first: failed, waiting for a person, waiting for an event, waiting, running, done
 * and cancelled. History's State sort and a step's most severe state across paths read it, see
 * docs/reference/process-inspector-widget.md#process-graph. History's order, Failed, Waiting, Running and Done, still
 * holds, see docs/reference/process-inspector-widget.md#instance-page.
 */
export const runStateRank: Record<RunState, number> = {
  failed: 0,
  waitingForPerson: 1,
  waitingForEvent: 2,
  waiting: 3,
  running: 4,
  done: 5,
  cancelled: 6,
}

/** Whether a path or an instance in `state` is still active: it runs or waits. */
export function isActivePathState(state: string): boolean {
  return state === 'running' || state === 'waiting'
}

/** Whether a run in `state` is still open: it runs or waits, so it has no end. */
export function isOpenRunState(state: RunState): boolean {
  return state === 'running' || state === 'waitingForEvent' || state === 'waitingForPerson' || state === 'waiting'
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
  'limit',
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
 * where it does not apply, see docs/reference/process-inspection.md#instance-detail. `on` is `event:<name>` for an entry
 * of a `waitEvent` step with several events, and `labelKey` is then the key of that event's label.
 */
export interface GraphTransition {
  next: string
  on: string | null
  branch: string | null
  labelKey: string | null
  after: string | null
}

/**
 * A step of the graph, see docs/reference/process-inspection.md#instance-detail. `labelKey` is the key of the step's label, or `null` when it has none. `event` is the name of the
 * event a `waitEvent` step waits for or a `raiseEvent` step raises, and `eventLabelKey` the key of that event's label, or
 * `null` when it has none. Both are `null` for any other step, and for a `waitEvent` step with several events, whose
 * events are its transitions, see {@link transitionEvent}.
 */
export interface GraphStep {
  name: string
  type: string
  labelKey: string | null
  event: string | null
  eventLabelKey: string | null
  transitions: GraphTransition[]
  /** The `parallel` or `repeat` step this step sits in, or `null`/missing on the root path. */
  block?: string | null
  /** The branch of a `parallel` block this step sits in, or `null`/missing outside one. */
  branch?: string | null
  /** A `parallel` block's rule of completion, or `null`/missing for any other step. */
  completion?: { rule: string; count?: number } | null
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
  /** The path the row ran on, or `null`/missing on the root path, see docs/reference/process-inspection.md#instance-detail. */
  pathId?: string | null
  /** The pass of a `repeat` the row ran in, or `null`/missing outside one. */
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
  /** The path the task ran on, or `null`/missing on the root path, see docs/reference/process-inspection.md#instance-detail. */
  pathId?: string | null
  /** The pass of a `repeat` the task ran in, or `null`/missing outside one. */
  pass?: number | null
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
  /** The path the call ran on, or `null`/missing on the root path, see docs/reference/process-inspection.md#instance-detail. */
  pathId?: string | null
  /** The pass of a `repeat` the call ran in, or `null`/missing outside one. */
  pass?: number | null
}

/** A named value of an instance's input or result. `value` is source text for a number, and `hidden` marks a value the reader may not read. */
export interface InstanceValue {
  name: string
  value: unknown
  hidden: boolean
}

/**
 * A process variable of an instance, with its value under the reader's masking, see
 * docs/reference/process-inspection.md#instance-detail and docs/reference/process-inspection.md#values-and-masking.
 */
export interface InstanceVariable {
  name: string
  type: string
  list: boolean
  value: unknown
  hidden: boolean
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
 * A path that a `parallel` or `repeat` block started, see docs/reference/process-inspection.md#instance-detail. `branch`
 * is the branch of a `parallel` block and `pass` the pass of a `repeat`, each `null` where it does not apply.
 * `parentPathId` is the path of the block, `null` for a block on the root path.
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
  /** The process variables in declared order, or empty when the pinned release declares none. */
  variables: InstanceVariable[]
  studio: { app: string; resource: string } | null
  graph: { start: string; steps: GraphStep[] }
  path: PathEntry[]
  /** The paths that blocks started, in the order they began. A detail from before the API sent it has none. */
  paths?: InstancePath[]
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
  /** The path the run is on, or `null` on the root path. */
  pathId: string | null
  /** The pass of a `repeat` the run is in, or `null` outside one. */
  pass: number | null
}

/** A step the instance is at, on the path `pathId`, which is `null` for the root path. */
export interface CurrentStep {
  step: string
  pathId: string | null
}

/**
 * The runs of an instance, the state of each step on the graph, the ids of the transitions taken and the steps the
 * instance is at.
 */
export interface InstanceRuns {
  runs: StepRun[]
  runStates: Map<string, RunState>
  taken: Set<string>
  /** One step for each active path that waits on no other path, see {@link stepRuns}. */
  currents: CurrentStep[]
}

/** The id of a step's transition on the graph, from the step's name and the transition's place among its transitions. */
export function transitionId(step: string, index: number): string {
  return `${step}|${index}`
}

/**
 * A step's state on the graph: its latest run on each path, then the most severe of those by {@link runStateRank}. A
 * step with no run has none. See docs/reference/process-inspector-widget.md#process-graph (a repeat block's pass switcher).
 */
export function runStatesForRuns(runs: readonly StepRun[]): Map<string, RunState> {
  const latest = new Map<string, StepRun>()
  for (const run of runs) {
    latest.set(`${run.step}|${run.pathId ?? ''}`, run)
  }
  const states = new Map<string, RunState>()
  for (const run of latest.values()) {
    const state = states.get(run.step)
    if (state === undefined || runStateRank[run.state] < runStateRank[state]) {
      states.set(run.step, run.state)
    }
  }
  return states
}

/**
 * The ids of the transitions taken over `runs`: one is taken when a run of its step is followed, on the same path, by a
 * run of its target, see {@link stepRuns}. The Diagram works it out again over the runs of one pass, see
 * docs/reference/process-inspector-widget.md#process-graph (the pass switcher).
 */
export function takenForRuns(instance: InstanceDetail, runs: readonly StepRun[]): Set<string> {
  const taken = new Set<string>()
  const previous = new Map<string | null, StepRun>()
  for (const run of runs) {
    const from = previous.get(run.pathId)
    if (from !== undefined) {
      const place = takenPlace(instance, from, run.step)
      if (place !== undefined) {
        taken.add(transitionId(from.step, place))
      }
    }
    previous.set(run.pathId, run)
  }
  return taken
}

/**
 * The runs of an instance, worked out from its path and its paths, see
 * docs/reference/process-inspection.md#instance-detail and docs/reference/process-inspector-widget.md#process-graph. The
 * rows are grouped on each path alone. A run starts at a path row whose step differs from the row before on its path, or
 * that follows a failed row of the same step, so a task's created row and its completion row are one run. A run is failed
 * when its last row has an error. The last run of a path, at the path's step, takes the path's state and has no end,
 * and every other run is done. The root path takes the instance's state and step. A path with no row at its step yet has
 * an open run of its own. A block that waits on its paths is `waiting`. A transition is taken when a run of its step is
 * followed, on the same path, by a run of its target: the only one to that target, else the error path its history output
 * `{ error, next }` names (`error:<kind>`, then `error:any`), else the one whose `on` is the run's last `decision` or, for
 * a wait, the one its history output names, else the first. A step's state is its most severe
 * run state across paths, see {@link runStatesForRuns}. The instance is at one step for each active path that no other
 * active path is the parent of, which is its step alone for an instance with only a root path (Multiple active steps).
 */
export function stepRuns(instance: InstanceDetail): InstanceRuns {
  const paths = instance.paths ?? []
  const groups: { pathId: string | null; entries: PathEntry[] }[] = []
  const openGroups = new Map<string | null, { pathId: string | null; entries: PathEntry[] }>()
  for (const entry of instance.path) {
    const pathId = entry.pathId ?? null
    const last = openGroups.get(pathId)
    const before = last?.entries.at(-1)
    if (last && before && before.step === entry.step && !before.error) {
      last.entries.push(entry)
    } else {
      const group = { pathId, entries: [entry] }
      groups.push(group)
      openGroups.set(pathId, group)
    }
  }

  const types = new Map(instance.graph.steps.map((step) => [step.name, step.type]))
  const pathOf = new Map(paths.map((path) => [path.id, path]))
  // The state and the step of each path: the root's are the instance's. A path the entry is missing for has ended.
  const stateOf = (pathId: string | null): string =>
    pathId === null ? instance.state : (pathOf.get(pathId)?.state ?? 'completed')
  const stepOf = (pathId: string | null): string | undefined =>
    pathId === null ? instance.step : pathOf.get(pathId)?.step
  const open = (step: string, pathState: string): RunState => {
    switch (pathState) {
      case 'running':
        return 'running'
      case 'waiting': {
        const type = types.get(step)
        return type === 'parallel' || type === 'repeat'
          ? 'waiting'
          : type === 'task'
            ? 'waitingForPerson'
            : 'waitingForEvent'
      }
      case 'failed':
        return 'failed'
      case 'cancelled':
        return 'cancelled'
      default:
        return 'done'
    }
  }

  const lastOfPath = new Map<string | null, (typeof groups)[number]>()
  for (const group of groups) {
    lastOfPath.set(group.pathId, group)
  }
  const counts = new Map<string, number>()
  const runs = groups.map((group): StepRun => {
    const { pathId, entries } = group
    const step = entries[0]!.step
    const number = (counts.get(step) ?? 0) + 1
    counts.set(step, number)
    const last = entries.at(-1)!
    const current = lastOfPath.get(pathId) === group && step === stepOf(pathId)
    const state: RunState = current ? open(step, stateOf(pathId)) : last.error ? 'failed' : 'done'
    return {
      step,
      number,
      state,
      entries,
      startedAt: entries[0]!.startedAt,
      finishedAt: isOpenRunState(state) ? null : last.finishedAt,
      pathId,
      pass: entries[0]!.pass ?? (pathId === null ? null : (pathOf.get(pathId)?.pass ?? null)),
    }
  })
  // A path that is at a step with no row yet has an open run of its own: the root first, then each path in order.
  for (const pathId of [null, ...paths.map((path) => path.id)]) {
    const step = stepOf(pathId)
    if (step === undefined) {
      continue
    }
    const last = [...runs].reverse().find((run) => run.pathId === pathId)
    if (last?.step !== step) {
      counts.set(step, (counts.get(step) ?? 0) + 1)
      runs.push({
        step,
        number: counts.get(step)!,
        state: open(step, stateOf(pathId)),
        entries: [],
        startedAt: null,
        finishedAt: null,
        pathId,
        pass: pathId === null ? null : (pathOf.get(pathId)?.pass ?? null),
      })
    }
  }

  // The instance is at each active path that no other active path is the child of: a block's own path waits on its inner ones.
  const active = [
    { id: null as string | null, parent: null as string | null, step: instance.step, state: instance.state },
    ...paths.map((path) => ({
      id: path.id as string | null,
      parent: path.parentPathId,
      step: path.step,
      state: path.state,
    })),
  ].filter((path) => isActivePathState(path.state))
  const parents = new Set(active.filter((path) => path.id !== null).map((path) => path.parent))
  const leaves = active.filter((path) => !parents.has(path.id))
  const currents: CurrentStep[] =
    leaves.length > 0
      ? leaves.map((path) => ({ step: path.step, pathId: path.id }))
      : [{ step: instance.step, pathId: null }]
  return { runs, runStates: runStatesForRuns(runs), taken: takenForRuns(instance, runs), currents }
}

/**
 * The words of a path: "Pass {pass}" for a pass of a `repeat`, else its branch, else its block. The pass switcher and
 * the run chooser use it, see docs/reference/process-inspector-widget.md#process-graph.
 */
export function pathName(t: (key: string) => string, path: InstancePath): string {
  return path.pass !== null
    ? fillText(t('shell.inspector.graph.passLabel'), { pass: path.pass })
    : (path.branch ?? path.block)
}

/** A path as a choice, "{path} ({state})", such as "Pass 2 (Failed)". */
export function pathOptionText(t: (key: string) => string, path: InstancePath): string {
  return fillText(t('shell.inspector.run.pathOption'), { path: pathName(t, path), state: stateText(t, path.state) })
}

/**
 * The paths a block started on the path `run` is on, in pass order: its passes when it is a `repeat`.
 * `run` is the block's own run that shows, so the passes of another run of the block are left out.
 */
export function passesOf(
  instance: Pick<InstanceDetail, 'paths'>,
  block: string,
  run: StepRun | undefined,
): InstancePath[] {
  return (instance.paths ?? [])
    .filter((path) => path.block === block && (path.parentPathId ?? null) === (run?.pathId ?? null))
    .sort((a, b) => (a.pass ?? 0) - (b.pass ?? 0))
}

/**
 * The number of passes a `forEach` or `times` repeat will run, from the last row of its run whose `output` records
 * `totalPasses`, see docs/reference/process-tables.md#history-output. The record reader keeps a JSON number as its
 * source text, so numeric text counts. `null` for `while`, `until` and a run that has not recorded it.
 */
export function totalPasses(run: StepRun | undefined): number | null {
  for (const entry of [...(run?.entries ?? [])].reverse()) {
    const output = entry.output
    if (typeof output !== 'object' || output === null) {
      continue
    }
    const total = (output as { totalPasses?: unknown }).totalPasses
    const count = typeof total === 'string' && total.trim() !== '' ? Number(total) : total
    if (typeof count === 'number' && Number.isInteger(count) && count >= 0) {
      return count
    }
  }
  return null
}

/**
 * A repeat's pass progress, the note of its header, see docs/reference/process-inspector-widget.md#process-graph. A
 * total shows only where the repeat recorded one. A pass is done when it completed, and active while it runs or waits.
 * `undefined` for a block the instance never reached.
 */
export function repeatProgress(
  t: (key: string) => string,
  run: StepRun | undefined,
  passes: readonly InstancePath[],
): string | undefined {
  if (run === undefined) {
    return undefined
  }
  const done = passes.filter((path) => path.state === 'completed').length
  const active = passes.filter((path) => isActivePathState(path.state)).length
  const total = totalPasses(run)
  if (passes.length === 0 && (total === null || total === 0)) {
    return t('shell.inspector.graph.noPasses')
  }
  if (total !== null) {
    return active > 0
      ? fillText(t('shell.inspector.graph.passesOfTotalActive'), { done, total, active })
      : fillText(t('shell.inspector.graph.passesOfTotal'), { done, total })
  }
  if (active > 0) {
    return fillText(t('shell.inspector.graph.passesDoneActive'), { done, active })
  }
  if (isOpenRunState(run.state)) {
    return fillText(t('shell.inspector.graph.passesDone'), { done })
  }
  return done === 1
    ? t('shell.inspector.graph.onePassCompleted')
    : fillText(t('shell.inspector.graph.passesCompleted'), { count: done })
}

/** A branch of a `parallel` block: its name, its latest path, and whether the block skipped it. */
export interface BlockBranch {
  name: string
  path: InstancePath | undefined
  skipped: boolean
}

/**
 * The branches of a `parallel` block, see docs/reference/process-inspector-widget.md#process-graph and
 * docs/reference/process-blocks.md#parallel-step. A branch's name is a distinct `branch` of the graph steps whose `block`
 * is `block`, in graph order, which is the order the process declares them. Its `path` is the last entry of
 * `instance.paths` with that block and branch. It is `skipped` when the block was reached and no path began, which is
 * what a false `when` leaves.
 */
export function parallelBranches(instance: InstanceDetail, block: string, reached: boolean): BlockBranch[] {
  const names = new Set<string>()
  for (const step of instance.graph.steps) {
    if (step.block === block && step.branch !== null && step.branch !== undefined) {
      names.add(step.branch)
    }
  }
  const paths = instance.paths ?? []
  return [...names].map((name) => {
    const path = paths.findLast((candidate) => candidate.block === block && candidate.branch === name)
    return { name, path, skipped: reached && path === undefined }
  })
}

/**
 * The words of a `parallel` block's completion rule and, once a branch has run, its progress, see
 * docs/reference/process-inspector-widget.md#process-graph. A skipped branch is left out of `total`, and a `count` is at
 * most `total`, as docs/reference/process-blocks.md#parallel-step says. Only a completed branch is done. A `null`
 * completion is `all`. `undefined` for a rule this build does not know.
 */
export function completionText(
  t: (key: string) => string,
  completion: GraphStep['completion'],
  branches: readonly BlockBranch[],
): string | undefined {
  const started = branches.some((branch) => branch.path !== undefined)
  // Before any branch has run, no branch is known to be skipped, so the total is every declared branch.
  const total = started ? branches.filter((branch) => !branch.skipped).length : branches.length
  const done = branches.filter((branch) => branch.path?.state === 'completed').length
  const values = { done, total }
  const word = (key: string, extra: Record<string, number> = {}) =>
    fillText(t(`shell.inspector.graph.${key}${started ? 'Progress' : ''}`), { ...values, ...extra })
  switch (completion?.rule ?? 'all') {
    case 'all':
      return word('needsAll')
    case 'any':
      return word('needsAny')
    case 'count': {
      const count = Math.min(completion?.count ?? 1, total)
      return count === 1 ? word('needsOne') : word('needsCount', { count })
    }
    case 'condition':
      return word('untilCondition')
    default:
      return undefined
  }
}

/**
 * What a wait's last history row says it matched: the `event` of an entry, or `timeout` when the wait timed out. Only a
 * string `event` and a `true` `timeout` are kept. `undefined` when the row holds no output or no object.
 * See docs/reference/process-inspector-widget.md#process-graph.
 */
export function waitOutput(run: StepRun): { event?: string; timeout?: boolean } | undefined {
  const output = run.entries.at(-1)?.output
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return undefined
  }
  const { event, timeout } = output as { event?: unknown; timeout?: unknown }
  return {
    ...(typeof event === 'string' ? { event } : {}),
    ...(timeout === true ? { timeout: true } : {}),
  }
}

/** Whether a transition's `on` is the one a run took: the same `on`, or the same `event:` name ignoring letter case. */
function sameOn(transitionOn: string | null, on: string | null): boolean {
  if (transitionOn === null || on === null) {
    return transitionOn === on
  }
  return (
    transitionOn === on ||
    (transitionOn.startsWith(eventPrefix) &&
      on.startsWith(eventPrefix) &&
      transitionOn.slice(eventPrefix.length).toLowerCase() === on.slice(eventPrefix.length).toLowerCase())
  )
}

/**
 * The error kind a run's last history output records for the step `next`, from its `{ error, next }`. `undefined` for any
 * other output, or when the output leads to another step.
 */
function errorOutputKind(run: StepRun, next: string): string | undefined {
  const output = run.entries.at(-1)?.output
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return undefined
  }
  const { error, next: target } = output as { error?: unknown; next?: unknown }
  return typeof error === 'string' && target === next ? error : undefined
}

/**
 * The place among its step's transitions of the one `run` took to the step `next`: the only one to that target, else the
 * error path its history output names, `error:<kind>` and then `error:any`, see
 * docs/reference/process-inspector-widget.md#process-graph (Error paths). Else the one whose `on` is the run's last
 * `decision` or, for a wait, the one its history output names, else the first. `undefined` when the step has none to `next`.
 */
function takenPlace(instance: InstanceDetail, run: StepRun, next: string): number | undefined {
  const transitions = instance.graph.steps.find((step) => step.name === run.step)?.transitions ?? []
  const leading = transitions.flatMap((transition, place) => (transition.next === next ? [place] : []))
  if (leading.length === 1) {
    return leading[0]
  }
  const kind = errorOutputKind(run, next)
  if (kind !== undefined) {
    const onKind = leading.find((candidate) => transitions[candidate]!.on === `${errorPrefix}${kind}`)
    const onAny = leading.find((candidate) => transitions[candidate]!.on === `${errorPrefix}any`)
    const onError = onKind ?? onAny
    if (onError !== undefined) {
      return onError
    }
  }
  const wait = waitOutput(run)
  const waitOn = wait?.timeout ? 'timeout' : wait?.event !== undefined ? `${eventPrefix}${wait.event}` : undefined
  const on = run.entries.at(-1)?.decision ?? waitOn ?? null
  return leading.find((candidate) => sameOn(transitions[candidate]!.on, on)) ?? leading[0]
}

/** The transition `run` took to the step `next`, chosen as {@link stepRuns} chooses the transitions taken. */
export function takenTransition(instance: InstanceDetail, run: StepRun, next: string): GraphTransition | undefined {
  const place = takenPlace(instance, run, next)
  return place === undefined
    ? undefined
    : instance.graph.steps.find((step) => step.name === run.step)?.transitions[place]
}

/**
 * The run before `run` on its path, or for a path's first run the last run of the path's block on the path that holds the
 * block, if it began before. `undefined` for the first run of the root path. See
 * docs/reference/process-inspector-widget.md#process-graph (Multiple active steps).
 */
export function runBefore(instance: InstanceDetail, runs: readonly StepRun[], run: StepRun): StepRun | undefined {
  const place = runs.indexOf(run)
  const before = runs.slice(0, place).findLast((candidate) => candidate.pathId === run.pathId)
  if (before !== undefined || run.pathId === null) {
    return before
  }
  const path = instance.paths?.find((candidate) => candidate.id === run.pathId)
  if (path === undefined) {
    return undefined
  }
  return runs
    .filter(
      (candidate) =>
        candidate.step === path.block &&
        candidate.pathId === path.parentPathId &&
        (candidate.startedAt === null ||
          run.startedAt === null ||
          Date.parse(candidate.startedAt) <= Date.parse(run.startedAt)),
    )
    .at(-1)
}

/** The run after `run` on its path, or `undefined` for the path's last run. */
export function runAfter(runs: readonly StepRun[], run: StepRun): StepRun | undefined {
  return runs.slice(runs.indexOf(run) + 1).find((candidate) => candidate.pathId === run.pathId)
}

/** The tasks, calls and sub-processes of one run, see {@link runParts}. */
export interface RunParts {
  tasks: InstanceTask[]
  calls: InstanceCall[]
  subProcesses: SubProcess[]
}

/**
 * The tasks, calls and sub-processes that belong to `run`, see docs/reference/process-inspector-widget.md#instance-page.
 * The detail does not link them to a path row, so each is matched by its step and its time: it belongs to the run of its
 * step that began before it and after the step's previous run ended, both ends exclusive. A task or a sub-process uses
 * its `createdAt`, and a call its first attempt's start. A call with no attempts yet belongs to the step's last run.
 */
export function runParts(instance: InstanceDetail, runs: readonly StepRun[], run: StepRun): RunParts {
  const own = runs.filter((candidate) => candidate.step === run.step && candidate.pathId === run.pathId)
  const onPath = (row: { pathId?: string | null }): boolean => (row.pathId ?? null) === run.pathId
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
    tasks: instance.tasks.filter((task) => task.step === run.step && onPath(task) && inside(task.createdAt)),
    calls: instance.calls.filter(
      (call) => call.step === run.step && onPath(call) && inside(call.attempts[0]?.startedAt),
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
  return deadLetterCommands
    .filter((command) => item.commands.includes(command))
    .map((command) => ({
      key: command,
      labelKey: `shell.inspector.commands.${command}`,
      meaning: command === 'redeliver' ? ('redeliver' as const) : ('remove' as const),
      onClick: () => onCommand(command),
      attributes: { 'data-testid': `${testIdPrefix}-dead-letter-${command}-${item.id}` },
    }))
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
  const pass = <T extends { pass?: number | null }>(row: T): T =>
    row.pass === undefined ? row : { ...row, pass: row.pass === null ? null : Number(row.pass) }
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
    path: detail.path.map(pass),
    ...(detail.paths === undefined
      ? {}
      : { paths: detail.paths.map((path) => ({ ...pass(path), revision: Number(path.revision) })) }),
    tasks: detail.tasks.map(pass),
    calls: detail.calls.map((call) => ({
      ...pass(call),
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
 * Sends an operator command to an instance with the reason the audit keeps. A 400, 403, 404 or 409
 * comes back as the problem. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function sendCommand(
  instancesPath: string,
  id: string,
  command: InstanceCommand,
  reason: string,
): Promise<CommandResult> {
  const response = await apiFetch(`${instancesPath}/${id}/${command}`, {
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
    `Sending '${command}' to the instance '${id}' of '${instancesPath}' failed with status ${response.status}.`,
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
