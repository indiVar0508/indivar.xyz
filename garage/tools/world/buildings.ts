// Marine Drive's buildings, in local metres: x east, y up, z = -north, the ground at y = 0.
//
// A footprint is a `building` way, the outer ring of a building multipolygon (its inner rings are courtyards), or a
// `building:part`. A multipolygon's outer way that is tagged as a building itself is left to the way, so it is not
// built twice. Footprints are cut to the area (R8) and untangled (polygon.ts), which leaves every outer ring simple
// and counter-clockwise seen from above; courtyards are then turned clockwise. Each ring is checked for that as it is
// made, before anything is triangulated: one that isn't simple, or turns the other way, stops the bake, naming its
// way and where it is.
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
import { FACADE_PACK, PALETTE_CYCLE, layoutOf, packLayout, type Layout } from '../../src/world/facade.ts'
import { TILE, tileName } from '../../src/world/format.ts'
import type { Osm, OsmWay, Tags } from './osm.ts'
import { area as signedArea, checkRing, contains, distanceToSegment, lengthInside, untangle, type Point, type Polygon, type Polyline } from './polygon.ts'
import { AREA, placeOf, type Area, type Projection } from './project.ts'
import { ringEdges, wallTrim, type TrimOptions } from './trim.ts'

export interface Mesh {
  positions: Float32Array // x, y, z per vertex
  indices: Uint32Array // three per triangle
  uvs?: Float32Array // three per vertex: the surface shader's s, t and metres from the kerb (roadFrame.ts), on the meshes that carry them
  /** The facade shader's coordinates, three per vertex and packed into [0, 1]: u metres along the wall / 1024, v metres
   *  above the ground / 256, and the building's roof height / 256 (facade.ts). */
  facade?: Float32Array
  /** Each vertex's building id, [0, 1): a hash of the OSM id, so one building keeps its palette and its window rhythm. */
  building?: Float32Array
  /** Each vertex's layout, one packed integer per vertex (facade.ts's packLayout): the bay pitch, the bays in a flat's
   *  group, the layout index, the cadence, the painted-fin flag and the palette, in 24 bits. The bake writes it so the
   *  shader never hashes a building's identity for its layout, and the trim is built on the same numbers (LD1: four
   *  16-bit floats a vertex became one number, exact in the float32 the shader's attribute is). */
  layout?: Float32Array
  /** Each vertex's trim code (see TRIM_CODE): 0 wall, 128 the lightened slabs and chajjas, 255 the rails and fins. A
   *  nonzero code skips the window grid: the geometry itself is the detail (windows.ts). One normalized byte a vertex
   *  (LD1), so the shader reads it in 0–1. */
  trim?: Uint8Array
}

/** A rooftop water tank: its centre in plan, the height it stands at, how weathered its black is (0 new, 1 grey), and the
 *  tile of the roof triangle it stands on (so it streams in with the roof under it, never floating on its own). */
export interface Tank {
  x: number
  z: number
  y: number
  tone: number
  tile: string
}

export interface BuildingMeshes {
  walls: Mesh
  roofs: Mesh
  tanks: Tank[]
}

/** The scales the facade's u, v and roof height are packed by (metres per unit of the [0, 1) attribute). */
export const FACADE = FACADE_PACK

interface Footprint {
  outer: Polygon // counter-clockwise
  holes: Polygon[] // clockwise
  height: number
  id: number // the OSM way's or relation's id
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

export function extrudeBuildings(osm: Osm, proj: Projection, roads: Polyline[], area: Area = AREA, options: { trim?: TrimOptions } = {}): BuildingMeshes {
  const walls = {
    positions: [] as number[],
    indices: [] as number[],
    facade: [] as number[],
    building: [] as number[],
    layout: [] as number[],
    trim: [] as number[],
  }
  const roofs = { positions: [] as number[], indices: [] as number[] }
  const tanks: Tank[] = []
  const trimMeshes: Mesh[] = []
  const list = footprints(osm, proj, roads, area)
  // The palette alternates along the row: a building's place in it (by the sea face's own stations when the stretch gives
  // them, otherwise by where it stands) picks the next colour of PALETTE_CYCLE, so neighbours never share one.
  const palettes = paletteOrder(list, options.trim?.sea)
  for (const { outer, holes, height: h, id } of list) {
    const key = buildingId(id)
    const layout = layoutOf(key, palettes.get(id) ?? 0)
    const values = packLayout(layout)
    for (const ring of [outer, ...holes]) {
      // u is metres along the wall, accumulated round the whole ring; an edge is split where u would wrap (ringEdges), so
      // a wall quad never interpolates its u backwards and the window rhythm never restarts at a corner.
      for (const edge of ringEdges(ring)) {
        const base = walls.positions.length / 3
        walls.positions.push(edge.a[0], 0, edge.a[1], edge.b[0], 0, edge.b[1], edge.b[0], h, edge.b[1], edge.a[0], h, edge.a[1])
        walls.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
        const [u0, u1] = [edge.u0 / FACADE.u, (edge.u0 + edge.length) / FACADE.u]
        const [v0, vh] = [0, h / FACADE.v]
        walls.facade.push(u0, v0, vh, u1, v0, vh, u1, vh, vh, u0, vh, vh)
        for (let k = 0; k < 4; k++) {
          walls.building.push(key)
          walls.layout.push(values)
          walls.trim.push(0)
        }
      }
    }
    const points = [outer, ...holes].flat()
    const triangles = triangulate(outer, holes)
    const base = roofs.positions.length / 3
    for (const [x, z] of points) roofs.positions.push(x, h, z)
    for (const i of triangles) roofs.indices.push(base + i)
    for (const tank of roofTanks(outer, holes, h, id)) tanks.push({ ...tank, tile: roofTile(points, triangles, tank) })
    // The sea-facing row's real trim: balconies, corner balconies, chajjas and fins, on the walls the water sees.
    if (options.trim) {
      const trim = wallTrim(outer, h, layout, key, options.trim)
      if (trim) trimMeshes.push(trim)
    }
  }
  const mesh = ({ positions, indices, facade, building, layout, trim }: { positions: number[]; indices: number[]; facade?: number[]; building?: number[]; layout?: number[]; trim?: number[] }) => ({
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    ...(facade?.length ? { facade: new Float32Array(facade) } : {}),
    ...(building?.length ? { building: new Float32Array(building) } : {}),
    ...(layout?.length ? { layout: new Float32Array(layout) } : {}),
    ...(trim?.length ? { trim: new Uint8Array(trim) } : {}),
  })
  return { walls: mergeMeshes([mesh(walls), ...trimMeshes]), roofs: mesh(roofs), tanks }
}

/** Merges building meshes that all carry the facade's attributes: the walls and their trim, in one mesh per material. */
function mergeMeshes(meshes: Mesh[]): Mesh {
  const positions = meshes.reduce((n, m) => n + m.positions.length, 0)
  const indices = meshes.reduce((n, m) => n + m.indices.length, 0)
  const out: Mesh = { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
  // Each attribute keeps its own element type (LD1: the layout is a 32-bit integer, the trim a byte).
  const total = (name: 'facade' | 'building' | 'layout' | 'trim') => meshes.reduce((n, m) => n + (m[name]?.length ?? 0), 0)
  const facade = total('facade') ? new Float32Array(total('facade')) : undefined
  const building = total('building') ? new Float32Array(total('building')) : undefined
  const layout = total('layout') ? new Float32Array(total('layout')) : undefined
  const trim = total('trim') ? new Uint8Array(total('trim')) : undefined
  let [p, i, f, b, l, t] = [0, 0, 0, 0, 0, 0]
  for (const m of meshes) {
    out.positions.set(m.positions, p)
    for (const k of m.indices) out.indices[i++] = p / 3 + k
    p += m.positions.length
    if (m.facade && facade) (facade.set(m.facade, f), (f += m.facade.length))
    if (m.building && building) (building.set(m.building, b), (b += m.building.length))
    if (m.layout && layout) (layout.set(m.layout, l), (l += m.layout.length))
    if (m.trim && trim) (trim.set(m.trim, t), (t += m.trim.length))
  }
  if (facade) out.facade = facade
  if (building) out.building = building
  if (layout) out.layout = layout
  if (trim) out.trim = trim
  return out
}

/**
 * Each building's palette index by its place in the row: the stations of the sea face's wall line when there is one (so
 * the alternation follows the shore), else the plan order, with the id breaking a tie. PALETTE_CYCLE repeats, so a
 * neighbour is always the next colour to the one before it.
 */
function paletteOrder(list: { outer: Polygon; id: number }[], sea?: Polyline): Map<number, number> {
  const placed = list.map(({ outer, id }) => {
    const centre = outer.reduce((sum, p) => [sum[0] + p[0] / outer.length, sum[1] + p[1] / outer.length], [0, 0] as Point)
    return { id, at: sea ? alongLine(centre, sea) : centre[0] + centre[1] }
  })
  placed.sort((a, b) => a.at - b.at || a.id - b.id)
  return new Map(placed.map(({ id }, order) => [id, PALETTE_CYCLE[order % PALETTE_CYCLE.length]!]))
}

/** Metres along a polyline at the point of it nearest p. */
function alongLine(p: Point, line: Polyline): number {
  let best = { at: 0, distance: Infinity }
  let run = 0
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = Math.hypot(dx, dz)
    const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (length * length))) : 0
    const distance = Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
    if (distance < best.distance) best = { at: run + length * t, distance }
    run += length
  }
  return best.at
}

/** The tile of the roof triangle a tank stands on: tiles.ts puts a roof triangle in the tile of its centre, so a tank
 *  goes in the same tile as the roof under it and never floats while the tiles stream. */
export function roofTile(points: Point[], triangles: number[], tank: { x: number; z: number }): string {
  const centreOf = (t: number): Point => [0, 1, 2].reduce((sum, k) => [sum[0] + points[triangles[t + k]!]![0] / 3, sum[1] + points[triangles[t + k]!]![1] / 3], [0, 0] as Point)
  let best = { distance: Infinity, centre: centreOf(0) }
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => points[triangles[t + k]!]!)
    if (insideTriangle([tank.x, tank.z], a!, b!, c!)) {
      best = { distance: 0, centre: centreOf(t) }
      break
    }
    const centre = centreOf(t)
    const distance = Math.hypot(centre[0] - tank.x, centre[1] - tank.z)
    if (distance < best.distance) best = { distance, centre }
  }
  return tileName(Math.floor(best.centre[0] / TILE), Math.floor(best.centre[1] / TILE))
}

const insideTriangle = (p: Point, a: Point, b: Point, c: Point): boolean => {
  const side = (u: Point, v: Point): number => (v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0])
  const [d1, d2, d3] = [side(a, b), side(b, c), side(c, a)]
  return (d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9) || (d1 <= 1e-9 && d2 <= 1e-9 && d3 <= 1e-9)
}

/**
 * A building's identity, from its OSM id: a float in [0, 1) that the facade shader reads as the palette, the window pitch
 * and the lit windows' pattern. Stable across bakes (and independent of a ring's direction and start point), so one
 * building is always the same building; two neighbouring ids are not near each other (the multiply and the shifts mix
 * them), so a row of buildings is not a palette gradient.
 */
export function buildingId(id: number): number {
  let h = Math.imul(id ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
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
  const shapes: { outers: OsmWay[]; inners: OsmWay[]; tags: Tags; id: number }[] = []
  for (const way of osm.ways) if ((isBuilding(way.tags) || isPart(way.tags)) && closed(way)) shapes.push({ outers: [way], inners: [], tags: way.tags, id: way.id })
  for (const relation of osm.relations) {
    if (relation.tags.type !== 'multipolygon' || !(isBuilding(relation.tags) || isPart(relation.tags))) continue
    const members = (role: string) => relation.members.filter((m) => m.type === 'way' && m.role === role).map((m) => ways.get(m.ref)).filter(closed)
    const outers = [...members('outer'), ...members('')].filter((w) => !isBuilding(w.tags) && !isPart(w.tags))
    shapes.push({ outers, inners: members('inner'), tags: relation.tags, id: relation.id })
  }

  // Each ring cut to the area, projected and untangled into simple pieces: counter-clockwise outlines, and
  // courtyards turned clockwise. Each is checked before anything triangulates it.
  const where = placeOf(proj)
  const pieces = (courtyard: boolean) => (way: OsmWay) => {
    const ring = way.nodes.slice(0, -1).flatMap((id) => {
      const node = osm.nodes.get(id)
      return node ? [[node.lon, node.lat]] : []
    })
    return untangle(clipRing(ring, area).map(([lon, lat]) => proj.toLocal(lat, lon))).map((piece) => {
      const turned = courtyard ? [...piece].reverse() : piece
      checkRing(turned, `the ${courtyard ? 'courtyard' : 'outline'} of way ${way.id}`, where, courtyard)
      return turned
    })
  }
  const built = shapes.flatMap(({ outers, inners, tags, id }) => {
    const holes = inners.flatMap(pieces(true))
    const part = isPart(tags)
    return outers.flatMap(pieces(false)).map((outer) => ({
      outer,
      holes: holes.filter((h) => contains(outer, inside(h))),
      height: buildingHeight(tags),
      part,
      id,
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
    .map(({ outer, holes, height, id }) => ({ outer, holes, height, id }))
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

/** A tank's radius: about 1.2 m across, as the black plastic ones on Marine Drive's roofs are. */
export const TANK_RADIUS = 0.6
/** How far a tank stays clear of the roof's edge, so it reads against the sky and never overhangs. */
const TANK_EDGE = 0.5
/** Tanks on one roof keep this many metres apart. */
const TANK_GAP = 2.2

/**
 * The water tanks on a roof (1 to 4 on most roofs, on the larger ones), placed on the roof polygon, clear of the parapet
 * and of any courtyard, from the building's own id: the same roof every bake. Roofs too small for a tank, and a few
 * roofs that have none, get nothing.
 */
export function roofTanks(outer: Polygon, holes: Polygon[], height: number, id: number): Omit<Tank, 'tile'>[] {
  const next = seeded(id)
  const rings = [outer, ...holes]
  const size = Math.abs(signedArea(outer)) - holes.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0)
  if (size < 30 || next() > 0.86) return []
  const edgeDistance = (p: Point): number => Math.min(...rings.flatMap((ring) => ring.map((a, i) => distanceToSegment(p, a, ring[(i + 1) % ring.length]))))
  const clear = (p: Point): boolean => edgeDistance(p) >= TANK_RADIUS + TANK_EDGE && holes.every((hole) => !contains(hole, p))
  const want = Math.min(1 + Math.floor(next() * 4), Math.max(1, Math.floor(size / 60)))
  const [xs, zs] = [outer.map((p) => p[0]), outer.map((p) => p[1])]
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
  const step = Math.max(2.5, Math.sqrt((x1 - x0) * (z1 - z0) / 24))
  const candidates: { p: Point; order: number }[] = []
  for (let x = x0 + step / 2; x < x1; x += step) {
    for (let z = z0 + step / 2; z < z1; z += step) {
      const p: Point = [x + (next() - 0.5) * step * 0.6, z + (next() - 0.5) * step * 0.6]
      if (contains(outer, p) && clear(p)) candidates.push({ p, order: next() })
    }
  }
  candidates.sort((a, b) => a.order - b.order)
  const placed: Omit<Tank, 'tile'>[] = []
  for (const { p } of candidates) {
    if (placed.length >= want) break
    if (placed.some((tank) => Math.hypot(tank.x - p[0], tank.z - p[1]) < TANK_GAP)) continue
    placed.push({ x: p[0], z: p[1], y: height, tone: next() < 0.18 ? 0.35 + 0.45 * next() : 0 })
  }
  if (!placed.length) {
    const p = inside(outer)
    if (contains(outer, p) && clear(p)) placed.push({ x: p[0], z: p[1], y: height, tone: next() < 0.18 ? 0.35 + 0.45 * next() : 0 })
  }
  return placed
}

/** A deterministic source of numbers in [0, 1) for a building id (xorshift32, seeded from the id). */
function seeded(id: number): () => number {
  let state = (Math.imul(id, 0x9e3779b1) ^ 0x85ebca6b) >>> 0 || 1
  return () => {
    state = (state ^ (state << 13)) >>> 0
    state = (state ^ (state >>> 17)) >>> 0
    state = (state ^ (state << 5)) >>> 0
    return state / 4294967296
  }
}
