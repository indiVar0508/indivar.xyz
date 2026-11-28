import { describe, expect, it } from 'vitest'
import { area, contains, isSimple, untangle, type Polygon } from './polygon.ts'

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
})
