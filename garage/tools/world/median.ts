// Marine Drive's planted median (spec 2026-12-14 §5, "The road"): the sea-side and land-side carriageways are split by a
// low kerbed strip with a bed of overlapping foliage. The bake finds it in the road surfaces it already has — the
// landward walk from the sea-side carriageway's own line finds its kerb, a gap with no road on it, and the far
// carriageway's kerb — and writes instanced pieces (position, heading, kind, size) into area.json. The world draws them
// with one instanced MeshLambertMaterial (src/world/Median.tsx), so they add no shader program.
//
// A median is only a median where the gap runs between two carriageways: at a junction the road fills it, the walk finds
// no gap, and the run breaks there (which is where a real median has its gaps, too). The planted mass is kept 1.4-2.0 m
// wide inside the strip and well inside both kerbs (RD1 fix 9): what is left of a 3-4 m strip is two painted kerbs and a
// bed, not a box hedge filling it. Every piece is checked corner by corner after rounding (RD1 fix 3): nothing hangs
// over a carriageway.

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
/** The kerb blocks' setback from the kerb (m), the kerb strip's height, and how far the planted bed is kept from it. */
export const KERB_INSET = 0.4
export const KERB_HEIGHT = 0.18
export const BED_INSET = 0.5
/** The planted mass's width inside the strip (m): never wider than this, and only as wide as the strip leaves room. */
export const PLANT_WIDTH = [1.4, 2.0] as const
/** The kerb blocks' length: one a metre, so a strip reads black and yellow the length of it. */
const KERB_BLOCK = 1.02
/** A cluster of foliage every 1.05-1.4 m, overlapping; a taller shrub every 3-11 m; and, among the clusters, a bougainvillea
 *  in irregular runs (BOUGAINVILLEA_RUN below) and a tall palm or ashoka every 30-60 m. A cluster is three
 *  lobes now, not one (PE1), and each lobe's own vertices carry its shading, so the count comes down and the bed still covers
 *  itself: that is what keeps the whole median inside the brief's 60k-triangle start view. */
const CLUSTER = [1.05, 1.4] as const
const SHRUB = [3, 11] as const
const TREE = [30, 60] as const
/** A bougainvillea's place among the bed's clusters (PE1fix look 2): the pink comes in irregular runs of 1-3 clusters
 *  every 6-9, so it reads as clumps of bougainvillea along the bed — about every fifth cluster, as the brief asks — rather
 *  than a regular tick. */
const BOUGAINVILLEA_RUN = [1, 3] as const
const BOUGAINVILLEA_GAP = [6, 9] as const
/** A tree's trunk's width (m), which is the piece's own footprint: the crown overhangs it, as a real crown does. */
const TRUNK = 0.5

/** One instanced piece: where it stands, which way it runs, what it is, how wide and long it is (m), and its own station
 *  along its strip (m from the strip's start). The station is what the kerb's black-and-yellow paint is read from: a block
 *  a metre, and both edges of one station the same colour, so a block the carriageway check drops cannot shift the parity
 *  of the blocks after it (src/world/medianLook.ts's kerbPaint). */
export type MedianPiece = { x: number; z: number; yaw: number; kind: number; width: number; length: number; station: number }
/** The kinds `median` in area.json carries, in the order the world builds them. */
export const MEDIAN_KINDS = ['kerb', 'cluster', 'shrub', 'bougainvillea', 'palm', 'ashoka'] as const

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

/** A number in 0..1 from an integer-ish seed: the bake's own jitter, the same on every machine (`Math.sin` is not). */
function hash(seed: number): number {
  const v = Math.sin(seed * 12.9898) * 43758.5453
  return v - Math.floor(v)
}
/** A number in [lo, hi] from a seed. */
const between = (seed: number, lo: number, hi: number): number => lo + (hi - lo) * hash(seed)

/**
 * The pieces a strip is drawn with: a kerb block a metre along both edges, and a bed of overlapping foliage clusters
 * (with a taller shrub every few metres) in the middle. The clusters jitter along the strip and across its bed, so no two
 * metres of it are the same shape.
 */
export function piecesOf(strip: MedianStrip): MedianPiece[] {
  const pieces: MedianPiece[] = []
  const stations = strip.points.length
  const length = strip.s1 - strip.s0
  if (stations < 2 || length <= 0) return pieces
  // The strip's own place at `d` metres from its start: its point, its across direction, and the narrowest half-width in
  // the metre either side (a piece must not overhang a kerb the strip pulls in for).
  const at = (d: number) => {
    const i = Math.min(stations - 1, Math.max(0, Math.round(d / ALONG)))
    const first = Math.max(0, Math.min(i - 1, stations - 1))
    const last = Math.min(stations - 1, i + 1)
    const half = Math.min(...strip.halfWidths.slice(first, last + 1))
    const across = strip.across[i]
    return { x: strip.points[i][0], z: strip.points[i][1], across, half, i }
  }
  // A piece's place, rounded to the decimetre area.json carries (RD1 fix 3): the corners are checked on the numbers the
  // file holds, so no piece can be moved onto a carriageway by the write.
  const place = (d: number, across: Point, offset: number): [x: number, z: number] => {
    const i = Math.min(stations - 1, Math.max(0, Math.round(d / ALONG)))
    return [round(strip.points[i][0] + across[0] * offset, 1), round(strip.points[i][1] + across[1] * offset, 1)]
  }

  // The kerb blocks: one a metre on each edge, so the strip is black and yellow the whole way (the world alternates them).
  for (let d = 0; d + KERB_BLOCK / 2 <= length; d += 1) {
    const { across, half } = at(d)
    const yaw = Math.atan2(-across[1], across[0])
    for (const side of [-1, 1]) {
      const [x, z] = place(d, across, side * (half - KERB_INSET))
      pieces.push({ x, z, yaw: round(yaw, 3), kind: 0, width: 0.24, length: round(Math.min(KERB_BLOCK, length - d + 0.02), 2), station: round(d, 1) })
    }
  }

  // The planted bed: 1.4-2.0 m wide where the strip leaves it that much room, and half a metre inside both kerbs.
  const bedOf = (half: number): number => Math.min(PLANT_WIDTH[1], Math.max(0.6, 2 * (half - BED_INSET)))

  // Foliage clusters, 2-3 per 2 m, overlapping and jittered across the bed. One in nine is a bougainvillea: the same
  // cluster, but the world draws it as a green shrub with magenta flower lobes on its top and one side (kind 3).
  let cluster = 0
  let painting = 0
  let quiet = 2
  for (let d = 0.35; d < length; d += between(cluster * 3.7 + strip.s0, CLUSTER[0], CLUSTER[1]), cluster++) {
    const { across, half, i } = at(d)
    const bed = bedOf(half)
    const width = Math.min(bed, between(cluster * 5.1 + i, 1.3, 1.9))
    const along = between(cluster * 8.3 + i, 0.9, 1.5)
    const offset = (hash(cluster * 2.9 + i) - 0.5) * Math.max(0, bed - width)
    const [x, z] = place(d, across, offset)
    const yaw = Math.atan2(-across[1], across[0]) + (hash(cluster * 4.4 + i) - 0.5) * 0.5
    // A run of bougainvillea, then a stretch of plain green: the clumps the brief asks for, in irregular lengths.
    if (painting === 0 && --quiet <= 0) {
      painting = BOUGAINVILLEA_RUN[0] + Math.floor(hash(cluster * 2.3 + i) * (BOUGAINVILLEA_RUN[1] - BOUGAINVILLEA_RUN[0] + 1))
      quiet = BOUGAINVILLEA_GAP[0] + Math.floor(hash(cluster * 5.9 + i) * (BOUGAINVILLEA_GAP[1] - BOUGAINVILLEA_GAP[0] + 1))
    }
    const kind = painting > 0 ? 3 : 1
    if (painting > 0) painting--
    pieces.push({ x, z, yaw: round(yaw, 3), kind, width: round(width, 2), length: round(along, 2), station: round(d, 1) })
  }

  // A taller shrub every 3-11 m: the same lobes, a size up, so the bed's top is uneven.
  let shrub = 0
  for (let d = 1.5; d < length; d += between(shrub * 6.1 + strip.s0, SHRUB[0], SHRUB[1]), shrub++) {
    const { across, half, i } = at(d)
    const bed = bedOf(half)
    const width = Math.min(bed, between(shrub * 3.3 + i, 1.5, 1.9))
    const along = Math.min(bed, between(shrub * 7.7 + i, 1.0, 1.6))
    const offset = (hash(shrub * 5.5 + i) - 0.5) * Math.max(0, bed - width)
    const [x, z] = place(d, across, offset)
    const yaw = Math.atan2(-across[1], across[0]) + (hash(shrub * 9.1 + i) - 0.5) * 0.6
    pieces.push({ x, z, yaw: round(yaw, 3), kind: 2, width: round(width, 2), length: round(along, 2), station: round(d, 1) })
  }

  // A palm or an ashoka every 30-60 m, alternating: a trunk on the bed's centre line, its crown above the carriageways. The
  // piece's own footprint is the trunk (0.5 m), so the corner check still finds it well inside the bed.
  let tree = 0
  for (let d = 18; d < length; d += between(tree * 4.9 + strip.s0, TREE[0], TREE[1]), tree++) {
    const { across, i } = at(d)
    const [x, z] = place(d, across, (hash(tree * 3.3 + i) - 0.5) * 0.3)
    const yaw = Math.atan2(-across[1], across[0]) + (hash(tree * 7.1 + i) - 0.5) * 1.2
    pieces.push({ x, z, yaw: round(yaw, 3), kind: tree % 2 === 0 ? 4 : 5, width: TRUNK, length: TRUNK, station: round(d, 1) })
  }
  return pieces
}

/**
 * Every strip's pieces, with any piece that would stand on the carriageway left out (`onRoad` is the bake's own coverage
 * of the road surfaces). All four corners are checked, and the centre, on the rounded numbers the file carries (RD1 fix
 * 3): a kerb the walk measured a little wide loses its block there, not its margin.
 */
export function medianPieces(strips: MedianStrip[], onRoad?: (p: Point) => boolean): MedianPiece[] {
  const pieces = strips.flatMap(piecesOf)
  if (!onRoad) return pieces
  const clear = (piece: MedianPiece): boolean => {
    const [ux, uz] = [-Math.sin(piece.yaw), -Math.cos(piece.yaw)] // along the piece
    const [ax, az] = [Math.cos(piece.yaw), -Math.sin(piece.yaw)] // across it
    const corners: Point[] = []
    for (const along of [-1, 1]) {
      for (const across of [-1, 1]) {
        corners.push([piece.x + (ux * along * piece.length) / 2 + (ax * across * piece.width) / 2, piece.z + (uz * along * piece.length) / 2 + (az * across * piece.width) / 2])
      }
    }
    return ![...corners, [piece.x, piece.z] as Point].some((p) => onRoad(p))
  }
  return pieces.filter(clear)
}

const round = (v: number, digits = 2) => Number(v.toFixed(digits))
