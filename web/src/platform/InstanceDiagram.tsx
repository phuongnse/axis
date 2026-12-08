import { useMemo } from 'react'
import { fillText } from './fillText'
import { formatDuration, isoDurationMs } from './formatValue'
import {
  activePathSteps,
  eventText,
  stateText,
  stateTone,
  transitionId,
  type BlockCompletion,
  type GraphStep as InstanceStep,
  type GraphTransition as InstanceTransition,
  type InstanceDetail,
  type InstancePath,
  type InstanceRuns,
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
  }
}

/**
 * The Diagram tab of an instance: the graph of the release it is pinned to, drawn by `ProcessGraphCanvas` with the run
 * state of each step reached, the transitions taken and the labels of the transitions, see
 * docs/reference/process-inspector-widget.md#process-graph. A `parallel` block is drawn as a compound frame holding a
 * lane frame for each branch, with its completion rule and each branch's path state. A card shows the duration of its
 * step's last run, and the count of its runs where there are two or more, such as "2 runs, last 2 sec". An open run
 * has no duration. The page chooses the step, so it can open that step's run in the side panel. The step (or active
 * steps across parallel branches) is in view when the page opens. It fills the frame that holds it, and the page loads
 * it in its own chunk, so React Flow stays out of the first load.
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

  const { steps, frames } = useMemo(() => {
    const parallelBlocks = new Set(
      instance.graph.steps.filter((step) => step.type === 'parallel').map((step) => step.name),
    )
    const pathByBranch = new Map<string, InstancePath>()
    for (const path of instance.paths ?? []) {
      if (path.branch !== null) {
        pathByBranch.set(branchFrameId(path.block, path.branch), path)
      }
    }
    const parentFrame = (step: InstanceStep): string | undefined => {
      if (!step.block || !parallelBlocks.has(step.block)) {
        return undefined
      }
      return step.branch ? branchFrameId(step.block, step.branch) : step.block
    }

    // Proposed (#4408, D155): emit each parallel block frame followed by its branch lane frames in declaration order.
    const nextFrames: GraphFrame[] = []
    const addedBranches = new Set<string>()
    for (const step of instance.graph.steps) {
      if (step.type === 'parallel') {
        const blockState = runStates.get(step.name)
        const blockPaths = (instance.paths ?? []).filter((path) => path.block === step.name && path.branch !== null)
        nextFrames.push({
          id: step.name,
          label: stepLabel(step.name),
          kind: 'block',
          stepType: step.type,
          note: completionNote(step.completion, blockPaths, t),
          parent: parentFrame(step),
          runState: blockState,
          muted: blockState === undefined || blockState === 'cancelled',
        })
      }
    }
    for (const step of instance.graph.steps) {
      if (step.block && parallelBlocks.has(step.block) && step.branch) {
        const id = branchFrameId(step.block, step.branch)
        if (!addedBranches.has(id)) {
          addedBranches.add(id)
          const path = pathByBranch.get(id)
          const blockReached = runStates.has(step.block)
          const status = path
            ? { label: stateText(t, path.state), tone: stateTone(path.state) }
            : blockReached
              ? { label: t('shell.inspector.graph.branchSkipped'), tone: 'muted' as const }
              : undefined
          nextFrames.push({
            id,
            label: step.branch,
            kind: 'branch',
            parent: step.block,
            status,
            muted: path === undefined || path.state === 'cancelled',
          })
        }
      }
    }

    const nextSteps = instance.graph.steps
      .filter((step) => step.type !== 'parallel')
      .map((step): GraphStep => {
        const own = runs.filter((run) => run.step === step.name)
        const last = own.at(-1)
        const duration =
          last?.startedAt && last.finishedAt
            ? formatDuration(Date.parse(last.finishedAt) - Date.parse(last.startedAt), locale, t)
            : undefined
        const mark =
          own.length < 2
            ? duration
            : duration === undefined
              ? fillText(t('shell.inspector.graph.runCount'), { count: own.length })
              : fillText(t('shell.inspector.graph.runs'), { count: own.length, duration })
        return {
          id: step.name,
          label: stepLabel(step.name),
          type: step.type,
          mark,
          parent: parentFrame(step),
        }
      })

    return { steps: nextSteps, frames: nextFrames }
  }, [instance.graph.steps, instance.paths, runs, runStates, stepLabel, locale, t])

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
      runStates={runStates}
      taken={taken}
    />
  )
}

/**
 * The words on a transition, see docs/reference/process-inspector-widget.md#process-graph: the author's label of a branch
 * or an outcome where the release has its text, else a decision branch's name or a task outcome's name. The fallback
 * reads Otherwise, a wait's next line its event's label or its name where it has none, and a timeout "After {duration}".
 * A transition with none of these has no label. With `names`, the author's label is left out, as the page has no release texts.
 */
function transitionLabel(
  step: InstanceStep,
  transition: InstanceTransition,
  names: boolean,
  locale: string,
  t: (key: string) => string,
): string | undefined {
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
