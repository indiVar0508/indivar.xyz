// Marine Drive's planted median (spec 2026-12-14 §5, "The road"): the sea-side and land-side carriageways are split by a
// low kerbed strip with a clipped hedge and small shrubs. The bake finds it in the road surfaces it already has — the
// landward walk from the sea-side carriageway's own line finds its kerb, a gap with no road on it, and the far
// carriageway's kerb — and writes instanced pieces (position, heading, kind, size) into area.json. The world draws them
// with one instanced MeshLambertMaterial (src/world/Median.tsx), so they add no shader program.
//
// A median is only a median where the gap runs between two carriageways: at a junction the road fills it, the walk finds
// no gap, and the run breaks there (which is where a real median has its gaps, too). The hedge is inset from both kerbs,
// so nothing of it stands on a carriageway.

import type { Point, Polyline } from './polygon.ts'
import { pointAlong, seawardAt, type Chain } from './seaface.ts'

/** How far out from the sea-side line the road, the median and the far carriageway are looked for (m). */
const REACH = 30
const STEP = 0.25 // m between samples across the road (a kerb is found to a quarter metre)
const ALONG = 1 // m between stations along the chain
/** A gap narrower or wider than this is not a planted median: a drainage channel, or a slip road's island. */
export const MEDIAN_MIN = 1.2
export const MEDIAN_MAX = 6
/** A run of median shorter than this is not planted (a stray gap at a driveway). */
export const MEDIAN_RUN = 12
/** The hedge's setback from each kerb, and the kerb blocks' own (a piece never hangs over a carriageway: the walk
 *  measures the gap in quarter metres, so a margin covers its error), the hedge's height and the kerb strip's (m). */
export const HEDGE_INSET = 0.5
export const KERB_INSET = 0.4
export const HEDGE_HEIGHT = 0.8
export const KERB_HEIGHT = 0.18
/** Pieces are placed this often along a run: one hedge block, one lighter top, one kerb block a side, a shrub every other. */
const PIECE = 4

/** One instanced piece: where it stands, which way it runs, what it is, and how wide and long it is (m). */
export type MedianPiece = { x: number; z: number; yaw: number; kind: number; width: number; length: number }
/** The kinds `median` in area.json carries, in the order the world builds them. */
export const MEDIAN_KINDS = ['kerb', 'hedge', 'hedgeTop', 'shrub'] as const

/** A median's centre line along the chain, with its half-width where it was measured and the direction it was measured
 *  across (landward, the walk's own): pieces are laid out on that line, so none of them can slide off the kerbs. */
export interface MedianStrip {
  s0: number
  s1: number
  points: Polyline
  halfWidths: number[]
  across: Point[]
}

/**
 * The medians along `chain`: at every station, walk landward (away from the sea) from the chain's own line until the
 * carriageway ends, then over the gap to the next carriageway. A gap between `MEDIAN_MIN` and `MEDIAN_MAX` wide is a
 * median there; consecutive stations with one are joined into runs at least `MEDIAN_RUN` long.
 */
export function medians(chain: Chain, onRoad: (p: Point) => boolean, end = chain.length): MedianStrip[] {
  const stations: { s: number; point: Point; half: number | null; across: Point }[] = []
  for (let s = 0; s <= end; s += ALONG) {
    const point = pointAlong(chain, s)
    const landward = seawardAt(chain, s).map((v) => -v) as Point
    const at = (d: number): Point => [point[0] + landward[0] * d, point[1] + landward[1] * d]
    // The far side of this carriageway: the first sample that is not road, looking landward from the chain.
    let inner = -1
    for (let d = STEP; d <= REACH; d += STEP) {
      if (onRoad(at(d))) continue
      inner = d
      break
    }
    if (inner < 0) {
      stations.push({ s, point, half: null, across: landward })
      continue
    }
    // And the far kerb: the next sample that is road again.
    let outer = -1
    for (let d = inner + STEP; d <= REACH; d += STEP) {
      if (!onRoad(at(d))) continue
      outer = d
      break
    }
    const width = outer > 0 ? outer - inner : 0
    const half = width >= MEDIAN_MIN && width <= MEDIAN_MAX ? width / 2 : null
    // The strip's centre: between the two kerbs the walk found.
    const centre: Point = [point[0] + landward[0] * (inner + width / 2), point[1] + landward[1] * (inner + width / 2)]
    stations.push({ s, point: half === null ? point : centre, half, across: landward })
  }
  const strips: MedianStrip[] = []
  let run: { s: number; point: Point; half: number; across: Point }[] = []
  const keep = () => {
    if (run.length > 0 && run[run.length - 1].s - run[0].s >= MEDIAN_RUN) {
      strips.push({
        s0: run[0].s,
        s1: run[run.length - 1].s,
        points: run.map((r) => r.point),
        halfWidths: run.map((r) => r.half),
        across: run.map((r) => r.across),
      })
    }
    run = []
  }
  for (const station of stations) {
    if (station.half === null) keep()
    else run.push({ s: station.s, point: station.point, half: station.half, across: station.across })
  }
  keep()
  return strips
}

/** The pieces a strip is drawn with: kerb blocks on both edges, a hedge, its lighter top, and shrubs along it. */
export function piecesOf(strip: MedianStrip): MedianPiece[] {
  const pieces: MedianPiece[] = []
  const stations = strip.points.length
  const length = strip.s1 - strip.s0
  const blocks = Math.max(1, Math.round(length / PIECE))
  for (let k = 0; k < blocks; k++) {
    const t = (k + 0.5) / blocks
    const i = Math.min(stations - 1, Math.floor(t * (stations - 1)))
    const [x, z] = strip.points[i]
    // The narrowest the strip is under this piece: a piece must not overhang a kerb the strip pulls in for.
    const first = Math.max(0, Math.floor((k / blocks) * (stations - 1)))
    const last = Math.min(stations - 1, Math.ceil(((k + 1) / blocks) * (stations - 1)))
    const half = Math.min(...strip.halfWidths.slice(first, last + 1))
    // The strip's own frame at this station: across it is the landward direction the walk measured, so the pieces stand
    // on the line between the kerbs, not on a chord of it (a bend's chord can overshoot a kerb).
    const across = strip.across[i]
    const yaw = Math.atan2(-across[1], across[0])
    const span = (length / blocks) * 1.02
    // The kerb blocks stand on the strip's two edges, the hedge between them.
    for (const side of [-1, 1]) {
      pieces.push({ x: round(x + across[0] * side * (half - KERB_INSET)), z: round(z + across[1] * side * (half - KERB_INSET)), yaw: round(yaw, 3), kind: 0, width: 0.24, length: round(Math.min(span, 2.1), 2) })
    }
    // A narrow strip keeps a thinner hedge rather than one that overhangs a kerb.
    const inset = Math.min(HEDGE_INSET, Math.max(0.12, half * 0.3))
    const hedgeHalf = Math.max(0.06, half - inset)
    pieces.push({ x: round(x), z: round(z), yaw: round(yaw, 3), kind: 1, width: round(hedgeHalf * 2, 2), length: round(span, 2) })
    pieces.push({ x: round(x), z: round(z), yaw: round(yaw, 3), kind: 2, width: round(Math.max(0.1, hedgeHalf * 2 - 0.1), 2), length: round(span * 0.96, 2) })
    if (k % 2 === 0) pieces.push({ x: round(x), z: round(z), yaw: round(yaw, 3), kind: 3, width: round(Math.min(hedgeHalf * 1.6, 0.8), 2), length: round(Math.min(hedgeHalf * 1.6, 0.8), 2) })
  }
  return pieces
}

/** Every strip's pieces, with any piece that would stand on the carriageway left out (`onRoad` is the bake's own
 *  coverage of the road surfaces): a kerb the walk measured a little wide loses its block there, not its margin. */
export function medianPieces(strips: MedianStrip[], onRoad?: (p: Point) => boolean): MedianPiece[] {
  const pieces = strips.flatMap(piecesOf)
  if (!onRoad) return pieces
  const clear = (piece: MedianPiece): boolean => {
    const [ux, uz] = [-Math.sin(piece.yaw), -Math.cos(piece.yaw)]
    const centre: Point = [piece.x, piece.z]
    const ends = [-1, 1].map((side): Point => [piece.x + (ux * side * piece.length) / 2, piece.z + (uz * side * piece.length) / 2])
    return ![centre, ...ends].some((p) => onRoad(p))
  }
  const kept = pieces.filter(clear)
  // A hedge's top and shrub stand on the hedge: where a hedge went, they go too (the kerb blocks are their own).
  const at = (piece: MedianPiece) => `${piece.x.toFixed(1)},${piece.z.toFixed(1)}`
  const hedges = new Set(kept.filter((piece) => piece.kind === 1).map(at))
  return kept.filter((piece) => piece.kind === 0 || piece.kind === 1 || hedges.has(at(piece)))
}

const round = (v: number, digits = 2) => Number(v.toFixed(digits))
