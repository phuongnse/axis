import { describe, expect, it } from 'vitest'
import { makeRoom, shareFixedWidths, type RoomColumn } from './tableRoom'

const column = (key: string, priority?: RoomColumn['priority'], width = 100): RoomColumn => ({ key, width, priority })

describe('makeRoom', () => {
  it('moves low columns first, then the unmarked ones from the right, then high ones, until the rest fit', () => {
    const columns = [
      column('id'),
      column('a', 'high'),
      column('b'),
      column('c', 'low'),
      column('d'),
      column('e', 'low'),
    ]

    expect(makeRoom(300, 0, columns)).toEqual({ moved: ['e', 'c', 'd'], scrolls: false })
    expect(makeRoom(250, 0, columns)).toEqual({ moved: ['e', 'c', 'd', 'b'], scrolls: false })
    expect(makeRoom(150, 0, columns)).toEqual({ moved: ['e', 'c', 'd', 'b', 'a'], scrolls: false })
  })

  it('counts the width of what is not a data column', () => {
    const columns = [column('id'), column('a'), column('b')]

    expect(makeRoom(250, 40, columns)).toEqual({ moved: ['b'], scrolls: false })
  })

  it('never moves the first column and reports that the table scrolls when the rest still do not fit', () => {
    const columns = [column('id', 'low', 400), column('a'), column('b')]

    expect(makeRoom(300, 0, columns)).toEqual({ moved: ['b', 'a'], scrolls: true })
  })

  it('moves none when the columns fit', () => {
    const columns = [column('id'), column('a'), column('b')]

    expect(makeRoom(300, 0, columns)).toEqual({ moved: [], scrolls: false })
  })

  it('moves none and does not scroll before the table has a width', () => {
    const columns = [column('id'), column('a'), column('b')]

    expect(makeRoom(0, 0, columns)).toEqual({ moved: [], scrolls: false })
  })
})

describe('shareFixedWidths', () => {
  const sized = (key: string, width: number): RoomColumn => ({ key, width })

  it('shares the width left equally between narrow columns', () => {
    const shares = shareFixedWidths(900, 0, [sized('a', 100), sized('b', 100), sized('c', 100)])

    expect([...shares]).toEqual([
      ['a', 300],
      ['b', 300],
      ['c', 300],
    ])
  })

  it('lets a column that needs more than the equal share keep its width while the others share the rest', () => {
    const shares = shareFixedWidths(900, 0, [sized('a', 100), sized('wide', 400), sized('c', 100)])

    expect([...shares]).toEqual([
      ['a', 250],
      ['c', 250],
    ])
  })

  it('repeats until every column that shares fits, so dropping one wide column can drop a second', () => {
    // The share is 250, so only 450 keeps its width. The share is then 183, so 240 keeps its width. The share is then
    // 155, so 200 keeps its width, and 100 takes the 110 px that are left.
    const shares = shareFixedWidths(1000, 0, [sized('a', 100), sized('b', 200), sized('c', 240), sized('d', 450)])

    expect([...shares]).toEqual([['a', 110]])
  })

  it('keeps the width of what is not a data column out of the share', () => {
    const shares = shareFixedWidths(940, 40, [sized('a', 100), sized('b', 100), sized('c', 100)])

    expect([...shares.values()]).toEqual([300, 300, 300])
  })

  it('rounds each share down to a whole number of px, so the columns never reach past the width', () => {
    const shares = shareFixedWidths(1000, 0, [sized('a', 100), sized('b', 100), sized('c', 100)])

    expect([...shares.values()]).toEqual([333, 333, 333])
  })

  it('shares nothing when the columns need all the width, or the table has no width yet', () => {
    const columns = [sized('a', 100), sized('b', 100)]

    expect(shareFixedWidths(200, 0, columns).size).toBe(0)
    expect(shareFixedWidths(240, 40, columns).size).toBe(0)
    expect(shareFixedWidths(150, 0, columns).size).toBe(0)
    expect(shareFixedWidths(0, 0, columns).size).toBe(0)
  })
})
