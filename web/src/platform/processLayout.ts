import type { ELK, ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import { useEffect, useState } from 'react'

/** A point of a graph, in the graph's own units. */
export interface GraphPoint {
  x: number
  y: number
}

/**
 * A frame that holds nodes and other frames, see docs/reference/process-inspector-widget.md#process-graph. A `block`
 * frame stands for a block step, so its id is that step's id and a transition to the step meets the frame as a whole. A
 * `lane` frame holds one branch's nodes inside a block. `padding` is the room inside the frame for its header, and
 * `minWidth` the least width the frame is laid out at.
 */
export interface LayoutFrame {
  id: string
  parent?: string
  kind: 'block' | 'lane'
  /** Where the frame sits among its siblings, see {@link GraphInput}. */
  order?: number
  minWidth?: number
  padding: { top: number; right: number; bottom: number; left: number }
}

/**
 * The nodes and edges of a graph to lay out. Each node has the size it is drawn at, and a `parent` that is the id of a
 * frame. Without `frames`, the graph is flat. ELK reads the order of siblings to break a cycle, so a node and a frame in
 * one container are sorted by their `order`, the position of the step in the process. One without an order comes last.
 */
export interface GraphInput {
  nodes: { id: string; width: number; height: number; parent?: string; order?: number }[]
  edges: { id: string; source: string; target: string }[]
  frames?: LayoutFrame[]
}

/** An edge's route from its source to its target, with the ends it was laid out for. */
export interface GraphRoute {
  source: string
  target: string
  points: GraphPoint[]
}

/** Where each node's top left corner lies, and each edge's route from its source to its target. */
export interface GraphLayout {
  positions: Map<string, GraphPoint>
  routes: Map<string, GraphRoute>
  /** The box of each frame, when the graph has frames. Every coordinate of a layout is absolute. */
  frames?: Map<string, GraphBounds>
}

/** The shortest part of a route, in px, see docs/reference/process-inspector-widget.md#process-graph. */
const minimumSegment = 16

const layoutOptions = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.feedbackEdges': 'true',
  'elk.spacing.nodeNode': '40',
  'elk.layered.spacing.nodeNodeBetweenLayers': '80',
  'elk.spacing.edgeNode': String(minimumSegment),
  'elk.layered.spacing.edgeNodeBetweenLayers': String(minimumSegment),
}

/** The options of a graph with frames: ELK lays the frames' children out with the rest, in absolute coordinates. */
const frameLayoutOptions = {
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.json.shapeCoords': 'ROOT',
  'elk.json.edgeCoords': 'ROOT',
}

let elk: Promise<ELK> | undefined

/** The one ELK instance of the page. The library loads with its first use, in a chunk of its own. */
function loadElk(): Promise<ELK> {
  elk ??= import('elkjs/lib/elk.bundled.js').then(({ default: Elk }) => new Elk())
  return elk
}

/** The frame of each node and of each frame that has a parent, as the input says, see {@link frameAncestors}. */
export function parentMap(input: {
  nodes: { id: string; parent?: string }[]
  frames?: { id: string; parent?: string }[]
}): Map<string, string> {
  const parentOf = new Map<string, string>()
  for (const { id, parent } of [...input.nodes, ...(input.frames ?? [])]) {
    if (parent !== undefined) {
      parentOf.set(id, parent)
    }
  }
  return parentOf
}

/**
 * The frames that hold `id`, nearest first. It is the one walk up a parent chain of the graph: the ELK tree, the common
 * container of an edge and the depth of a frame all read it. A cycle in `parentOf` ends the walk.
 */
export function frameAncestors(id: string, parentOf: ReadonlyMap<string, string>): string[] {
  const ancestors: string[] = []
  for (
    let parent = parentOf.get(id);
    parent !== undefined && !ancestors.includes(parent);
    parent = parentOf.get(parent)
  ) {
    ancestors.push(parent)
  }
  return ancestors
}

/** The nearest frame that holds both ends of an edge, or `undefined` when only the root does. */
export function commonContainer(
  source: string,
  target: string,
  parentOf: ReadonlyMap<string, string>,
): string | undefined {
  const held = new Set(frameAncestors(source, parentOf))
  return frameAncestors(target, parentOf).find((id) => held.has(id))
}

/** The ELK tree of an input with frames: each frame holds its children, and each edge is in its lowest container. */
function frameTree(input: GraphInput, edges: GraphInput['edges']): ElkNode {
  const frames = input.frames ?? []
  const parentOf = parentMap(input)
  const root: ElkNode = {
    id: 'graph',
    layoutOptions: { ...layoutOptions, ...frameLayoutOptions },
    children: [],
    edges: [],
  }
  const holders = new Map<string, ElkNode>()
  for (const { id, minWidth, padding } of frames) {
    holders.set(id, {
      id,
      layoutOptions: {
        'elk.padding': `[top=${padding.top},left=${padding.left},bottom=${padding.bottom},right=${padding.right}]`,
        // The lanes of a block are one layer, stacked in the order given.
        'elk.separateConnectedComponents': 'false',
        ...(minWidth !== undefined && {
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': `(${minWidth}, 0)`,
        }),
      },
      children: [],
      edges: [],
    })
  }
  // A parent that is no frame leaves its child at the root.
  const holder = (id: string | undefined) => (id === undefined ? undefined : holders.get(id)) ?? root
  for (const frame of frames) {
    holder(frame.parent).children!.push(holders.get(frame.id)!)
  }
  for (const { id, width, height, parent } of input.nodes) {
    holder(parent).children!.push({ id, width, height })
  }
  const orders = new Map([...input.nodes, ...frames].map(({ id, order }) => [id, order ?? Infinity]))
  for (const { children } of [root, ...holders.values()]) {
    children!.sort((a, b) => orders.get(a.id)! - orders.get(b.id)!)
  }
  for (const edge of edges) {
    holder(commonContainer(edge.source, edge.target, parentOf)).edges!.push({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })
  }
  return root
}

/** Every node of an ELK tree, with its children's, and its edges. */
function* walk(node: ElkNode): Generator<ElkNode> {
  yield node
  for (const child of node.children ?? []) {
    yield* walk(child)
  }
}

/**
 * Lays a graph out from left to right with ELK's layered algorithm, routing each edge in right angles, see
 * docs/reference/process-inspector-widget.md#process-graph. An edge whose source or target is not a node or a frame is
 * left out. A graph without frames is laid out flat. With frames, ELK lays each frame out with its children inside
 * (`INCLUDE_CHILDREN`), so an edge to a block meets the frame as a whole, and every coordinate is absolute. The lanes of
 * a block are stacked top to bottom in the order given, each as wide as the block's inside.
 */
export async function layoutGraph(input: GraphInput): Promise<GraphLayout> {
  const frames = input.frames ?? []
  const ids = new Set([...input.nodes.map((node) => node.id), ...frames.map((frame) => frame.id)])
  const edges = input.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))
  const engine = await loadElk()
  const laidOut = await engine.layout(
    frames.length === 0
      ? {
          id: 'graph',
          layoutOptions,
          children: input.nodes.map(({ id, width, height }) => ({ id, width, height })),
          edges: edges.map((edge) => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
        }
      : frameTree(input, edges),
  )
  const positions = new Map<string, GraphPoint>()
  const boxes = new Map<string, GraphBounds>()
  const frameIds = new Set(frames.map((frame) => frame.id))
  const allEdges: ElkExtendedEdge[] = []
  for (const node of walk(laidOut)) {
    allEdges.push(...((node.edges ?? []) as ElkExtendedEdge[]))
    if (node === laidOut) {
      continue
    }
    if (frameIds.has(node.id)) {
      boxes.set(node.id, { x: node.x ?? 0, y: node.y ?? 0, width: node.width ?? 0, height: node.height ?? 0 })
    } else {
      positions.set(node.id, { x: node.x ?? 0, y: node.y ?? 0 })
    }
  }
  const ends = new Map(edges.map((edge) => [edge.id, edge]))
  const routes = new Map<string, GraphRoute>()
  for (const edge of allEdges) {
    const section = edge.sections?.[0]
    const input = ends.get(edge.id)
    if (section && input) {
      routes.set(edge.id, {
        source: input.source,
        target: input.target,
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
      })
    }
  }
  if (frames.length === 0) {
    return { positions, routes }
  }
  // A lane is as wide as the inside of its block.
  for (const frame of frames) {
    const parent = frame.parent === undefined ? undefined : frames.find((other) => other.id === frame.parent)
    const lane = boxes.get(frame.id)
    const block = parent && boxes.get(parent.id)
    if (frame.kind === 'lane' && lane && parent && block) {
      lane.x = block.x + parent.padding.left
      lane.width = block.width - parent.padding.left - parent.padding.right
    }
  }
  return { positions, routes, frames: boxes }
}

/**
 * The route ELK laid out for an edge, or `undefined` when the edge's ends changed since, as while a newer layout runs,
 * see docs/reference/process-inspector-widget.md#process-graph.
 */
export function routeBetween(
  layout: GraphLayout,
  id: string,
  source: string,
  target: string,
): GraphPoint[] | undefined {
  const route = layout.routes.get(id)
  return route?.source === source && route.target === target ? route.points : undefined
}

/** The smallest box that holds every card of a layout and every point of its routes. */
export interface GraphBounds {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The box that covers every node's card, `width` by `height` from its position, every frame and every point of every
 * route, so a route back to an earlier step that passes outside the cards is inside it. An empty layout gives an empty
 * box.
 */
export function layoutBounds(layout: GraphLayout, width: number, height: number): GraphBounds {
  const xs: number[] = []
  const ys: number[] = []
  for (const { x, y } of layout.positions.values()) {
    xs.push(x, x + width)
    ys.push(y, y + height)
  }
  for (const { x, y, width: frameWidth, height: frameHeight } of layout.frames?.values() ?? []) {
    xs.push(x, x + frameWidth)
    ys.push(y, y + frameHeight)
  }
  for (const route of layout.routes.values()) {
    for (const { x, y } of route.points) {
      xs.push(x)
      ys.push(y)
    }
  }
  if (xs.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }
  const [left, right] = [Math.min(...xs), Math.max(...xs)]
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)]
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * The last finished layout of a graph, or `null` before the first one. It lays the graph out again when a node, a size
 * or an edge changes. The previous layout stays until the new one is done, and a layout that finishes after a newer
 * one started is dropped.
 */
export function useGraphLayout(input: GraphInput): GraphLayout | null {
  const [layout, setLayout] = useState<GraphLayout | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const key = JSON.stringify(input)
  useEffect(() => {
    let stale = false
    layoutGraph(JSON.parse(key) as GraphInput).then(
      (result) => {
        if (!stale) {
          setLayout(result)
        }
      },
      (error: unknown) => {
        if (!stale) {
          setFailure(error ?? new Error('The graph layout failed'))
        }
      },
    )
    return () => {
      stale = true
    }
  }, [key])
  if (failure !== null) {
    throw failure
  }
  return layout
}

const distance = (from: GraphPoint, to: GraphPoint) => Math.hypot(to.x - from.x, to.y - from.y)

/** The point `by` from `from` towards `to`. */
function towards(from: GraphPoint, to: GraphPoint, by: number): GraphPoint {
  const length = distance(from, to)
  return length === 0
    ? from
    : { x: from.x + ((to.x - from.x) * by) / length, y: from.y + ((to.y - from.y) * by) / length }
}

/**
 * The midpoint of the longest straight segment of a route, where its label sits, see
 * docs/reference/process-inspector-widget.md#process-graph. A tie goes to the first segment along the route.
 */
export function labelPoint(route: GraphPoint[]): GraphPoint {
  let from = route[0]!
  let to = route[1] ?? from
  let longest = -1
  for (let index = 0; index + 1 < route.length; index += 1) {
    const start = route[index]!
    const end = route[index + 1]!
    const length = distance(start, end)
    if (length > longest) {
      longest = length
      from = start
      to = end
    }
  }
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
}

/**
 * An SVG path through the points of a route: straight segments with a quadratic curve at each bend. The radius is
 * clamped to half the shorter of the two segments at the bend.
 */
export function roundedPath(points: GraphPoint[], radius = 8): string {
  const [first, ...rest] = points
  if (!first) {
    return ''
  }
  let path = `M ${first.x} ${first.y}`
  rest.forEach((point, index) => {
    const before = points[index]!
    const after = rest[index + 1]
    if (!after) {
      path += ` L ${point.x} ${point.y}`
      return
    }
    const round = Math.min(radius, distance(before, point) / 2, distance(point, after) / 2)
    const entry = towards(point, before, round)
    const exit = towards(point, after, round)
    path += ` L ${entry.x} ${entry.y} Q ${point.x} ${point.y} ${exit.x} ${exit.y}`
  })
  return path
}
