// Where the car starts (R10, M2 §N1): on Marine Drive's northbound, sea-side carriageway, near its southern end,
// facing north along it with Back Bay on its left.
//
// The rule is on the way: START_WAY is the sea-side carriageway at the south end of Marine Drive. The car starts
// SPAWN_IN metres along it from its first node, in the way's own direction, and faces along the way there (so the
// whole car is on the carriageway, clear of the junction at its southern end). Its body is at rest height, above the
// ground. Nothing is hard-coded in metres: the way's nodes are projected onto the area's tangent plane (project.ts)
// and the point is walked out along them.

import type { Osm, OsmWay } from './osm.ts'
import type { Point } from './polygon.ts'
import type { Projection } from './project.ts'

export const REST_HEIGHT = 0.5 // m: the car's body above the ground at rest
export const SPAWN_IN = 25 // m along the way from its first node
export const START_WAY = 22846055 // OSM way: Marine Drive's sea-side carriageway at its southern end

export interface Spawn {
  way: number
  length: number // m
  position: [x: number, y: number, z: number]
  heading: number // radians about +y, anticlockwise seen from above; 0 faces north (-z), see src/world/format.ts
}

export function findSpawn(osm: Osm, proj: Projection): Spawn {
  const way: OsmWay | undefined = osm.ways.find((w) => w.id === START_WAY)
  if (!way) throw new Error(`way ${START_WAY}, Marine Drive's sea-side carriageway, is not in the snapshot`)
  if (way.nodes.length < 2) throw new Error(`way ${START_WAY} has no line to start on`)

  const line: Point[] = way.nodes.map((id) => {
    const node = osm.nodes.get(id)
    if (!node) throw new Error(`way ${START_WAY} has node ${id}, which is not in the snapshot`)
    return proj.toLocal(node.lat, node.lon)
  })
  const total = line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0)
  if (total < SPAWN_IN) throw new Error(`way ${START_WAY} is only ${total.toFixed(1)} m long: too short to start ${SPAWN_IN} m along it`)

  let left = SPAWN_IN
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length === 0) continue
    const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    if (left <= length) {
      return { way: START_WAY, length: total, position: [a[0] + dx * left, REST_HEIGHT, a[1] + dz * left], heading: Math.atan2(-dx, -dz) }
    }
    left -= length
  }
  throw new Error(`way ${START_WAY} has no length to start on`)
}
