// Marine Drive's roads: surfaces, markings, kerbs and a road graph, in local metres (x east, z = -north).
//
// The surfaces and markings come from osm2streets (osm2streets-js 0.1.4, Apache-2.0, run as WASM in Node at bake
// time only), which trims each road where it meets others and fills the junctions with polygons. It gets only the
// drivable ways. Tunnels are left out (Task 6 walls off their portals). So is a way below ground (layer < 0) or
// covered, the whole of it, when any of it runs under a building footprint, since the car can't drive through the
// building's walls (R15b); a way like that under no building is an ordinary street. The footprints come from the
// bake (buildings.ts's, before the roads clear any), so this file needs nothing of buildings. Footways, paths and
// railways are left out too, so they make no junctions on the roads. Sidewalk tags are dropped, so a road's polygon
// is its carriageway alone; pavements are built along the kerbs later. Its output is cut to the area: roads end at
// its edge.
//
// The graph is ours, from the same ways, so its centrelines are exactly OSM's. It keeps only the edges that lie on
// the surfaces, because osm2streets leaves some ways out by itself: driveways, customers-only service roads,
// dead-end service roads under 30 m, and anything cut off from the main network. A road without a surface has no
// place in the graph (the reset key snaps the car onto it).
//
// osm2streets 0.1.4 picks the driving side from the country at the area's south-west corner. Here that corner is
// the Arabian Sea, which no country claims, so it would lay the lanes out for driving on the right; India drives on
// the left. So the area is shifted one degree of longitude east (LON_SHIFT) for osm2streets alone: it then geocodes
// to India, its lane arrows and stop lines face the right way, and its answers are shifted back. Only the centre
// lines and lane separators are kept as markings. Its widths are in a spherical Earth's metres, so they come out up
// to 0.5% off in ours (6 m measures 5.97 to 6.01 m).
//
// Every polygon is an outer ring, simple and counter-clockwise seen from above (see polygon.ts).

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync, JsStreetNetwork } from 'osm2streets-js/osm2streets_js.js'
import { ROAD_CLASSES } from '../../src/world/format.ts'
import { clipLine, clipRing, type Vertex } from './clip.ts'
import type { Osm, Tags } from './osm.ts'
import { coverage, joinPolylines, lengthInside, untangle, type Point, type Polygon, type Polyline } from './polygon.ts'
import { AREA, type Area, type Projection } from './project.ts'

export type { Point, Polygon, Polyline }

export interface RoadEdge {
  from: number
  to: number
  way: number // the OSM way it came from (some ways are split into pieces with negative ids)
  parent: number // the OSM way's own id, even when the edge is a split piece (tools/world/roadFrame.ts stations along it)
  highway: string
  name?: string
  lanes: number
  oneway: boolean // if so, points run in the direction of travel
  dir: 0 | 1 // 1 one-way along the points, 0 two-way
  lanesForward: number
  lanesBackward: number
  cls: number // the index in ROAD_CLASSES
  points: Point[]
}

// A marking is a thin polygon along a lane boundary; osm2streets names its type, which survives the clip.
export interface Marking {
  type: string // "center line" between the two directions, or "lane separator" between same-direction lanes
  ring: Polygon
}

export interface Roads {
  surfaces: Polygon[]
  markings: Marking[]
  kerbs: Polyline[] // each with the road on its left (seen from above, facing along it)
  graph: { nodes: Point[]; edges: RoadEdge[] }
  drivingSide: string // as osm2streets read it ("Left" for India)
}

export const DRIVABLE = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
])
const MARKINGS = new Set(['center line', 'lane separator'])
const KERB_STEP = 0.5 // metres: kerbs are found along each polygon edge at this spacing
const PROBE = 0.05 // metres: how far outside an edge we look for more road

const UNDER = 0.01 // metres of a road inside a building footprint that put it under the building

// osm2streets decides the driving side by geocoding the area's south-west corner. That corner is the Arabian Sea,
// which no country claims, so it falls back to driving on the right. Shift every longitude east by this much for
// osm2streets only, and shift its answers back: the area then geocodes to India and the lanes are laid out for
// driving on the left. The shift is exactly one degree of longitude, so it changes nothing but the geocode.
const LON_SHIFT = 1

const isDrivable = (tags: Tags) =>
  DRIVABLE.has(tags.highway) && (tags.tunnel === undefined || tags.tunnel === 'no') && tags.area !== 'yes'
const isHidden = (tags: Tags) => Number(tags.layer) < 0 || tags.covered === 'yes'

export function buildRoads(osm: Osm, proj: Projection, area: Area = AREA, buildings: Polygon[] = []): Roads {
  const under = underAny(buildings)
  const line = (way: Way) => way.nodes.flatMap((id) => osm.nodes.get(id) ?? []).map((n) => proj.toLocal(n.lat, n.lon))
  const ways = drivableWays(osm, (way) => isHidden(way.tags) && under(line(way)))
  const { plain, markings: markingLines, drivingSide } = runOsm2streets(toXml(ways, osm), area)
  const rings = (fc: FeatureCollection, keep: (f: Feature) => boolean): Marking[] =>
    fc.features
      .filter((f) => f.geometry.type === 'Polygon' && keep(f))
      .flatMap((f) =>
        untangle(clipRing(f.geometry.coordinates[0].slice(0, -1), area).map(([lon, lat]) => proj.toLocal(lat, lon))).map((ring) => ({
          type: f.properties.type,
          ring,
        })),
      )

  const surfaces = rings(plain, () => true).map((marking) => marking.ring)
  const onRoad = coverage(surfaces)
  const inArea = ([x, z]: Point) => {
    const [lat, lon] = proj.toLatLon(x, z)
    return lat > area.south && lat < area.north && lon > area.west && lon < area.east
  }
  return {
    surfaces,
    markings: rings(markingLines, (f) => MARKINGS.has(f.properties.type)),
    kerbs: kerbsOf(surfaces, onRoad, inArea),
    graph: graphOf(ways, osm, proj, area, onRoad),
    drivingSide,
  }
}

interface Way {
  id: number
  nodes: number[]
  tags: Tags
  parent?: number
}

// The drivable ways, split where a way comes back to a node it has already passed (osm2streets skips such a
// road outright). Pieces after the first get negative ids, which OSM files use for new objects.
function drivableWays(osm: Osm, leaveOut: (way: Way) => boolean): Way[] {
  const ways: Way[] = []
  let fresh = 0
  for (const way of osm.ways) {
    if (!isDrivable(way.tags) || leaveOut(way)) continue
    let piece: number[] = []
    const pieces = [piece]
    for (const id of way.nodes) {
      if (!osm.nodes.has(id) || id === piece[piece.length - 1]) continue
      if (piece.includes(id)) pieces.push((piece = [piece[piece.length - 1]]))
      piece.push(id)
    }
    pieces.filter((p) => p.length >= 2).forEach((nodes, i) => ways.push({ id: i ? --fresh : way.id, nodes, tags: way.tags, parent: way.id }))
  }
  return ways
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function toXml(ways: Way[], osm: Osm): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6">']
  const written = new Set<number>()
  for (const way of ways) {
    for (const id of way.nodes) {
      if (written.has(id)) continue
      written.add(id)
      const node = osm.nodes.get(id)!
      out.push(`<node id="${id}" lat="${node.lat}" lon="${node.lon + LON_SHIFT}"/>`)
    }
  }
  for (const way of ways) {
    const nds = way.nodes.map((id) => `<nd ref="${id}"/>`).join('')
    const tags = Object.entries(way.tags)
      .filter(([k]) => !/^sidewalk(:|$)/.test(k))
      .map(([k, v]) => `<tag k="${escape(k)}" v="${escape(v)}"/>`)
      .join('')
    out.push(`<way id="${way.id}">${nds}${tags}</way>`)
  }
  out.push('</osm>')
  return out.join('\n')
}

interface Feature {
  geometry: { type: string; coordinates: number[][][] }
  properties: { type: string }
}
interface FeatureCollection {
  features: Feature[]
}

let wasmReady = false

// osm2streets logs its progress and warnings (hundreds of lines for the real area) to the console; they are
// kept quiet, and the last of them are put in the error if it fails.
function runOsm2streets(xml: string, area: Area): { plain: FeatureCollection; markings: FeatureCollection; drivingSide: string } {
  if (!wasmReady) {
    initSync(readFileSync(createRequire(import.meta.url).resolve('osm2streets-js/osm2streets_js_bg.wasm')))
    wasmReady = true
  }
  const { west, south, east, north } = area
  const ring = [[west + LON_SHIFT, south], [east + LON_SHIFT, south], [east + LON_SHIFT, north], [west + LON_SHIFT, north], [west + LON_SHIFT, south]]
  const clip = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] }
  const options = { debug_each_step: false, dual_carriageway_experiment: false, sidepath_zipping_experiment: false, inferred_sidewalks: false, osm2lanes: false }

  const said: string[] = []
  const quiet = (...args: unknown[]) => void said.push(args.map(String).join(' '))
  const { log, info, warn, error, debug } = console
  Object.assign(console, { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet })
  let network: JsStreetNetwork | undefined
  try {
    network = new JsStreetNetwork(xml, JSON.stringify(clip), options)
    return {
      plain: unshift(JSON.parse(network.toGeojsonPlain())),
      markings: unshift(JSON.parse(network.toLaneMarkingsGeojson())),
      drivingSide: JSON.parse(network.toJson()).config.driving_side,
    }
  } catch (e) {
    throw new Error(`osm2streets failed: ${String(e)}\n${said.slice(-20).join('\n')}`)
  } finally {
    Object.assign(console, { log, info, warn, error, debug })
    network?.free()
  }
}

// osm2streets' GeoJSON, put back where it is: every longitude one degree west again.
function unshift(fc: FeatureCollection): FeatureCollection {
  for (const feature of fc.features) {
    feature.geometry.coordinates = feature.geometry.coordinates.map((ring) => ring.map(([lon, lat]) => [lon - LON_SHIFT, lat]))
  }
  return fc
}

// A kerb is where the road surface ends: each polygon edge is walked in short steps, and a step is kerb if just
// outside it there is no more road (and it is not the area's edge, where roads are cut off). Rings run
// counter-clockwise, so outside is on the right; consecutive kerb steps are joined, across polygons too.
function kerbsOf(surfaces: Polygon[], onRoad: (p: Point) => boolean, inArea: (p: Point) => boolean): Polyline[] {
  const lines: Polyline[] = []
  for (const ring of surfaces) {
    let line: Polyline | null = null
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [ring[i], ring[(i + 1) % ring.length]]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
      const length = Math.hypot(dx, dz)
      const steps = Math.max(1, Math.ceil(length / KERB_STEP))
      const at = (t: number): Point => [a[0] + dx * t, a[1] + dz * t]
      const kerb = Array.from({ length: steps }, (_, k) => {
        const [x, z] = at((k + 0.5) / steps)
        const probe: Point = [x - (dz / length) * PROBE, z + (dx / length) * PROBE]
        return inArea(probe) && !onRoad(probe)
      })
      for (let k = 0; k < steps; k++) {
        if (!kerb[k]) {
          line = null
          continue
        }
        if (!line) lines.push((line = [k ? at(k / steps) : a]))
        if (k === steps - 1) line.push(b)
        else if (!kerb[k + 1]) line.push(at((k + 1) / steps))
      }
    }
  }
  return joinPolylines(lines)
}

// Whether any of a line runs under one of the buildings: more than 1 cm of it inside their footprints.
function underAny(buildings: Polygon[]): (line: Point[]) => boolean {
  const boxes = buildings.map((ring) => {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
  })
  return (line) => {
    let inside = 0
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]]
      buildings.forEach((ring, k) => {
        const [x0, z0, x1, z1] = boxes[k]
        if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < z0 || Math.min(a[1], b[1]) > z1) return
        inside += lengthInside(ring, a, b)
      })
    }
    return inside > UNDER
  }
}

// One-way and lane count as a driver reads them. `lanes` is a minimum (research §5), and a two-way road has at
// least one each way. The lanes each way come from the OSM `lanes` tag when there is one (split evenly, an odd lane
// going forward), else from the road's class.
function traffic(tags: Tags): { oneway: boolean; reverse: boolean; lanes: number; lanesForward: number; lanesBackward: number } {
  const reverse = tags.oneway === '-1'
  const implied = tags.highway === 'motorway' || tags.junction === 'roundabout' || tags.junction === 'circular'
  const oneway = reverse || ['yes', 'true', '1'].includes(tags.oneway) || (tags.oneway === undefined && implied)
  const tagged = Number.parseInt(tags.lanes ?? '', 10)
  const least = oneway ? 1 : 2
  const lanes = tagged > 0 ? Math.max(tagged, least) : least
  const defaults = laneDefaults(tags.highway, oneway)
  const [forward, backward] =
    tagged > 0
      ? oneway
        ? [tagged, 0]
        : [Math.ceil(Math.max(tagged, 2) / 2), Math.floor(Math.max(tagged, 2) / 2)]
      : defaults
  return { oneway, reverse, lanes, lanesForward: forward, lanesBackward: backward }
}

// Lanes each way by class, when OSM has no `lanes` tag. One-way roads get the whole width.
function laneDefaults(highway: string, oneway: boolean): [number, number] {
  if (highway.endsWith('_link')) return oneway ? [1, 0] : [1, 1]
  if (highway === 'motorway') return [3, oneway ? 0 : 2]
  if (highway === 'primary' || highway === 'trunk') return oneway ? [3, 0] : [2, 2]
  if (highway === 'secondary') return oneway ? [2, 0] : [1, 1]
  return oneway ? [1, 0] : [1, 1] // tertiary, residential, unclassified, living_street, service
}

// The index of a road's class in ROAD_CLASSES; every *_link is a link, and a trunk is a primary here.
function classOf(highway: string): number {
  if (highway.endsWith('_link')) return ROAD_CLASSES.indexOf('link')
  const name = highway === 'trunk' ? 'primary' : highway
  const index = ROAD_CLASSES.indexOf(name as (typeof ROAD_CLASSES)[number])
  return index === -1 ? ROAD_CLASSES.indexOf('residential') : index
}

// Ways split at every node they share and cut to the area; an edge is kept if at least half of its centreline,
// sampled every metre, is on the surfaces.
function graphOf(ways: Way[], osm: Osm, proj: Projection, area: Area, onRoad: (p: Point) => boolean): Roads['graph'] {
  const uses = new Map<number, number>()
  for (const way of ways) for (const id of way.nodes) uses.set(id, (uses.get(id) ?? 0) + 1)

  const points: Point[] = []
  const byOsmId = new Map<number, number>()
  const node = (v: Vertex) => {
    const known = v.id === undefined ? undefined : byOsmId.get(v.id)
    if (known !== undefined) return known
    const i = points.push(proj.toLocal(v.lat, v.lon)) - 1
    if (v.id !== undefined) byOsmId.set(v.id, i)
    return i
  }
  const edges: RoadEdge[] = []
  for (const way of ways) {
    const { oneway, reverse, lanes, lanesForward, lanesBackward } = traffic(way.tags)
    let stretch: Vertex[] = []
    way.nodes.forEach((id, i) => {
      const { lat, lon } = osm.nodes.get(id)!
      stretch.push({ lat, lon, id })
      if (i === 0 || (i < way.nodes.length - 1 && uses.get(id)! < 2)) return
      for (const run of clipLine(stretch, area)) {
        if (reverse) run.reverse()
        const [from, to] = [node(run[0]), node(run[run.length - 1])]
        const inner = run.slice(1, -1).map((v) => proj.toLocal(v.lat, v.lon))
        const edge = {
          from,
          to,
          way: way.id,
          parent: way.parent ?? way.id,
          highway: way.tags.highway,
          name: way.tags.name,
          lanes,
          oneway,
          dir: (oneway ? 1 : 0) as 0 | 1,
          lanesForward,
          lanesBackward,
          cls: classOf(way.tags.highway),
          points: [points[from], ...inner, points[to]],
        }
        if (onSurface(edge.points, onRoad)) edges.push(edge)
      }
      stretch = [stretch[stretch.length - 1]]
    })
  }

  const renumber = new Map<number, number>()
  const nodes: Point[] = []
  const index = (i: number) => {
    if (!renumber.has(i)) renumber.set(i, nodes.push(points[i]) - 1)
    return renumber.get(i)!
  }
  return { nodes, edges: edges.map((e) => ({ ...e, from: index(e.from), to: index(e.to) })) }
}

function onSurface(line: Point[], onRoad: (p: Point) => boolean): boolean {
  let [on, all] = [0, 0]
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])))
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps
      all++
      if (onRoad([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])) on++
    }
  }
  return on * 2 >= all
}
