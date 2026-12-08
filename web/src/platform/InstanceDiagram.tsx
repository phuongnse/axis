import { Select } from 'antd'
import { useMemo, useState } from 'react'
import { fillText } from './fillText'
import { formatDuration, isoDurationMs } from './formatValue'
import {
  activePathSteps,
  errorPathKind,
  errorPathText,
  eventText,
  isActivePathState,
  runStatesForRuns,
  stateText,
  stateTone,
  takenForRuns,
  transitionId,
  type BlockCompletion,
  type GraphStep as InstanceStep,
  type GraphTransition as InstanceTransition,
  type InstanceDetail,
  type InstancePath,
  type InstanceRuns,
  type RunState,
  type StepRun,
} from './inspection'
import {
  ProcessGraphCanvas,
  type GraphCurrentStep,
  type GraphFrame,
  type GraphStep,
  type GraphTransition,
} from './ProcessGraph'
import { useText } from './texts'

interface InstanceDiagramProps {
  instance: InstanceDetail
  /** The runs of the instance, from `stepRuns`. */
  runs: InstanceRuns
  /** The step that is chosen, which has the border. */
  chosen: string
  /** Called with a step that a click or Find a step chooses, and with the current step that Go to the current step chooses. */
  onChoose: (step: string) => void
  /** The words of a step: its label, or its name where the page has no release texts. */
  stepLabel: (name: string) => string
  /** Shows the author's branch and outcome names and not their labels, for a page with no release texts. */
  stepNames: boolean
  locale: string
}

/** Proposed (#4408, D155): the stable frame id of a branch inside a `parallel` block. */
const branchFrameId = (block: string, branch: string) => `${block}/${branch}`

/** Block step types drawn as compound frames on the graph. */
const blockStepTypes = new Set(['parallel', 'repeat'])

/**
 * Proposed (#4408, D155): completion rule and progress right-aligned on a `parallel` block's header.
 * Branches skipped by `when` have no path row and do not count toward `total`, see docs/reference/process-blocks.md.
 */
function completionNote(
  completion: BlockCompletion | null | undefined,
  paths: readonly InstancePath[],
  t: (key: string) => string,
): string {
  const rule = completion?.rule ?? 'all'
  const total = paths.length
  const done = paths.filter((path) => path.state === 'completed').length
  if (total === 0) {
    switch (rule) {
      case 'all':
        return t('shell.inspector.graph.completionAll')
      case 'any':
        return t('shell.inspector.graph.completionAny')
      case 'count': {
        const count = completion?.count ?? 1
        return count === 1
          ? t('shell.inspector.graph.completionCountOne')
          : fillText(t('shell.inspector.graph.completionCount'), { count })
      }
      case 'condition':
        return t('shell.inspector.graph.completionCondition')
      default:
        return t('shell.inspector.graph.completionAll')
    }
  }
  switch (rule) {
    case 'all':
      return fillText(t('shell.inspector.graph.completionAllProgress'), { done, total })
    case 'any':
      return fillText(t('shell.inspector.graph.completionAnyProgress'), { done })
    case 'count': {
      const count = Math.min(completion?.count ?? 1, total)
      return count === 1
        ? fillText(t('shell.inspector.graph.completionCountOneProgress'), { done })
        : fillText(t('shell.inspector.graph.completionCountProgress'), { count, done })
    }
    case 'condition':
      return fillText(t('shell.inspector.graph.completionConditionProgress'), { done, total })
    default:
      return fillText(t('shell.inspector.graph.completionAllProgress'), { done, total })
  }
}

/**
 * Proposed (#4408, D155): expected pass count recorded at runtime on a `forEach` or `times` repeat block's latest
 * history output (`output.totalPasses`), or `null` for `while` / `until` repeats whose pass count is not known upfront.
 */
function repeatTotalPasses(runs: readonly StepRun[], blockName: string): number | null {
  const lastRun = runs.findLast((run) => run.step === blockName)
  const output = lastRun?.entries.at(-1)?.output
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
 * Proposed (#4408, D155): pass progress right-aligned on a `repeat` block's header.
 * Shows `{done} of {total} done` (with `, {active} active` when passes are open) for `forEach` / `times` when
 * `totalPasses` is known, and falls back to open-ended counts (`{done} done, {active} active`, `{count} passes done`,
 * or `0 passes`) for `while` / `until` so conditional repeats never imply a fixed total.
 */
function repeatNote(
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
 * Proposed (#4408, D155): secondary line on a step card, summarizing active/failed passes when viewing All passes of a
 * `repeat` block and falling back to the standard run duration / count otherwise.
 */
function stepCardMark(
  own: readonly StepRun[],
  inRepeatOverview: boolean,
  locale: string,
  t: (key: string) => string,
): string | undefined {
  if (inRepeatOverview && own.length > 1) {
    const waiting = own.filter((run) => run.state === 'waitingForPerson' || run.state === 'waitingForEvent').length
    const running = own.filter((run) => run.state === 'running').length
    const failed = own.filter((run) => run.state === 'failed').length
    if (waiting > 1) {
      return fillText(t('shell.inspector.graph.passesWaiting'), { count: waiting })
    }
    if (running > 1) {
      return fillText(t('shell.inspector.graph.passesRunning'), { count: running })
    }
    if (failed > 0) {
      return failed === 1
        ? fillText(t('shell.inspector.graph.runsWithOneFailed'), { count: own.length })
        : fillText(t('shell.inspector.graph.runsWithFailed'), { count: own.length, failed })
    }
  }
  const last = own.at(-1)
  const duration =
    last?.startedAt && last.finishedAt
      ? formatDuration(Date.parse(last.finishedAt) - Date.parse(last.startedAt), locale, t)
      : undefined
  return own.length < 2
    ? duration
    : duration === undefined
      ? fillText(t('shell.inspector.graph.runCount'), { count: own.length })
      : fillText(t('shell.inspector.graph.runs'), { count: own.length, duration })
}

/**
 * The Diagram tab of an instance: the graph of the release it is pinned to, drawn by `ProcessGraphCanvas` with the run
 * state of each step reached, the transitions taken and the labels of the transitions, see
 * docs/reference/process-inspector-widget.md#process-graph. A `parallel` block is drawn as a compound frame holding a
 * lane frame for each branch, with its completion rule and each branch's path state. A `repeat` block is drawn as a
 * compound frame holding its body steps with pass progress and a pass switcher (`All passes` or one specific pass).
 * Error paths (`onError`) draw in `dangerText` when taken with plain-language error labels. A card shows the duration
 * of its step's last run, and the count of its runs where there are two or more, such as "2 runs, last 2 sec". An open
 * run has no duration. The page chooses the step, so it can open that step's run in the side panel. The step (or
 * enclosing block when several paths are active) is in view when the page opens. It fills the frame that holds it, and
 * the page loads it in its own chunk, so React Flow stays out of the first load.
 */
export default function InstanceDiagram({
  instance,
  runs: { runs, runStates, taken },
  chosen,
  onChoose,
  stepLabel,
  stepNames,
  locale,
}: InstanceDiagramProps) {
  const t = useText()
  // Proposed (#4408, D155): per-repeat pass filter (`'all'` or a path id), defaulting to `'all'`.
  const [selectedPasses, setSelectedPasses] = useState<Record<string, string>>({})

  const { steps, frames, visibleRunStates, visibleTaken } = useMemo(() => {
    const blockSteps = new Map(
      instance.graph.steps.filter((step) => blockStepTypes.has(step.type)).map((step) => [step.name, step]),
    )
    const pathByBranch = new Map<string, InstancePath>()
    const repeatPathsByBlock = new Map<string, InstancePath[]>()
    for (const path of instance.paths ?? []) {
      if (path.branch !== null) {
        pathByBranch.set(branchFrameId(path.block, path.branch), path)
      }
      if (path.pass !== null) {
        const list = repeatPathsByBlock.get(path.block)
        if (list) {
          list.push(path)
        } else {
          repeatPathsByBlock.set(path.block, [path])
        }
      }
    }
    for (const list of repeatPathsByBlock.values()) {
      list.sort((left, right) => (left.pass ?? 0) - (right.pass ?? 0))
    }

    // Map each step to its nearest enclosing `repeat` block (if any) so per-pass filtering applies inside that block.
    const enclosingRepeatOf = (step: InstanceStep): string | undefined => {
      let blockName = step.block ?? undefined
      while (blockName !== undefined) {
        const block = blockSteps.get(blockName)
        if (block?.type === 'repeat') return block.name
        blockName = block?.block ?? undefined
      }
      return undefined
    }

    const activePassForRepeat = (blockName: string): string | undefined => {
      const picked = selectedPasses[blockName]
      if (!picked || picked === 'all') return undefined
      const paths = repeatPathsByBlock.get(blockName) ?? []
      return paths.some((path) => path.id === picked) ? picked : undefined
    }

    const parentFrame = (step: InstanceStep): string | undefined => {
      const block = step.block ? blockSteps.get(step.block) : undefined
      if (!block) return undefined
      return block.type === 'parallel' && step.branch ? branchFrameId(block.name, step.branch) : block.name
    }

    const pathsById = new Map((instance.paths ?? []).map((path) => [path.id, path]))
    const belongsToPath = (pathId: string | null | undefined, ancestorId: string): boolean => {
      let cur = pathId ?? null
      while (cur !== null) {
        if (cur === ancestorId) return true
        cur = pathsById.get(cur)?.parentPathId ?? null
      }
      return false
    }

    // Compute per-pass filtered run states and taken transitions for any `repeat` block viewing a single pass.
    const nextRunStates = new Map<string, RunState>(runStates)
    const nextTaken = new Set<string>(taken)
    const filteredRepeatBlocks = new Set<string>()
    for (const [blockName, block] of blockSteps.entries()) {
      if (block.type !== 'repeat') continue
      const selectedPathId = activePassForRepeat(blockName)
      if (selectedPathId === undefined) continue
      filteredRepeatBlocks.add(blockName)
      const memberSteps = instance.graph.steps.filter((step) => enclosingRepeatOf(step) === blockName)
      const memberNames = new Set(memberSteps.map((step) => step.name))
      for (const name of memberNames) {
        nextRunStates.delete(name)
      }
      for (const step of memberSteps) {
        step.transitions.forEach((_, index) => nextTaken.delete(transitionId(step.name, index)))
      }
      const passRuns = runs.filter(
        (run) => belongsToPath(run.pathId, selectedPathId) && memberNames.has(run.step),
      )
      for (const [name, state] of runStatesForRuns(passRuns).entries()) {
        nextRunStates.set(name, state)
      }
      for (const edgeId of takenForRuns(instance, passRuns)) {
        nextTaken.add(edgeId)
      }
    }

    // Proposed (#4408, D155): emit block frames (`parallel` and `repeat`) and branch lane frames in declaration order
    // (`ProcessGraph` topologically orders parent frames before children).
    const nextFrames: GraphFrame[] = []
    const addedBranches = new Set<string>()
    for (const step of instance.graph.steps) {
      if (step.type === 'parallel') {
        const outerRepeat = enclosingRepeatOf(step)
        const selectedPassId = outerRepeat ? activePassForRepeat(outerRepeat) : undefined
        const blockPaths = (instance.paths ?? []).filter(
          (path) =>
            path.block === step.name &&
            path.branch !== null &&
            (selectedPassId === undefined || belongsToPath(path.id, selectedPassId)),
        )
        nextFrames.push({
          id: step.name,
          label: stepLabel(step.name),
          kind: 'block',
          stepType: step.type,
          note: completionNote(step.completion, blockPaths, t),
          parent: parentFrame(step),
        })
      } else if (step.type === 'repeat') {
        const repeatPaths = repeatPathsByBlock.get(step.name) ?? []
        const selected = activePassForRepeat(step.name) ?? 'all'
        const totalPasses = repeatTotalPasses(runs, step.name)
        const headerControl =
          repeatPaths.length > 1 ? (
            <Select
              size="small"
              showSearch
              optionFilterProp="label"
              popupMatchSelectWidth={false}
              aria-label={t('shell.inspector.graph.choosePass')}
              value={selected}
              style={{ minWidth: 120 }}
              options={[
                {
                  value: 'all',
                  label: fillText(t('shell.inspector.graph.allPassesCount'), { count: repeatPaths.length }),
                },
                ...repeatPaths.map((path) => ({
                  value: path.id,
                  label: fillText(t('shell.inspector.graph.passOption'), {
                    pass: path.pass ?? 0,
                    state: stateText(t, path.state),
                  }),
                })),
              ]}
              onChange={(value) => setSelectedPasses((current) => ({ ...current, [step.name]: value }))}
            />
          ) : undefined
        nextFrames.push({
          id: step.name,
          label: stepLabel(step.name),
          kind: 'block',
          stepType: step.type,
          note: repeatNote(repeatPaths, totalPasses, nextRunStates.get(step.name), t),
          headerControl,
          parent: parentFrame(step),
        })
      }
    }
    for (const step of instance.graph.steps) {
      const block = step.block ? blockSteps.get(step.block) : undefined
      if (block?.type === 'parallel' && step.branch) {
        const id = branchFrameId(block.name, step.branch)
        if (!addedBranches.has(id)) {
          addedBranches.add(id)
          const outerRepeat = enclosingRepeatOf(block)
          const selectedPassId = outerRepeat ? activePassForRepeat(outerRepeat) : undefined
          const path =
            selectedPassId === undefined
              ? pathByBranch.get(id)
              : (instance.paths ?? []).find(
                  (candidate) =>
                    candidate.block === block.name &&
                    candidate.branch === step.branch &&
                    belongsToPath(candidate.id, selectedPassId),
                )
          const blockReached = nextRunStates.has(block.name)
          const status = path
            ? { label: stateText(t, path.state), tone: stateTone(path.state) }
            : blockReached
              ? { label: t('shell.inspector.graph.branchSkipped'), tone: 'muted' as const }
              : undefined
          nextFrames.push({
            id,
            label: step.branch,
            kind: 'branch',
            parent: block.name,
            status,
          })
        }
      }
    }

    const nextSteps = instance.graph.steps
      .filter((step) => !blockStepTypes.has(step.type))
      .map((step): GraphStep => {
        const repeatName = enclosingRepeatOf(step)
        const selectedPathId = repeatName ? activePassForRepeat(repeatName) : undefined
        const own = runs.filter(
          (run) => run.step === step.name && (selectedPathId === undefined || belongsToPath(run.pathId, selectedPathId)),
        )
        const mark = stepCardMark(own, repeatName !== undefined && !filteredRepeatBlocks.has(repeatName), locale, t)
        return {
          id: step.name,
          label: stepLabel(step.name),
          type: step.type,
          mark,
          parent: parentFrame(step),
        }
      })

    return { steps: nextSteps, frames: nextFrames, visibleRunStates: nextRunStates, visibleTaken: nextTaken }
  }, [instance, runs, runStates, taken, selectedPasses, stepLabel, locale, t])

  const currents = useMemo(
    (): GraphCurrentStep[] =>
      activePathSteps(instance).map((item) => ({
        id: item.id,
        label: stepLabel(item.id),
        branch: item.branch,
      })),
    [instance, stepLabel],
  )

  const edgeText = t('shell.studio.processGraph.to')
  const transitions = useMemo(
    () =>
      instance.graph.steps.flatMap((step) =>
        step.transitions.map((transition, index): GraphTransition => ({
          id: transitionId(step.name, index),
          source: step.name,
          target: transition.next,
          name: fillText(edgeText, { source: stepLabel(step.name), target: stepLabel(transition.next) }),
          label: transitionLabel(step, transition, stepNames, locale, t),
          error: errorPathKind(transition.on) !== null,
        })),
      ),
    [instance.graph.steps, edgeText, stepLabel, stepNames, locale, t],
  )

  return (
    <ProcessGraphCanvas
      steps={steps}
      frames={frames.length > 0 ? frames : undefined}
      transitions={transitions}
      label={t('shell.inspector.tabs.diagram')}
      testIdPrefix="inspector-graph"
      chosen={chosen}
      onChoose={onChoose}
      current={instance.step}
      currents={currents}
      runStates={visibleRunStates}
      taken={visibleTaken}
    />
  )
}

/**
 * The words on a transition, see docs/reference/process-inspector-widget.md#process-graph: the author's label of a branch
 * or an outcome where the release has its text, else a decision branch's name or a task outcome's name. The fallback
 * reads Otherwise, a wait's next line its event's label or its name where it has none, a timeout "After {duration}",
 * and an `onError` entry (`error:<kind>`) its plain-language error label. A transition with none of these has no label.
 * With `names`, the author's label is left out, as the page has no release texts.
 */
function transitionLabel(
  step: InstanceStep,
  transition: InstanceTransition,
  names: boolean,
  locale: string,
  t: (key: string) => string,
): string | undefined {
  const kind = errorPathKind(transition.on)
  if (kind !== null) {
    return errorPathText(t, kind)
  }
  if (transition.on === 'otherwise') {
    return t('shell.inspector.graph.otherwise')
  }
  if (transition.on === 'timeout' && transition.after !== null) {
    const ms = isoDurationMs(transition.after)
    return fillText(t('shell.inspector.graph.after'), {
      duration: ms === null ? transition.after : formatDuration(ms, locale, t),
    })
  }
  // The catalog answers a key it does not hold with the key itself.
  const labelled = transition.labelKey === null || names ? undefined : t(transition.labelKey)
  if (labelled !== undefined && labelled !== transition.labelKey) {
    return labelled
  }
  if (transition.branch !== null) {
    return transition.branch
  }
  if (step.type === 'task' && transition.on !== null) {
    return transition.on
  }
  return step.type === 'waitEvent' && transition.on === null ? eventText(t, step) : undefined
}
