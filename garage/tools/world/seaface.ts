// The sea face's cross-section on Marine Drive's classic stretch, in local metres (x east, y up, z = -north). From the
// seaward kerb of the sea-side carriageway out:
//
//   1. the promenade: PROMENADE_WIDTH (8 m) of paving, its top at 0.15 m like the pavements, its kerb face at the kerb;
//   2. the sitting wall: WALL_WIDTH (0.6 m) wide, WALL_ABOVE (0.6 m) above the promenade, its top rolled on the side
//      people sit on; a box for collision, front, top, back and both ends;
//   3. the revetment: REVETMENT_WIDTH (12 m) of rubble bed, from wall-top height down to below the water at its outer
//      edge, drawn in grey with no collision.
//
// The land ends at the wall: the coastline is replaced, along the stretch, by the wall's seaward face, so the drawn land,
// the land masks (the streaming stand-in), the collision and area.json's three sea-face lines all come from one boundary.
// North of the stretch the baked coastline and the Coastal Road reclamation stay as they were.
//
// Both ends close: the land's boundary leaves the old coastline, goes out round the revetment's end edge and in to the
// wall's seaward corner, and a return wall stands on that seam, from the old sea wall at the coast to the new wall, as
// tall as the sitting wall (its sill follows the revetment's end edge down below the water). No gap is left at either end
// for a car to drive round, in the render or in the collision.
//
// The stretch (osm-facts §3 and a walk of the snapshot): the sea-side ways run from Nariman Point north to Girgaum
// Chowpatty. Their seaward kerb, as osm2streets draws it, runs unbroken from the chain's southern head (station 0) to
// station 1538 m, where the carriageway widens into the Princess Street (Marine Lines) flyover's approach and the
// Coastal Road reclamation has already pushed the shoreline 34 m out; past it the shoreline keeps receding (36, 40, 52,
// 82, 102 m by station 2000). So the classic sea face is the first STRETCH_END metres of the chain, along STRETCH_WAYS.
//
// The kerb line is the one osm2streets found (roads.ts), cut to the stretch; it runs north to south, so its right is the
// sea (the land is on its left, as on the coastline). Every line and mesh below is that kerb offset to its right.
//
// Its joins are resolved before anything is built or exported: where the drawn kerb zigzags hard enough that a 20.6 m
// offset would fold back through itself, the offending bend is dropped (4 of the drawn 41 points, and the kerb still
// follows the drawn edge to under 0.2 m), and every offset line is checked to be simple and not doubled back before use.

import { TILE, tileName, WATER_LEVEL } from '../../src/world/format.ts'
import { encodeTetrapods, randomQuaternion, TETRAPOD_ARM, tetrapodRandom, tetrapodReach, tetrapodTint, type Tetrapod } from '../../src/world/tetrapod.ts'
import type { Mesh } from './buildings.ts'
import { SEA_SIDE_WAYS } from './lamps.ts'
import { builder, face, merge, projectSt, toMesh, type Builder } from './mesh.ts'
import type { Osm } from './osm.ts'
import { distanceToSegment, type Point, type Polyline } from './polygon.ts'
import type { Projection } from './project.ts'
import { offset } from './walls.ts'

export const PROMENADE_WIDTH = 8 // m from the seaward kerb
export const PROMENADE_HEIGHT = 0.15 // m, its top, like a pavement
export const WALL_WIDTH = 0.6 // m
// The cap's own height: round 1's wall was 0.6 m of face under a barely-there roll, which read from the car as one brown
// extrusion. The face is lifted 20% (0.72 m), so the wall has a band of its own between the promenade and its rolled top.
export const WALL_ABOVE = 0.72 // m above the promenade
export const WALL_TOP = PROMENADE_HEIGHT + WALL_ABOVE
export const WALL_ROLL = 0.08 // m: how far the wall's top is rolled down on the promenade side
export const REVETMENT_WIDTH = 12 // m
export const REVETMENT_EDGE_Y = -2 // m, under the water at WATER_LEVEL
/** The return walls' thickness, on the land side of their seam (the same as the sitting wall's). */
export const RETURN_THICKNESS = WALL_WIDTH
/** The stretch's end, in metres along the sea-side carriageway's chain: the kerb breaks at the flyover's approach. */
export const STRETCH_END = 1538
/** The sea-side carriageway's ways along the stretch, in travel order (the last only in part). */
export const STRETCH_WAYS: readonly number[] = [
  1190354053, 22846055, 1444852909, 1503296248, 1422597186, 1444852910, 1136639104, 1136639105, 1444852911,
  1453296553, 1136629034, 1444852906, 1444852905, 1558097379, 1558097378, 1136622918,
]
const NEAR = 8 // m: a kerb point this close to the chain is one of its kerbs
const KERB_MIN = 2.5 // m: the kerb is at least this far left of the chain's centreline ...
const KERB_MAX = 7 // m: ... and at most this far
const SAME = 0.01 // m: points closer than this are one
const CELL = 0.1 // m: the grid area.json's lines are rounded to, and the meshes built on
const FOLD_TRIES = 16 // how many bends the kerb may lose to its own offsets before the bake stops

/** The sea-side carriageway as one line, and how far along it each point is. */
export interface Chain {
  ways: number[]
  points: Polyline
  stations: number[]
  length: number
}

export function chainOf(points: Polyline, ways: number[] = []): Chain {
  const stations = [0]
  for (let i = 1; i < points.length; i++) stations.push(stations[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  return { ways, points, stations, length: stations[stations.length - 1] ?? 0 }
}

/** Marine Drive's sea-side carriageway (lamps.ts's SEA_SIDE_WAYS) joined end to start, in the direction of travel. */
export function seaSideChain(osm: Osm, proj: Projection): Chain {
  const ways = [...SEA_SIDE_WAYS].flatMap((id) => {
    const way = osm.ways.find((w) => w.id === id)
    return way ? [way] : []
  })
  const line = (id: number): Polyline =>
    osm.ways
      .find((w) => w.id === id)!
      .nodes.map((n) => {
        const node = osm.nodes.get(n)
        if (!node) throw new Error(`way ${id} has node ${n}, which is not in the snapshot`)
        return proj.toLocal(node.lat, node.lon)
      })
  const key = ([x, z]: Point) => `${x.toFixed(3)},${z.toFixed(3)}`
  const starts = new Set(ways.map((w) => key(line(w.id)[0])))
  const ends = new Set(ways.map((w) => key(line(w.id).at(-1)!)))
  const [head] = [...starts].filter((k) => !ends.has(k))
  if (!head) throw new Error('the sea-side ways do not form one chain: none starts where no other ends')

  const order: number[] = []
  const points: Polyline = []
  for (let at = head; ; ) {
    const next = ways.find((w) => !order.includes(w.id) && key(line(w.id)[0]) === at)
    if (!next) break
    order.push(next.id)
    const line_ = line(next.id)
    points.push(...(points.length ? line_.slice(1) : line_))
    at = key(line_.at(-1)!)
  }
  if (order.length !== ways.length) throw new Error(`the sea-side ways are ${ways.length} but only ${order.length} join into one chain`)
  return chainOf(points, order)
}

/** Where a point is against the chain: `s` metres along it, `d` metres from it, and `lateral` metres to its left (the sea side, as the chain travels). */
export function stationOf(chain: Chain, [x, z]: Point): { s: number; d: number; lateral: number } {
  let best = { s: 0, d: Infinity, lateral: 0 }
  for (let i = 0; i + 1 < chain.points.length; i++) {
    const [a, b] = [chain.points[i], chain.points[i + 1]]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = Math.hypot(dx, dz)
    if (length === 0) continue
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (length * length)))
    const [qx, qz] = [a[0] + dx * t, a[1] + dz * t]
    const d = Math.hypot(x - qx, z - qz)
    if (d < best.d) {
      // The left of the direction of travel (north is -z): (dz, -dx) is seaward.
      best = { s: chain.stations[i] + length * t, d, lateral: (x - qx) * (dz / length) + (z - qz) * (-dx / length) }
    }
  }
  return best
}

/** The point `s` metres along the chain. */
export function pointAlong(chain: Chain, s: number): Point {
  return segmentAt(chain, s).point
}

/** The unit direction to the chain's left at `s`: the sea side. */
export function seawardAt(chain: Chain, s: number): Point {
  const { dir } = segmentAt(chain, s)
  return [dir[1] + 0, -dir[0] + 0]
}

function segmentAt(chain: Chain, s: number): { index: number; t: number; point: Point; dir: Point } {
  const at = Math.max(0, Math.min(chain.length, s))
  for (let i = 0; i + 1 < chain.points.length; i++) {
    const [a, b] = [chain.points[i], chain.points[i + 1]]
    const length = chain.stations[i + 1] - chain.stations[i]
    if (length === 0) continue
    if (at <= chain.stations[i + 1] || i === chain.points.length - 2) {
      const t = Math.min(1, (at - chain.stations[i]) / length)
      return { index: i, t, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
    }
  }
  const [last, before] = [chain.points[chain.points.length - 1], chain.points[chain.points.length - 2]]
  const length = Math.hypot(last[0] - before[0], last[1] - before[1]) || 1
  return { index: chain.points.length - 2, t: 1, point: last, dir: [(last[0] - before[0]) / length, (last[1] - before[1]) / length] }
}

/** A kerb's stretch along the sea face, and where it sits in the line it came from. */
export interface SeawardKerb {
  /** The stretch's kerb, as drawn (not yet rounded). */
  kerb: Polyline
  /** The kerb line it came from, and the run's first and last indices in it: the pavement keeps that line outside them. */
  source: { line: Polyline; from: number; to: number }
}

/**
 * The stretch's seaward kerb, from `roads.kerbs`: the longest run of a kerb's points that sits 2.5 to 7 m to the left of
 * the chain, within the stretch, with the sea on the kerb's right. Its `from` and `to` are the run's ends in the source
 * line, so the pavement can keep the rest of that line, both shared endpoints included.
 */
export function seawardKerb(chain: Chain, kerbs: Polyline[], end = STRETCH_END): SeawardKerb {
  let best: (SeawardKerb & { points: number }) | undefined
  for (const kerb of kerbs) {
    const run = seawardRun(chain, kerb, end)
    if (!run || run.kerb.length < 2) continue
    if (!best || run.kerb.length > best.points) best = { kerb: run.kerb, source: { line: kerb, from: run.from, to: run.to }, points: run.kerb.length }
  }
  if (!best) throw new Error('no kerb runs along the sea face: the sea-side ways and roads.kerbs disagree')
  const { kerb } = best
  const covered = Math.abs(stationOf(chain, kerb[0]).s - stationOf(chain, kerb[kerb.length - 1]).s)
  const wanted = Math.min(end, chain.length)
  if (covered < wanted - 100) throw new Error(`the seaward kerb runs only ${covered.toFixed(0)} m of the stretch's ${wanted.toFixed(0)} m`)
  // Its right must be the sea all along it: the meshes and the collision assume it.
  for (let d = 0; d <= 1; d += 0.5) {
    const s = end * d
    const i = nearestIndex(kerb, pointAlong(chain, s))
    const [a, b] = [kerb[Math.max(0, i - 1)], kerb[Math.min(kerb.length - 1, i + 1)]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const right: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
    const here = stationOf(chain, kerb[i])
    const out = stationOf(chain, [kerb[i][0] + right[0], kerb[i][1] + right[1]])
    if (out.lateral <= here.lateral) throw new Error(`the seaward kerb runs with the land on its right at ${here.s.toFixed(0)} m: it would face the wrong way`)
  }
  return best
}

function seawardRun(chain: Chain, kerb: Polyline, end: number): { kerb: Polyline; from: number; to: number } | undefined {
  const inside = kerb.map((p, i) => {
    const { s, d, lateral } = stationOf(chain, p)
    if (d > NEAR || s < -1 || s > end + 2 || lateral < KERB_MIN || lateral > KERB_MAX) return false
    const [a, b] = [kerb[Math.max(0, i - 1)], kerb[Math.min(kerb.length - 1, i + 1)]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const right: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
    return stationOf(chain, [p[0] + right[0], p[1] + right[1]]).lateral > lateral + 0.5
  })
  let best: { kerb: Polyline; from: number; to: number } | undefined
  let [from, to] = [-1, -1]
  const keep = (last: number) => {
    if (from >= 0 && last > from && (!best || last - from + 1 > best.kerb.length)) best = { kerb: kerb.slice(from, last + 1), from, to: last }
    from = -1
  }
  inside.forEach((ok, i) => {
    if (ok) {
      if (from < 0) from = i
      to = i
    } else keep(to)
  })
  keep(to)
  return best
}

/** The three lines area.json carries (and the meshes stand on): the seaward kerb, the wall's seaward face, and the revetment's outer edge. */
export interface Lines {
  kerb: Polyline
  wall: Polyline
  revetment: Polyline
}

/** The offsets the sea face is built at: the promenade's outer edge, the wall's seaward face, the revetment's outer edge. */
const OFFSETS = [PROMENADE_WIDTH, PROMENADE_WIDTH + WALL_WIDTH, PROMENADE_WIDTH + WALL_WIDTH + REVETMENT_WIDTH]

export function seafaceLines(kerb: Polyline): Lines {
  const base = straight(rounded(kerb))
  return {
    kerb: base,
    wall: rounded(offset(base, PROMENADE_WIDTH + WALL_WIDTH)),
    revetment: rounded(offset(base, PROMENADE_WIDTH + WALL_WIDTH + REVETMENT_WIDTH)),
  }
}

/** The promenade and the wall as one plan ring, which the pavements are kept off. */
export function promenadeRing(lines: Lines): Point[] {
  return [...lines.kerb, ...[...lines.wall].reverse()]
}

// The kerb with the bends its own offsets cannot follow dropped: a zigzag whose turns are a few metres apart folds a
// 20.6 m offset back through itself, and no offset of that bend is simple. Each pass finds the first fold in any offset
// line and drops the kerb point inside it that leaves the fewest folds (then the smallest move off the drawn kerb), until
// all three lines are simple. Four of the real stretch's 41 drawn points are all it needs, and the kept ones stay 0.15 m
// of the drawn edge.
function straight(line: Polyline): Polyline {
  const drawn = line
  const folds = (test: Polyline) => OFFSETS.filter((d) => crossingSegments(offset(test, d)) || tight(offset(test, d))).length
  const moved = (test: Polyline) => Math.max(...drawn.map((p) => Math.min(...test.slice(1).map((b, i) => distanceToSegment(p, test[i], b)))))
  let out = line
  for (let k = 0; k < FOLD_TRIES; k++) {
    const fold = OFFSETS.map((d) => {
      const offsetLine = offset(out, d)
      const crossing = crossingSegments(offsetLine)
      if (crossing) return crossing
      const doubled = tight(offsetLine)
      return doubled === null ? null : ([doubled - 1, doubled + 1] as [number, number])
    }).find((pair) => pair !== null)
    if (!fold) return out
    const [i, j] = fold
    let best = { drop: 0, folds: Infinity, moved: Infinity }
    for (let drop = Math.max(1, i); drop <= Math.min(out.length - 2, j + 1); drop++) {
      const test = out.filter((_, at) => at !== drop)
      const [few, away] = [folds(test), moved(test)]
      if (few < best.folds || (few === best.folds && away < best.moved)) best = { drop, folds: few, moved: away }
    }
    out = out.filter((_, at) => at !== best.drop)
  }
  throw new Error(`the seaward kerb still folds its ${OFFSETS[OFFSETS.length - 1]} m offset after dropping ${FOLD_TRIES} bends`)
}

/** The first crossing of a polyline's two segments that are not neighbours, as their indices, or null if it is simple. */
export function crossingSegments(line: Polyline): [number, number] | null {
  for (let i = 0; i + 1 < line.length; i++) {
    for (let j = i + 2; j + 1 < line.length; j++) {
      if (i === 0 && j === line.length - 2) continue
      if (crosses(line[i], line[i + 1], line[j], line[j + 1])) return [i, j]
    }
  }
  return null
}

/** The first segment where a polyline doubles back on itself (a mitre pulled through a sharp corner), or null. */
export function tight(line: Polyline): number | null {
  for (let i = 1; i + 1 < line.length; i++) {
    const [a, b] = [[line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]], [line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]]]
    const [la, lb] = [Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1])]
    if (!la || !lb) continue
    // The drawn kerb never turns more than about 50°; an offset that turns more than 60° has folded itself.
    if (a[0] * b[0] + a[1] * b[1] < 0.5 * la * lb) return i
  }
  return null
}

/** Whether a line is simple: no crossing, no point on an edge it doesn't end, and no doubling back. */
export function isSimpleLine(line: Polyline): boolean {
  if (crossingSegments(line) || tight(line)) return false
  for (const p of line) {
    for (let i = 0; i + 1 < line.length; i++) {
      if (Math.hypot(p[0] - line[i][0], p[1] - line[i][1]) < SAME || Math.hypot(p[0] - line[i + 1][0], p[1] - line[i + 1][1]) < SAME) continue
      if (distanceToSegment(p, line[i], line[i + 1]) < SAME) return false
    }
  }
  return true
}

const side = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  return side(c, d, a) * side(c, d, b) < 0 && side(a, b, c) * side(a, b, d) < 0
}

export interface SeaFace {
  lines: Lines
  /** The promenade's outer edge (8 m from the kerb), which the wall stands on. */
  inner: Polyline
  ways: number[]
  length: number
  /** Drawn: the promenade's top, its kerb face and its ends. */
  promenade: Mesh
  /** Drawn: the wall's face and rolled top, its ends, and the two return walls. */
  wall: Mesh
  /** Drawn: the sloping rubble bed, mid grey, no collision. */
  revetment: Mesh
  /** The tetrapods on the bed (tetrapods()): the bake writes them per tile, the world draws them instanced. No collision. */
  tetrapods: Tetrapod[]
  /** Collision (the tile's `kerbs`): the promenade's top and kerb face; the car climbs it like a pavement. */
  promenadeCollision: Mesh
  /** Collision (the tile's `walls`): the wall as a box (front, top, back, ends) and the two return walls. */
  wallCollision: Mesh
  /** The shoreline the land polygon is built from: the coastline, walled along the stretch, both ends closed. */
  boundary: Polyline[]
  /** The coastline outside the stretch, which keeps its 1 m sea wall. */
  seawall: Polyline[]
  /** `roads.kerbs` without the stretch's seaward kerb, which the promenade takes over (both shared endpoints kept). */
  pavementKerbs: Polyline[]
  /** The promenade and the wall as a plan ring, for keeping pavements off them. */
  promenadePlan: Point[]
  /** The two seams each end closes on, from the old sea wall's end at the coast to the new wall's seaward corner. */
  seams: Polyline[]
  /** The barrier's plan path: the old sea wall's end, round both returns, along the wall's collision face and its ends. */
  barrier: Polyline
}

export function seaface(chain: Chain, kerbs: Polyline[], shore: Polyline[], end = STRETCH_END): SeaFace {
  const { kerb, source } = seawardKerb(chain, kerbs, end)
  const lines = seafaceLines(kerb)
  const inner = rounded(offset(lines.kerb, PROMENADE_WIDTH))
  const length = stationOf(chain, lines.kerb[0]).s
  const { boundary, seawall, seams } = shoreSplit(shore, lines)
  const returns = returnWalls(seams, lines.wall)
  return {
    lines,
    inner,
    ways: chain.ways.filter((id) => STRETCH_WAYS.includes(id)),
    length,
    // The kerb paint reads the promenade's own metres: along the seaward kerb, and out from it (so its kerb face and the
    // first 0.3 m of its top are one band of blocks).
    promenade: projectSt(promenadeMesh(lines.kerb, inner), lines.kerb),
    wall: merge([wallMesh(inner, lines.wall), wallEnds(inner, lines.wall), returns.render]),
    revetment: band(lines.wall, WALL_TOP, lines.revetment, REVETMENT_EDGE_Y, [0, 1, 0]),
    tetrapods: tetrapods(lines),
    promenadeCollision: promenadeCollision(lines.kerb, inner),
    wallCollision: merge([wallCollision(inner, lines.wall), returns.collision]),
    boundary,
    seawall,
    seams,
    barrier: barrierPath(seams, inner, lines.wall),
    promenadePlan: promenadeRing(lines),
    pavementKerbs: kerbs.flatMap((line) => {
      if (line !== source.line) return [line]
      const [lo, hi] = [Math.min(source.from, source.to), Math.max(source.from, source.to)]
      // Both shared endpoints are kept: the pavement runs up to where the promenade's kerb takes over, not into it.
      return [line.slice(0, lo + 1), line.slice(hi)].filter((part) => part.length >= 2)
    }),
  }
}

// --- the tetrapods ---

/** The bake's seed: one number, and the stone is placed the same way at every bake (the acceptance test holds it). */
export const TETRAPOD_SEED = 20261216
/** The rows' distances (m) from the wall's seaward face, out over the bed: six parallel rows, 1.9 m apart, so the stone
 *  covers the bed's whole 12 m and its units overlap each other and the rows beside them (spec §4: 3–4 layers). */
export const TETRAPOD_ROWS: readonly number[] = [1.2, 3.1, 5.0, 6.9, 8.8, 10.7]
/** Units per metre of shoreline: 9, about 0.75 a square metre over the band (spec §4). The rows supply it between them, so
 *  each row is one sixth as dense along the shore as the field is per metre. */
export const TETRAPODS_PER_METRE = 9
/** The three staggered layers the rows make up, two rows each: every layer's rows are walked from their own phase along the
 *  shore, so a unit never lines up with the one beside it and the field reads as three overlapping banks, not a grid. */
export const TETRAPOD_LAYERS = 3
/** The height (m) of a unit's highest tip, at the wall and at the revetment's outer edge: at the wall's own top where the
 *  stone leans on it, and out of the water at the outer edge, so the water washes the last row. */
export const TETRAPOD_TOP_AT_WALL = WALL_TOP + 0.03
export const TETRAPOD_TOP_AT_EDGE = WATER_LEVEL + 0.45
/** How deep (m) a unit is set into the bed at the wall, and less out over the slope: 0–0.2 m, not round 1's 0–0.6, which
 *  buried half the inner row whole (1 048 of its 2 272 units: triangles for stone nobody can see). */
export const TETRAPOD_BURIAL = 0.2
/** The least a unit's crest stands above the bed (m): a unit under this is rubble nobody can see, and is not placed. */
export const TETRAPOD_EXPOSE = 0.15
/** How far (m) a selected unit's arms are lifted clear of the field's crest line, and where: the middle of the bed (m out
 *  from the wall's face), where a lifted unit still stays under the wall's top and its tips project against the water. */
export const TETRAPOD_PROJECT_MIN = 0.3
export const TETRAPOD_PROJECT_MAX = 0.5
export const TETRAPOD_PROJECT_ROWS: readonly [number, number] = [4.5, 9.5]
/** The share of the middle rows' units that are lifted. */
export const TETRAPOD_PROJECTED = 0.45
/** No unit's tip stands higher than this (m): the wall's top and a lifted tip's worth. Stone that broke the wall's line by
 *  more would read as stone on the wall, not at its foot. */
export const TETRAPOD_CREST_MAX = WALL_TOP + 0.2
/** The share of the field's units enlarged to 1.2–1.3×: a few big units among the rest are what makes the scale read. */
export const TETRAPOD_BIG = 0.15

/**
 * The tetrapods on the revetment bed: six jittered rows parallel to the wall in three staggered layers, each unit at its
 * own seeded orientation, scale (0.85 to 1.15, one in seven at 1.2–1.3) and burial (0–0.2 m at the wall, less at the
 * water). Its centre is placed so that the unit's own highest tip stands on the field's crest line (TETRAPOD_TOP_AT_WALL
 * down to TETRAPOD_TOP_AT_EDGE), never under the bed it stands on, and lifted 0.3–0.5 m clear of it for selected units of
 * the middle rows, whose arms then project out of the bank. A unit that is still wholly buried is not placed at all. No
 * unit stands on the promenade's side of the wall. No physics: the wall behind them stays the barrier (bake-world.ts).
 */
export function tetrapods(lines: Lines, seed = TETRAPOD_SEED): Tetrapod[] {
  const random = tetrapodRandom(seed)
  const units: Tetrapod[] = []
  const spacing = TETRAPOD_ROWS.length / TETRAPODS_PER_METRE
  TETRAPOD_ROWS.forEach((row, index) => {
    const line = offset(lines.wall, row)
    const stations = chainOf(line).stations
    const length = stations[stations.length - 1] ?? 0
    // The row's own place in its layer: the three layers' rows are staggered along the shore, so a unit never lines up
    // with the one in the row beside it.
    const layer = Math.floor(index / 2)
    const phase = (layer * spacing) / TETRAPOD_LAYERS
    for (let at = phase + random() * spacing; at < length; at += spacing * (0.7 + 0.6 * random())) {
      const { point, dir } = alongLine(line, stations, at)
      // Seaward is the right of the line's direction (the sea is on the wall's right, as on the kerb's).
      const seaward: Point = [-dir[1], dir[0]]
      const side = Math.min(Math.max(row + (random() - 0.5) * 0.9, 0.5), REVETMENT_WIDTH - 0.3)
      const [x, z] = [point[0] + seaward[0] * (side - row), point[1] + seaward[1] * (side - row)]
      // One unit in seven is enlarged: at 1.2–1.3× a unit reads as the size a tetrapod is, next to the small ones.
      const scale = random() < TETRAPOD_BIG ? 1.2 + 0.1 * random() : 0.85 + 0.3 * random()
      const [qx, qy, qz, qw] = randomQuaternion(random)
      // The unit's own top, from its orientation: its highest arm's tip. The tip face's 0.21 m radius is left out; it is
      // the arm's own end the eye reads.
      const reach = tetrapodReach({ qx, qy, qz, qw, scale })
      const crestLine = TETRAPOD_TOP_AT_WALL + ((TETRAPOD_TOP_AT_EDGE - TETRAPOD_TOP_AT_WALL) * side) / REVETMENT_WIDTH
      const bed = revetmentBed(side)
      // The stone follows the crest line, but its tips are never under the bed it stands on.
      const base = Math.max(crestLine, bed + TETRAPOD_EXPOSE)
      // Selected units of the middle rows are lifted 0.3–0.5 m clear of the line: their arms stand proud of the units
      // beside them, so the bank has tips the eye can count instead of one smooth ridge. Only there: a lifted unit at the
      // wall or at the water would break the wall's line or float.
      const middle = side >= TETRAPOD_PROJECT_ROWS[0] && side <= TETRAPOD_PROJECT_ROWS[1]
      const lift = middle && random() < TETRAPOD_PROJECTED ? TETRAPOD_PROJECT_MIN + (TETRAPOD_PROJECT_MAX - TETRAPOD_PROJECT_MIN) * random() : 0
      // Sunk into the bed, and into the units beside it: deepest at the wall, where the stone is stacked against it.
      const burial = random() * TETRAPOD_BURIAL * (1 - (0.7 * side) / REVETMENT_WIDTH)
      const crest = Math.min(base + lift - burial, TETRAPOD_CREST_MAX)
      // A unit whose highest tip is still under the bed is under the rubble: it is not placed at all, rather than drawn
      // where nothing can see it.
      if (crest <= bed) continue
      const y = crest - reach
      const exposure = crest - bed
      const proud = crest - Math.max(crestLine, bed)
      const [r, g, b] = tetrapodTint(random, crest, WATER_LEVEL, exposure)
      units.push({ x, y, z, qx, qy, qz, qw, scale, r, g, b, exposure, proud })
    }
  })
  return units
}

/** The point `at` metres along a line, and the line's direction there. */
function alongLine(line: Polyline, stations: number[], at: number): { point: Point; dir: Point } {
  for (let i = 0; i + 1 < line.length; i++) {
    const length = stations[i + 1] - stations[i]
    if (length <= 0) continue
    if (at <= stations[i + 1] || i === line.length - 2) {
      const t = Math.min(1, Math.max(0, (at - stations[i]) / length))
      const [a, b] = [line[i], line[i + 1]]
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
    }
  }
  const [a, b] = [line[line.length - 2], line[line.length - 1]]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return { point: b, dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
}

/**
 * A point's signed distance (m) from a line: positive on the line's right — the side the sea face's lines are offset to,
 * which is the sea — and negative on its left (the land). The bake's tests read where a tetrapod stands with it.
 */
export function lateralTo(line: Polyline, [x, z]: Point): number {
  let best = { distance: Infinity, lateral: 0 }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = Math.hypot(dx, dz)
    if (length === 0) continue
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (length * length)))
    const [qx, qz] = [a[0] + dx * t, a[1] + dz * t]
    const distance = Math.hypot(x - qx, z - qz)
    // The right of the direction is `offset`'s own normal, (-dz, dx)/length (walls.ts): the seaward side of these lines.
    if (distance < best.distance) best = { distance, lateral: -((x - qx) * (dz / length) + (z - qz) * (-dx / length)) }
  }
  return best.lateral
}

/** The bed's height (m) at `u` metres from the wall's seaward face: the revetment's straight slope, wall top to -2 m. */
export function revetmentBed(u: number): number {
  return WALL_TOP + ((REVETMENT_EDGE_Y - WALL_TOP) * u) / REVETMENT_WIDTH
}

/** A tile's tetrapods, as the bake writes them: the file's bytes and how many units it holds. */
export interface TetrapodTile {
  key: string
  bytes: Uint8Array
  count: number
}

/** The units sorted into their 256 m tiles: a unit belongs to the tile its centre is in (tiles.ts's rule for triangles). */
export function tetrapodsByTile(units: readonly Tetrapod[]): TetrapodTile[] {
  const tiles = new Map<string, Tetrapod[]>()
  for (const unit of units) {
    const key = tileName(Math.floor(unit.x / TILE), Math.floor(unit.z / TILE))
    const list = tiles.get(key)
    if (list) list.push(unit)
    else tiles.set(key, [unit])
  }
  return [...tiles].map(([key, list]) => ({ key, bytes: encodeTetrapods(list), count: list.length }))
}

// --- the meshes ---

type V3 = [number, number, number]

// A triangle, turned to face `towards` (whatever order the caller gives it in).
function triangle(b: Builder, a: V3, c: V3, d: V3, towards: V3): void {
  const [u, v] = [
    [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    [d[0] - a[0], d[1] - a[1], d[2] - a[2]],
  ]
  const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  // A corner where two of the three points are one (a return's sill meeting its top) is no triangle at all.
  if (Math.hypot(n[0], n[1], n[2]) < 1e-9) return
  const [ia, ic, id] = [vertex3(b, a), vertex3(b, c), vertex3(b, d)]
  if (n[0] * towards[0] + n[1] * towards[1] + n[2] * towards[2] >= 0) b.indices.push(ia, ic, id)
  else b.indices.push(ia, id, ic)
}

function vertex3(b: Builder, [x, y, z]: V3): number {
  b.positions.push(x, y, z)
  return b.positions.length / 3 - 1
}

// A quad a-c-d-e, turned to face `towards`.
function quad(b: Builder, a: V3, c: V3, d: V3, e: V3, towards: V3): void {
  triangle(b, a, c, d, towards)
  triangle(b, a, d, e, towards)
}

// The strip between two lines at two heights; `towards` is the way it must face (up, for a top or a slope).
function band(a: Polyline, ya: number, c: Polyline, yc: number, towards: V3): Mesh {
  const b = builder()
  for (let i = 0; i + 1 < a.length; i++) {
    const [a0, a1, c0, c1] = [
      [a[i][0], ya, a[i][1]],
      [a[i + 1][0], ya, a[i + 1][1]],
      [c[i][0], yc, c[i][1]],
      [c[i + 1][0], yc, c[i + 1][1]],
    ] as [V3, V3, V3, V3]
    triangle(b, a0, c0, c1, towards)
    triangle(b, a0, c1, a1, towards)
  }
  return toMesh(b)
}

// The vertical face along a line from y0 up to y1, facing the line's right (the land side; the lines run with the sea on
// their left).
function facesAlong(line: Polyline, y0: number, y1: number): Mesh {
  const b = builder()
  for (let i = 0; i + 1 < line.length; i++) face(b, line[i + 1], line[i], y0, y1)
  return toMesh(b)
}

// The vertical face along a line the other way, facing the line's left (the sea side).
function facesBack(line: Polyline, y0: number, y1: number): Mesh {
  const b = builder()
  for (let i = 0; i + 1 < line.length; i++) face(b, line[i], line[i + 1], y0, y1)
  return toMesh(b)
}

// Between two parallel lines, the point `u` metres from the first towards the second.
const between = (a: Point, c: Point, u: number, width: number): Point => {
  const t = u / width
  return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t]
}
const lineBetween = (a: Polyline, c: Polyline, u: number, width: number): Polyline => a.map((p, i) => between(p, c[i], u, width))

function promenadeMesh(kerb: Polyline, inner: Polyline): Mesh {
  const b = builder()
  const top = band(kerb, PROMENADE_HEIGHT, inner, PROMENADE_HEIGHT, [0, 1, 0])
  const side = facesAlong(kerb, 0, PROMENADE_HEIGHT)
  for (const mesh of [top, side]) append(b, mesh)
  // The ends: a face across the promenade's width, closing the step.
  for (const [i, towards] of [
    [0, [0, 0, -1]],
    [kerb.length - 1, [0, 0, 1]],
  ] as [number, V3][]) {
    const [a, c, d] = [
      [kerb[i][0], 0, kerb[i][1]],
      [inner[i][0], 0, inner[i][1]],
      [inner[i][0], PROMENADE_HEIGHT, inner[i][1]],
    ] as [V3, V3, V3]
    triangle(b, a, c, d, towards)
    triangle(b, a, d, [kerb[i][0], PROMENADE_HEIGHT, kerb[i][1]], towards)
  }
  return toMesh(b)
}

function promenadeCollision(kerb: Polyline, inner: Polyline): Mesh {
  return merge([facesAlong(kerb, 0, PROMENADE_HEIGHT), band(kerb, PROMENADE_HEIGHT, inner, PROMENADE_HEIGHT, [0, 1, 0])])
}

function wallMesh(inner: Polyline, wall: Polyline): Mesh {
  const b = builder()
  const shoulder = WALL_TOP - WALL_ROLL
  // The promenade-side face, up to where the roll starts: it faces the promenade (the line's right).
  add(b, facesAlong(inner, PROMENADE_HEIGHT, shoulder))
  // The rolled top: a quarter round from the shoulder to the crest, then flat to the seaward edge.
  // A quarter round of radius WALL_ROLL: its left is the vertical face, its top the flat.
  const roll: [number, number][] = [0, 18, 36, 54, 72, 90].map((deg) => {
    const angle = (deg * Math.PI) / 180
    return [WALL_ROLL * (1 - Math.cos(angle)), shoulder + WALL_ROLL * Math.sin(angle)]
  })
  roll.push([WALL_WIDTH, WALL_TOP])
  for (let k = 0; k + 1 < roll.length; k++) {
    const [u0, y0] = roll[k]
    const [u1, y1] = roll[k + 1]
    add(b, band(lineBetween(inner, wall, u0, WALL_WIDTH), y0, lineBetween(inner, wall, u1, WALL_WIDTH), y1, [0, 1, 0]))
  }
  return toMesh(b)
}

function wallEnds(inner: Polyline, wall: Polyline): Mesh {
  const b = builder()
  for (const [i, towards] of [
    [0, [0, 0, -1]],
    [inner.length - 1, [0, 0, 1]],
  ] as [number, V3][]) {
    const [a, c, d, e] = [
      [inner[i][0], PROMENADE_HEIGHT, inner[i][1]],
      [inner[i][0], WALL_TOP, inner[i][1]],
      [wall[i][0], WALL_TOP, wall[i][1]],
      [wall[i][0], PROMENADE_HEIGHT, wall[i][1]],
    ] as [V3, V3, V3, V3]
    triangle(b, a, c, d, towards)
    triangle(b, a, d, e, towards)
  }
  return toMesh(b)
}

// The sitting wall's collision: a box. Its front is the promenade-side face, its back the seaward one, and its ends
// close the two together, so a car meets a solid wall from either side and round either end.
function wallCollision(inner: Polyline, wall: Polyline): Mesh {
  const b = builder()
  add(b, facesAlong(inner, 0, WALL_TOP))
  add(b, facesBack(wall, 0, WALL_TOP))
  add(b, band(inner, WALL_TOP, wall, WALL_TOP, [0, 1, 0]))
  for (const [i, towards] of [
    [0, [0, 0, -1]],
    [inner.length - 1, [0, 0, 1]],
  ] as [number, V3][]) {
    const [a, c, d, e] = [
      [inner[i][0], 0, inner[i][1]],
      [inner[i][0], WALL_TOP, inner[i][1]],
      [wall[i][0], WALL_TOP, wall[i][1]],
      [wall[i][0], 0, wall[i][1]],
    ] as [V3, V3, V3, V3]
    triangle(b, a, c, d, towards)
    triangle(b, a, d, e, towards)
  }
  return toMesh(b)
}

function append(b: Builder, mesh: Mesh): void {
  const base = b.positions.length / 3
  b.positions.push(...mesh.positions)
  for (const i of mesh.indices) b.indices.push(base + i)
}

const add = append

// --- the shoreline ---

/**
 * The coastline with the wall standing in for it along the stretch: one piece from the area's edge to its edge, the wall
 * spliced in between, both ends closed round the revetment's end edge, and the two pieces of coast left outside the
 * stretch (which keep their old 1 m sea wall).
 */
function shoreSplit(shore: Polyline[], lines: Lines): { boundary: Polyline[]; seawall: Polyline[]; seams: Polyline[] } {
  if (!shore.length) return { boundary: [], seawall: [], seams: [] }
  const middle = lines.wall[Math.floor(lines.wall.length / 2)]
  const piece = shore.reduce((best, line) => (distanceTo(line, middle) < distanceTo(best, middle) ? line : best), shore[0])
  const other = shore.filter((line) => line !== piece)
  const near = lines.revetment[0]
  const far = lines.revetment[lines.revetment.length - 1]
  const start = nearestOn(piece, near)
  const end = nearestOn(piece, far)
  // The splice points are computed, not the coast's own: a millimetre grid keeps the pieces' shared endpoints exact.
  const [startPoint, endPoint] = [snap(start.point), snap(end.point)]
  if (start.index > end.index) throw new Error('the coastline runs against the sea face: the land is on the wrong side')
  // The wall stands a metre or more inland of the coast everywhere it runs, or the splice would cross it.
  for (const p of lines.wall) if (distanceTo(piece, p) < 1) throw new Error(`the sea face's wall reaches the coastline at x ${p[0].toFixed(1)}, z ${p[1].toFixed(1)}`)
  // The coast's own points are kept as they are: they end on the area's edge, and rounding them would move them off it.
  const head = dedupe([...piece.slice(0, start.index + 1), startPoint])
  const tail = dedupe([endPoint, ...piece.slice(end.index + 1)])
  // Each end closes round the revetment's end edge: the land never covers the revetment, and the seam is the line the
  // return wall stands on.
  const north: Polyline = dedupe([head[head.length - 1], lines.revetment[0], lines.wall[0]])
  const south: Polyline = dedupe([lines.wall[lines.wall.length - 1], lines.revetment[lines.revetment.length - 1], tail[0]])
  const boundary = [dedupe([...head, ...north.slice(1), ...lines.wall.slice(1), ...south.slice(1), ...tail.slice(1)]), ...other]
  return { boundary, seawall: [head, tail, ...other].filter((line) => line.length >= 2), seams: [north, south] }
}

function nearestOn(line: Polyline, p: Point): { index: number; point: Point } {
  let best = { index: 0, point: line[0], distance: Infinity }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = dx * dx + dz * dz || 1
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length))
    const point: Point = [a[0] + dx * t, a[1] + dz * t]
    const distance = Math.hypot(p[0] - point[0], p[1] - point[1])
    if (distance < best.distance) best = { index: i, point, distance }
  }
  return best
}

function distanceTo(line: Polyline, p: Point): number {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i++) best = Math.min(best, distanceToSegment(p, line[i], line[i + 1]))
  return best
}

// --- the returns ---

// The two return walls: each stands on its seam (the land's boundary piece from the old coastline, round the revetment's
// end edge, to the new wall's seaward corner, in the boundary's own direction), its seaward face on the seam and its
// thickness on the land side (the seam's left, as the land's boundary runs). Its top is the sitting wall's; its sill
// follows the land's edge, down the revetment's end edge to REVETMENT_EDGE_Y and out under the water to the old sea wall.
function returnWalls(seams: Polyline[], wall: Polyline): { render: Mesh; collision: Mesh } {
  const b = builder()
  const corner = (p: Point) => Math.hypot(p[0] - wall[0][0], p[1] - wall[0][1]) < SAME || Math.hypot(p[0] - wall[wall.length - 1][0], p[1] - wall[wall.length - 1][1]) < SAME
  for (const seam of seams) {
    if (seam.length < 2) continue
    // The sill per seam point: the wall's seaward corner meets the sitting wall's top; the rest stands down to the
    // revetment's edge, so the revetment's own end is closed by the same face.
    const sill = seam.map((p) => (corner(p) ? WALL_TOP : REVETMENT_EDGE_Y))
    // The land side of each seam point: its segments' normals, turned towards the land (the seam's left).
    const land = seam.map((_, i) => {
      const before = i > 0 ? seamNormal(seam[i - 1], seam[i]) : undefined
      const after = i + 1 < seam.length ? seamNormal(seam[i], seam[i + 1]) : undefined
      const [sx, sz] = [(before?.[0] ?? 0) + (after?.[0] ?? 0), (before?.[1] ?? 0) + (after?.[1] ?? 0)]
      const length = Math.hypot(sx, sz) || 1
      return [sx / length, sz / length] as Point
    })
    const back = seam.map((p, i): Point => [p[0] + land[i][0] * RETURN_THICKNESS, p[1] + land[i][1] * RETURN_THICKNESS])
    for (let i = 0; i + 1 < seam.length; i++) {
      const [p, q] = [seam[i], seam[i + 1]]
      const [pb, qb] = [back[i], back[i + 1]]
      const [ux, uz] = [(land[i][0] + land[i + 1][0]) / 2, (land[i][1] + land[i + 1][1]) / 2]
      const length = Math.hypot(ux, uz) || 1
      const [lx, lz] = [ux / length, uz / length]
      // The seaward face, on the seam; the land-side face, RETURN_THICKNESS in; and the top between them.
      quad(b, [p[0], sill[i], p[1]], [q[0], sill[i + 1], q[1]], [q[0], WALL_TOP, q[1]], [p[0], WALL_TOP, p[1]], [-lx, 0, -lz])
      quad(b, [pb[0], sill[i], pb[1]], [qb[0], sill[i + 1], qb[1]], [qb[0], WALL_TOP, qb[1]], [pb[0], WALL_TOP, pb[1]], [lx, 0, lz])
      quad(b, [p[0], WALL_TOP, p[1]], [pb[0], WALL_TOP, pb[1]], [qb[0], WALL_TOP, qb[1]], [q[0], WALL_TOP, q[1]], [0, 1, 0])
    }
    // The end at the coast: a face from the seam to its land-side twin, closing the wall where the old sea wall meets it.
    const last = seam.length - 1
    const [p, q] = [seam[last], back[last]]
    quad(b, [p[0], sill[last], p[1]], [q[0], sill[last], q[1]], [q[0], WALL_TOP, q[1]], [p[0], WALL_TOP, p[1]], outwardEnd(seam))
  }
  const mesh = toMesh(b)
  return { render: mesh, collision: mesh }
}

// The unit normal of a seam segment, towards the land: the left of its direction (as the land's boundary runs).
function seamNormal(a: Point, b: Point): Point {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
}

// The unit plan direction out of a seam at its far (coast) end, so the end face looks away from the stretch.
function outwardEnd(seam: Polyline): V3 {
  const [a, b] = [seam[seam.length - 2], seam[seam.length - 1]]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return [(b[0] - a[0]) / length, 0, (b[1] - a[1]) / length]
}

// The barrier's plan path: the north coast's end of the old sea wall, both returns, the wall's collision face (with the
// 0.6 m ends that join it to its seaward line) and the south coast's.
function barrierPath(seams: Polyline[], inner: Polyline, wall: Polyline): Polyline {
  const [north, south] = seams
  if (!north || !south) return []
  const last = inner.length - 1
  return dedupe([
    ...north,
    inner[0],
    ...inner.slice(1),
    wall[last],
    ...south.slice(1),
  ])
}

// A point on the millimetre grid, so a shared endpoint is the same pair of numbers in the lines that meet there.
const snap = ([x, z]: Point): Point => [millimetres(x), millimetres(z)]
const millimetres = (v: number): number => {
  const r = Math.round(v * 1000) / 1000
  return r === 0 ? 0 : r
}

// A line with repeated points dropped.
function dedupe(line: Polyline): Polyline {
  const out: Polyline = []
  for (const p of line) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > SAME) out.push(p)
  return out
}

// A line with repeated points dropped, rounded to the 0.1 m grid area.json and the meshes share.
function rounded(line: Polyline): Polyline {
  const out: Polyline = []
  for (const [x, z] of line) {
    const p: Point = [Math.round(x / CELL) / (1 / CELL), Math.round(z / CELL) / (1 / CELL)]
    if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > SAME) out.push(p)
  }
  return out
}

function nearestIndex(line: Polyline, p: Point): number {
  let best = 0
  let distance = Infinity
  line.forEach((q, i) => {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (d < distance) {
      distance = d
      best = i
    }
  })
  return best
}
