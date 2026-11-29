// Marine Drive's buildings, in local metres: x east, y up, z = -north, the ground at y = 0.
//
// A footprint is a `building` way, the outer ring of a building multipolygon (its inner rings are courtyards), or a
// `building:part`. A multipolygon's outer way that is tagged as a building itself is left to the way, so it is not
// built twice. Footprints are cut to the area (R8) and untangled (polygon.ts), which leaves every outer ring simple
// and counter-clockwise seen from above; courtyards are then turned clockwise.
//
// Where parts lie inside a building's outline and cover at least 90% of it, the parts are built and the outline is
// not (Simple 3D Buildings, research §5). Where they cover less, the mapper has drawn only some of the building as
// parts (here, towers on podiums), so the outline is built too, at its own height, and the parts stand in it (R12).
// Where its roof would be within 0.1 m of a part's, it is lowered by 0.1 m, walls and all, so the two roofs don't
// flicker against each other (R16).
//
// A footprint that drivable roads run through for more than 5 m in all is left out (R13): OSM draws a few streets
// through buildings (a covered market street), and a wall across one would stop the car. The bake passes in the
// road graph's centrelines (roads.ts), so this file needs nothing of osm2streets.
//
// Each footprint stands on the ground with a flat roof at its height (buildingHeight). Walls are a quad of their own
// per ring edge, from the ground to the roof, so their normals can be flat. Kept in ring order, every wall triangle
// faces out of the building (counter-clockwise seen from the front, by the right-hand rule): into the street from an
// outer ring, into the courtyard from an inner one. Roofs are triangulated with earcut and face up. `min_height`,
// `roof:shape` and parts that float over others are not modelled.

import earcut from 'earcut'
import { clipRing } from './clip.ts'
import type { Osm, OsmWay, Tags } from './osm.ts'
import { area as signedArea, contains, untangle, type Point, type Polygon, type Polyline } from './polygon.ts'
import { AREA, type Area, type Projection } from './project.ts'

export interface Mesh {
  positions: Float32Array // x, y, z per vertex
  indices: Uint32Array // three per triangle
}

export interface BuildingMeshes {
  walls: Mesh
  roofs: Mesh
}

interface Footprint {
  outer: Polygon // counter-clockwise
  holes: Polygon[] // clockwise
  height: number
}

const LEVEL = 3 // metres per storey
const BY_TYPE = new Map([
  ['house', 7], ['apartments', 18], ['commercial', 15], ['office', 21], ['hotel', 24], ['college', 12], ['school', 12],
  ['religious', 14], ['church', 14], ['temple', 14],
])
const OTHER = 12
const REPLACED = 0.9 // the share of an outline its parts must cover to be built instead of it
const SAMPLES = 2000 // points an outline is sampled at to find how much of it the parts cover
const CROSSED = 5 // metres of road inside a footprint that leave it out
const ROOF_GAP = 0.1 // metres: a kept outline's roof this close to a part's is lowered by as much
const CELL = 50 // metres: the grid the roads are indexed on
const METRES = /^\s*(\d+(?:\.\d+)?)\s*m?\s*$/ // "40", "12.5", "40 m"; feet and the rest are not understood
const COUNT = /^\s*(\d+(?:\.\d+)?)\s*$/

function positive(value: string | undefined, pattern: RegExp): number | null {
  const n = Number(pattern.exec(value ?? '')?.[1])
  return n > 0 ? n : null
}

// `height`, else `building:levels` × 3 m, else a height for the building's type.
export function buildingHeight(tags: Tags): number {
  const levels = positive(tags['building:levels'], COUNT)
  return positive(tags.height, METRES) ?? (levels && levels * LEVEL) ?? BY_TYPE.get(tags.building ?? tags['building:part']) ?? OTHER
}

export function extrudeBuildings(osm: Osm, proj: Projection, roads: Polyline[], area: Area = AREA): BuildingMeshes {
  const walls = { positions: [] as number[], indices: [] as number[] }
  const roofs = { positions: [] as number[], indices: [] as number[] }
  for (const { outer, holes, height: h } of footprints(osm, proj, roads, area)) {
    for (const ring of [outer, ...holes]) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length]
        const base = walls.positions.length / 3
        walls.positions.push(a[0], 0, a[1], b[0], 0, b[1], b[0], h, b[1], a[0], h, a[1])
        walls.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      })
    }
    const base = roofs.positions.length / 3
    for (const ring of [outer, ...holes]) for (const [x, z] of ring) roofs.positions.push(x, h, z)
    for (const i of triangulate(outer, holes)) roofs.indices.push(base + i)
  }
  const mesh = ({ positions, indices }: { positions: number[]; indices: number[] }) => ({
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  })
  return { walls: mesh(walls), roofs: mesh(roofs) }
}

// The footprints' outer rings, counter-clockwise: the walls the car meets. Courtyards are left out, since nothing
// the car can reach leads into one.
export function buildingWalls(osm: Osm, proj: Projection, roads: Polyline[], area: Area = AREA): Polygon[] {
  return footprints(osm, proj, roads, area).map((f) => f.outer)
}

const isBuilding = (tags: Tags) => tags.building !== undefined && tags.building !== 'no'
const isPart = (tags: Tags) => tags['building:part'] !== undefined && tags['building:part'] !== 'no'

function footprints(osm: Osm, proj: Projection, roads: Polyline[], area: Area): Footprint[] {
  const ways = new Map(osm.ways.map((w) => [w.id, w]))
  const closed = (way: OsmWay | undefined): way is OsmWay => !!way && way.nodes.length >= 4 && way.nodes[0] === way.nodes[way.nodes.length - 1]
  const shapes: { outers: OsmWay[]; inners: OsmWay[]; tags: Tags }[] = []
  for (const way of osm.ways) if ((isBuilding(way.tags) || isPart(way.tags)) && closed(way)) shapes.push({ outers: [way], inners: [], tags: way.tags })
  for (const relation of osm.relations) {
    if (relation.tags.type !== 'multipolygon' || !(isBuilding(relation.tags) || isPart(relation.tags))) continue
    const members = (role: string) => relation.members.filter((m) => m.type === 'way' && m.role === role).map((m) => ways.get(m.ref)).filter(closed)
    const outers = [...members('outer'), ...members('')].filter((w) => !isBuilding(w.tags) && !isPart(w.tags))
    shapes.push({ outers, inners: members('inner'), tags: relation.tags })
  }

  // Each ring cut to the area, projected and untangled into simple counter-clockwise pieces.
  const pieces = (way: OsmWay) => {
    const ring = way.nodes.slice(0, -1).flatMap((id) => {
      const node = osm.nodes.get(id)
      return node ? [[node.lon, node.lat]] : []
    })
    return untangle(clipRing(ring, area).map(([lon, lat]) => proj.toLocal(lat, lon)))
  }
  const built = shapes.flatMap(({ outers, inners, tags }) => {
    const holes = inners.flatMap(pieces)
    const part = isPart(tags)
    return outers.flatMap(pieces).map((outer) => ({
      outer,
      holes: holes.filter((h) => contains(outer, inside(h))).map((h) => [...h].reverse()),
      height: buildingHeight(tags),
      part,
    }))
  })

  const parts = built.filter((f) => f.part).map((f) => ({ ring: f.outer, point: inside(f.outer), height: f.height }))
  const roadInside = roadLength(roads)
  return built
    .flatMap((f) => {
      if (f.part) return [f]
      const own = parts.filter((p) => contains(f.outer, p.point))
      if (own.length && covered(f.outer, own.map((p) => p.ring)) >= REPLACED) return []
      const level = own.some((p) => Math.abs(p.height - f.height) <= ROOF_GAP)
      return [level ? { ...f, height: f.height - ROOF_GAP } : f]
    })
    .filter((f) => roadInside(f.outer) - f.holes.reduce((sum, h) => sum + roadInside(h), 0) <= CROSSED)
    .map(({ outer, holes, height }) => ({ outer, holes, height }))
}

// Metres of the roads inside a ring, through a grid of the roads' segments.
function roadLength(roads: Polyline[]): (ring: Polygon) => number {
  const segments = roads.flatMap((line) => line.slice(1).map((b, i): [Point, Point] => [line[i], b]))
  const cells = (points: Point[], visit: (key: string) => void) => {
    const [xs, zs] = [points.map((p) => Math.floor(p[0] / CELL)), points.map((p) => Math.floor(p[1] / CELL))]
    for (let gx = Math.min(...xs); gx <= Math.max(...xs); gx++) {
      for (let gz = Math.min(...zs); gz <= Math.max(...zs); gz++) visit(`${gx},${gz}`)
    }
  }
  const grid = new Map<string, number[]>()
  segments.forEach((segment, i) =>
    cells(segment, (key) => {
      const list = grid.get(key)
      if (list) list.push(i)
      else grid.set(key, [i])
    }),
  )
  return (ring) => {
    const near = new Set<number>()
    cells(ring, (key) => grid.get(key)?.forEach((i) => near.add(i)))
    return [...near].reduce((sum, i) => sum + lengthInside(ring, ...segments[i]), 0)
  }
}

// Metres of segment a-b inside a ring: it is split where it crosses the ring's edges, and each piece is in or out by
// its midpoint.
function lengthInside(ring: Polygon, a: Point, b: Point): number {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const cuts = [0, 1]
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    const [ex, ez, rx, rz] = [q[0] - p[0], q[1] - p[1], p[0] - a[0], p[1] - a[1]]
    const det = dx * ez - dz * ex
    if (det === 0) return
    const [t, u] = [(rx * ez - rz * ex) / det, (rx * dz - rz * dx) / det]
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t)
  })
  cuts.sort((x, y) => x - y)
  let inside = 0
  for (let k = 0; k + 1 < cuts.length; k++) {
    const t = (cuts[k] + cuts[k + 1]) / 2
    if (contains(ring, [a[0] + dx * t, a[1] + dz * t])) inside += cuts[k + 1] - cuts[k]
  }
  return inside * Math.hypot(dx, dz)
}

// The share of a ring that the parts cover, sampled on a grid (parts may overlap each other or poke out of it).
function covered(ring: Polygon, parts: Polygon[]): number {
  const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const step = Math.sqrt(((x1 - x0) * (z1 - z0)) / SAMPLES)
  let [inRing, inParts] = [0, 0]
  for (let x = x0 + step / 2; x < x1; x += step) {
    for (let z = z0 + step / 2; z < z1; z += step) {
      if (!contains(ring, [x, z])) continue
      inRing++
      if (parts.some((p) => contains(p, [x, z]))) inParts++
    }
  }
  return inRing ? inParts / inRing : 0
}

// Roof triangles as indices into the outer ring followed by the holes, each counter-clockwise seen from above (so
// facing up). Earcut's triangles are counter-clockwise with its y up, so it is given (east, north) = (x, -z).
function triangulate(outer: Polygon, holes: Polygon[]): number[] {
  const rings = [outer, ...holes]
  const starts = rings.slice(1).map((_, k) => rings.slice(0, k + 1).reduce((n, r) => n + r.length, 0))
  return earcut(rings.flatMap((r) => r.flatMap(([x, z]) => [x, -z])), starts)
}

// A point strictly inside a simple ring: the centre of its largest roof triangle.
function inside(ring: Polygon): Point {
  const triangles = triangulate(ring, [])
  let best: [area: number, centre: Point] = [-1, ring[0]]
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]].map((i) => ring[i])
    const size = Math.abs(signedArea([a, b, c]))
    if (size > best[0]) best = [size, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]]
  }
  return best[1]
}
