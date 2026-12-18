// The bake's rules on the committed snapshot, in local metres: the driving side and the centre lines, the road
// metadata for traffic, the street lamps, and where the car starts. Building the roads takes osm2streets a few
// seconds, so the whole area is built once.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { beforeAll, describe, expect, it } from 'vitest'
import { decodeCollision, forward, ROAD_CLASSES, roadInfoOf, TILE, tileName, WATER_LEVEL, type Area } from '../../src/world/format.ts'
import { decodeLand } from '../../src/world/land.ts'
import { PAVEMENT_HEIGHT } from './pavements.ts'
import { isSimpleLine, PROMENADE_HEIGHT, PROMENADE_WIDTH, REVETMENT_WIDTH, seaface, seaSideChain as seaChainOf, seawardKerb, WALL_TOP, WALL_WIDTH } from './seaface.ts'
import { buildingWalls } from './buildings.ts'
import { landPolygon, seaWall } from './coast.ts'
import { SEA_SIDE_WAYS, streetLamps, type Lamp } from './lamps.ts'
import { readOsm, type Osm } from './osm.ts'
import { contains, coverage, distanceToSegment, type Point, type Polygon } from './polygon.ts'
import { AREA, projection, type Projection } from './project.ts'
import { buildRoads, type Roads } from './roads.ts'
import { DEFAULT_START, findSpawn, SPAWN_IN, START_AT, START_WAY, type Spawn } from './spawn.ts'
import { poseOf, STARTS } from '../../src/world/startQa.ts'
import { LANE_WIDTH, measuredLane } from '../../src/world/lane.ts'
import { buildLanes } from '../../src/world/traffic/lanes.ts'
import { readPacked, readPackedBuffer, readPackedJson } from './packed.ts'

const SNAPSHOT = new URL('../../world/mumbai/osm/marine-drive-2026-11-28.osm.gz', import.meta.url)
const OSM_LAMP = 13514277020
const bakedArea: Area = readPackedJson(fileURLToPath(new URL('../../public/world/mumbai/area.json', import.meta.url)))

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
  // The committed area's start: its own measured carriageway gives findSpawn the lane layout the traffic drives.
  const center = findSpawn(osm, proj, { way: DEFAULT_START.way, at: DEFAULT_START.at })
  const info = roadInfoOf(bakedArea, nearestRoad([center.position[0], center.position[2]]))
  spawn = findSpawn(osm, proj, DEFAULT_START, { halfWidth: info.halfWidth / 10, oneWay: info.dir === 1, lanesForward: info.lanesForward, lanesBackward: info.lanesBackward })
  onRoad = coverage(roads.surfaces)
}, 180_000)

const distanceToLine = (p: Point, line: Point[]) => Math.min(...line.slice(1).map((b, i) => distanceToSegment(p, line[i], b)))
const angleBetween = (a: number, b: number) => Math.abs((((a - b + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI)
// The committed area's road nearest a point.
function nearestRoad(point: Point): number {
  let best = { road: 0, distance: Infinity }
  bakedArea.roads.forEach((line, road) => {
    let low = Infinity
    for (let i = 1; i < line.length; i++) low = Math.min(low, distanceToSegment(point, line[i - 1], line[i]))
    if (low < best.distance) best = { road, distance: low }
  })
  return best.road
}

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
  it('starts in c-outer: 201 m along way 1136639105, in the lane by the sea-side kerb', () => {
    expect(START_AT).toBe(201)
    expect(DEFAULT_START).toEqual({ way: START_WAY, at: START_AT, lane: 'outer' })
    expect(spawn.way).toBe(START_WAY)
    const [x, y, z] = spawn.position
    expect(y).toBe(0.5)
    // The baked area's own spawn is the same pose (the bake resolves it from the same measured layout).
    expect(Math.hypot(x - bakedArea.spawn.position[0], z - bakedArea.spawn.position[2])).toBeLessThan(0.01)
    expect(Math.abs(spawn.heading - bakedArea.spawn.heading)).toBeLessThan(1e-4)
    // Facing north up the bay: the way runs at about -6.4° from north.
    expect(Math.abs(spawn.heading - -0.112)).toBeLessThan(0.01)
  })

  it("faces within 0.5 degrees of the way's local segment at the start, with no seaward yaw", () => {
    const way = osm.ways.find((w) => w.id === START_WAY)!
    const line = way.nodes.map(local)
    // The segment the start falls on, not the way's whole line.
    let walked = 0
    for (let i = 0; i + 1 < line.length; i++) {
      const span = Math.hypot(line[i + 1]![0] - line[i]![0], line[i + 1]![1] - line[i]![1])
      if (walked + span >= START_AT) {
        const localHeading = headingOf([line[i]!, line[i + 1]!])
        expect(angleBetween(spawn.heading, localHeading)).toBeLessThan((0.5 * Math.PI) / 180)
        break
      }
      walked += span
    }
  })

  it("stands on the traffic's own outer lane, within 0.1 m, and faces its local tangent within 0.5 degrees", () => {
    const graph = buildLanes(bakedArea.roads, bakedArea.roadInfo);
    let best = { d: Infinity, heading: 0, index: -1 };
    for (const lane of graph.lanes) {
      if (lane.connector) continue;
      for (let i = 1; i < lane.points.length / 2; i++) {
        const [a, b] = [i - 1, i];
        const [ax, az, bx, bz] = [lane.points[2 * a]!, lane.points[2 * a + 1]!, lane.points[2 * b]!, lane.points[2 * b + 1]!];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 1e-9) continue;
        const t = Math.max(0, Math.min(1, ((spawn.position[0] - ax) * (bx - ax) + (spawn.position[2] - az) * (bz - az)) / (length * length)));
        const d = Math.hypot(spawn.position[0] - (ax + (bx - ax) * t), spawn.position[2] - (az + (bz - az) * t));
        if (d < best.d) best = { d, heading: Math.atan2(-(bx - ax) / length, -(bz - az) / length), index: lane.index };
      }
    }
    // The nearest lane is the one by the sea-side kerb (index 0), and the car stands on its centre.
    expect(best.index).toBe(0);
    expect(best.d).toBeLessThan(0.1);
    expect(angleBetween(spawn.heading, best.heading)).toBeLessThan((0.5 * Math.PI) / 180);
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

// S2's candidate opening views: at its station on the sea face's kerb, each one stands in its lane of the sea-side
// carriageway, and the way and the distance along it recorded with it (which stage 2 bakes) name the same spot.
describe("S2's candidate opening views", () => {
  it('names a way and a distance along it that stand where the kerb station puts it', () => {
    for (const candidate of STARTS) {
      const pose = poseOf(bakedArea, candidate)
      expect(pose, `${candidate.id} has no road at its kerb station`).not.toBeNull()
      const way = osm.ways.find((w) => w.id === candidate.way)
      expect(way, `${candidate.id} names way ${candidate.way}, which is not in the snapshot`).toBeDefined()
      const line = way!.nodes.map(local)
      const near = nearestOn([pose!.position[0], pose!.position[2]], line)
      expect(Math.abs(near.along - candidate.along), `${candidate.id} is ${near.along.toFixed(1)} m along way ${candidate.way}`).toBeLessThan(0.1)
      // The measured carriageway at the candidate, and the traffic's lane layout on it.
      const info = roadInfoOf(bakedArea, nearestRoad([pose!.position[0], pose!.position[2]]))
      if (candidate.lane) {
        const expected = measuredLane(info.halfWidth / 10, info.dir === 1, info.lanesForward, info.lanesBackward, candidate.lane)
        // The side is positive to the right of the way's direction, and the lane's offset is left-positive: they cancel.
        expect(near.side + expected.offset, `${candidate.id} is ${near.side.toFixed(2)} m across way ${candidate.way}`).toBeCloseTo(0, 1)
      } else expect(Math.abs(near.side), `${candidate.id} is not on the centreline`).toBeLessThan(0.01)
      // And findSpawn, with the same measured layout, places the same pose: the kerb station and the way name one point.
      const found = findSpawn(osm, proj, { way: candidate.way, at: candidate.along, lane: candidate.lane ?? undefined }, { halfWidth: info.halfWidth / 10, oneWay: info.dir === 1, lanesForward: info.lanesForward, lanesBackward: info.lanesBackward })
      expect(Math.hypot(pose!.position[0] - found.position[0], pose!.position[2] - found.position[2]), `${candidate.id} differs from findSpawn`).toBeLessThan(0.1)
      expect(angleBetween(pose!.heading, found.heading), `${candidate.id} faces a different way from findSpawn`).toBeLessThan((0.5 * Math.PI) / 180)
      expect(angleBetween(pose!.heading, headingOf(line)), `${candidate.id} does not face along way ${candidate.way}`).toBeLessThan((10 * Math.PI) / 180)
      expect(onRoad([pose!.position[0], pose!.position[2]]), `${candidate.id} is not on the baked road surface`).toBe(true)
      // And the sea is to the car's left, as it is at today's start.
      const [fx, fz] = forward(pose!.heading)
      const left: Point = [fz, -fx]
      let d = 0
      while (d <= 60 && landAt([pose!.position[0] + left[0] * d, pose!.position[2] + left[1] * d])) d += 1
      expect(d, `${candidate.id} has no sea within 60 m to its left`).toBeLessThanOrEqual(60)
    }
  })

  it('spreads them along the stretch, and keeps them in the lanes they name', () => {
    const poses = STARTS.map((candidate) => poseOf(bakedArea, candidate)!)
    const stations = STARTS.map((candidate) => candidate.kerb)
    for (let i = 1; i < stations.length; i++) expect(stations[i]! - stations[i - 1]!).toBeGreaterThanOrEqual(0)
    expect(stations[stations.length - 1]! - stations[0]!).toBeGreaterThan(1000)
    for (let i = 0; i < poses.length; i++) {
      for (let j = i + 1; j < poses.length; j++) {
        const [a, b] = [poses[i]!.position, poses[j]!.position]
        expect(Math.hypot(a[0] - b[0], a[2] - b[2]), `${STARTS[i]!.id} and ${STARTS[j]!.id}`).toBeGreaterThan(1)
      }
    }
  })
})

// --- the sea face, as baked ---
// The classic stretch's cross-section, read back from the committed tiles and area.json: every 25 m, from the seaward
// kerb out, the promenade, the wall, the revetment and where the land stops.
const BAKED = new URL('../../public/world/mumbai/', import.meta.url)
type Tri = [number, number, number][]

// A tile's triangles in world metres: meshopt compresses the positions into each node's own frame, so the node's world
// matrix is applied, as three's loader does when the world draws them.
function tileTriangles(document: Awaited<ReturnType<NodeIO['readBinary']>>): Record<string, Tri[]> {
  const out: Record<string, Tri[]> = {}
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh()
    if (!mesh) continue
    const m = node.getWorldMatrix()
    const toWorld = ([x, y, z]: number[]): number[] => [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ]
    const tris: Tri[] = []
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION')!
      const indices = primitive.getIndices()
      const count = indices ? indices.getCount() : position.getCount()
      for (let i = 0; i < count; i += 3) {
        const corners = [0, 1, 2].map((k) => {
          const v = indices ? indices.getScalar(i + k) : i + k
          return toWorld(position.getElement(v, []) as number[])
        })
        tris.push(corners as Tri)
      }
    }
    out[node.getName() || mesh.getName()] = [...(out[node.getName() || mesh.getName()] ?? []), ...tris]
  }
  return out
}

// The topmost surface of a mesh at a ground point, or null where it does not cover it.
function surfaceAt(tris: Tri[], x: number, z: number): number | null {
  let best: number | null = null
  for (const [a, b, c] of tris) {
    if (x < Math.min(a[0], b[0], c[0]) || x > Math.max(a[0], b[0], c[0]) || z < Math.min(a[2], b[2], c[2]) || z > Math.max(a[2], b[2], c[2])) continue
    const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
    if (Math.abs(det) < 1e-9) continue
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det
    if (l1 < -1e-9 || l2 < -1e-9 || 1 - l1 - l2 < -1e-9) continue
    const y = l1 * a[1] + l2 * b[1] + (1 - l1 - l2) * c[1]
    best = best === null ? y : Math.max(best, y)
  }
  return best
}

// A point `u` metres from the first of two lines towards the second, `width` apart.
const between = (a: Point, c: Point, u: number, width: number): Point => [a[0] + ((c[0] - a[0]) * u) / width, a[1] + ((c[1] - a[1]) * u) / width]

const distanceToSegment2d = (p: [number, number], a: [number, number], b: [number, number]): number => {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
}

// A point `s` metres along a line, and the line's direction there.
function along(line: Point[], s: number): { point: Point; dir: Point } {
  let walked = 0
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (s <= walked + length || i === line.length - 2) {
      const t = Math.min(1, (s - walked) / length)
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
    }
    walked += length
  }
  throw new Error(`no point ${s} m along a line ${line.length} points long`)
}

interface Section {
  s: number
  promenadeWidth: number
  wallHeight: number
  bandWidth: number
  bareGround: number
  outerEdge: number
  wallCollision: number
  landEnds: number
}

// The plan distance from a point to a triangle: 0 inside it, else the nearest of its three edges.
function planDistanceTo([x, z]: [number, number], t: Tri): number {
  const [a, b, c] = t
  const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
  if (Math.abs(det) > 1e-9) {
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det
    if (l1 >= 0 && l2 >= 0 && 1 - l1 - l2 >= 0) return 0
  }
  return Math.min(
    distanceToSegment2d([x, z], [a[0], a[2]], [b[0], b[2]]),
    distanceToSegment2d([x, z], [b[0], b[2]], [c[0], c[2]]),
    distanceToSegment2d([x, z], [c[0], c[2]], [a[0], a[2]]),
  )
}

// The tallest face within `within` metres in plan of a point: how far it stands, from its foot to its top. A cap or a
// top surface is no barrier by itself, so the measure is the face's height, not its top's.
function barrierAt(tris: Tri[], p: [number, number], within: number): number {
  let height = 0
  for (const t of tris) {
    if (planDistanceTo(p, t) > within) continue
    const ys = t.map(([, y]) => y)
    height = Math.max(height, Math.max(...ys) - Math.min(...ys))
  }
  return height
}

const WALL_FROM_KERB = PROMENADE_WIDTH + WALL_WIDTH

// The same lookup over a grid of 32 m cells, for walks of a few thousand samples along the barrier.
function barrierIndex(tris: Tri[]): (p: [number, number], within: number) => number {
  const CELL = 32
  const grid = new Map<string, Tri[]>()
  const key = (i: number, j: number) => `${i},${j}`
  for (const t of tris) {
    const [xs, zs] = [t.map((q) => q[0]), t.map((q) => q[2])]
    for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++) {
      for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j++) {
        const list = grid.get(key(i, j))
        if (list) list.push(t)
        else grid.set(key(i, j), [t])
      }
    }
  }
  return (p, within) => {
    let top = -Infinity
    for (let i = Math.floor((p[0] - within) / CELL); i <= Math.floor((p[0] + within) / CELL); i++) {
      for (let j = Math.floor((p[1] - within) / CELL); j <= Math.floor((p[1] + within) / CELL); j++) {
        for (const t of grid.get(key(i, j)) ?? []) {
          if (t.every(([, y]) => y < 0.05) || planDistanceTo(p, t) > within) continue
          for (const [, y] of t) if (y > top) top = y
        }
      }
    }
    return top
  }
}

describe('the sea face, as baked', () => {
  const file: Area = readPackedJson(fileURLToPath(new URL('area.json', BAKED)))
  const { kerb, wall, revetment } = file.seaface
  const stretch = kerb.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - kerb[i][0], b[1] - kerb[i][1]), 0)
  const sections: Section[] = []
  let face: ReturnType<typeof seaface>
  // The tiles the sea face runs through, each on its own (its GLB's meshes, its own .col), and all of them pooled.
  const meshes = new Map<string, Record<string, Tri[]>>()
  const cols = new Map<string, ReturnType<typeof decodeCollision>>()
  const pool: Record<string, Tri[]> = {}
  const wallCollision: Tri[] = []
  let onLand: (x: number, z: number) => boolean

  beforeAll(async () => {
    await MeshoptDecoder.ready
    face = seaface(seaChainOf(osm, proj), roads.kerbs, seaWall(osm, proj))
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    const xs = [...face.boundary[0], ...revetment].map((p) => p[0])
    const zs = [...face.boundary[0], ...revetment].map((p) => p[1])
    const names = file.tiles
      .filter(({ i, j }) => i * TILE <= Math.max(...xs) && (i + 1) * TILE >= Math.min(...xs) && j * TILE <= Math.max(...zs) && (j + 1) * TILE >= Math.min(...zs))
      .map(({ i, j }) => tileName(i, j))
    for (const name of names) {
      const document = await io.readBinary(new Uint8Array(readPacked(fileURLToPath(new URL(`tiles/${name}.glb`, BAKED)))))
      meshes.set(name, tileTriangles(document))
      for (const [mesh, tris] of Object.entries(meshes.get(name)!)) pool[mesh] = [...(pool[mesh] ?? []), ...tris]
      const col = decodeCollision(readPackedBuffer(fileURLToPath(new URL(`tiles/${name}.col`, BAKED))), `${name}.col`)
      cols.set(name, col)
      for (let t = 0; t < col.walls.length; t += 9) {
        wallCollision.push([0, 1, 2].map((v) => [col.walls[t + v * 3], col.walls[t + v * 3 + 1], col.walls[t + v * 3 + 2]] as [number, number, number]))
      }
    }
    const masks = new Map(file.tiles.map((t) => [tileName(t.i, t.j), decodeLand(t.land)]))
    onLand = (x, z) => {
      const [i, j] = [Math.floor(x / TILE), Math.floor(z / TILE)]
      const mask = masks.get(tileName(i, j))
      if (!mask) return false
      return mask[Math.floor((z - j * TILE) / 8) * 32 + Math.floor((x - i * TILE) / 8)] === 1
    }

    // Every 25 m, a section clear of the two ends, where the land closes round the revetment's end edge.
    const stations = Array.from({ length: Math.floor((stretch - 50) / 25) + 1 }, (_, k) => 25 + k * 25)
    for (const s of stations) {
      const { point, dir } = along(kerb, s)
      const seaward: Point = [-dir[1], dir[0]]
      const at = (d: number): Point => [point[0] + seaward[0] * d, point[1] + seaward[1] * d]
      let [promenadeWidth, bandWidth, bareGround] = [0, 0, 0]
      let wallTop = -Infinity
      for (let k = 0; k <= 24 * 10; k++) {
        const d = k / 10
        const [x, z] = at(d)
        const promenade = surfaceAt(pool.promenade ?? [], x, z)
        const wallSurface = surfaceAt(pool.wall ?? [], x, z)
        const revetmentSurface = surfaceAt(pool.revetment ?? [], x, z)
        const ground = surfaceAt(pool.ground ?? [], x, z)
        if (promenade !== null && Math.abs(promenade - PROMENADE_HEIGHT) < 0.05) promenadeWidth += 0.1
        if (wallSurface !== null && d < PROMENADE_WIDTH + WALL_WIDTH + 0.5) wallTop = Math.max(wallTop, wallSurface)
        if (revetmentSurface !== null && d > PROMENADE_WIDTH) bandWidth += 0.1
        if (d < PROMENADE_WIDTH + WALL_WIDTH && Math.max(promenade ?? -Infinity, wallSurface ?? -Infinity, ground ?? -Infinity) < 0.1) bareGround += 0.1
      }
      // The revetment's outer edge, and the wall's collision: from the tiles' own triangles.
      const outer = PROMENADE_WIDTH + WALL_WIDTH + REVETMENT_WIDTH
      const outerEdge = surfaceAt(pool.revetment ?? [], ...(at(outer - 0.1) as [number, number])) ?? NaN
      const wallPoint = at(PROMENADE_WIDTH)
      const collided = barrierAt(wallCollision, [wallPoint[0], wallPoint[1]], 0.5)
      // Where the land mask stops: the last metre out from the kerb that is still land.
      let landEnds = 0
      for (let d = 0; d <= 30; d += 0.5) {
        const [x, z] = at(d)
        if (onLand(x, z)) landEnds = d
      }
      sections.push({ s, promenadeWidth, wallHeight: wallTop - PROMENADE_HEIGHT, bandWidth, bareGround, outerEdge, wallCollision: collided, landEnds })
    }
  }, 600_000)

  it('runs the classic stretch from Nariman Point to the reclamation, about 1.5 km', () => {
    expect(stretch).toBeGreaterThan(1500)
    expect(stretch).toBeLessThan(1600)
    expect(kerb.length).toBeGreaterThan(20)
    expect(wall).toHaveLength(kerb.length)
    expect(revetment).toHaveLength(kerb.length)
    // The lines the world will use to place checkpoint 2's tetrapods are simple ones.
    for (const line of [kerb, wall, revetment]) expect(isSimpleLine(line as Point[])).toBe(true)
    expect(sections.length).toBeGreaterThanOrEqual(60)
  })

  it('cross-sections every 25 m: promenade 7-9 m, wall 0.66-0.78 m, band 10 m or more, no bare flat ground over 2 m', () => {
    for (const section of sections) {
      expect(section.promenadeWidth, `promenade at ${section.s} m`).toBeGreaterThanOrEqual(7)
      expect(section.promenadeWidth, `promenade at ${section.s} m`).toBeLessThanOrEqual(9)
      // The wall's face is 0.72 m above the promenade (round 1's 0.6 lifted 20%): the cap has a band of its own now.
      expect(section.wallHeight, `wall at ${section.s} m`).toBeGreaterThanOrEqual(0.66)
      expect(section.wallHeight, `wall at ${section.s} m`).toBeLessThanOrEqual(0.78)
      expect(section.bandWidth, `band at ${section.s} m`).toBeGreaterThanOrEqual(10)
      expect(section.bareGround, `bare ground at ${section.s} m`).toBeLessThanOrEqual(2)
    }
    const mean = (pick: (s: Section) => number) => sections.reduce((sum, s) => sum + pick(s), 0) / sections.length
    console.log(
      `sea face: promenade ${mean((s) => s.promenadeWidth).toFixed(2)} m, wall ${(mean((s) => s.wallHeight)).toFixed(2)} m, band ${mean((s) => s.bandWidth).toFixed(2)} m, bare ground ${mean((s) => s.bareGround).toFixed(2)} m, ${sections.length} sections`,
    )
  })

  it("puts the revetment's outer edge below the water, and stands the wall in the collision", () => {
    for (const section of sections) {
      expect(section.outerEdge, `revetment edge at ${section.s} m`).toBeLessThan(WATER_LEVEL)
      expect(section.wallCollision, `wall collider at ${section.s} m`).toBeGreaterThan(WALL_TOP - 0.2)
    }
  })

  it('ends the land at the wall, within one 8 m cell', () => {
    for (const section of sections) {
      const wallD = PROMENADE_WIDTH + WALL_WIDTH
      expect(section.landEnds, `land at ${section.s} m`).toBeGreaterThanOrEqual(wallD - 8)
      expect(section.landEnds, `land at ${section.s} m`).toBeLessThanOrEqual(wallD + 8)
    }
  })

  it('leaves no gap over 0.5 m in the barrier, from the old sea wall north of the stretch round both ends to its south', () => {
    // The barrier's plan path: the old sea wall's end at the north coast, both returns, the wall's collision face and the
    // 0.6 m ends that join it to the wall's seaward line, and the old sea wall's end at the south.
    const path = face.barrier
    expect(path.length).toBeGreaterThan(40)
    const render = [...(pool.wall ?? []), ...(pool.seawall ?? [])]
    const collided = barrierIndex(wallCollision)
    const drawn = barrierIndex(render)
    let checked = 0
    for (let i = 0; i + 1 < path.length; i++) {
      const [a, b] = [path[i], path[i + 1]]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      for (let k = 0; k <= Math.ceil(length / 0.25); k++) {
        const t = length ? k / Math.ceil(length / 0.25) : 0
        const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        expect(collided(p, 0.5), `the collision ${a[0].toFixed(1)}, ${a[1].toFixed(1)} → ${b[0].toFixed(1)}, ${b[1].toFixed(1)} at ${(t * length).toFixed(2)} m`).toBeGreaterThan(0.5)
        expect(drawn(p, 0.5), `the render at ${p[0].toFixed(1)}, ${p[1].toFixed(1)}`).toBeGreaterThan(0.5)
        checked++
      }
    }
    console.log(`barrier: ${checked} points along ${path.length} steps, the longest gap under 0.5 m`)
  }, 120_000)

  it('gives each tile the whole of the wall inside its own square, in its own .col alone', () => {
    // A tile's share: the part of the wall's collision line inside its square, 0.5 m clear of the edges so no sample
    // depends on the neighbour. Its own file must hold the barrier along all of it.
    const inner = face.inner
    let shares = 0
    for (const [name, col] of cols) {
      const [i, j] = name.split('_').map(Number) as [number, number]
      const [w, e, s, n] = [i * TILE + 0.5, (i + 1) * TILE - 0.5, j * TILE + 0.5, (j + 1) * TILE - 0.5]
      const walls: Tri[] = []
      for (let t = 0; t < col.walls.length; t += 9) walls.push([0, 1, 2].map((v) => [col.walls[t + v * 3], col.walls[t + v * 3 + 1], col.walls[t + v * 3 + 2]] as [number, number, number]))
      const kerbs: Tri[] = []
      for (let t = 0; t < col.kerbs.length; t += 9) kerbs.push([0, 1, 2].map((v) => [col.kerbs[t + v * 3], col.kerbs[t + v * 3 + 1], col.kerbs[t + v * 3 + 2]] as [number, number, number]))
      let share = 0
      for (let k = 0; k + 1 < inner.length; k++) {
        const [a, b] = [inner[k], inner[k + 1]]
        const length = Math.hypot(b[0] - a[0], b[1] - a[1])
        // From 0.25 m along, so no sample sits on a cross-section's own edge.
        for (let step = 1; step * 0.25 <= length; step++) {
          const t = Math.min(1, (step * 0.25) / length)
          const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
          if (p[0] < w || p[0] > e || p[1] < s || p[1] > n) continue
          share++
          expect(barrierAt(walls, p, 0.5), `tile ${name} at ${p[0].toFixed(1)}, ${p[1].toFixed(1)}`).toBeGreaterThan(WALL_TOP - 0.2)
          // The promenade's own floor is here too, in this tile's own kerbs: its top, not the ground underneath it.
          const [pa, pb] = [between(face.lines.kerb[k], face.lines.wall[k], 4, WALL_FROM_KERB), between(face.lines.kerb[k + 1], face.lines.wall[k + 1], 4, WALL_FROM_KERB)]
          const promenade: [number, number] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t]
          if (promenade[0] < w || promenade[0] > e || promenade[1] < s || promenade[1] > n) continue
          expect(surfaceAt(kerbs, promenade[0], promenade[1]), `tile ${name}'s promenade at ${promenade[0].toFixed(1)}, ${promenade[1].toFixed(1)}`).toBeCloseTo(PROMENADE_HEIGHT, 1)
        }
      }
      if (share) shares++
    }
    // Every tile the wall runs through has some of it, and the shares add up to the whole stretch.
    expect(shares).toBeGreaterThanOrEqual(6)
    console.log(`the wall's own collision covers its share in ${shares} tiles`)
  })

  it('leaves no pavement or old sea wall over the promenade or the wall, and no ground under the revetment', () => {
    // Sampled in the sea face's own frame: between the kerb and the wall (the promenade and the wall), and between the
    // wall and the revetment's edge, every point of every strip, not just the ones clear of a bend.
    const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    let checked = 0
    for (let i = 0; i + 1 < face.lines.kerb.length; i++) {
      for (const t of [0.1, 0.5, 0.9]) {
        for (const u of [0.5, 2, 4, 6, 7.5, 8.1, 8.5]) {
          const q = lerp(between(face.lines.kerb[i], face.lines.wall[i], u, WALL_FROM_KERB), between(face.lines.kerb[i + 1], face.lines.wall[i + 1], u, WALL_FROM_KERB), t)
          expect(surfaceAt(pool.pavement ?? [], q[0], q[1]), `a pavement over the promenade at step ${i}, ${u} m out`).toBeNull()
          expect(surfaceAt(pool.seawall ?? [], q[0], q[1]), `the old sea wall at step ${i}, ${u} m out`).toBeNull()
        }
        // The ground ends at the wall: nothing of it under the revetment, the end cross-sections included.
        for (const u of [0.3, 3, 6, 9, 11.5]) {
          const q = lerp(between(face.lines.wall[i], face.lines.revetment[i], u, REVETMENT_WIDTH), between(face.lines.wall[i + 1], face.lines.revetment[i + 1], u, REVETMENT_WIDTH), t)
          expect(surfaceAt(pool.ground ?? [], q[0], q[1]), `ground under the revetment at step ${i}, ${u} m out`).toBeNull()
        }
        checked++
      }
    }
    expect(checked).toBeGreaterThan(100)
  })

  it('keeps pavement just outside both ends of the stretch, the 21.6 m at the south end included', () => {
    // The seaward kerb runs on past the stretch at both ends, and the pavements along it must too: the south end's
    // connection to Nariman Point was being cut away with the stretch's own kerb.
    const { source } = seawardKerb(seaChainOf(osm, proj), roads.kerbs)
    const hi = Math.max(source.from, source.to)
    // The south end's kept kerb, and the pavement 1.5 m seaward of it: the strip the old cut dropped.
    const [a, b] = [source.line[hi], source.line[hi + 1]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const seaward: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
    for (const t of [0.25, 0.5, 0.75]) {
      const [x, z] = [a[0] + (b[0] - a[0]) * t + seaward[0] * 1.5, a[1] + (b[1] - a[1]) * t + seaward[1] * 1.5]
      expect(surfaceAt(pool.pavement ?? [], x, z), `the pavement outside the south end, ${(t * length).toFixed(1)} m along`).toBeCloseTo(PAVEMENT_HEIGHT, 1)
    }
    // Both ends: pavement stands just beyond each end of the stretch (the north end's junction cuts its strip into
    // pieces, so it is measured as an area rather than a line).
    const ends = [face.lines.kerb[0], face.lines.kerb[face.lines.kerb.length - 1]]
    const area = [0, 0]
    for (const t of pool.pavement ?? []) {
      if (t.every(([, y]) => Math.abs(y - PAVEMENT_HEIGHT) > 0.05)) continue
      const [cx, cz] = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3]
      const plan = Math.abs((t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[2][0] - t[0][0]) * (t[1][2] - t[0][2])) / 2
      ends.forEach((e, k) => {
        if (Math.hypot(cx - e[0], cz - e[1]) < 25) area[k] += plan
      })
    }
    console.log(`pavement within 25 m of the stretch's ends: ${area.map((a2) => a2.toFixed(0)).join(' and ')} m²`)
    for (const [k, a2] of area.entries()) expect(a2, `the pavement at the ${k ? 'south' : 'north'} end`).toBeGreaterThan(5)
  })
})
