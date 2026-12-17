// A tile's stone file (a SF1 fix): the area says how many tetrapods a tile has, only those tiles carry a `.tet`, and the
// file must hold exactly that many. The old loader asked for all 105 tiles' files, swallowed every failure and cached the
// absence, so a lost or truncated file was a silently bare shore.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodeTetrapods, stoneShare, TETRAPOD_FAR_KEEPS, TETRAPOD_MID_LOD, TETRAPOD_MID_SHARE, TETRAPOD_NEAR_LOD, TETRAPOD_NEAR_SHARE, tileTetrapods } from './tetrapod'
import type { Area } from './format'

const ROOT = resolve(import.meta.dirname, '../../public/world/mumbai')
const area: Area = JSON.parse(readFileSync(resolve(ROOT, 'area.json'), 'utf8'))

const unit = { x: 1, y: 0, z: 2, qx: 0, qy: 0, qz: 0, qw: 1, scale: 1, r: 0.5, g: 0.5, b: 0.5, exposure: 0.2, proud: 0.2 }
const file = (count: number): ArrayBuffer => encodeTetrapods(Array.from({ length: count }, () => unit)).buffer as ArrayBuffer

describe('tileTetrapods', () => {
  it('is no stone, and reads no file, for a tile the area gives none', () => {
    expect(tileTetrapods(new ArrayBuffer(0), 'nothing.tet', 0)).toEqual([])
  })

  it('is the file’s units when the count matches the area', () => {
    expect(tileTetrapods(file(3), 'three.tet', 3)).toHaveLength(3)
  })

  it('fails a file that does not hold the count the area gives, instead of drawing a thinner field', () => {
    expect(() => tileTetrapods(file(2), 'short.tet', 3)).toThrow(/short\.tet: 2 tetrapods; area\.json lists 3/)
    expect(() => tileTetrapods(file(4), 'long.tet', 3)).toThrow(/area\.json lists 3/)
  })

  it('fails a page where the stone file should be (the preview server answers unknown paths with the page)', () => {
    expect(() => tileTetrapods(new TextEncoder().encode('<!doctype html>').buffer as ArrayBuffer, 'page.tet', 5)).toThrow(/not a tetrapod file/)
  })
})

describe('stoneShare', () => {
  it('draws the near level’s share inside its band, the middle level’s inside its own, and never steps', () => {
    expect(stoneShare(0)).toBe(TETRAPOD_NEAR_SHARE)
    expect(stoneShare(TETRAPOD_NEAR_LOD - 1)).toBe(TETRAPOD_NEAR_SHARE)
    expect(stoneShare(TETRAPOD_NEAR_LOD)).toBe(TETRAPOD_MID_SHARE)
    expect(stoneShare(TETRAPOD_MID_LOD - 1)).toBe(TETRAPOD_MID_SHARE)
    // Never more than a hair per metre: the density slides over 40 m bands instead of stepping at a cell boundary, so no
    // 64 m cell's stone vanishes at once.
    let previous = stoneShare(0)
    for (let distance = 1; distance <= 1000; distance += 1) {
      const share = stoneShare(distance)
      expect(Math.abs(share - previous), `at ${distance} m`).toBeLessThanOrEqual(0.02)
      expect(share, `at ${distance} m`).toBeLessThanOrEqual(previous + 1e-9)
      previous = share
    }
    // The far field keeps three tenths of the middle level's share, as round 1's thinning did, and a little of it is left
    // even beyond the haze (where the cutoff, not the share, draws nothing).
    // Half of the middle level's share is gone by 200 m (round 1's 180 m step, eased over its 40 m band), and another
    // fifth by 340 m (round 1's 320 m step).
    expect(stoneShare(200)).toBeCloseTo(TETRAPOD_MID_SHARE * TETRAPOD_FAR_KEEPS[0], 6)
    expect(stoneShare(300)).toBeCloseTo(TETRAPOD_MID_SHARE * TETRAPOD_FAR_KEEPS[0], 6)
    expect(stoneShare(1000)).toBeCloseTo(TETRAPOD_MID_SHARE * TETRAPOD_FAR_KEEPS[1], 6)
  })
})

describe('the baked stone', () => {
  it('has a file for every tile the area says has stone, holding exactly its count — and no others', () => {
    const withStone = area.tiles.filter(({ tetrapods }) => tetrapods > 0)
    expect(withStone.length).toBeGreaterThan(0)
    for (const { i, j, tetrapods } of area.tiles) {
      const name = `${i}_${j}`
      if (tetrapods === 0) {
        expect(() => readFileSync(resolve(ROOT, `tiles/${name}.tet`))).toThrow()
        continue
      }
      const bytes = readFileSync(resolve(ROOT, `tiles/${name}.tet`))
      const units = tileTetrapods(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, `${name}.tet`, tetrapods)
      expect(units).toHaveLength(tetrapods)
    }
  })
})
