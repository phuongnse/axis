import type { ELK, ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import { useEffect, useState } from 'react'

/** A point of a graph, in the graph's own units. */
export interface GraphPoint {
  x: number
  y: number
}

/**
 * Proposed (#4408, D155): a compound frame that holds steps or nested frames, laid out around them by ELK.
 * `padding` leaves room for the frame's header at the top and for cards and badges inside its sides.
 */
export interface GraphFrameInput {
  id: string
  parent?: string
  padding: { top: number; right: number; bottom: number; left: number }
  /** Vertical gap between disconnected children inside the frame, such as branches of a parallel block. */
  componentGap?: number
}

/** The nodes, optional compound frames, and edges of a graph to lay out. Each node has the size it is drawn at. */
export interface GraphInput {
  nodes: { id: string; width: number; height: number; parent?: string }[]
  edges: { id: string; source: string; target: string }[]
  /** Proposed (#4408, D155): compound frames that hold steps and nested frames. */
  frames?: GraphFrameInput[]
}

/** An edge's route from its source to its target, with the ends it was laid out for. */
export interface GraphRoute {
  source: string
  target: string
  points: GraphPoint[]
}

/**
 * Where each node's and frame's top left corner lies (relative to its parent frame, or root), its absolute position in
 * root coordinates, its laid-out size, and each edge's route in root coordinates.
 */
export interface GraphLayout {
  positions: Map<string, GraphPoint>
  /** Proposed (#4408, D155): root-coordinate positions of every node and frame, for bounds calculation. */
  absolutePositions?: Map<string, GraphPoint>
  /** Proposed (#4408, D155): laid-out size of every node and frame. */
  sizes?: Map<string, { width: number; height: number }>
  routes: Map<string, GraphRoute>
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

let elk: Promise<ELK> | undefined

/** The one ELK instance of the page. The library loads with its first use, in a chunk of its own. */
function loadElk(): Promise<ELK> {
  elk ??= import('elkjs/lib/elk.bundled.js').then(({ default: Elk }) => new Elk())
  return elk
}

/**
 * Lays a graph out from left to right with ELK's layered algorithm, routing each edge in right angles, see
 * docs/reference/process-inspector-widget.md#process-graph. An edge whose source or target is not a node or frame is
 * left out. When `frames` are present, ELK lays out children inside their frames and returns relative node positions
 * alongside root-coordinate routes.
 */
export async function layoutGraph(input: GraphInput): Promise<GraphLayout> {
  const frames = input.frames ?? []
  const frameIds = new Set(frames.map((frame) => frame.id))
  const ids = new Set([...input.nodes.map((node) => node.id), ...frameIds])
  const edges = input.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))
  const engine = await loadElk()

  const positions = new Map<string, GraphPoint>()
  const absolutePositions = new Map<string, GraphPoint>()
  const sizes = new Map<string, { width: number; height: number }>()
  const ends = new Map(edges.map((edge) => [edge.id, edge]))
  const routes = new Map<string, GraphRoute>()

  if (frames.length === 0) {
    const laidOut = await engine.layout({
      id: 'graph',
      layoutOptions,
      children: input.nodes.map(({ id, width, height }) => ({ id, width, height })),
      edges: edges.map((edge) => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
    })
    for (const node of laidOut.children ?? []) {
      const point = { x: node.x ?? 0, y: node.y ?? 0 }
      positions.set(node.id, point)
      absolutePositions.set(node.id, point)
      sizes.set(node.id, { width: node.width ?? 0, height: node.height ?? 0 })
    }
    for (const edge of (laidOut.edges ?? []) as ElkExtendedEdge[]) {
      const section = edge.sections?.[0]
      const end = ends.get(edge.id)
      if (section && end) {
        routes.set(edge.id, {
          source: end.source,
          target: end.target,
          points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
        })
      }
    }
    return { positions, absolutePositions, sizes, routes }
  }

  // Proposed (#4408, D155): build the ELK compound tree with INCLUDE_CHILDREN and root-coordinate edges.
  const frameNodes = new Map<string, ElkNode>()
  const parentOf = new Map<string, string | undefined>()
  for (const frame of frames) {
    const { top, right, bottom, left } = frame.padding
    frameNodes.set(frame.id, {
      id: frame.id,
      layoutOptions: {
        'elk.direction': 'RIGHT',
        'elk.padding': `[top=${top},left=${left},bottom=${bottom},right=${right}]`,
        'elk.spacing.nodeNode': '40',
        'elk.layered.spacing.nodeNodeBetweenLayers': '80',
        'elk.spacing.edgeNode': String(minimumSegment),
        'elk.layered.spacing.edgeNodeBetweenLayers': String(minimumSegment),
        ...(frame.componentGap !== undefined && {
          'elk.spacing.componentComponent': String(frame.componentGap),
          // Keep disconnected branch lanes stacked top-to-bottom in process declaration order.
          'elk.layered.considerModelOrder.components': 'FORCE_MODEL_ORDER',
        }),
      },
      children: [],
    })
    parentOf.set(frame.id, frame.parent !== undefined && frameIds.has(frame.parent) ? frame.parent : undefined)
  }
  const roots: ElkNode[] = []
  const placed = new Set<string>()
  const place = (child: ElkNode, parent: string | undefined) => {
    if (parent !== undefined && frameNodes.has(parent) && !placed.has(parent)) {
      placed.add(parent)
      place(frameNodes.get(parent)!, parentOf.get(parent))
    }
    ;(parent !== undefined && frameNodes.has(parent) ? frameNodes.get(parent)!.children! : roots).push(child)
  }
  for (const node of input.nodes) {
    const parent = node.parent !== undefined && frameIds.has(node.parent) ? node.parent : undefined
    place({ id: node.id, width: node.width, height: node.height }, parent)
  }
  for (const frame of frames) {
    if (!placed.has(frame.id)) {
      placed.add(frame.id)
      place(frameNodes.get(frame.id)!, parentOf.get(frame.id))
    }
  }

  const laidOut = await engine.layout({
    id: 'graph',
    layoutOptions: {
      ...layoutOptions,
      // MODEL_ORDER cycle breaking crashes ELKjs on compound graphs (missing modelOrder.maximum on child graphs);
      // GREEDY_MODEL_ORDER preserves declaration order safely across INCLUDE_CHILDREN frames.
      'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
      'org.eclipse.elk.json.edgeCoords': 'ROOT',
    },
    children: roots,
    edges: edges.map((edge) => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
  })

  const collect = (container: ElkNode, offsetX: number, offsetY: number) => {
    for (const child of container.children ?? []) {
      const rel = { x: child.x ?? 0, y: child.y ?? 0 }
      const abs = { x: offsetX + rel.x, y: offsetY + rel.y }
      positions.set(child.id, rel)
      absolutePositions.set(child.id, abs)
      sizes.set(child.id, { width: child.width ?? 0, height: child.height ?? 0 })
      collect(child, abs.x, abs.y)
    }
  }
  collect(laidOut, 0, 0)
  for (const edge of (laidOut.edges ?? []) as ElkExtendedEdge[]) {
    const section = edge.sections?.[0]
    const end = ends.get(edge.id)
    if (section && end) {
      routes.set(edge.id, {
        source: end.source,
        target: end.target,
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
      })
    }
  }

  // Proposed (#4408, D155): normalize each block frame's branch lanes into uniform, full-width swimlanes stacked in
  // exact declaration order, shifting their internal edge routes to match and recentering the block's own edges.
  const nodeParent = new Map<string, string | undefined>()
  for (const frame of frames) nodeParent.set(frame.id, frame.parent)
  for (const node of input.nodes) nodeParent.set(node.id, node.parent)
  const isInside = (id: string, ancestor: string): boolean => {
    let cur = nodeParent.get(id)
    while (cur !== undefined) {
      if (cur === ancestor) return true
      cur = nodeParent.get(cur)
    }
    return false
  }
  for (const block of frames) {
    if (block.componentGap === undefined) continue
    const lanes = frames.filter((candidate) => candidate.parent === block.id && positions.has(candidate.id))
    if (lanes.length < 2) continue
    const blockAbs = absolutePositions.get(block.id)
    const blockSize = sizes.get(block.id)
    if (!blockAbs || !blockSize) continue
    const maxWidth = Math.max(...lanes.map((lane) => sizes.get(lane.id)?.width ?? 0))
    let y = block.padding.top
    for (const lane of lanes) {
      const oldRel = positions.get(lane.id)!
      const oldAbs = absolutePositions.get(lane.id)!
      const laneSize = sizes.get(lane.id)!
      const newRel = { x: block.padding.left, y }
      const dx = newRel.x - oldRel.x
      const dy = newRel.y - oldRel.y
      positions.set(lane.id, newRel)
      absolutePositions.set(lane.id, { x: oldAbs.x + dx, y: oldAbs.y + dy })
      sizes.set(lane.id, { width: maxWidth, height: laneSize.height })
      if (dx !== 0 || dy !== 0) {
        for (const [id, abs] of absolutePositions.entries()) {
          if (isInside(id, lane.id)) {
            absolutePositions.set(id, { x: abs.x + dx, y: abs.y + dy })
          }
        }
        for (const route of routes.values()) {
          if (isInside(route.source, lane.id) && isInside(route.target, lane.id)) {
            route.points = route.points.map((point) => ({ x: point.x + dx, y: point.y + dy }))
          }
        }
      }
      y += laneSize.height + block.componentGap
    }
    const newWidth = block.padding.left + maxWidth + block.padding.right
    const newHeight = y - block.componentGap + block.padding.bottom
    const dyBlock = (blockSize.height - newHeight) / 2
    const deltaRight = newWidth - blockSize.width
    const blockRel = positions.get(block.id)!
    positions.set(block.id, { x: blockRel.x, y: blockRel.y + dyBlock })
    absolutePositions.set(block.id, { x: blockAbs.x, y: blockAbs.y + dyBlock })
    sizes.set(block.id, { width: newWidth, height: newHeight })
    if (dyBlock !== 0) {
      for (const [id, abs] of absolutePositions.entries()) {
        if (isInside(id, block.id)) {
          absolutePositions.set(id, { x: abs.x, y: abs.y + dyBlock })
        }
      }
      for (const route of routes.values()) {
        if (isInside(route.source, block.id) && isInside(route.target, block.id)) {
          route.points = route.points.map((point) => ({ x: point.x, y: point.y + dyBlock }))
        }
      }
    }
    if (deltaRight !== 0) {
      for (const route of routes.values()) {
        if (route.source === block.id && route.points.length >= 2) {
          route.points[0] = { x: route.points[0]!.x + deltaRight, y: route.points[0]!.y }
        }
      }
    }
  }
  return { positions, absolutePositions, sizes, routes }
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
 * The box that covers every node's card or frame and every point of every route, so a
 * route back to an earlier step that passes outside the cards is inside it. An empty layout gives an empty box.
 */
export function layoutBounds(layout: GraphLayout, width: number, height: number): GraphBounds {
  const xs: number[] = []
  const ys: number[] = []
  const coords = layout.absolutePositions ?? layout.positions
  for (const [id, { x, y }] of coords.entries()) {
    const size = layout.sizes?.get(id)
    xs.push(x, x + (size?.width || width))
    ys.push(y, y + (size?.height || height))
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
