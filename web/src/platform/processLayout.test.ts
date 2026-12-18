import { describe, expect, it } from 'vitest'
import {
  frameAncestors,
  type GraphBounds,
  type GraphInput,
  layoutBounds,
  layoutGraph,
  parentMap,
  roundedPath,
  routeBetween,
} from './processLayout'

describe('roundedPath', () => {
  it('is a straight line for two points', () => {
    expect(
      roundedPath([
        { x: 0, y: 0 },
        { x: 40, y: 0 },
      ]),
    ).toBe('M 0 0 L 40 0')
  })

  it('rounds each bend with a curve that stops short of it by the radius', () => {
    const path = roundedPath(
      [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 40 },
      ],
      8,
    )

    expect(path).toBe('M 0 0 L 32 0 Q 40 0 40 8 L 40 40')
  })

  it('clamps the radius to half the shorter segment', () => {
    const path = roundedPath(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 40 },
      ],
      8,
    )

    expect(path).toBe('M 0 0 L 5 0 Q 10 0 10 5 L 10 40')
  })

  it('is empty for no points', () => {
    expect(roundedPath([])).toBe('')
  })
})

describe('layoutGraph', () => {
  it('places the nodes from left to right and routes each edge from its source to its target', async () => {
    const { positions, routes } = await layoutGraph({
      nodes: [
        { id: 'a', width: 200, height: 64 },
        { id: 'b', width: 200, height: 64 },
        { id: 'c', width: 200, height: 64 },
      ],
      edges: [
        { id: 'a-b', source: 'a', target: 'b' },
        { id: 'b-c', source: 'b', target: 'c' },
        { id: 'c-a', source: 'c', target: 'a' },
        { id: 'a-missing', source: 'a', target: 'missing' },
      ],
    })

    expect(positions.get('b')!.x).toBeGreaterThan(positions.get('a')!.x)
    expect(positions.get('c')!.x).toBeGreaterThan(positions.get('b')!.x)
    expect(routes.get('a-missing')).toBeUndefined()
    expect(routes.get('a-b')).toMatchObject({ source: 'a', target: 'b' })
    expect(routes.get('c-a')).toMatchObject({ source: 'c', target: 'a' })
    const forward = routes.get('a-b')!.points
    expect(forward[0]!.x).toBeCloseTo(positions.get('a')!.x + 200)
    expect(forward.at(-1)!.x).toBeCloseTo(positions.get('b')!.x)
    expect(routes.get('c-a')!.points.length).toBeGreaterThan(2)
  })
})

describe('routeBetween', () => {
  it('returns the points only while the ends are those the route was laid out for', async () => {
    const layout = await layoutGraph({
      nodes: [
        { id: 'a', width: 200, height: 64 },
        { id: 'b', width: 200, height: 64 },
      ],
      edges: [{ id: 'a-b', source: 'a', target: 'b' }],
    })

    expect(routeBetween(layout, 'a-b', 'a', 'b')).toBe(layout.routes.get('a-b')!.points)
    expect(routeBetween(layout, 'a-b', 'a', 'c')).toBeUndefined()
    expect(routeBetween(layout, 'a-b', 'c', 'b')).toBeUndefined()
    expect(routeBetween(layout, 'unknown', 'a', 'b')).toBeUndefined()
  })
})

describe('layoutBounds', () => {
  it('covers the cards and a route that lies outside them', () => {
    const layout = {
      positions: new Map([
        ['a', { x: 10, y: 20 }],
        ['b', { x: 300, y: 20 }],
      ]),
      routes: new Map([
        [
          'back',
          {
            source: 'b',
            target: 'a',
            points: [
              { x: 300, y: 50 },
              { x: 280, y: 130 },
              { x: -6, y: 130 },
              { x: 10, y: 50 },
            ],
          },
        ],
      ]),
    }

    expect(layoutBounds(layout, 200, 64)).toEqual({ x: -6, y: 20, width: 506, height: 110 })
  })

  it('is empty for no nodes', () => {
    expect(layoutBounds({ positions: new Map(), routes: new Map() }, 200, 64)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    })
  })
})

describe('layoutGraph with frames', () => {
  const padding = { top: 52, right: 16, bottom: 16, left: 16 }
  const lanePadding = { top: 36, right: 16, bottom: 16, left: 16 }
  const card = (id: string, parent?: string, order?: number) => ({ id, width: 200, height: 64, parent, order })
  const parallel: GraphInput = {
    nodes: [
      card('before', undefined, 0),
      card('a1', 'p/a'),
      card('b1', 'p/b'),
      card('b2', 'p/b'),
      card('after', undefined, 2),
    ],
    edges: [
      { id: 'before-p', source: 'before', target: 'p' },
      { id: 'b1-b2', source: 'b1', target: 'b2' },
      { id: 'p-after', source: 'p', target: 'after' },
    ],
    frames: [
      { id: 'p', kind: 'block', order: 1, padding },
      { id: 'p/a', parent: 'p', kind: 'lane', order: 0, padding: lanePadding },
      { id: 'p/b', parent: 'p', kind: 'lane', order: 1, padding: lanePadding },
    ],
  }

  /** Asserts each side of `inner` is inside `outer`, so a failure names the side. */
  const expectInside = (inner: GraphBounds, outer: GraphBounds) => {
    expect(inner.x).toBeGreaterThanOrEqual(outer.x)
    expect(inner.y).toBeGreaterThanOrEqual(outer.y)
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height)
  }

  it('puts each step in its lane and each lane in its block, with the lanes stacked in the order given', async () => {
    const { positions, frames } = await layoutGraph(parallel)
    const box = (id: string) => frames!.get(id)!
    const cardBox = (id: string) => ({ ...positions.get(id)!, width: 200, height: 64 })

    expectInside(cardBox('a1'), box('p/a'))
    expectInside(cardBox('b1'), box('p/b'))
    expectInside(cardBox('b2'), box('p/b'))
    expectInside(box('p/a'), box('p'))
    expectInside(box('p/b'), box('p'))
    expect(box('p/a').y + box('p/a').height).toBeLessThanOrEqual(box('p/b').y)
    expect([...positions.keys()]).not.toContain('p')
  })

  it('makes each lane as wide as the inside of its block', async () => {
    const { frames } = await layoutGraph(parallel)
    const block = frames!.get('p')!

    for (const id of ['p/a', 'p/b']) {
      expect(frames!.get(id)!.x).toBe(block.x + padding.left)
      expect(frames!.get(id)!.width).toBe(block.width - padding.left - padding.right)
    }
  })

  it('routes a transition into a block to its left edge and out of it from its right edge, in absolute coordinates', async () => {
    const { positions, routes, frames } = await layoutGraph(parallel)
    const block = frames!.get('p')!

    expect(routes.get('before-p')!.points.at(-1)!.x).toBe(block.x)
    expect(routes.get('p-after')!.points[0]!.x).toBe(block.x + block.width)
    expect(positions.get('before')!.x + 200).toBeLessThan(block.x)
    const inner = routes.get('b1-b2')!.points
    expect(inner[0]!.x).toBeCloseTo(positions.get('b1')!.x + 200)
    expect(inner.at(-1)!.x).toBeCloseTo(positions.get('b2')!.x)
  })

  it('lays a block out at least as wide as its minimum width', async () => {
    const { frames } = await layoutGraph({
      nodes: [card('step', 'r')],
      edges: [],
      frames: [{ id: 'r', kind: 'block', minWidth: 420, padding }],
    })

    expect(frames!.get('r')!.width).toBeGreaterThanOrEqual(420)
  })

  it('lays a graph out flat when it has no frames or an empty list of them', async () => {
    const nodes = [card('a'), card('b')]
    const edges = [{ id: 'a-b', source: 'a', target: 'b' }]

    const flat = await layoutGraph({ nodes, edges })
    const empty = await layoutGraph({ nodes, edges, frames: [] })

    expect(flat.frames).toBeUndefined()
    expect(empty.frames).toBeUndefined()
    expect(empty.positions).toEqual(flat.positions)
  })

  it('covers the frames in the bounds', async () => {
    const layout = await layoutGraph(parallel)
    const block = layout.frames!.get('p')!
    const bounds = layoutBounds(layout, 200, 64)

    expectInside(block, bounds)
  })
})

describe('frameAncestors', () => {
  const parentOf = parentMap({
    nodes: [{ id: 'step', parent: 'lane' }, { id: 'loose' }],
    frames: [{ id: 'lane', parent: 'block' }, { id: 'block', parent: 'outer' }, { id: 'outer' }],
  })

  it('gives the frames that hold an id, nearest first', () => {
    expect(frameAncestors('step', parentOf)).toEqual(['lane', 'block', 'outer'])
    expect(frameAncestors('block', parentOf)).toEqual(['outer'])
  })

  it('gives none for an id that no frame holds, and ends a cycle', () => {
    expect(frameAncestors('loose', parentOf)).toEqual([])
    expect(
      frameAncestors(
        'x',
        new Map([
          ['x', 'y'],
          ['y', 'x'],
        ]),
      ),
    ).toEqual(['y', 'x'])
  })
})
