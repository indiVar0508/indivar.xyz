// Pavements (R17): strips up to 3 m wide along each kerb on its right, away from the road, with their tops at
// 0.15 m and a vertical kerb face from the ground up along the kerb. Pavements never cover a road surface or a
// building, and stop at the shore and the area's edge, so none hangs over the sea. They are strips rather than the
// land between the roads (R17), which needs no polygon booleans, at the cost of pavements narrower than the real ones
// in places. Collision gets the tops and the kerb faces; the drawn slab also closes its outer edge and its ends, so
// it reads as solid.
//
// A strip is a run of rays across the kerb, each from a point on it out to the right as far as the pavement can go:
// stepping out to 3 m, and bisecting to under a centimetre where a step meets an obstacle. Rays are cast every metre
// along each stretch of kerb, and between neighbours whose widths a straight line between them doesn't give, down to
// 2 cm apart, so a building's corner makes a clean step in the strip. Rays a straight line through their neighbours
// already gives are dropped. Each pair of neighbouring rays makes a quad of the top.
//
// Where the kerb bends by up to 20°, the two stretches share one ray along the bisector, mitred so the strip keeps
// its width round the bend, unless the mitre would fold the top over. Where it turns further left (round the outside
// of the road's corner), a fan of rays from the corner fills the wedge. Where it turns further right (round the corner
// of a block), the strip ends and the next one starts, so the two overlap rather than fold. Overlapping tops are flat
// and at the same height.

import type { Mesh } from './buildings.ts'
import { builder, face, merge, toMesh, vertex, type Builder } from './mesh.ts'
import { area, coverage, type Point, type Polygon, type Polyline } from './polygon.ts'

export const PAVEMENT_WIDTH = 3
export const PAVEMENT_HEIGHT = 0.15

export interface Obstacles {
  roads: Polygon[]
  buildings: Polygon[]
  shore: Polyline[] // lines a pavement may not cross: the coast and the area's edge walls
  aside: Polygon[] // surfaces a pavement may not cover: the sea face's promenade and wall
}

export interface Pavements {
  render: Mesh // tops, kerb faces, outer edges and ends
  collision: Mesh // tops and kerb faces
}

const START = 0.05 // m: the first probe, just off the kerb
const STEP = 0.25 // m between probes going out
const HALVINGS = 5 // after a step meets an obstacle: to within 8 mm of it
const SPACING = 1 // m between rays along a kerb, before refining
const CLOSEST = 0.02 // m: rays are not refined closer together than this
const STRAIGHT = 0.02 // m: a ray whose width is this close to its neighbours' straight line adds nothing
const BEND = Math.PI / 9 // the sharpest bend that is mitred, and the widest step of a fan (20°)
const INSET = 0.02 // m: a ray at either end of a stretch is probed from this far inside it
const SAME = 0.01 // m: kerb points closer than this are one
const CELL = 64 // m: the grid the shore's segments are indexed on

interface Ray {
  origin: Point
  dir: Point // unit, to the kerb's right
  width: number // along dir
  s: number // metres along the kerb, for the painted blocks (the surface shader's own coordinate)
}
interface Stretch {
  a: Point
  dir: Point
  normal: Point // the right of dir
  length: number
  s0: number // metres along the kerb at a
}
type Reach = (from: Point, dir: Point, most?: number) => number

export function pavements(kerbs: Polyline[], obstacles: Obstacles): Pavements {
  const reach = reacher(obstacles)
  // The tops, the kerb faces and the outer edges carry the kerb's own metres (see `emit`): the paint reads them.
  const [tops, kerbFaces, edges] = [builder(), builder(), builder()]
  for (const b of [tops, kerbFaces, edges]) b.uvs = []
  for (const kerb of kerbs) {
    const { strips, joined } = stripsOf(kerb, reach)
    for (const strip of strips) emit(strip, joined, tops, kerbFaces, edges)
  }
  const [top, side] = [toMesh(tops), toMesh(kerbFaces)]
  return { render: merge([top, side, toMesh(edges)]), collision: merge([top, side]) }
}

// How far a pavement can run out from a point along a unit direction: up to `most`, short of any road, building or
// shore.
function reacher({ roads, buildings, shore, aside }: Obstacles): Reach {
  const blocked = coverage([...roads, ...buildings, ...aside])
  const crosses = crossing(shore)
  return (from, dir, most = PAVEMENT_WIDTH) => {
    const at = (d: number): Point => [from[0] + dir[0] * d, from[1] + dir[1] * d]
    const free = (d0: number, d1: number) => !blocked(at(d1)) && !crosses(at(d0), at(d1))
    if (!free(0, START)) return 0
    for (let last = START; last < most; ) {
      const next = Math.min(last + STEP, most)
      if (!free(last, next)) {
        let [lo, hi] = [last, next]
        for (let k = 0; k < HALVINGS; k++) {
          const mid = (lo + hi) / 2
          if (free(lo, mid)) lo = mid
          else hi = mid
        }
        return lo
      }
      last = next
    }
    return most
  }
}

// Whether a short segment crosses or touches any of the lines, through a grid of their segments.
function crossing(lines: Polyline[]): (a: Point, b: Point) => boolean {
  const grid = new Map<string, [Point, Point][]>()
  const cells = (p: Point, q: Point, visit: (key: string) => void) => {
    for (let gx = Math.floor(Math.min(p[0], q[0]) / CELL); gx <= Math.floor(Math.max(p[0], q[0]) / CELL); gx++) {
      for (let gz = Math.floor(Math.min(p[1], q[1]) / CELL); gz <= Math.floor(Math.max(p[1], q[1]) / CELL); gz++) visit(`${gx},${gz}`)
    }
  }
  for (const line of lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const segment: [Point, Point] = [line[i], line[i + 1]]
      cells(...segment, (key) => {
        const list = grid.get(key)
        if (list) list.push(segment)
        else grid.set(key, [segment])
      })
    }
  }
  const side = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const meets = (a: Point, b: Point, p: Point, q: Point) => {
    const [d1, d2, d3, d4] = [side(p, q, a), side(p, q, b), side(a, b, p), side(a, b, q)]
    if (d1 === 0 && d2 === 0) {
      return Math.max(a[0], b[0]) >= Math.min(p[0], q[0]) && Math.max(p[0], q[0]) >= Math.min(a[0], b[0]) &&
        Math.max(a[1], b[1]) >= Math.min(p[1], q[1]) && Math.max(p[1], q[1]) >= Math.min(a[1], b[1])
    }
    return d1 * d2 <= 0 && d3 * d4 <= 0
  }
  return (a, b) => {
    let hit = false
    cells(a, b, (key) => {
      hit ||= (grid.get(key) ?? []).some(([p, q]) => meets(a, b, p, q))
    })
    return hit
  }
}

const close = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < SAME
const outer = (r: Ray): Point => [r.origin[0] + r.dir[0] * r.width, r.origin[1] + r.dir[1] * r.width]

// A kerb's strips of rays, and the rays where a closed kerb's strips join up again (which need no end).
function stripsOf(kerb: Polyline, reach: Reach): { strips: Ray[][]; joined: Set<Ray> } {
  const line = kerb.filter((p, i) => i === 0 || !close(p, kerb[i - 1]))
  const closed = line.length > 3 && close(line[0], line[line.length - 1])
  if (closed) line[line.length - 1] = line[0]
  let walked = 0
  const stretches: Stretch[] = line.slice(1).flatMap((b, i) => {
    const a = line[i]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length < SAME) return []
    const dir: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    const stretch = { a, dir, normal: [-dir[1], dir[0]] as Point, length, s0: walked }
    walked += length
    return [stretch]
  })
  const strips: Ray[][] = []
  const joined = new Set<Ray>()
  if (!stretches.length) return { strips, joined }
  const runs = stretches.map((s) => rays(s, reach))
  let strip = [...runs[0]]
  for (let k = 1; k < runs.length; k++) {
    const { mitre, fan } = join(stretches[k - 1], stretches[k], strip, runs[k], reach)
    if (mitre) strip.splice(-1, 1, mitre, ...runs[k].slice(1))
    else if (fan) strip.push(...fan, ...runs[k])
    else {
      strips.push(strip)
      strip = [...runs[k]]
    }
  }
  if (closed && runs.length > 1) {
    const first = strips[0] ?? strip
    const { mitre, fan } = join(stretches[stretches.length - 1], stretches[0], strip, first, reach)
    if (mitre) {
      strip[strip.length - 1] = first[0] = mitre
      joined.add(mitre)
    } else if (fan) {
      strip.push(...fan, first[0])
      joined.add(first[0])
    }
  }
  strips.push(strip)
  return { strips: strips.filter((s) => s.length > 1), joined }
}

// How one stretch's strip goes on into the next at the kerb point between them: through a shared mitre ray, through
// a fan, or (neither) not at all.
function join(from: Stretch, to: Stretch, before: Ray[], after: Ray[], reach: Reach): { mitre?: Ray; fan?: Ray[] } {
  const v = to.a
  const turn = Math.acos(Math.max(-1, Math.min(1, from.dir[0] * to.dir[0] + from.dir[1] * to.dir[1])))
  if (turn <= BEND) {
    const [mx, mz] = [from.normal[0] + to.normal[0], from.normal[1] + to.normal[1]]
    const dir: Point = [mx / Math.hypot(mx, mz), mz / Math.hypot(mx, mz)]
    const mitre = { origin: v, dir, width: reach(v, dir, PAVEMENT_WIDTH / Math.cos(turn / 2)), s: to.s0 }
    if (!folds(before[before.length - 2], mitre) && !folds(mitre, after[1])) return { mitre }
  }
  if (area([from.a, v, [v[0] + to.dir[0], v[1] + to.dir[1]]]) <= 0) return {}
  // Seen from above, a left turn swings the normal anticlockwise, which in (x, z) is towards smaller atan2(z, x).
  const start = Math.atan2(from.normal[1], from.normal[0])
  const steps = Math.ceil(turn / BEND)
  const fan = Array.from({ length: steps - 1 }, (_, k): Ray => {
    const angle = start - (turn * (k + 1)) / steps
    const dir: Point = [Math.cos(angle), Math.sin(angle)]
    return { origin: v, dir, width: reach(v, dir), s: to.s0 }
  })
  return { fan }
}

// Whether the quad of top between two neighbouring rays would face down.
function folds(a: Ray | undefined, b: Ray | undefined): boolean {
  if (!a || !b) return false
  const [qa, qb] = [outer(a), outer(b)]
  return area([a.origin, qa, qb]) < -1e-9 || area([a.origin, qb, b.origin]) < -1e-9
}

interface Sample {
  t: number
  width: number
}

// The rays along one stretch of kerb.
function rays({ a, dir, normal, length, s0 }: Stretch, reach: Reach): Ray[] {
  const at = (t: number): Point => [a[0] + dir[0] * t, a[1] + dir[1] * t]
  const inset = Math.min(INSET, length / 2)
  const cast = (t: number): Sample => ({ t, width: reach(at(Math.min(Math.max(t, inset), length - inset)), normal) })
  const samples = [cast(0)]
  const refine = (lo: Sample, hi: Sample) => {
    if (hi.t - lo.t <= CLOSEST) return
    const mid = cast((lo.t + hi.t) / 2)
    if (Math.abs(mid.width - (lo.width + hi.width) / 2) <= STRAIGHT) return
    refine(lo, mid)
    samples.push(mid)
    refine(mid, hi)
  }
  const n = Math.ceil(length / SPACING)
  for (let k = 1; k <= n; k++) {
    const next = cast((length * k) / n)
    refine(samples[samples.length - 1], next)
    samples.push(next)
  }
  const kept = [samples[0]]
  samples.slice(1, -1).forEach((s, k) => {
    const [p, q] = [kept[kept.length - 1], samples[k + 2]]
    if (Math.abs(s.width - (p.width + ((q.width - p.width) * (s.t - p.t)) / (q.t - p.t))) > STRAIGHT / 2) kept.push(s)
  })
  kept.push(samples[samples.length - 1])
  return kept.map((s) => ({ origin: at(s.t), dir: normal, width: s.width, s: s0 + s.t }))
}

// A strip's top, its kerb face (one quad per straight run of kerb), its outer edge, and its ends unless they join
// another strip. Every vertex carries (metres along the kerb, metres out from it, 0), which the kerb paint reads.
function emit(strip: Ray[], joined: Set<Ray>, tops: Builder, kerb: Builder, edges: Builder): void {
  const H = PAVEMENT_HEIGHT
  // The tops' own coordinates: metres along the kerb, and metres out from it (0 at the kerb, the strip's width at its
  // outer edge). The kerb faces are at 0; the paint shader reads the band where the second number is under ~0.3 m.
  const ids = strip.map((r) => [vertex(tops, r.origin, H, [r.s, 0, 0]), vertex(tops, outer(r), H, [r.s, r.width, 0])])
  const up = (corners: number[], points: Point[]) => {
    if (area(points) > 1e-6) tops.indices.push(...corners)
  }
  // A kerb face's own coordinates: metres along the kerb at each end, 0 out from it. `from` is the earlier ray and `to`
  // the later one; the quad runs to→from, so the face is the road side.
  type Run = { from: Point; to: Point; sFrom: number; sTo: number }
  let run: Run | undefined
  const kerbFace = (next?: Run) => {
    if (run) face(kerb, run.to, run.from, 0, H, [[run.sTo, 0, 0], [run.sFrom, 0, 0]])
    run = next
  }
  const kerbRun = (r: Ray, s: Ray): Run => ({ from: r.origin, to: s.origin, sFrom: r.s, sTo: s.s })
  for (let k = 0; k + 1 < strip.length; k++) {
    const [r, s] = [strip[k], strip[k + 1]]
    if (r.width === 0 && s.width === 0) {
      kerbFace()
      continue
    }
    const [o0, q0, o1, q1] = [r.origin, outer(r), s.origin, outer(s)]
    up([ids[k][0], ids[k][1], ids[k + 1][1]], [o0, q0, q1])
    up([ids[k][0], ids[k + 1][1], ids[k + 1][0]], [o0, q1, o1])
    if (!close(q0, q1)) face(edges, q0, q1, 0, H, [[r.s, r.width, 0], [s.s, s.width, 0]])
    if (close(o0, o1)) kerbFace()
    else if (run && run.to === o0 && straightOn(run.from, o0, o1)) {
      run.to = o1
      run.sTo = s.s
    } else kerbFace(kerbRun(r, s))
  }
  kerbFace()
  const [first, last] = [strip[0], strip[strip.length - 1]]
  if (first.width > 0 && !joined.has(first)) face(edges, first.origin, outer(first), 0, H, [[first.s, 0, 0], [first.s, first.width, 0]])
  if (last.width > 0 && !joined.has(last)) face(edges, outer(last), last.origin, 0, H, [[last.s, last.width, 0], [last.s, 0, 0]])
}

// Whether b-c carries straight on from a-b.
function straightOn(a: Point, b: Point, c: Point): boolean {
  const [ux, uz, vx, vz] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]]
  return ux * vx + uz * vz > 0 && Math.abs(ux * vz - uz * vx) <= 1e-9 * Math.hypot(ux, uz) * Math.hypot(vx, vz)
}
