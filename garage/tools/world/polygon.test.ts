import { describe, expect, it } from 'vitest'
import { area, contains, isSimple, joinPolylines, lengthInside, untangle, type Polygon, type Polyline } from './polygon.ts'

// x east, z = -north: this square runs east, then north, then west, so it is counter-clockwise from above.
const square: Polygon = [[0, 0], [2, 0], [2, -2], [0, -2]]

describe('polygon helpers', () => {
  it('gives counter-clockwise rings (seen from above) a positive area', () => {
    expect(area(square)).toBe(4)
    expect(area([...square].reverse())).toBe(-4)
  })

  it('tests points against a ring', () => {
    expect(contains(square, [1, -1])).toBe(true)
    expect(contains(square, [3, -1])).toBe(false)
  })

  it('measures how much of a segment lies inside a ring', () => {
    expect(lengthInside(square, [-1, -1], [3, -1])).toBeCloseTo(2) // straight through
    expect(lengthInside(square, [1, -1], [5, -1])).toBeCloseTo(1) // from inside, out
    expect(lengthInside(square, [3, 0], [3, -2])).toBe(0) // beside it
    const u: Polygon = [[0, 0], [3, 0], [3, -3], [2, -3], [2, -1], [1, -1], [1, -3], [0, -3]]
    expect(lengthInside(u, [-1, -2], [4, -2])).toBeCloseTo(2) // in, out across the gap, in again
  })

  it('splits a bow tie into two simple counter-clockwise triangles', () => {
    const bowTie: Polygon = [[0, 0], [2, -2], [2, 0], [0, -2]]
    expect(isSimple(bowTie)).toBe(false)
    const loops = untangle(bowTie)
    expect(loops).toHaveLength(2)
    for (const loop of loops) {
      expect(isSimple(loop)).toBe(true)
      expect(area(loop)).toBeCloseTo(1)
    }
  })

  it('drops repeated points, spikes and slivers', () => {
    expect(untangle([[0, 0], [0, 0], [2, 0], [2, -2], [3, -2], [2, -2], [0, -2]])).toEqual([square])
    expect(untangle([[0, 0], [1, 0], [2, 1e-9]])).toEqual([])
  })

  it('splits a ring that touches itself at a point', () => {
    const figure8: Polygon = [[0, 0], [1, 0], [1, -1], [2, -1], [2, -2], [1, -2], [1, -1], [0, -1]]
    expect(isSimple(figure8)).toBe(false)
    const loops = untangle(figure8)
    expect(loops.map(area).sort()).toEqual([1, 1])
    expect(loops.every(isSimple)).toBe(true)
  })

  it('joins polylines end to start whatever their order, keeping their direction', () => {
    // The later line feeds the earlier one, and the last one feeds both.
    const chain: Polyline[] = [[[1, 0], [2, 0]], [[2, 0], [3, 0]], [[0, 0], [1, 0]]]
    expect(joinPolylines(chain)).toEqual([[[0, 0], [1, 0], [2, 0], [3, 0]]])

    // A cycle closes on itself, every segment still pointing the way it did.
    const cycle: Polyline[] = [[[1, -1], [0, -1]], [[0, 0], [1, 0]], [[0, -1], [0, 0]], [[1, 0], [1, -1]]]
    const [loop, ...rest] = joinPolylines(cycle)
    expect(rest).toEqual([])
    expect(loop[0]).toEqual(loop[loop.length - 1])
    const segments = (lines: Polyline[]) => lines.flatMap((l) => l.slice(1).map((b, i) => `${l[i]}>${b}`)).sort()
    expect(segments([loop])).toEqual(segments(cycle))

    // Lines that meet end to end, or start to start, are not turned round to join.
    expect(joinPolylines([[[0, 0], [1, 0]], [[2, 0], [1, 0]]])).toHaveLength(2)
    expect(joinPolylines([[[1, 0], [0, 0]], [[1, 0], [2, 0]]])).toHaveLength(2)
  })
})
