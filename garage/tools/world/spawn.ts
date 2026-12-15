// Where the car starts (R10, M2 §N1): on Marine Drive's northbound, sea-side carriageway, near its southern end,
// facing north along it with Back Bay on its left.
//
// The rule is on the way: a start is a way, a distance along it and a lane (M3 S2). The default is S2's chosen opening
// view: the sea-side carriageway's outer lane in the middle of the bay, facing along the road there. Its body is at rest
// height, above the ground. Nothing is hard-coded in metres: the way's nodes are projected onto the area's tangent plane
// (project.ts) and the point is walked out along them.
//
// A lane is the inner or the outer lane of the way's carriageway (src/world/lane.ts): the outer one by the left (sea-side)
// kerb, the inner one by the median, offset to the LEFT of the way's centreline. The offset comes from the traffic's own
// lane layout: on a MEASURED carriageway (area.json's `roadInfo.halfWidth`) it draws the lanes in to fit and drops lanes
// when the carriageway is too narrow, so the start and the traffic drive the same lanes. Until that measurement is known
// (and in a bare test), the way's own lane count and width stand in.

import type { Osm, OsmWay } from './osm.ts'
import type { Point } from './polygon.ts'
import type { Projection } from './project.ts'
import { laneOffset, laneWidth, measuredLane, type LaneChoice } from '../../src/world/lane.ts'

export type { LaneChoice } from '../../src/world/lane.ts'
export { laneOffset, LANE_WIDTH } from '../../src/world/lane.ts'

export const REST_HEIGHT = 0.5 // m: the car's body above the ground at rest
export const SPAWN_IN = 25 // m along the way from its first node (today's start, kept as S2's `a-today` candidate)
export const START_WAY = 1136639105 // OSM way: Marine Drive's sea-side carriageway in the middle of the bay
export const START_AT = 201 // m along START_WAY: S2's c-outer, the chosen opening view

/** A start: a way, how far along it from its first node, and (with `lane`) which lane of a one-way carriageway. */
export interface StartSpot {
  way: number
  at: number // m along the way from its first node
  lane?: LaneChoice // absent: the way's centreline, as the drive has always started
}

/** S2's chosen start: c-outer, 201 m along way 1136639105, in the lane by the sea-side kerb. */
export const DEFAULT_START: StartSpot = { way: START_WAY, at: START_AT, lane: 'outer' }

export interface Spawn {
  way: number
  length: number // m
  position: [x: number, y: number, z: number]
  heading: number // radians about +y, anticlockwise seen from above; 0 faces north (-z), see src/world/format.ts
  /** How far (m) left of the way's centreline the car stands: 0 on the centreline, positive in a lane. */
  offset: number
}

/** The way's carriageway as a driver reads it: its `lanes` (at least one) and its `width` (kerb to kerb, m; 0 if the
 *  snapshot doesn't say), from which lane.ts gives a lane's width and offset. */
export function carriagewayOf(way: OsmWay): { lanes: number; width: number } {
  const lanes = Number.parseInt(way.tags.lanes ?? '', 10)
  const width = Number.parseFloat(way.tags.width ?? '')
  return { lanes: Number.isFinite(lanes) && lanes > 0 ? lanes : 1, width: Number.isFinite(width) && width > 0 ? width : 0 }
}

/** The width (m) of one lane of the way: its `width` tag split between its `lanes` (lane.ts), LANE_WIDTH when unknown. */
export function wayLaneWidth(way: OsmWay): number {
  const { lanes, width } = carriagewayOf(way)
  return laneWidth(lanes, width)
}

/** A road's measured carriageway (area.json's `roadInfo`), which the traffic's lane layout needs. */
export interface RoadMeasure {
  halfWidth: number // m from the road's centreline to the kerb
  oneWay?: boolean
  lanesForward?: number
  lanesBackward?: number
}

export function findSpawn(osm: Osm, proj: Projection, start: StartSpot = DEFAULT_START, road?: RoadMeasure): Spawn {
  const { way: wayId, at: along, lane } = start
  const way: OsmWay | undefined = osm.ways.find((w) => w.id === wayId)
  if (!way) throw new Error(`way ${wayId}, Marine Drive's sea-side carriageway, is not in the snapshot`)
  if (way.nodes.length < 2) throw new Error(`way ${wayId} has no line to start on`)

  const line: Point[] = way.nodes.map((id) => {
    const node = osm.nodes.get(id)
    if (!node) throw new Error(`way ${wayId} has node ${id}, which is not in the snapshot`)
    return proj.toLocal(node.lat, node.lon)
  })
  const total = line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0)
  if (total < along) throw new Error(`way ${wayId} is only ${total.toFixed(1)} m long: too short to start ${along} m along it`)

  // A lane's centre, to the left of the way's centreline (the way runs in the direction of travel, the sea on its left).
  // On a measured road this is the traffic's own layout; otherwise the way's lane count and width stand in.
  const { lanes, width } = carriagewayOf(way)
  const offset = lane
    ? road
      ? measuredLane(road.halfWidth, road.oneWay ?? true, road.lanesForward ?? lanes, road.lanesBackward ?? 0, lane, laneWidth(lanes, width)).offset
      : laneOffset(lanes, lane, width)
    : 0

  let left = along
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length === 0) continue
    const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    if (left <= length) {
      return {
        way: wayId,
        length: total,
        position: [a[0] + dx * left + dz * offset, REST_HEIGHT, a[1] + dz * left - dx * offset],
        heading: Math.atan2(-dx, -dz),
        offset,
      }
    }
    left -= length
  }
  throw new Error(`way ${wayId} has no length to start on`)
}
