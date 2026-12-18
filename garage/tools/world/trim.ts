// Art Deco trim on the sea-facing row (M3 FA1fix, item 2): the low-poly balconies, the curved balcony that wraps a
// rounded corner, the eyebrow chajjas over the windows and the stairwell fins, built on the bake's own window grid
// (facade.ts) and merged into the building mesh, so they cost no draw call and no shader program.
//
// Marine Drive's row facing the water is Art Deco: a slab at every floor line projecting out over a bay group, a solid
// parapet rail on it, an eyebrow chajja over each window a balcony does not cover, and a vertical stairwell fin. The
// shader paints the same grid farther away (windows.ts); this round builds it for real only where the owner looks: on
// the walls within TRIM.reach of the spawn whose outward normal faces the water.
//
// Everything is placed in the bake's local metres (x east, y up, z = -north), on the wall's own u (metres along the
// ring, continuous round it), so a balcony sits over the bays the shader draws. Each element is skipped if one of its
// outer corners lands in a road surface or in another building (the bake passes `blocked`).

import { FACADE_PACK, FRAME, GROUND_FLOOR, STOREY, WINDOWS, groupWidth, layoutIndex, packLayout, type Layout } from '../../src/world/facade.ts'
import type { Mesh } from './buildings.ts'
import { contains, distanceToSegment, type Point, type Polygon, type Polyline } from './polygon.ts'

/** The trim's measurements (m): the brief's own, in one table. */
export const TRIM = {
  /** Real geometry only on the walls within this many metres of the spawn. */
  reach: 300,
  /** A wall faces the water when its outward normal dotted with the direction to the sea is past this. */
  seaDot: 0.6,
  /** A balcony's projection and its slab's thickness. */
  project: 1.2,
  slab: 0.16,
  /** The parapet rail's height and thickness. */
  rail: 0.9,
  railThickness: 0.08,
  /** An eyebrow chajja: projection, thickness and how far its outer edge drops. */
  chajja: 0.6,
  chajjaThickness: 0.06,
  chajjaDrop: 0.1,
  /** The storey band: how far the band at each floor line projects, and how tall it is. */
  bandProject: 0.1,
  bandHeight: 0.2,
  bandLift: -0.07,
  /** A stairwell fin: its depth, its width along the wall, and the wall length below which a wall gets none. */
  finDepth: 0.4,
  finWidth: 0.35,
  finWall: 15,
  /** A rounded corner's balcony: radius and segments round it, and how far from the spawn corners still get one (the
   *  nearest stretch, where a curve reads; the budget goes further on the flat bays and chajjas that carry to 300 m). */
  cornerRadius: 1.6,
  cornerSegments: 6,
  cornerReach: 150,
  /** The slab stops this far short of the wall, so its faces never fight with the wall's (under 2 cm). */
  attach: 0.01,
  /** A projection is kept this much clear of a road or a neighbour, so float32 rounding can never land one inside. */
  margin: 0.05,
} as const

/** The two trim codes the shader reads: `tint` lightens the wall's colour 8% (slabs, chajjas), `plain` is the wall's own
 *  colour (rails, fins). Both skip the window grid: the geometry is the detail. */
export const TRIM_CODE = { wall: 0, tint: 128, plain: 255 } as const

export type TrimOptions = {
  /** The car's start, in local metres: the middle of the stretch this round builds. */
  spawn: Point
  /** The sea face's wall line: each wall's direction to the water is toward its nearest point. */
  sea: Polyline
  /** How far from the spawn real trim is built (m): TRIM.reach unless a test wants a shorter stretch. */
  reach?: number
  /** The outward normal's dot with the direction to the water past which a wall is sea-facing (TRIM.seaDot). */
  seaDot?: number
  /** How far from the spawn the curved corner balconies reach (m): TRIM.cornerReach. */
  cornerReach?: number
  /** Anything a projection may not poke into: a road surface, another building. Plan coordinates. */
  blocked?: (p: Point) => boolean
}

type Vec3 = [number, number, number]

interface Build {
  positions: number[]
  indices: number[]
  facade: number[]
  building: number[]
  trim: number[]
  layout: number[]
  /** The building's packed layout integer (facade.ts's packLayout), written to all of its vertices. */
  values: number
  id: number
  roof: number
}

const toMesh = (b: Build): Mesh | null =>
  b.indices.length
    ? {
        positions: new Float32Array(b.positions),
        indices: new Uint32Array(b.indices),
        facade: new Float32Array(b.facade),
        building: new Float32Array(b.building),
        trim: new Uint8Array(b.trim),
        layout: new Float32Array(b.layout),
      }
    : null

/** One vertex of a trim face: where it is, the wall's u it belongs to, and which trim code colours it. */
const vertex = (b: Build, [x, y, z]: Vec3, u: number, code: number): number => {
  b.positions.push(x, y, z)
  b.facade.push(u / FACADE_PACK.u, y / FACADE_PACK.v, b.roof / FACADE_PACK.v)
  b.building.push(b.id)
  b.trim.push(code)
  b.layout.push(b.values)
  return b.positions.length / 3 - 1
}

const tri = (b: Build, i: number, j: number, k: number): void => void b.indices.push(i, j, k)

/** A horizontal face, up or down, from a ring of corners (its plan winding fixed here, so callers need not know one).
 *  A fan of a ring whose standard shoelace sum is negative faces up (the wall's own clockwise-in-z convention). */
function flatFace(b: Build, corners: Vec3[], u: number, code: number, up: boolean): void {
  const sum = corners.reduce((total, [x], i) => total + x * corners[(i + 1) % corners.length]![2] - corners[(i + 1) % corners.length]![0] * corners[i]![2], 0)
  const ordered = (sum < 0) === up ? corners : [...corners].reverse()
  const [i0, ...rest] = ordered.map((p) => vertex(b, p, u, code))
  for (let k = 0; k + 1 < rest.length; k++) tri(b, i0!, rest[k]!, rest[k + 1]!)
}

/** A vertical quad from a to c, from height y0 up to y1, facing the plan direction `out`. */
function wallFace(b: Build, a: Point, c: Point, y0: number, y1: number, out: Point, u: number, code: number): void {
  const [dx, dz] = [c[0] - a[0], c[1] - a[1]]
  const [p, q] = -dz * out[0] + dx * out[1] >= 0 ? [a, c] : [c, a]
  const i = vertex(b, [p[0], y0, p[1]], u, code)
  vertex(b, [q[0], y0, q[1]], u, code)
  vertex(b, [q[0], y1, q[1]], u, code)
  vertex(b, [p[0], y1, p[1]], u, code)
  tri(b, i, i + 1, i + 2)
  tri(b, i, i + 2, i + 3)
}

const add = (p: Point, d: Point, k: number): Point => [p[0] + d[0] * k, p[1] + d[1] * k]
const unit = ([x, z]: Point): Point => {
  const length = Math.hypot(x, z) || 1
  return [x / length, z / length]
}
const neg = ([x, z]: Point): Point => [-x, -z]
/** The outward normal of an edge a→b of a ring that turns positive by polygon.ts's area(): the left of a→b. */
const outward = (a: Point, b: Point): Point => unit([-(b[1] - a[1]), b[0] - a[0]])
const rotate = ([x, z]: Point, angle: number): Point => [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)]

/** The nearest point of a polyline, and how far it is. */
export function nearestOnLine(p: Point, line: Polyline): { point: Point; distance: number } {
  let best = { point: line[0]!, distance: Infinity }
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = dx * dx + dz * dz
    const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length)) : 0
    const point: Point = [a[0] + dx * t, a[1] + dz * t]
    const distance = Math.hypot(p[0] - point[0], p[1] - point[1])
    if (distance < best.distance) best = { point, distance }
  }
  return best
}

/** How far a ring is from a point (0 inside it): the nearest of its edges. */
export function distanceToRing(ring: Polygon, p: Point): number {
  if (contains(ring, p)) return 0
  return Math.min(...ring.map((a, i) => distanceToSegment(p, a, ring[(i + 1) % ring.length]!)))
}

/** A ring's edges in ring order, each from a to b, with the u (metres along the ring) its a carries. Edges are split
 *  where the facade's u would wrap (`limit`), so no wall quad ever interpolates its u backwards across the wrap. */
export interface RingEdge {
  a: Point
  b: Point
  u0: number
  length: number
}

export function ringEdges(ring: Polygon, limit = FACADE_PACK.u): RingEdge[] {
  const out: RingEdge[] = []
  let u = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length <= 1e-9) continue
    let done = 0
    while (length - done > 1e-9) {
      let room = limit - u
      if (room <= 1e-9) {
        u = 0
        room = limit
      }
      const take = Math.min(length - done, room)
      const [t0, t1] = [done / length, (done + take) / length]
      out.push({
        a: [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
        b: [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
        u0: u,
        length: take,
      })
      u += take
      done += take
    }
  }
  return out
}

/** The balconies, chajjas and fins of one building's sea-facing walls, or null if it has no sea-facing wall in range. */
export function wallTrim(footprint: Polygon, height: number, layout: Layout, id: number, options: TrimOptions): Mesh | null {
  const reach = options.reach ?? TRIM.reach
  if (height < GROUND_FLOOR + STOREY || distanceToRing(footprint, options.spawn) > reach) return null
  const window = WINDOWS[layoutIndex(layout.style)]!
  const group = groupWidth(layout)
  const storeys: number[] = []
  // A storey needs room for the window and its chajja under the parapet band (the top 0.95 m).
  for (let floor = STOREY; floor + window.head + TRIM.chajjaThickness < height - 0.95; floor += STOREY) storeys.push(floor)
  if (!storeys.length) return null
  const blocked = options.blocked ?? (() => false)
  const b: Build = {
    positions: [],
    indices: [],
    facade: [],
    building: [],
    trim: [],
    layout: [],
    values: packLayout(layout),
    id,
    roof: height,
  }

  const edges = ringEdges(footprint).map((edge) => {
    const n = outward(edge.a, edge.b)
    const mid = add(edge.a, unit([edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]]), edge.length / 2)
    const sea = nearestOnLine(mid, options.sea).point
    const toSea = unit([sea[0] - mid[0], sea[1] - mid[1]])
    return { ...edge, n, dir: unit([edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]]), toSea, seaward: n[0] * toSea[0] + n[1] * toSea[1] > (options.seaDot ?? TRIM.seaDot) }
  })

  for (const edge of edges) {
    if (!edge.seaward) continue
    const { a: from, dir, n, u0, length } = edge
    const at = (u: number): Point => add(from, dir, u - u0)
    const first = Math.floor(u0 / group)
    const last = Math.floor((u0 + length) / group)
    // The spans of this wall a balcony actually gets: the band is skipped there (it would be hidden inside the slab).
    const balconies: [number, number][] = []
    for (let g = first; g <= last; g++) {
      const start = g * group
      const baysEnd = start + layout.groupBays * layout.pitch
      if (g % layout.balconyEvery !== 0 || baysEnd - start <= layout.pitch) continue
      if (start < u0 - 1e-6 || baysEnd > u0 + length + 1e-6) continue
      if (blocked(add(at(start), n, TRIM.project + TRIM.margin)) || blocked(add(at(baysEnd), n, TRIM.project + TRIM.margin))) continue
      balconies.push([start, baysEnd])
    }
    for (const floor of storeys) {
      for (let g = first; g <= last; g++) {
        const start = g * group
        const baysEnd = start + layout.groupBays * layout.pitch
        const balcony = g % layout.balconyEvery === 0 && start >= u0 - 1e-6 && baysEnd <= u0 + length + 1e-6
        if (balcony && baysEnd - start > layout.pitch) {
          const [p, q] = [at(start), at(baysEnd)]
          const [pa, qa] = [add(p, n, TRIM.project + TRIM.margin), add(q, n, TRIM.project + TRIM.margin)]
          if (!blocked(pa) && !blocked(qa) && !blocked(add(add(p, n, TRIM.project + TRIM.margin), unit([q[0] - p[0], q[1] - p[1]]), (baysEnd - start) / 2))) {
            balconySlab(b, p, q, n, floor, start)
          }
        }
        for (let k = 0; k < layout.groupBays; k++) {
          const centre = start + (k + 0.5) * layout.pitch
          if (centre < u0 - 1e-6 || centre > u0 + length + 1e-6) continue
          if (balcony) continue
          const w = at(centre)
          if (blocked(add(w, n, TRIM.chajja + TRIM.margin))) continue
          chajja(b, w, dir, n, floor, centre, window.head, window.half + FRAME)
        }
      }
    }
    // The slab band along the whole wall at every floor line: Art Deco's horizontal line, and what makes the storeys
    // read at a glance even where there is no balcony. Where a balcony slab is in front of it the band would be hidden
    // inside it, so it is skipped there (no triangles spent on what cannot be seen).
    for (const floor of storeys) {
      for (const [start, end] of gaps(u0, u0 + length, balconies)) {
        const [p, q] = [at(start), at(end)]
        if (end - start < 0.3) continue
        if (blocked(add(p, n, TRIM.bandProject + TRIM.margin)) || blocked(add(q, n, TRIM.bandProject + TRIM.margin))) continue
        storeyBand(b, p, q, n, floor, start)
      }
    }
    // One stairwell fin on a bay pier near the middle of a wall longer than TRIM.finWall.
    if (length > TRIM.finWall) {
      const fin = Math.min(length - TRIM.finWidth - 0.2, Math.max(0.2, Math.round(length / 2 / group) * group))
      if (fin > 0.2 && !blocked(add(at(u0 + fin), n, TRIM.finDepth + TRIM.margin))) stairFin(b, at(u0 + fin), dir, n, u0 + fin)
    }
  }

  // A curved balcony wrapping a rounded corner, on every floor above the ground one. A corner is rounded when it points
  // at the water: the bisector of its two walls' normals heads for the sea. That is the row's sea-facing corners — the
  // ones you see from the car — even where each wall on its own is more parallel to the shore than square to it.
  const corners = distanceToRing(footprint, options.spawn) <= (options.cornerReach ?? TRIM.cornerReach)
  for (let i = 0; corners && i < edges.length; i++) {
    const before = edges[(i + edges.length - 1) % edges.length]!
    const here = edges[i]!
    const [n1, n2] = [before.n, here.n]
    const bisector = unit([n1[0] + n2[0], n1[1] + n2[1]])
    const sea = nearestOnLine(here.a, options.sea).point
    const toSea = unit([sea[0] - here.a[0], sea[1] - here.a[1]])
    if (bisector[0] * toSea[0] + bisector[1] * toSea[1] <= (options.seaDot ?? TRIM.seaDot)) continue
    const sweep = Math.atan2(n1[0] * n2[1] - n1[1] * n2[0], n1[0] * n2[0] + n1[1] * n2[1])
    // A corner's walls turn: too little and it is no corner, too much and the arc would run round the block.
    if (Math.abs(sweep) < 0.2 || Math.abs(sweep) > Math.PI * 0.62) continue
    const arc: Point[] = []
    for (let s = 0; s <= TRIM.cornerSegments; s++) arc.push(add(here.a, rotate(n1, (sweep * s) / TRIM.cornerSegments), TRIM.cornerRadius))
    const clear = arc.every((p) => !blocked(add(p, unit([p[0] - here.a[0], p[1] - here.a[1]]), TRIM.margin)))
    if (!clear) continue
    for (const floor of storeys) cornerBalcony(b, here.a, arc, floor, here.u0)
  }

  return toMesh(b)
}

/** The parts of [from, to] that `taken` does not cover, in order: what is left of a wall for its bands. */
function gaps(from: number, to: number, taken: [number, number][]): [number, number][] {
  const sorted = [...taken].sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  let at = from
  for (const [start, end] of sorted) {
    if (start > at) out.push([at, Math.min(start, to)])
    at = Math.max(at, end)
  }
  if (at < to) out.push([at, to])
  return out.filter(([a, b]) => b > a)
}

/** A balcony over a wall's bay group: a 0.16 m slab, a solid 0.9 m rail round its front, its back flush to the wall. */
function balconySlab(b: Build, a: Point, c: Point, n: Point, floor: number, u: number): void {
  const [al, cl] = [add(a, n, TRIM.attach), add(c, n, TRIM.attach)]
  const [ao, co] = [add(a, n, TRIM.project), add(c, n, TRIM.project)]
  const top = floor + TRIM.slab
  for (const [height, up] of [[top, true], [floor, false]] as const) {
    flatFace(b, [[al[0], height, al[1]], [ao[0], height, ao[1]], [co[0], height, co[1]], [cl[0], height, cl[1]]], u, TRIM_CODE.tint, up)
  }
  wallFace(b, ao, co, floor, top, n, u, TRIM_CODE.tint)
  wallFace(b, al, ao, floor, top, neg(unit([c[0] - a[0], c[1] - a[1]])), u, TRIM_CODE.tint)
  wallFace(b, co, cl, floor, top, unit([c[0] - a[0], c[1] - a[1]]), u, TRIM_CODE.tint)
  // The rail: its outer and inner faces, its top, and its two ends.
  const [ri, ro] = [TRIM.project - TRIM.railThickness, TRIM.project]
  const [ail, cil, aio, cio] = [add(a, n, ri), add(c, n, ri), add(a, n, ro), add(c, n, ro)]
  const railTop = top + TRIM.rail
  wallFace(b, aio, cio, top, railTop, n, u, TRIM_CODE.plain)
  wallFace(b, cil, ail, top, railTop, neg(n), u, TRIM_CODE.plain)
  flatFace(b, [[aio[0], railTop, aio[1]], [cio[0], railTop, cio[1]], [cil[0], railTop, cil[1]], [ail[0], railTop, ail[1]]], u, TRIM_CODE.plain, true)
  const along = unit([c[0] - a[0], c[1] - a[1]])
  wallFace(b, ail, aio, top, railTop, neg(along), u, TRIM_CODE.plain)
  wallFace(b, cio, cil, top, railTop, along, u, TRIM_CODE.plain)
}

/** An eyebrow chajja over one window: 0.6 m out, 0.06 m thick, its outer edge 0.1 m lower than its head. */
function chajja(b: Build, centre: Point, dir: Point, n: Point, floor: number, u: number, head: number, half: number): void {
  const [al, cl] = [add(add(centre, dir, -half), n, TRIM.attach), add(add(centre, dir, half), n, TRIM.attach)]
  const [ao, co] = [add(al, n, TRIM.chajja - TRIM.attach), add(cl, n, TRIM.chajja - TRIM.attach)]
  const top = floor + head + TRIM.chajjaThickness
  const outer = top - TRIM.chajjaDrop
  flatFace(b, [[al[0], top, al[1]], [ao[0], outer, ao[1]], [co[0], outer, co[1]], [cl[0], top, cl[1]]], u, TRIM_CODE.tint, true)
  flatFace(b, [[al[0], top - TRIM.chajjaThickness, al[1]], [ao[0], outer - TRIM.chajjaThickness, ao[1]], [co[0], outer - TRIM.chajjaThickness, co[1]], [cl[0], top - TRIM.chajjaThickness, cl[1]]], u, TRIM_CODE.tint, false)
  wallFace(b, ao, co, outer - TRIM.chajjaThickness, outer, n, u, TRIM_CODE.tint)
  // Its two ends: a chajja is a solid slab, not a plane.
  wallFace(b, al, ao, outer - TRIM.chajjaThickness, top, neg(dir), u, TRIM_CODE.tint)
  wallFace(b, co, cl, outer - TRIM.chajjaThickness, top, dir, u, TRIM_CODE.tint)
}

/** The horizontal band at a floor line: a 0.1 m ledge, 0.22 m tall, along the whole sea-facing wall. */
function storeyBand(b: Build, a: Point, c: Point, n: Point, floor: number, u: number): void {
  const [al, cl] = [add(a, n, TRIM.attach), add(c, n, TRIM.attach)]
  const [ao, co] = [add(a, n, TRIM.bandProject), add(c, n, TRIM.bandProject)]
  // The band sits inside a balcony slab's own depth and height (0.16 m thick, 1.2 m out), so where a balcony exists it is
  // hidden inside it and its faces never fight with the slab's: no coplanar top, no shimmering patch.
  const [y0, y1] = [floor + TRIM.bandLift, floor + TRIM.bandLift + TRIM.bandHeight]
  wallFace(b, ao, co, y0, y1, n, u, TRIM_CODE.tint)
  flatFace(b, [[al[0], y0, al[1]], [ao[0], y0, ao[1]], [co[0], y0, co[1]], [cl[0], y0, cl[1]]], u, TRIM_CODE.tint, false)
  flatFace(b, [[al[0], y1, al[1]], [ao[0], y1, ao[1]], [co[0], y1, co[1]], [cl[0], y1, cl[1]]], u, TRIM_CODE.tint, true)
}

/** A stairwell fin: a 0.4 m deep blade, the ground floor to the roof, on one bay of the wall. */
function stairFin(b: Build, at: Point, dir: Point, n: Point, u: number): void {
  const [al, cl] = [at, add(at, dir, TRIM.finWidth)]
  const [ao, co] = [add(al, n, TRIM.finDepth), add(cl, n, TRIM.finDepth)]
  const [y0, y1] = [GROUND_FLOOR, b.roof]
  wallFace(b, ao, co, y0, y1, n, u, TRIM_CODE.plain)
  wallFace(b, al, ao, y0, y1, neg(dir), u, TRIM_CODE.plain)
  wallFace(b, co, cl, y0, y1, dir, u, TRIM_CODE.plain)
  flatFace(b, [[al[0], y0, al[1]], [ao[0], y0, ao[1]], [co[0], y0, co[1]], [cl[0], y0, cl[1]]], u, TRIM_CODE.plain, false)
}

/** The curved balcony wrapping a rounded corner: a 6-segment slab over the sector between the two walls' normals, and a
 *  rail round its arc. */
function cornerBalcony(b: Build, corner: Point, arc: Point[], floor: number, u: number): void {
  const [top, railTop] = [floor + TRIM.slab, floor + TRIM.slab + TRIM.rail]
  const fan = (y: number): Vec3[] => [[corner[0], y, corner[1]], ...arc.map((p): Vec3 => [p[0], y, p[1]])]
  flatFace(b, fan(top), u, TRIM_CODE.tint, true)
  flatFace(b, fan(floor), u, TRIM_CODE.tint, false)
  for (let i = 1; i < arc.length; i++) {
    const [p, q] = [arc[i - 1]!, arc[i]!]
    const out = unit([(p[0] + q[0]) / 2 - corner[0], (p[1] + q[1]) / 2 - corner[1]])
    const [pi, qi] = [add(p, out, -TRIM.railThickness), add(q, out, -TRIM.railThickness)]
    wallFace(b, p, q, floor, top, out, u, TRIM_CODE.tint)
    wallFace(b, p, q, top, railTop, out, u, TRIM_CODE.plain)
    flatFace(b, [[p[0], railTop, p[1]], [q[0], railTop, q[1]], [qi[0], railTop, qi[1]], [pi[0], railTop, pi[1]]], u, TRIM_CODE.plain, true)
  }
}
