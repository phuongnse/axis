import { Select } from 'antd'
import { useMemo, useState } from 'react'
import { fillText } from './fillText'
import { formatDuration, isoDurationMs } from './formatValue'
import {
  completionText,
  errorPathKind,
  errorPathText,
  eventText,
  parallelBranches,
  passesOf,
  pathOptionText,
  repeatProgress,
  runStatesForRuns,
  stateText,
  stateTone,
  takenForRuns,
  transitionEvent,
  transitionId,
  type GraphStep as InstanceStep,
  type GraphTransition as InstanceTransition,
  type InstanceDetail,
  type InstancePath,
  type InstanceRuns,
  type StepRun,
} from './inspection'
import { ProcessGraphCanvas, type GraphFrame, type GraphStep, type GraphTransition } from './ProcessGraph'
import { frameAncestors, parentMap } from './processLayout'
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
 * chooses the step, so it can open that step's run in the side panel. Each step the instance is at is marked, and the
 * page opens framed on their shared block, or on all of them when no block holds them all. A `parallel` block is a frame
 * that holds its branches, each a lane with its path state, see docs/reference/process-blocks.md#parallel-step. It fills
 * the frame that holds it, and the page loads it in its own chunk, so React Flow stays out of the first load.
 *
 * A `repeat` block is a frame that holds its body steps. Its header shows the pass progress, with a total only where the
 * repeat recorded one. A block of more than one pass has a switcher: All passes shows each step's most severe state across
 * the passes, and one pass shows only that pass's runs, states, durations, nested blocks and taken transitions. The pass
 * that is chosen is state of this tab and not of the address. See
 * docs/reference/process-inspector-widget.md#process-graph.
 */
export default function InstanceDiagram({
  instance,
  runs: { runs, runStates, taken, currents },
  chosen,
  onChoose,
  stepLabel,
  locale,
}: InstanceDiagramProps) {
  const t = useText()

  const [chosenPass, setChosenPass] = useState<Record<string, string>>({})
  const paths = instance.paths
  // Each step the instance is at, once, so Go to the current step offers each of them.
  const current = useMemo(() => [...new Set(currents.map((item) => item.step))], [currents])
  const { framed, parentOf } = useMemo(() => diagramFrames(instance.graph.steps), [instance.graph.steps])

  // The paths that the chosen pass of each block hides: its sibling passes and everything under them.
  const hiddenBy = useMemo(() => {
    const all = paths ?? []
    const parents = parentMap({ nodes: all.map((path) => ({ id: path.id, parent: path.parentPathId ?? undefined })) })
    const hidden = new Map<string, Set<string>>()
    for (const [block, id] of Object.entries(chosenPass)) {
      const pass = all.find((path) => path.id === id && path.block === block)
      if (pass === undefined) {
        continue
      }
      const siblings = new Set(
        all
          .filter((path) => path.block === block && path.parentPathId === pass.parentPathId && path.id !== id)
          .map((path) => path.id),
      )
      hidden.set(
        block,
        new Set(
          all
            .filter((path) => siblings.has(path.id) || frameAncestors(path.id, parents).some((up) => siblings.has(up)))
            .map((path) => path.id),
        ),
      )
    }
    return hidden
  }, [paths, chosenPass])

  const filtering = hiddenBy.size > 0
  const hidden = useMemo(() => hiddenPaths(hiddenBy), [hiddenBy])
  const shown = useMemo(
    () => (filtering ? runs.filter((run) => run.pathId === null || !hidden.has(run.pathId)) : runs),
    [filtering, runs, hidden],
  )
  const shownStates = useMemo(() => (filtering ? runStatesForRuns(shown) : runStates), [filtering, shown, runStates])
  const shownTaken = useMemo(
    () => (filtering ? takenForRuns(instance, shown) : taken),
    [filtering, instance, shown, taken],
  )
  // The instance as the chosen passes leave it: a parallel block inside a hidden pass shows no branch of it.
  const shownInstance = useMemo(
    () => (filtering ? { ...instance, paths: (paths ?? []).filter((path) => !hidden.has(path.id)) } : instance),
    [filtering, instance, paths, hidden],
  )

  const steps = useMemo(
    () =>
      instance.graph.steps.map((step): GraphStep => {
        const own = shown.filter((run) => run.step === step.name)
        const last = own.at(-1)
        const duration =
          last?.startedAt && last.finishedAt
            ? formatDuration(Date.parse(last.finishedAt) - Date.parse(last.startedAt), locale, t)
            : undefined
        const mark =
          passesSummary(t, own) ??
          (own.length < 2
            ? duration
            : duration === undefined
              ? fillText(t('shell.inspector.graph.runCount'), { count: own.length })
              : fillText(t('shell.inspector.graph.runs'), { count: own.length, duration }))
        return { id: step.name, label: stepLabel(step.name), type: step.type, mark, parent: parentOf(step) }
      }),
    [instance.graph.steps, shown, stepLabel, locale, t, parentOf],
  )

  // A parallel block is a frame with a lane for each branch: the lane's tag is its path's state, or Skipped, and a lane
  // that was cancelled, skipped or never reached is muted. A repeat block is a frame with its pass progress and, where it
  // has more than one pass, the pass switcher, see docs/reference/process-inspector-widget.md#process-graph.
  const frames = useMemo(
    () =>
      instance.graph.steps
        .filter((step) => framed.has(step.name))
        .flatMap((step): GraphFrame[] => {
          if (step.type === 'parallel') {
            const branches = parallelBranches(shownInstance, step.name, shownStates.has(step.name))
            return [
              {
                id: step.name,
                kind: 'block',
                parent: parentOf(step),
                note: completionText(t, step.completion, branches),
              },
              ...branches.map((branch): GraphFrame => ({
                id: `${step.name}/${branch.name}`,
                kind: 'lane',
                parent: step.name,
                label: branch.name,
                tag: branch.path
                  ? { text: stateText(t, branch.path.state), tone: stateTone(branch.path.state) }
                  : branch.skipped
                    ? { text: t('shell.inspector.graph.branchSkipped'), tone: 'muted' }
                    : undefined,
                muted: !branch.path || branch.path.state === 'cancelled',
              })),
            ]
          }
          const blockRun = shown.findLast((run) => run.step === step.name)
          // A block lists all its own passes, and only those that the choices of the other blocks leave.
          const left = hiddenPaths(hiddenBy, step.name)
          const passes = passesOf({ paths: (paths ?? []).filter((path) => !left.has(path.id)) }, step.name, blockRun)
          const chosenId = passes.some((pass) => pass.id === chosenPass[step.name]) ? chosenPass[step.name] : 'all'
          return [
            {
              id: step.name,
              kind: 'block',
              parent: parentOf(step),
              note: repeatProgress(t, blockRun, passes),
              headerControl:
                passes.length > 1 ? (
                  <PassSwitcher
                    t={t}
                    passes={passes}
                    value={chosenId}
                    onChange={(value) =>
                      setChosenPass((before) => {
                        const { [step.name]: _gone, ...rest } = before
                        return value === 'all' ? rest : { ...rest, [step.name]: value }
                      })
                    }
                  />
                ) : undefined,
            },
          ]
        }),
    [instance.graph.steps, framed, parentOf, shown, shownInstance, shownStates, paths, hiddenBy, chosenPass, t],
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
          error: errorPathKind(transition.on) !== undefined,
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
      current={current}
      runStates={shownStates}
      taken={shownTaken}
      frames={frames.length > 0 ? frames : undefined}
    />
  )
}

/**
 * The frames of the Diagram: each `parallel` and `repeat` step is a block frame, and a `parallel` block has a lane for each
 * branch. `parentOf` is the frame that holds a step: the lane of its branch when the nearest enclosing block that has a
 * frame is a `parallel` one, else that block. It is found by walking `block` up the graph, so a step inside a block with no
 * frame stays in the frame around it. See docs/reference/process-inspector-widget.md#process-graph.
 */
function diagramFrames(steps: InstanceStep[]): {
  framed: Set<string>
  parentOf: (step: InstanceStep) => string | undefined
} {
  const framed = new Set(
    steps.filter((step) => step.type === 'repeat' || step.type === 'parallel').map((step) => step.name),
  )
  const parallel = new Set(steps.filter((step) => step.type === 'parallel').map((step) => step.name))
  const byName = new Map(steps.map((step) => [step.name, step]))
  const parentOf = (step: InstanceStep): string | undefined => {
    const seen = new Set<string>()
    let block = step.block ?? null
    let branch = step.branch ?? null
    while (block !== null && !seen.has(block)) {
      if (framed.has(block)) {
        return parallel.has(block) && branch !== null ? `${block}/${branch}` : block
      }
      seen.add(block)
      const up = byName.get(block)
      block = up?.block ?? null
      branch = up?.branch ?? null
    }
    return undefined
  }
  return { framed, parentOf }
}

/** The paths that the chosen passes hide, leaving out those of the block `except`. */
function hiddenPaths(hiddenBy: ReadonlyMap<string, ReadonlySet<string>>, except?: string): Set<string> {
  return new Set([...hiddenBy].filter(([block]) => block !== except).flatMap(([, ids]) => [...ids]))
}

const waitingRunStates = new Set<string>(['waitingForPerson', 'waitingForEvent', 'waiting'])

/**
 * What goes on in a step that ran on two or more paths, on its card's second line, see
 * docs/reference/process-inspector-widget.md#process-graph (All passes): the passes that wait, else the passes that run,
 * else the runs with the count that failed. `undefined` where none of these holds, so the card shows its run count and
 * duration. A step run again on the same path counts its latest run only.
 */
function passesSummary(t: (key: string) => string, own: readonly StepRun[]): string | undefined {
  const latest = new Map<string | null, StepRun>()
  for (const run of own) {
    latest.set(run.pathId, run)
  }
  if (latest.size < 2) {
    return undefined
  }
  const latestStates = [...latest.values()].map((run) => run.state)
  const waiting = latestStates.filter((state) => waitingRunStates.has(state)).length
  if (waiting > 0) {
    return fillText(t('shell.inspector.graph.passesWaiting'), { count: waiting })
  }
  const running = latestStates.filter((state) => state === 'running').length
  if (running > 0) {
    return fillText(t('shell.inspector.graph.passesRunning'), { count: running })
  }
  const failed = own.filter((run) => run.state === 'failed').length
  if (failed > 0) {
    return fillText(t(failed === 1 ? 'shell.inspector.graph.runsOneFailed' : 'shell.inspector.graph.runsFailed'), {
      count: own.length,
      failed,
    })
  }
  return undefined
}

/** The pass switcher of a repeat's header: All passes, and each pass as "Pass {pass} ({state})". */
function PassSwitcher({
  t,
  passes,
  value,
  onChange,
}: {
  t: (key: string) => string
  passes: InstancePath[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select
      size="small"
      aria-label={t('shell.inspector.graph.choosePass')}
      showSearch={{ optionFilterProp: 'label' }}
      style={{ width: 180 }}
      value={value}
      onChange={onChange}
      options={[
        { value: 'all', label: fillText(t('shell.inspector.graph.allPasses'), { count: passes.length }) },
        ...passes.map((pass) => ({ value: pass.id, label: pathOptionText(t, pass) })),
      ]}
    />
  )
}

/**
 * The words on a transition, see docs/reference/process-inspector-widget.md#process-graph: the author's label of a branch
 * or an outcome where the release has its text, else a decision branch's name or a task outcome's name. A transition of a
 * wait for several events reads its event's label, or its name where it has none. The fallback reads Otherwise, a wait
 * for one event's next line its event's label or its name where it has none, and a timeout "After {duration}". An error
 * transition reads its error kind, such as "Call error", before any of these. A transition with none of these has no
 * label. See docs/reference/process-inspector-widget.md#process-graph.
 */
function transitionLabel(
  step: InstanceStep,
  transition: InstanceTransition,
  locale: string,
  t: (key: string) => string,
): string | undefined {
  const kind = errorPathKind(transition.on)
  if (kind !== undefined) {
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
