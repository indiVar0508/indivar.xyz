// What a baked tile's collision says about the ground, read back from its triangles: which of it is carriageway and
// land, so area.json can carry each tile's land mask (src/world/land.ts) and each road's carriageway half-width
// without the bake's polygons. Tiles are rasterised top down at RES metres a sample.
//
// A sample is FLAT where the ground list covers it and no kerb top does (the road, and bare land), KERB where a kerb's
// top (0.15 m) covers it, WATER where there is no ground at all (the sea).

import { TILE, type Collision } from '../../src/world/format.ts'
import { cellSize, encodeLand, LAND_CELLS } from '../../src/world/land.ts'

export const RES = 0.25
const N = TILE / RES
export const WATER = 0
export const FLAT = 1
export const KERB = 2

/** A tile's samples, row by row from its north-west corner (z, then x). */
export type Raster = Uint8Array

function fill(raster: Raster, list: Float32Array, value: number, minY: number, i: number, j: number) {
  const [ox, oz] = [i * TILE, j * TILE]
  for (let t = 0; t < list.length; t += 9) {
    if (Math.max(list[t + 1], list[t + 4], list[t + 7]) < minY) continue
    const [ax, az, bx, bz, cx, cz] = [list[t] - ox, list[t + 2] - oz, list[t + 3] - ox, list[t + 5] - oz, list[t + 6] - ox, list[t + 8] - oz]
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz)
    if (Math.abs(det) < 1e-9) continue // a vertical face seen from above
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) / RES))
    const x1 = Math.min(N - 1, Math.ceil(Math.max(ax, bx, cx) / RES))
    const z0 = Math.max(0, Math.floor(Math.min(az, bz, cz) / RES))
    const z1 = Math.min(N - 1, Math.ceil(Math.max(az, bz, cz) / RES))
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const [px, pz] = [(x + 0.5) * RES, (z + 0.5) * RES]
        const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det
        const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det
        const l3 = 1 - l1 - l2
        if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) raster[z * N + x] = value
      }
    }
  }
}

/** Tile (i, j)'s collision as samples. */
export function rasterise(i: number, j: number, { ground, kerbs }: Pick<Collision, 'ground' | 'kerbs'>): Raster {
  const raster = new Uint8Array(N * N)
  fill(raster, ground, FLAT, -Infinity, i, j)
  fill(raster, kerbs, KERB, 0.1, i, j)
  return raster
}

/** What is at a point of the area's local ground: WATER, FLAT or KERB. */
export type Surface = (x: number, z: number) => number

/** The area's tiles' rasters, by tile name, as a lookup; a point in no tile is water. */
export function surfaceOf(rasters: Map<string, Raster>): Surface {
  return (x, z) => {
    const [i, j] = [Math.floor(x / TILE), Math.floor(z / TILE)]
    const raster = rasters.get(`${i}_${j}`)
    if (!raster) return WATER
    const [sx, sz] = [Math.min(N - 1, Math.floor((x - i * TILE) / RES)), Math.min(N - 1, Math.floor((z - j * TILE) / RES))]
    return raster[sz * N + sx]
  }
}

/** A tile's land mask, packed: a cell is land if at least half its samples are ground or kerb. */
export function landMask(raster: Raster): string {
  const per = cellSize(TILE) / RES
  const cells = new Uint8Array(LAND_CELLS * LAND_CELLS)
  for (let cz = 0; cz < LAND_CELLS; cz++) {
    for (let cx = 0; cx < LAND_CELLS; cx++) {
      let land = 0
      for (let z = 0; z < per; z++) for (let x = 0; x < per; x++) if (raster[(cz * per + z) * N + cx * per + x]) land++
      cells[cz * LAND_CELLS + cx] = land * 2 >= per * per ? 1 : 0
    }
  }
  return encodeLand(cells)
}

const REACH = 12 // how far out a carriageway is looked for, m
const SPACING = 4 // along the centreline, m
const END = 10 // not within this of either end, where a junction widens the road

/**
 * Each road's carriageway half-width in decimetres: at samples every SPACING metres along the centreline, the distance
 * out to the first point either side that is not bare carriageway (a kerb, or no ground); the narrower side; the 5th
 * percentile of those along the road, rounded down. 0 for a road with no sample on a carriageway.
 */
export function halfWidths(roads: [number, number][][], surface: Surface): number[] {
  return roads.map((road) => {
    const spans: number[] = []
    const lengths = [0]
    for (let k = 1; k < road.length; k++) lengths.push(lengths[k - 1] + Math.hypot(road[k][0] - road[k - 1][0], road[k][1] - road[k - 1][1]))
    const total = lengths[road.length - 1]
    const [from, to] = total > 2 * END + 1 ? [END, total - END] : [total / 2, total / 2]
    let k = 1
    for (let s = from; s <= to + 1e-9; s += SPACING) {
      while (k < road.length - 1 && lengths[k] < s) k++
      const [ax, az] = road[k - 1]
      const [bx, bz] = road[k]
      const len = lengths[k] - lengths[k - 1] || 1
      const t = (s - lengths[k - 1]) / len
      const [dx, dz] = [(bx - ax) / len, (bz - az) / len]
      const [px, pz] = [ax + (bx - ax) * t, az + (bz - az) * t]
      if (surface(px, pz) !== FLAT) continue
      const side = (sign: number) => {
        let d = 0
        while (d < REACH && surface(px - dz * sign * (d + RES), pz + dx * sign * (d + RES)) === FLAT) d += RES
        return d
      }
      spans.push(Math.min(side(1), side(-1)))
    }
    if (!spans.length) return 0
    spans.sort((a, b) => a - b)
    return Math.floor(spans[Math.floor((spans.length - 1) * 0.05)] * 10)
  })
}
