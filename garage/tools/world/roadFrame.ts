// The carriageway's own coordinates, baked into the road's and the markings' geometry as the `_st` attribute (see
// src/world/surface.ts and the concrete shader in src/world/surfaceMaterial.ts):
//
//   s  metres along the OSM way the vertex belongs to, from the way's first node: continuous along the way, so a
//      joint every 4.5 m runs across the road without a seam at a shared node;
//   t  metres across from that way's centreline, positive to the right of the way's points (driving on the left, so
//      negative is the sea side of a northbound way);
//   k  metres inside the carriageway's kerb, as the way's lanes have it: half its lanes' width, less |t|. Negative
//      marks a junction's fill, which is off the lane strips: the gutter, the drain grates and the wheel paths are drawn
//      only where k is at least 0.
//
// Every vertex of a carriageway or a marking gets finite numbers: a vertex of a junction polygon, which belongs to no
// way's own strip, takes the nearest way's frame, which is how osm2streets fills junctions. The grid indexes the
// graph's segments so a vertex costs a few cells' worth of distance tests rather than the whole network.

import { LANE_WIDTH } from '../../src/world/lane.ts'
import type { Osm } from './osm.ts'
import type { Roads } from './roads.ts'
import type { Point, Polyline } from './polygon.ts'

/** A carriageway (or marking) vertex's place: metres along the way, metres across from its centreline, metres to the kerb. */
export type RoadPlace = [s: number, t: number, k: number]

const CELL = 16 // m: the grid segments are indexed on
const RINGS = 4 // how far out from a vertex's cell the nearest segment is looked for

interface Segment {
  a: Point
  b: Point
  dir: Point // unit, a to b
  length: number
  s0: number // metres along the way at a
  s1: number // at b
  half: number // the carriageway's half-width there, from its lanes (m)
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
 * kerb distance from its own lanes' width, so no geometry is measured twice.
 */
export function roadCoords(osm: Osm, roads: Roads, toLocal: (id: number) => Point): (p: Point) => RoadPlace {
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
  for (const edge of roads.graph.edges) {
    const way = wayLines.get(edge.way) ?? wayLines.get(edge.parent)
    const points = edge.points
    const own = stations(points)
    // The edge's first point on its way: one of the way's own nodes where the edge has an inner node to match (exact), or
    // else a clip point on one of its segments.
    const match = way ? (points[1] !== undefined ? way.nodes.get(at(points[1])) : undefined) : undefined
    const base = way ? (match !== undefined ? match - own[1] : alongOn(way.line, way.station, points[0]).s) : 0
    for (let i = 0; i + 1 < points.length; i++) {
      const [a, b] = [points[i], points[i + 1]]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < 1e-9) continue
      const half = (Math.max(1, edge.lanes) * LANE_WIDTH) / 2
      segments.push({ a, b, dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length], length, s0: base + own[i], s1: base + own[i + 1], half })
    }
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

  const frame = (p: Point): RoadPlace => {
    let best = { s: 0, t: 0, d: Infinity, half: 0 }
    for (let ring = 0; ring <= RINGS; ring++) {
      for (let i = Math.floor(p[0] / CELL) - ring; i <= Math.floor(p[0] / CELL) + ring; i++) {
        for (let j = Math.floor(p[1] / CELL) - ring; j <= Math.floor(p[1] / CELL) + ring; j++) {
          for (const index of cells.get(key(i, j)) ?? []) {
            const segment = segments[index]
            const [dx, dz] = [p[0] - segment.a[0], p[1] - segment.a[1]]
            const along = Math.max(0, Math.min(segment.length, dx * segment.dir[0] + dz * segment.dir[1]))
            const q: Point = [segment.a[0] + segment.dir[0] * along, segment.a[1] + segment.dir[1] * along]
            const d = Math.hypot(p[0] - q[0], p[1] - q[1])
            if (d < best.d) {
              // Right of the segment's direction is (dz, -dx) in (x, z): the sign of the cross product.
              const side = dx * -segment.dir[1] + dz * segment.dir[0]
              best = { s: segment.s0 + (along / segment.length) * (segment.s1 - segment.s0), t: d * (side < 0 ? -1 : 1), d, half: segment.half }
            }
          }
        }
      }
      // A segment outside this ring is farther than the ring's own edge, so the nearest is found.
      if (best.d <= ring * CELL) break
    }
    // Metres inside the kerb, from the way's own lane width: linear in t, so a strip interpolates it across its width
    // rather than folding it to zero at both edges (a distance to the nearest kerb would).
    return [Number.isFinite(best.s) ? best.s : 0, best.t, best.half - Math.abs(best.t)]
  }
  return frame
}
