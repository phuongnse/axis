import { useMemo } from 'react'
import { fillText } from './fillText'
import { formatDuration, isoDurationMs } from './formatValue'
import {
  completionText,
  eventText,
  parallelBranches,
  stateText,
  stateTone,
  transitionEvent,
  transitionId,
  type GraphStep as InstanceStep,
  type GraphTransition as InstanceTransition,
  type InstanceDetail,
  type InstanceRuns,
} from './inspection'
import { ProcessGraphCanvas, type GraphFrame, type GraphStep, type GraphTransition } from './ProcessGraph'
import { authoredText, useText } from './texts'

interface InstanceDiagramProps {
  instance: InstanceDetail
  /** The runs of the instance, from `stepRuns`. */
  runs: InstanceRuns
  /** The step that is chosen, which has the border. */
  chosen: string
  /** Called with a step that a click or Find a step chooses, and with the current step that Go to the current step chooses. */
  onChoose: (step: string) => void
  /** The words of a step: its label, or its name where the release texts have none. */
  stepLabel: (name: string) => string
  locale: string
}

/**
 * The Diagram tab of an instance: the graph of the release it is pinned to, drawn by `ProcessGraphCanvas` with the run
 * state of each step reached, the transitions taken and the labels of the transitions, see
 * docs/reference/process-inspector-widget.md#process-graph. A card shows the duration of its step's last run, and the
 * count of its runs where there are two or more, such as "2 runs, last 2 sec". An open run has no duration. The page
 * chooses the step, so it can open that step's run in the side panel. The step the instance is at is in view when the page
 * opens. A `parallel` block is a frame that holds its branches, each a lane with its path state, see
 * docs/reference/process-blocks.md#parallel-step. It fills the frame that holds it, and the page loads it in its own
 * chunk, so React Flow stays out of the first load.
 */
export default function InstanceDiagram({
  instance,
  runs: { runs, runStates, taken },
  chosen,
  onChoose,
  stepLabel,
  locale,
}: InstanceDiagramProps) {
  const t = useText()

  const blocks = useMemo(
    () => new Set(instance.graph.steps.filter((step) => step.type === 'parallel').map((step) => step.name)),
    [instance.graph.steps],
  )

  // A parallel block is a frame with a lane for each branch: the lane's tag is its path's state, or Skipped, and a lane
  // that was cancelled, skipped or never reached is muted, see docs/reference/process-inspector-widget.md#process-graph.
  const frames = useMemo(
    () =>
      instance.graph.steps
        .filter((block) => blocks.has(block.name))
        .flatMap((block): GraphFrame[] => {
          const branches = parallelBranches(instance, block.name, runStates.has(block.name))
          return [
            { id: block.name, kind: 'block', note: completionText(t, block.completion, branches) },
            ...branches.map((branch): GraphFrame => ({
              id: `${block.name}/${branch.name}`,
              kind: 'lane',
              parent: block.name,
              label: branch.name,
              tag: branch.path
                ? { text: stateText(t, branch.path.state), tone: stateTone(branch.path.state) }
                : branch.skipped
                  ? { text: t('shell.inspector.graph.branchSkipped'), tone: 'muted' }
                  : undefined,
              muted: !branch.path || branch.path.state === 'cancelled',
            })),
          ]
        }),
    [instance, blocks, runStates, t],
  )

  const steps = useMemo(
    () =>
      instance.graph.steps.map((step): GraphStep => {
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
        const inLane = step.block != null && step.branch != null && blocks.has(step.block)
        return {
          id: step.name,
          label: stepLabel(step.name),
          type: step.type,
          mark,
          parent: inLane ? `${step.block}/${step.branch}` : undefined,
        }
      }),
    [instance.graph.steps, blocks, runs, stepLabel, locale, t],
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
          label: transitionLabel(step, transition, locale, t),
        })),
      ),
    [instance.graph.steps, edgeText, stepLabel, locale, t],
  )

  return (
    <ProcessGraphCanvas
      steps={steps}
      transitions={transitions}
      label={t('shell.inspector.tabs.diagram')}
      testIdPrefix="inspector-graph"
      chosen={chosen}
      onChoose={onChoose}
      current={instance.step}
      runStates={runStates}
      taken={taken}
      frames={frames.length > 0 ? frames : undefined}
    />
  )
}

/**
 * The words on a transition, see docs/reference/process-inspector-widget.md#process-graph: the author's label of a branch
 * or an outcome where the release has its text, else a decision branch's name or a task outcome's name. A transition of a
 * wait for several events reads its event's label, or its name where it has none. The fallback reads Otherwise, a wait
 * for one event's next line its event's label or its name where it has none, and a timeout "After {duration}". A
 * transition with none of these has no label. See docs/reference/process-inspector-widget.md#process-graph.
 */
function transitionLabel(
  step: InstanceStep,
  transition: InstanceTransition,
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
  const labelled = authoredText(t, transition.labelKey)
  if (labelled !== undefined) {
    return labelled
  }
  const event = transitionEvent(transition)
  if (event !== undefined) {
    return event
  }
  if (transition.branch !== null) {
    return transition.branch
  }
  if (step.type === 'task' && transition.on !== null) {
    return transition.on
  }
  return step.type === 'waitEvent' && transition.on === null ? eventText(t, step) : undefined
}
