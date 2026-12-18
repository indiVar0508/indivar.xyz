// The carriageway's own coordinates, baked into the road's and the markings' geometry as the `_ST` attribute (see
// src/world/surface.ts and the concrete shader in src/world/surfaceMaterial.ts):
//
//   s  metres along the OSM way the polygon belongs to, from the way's first node: continuous along the way, so a joint
//      every 4.5 m runs across the road without a seam at a shared node;
//   t  metres across from that way's centreline, positive to the right of the way's points (driving on the left, so
//      negative is the sea side of a northbound way);
//   half  half the carriageway's width where the polygon is, from its own lanes. The shader computes the distance to the
//      kerb per fragment as `half - abs(t)` (RD1 fix 1): a strip interpolates t linearly across its vertices, so baking
//      `half - |t|` per vertex would fold to zero at both kerbs and leave the shader reading a tent, not the gutter.
//
// One frame per polygon, not the nearest way per vertex (RD1 fix 2). A road surface polygon that is a strip along a way
// takes that way's own frames — every segment of the way inside it — so s is the way's station at every one of its
// vertices, and two vertices of one triangle cannot be projected onto two different roads (the 187.5 m jump across a
// 3.89 m edge near the spawn). A junction's fill polygon, which belongs to no way's own strip, takes one frame of its
// own: the nearest edge to the polygon's centre, with `half` 0, so its distance to the kerb is negative everywhere and
// the lane strips' gutter, drains and wheel paths stop at the junction.
//
// Every vertex gets finite numbers. The grid indexes the ways' segments so the bake finds a polygon's own way by
// sampling, and a junction's nearest edge by its centre, a few cells' worth at a time.

import { LANE_WIDTH } from '../../src/world/lane.ts'
import type { Osm } from './osm.ts'
import type { Roads } from './roads.ts'
import { contains, type Point, type Polygon, type Polyline } from './polygon.ts'

/** A carriageway (or marking) vertex's place: metres along the way, metres across from its centreline, half its width. */
export type RoadPlace = [s: number, t: number, half: number]

/** A marking's own frame, from the stripe's vertices' places: `t` becomes the signed metres across the STRIPE's centre and
 *  the third number the stripe's half-width, so the shader computes the edge distance per fragment as `half - |t|` — RD1's
 *  rule for the carriageway, applied to the paint (C2fix item 2). The third number used to be the UNSIGNED distance from
 *  the marking's edge, which is 0 at BOTH edges of a rectangular stripe: its interior then interpolated to 0 too and the
 *  chips erased it (49 089 of the committed 64 402 marking triangles were all-zero). */
export function markingFrame(places: readonly RoadPlace[]): (place: RoadPlace) => RoadPlace {
  if (places.length === 0) return (place) => place;
  const centre = places.reduce((sum, place) => sum + place[1], 0) / places.length;
  const half = Math.max(1e-3, places.reduce((widest, place) => Math.max(widest, Math.abs(place[1] - centre)), 0));
  return ([s, t]) => [s, t - centre, half];
}

const CELL = 16 // m: the grid segments are indexed on
const RINGS = 4 // how far out from a vertex's cell the nearest segment is looked for
const SAMPLE = 2 // m between the samples that decide which way a polygon is a strip of
const MATCH = 0.5 // the share of an edge's own line inside a polygon for the polygon to be a strip of it
const SHORTEST = 2 // m: an edge shorter than this matches nothing (a stub at a junction)

interface Segment {
  a: Point
  b: Point
  dir: Point // unit, a to b
  length: number
  s0: number // metres along the way at a
  s1: number // at b
  edge: number // the edge it belongs to
}

interface Edge {
  way: number
  half: number // the carriageway's half-width there, from its lanes (m)
  segments: number[] // the indices in `segments`
  length: number
}

/** A polygon's frame: the edges of one way it is a strip of, or the one edge a junction's fill takes its station from. */
interface Frame {
  segments: number[]
  half: number
  fill: boolean
}

const key = (i: number, j: number) => `${i},${j}`

// A polyline's own stations: metres from its first point.
function stations(line: Polyline): number[] {
  const out = [0]
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  return out
}

/** Where a point sits on a polyline: metres along it, and the perpendicular distance (nearest segment). */
function alongOn(line: Polyline, station: number[], p: Point): { s: number; d: number } {
  let best = { s: 0, d: Infinity }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const span = Math.hypot(dx, dz)
    if (span < 1e-9) continue
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (span * span)))
    const d = Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
    if (d < best.d) best = { s: station[i] + span * t, d }
  }
  return best
}

/**
 * The carriageway's coordinates. Each graph edge's stations come from its OSM way's node line in local metres, and its
 * half-width from its own lanes. The returned function takes a point and, when the point is one of a polygon's, that
 * polygon: a strip polygon keeps its own way's frame at every vertex, a junction's fill one frame of its own.
 */
export function roadCoords(osm: Osm, roads: Roads, toLocal: (id: number) => Point): (p: Point, ring?: Polygon) => RoadPlace {
  // Each way's node line, stations and its nodes' positions, so an edge's s is the way's own arc length (continuous
  // across shared nodes) and its base is found from a node it is known to contain, not by nearest projection (which a
  // way that passes near itself gets wrong).
  const wayLines = new Map<number, { line: Polyline; station: number[]; nodes: Map<string, number> }>()
  const at = (p: Point) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`
  for (const way of osm.ways) {
    const line = way.nodes.flatMap((id) => {
      try {
        return [toLocal(id)]
      } catch {
        return []
      }
    })
    if (line.length < 2) continue
    const station = stations(line)
    const nodes = new Map<string, number>()
    line.forEach((p, i) => {
      if (!nodes.has(at(p))) nodes.set(at(p), station[i])
    })
    wayLines.set(way.id, { line, station, nodes })
  }

  const segments: Segment[] = []
  const edges: Edge[] = []
  for (const edge of roads.graph.edges) {
    const way = wayLines.get(edge.way) ?? wayLines.get(edge.parent)
    const points = edge.points
    const own = stations(points)
    // The edge's first point on its way: one of the way's own nodes where the edge has an inner node to match (exact), or
    // else a clip point on one of its segments.
    const match = way ? (points[1] !== undefined ? way.nodes.get(at(points[1])) : undefined) : undefined
    const base = way ? (match !== undefined ? match - own[1] : alongOn(way.line, way.station, points[0]).s) : 0
    const index = edges.length
    const built: number[] = []
    let span = 0
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < 1e-9) continue
      built.push(segments.length)
      segments.push({ a, b, dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length], length, s0: base + own[i], s1: base + own[i + 1], edge: index })
      span += length
    }
    edges.push({ way: edge.way, half: (Math.max(1, edge.lanes) * LANE_WIDTH) / 2, segments: built, length: span })
  }
  const cells = new Map<string, number[]>()
  segments.forEach((segment, index) => {
    const [xs, zs] = [[segment.a[0], segment.b[0]], [segment.a[1], segment.b[1]]]
    for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++) {
      for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j++) {
        const list = cells.get(key(i, j))
        if (list) list.push(index)
        else cells.set(key(i, j), [index])
      }
    }
  })

  // The nearest segment to a point, over the whole network: the frame's fallback, and a fill's station.
  const nearest = (p: Point): number => {
    let best = { index: -1, d: Infinity }
    for (let ring = 0; ring <= RINGS; ring++) {
      for (let i = Math.floor(p[0] / CELL) - ring; i <= Math.floor(p[0] / CELL) + ring; i++) {
        for (let j = Math.floor(p[1] / CELL) - ring; j <= Math.floor(p[1] / CELL) + ring; j++) {
          for (const index of cells.get(key(i, j)) ?? []) {
            const segment = segments[index]
            const [dx, dz] = [p[0] - segment.a[0], p[1] - segment.a[1]]
            const along = Math.max(0, Math.min(segment.length, dx * segment.dir[0] + dz * segment.dir[1]))
            const d = Math.hypot(p[0] - (segment.a[0] + segment.dir[0] * along), p[1] - (segment.a[1] + segment.dir[1] * along))
            if (d < best.d) best = { index, d }
          }
        }
      }
      // A segment outside this ring is farther than the ring's own edge, so the nearest is found.
      if (best.d <= ring * CELL) break
    }
    return best.index
  }

  // The segments near a polygon: every cell its bounding box touches, and a margin of one for the lines just outside it.
  const near = (ring: Polygon): number[] => {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
    const seen = new Set<number>()
    for (let i = Math.floor(Math.min(...xs) / CELL) - 1; i <= Math.floor(Math.max(...xs) / CELL) + 1; i++) {
      for (let j = Math.floor(Math.min(...zs) / CELL) - 1; j <= Math.floor(Math.max(...zs) / CELL) + 1; j++) {
        for (const index of cells.get(key(i, j)) ?? []) seen.add(index)
      }
    }
    return [...seen]
  }

  // The share of an edge's own line that is inside the polygon, sampling it every SAMPLE metres.
  const inside = (edge: Edge, ring: Polygon): number => {
    let total = 0
    let inRing = 0
    for (const index of edge.segments) {
      const segment = segments[index]
      const steps = Math.max(1, Math.ceil(segment.length / SAMPLE))
      for (let n = 0; n < steps; n++) {
        const along = (segment.length * (n + 0.5)) / steps
        const p: Point = [segment.a[0] + segment.dir[0] * along, segment.a[1] + segment.dir[1] * along]
        total += segment.length / steps
        if (contains(ring, p)) inRing += segment.length / steps
      }
    }
    return total > 0 ? inRing / total : 0
  }

  // A point's metres along and across a set of segments: the nearest one carries both (a way's own station at the
  // projection, and the signed distance across).
  const placeOn = (own: number[], p: Point): [s: number, t: number] => {
    let best = { s: 0, t: 0, d: Infinity }
    for (const index of own) {
      const segment = segments[index]
      const [dx, dz] = [p[0] - segment.a[0], p[1] - segment.a[1]]
      const along = Math.max(0, Math.min(segment.length, dx * segment.dir[0] + dz * segment.dir[1]))
      const d = Math.hypot(p[0] - (segment.a[0] + segment.dir[0] * along), p[1] - (segment.a[1] + segment.dir[1] * along))
      if (d >= best.d) continue
      // Right of the segment's direction is (dz, -dx) in (x, z): the sign of the cross product.
      const side = dx * -segment.dir[1] + dz * segment.dir[0]
      best = { s: segment.s0 + (along / segment.length) * (segment.s1 - segment.s0), t: d * (side < 0 ? -1 : 1), d }
    }
    return [Number.isFinite(best.s) ? best.s : 0, best.t]
  }

  const frames = new WeakMap<Polygon, Frame>()
  const frameOf = (ring: Polygon): Frame => {
    const cached = frames.get(ring)
    if (cached) return cached
    // Which edges this polygon is a strip of: the ones whose own line runs inside it, longest first.
    const found = new Map<number, number>() // edge index -> metres inside the polygon
    for (const index of near(ring)) {
      const edge = segments[index].edge
      if (found.has(edge)) continue
      const share = inside(edges[edge], ring)
      if (share >= MATCH && edges[edge].length >= SHORTEST) found.set(edge, share * edges[edge].length)
    }
    let frame: Frame
    if (found.size > 0) {
      // The way the most of this polygon belongs to: a strip is one way's, even where osm2streets split it into pieces.
      const [best] = [...found].sort((a, b) => b[1] - a[1])
      const way = edges[best[0]].way
      const own = [...found.keys()].filter((edge) => edges[edge].way === way).sort((a, b) => a - b)
      const half = edges[best[0]].half
      const segmentsOf = own.flatMap((edge) => edges[edge].segments)
      // A strip's own vertices are all within its lanes' width of its way. A junction's fill is wider than any one way
      // (it spans two), and takes a single frame with no width: negative metres to the kerb, off the lane strips.
      const widest = Math.max(...ring.map((p) => Math.abs(placeOn(segmentsOf, p)[1])))
      frame = widest <= half + 0.5 ? { segments: segmentsOf, half, fill: false } : { segments: segmentsOf, half: 0, fill: true }
    } else {
      // A junction's fill, or a marking: one frame from the edge nearest the polygon's centre.
      const centre: Point = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length]
      const index = nearest(centre)
      frame = { segments: index < 0 ? [] : edges[segments[index].edge].segments, half: 0, fill: true }
    }
    frames.set(ring, frame)
    return frame
  }

  return (p: Point, ring?: Polygon): RoadPlace => {
    if (!ring) {
      const index = nearest(p)
      if (index < 0) return [0, 0, 0]
      const [s, t] = placeOn([index], p)
      return [s, t, edges[segments[index].edge].half]
    }
    const frame = frameOf(ring)
    if (frame.segments.length === 0) return [0, 0, frame.half]
    const [s, t] = placeOn(frame.segments, p)
    return [s, t, frame.half]
  }
}
