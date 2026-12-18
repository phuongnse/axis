import type { GraphFrame, GraphStep } from './ProcessGraph'
import { frameAncestors, parentMap } from './processLayout'

/** A frame with what the canvas reads from the step it stands for: its label, its type and its frame. */
export interface ResolvedFrame {
  frame: GraphFrame
  label: string
  type: string
  parent?: string
}

/** The frames of a canvas, each block frame taking its label, type and parent from the step with its id. */
export function resolveFrames(steps: readonly GraphStep[], frames: readonly GraphFrame[]): ResolvedFrame[] {
  return frames.map((frame) => {
    const step = frame.kind === 'block' ? steps.find((candidate) => candidate.id === frame.id) : undefined
    return {
      frame,
      label: step?.label ?? frame.label ?? frame.id,
      type: step?.type ?? '',
      parent: frame.parent ?? step?.parent,
    }
  })
}

/**
 * A step a person can choose, with the branch it is in, see docs/reference/process-inspector-widget.md#process-graph.
 * `branch` is the label of the step's nearest lane, and is missing for a step in no lane.
 */
export interface ChoosableItem {
  id: string
  label: string
  branch?: string
}

/**
 * The steps a person can choose, in the order of `steps`, block steps included. It is the one list of choosable steps,
 * and Find a step reads it, see docs/reference/process-inspector-widget.md#process-graph.
 */
export function choosableItems(
  steps: readonly GraphStep[],
  frames: readonly GraphFrame[] | undefined,
): ChoosableItem[] {
  const resolved = resolveFrames(steps, frames ?? [])
  const parentOf = parentMap({
    nodes: [...steps],
    frames: resolved.map(({ frame, parent }) => ({ id: frame.id, parent })),
  })
  const lanes = new Map(
    resolved.filter(({ frame }) => frame.kind === 'lane').map(({ frame, label }) => [frame.id, label]),
  )
  return steps.map((step) => {
    const lane = frameAncestors(step.id, parentOf).find((id) => lanes.has(id))
    return lane === undefined
      ? { id: step.id, label: step.label }
      : { id: step.id, label: step.label, branch: lanes.get(lane) }
  })
}
