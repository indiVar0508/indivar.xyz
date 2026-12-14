// Marine Drive's ground and edges, in local metres (x east, z = -north): the land, the sea wall along the shore and
// the walls where the map ends on land.
//
// OSM draws `natural=coastline` with the land on its left, in the way's direction. The snapshot holds all of
// Salsette Island's coastline (56 ways, out to lat 19.3), so the ways are cut to the area and then joined end to
// start. Each piece of shore that is left either closes on itself (an island) or comes in through the area's edge
// and goes out through it. Such pieces are closed along the edge into the land: from where one goes out, the edge
// is followed counter-clockwise, which keeps the land on the left, to where the next comes in, and so on round
// until the ring closes. An area with no coastline in it is all land. The stretches of edge walked are the edge
// walls (R14), so they run only where the land meets the edge, never across the sea.
//
// The edge is walked in steps of at most 100 m, along the area's parallels and meridians, so the land's boundary
// and the edge walls follow the true edge, where the roads are cut, to under 0.1 mm. A straight line between the
// corners would be up to 4 cm off it, since a parallel bows on the tangent plane.
//
// Polygons are outer rings, simple and counter-clockwise seen from above; polylines keep the land on their left. See
// polygon.ts.

import { clipLine } from './clip.ts'
import type { Osm } from './osm.ts'
import { area as signedArea, joinPolylines, untangle, type Point, type Polygon, type Polyline } from './polygon.ts'
import { AREA, type Area, type Projection } from './project.ts'

const EDGE_STEP = 100 // metres: the longest straight step along the area's edge
const ON_EDGE = 0.01 // metres: how close to the edge a piece of shore must end

// The land inside the area, as simple counter-clockwise polygons. `shore` replaces the coastline (the sea face cuts the
// land back to its wall on the classic stretch, tools/world/seaface.ts); by default it is the snapshot's.
export function landPolygon(osm: Osm, proj: Projection, area: Area = AREA, shore?: Polyline[]): Polygon[] {
  return land(osm, proj, area, shore).polygons
}

// The coastline inside the area: where the car meets the sea. The ways carry no tag that tells Marine Drive's
// promenade from the rest of the shore (Chowpatty's beach, Nariman Point), so this is all of it; each line keeps
// the land on its left, and an island's comes back to its start.
export function seaWall(osm: Osm, proj: Projection, area: Area = AREA): Polyline[] {
  return shore(osm, proj, area)
}

// The stretches of the area's edge where the land meets it, each counter-clockwise with the land on its left: one
// closed ring from the south-west corner where the area is all land, none where it is all sea.
export function edgeWalls(osm: Osm, proj: Projection, area: Area = AREA): Polyline[] {
  return land(osm, proj, area).edges
}

// The land, and the stretches of the area's edge it runs along.
function land(osm: Osm, proj: Projection, area: Area, override?: Polyline[]): { polygons: Polygon[]; edges: Polyline[] } {
  const edge = perimeter(area, proj)
  const pieces = override ?? shore(osm, proj, area)
  const where = ([x, z]: Point) => proj.toLatLon(x, z).map((d) => d.toFixed(6)).join(', ')

  const islands = pieces.filter(isClosed).map((line) => line.slice(0, -1))
  for (const island of islands) {
    if (signedArea(island) < 0) throw new Error(`the coastline encloses sea at ${where(island[0])}: holes in the land are not supported`)
  }
  const open = pieces.filter((line) => !isClosed(line)).map((line) => {
    const [from, to] = [line[0], line[line.length - 1]].map((p) => {
      const s = edge.position(p)
      if (s === null) throw new Error(`the coastline ends inside the area at ${where(p)}`)
      return s
    })
    return { line, from, to }
  })
  if (!open.length && !islands.length) return { polygons: [edge.ring.slice(0, -1)], edges: [edge.ring] }

  // From where a piece goes out, the next place the shore meets the edge counter-clockwise must be where a piece
  // comes in; anywhere else, the shore's directions disagree about which side is land.
  const rings: Polygon[] = []
  const edges: Polyline[] = []
  const used = new Set<number>()
  open.forEach((_, first) => {
    if (used.has(first)) return
    const ring: Point[] = []
    for (let i = first; ; ) {
      used.add(i)
      ring.push(...open[i].line)
      const [out, exit] = [open[i].to, open[i].line[open[i].line.length - 1]]
      const ahead = (s: number) => (((s - out) % edge.length) + edge.length) % edge.length
      let next = 0
      open.forEach((piece, j) => {
        if (ahead(piece.from) < ahead(open[next].from)) next = j
      })
      if (open.some((piece, j) => j !== i && ahead(piece.to) < ahead(open[next].from))) {
        throw new Error(`the coastline's directions disagree about which side is land near ${where(exit)}`)
      }
      const stretch = [exit, ...edge.between(out, open[next].from), open[next].line[0]]
      ring.push(...stretch.slice(1, -1))
      if (stretch.length > 2 || Math.hypot(stretch[0][0] - stretch[1][0], stretch[0][1] - stretch[1][1]) > 1e-3) edges.push(stretch)
      if (next === first) break
      if (used.has(next)) throw new Error(`the coastline meets itself at the area's edge near ${where(open[next].line[0])}`)
      i = next
    }
    rings.push(ring)
  })
  return { polygons: [...rings, ...islands].flatMap(untangle), edges }
}

// The coastline ways cut to the area, projected, and joined end to start.
function shore(osm: Osm, proj: Projection, area: Area): Polyline[] {
  const runs = osm.ways
    .filter((way) => way.tags.natural === 'coastline')
    .flatMap((way) => clipLine(way.nodes.flatMap((id) => osm.nodes.get(id) ?? []), area))
  return joinPolylines(runs.map((run) => run.map((v) => proj.toLocal(v.lat, v.lon))))
}

const isClosed = (line: Polyline) =>
  line.length > 1 && Math.hypot(line[0][0] - line[line.length - 1][0], line[0][1] - line[line.length - 1][1]) < 1e-3

interface Perimeter {
  ring: Polyline // counter-clockwise from the south-west corner, which it ends on again
  length: number
  position(p: Point): number | null // metres along the ring to p, or null if p is not on it
  between(from: number, to: number): Point[] // the ring's points strictly between two positions, counter-clockwise
}

function perimeter(area: Area, proj: Projection): Perimeter {
  const { south, north, west, east } = area
  const corners = [[south, west], [south, east], [north, east], [north, west]]
  const ring: Point[] = []
  corners.forEach(([lat0, lon0], k) => {
    const [lat1, lon1] = corners[(k + 1) % 4]
    const [a, b] = [proj.toLocal(lat0, lon0), proj.toLocal(lat1, lon1)]
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / EDGE_STEP)
    for (let i = 0; i < steps; i++) ring.push(proj.toLocal(lat0 + ((lat1 - lat0) * i) / steps, lon0 + ((lon1 - lon0) * i) / steps))
  })
  ring.push(ring[0])
  const at = [0]
  for (let i = 1; i < ring.length; i++) at.push(at[i - 1] + Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]))
  const length = at[at.length - 1]

  return {
    ring,
    length,
    position([x, z]) {
      let best: [distance: number, s: number] = [Infinity, 0]
      for (let i = 0; i + 1 < ring.length; i++) {
        const [a, b] = [ring[i], ring[i + 1]]
        const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)))
        const distance = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
        if (distance < best[0]) best = [distance, at[i] + t * (at[i + 1] - at[i])]
      }
      return best[0] <= ON_EDGE ? best[1] % length : null
    },
    between(from, to) {
      const ahead = (s: number) => (((s - from) % length) + length) % length
      return ring
        .slice(0, -1)
        .map((p, i) => ({ p, d: ahead(at[i]) }))
        .filter(({ d }) => d > 0 && d < ahead(to))
        .sort((u, v) => u.d - v.d)
        .map(({ p }) => p)
    },
  }
}
