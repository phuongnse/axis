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

/** The frame that holds each step and each frame, built once from the resolved frames of a canvas. */
function frameParents(steps: readonly GraphStep[], resolved: readonly ResolvedFrame[]): Map<string, string> {
  return parentMap({
    nodes: [...steps],
    frames: resolved.map(({ frame, parent }) => ({ id: frame.id, parent })),
  })
}

/**
 * The steps a person can choose, in the order of `steps`, block steps included. It is the one list of choosable steps.
 * Find a step and Go to the current step both read it, see docs/reference/process-inspector-widget.md#process-graph.
 */
export function choosableItems(
  steps: readonly GraphStep[],
  frames: readonly GraphFrame[] | undefined,
): ChoosableItem[] {
  const resolved = resolveFrames(steps, frames ?? [])
  const parentOf = frameParents(steps, resolved)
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

/**
 * The nearest block frame that holds every step in `ids`, or `undefined` when no block holds them all or `ids` has fewer
 * than two. The canvas opens framed on it when an instance is at several steps, see
 * docs/reference/process-inspector-widget.md#process-graph (Multiple active steps).
 */
export function sharedBlock(
  ids: readonly string[],
  steps: readonly GraphStep[],
  frames: readonly GraphFrame[] | undefined,
): string | undefined {
  const [first, ...others] = ids
  if (first === undefined || others.length === 0) {
    return undefined
  }
  const resolved = resolveFrames(steps, frames ?? [])
  const parentOf = frameParents(steps, resolved)
  const blocks = new Set(resolved.filter(({ frame }) => frame.kind === 'block').map(({ frame }) => frame.id))
  const holding = others.map((id) => new Set(frameAncestors(id, parentOf)))
  return frameAncestors(first, parentOf).find((id) => blocks.has(id) && holding.every((set) => set.has(id)))
}
