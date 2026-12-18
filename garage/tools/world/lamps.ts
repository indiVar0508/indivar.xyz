// Street lamps for the drive world, in local metres (x east, z = -north). The snapshot maps only one lamp, so the
// rest are generated along the roads' kerbs (roads.ts: each kerb is a polyline with the road on its LEFT, seen from
// above facing along it). A lamp stands 0.6 m to a kerb's right, on the pavement, with its arm over the road: its
// yaw is the heading of `forward(yaw)` (src/world/format.ts) that points back at the kerb.
//
// Kinds (§N1):
//   0  Marine Drive's necklace: the sea-side kerb of the sea-side carriageway, every 25 m.
//   1  Marine Drive's median: the sea-side carriageway's other kerb, the one facing the second carriageway, every 35 m.
//   2  a major road's kerb (primary, secondary, tertiary and their links), every 35 m.
//   3  any other road's kerb, every 45 m.
//
// Which kerb of the sea-side carriageway is the sea-side one: its ways run in the direction of travel, and the sea is
// on their left, so the kerb beside the sea runs against the way (the road is still on that kerb's left). The set of
// ways below is Marine Drive's sea-side carriageway in this snapshot (osm-facts §3); the inland carriageway's lamps
// are ordinary major-road lamps.
//
// Lamps inside a building, on a road surface or in the sea are dropped, and then they are thinned so no two are
// closer than 12 m, the lamp of the lower kind winning. The snapshot's one `highway=street_lamp` node is added as a
// major-road lamp, its arm in the direction of its `light:direction` tag.

import type { Lamp } from '../../src/world/format.ts'

export type { Lamp } from '../../src/world/format.ts'
import type { Osm } from './osm.ts'
import { contains, coverage, distanceToSegment, type Point, type Polygon } from './polygon.ts'
import type { Projection } from './project.ts'
import type { Roads } from './roads.ts'

// Marine Drive's sea-side (north- and west-bound) carriageway in the snapshot: the sea is on the LEFT of travel.
export const SEA_SIDE_WAYS: ReadonlySet<number> = new Set([
  22846055, 1136622918, 1136629034, 1136639104, 1136639105, 1138675557, 1190354053, 1422597186, 1444852905, 1444852906,
  1444852909, 1444852910, 1444852911, 1453296553, 1503296248, 1558097378, 1558097379,
])

export const LAMP_OFFSET = 0.6 // m from the kerb to the lamp, on the pavement
export const LAMP_SPACING = [25, 35, 35, 45] as const // m between lamps, by kind
const CLOSEST = 12 // m: no two lamps are closer than this
const WALK = 1 // m between samples along a kerb
const STEADY = 5 // m a change of kind must last before it counts (junctions make the nearest road flicker)
const CELL = 32 // m: the grid the road edges are indexed on

export function streetLamps(osm: Osm, proj: Projection, roads: Roads, buildings: Polygon[], land: Polygon[]): Lamp[] {
  const onRoad = coverage(roads.surfaces)
  const onLand = coverage(land)
  const nearest = nearestEdge(roads)
  const edges = roads.graph.edges
  const inBuilding = coveredBy(buildings)

  const lamps: Lamp[] = []
  // The snapshot's own lamps first, so a generated one within 12 m of one gives way to it.
  for (const node of osm.nodes.values()) {
    if (node.tags.highway !== 'street_lamp') continue
    const [x, z] = proj.toLocal(node.lat, node.lon)
    const bearing = Number.parseFloat(node.tags['light:direction'] ?? '')
    const yaw = Number.isFinite(bearing) ? -bearing * (Math.PI / 180) : 0
    lamps.push({ x: round(x), z: round(z), yaw: round(wrap(yaw)), kind: 2 })
  }

  for (const kerb of roads.kerbs) {
    // Walk the kerb; place a lamp at the start of each steady stretch and then every LAMP_SPACING metres.
    let kind = -1
    let placed = -Infinity
    let pending = -1
    let pendingSince = 0
    let walked = 0
    for (let i = 0; i + 1 < kerb.length; i++) {
      const [a, b] = [kerb[i], kerb[i + 1]]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length === 0) continue
      const dir: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
      for (let t = 0; t < length; t += WALK) {
        const p: Point = [a[0] + dir[0] * t, a[1] + dir[1] * t]
        const at = walked + t
        const k = kindAt(p, dir, nearest, edges)
        if (k !== kind) {
          if (k !== pending) {
            pending = k
            pendingSince = at
          } else if (at - pendingSince >= STEADY) {
            kind = k
            pending = -1
            lamps.push(lampAt(p, dir, kind))
            placed = at
          }
        } else {
          pending = -1
          if (at - placed >= LAMP_SPACING[kind]) {
            lamps.push(lampAt(p, dir, kind))
            placed = at
          }
        }
      }
      walked += length
    }
  }

  // Drop the lamps that would stand in a building, on a road or in the sea.
  const kept = lamps.filter((lamp) => {
    const p: Point = [lamp.x, lamp.z]
    return onLand(p) && !onRoad(p) && !inBuilding(p)
  })
  return thin(kept)
}

// The kind of lamp a kerb carries at a point, from the road edge nearest it.
function kindAt(
  p: Point,
  dir: Point,
  nearest: (p: Point) => { edge: number; along: Point } | null,
  edges: Roads['graph']['edges'],
): number {
  const near = nearest(p)
  if (!near) return 3
  return kindOf(edges[near.edge], dot(dir, near.along))
}

function kindOf(edge: Roads['graph']['edges'][number], travel: number): number {
  if (edge.name === 'Marine Drive' && SEA_SIDE_WAYS.has(edge.way)) return travel < 0 ? 0 : 1
  return /^(primary|secondary|tertiary)(_link)?$/.test(edge.highway) ? 2 : 3
}

// The lamp's place, 0.6 m to the kerb's right (the road is on its left), its arm pointing back at the kerb.
function lampAt(p: Point, dir: Point, kind: number): Lamp {
  const [x, z] = [p[0] - dir[1] * LAMP_OFFSET, p[1] + dir[0] * LAMP_OFFSET]
  return { x: round(x), z: round(z), yaw: round(Math.atan2(-dir[1], dir[0])), kind }
}

// Indexes the road edges' segments on a grid, to find the edge nearest a kerb point and the direction it runs there.
function nearestEdge(roads: Roads): (p: Point) => { edge: number; along: Point } | null {
  const cells = new Map<string, number[]>()
  const segments: { a: Point; b: Point; edge: number }[] = []
  roads.graph.edges.forEach((edge, e) => {
    for (let i = 0; i + 1 < edge.points.length; i++) {
      const [a, b] = [edge.points[i], edge.points[i + 1]]
      const s = segments.push({ a, b, edge: e }) - 1
      for (let gx = Math.floor(Math.min(a[0], b[0]) / CELL); gx <= Math.floor(Math.max(a[0], b[0]) / CELL); gx++) {
        for (let gz = Math.floor(Math.min(a[1], b[1]) / CELL); gz <= Math.floor(Math.max(a[1], b[1]) / CELL); gz++) {
          const key = `${gx},${gz}`
          const list = cells.get(key)
          if (list) list.push(s)
          else cells.set(key, [s])
        }
      }
    }
  })

  const near = (p: Point) => {
    const [gx, gz] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)]
    let best = Infinity
    let found: number | null = null
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const s of cells.get(`${gx + dx},${gz + dz}`) ?? []) {
          const d = distanceToSegment(p, segments[s].a, segments[s].b)
          if (d < best) {
            best = d
            found = s
          }
        }
      }
    }
    if (found === null) {
      segments.forEach((s, i) => {
        const d = distanceToSegment(p, s.a, s.b)
        if (d < best) {
          best = d
          found = i
        }
      })
    }
    return found
  }

  return (p) => {
    const s = near(p)
    if (s === null) return null
    const { a, b, edge } = segments[s]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return { edge, along: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
  }
}

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1]

function coveredBy(rings: Polygon[]): (p: Point) => boolean {
  const boxes = rings.map((ring) => {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
  })
  return (p) =>
    rings.some((ring, i) => {
      const [x0, z0, x1, z1] = boxes[i]
      return p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1 && contains(ring, p)
    })
}

// Keep the lower kind where two lamps are too close: kind by kind, a lamp stays if no kept one is within 12 m.
function thin(lamps: Lamp[]): Lamp[] {
  const kept: Lamp[] = []
  const cells = new Map<string, Lamp[]>()
  for (const lamp of [...lamps].sort((a, b) => a.kind - b.kind)) {
    const [gx, gz] = [Math.floor(lamp.x / CLOSEST), Math.floor(lamp.z / CLOSEST)]
    let room = true
    for (let dx = -1; dx <= 1 && room; dx++) {
      for (let dz = -1; dz <= 1 && room; dz++) {
        for (const other of cells.get(`${gx + dx},${gz + dz}`) ?? []) {
          if (Math.hypot(lamp.x - other.x, lamp.z - other.z) < CLOSEST) {
            room = false
            break
          }
        }
      }
    }
    if (!room) continue
    kept.push(lamp)
    const key = `${gx},${gz}`
    const list = cells.get(key)
    if (list) list.push(lamp)
    else cells.set(key, [lamp])
  }
  return kept
}

const round = (v: number) => Math.round(v * 100) / 100
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
