// The walls that stop the car, in local metres (x east, y up, z = -north): building walls, the sea wall along the
// shore, walls where the map ends on land, and walls across tunnel portals.
//
// Portals (R18): a tunnel isn't built (roads.ts), so a road that goes on into one would end in nothing. Where a
// drivable `tunnel=*` way meets the end of a built road, a wall spans the road there, across its direction: as wide
// as the road's own surface polygon and a margin either side, the margin cut short where another road's surface
// begins (a carriageway beside the portal that goes on past it, as at the Coastal Road's). A tunnel that only
// branches off a road that goes on (a junction in the graph) is left alone, since a wall there would block the road;
// no tunnel in the snapshot does that today.

import type { Mesh } from './buildings.ts'
import { builder, face, toMesh, vertex } from './mesh.ts'
import type { Osm } from './osm.ts'
import { contains, coverage, type Point, type Polygon, type Polyline } from './polygon.ts'
import type { Projection } from './project.ts'
import { DRIVABLE, type Roads } from './roads.ts'

export const WALL_HEIGHT = {
  building: 3, // above a car on its side or roof; buildings render at their own height
  sea: 1,
  edge: 1.2,
  portal: 1.2,
} as const
const SEA_WALL_THICKNESS = 0.5 // m, out over the sea, off the land
const PORTAL_BACK = 0.3 // m: the road's width is found this far back from its end
const PORTAL_STEP = 0.1 // m
const PORTAL_MARGIN = 0.5 // m past the road's surface on each side
const PORTAL_MOST = 20 // m: no road is wider than twice this

// Vertical quads from the ground to `height` along each line, each facing the line's right.
export function faces(lines: Polyline[], height: number): Mesh {
  const b = builder()
  for (const line of lines) for (let i = 0; i + 1 < line.length; i++) face(b, line[i], line[i + 1], 0, height)
  return toMesh(b)
}

// The sea wall as it is drawn: a slab along the shore, which keeps the land on its left, out over the sea on its
// right, with a face towards the land, a top and a face towards the sea. Its land face is where the car meets it.
export function seaWallSlab(lines: Polyline[], height: number = WALL_HEIGHT.sea): Mesh {
  const b = builder()
  for (const line of lines) {
    const out = offset(line, SEA_WALL_THICKNESS)
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, c, a1, c1] = [line[i], line[i + 1], out[i], out[i + 1]]
      face(b, c, a, 0, height)
      face(b, a1, c1, 0, height)
      const ids = [vertex(b, a, height), vertex(b, a1, height), vertex(b, c1, height), vertex(b, c, height)]
      b.indices.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3])
    }
  }
  return toMesh(b)
}

// A line moved `distance` to its right, its corners mitred (to at most twice the distance); a closed line stays
// closed.
function offset(line: Polyline, distance: number): Polyline {
  const closed = line.length > 2 && line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1]
  const normals = line.slice(1).map((b, i) => {
    const a = line[i]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
  })
  return line.map((p, i) => {
    const before = normals[i - 1] ?? (closed ? normals[normals.length - 1] : normals[i])
    const after = normals[i] ?? (closed ? normals[0] : normals[i - 1])
    const [mx, mz] = [before[0] + after[0], before[1] + after[1]]
    const length = Math.hypot(mx, mz)
    if (length < 1e-9) return [p[0] + before[0] * distance, p[1] + before[1] * distance] as Point
    const cos = Math.max(0.5, (mx * after[0] + mz * after[1]) / length)
    const scale = distance / cos / length
    return [p[0] + mx * scale, p[1] + mz * scale] as Point
  })
}

// The lines across each road where it goes on into a tunnel, each running so that faces() turns it towards the road.
export function portalWalls(osm: Osm, proj: Projection, roads: Pick<Roads, 'surfaces' | 'graph'>): Polyline[] {
  const key = ([x, z]: Point) => `${x},${z}`
  const ends = new Map<string, { at: Point; before: Point; lanes: number }[]>()
  for (const edge of roads.graph.edges) {
    const { points, lanes } = edge
    for (const [at, before] of [[points[0], points[1]], [points[points.length - 1], points[points.length - 2]]]) {
      const list = ends.get(key(at))
      if (list) list.push({ at, before, lanes })
      else ends.set(key(at), [{ at, before, lanes }])
    }
  }
  const onRoad = coverage(roads.surfaces)
  const walls: Polyline[] = []
  const done = new Set<string>()
  for (const way of osm.ways) {
    if (!DRIVABLE.has(way.tags.highway) || way.tags.tunnel === undefined || way.tags.tunnel === 'no') continue
    for (const id of way.nodes) {
      const node = osm.nodes.get(id)
      const k = node && key(proj.toLocal(node.lat, node.lon))
      const meeting = k === undefined ? undefined : ends.get(k)
      if (!k || meeting?.length !== 1 || done.has(k)) continue
      done.add(k)
      walls.push(across(meeting[0], roads.surfaces, onRoad))
    }
  }
  return walls
}

// A line across a road's end, through it: as wide as the road's own surface just before it, and a margin either
// side that stops where another road's surface starts.
function across({ at, before, lanes }: { at: Point; before: Point; lanes: number }, surfaces: Polygon[], onRoad: (p: Point) => boolean): Polyline {
  const length = Math.hypot(at[0] - before[0], at[1] - before[1])
  const [tx, tz] = [(at[0] - before[0]) / length, (at[1] - before[1]) / length] // out of the road, into the tunnel
  const [nx, nz] = [-tz, tx] // the road's right, facing the tunnel
  const back = Math.min(PORTAL_BACK, length / 2)
  const inside: Point = [at[0] - tx * back, at[1] - tz * back]
  const own = surfaces.filter((s) => contains(s, inside))
  const onOwn = (p: Point) => own.some((s) => contains(s, p))
  const reach = (sign: number) => {
    const probe = (d: number): Point => [inside[0] + nx * sign * d, inside[1] + nz * sign * d]
    // A road whose surface stops short of its end is as wide as its lanes.
    let d = own.length ? 0 : lanes * 1.5
    while (own.length && d < PORTAL_MOST && onOwn(probe(d + PORTAL_STEP))) d += PORTAL_STEP
    let margin = 0
    while (margin < PORTAL_MARGIN && !(onRoad(probe(d + margin + PORTAL_STEP)) && !onOwn(probe(d + margin + PORTAL_STEP)))) margin += PORTAL_STEP
    return d + margin
  }
  const [right, left] = [reach(1), reach(-1)]
  return [
    [at[0] - nx * left, at[1] - nz * left],
    [at[0] + nx * right, at[1] + nz * right],
  ]
}
