// Where the car starts (R10): on a quiet side street off Marine Drive, facing it.
//
// The road is the first `highway=service` way north of a latitude (the bake gives Churchgate's railway stop) that
// meets Marine Drive, sharing a node with a way named "Marine Drive", and is open to the public: no `access` of
// private, customers or no. Every Marine Drive way in the snapshot carries that name; its other names (alt_name,
// name_1 "Netaji Subhash Chandra Bose Rd") are on the same ways, and no `official_name` is set. "First" is by the
// latitude where the road meets Marine Drive, its southernmost meeting if it has two.
//
// The car starts at the road's far end from Marine Drive: the point of it farthest from Marine Drive's centreline.
// That is the end of a road that leaves Marine Drive, and the far corner of one that leaves it and comes back (like
// way 1574928442, in front of the buildings at Churchgate, today's pick). It faces along the road the shorter way
// back to Marine Drive, SPAWN_IN metres along it, so the whole car is on the road and none of it over the kerb at a
// dead end, and its body is at rest height, above the ground.

import type { Osm, OsmWay } from './osm.ts'
import { distanceToSegment, type Point } from './polygon.ts'
import type { Projection } from './project.ts'

export const REST_HEIGHT = 0.5 // m: the car's body above the ground at rest
export const SPAWN_IN = 4 // m along the road from its far end: more than half the car's 4.49 m

const NOT_PUBLIC = new Set(['private', 'customers', 'no'])

export interface Spawn {
  way: number
  length: number // m
  position: [x: number, y: number, z: number]
  heading: number // radians about +y, anticlockwise seen from above; 0 faces north (-z), see src/world/format.ts
}

export function findSpawn(osm: Osm, proj: Projection, south: number): Spawn {
  const marineDrive = osm.ways.filter((way) => way.tags.highway !== undefined && way.tags.name === 'Marine Drive')
  const onMarineDrive = new Set(marineDrive.flatMap((way) => way.nodes))
  const lat = (id: number) => osm.nodes.get(id)!.lat
  const whole = (way: OsmWay) => way.nodes.every((id) => osm.nodes.has(id))

  const candidates = osm.ways
    .filter((way) => way.tags.highway === 'service' && !NOT_PUBLIC.has(way.tags.access) && whole(way))
    .map((way) => ({ way, meets: way.nodes.flatMap((id, k) => (onMarineDrive.has(id) ? [k] : [])) }))
    .filter(({ meets }) => meets.length > 0)
    .map((c) => ({ ...c, at: Math.min(...c.meets.map((k) => lat(c.way.nodes[k]))) }))
    .filter(({ at }) => at > south)
    .sort((a, b) => a.at - b.at || a.way.id - b.way.id)
  if (!candidates.length) throw new Error(`no public service road meets Marine Drive north of latitude ${south}`)
  const { way, meets } = candidates[0]

  const local = (id: number) => proj.toLocal(osm.nodes.get(id)!.lat, osm.nodes.get(id)!.lon)
  const segments = marineDrive.flatMap((road) => {
    const line = road.nodes.filter((id) => osm.nodes.has(id)).map(local)
    return line.slice(1).map((b, i): [Point, Point] => [line[i], b])
  })
  const fromMarineDrive = (p: Point) => Math.min(...segments.map(([a, b]) => distanceToSegment(p, a, b)))

  const line = way.nodes.map(local)
  const along = [0]
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  const distances = line.map(fromMarineDrive)
  const far = distances.indexOf(Math.max(...distances))
  const back = meets.reduce((best, k) => (Math.abs(along[k] - along[far]) < Math.abs(along[best] - along[far]) ? k : best))
  const path = back < far ? line.slice(back, far + 1).reverse() : line.slice(far, back + 1)

  // SPAWN_IN metres along the path, or halfway along a shorter one.
  let left = Math.min(SPAWN_IN, Math.abs(along[back] - along[far]) / 2)
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [path[i], path[i + 1]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length === 0) continue
    const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    if (left <= length || i + 2 === path.length) {
      return { way: way.id, length: along[along.length - 1], position: [a[0] + dx * left, REST_HEIGHT, a[1] + dz * left], heading: Math.atan2(-dx, -dz) }
    }
    left -= length
  }
  throw new Error(`way ${way.id} has no length to start on`)
}
