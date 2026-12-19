// Where the bay's boats lie (M4 S7): clusters of moored Koli fishing boats 165-395 m off the promenade, with a few small
// sailboats further out. Pure and seeded — the same revetment line gives the same boats on every machine — so the
// placement is tested without a renderer; the drive reads the line from area.json (seaface.revetment) and hands the boats
// to the runek `Boats` component.
//
// The rules, each of them held by boatPlan.test.ts:
//   - every boat is on the sea side of the revetment and at least MIN_OFF (150 m) from it by the same signed distance the
//     shore field is baked from, so none is ever inside the tetrapods or near the stone;
//   - none is farther than MAX_OFF (700 m);
//   - the opening view's wedge stays open water out to OPEN_RANGE: no boat within OPEN_HALF of the start camera's look
//     direction nearer than OPEN_RANGE (the bay is mostly empty in the first frame);
//   - the clusters stay off the last stretch of the road, where the coast turns toward Nariman Point and open water is not a
//     given;
//   - two hulls never overlap (runek/boats/cluster.ts keeps clear water between them).
import { rng } from '@runek/core'
import { mooring, type BoatSpec } from './runek/boats/cluster'
import { cellSize, decodeLand, LAND_CELLS } from './land'
import { SEAWARD } from './runek/swell'
import { signedDistanceToLine, type Point2 } from './shoreField'

/** The nearest a boat lies to the revetment (m): the brief's 150, so a hull is never among the stones or on the surf. */
export const MIN_OFF = 150
/** The farthest (m): past this the haze has them on a desktop day, and on a phone long before. */
export const MAX_OFF = 700
/** The opening view's wedge: half its angle (rad) and how far out it is kept clear (m). */
export const OPEN_HALF = (56 * Math.PI) / 180
export const OPEN_RANGE = 420
/** The last stretch of the line (m) clusters stay off: the coast turns there. */
const TAIL = 260

/** The opening camera, as the plan needs it: where it stands and which way it looks (world xz and yaw, `(sin, cos)`). */
export type OpeningView = { x: number; z: number; yaw: number }

export type PlanOptions = {
  seed?: number
  /** Whether a world point is open water; unknown points are taken as water (the tiles only cover the near coast). */
  isWater?: (x: number, z: number) => boolean
  /** The opening view to keep clear. */
  view?: OpeningView
}

/** Cumulative arc length at each vertex of a polyline, skipping repeated points. */
function arcs(line: readonly Point2[]): number[] {
  const out = [0]
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]))
  return out
}

/** The point at arc length `s` along the line, and the seaward unit normal of the segment it is on (the sea is on the right
 *  of the line's direction, as in signedDistanceToLine). */
function at(line: readonly Point2[], cum: readonly number[], s: number): { x: number; z: number; nx: number; nz: number } {
  let i = 0
  while (i < line.length - 2 && cum[i + 1]! < s) i++
  const [a, b] = [line[i]!, line[i + 1]!]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const t = Math.min(1, Math.max(0, (s - cum[i]!) / length))
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, nx: -(b[1] - a[1]) / length, nz: (b[0] - a[0]) / length }
}

/** Whether a world point is in the opening view's wedge, nearer than OPEN_RANGE. */
export function inOpeningWedge(view: OpeningView, x: number, z: number, margin = 0): boolean {
  const [dx, dz] = [x - view.x, z - view.z]
  if (Math.hypot(dx, dz) > OPEN_RANGE + margin) return false
  const bearing = Math.atan2(dx, dz)
  const off = Math.abs(Math.atan2(Math.sin(bearing - view.yaw), Math.cos(bearing - view.yaw)))
  return off < OPEN_HALF
}

/** The heading moored boats share: bow into the swell, which runs the other way from the seaward normal. */
export const BOW_HEADING = Math.atan2(SEAWARD[0], SEAWARD[1])

/**
 * The boats of the bay for a revetment line. Clusters of two or three Koli boats every 130-280 m of the road, 170-560 m
 * out, and three sailboats 330-480 m out, each kept out of the opening view's wedge and off any land the water check knows.
 */
export function planBoats(revetment: readonly Point2[], options: PlanOptions = {}): BoatSpec[] {
  const { seed = 11, isWater = () => true, view } = options
  if (revetment.length < 2) return []
  const next = rng(seed)
  const cum = arcs(revetment)
  const total = cum[cum.length - 1]!
  const usable = total - TAIL
  const boats: BoatSpec[] = []
  const accept = (candidate: BoatSpec): boolean => {
    const off = signedDistanceToLine(revetment, candidate.x, candidate.z)
    if (off < MIN_OFF || off > MAX_OFF) return false
    if (!isWater(candidate.x, candidate.z)) return false
    if (view && inOpeningWedge(view, candidate.x, candidate.z, 0)) return false
    return true
  }

  for (let s = 60 + next() * 80; s < usable; s += 130 + next() * 150) {
    const p = at(revetment, cum, s)
    const off = 165 + next() * 230
    const [cx, cz] = [p.x + p.nx * off, p.z + p.nz * off]
    const members = mooring(cx, cz, Math.floor(next() * 1e9), { count: 2 + Math.floor(next() * 2), spread: 30, heading: BOW_HEADING, scatter: 0.55, sail: 0 })
    for (const boat of members) if (accept(boat)) boats.push(boat)
  }

  // Three sailboats further out, a third, a half and four fifths of the way along.
  for (const share of [0.3, 0.55, 0.8]) {
    for (let tries = 0; tries < 12; tries++) {
      const p = at(revetment, cum, usable * (share + (next() - 0.5) * 0.06))
      const off = 290 + next() * 150
      const sail = mooring(p.x + p.nx * off, p.z + p.nz * off, Math.floor(next() * 1e9), { count: 1, spread: 1, heading: BOW_HEADING, scatter: 0.9, sail: 1 })[0]!
      const overlaps = boats.some((o) => Math.hypot(o.x - sail.x, o.z - sail.z) < 40)
      if (!overlaps && accept(sail)) {
        boats.push(sail)
        break
      }
    }
  }
  return boats
}

/**
 * Whether a world point is open water by the area's own land masks (land.ts): a point in a tile with no land cell there, or
 * in no tile at all (open sea holds nothing), is water. Used as the plan's `isWater`.
 */
export function waterFrom(area: { tile: number; tiles: { i: number; j: number; land: string }[] }): (x: number, z: number) => boolean {
  const masks = new Map<string, Uint8Array>()
  for (const t of area.tiles) masks.set(`${t.i}_${t.j}`, decodeLand(t.land))
  return (x, z) => {
    const [i, j] = [Math.floor(x / area.tile), Math.floor(z / area.tile)]
    const mask = masks.get(`${i}_${j}`)
    if (!mask) return true
    const cell = cellSize(area.tile)
    const [cx, cz] = [Math.min(LAND_CELLS - 1, Math.floor((x - i * area.tile) / cell)), Math.min(LAND_CELLS - 1, Math.floor((z - j * area.tile) / cell))]
    return mask[cz * LAND_CELLS + cx] === 0
  }
}
