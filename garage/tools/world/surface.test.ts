import { describe, expect, it } from 'vitest'
import { decodeLand, landShare } from '../../src/world/land.ts'
import { FLAT, halfWidths, KERB, landMask, rasterise, surfaceOf, WATER } from './surface.ts'

// Two triangles: an axis-aligned rectangle from (x0, z0) to (x1, z1) at height y.
const rect = (x0: number, z0: number, x1: number, z1: number, y = 0) =>
  new Float32Array([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1])
const none = new Float32Array()

describe('a tile read back from its triangles', () => {
  it('is carriageway where ground covers it, kerb where a kerb top does, water elsewhere', () => {
    const raster = rasterise(0, 0, { ground: rect(0, 0, 100, 100), kerbs: rect(40, 0, 50, 100, 0.15) })
    const at = surfaceOf(new Map([['0_0', raster]]))
    expect(at(10, 50)).toBe(FLAT)
    expect(at(45, 50)).toBe(KERB)
    expect(at(150, 50)).toBe(WATER)
    expect(at(10, 150)).toBe(WATER)
    expect(at(-5, 50)).toBe(WATER) // no tile
  })

  it('ignores the vertical faces of a kerb', () => {
    const side = new Float32Array([40, 0, 50, 40, 0.15, 50, 40, 0.15, 60, 40, 0, 50, 40, 0.15, 60, 40, 0, 60])
    const raster = rasterise(0, 0, { ground: rect(0, 0, 100, 100), kerbs: side })
    expect(surfaceOf(new Map([['0_0', raster]]))(40.1, 55)).toBe(FLAT)
  })

  it('reads a tile away from the origin', () => {
    const raster = rasterise(-1, 2, { ground: rect(-256, 512, 0, 600), kerbs: none })
    const at = surfaceOf(new Map([['-1_2', raster]]))
    expect(at(-100, 550)).toBe(FLAT)
    expect(at(-100, 700)).toBe(WATER)
  })

  it('packs a land mask by half-covered cells', () => {
    // Ground over the west quarter of the tile, x 0 to 64: 8 of 32 columns.
    const land = decodeLand(landMask(rasterise(0, 0, { ground: rect(0, 0, 64, 256), kerbs: none })))
    expect(landShare(land)).toBeCloseTo(0.25, 5)
    expect(land[0]).toBe(1)
    expect(land[8]).toBe(0)
    expect(landMask(rasterise(0, 0, { ground: none, kerbs: none }))).toBe('')
  })

  it('measures a road to its first kerb, on the narrower side', () => {
    // A road along z = 100, kerbs from 3.6 m north of it and from 4.1 m south of it.
    const tile = rasterise(0, 0, { ground: rect(0, 50, 200, 150), kerbs: new Float32Array([...rect(0, 104.1, 200, 108, 0.15), ...rect(0, 92, 200, 96.4, 0.15)]) })
    const [width] = halfWidths([[[0, 100], [200, 100]]], surfaceOf(new Map([['0_0', tile]])))
    expect(width).toBeGreaterThanOrEqual(35)
    expect(width).toBeLessThanOrEqual(36)
  })
})
