// The bake's rules on the committed snapshot, in local metres: the driving side and the centre lines, the road
// metadata for traffic, the street lamps, and where the car starts. Building the roads takes osm2streets a few
// seconds, so the whole area is built once.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { forward, ROAD_CLASSES } from '../../src/world/format.ts'
import { buildingWalls } from './buildings.ts'
import { landPolygon } from './coast.ts'
import { SEA_SIDE_WAYS, streetLamps, type Lamp } from './lamps.ts'
import { readOsm, type Osm } from './osm.ts'
import { contains, coverage, distanceToSegment, type Point, type Polygon } from './polygon.ts'
import { AREA, projection, type Projection } from './project.ts'
import { buildRoads, type Roads } from './roads.ts'
import { findSpawn, SPAWN_IN, START_WAY, type Spawn } from './spawn.ts'

const SNAPSHOT = new URL('../../world/mumbai/osm/marine-drive-2026-11-28.osm.gz', import.meta.url)
const OSM_LAMP = 13514277020

let osm: Osm
let proj: Projection
let roads: Roads
let footprints: Polygon[]
let land: Polygon[]
let lamps: Lamp[]
let spawn: Spawn
let local: (id: number) => Point
let onRoad: (p: Point) => boolean

beforeAll(() => {
  osm = readOsm(gunzipSync(readFileSync(SNAPSHOT)).toString('utf8'))
  proj = projection(AREA)
  local = (id) => {
    const node = osm.nodes.get(id)!
    return proj.toLocal(node.lat, node.lon)
  }
  const raw = buildingWalls(osm, proj, [])
  roads = buildRoads(osm, proj, AREA, raw)
  footprints = buildingWalls(osm, proj, roads.graph.edges.map((e) => e.points))
  land = landPolygon(osm, proj)
  lamps = streetLamps(osm, proj, roads, footprints, land)
  spawn = findSpawn(osm, proj)
  onRoad = coverage(roads.surfaces)
}, 180_000)

const distanceToLine = (p: Point, line: Point[]) => Math.min(...line.slice(1).map((b, i) => distanceToSegment(p, line[i], b)))
const angleBetween = (a: number, b: number) => Math.abs((((a - b + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI)
// The direction a line of points runs, as a heading: 0 faces north (-z), see src/world/format.ts.
const headingOf = (line: Point[]) => {
  const [a, b] = [line[0], line[line.length - 1]]
  return Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]))
}
const landAt = (p: Point) => land.some((ring) => contains(ring, p))
const length = (line: Point[]) => line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0)
const centroid = (ring: Point[]): Point => [
  ring.reduce((sum, p) => sum + p[0], 0) / ring.length,
  ring.reduce((sum, p) => sum + p[1], 0) / ring.length,
]
// The nearest point on a polyline: how far along it, how far away, and which side (positive = right of its direction).
const nearestOn = (p: Point, line: Point[]) => {
  let best = { along: 0, distance: Infinity, side: 0 }
  let walked = 0
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const span = Math.hypot(dx, dz)
    if (span === 0) continue
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (span * span)))
    const [qx, qz] = [a[0] + dx * t, a[1] + dz * t]
    const distance = Math.hypot(p[0] - qx, p[1] - qz)
    if (distance < best.distance) best = { along: walked + t * span, distance, side: ((p[0] - qx) * -dz + (p[1] - qz) * dx) / span }
    walked += span
  }
  return best
}
const lateralOf = (p: Point, line: Point[]) => nearestOn(p, line).side
// The sea-side carriageway's edges walked end to end as one line; its ends are the only nodes used once.
const seaSideChain = (edges: Roads['graph']['edges']): Point[] => {
  const degree = new Map<number, number>()
  for (const e of edges) for (const n of [e.from, e.to]) degree.set(n, (degree.get(n) ?? 0) + 1)
  const ends = [...degree].filter(([, d]) => d === 1)
  expect(ends).toHaveLength(2)
  const chain: Point[] = []
  const used = new Set<number>()
  let at = ends[0][0]
  for (;;) {
    const i = edges.findIndex((e, k) => !used.has(k) && (e.from === at || e.to === at))
    if (i < 0) break
    used.add(i)
    const edge = edges[i]
    const points = edge.from === at ? edge.points : [...edge.points].reverse()
    chain.push(...(chain.length ? points.slice(1) : points))
    at = edge.from === at ? edge.to : edge.from
  }
  expect(used.size).toBe(edges.length)
  return chain
}

describe('driving on the left', () => {
  it('shifts the area east so osm2streets lays its lanes out for the left', () => {
    expect(roads.drivingSide).toBe('Left')
  })

  it("puts way 1495384684's centre line half a lane to the right of the way", () => {
    // Way 1495384684 is two-way with lanes=3: two lanes forward and one back, the way itself the carriageway's
    // centre. Driving on the left, the two forward lanes are on the left of the way's direction, so the line between
    // the directions lies half a 3 m lane (1.5 m) to the RIGHT of the way. Driving on the right it lies 1.5 m to the
    // left. The markings are osm2streets' own, shifted back by unshift(); a dropped shift moves them 100 km.
    const way = osm.ways.find((w) => w.id === 1495384684)!
    expect([way.tags.oneway, way.tags.lanes]).toEqual(['no', '3'])
    expect(roads.graph.edges.filter((e) => e.way === 1495384684).length).toBeGreaterThan(0)
    const line = way.nodes.map(local)
    const centre = roads.markings.filter((m) => m.type === 'center line' && distanceToLine(centroid(m.ring), line) < 3)
    expect(centre.length).toBeGreaterThanOrEqual(5)
    for (const marking of centre) {
      // 1.5 ± 0.3 m: 0.3 m covers the markings' own width and the way's bends.
      const offset = lateralOf(centroid(marking.ring), line)
      expect(offset).toBeGreaterThan(1.2)
      expect(offset).toBeLessThan(1.8)
    }
  })
})

describe('road metadata for traffic', () => {
  it('makes Marine Drive way 22846055 a one-way primary road running NNE', () => {
    const edges = roads.graph.edges.filter((e) => e.way === 22846055)
    expect(edges.length).toBeGreaterThan(0)
    for (const edge of edges) {
      expect([edge.oneway, edge.dir, ROAD_CLASSES[edge.cls], edge.lanesForward, edge.lanesBackward]).toEqual([true, 1, 'primary', 3, 0])
      expect(angleBetween(headingOf(edge.points), -0.5131)).toBeLessThan((15 * Math.PI) / 180)
    }
  })

  it('keeps a two-way road two-way, with lanes both ways', () => {
    const twoWay = roads.graph.edges.filter((e) => e.highway === 'residential' && !e.oneway)
    expect(twoWay.length).toBeGreaterThan(0)
    for (const edge of twoWay) {
      expect(edge.dir).toBe(0)
      expect(edge.lanesForward).toBeGreaterThanOrEqual(1)
      expect(edge.lanesBackward).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('street lamps', () => {
  it('puts none on a road surface, inside a building, or in the sea', () => {
    expect(lamps.length).toBeGreaterThan(0)
    for (const lamp of lamps) {
      const p: Point = [lamp.x, lamp.z]
      expect(onRoad(p)).toBe(false)
      expect(footprints.some((ring) => contains(ring, p))).toBe(false)
      expect(landAt(p)).toBe(true)
    }
  })

  it('keeps every two lamps at least 12 m apart', () => {
    const cell = 12
    const grid = new Map<string, Lamp[]>()
    for (const lamp of lamps) {
      const [i, j] = [Math.floor(lamp.x / cell), Math.floor(lamp.z / cell)]
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          for (const other of grid.get(`${i + di}_${j + dj}`) ?? []) {
            expect(Math.hypot(lamp.x - other.x, lamp.z - other.z)).toBeGreaterThanOrEqual(12)
          }
        }
      }
      const key = `${i}_${j}`
      if (grid.has(key)) grid.get(key)!.push(lamp)
      else grid.set(key, [lamp])
    }
  })

  it('lines the whole sea-side carriageway with kind-0 lamps, at least one per 30 m', () => {
    const seaSide = roads.graph.edges.filter((e) => SEA_SIDE_WAYS.has(e.way))
    expect(seaSide.length).toBeGreaterThan(0)
    const total = seaSide.reduce((sum, e) => sum + length(e.points), 0)
    expect(total).toBeGreaterThan(3000)
    const necklace = lamps.filter((lamp) => lamp.kind === 0)
    expect(necklace.length * 30).toBeGreaterThanOrEqual(total)
    for (const lamp of necklace) {
      expect(Math.min(...seaSide.map((e) => distanceToLine([lamp.x, lamp.z], e.points)))).toBeLessThan(20)
    }
  })

  it('leaves no gap over 100 m between necklace lamps, and only one over 50 m', () => {
    // The necklace runs the sea-side kerb every 25 m, but a lamp cannot stand where a junction's kerb breaks or
    // another road's kerb takes over. The one long gap is at the Marine Lines Flyover interchange (96 m); the next
    // largest is 46 m. This pins both.
    const seaSide = roads.graph.edges.filter((e) => SEA_SIDE_WAYS.has(e.way))
    expect(seaSide.length).toBeGreaterThan(0)
    const chain = seaSideChain(seaSide)
    const necklace = lamps
      .filter((lamp) => lamp.kind === 0)
      .map((lamp) => ({ lamp, ...nearestOn([lamp.x, lamp.z], chain) }))
      .sort((a, b) => a.along - b.along)
    expect(necklace.length).toBeGreaterThan(100)
    expect(Math.max(...necklace.map((l) => l.distance))).toBeLessThan(7)
    const gaps = necklace.slice(1).map((lamp, i) => ({ gap: lamp.along - necklace[i].along, from: necklace[i], to: lamp }))
    const largest = gaps.reduce((a, b) => (b.gap > a.gap ? b : a))
    const [lat, lon] = proj.toLatLon(largest.from.lamp.x, largest.from.lamp.z)
    const next = gaps.filter((g) => g !== largest).reduce((a, b) => Math.max(a, b.gap), 0)
    console.log(`necklace gaps: largest ${largest.gap.toFixed(1)} m at ${largest.from.along.toFixed(0)} m along the carriageway (${lat.toFixed(5)}, ${lon.toFixed(5)}); next ${next.toFixed(1)} m`)
    expect(largest.gap).toBeLessThanOrEqual(100)
    expect(next).toBeLessThanOrEqual(50)
  })

  it("adds the snapshot's one street_lamp node as a major-road lamp", () => {
    const node = osm.nodes.get(OSM_LAMP)!
    const p = proj.toLocal(node.lat, node.lon)
    const near = lamps.filter((lamp) => Math.hypot(lamp.x - p[0], lamp.z - p[1]) < 0.01)
    expect(near).toHaveLength(1)
    expect(near[0].kind).toBe(2)
  })

  it('reports how many lamps there are of each kind', () => {
    const counts = [0, 0, 0, 0]
    for (const lamp of lamps) counts[lamp.kind]++
    console.log(`lamps: ${lamps.length} in all: necklace ${counts[0]}, median ${counts[1]}, major ${counts[2]}, minor ${counts[3]}`)
    for (const lamp of lamps) {
      expect(lamp.kind).toBeGreaterThanOrEqual(0)
      expect(lamp.kind).toBeLessThanOrEqual(3)
    }
    expect(counts.filter((n) => n > 0)).toHaveLength(4)
  })
})

describe('the start', () => {
  it("starts 25 m along way 22846055, facing along it", () => {
    expect(START_WAY).toBe(22846055)
    expect(SPAWN_IN).toBe(25)
    expect(spawn.way).toBe(START_WAY)
    const [x, y, z] = spawn.position
    expect(y).toBe(0.5)
    expect(Math.hypot(x - 42.54, z - 1068.56)).toBeLessThan(0.1)
    expect(Math.abs(spawn.heading - -0.5131)).toBeLessThan(0.01)
  })

  it("faces within 10 degrees of the way's own direction", () => {
    const way = osm.ways.find((w) => w.id === START_WAY)!
    const line = way.nodes.map(local)
    expect(angleBetween(spawn.heading, headingOf(line.slice(0, 2)))).toBeLessThan((10 * Math.PI) / 180)
  })

  it('stands on the road surface 2.25 m either side along its heading', () => {
    const [x, , z] = spawn.position
    const [fx, fz] = forward(spawn.heading)
    for (const d of [-2.25, 0, 2.25]) expect(onRoad([x + fx * d, z + fz * d])).toBe(true)
  })

  it("has the sea within 60 m to the car's left", () => {
    const [x, , z] = spawn.position
    const [fx, fz] = forward(spawn.heading)
    const left: Point = [fz, -fx]
    let d = 0
    while (d <= 60 && landAt([x + left[0] * d, z + left[1] * d])) d += 1
    expect(d).toBeLessThanOrEqual(60)
    expect(landAt([x + left[0] * d, z + left[1] * d])).toBe(false)
  })
})
