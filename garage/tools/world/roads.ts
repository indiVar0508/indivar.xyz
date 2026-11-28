// Marine Drive's roads: surfaces, markings, kerbs and a road graph, in local metres (x east, z = -north).
//
// The surfaces and markings come from osm2streets (osm2streets-js 0.1.4, Apache-2.0, run as WASM in Node at bake
// time only), which trims each road where it meets others and fills the junctions with polygons. It gets only the
// drivable ways: tunnels are left out (Task 6 walls off their portals), and so are footways, paths and railways, so
// they make no junctions on the roads. Sidewalk tags are dropped too, so a road's polygon is its carriageway alone;
// pavements are built along the kerbs later. Its output is cut to the area: roads end at its edge.
//
// The graph is ours, from the same ways, so its centrelines are exactly OSM's. It keeps only the edges that lie on
// the surfaces, because osm2streets leaves some ways out by itself: driveways, customers-only service roads,
// dead-end service roads under 30 m, and anything cut off from the main network. A road without a surface has no
// place in the graph (the reset key snaps the car onto it).
//
// osm2streets 0.1.4 picks the driving side from the country at the area's south-west corner, which here is the
// Arabian Sea, so it lays lanes out for driving on the right. India drives on the left, so its lane arrows and stop
// lines would face the wrong way; only the centre lines and lane separators are kept as markings. Its widths are
// in a spherical Earth's metres, so they come out up to 0.5% off in ours (6 m measures 5.97 to 6.01 m).
//
// Every polygon is an outer ring, simple and counter-clockwise seen from above (see polygon.ts).

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync, JsStreetNetwork } from 'osm2streets-js/osm2streets_js.js'
import type { Osm, Tags } from './osm.ts'
import { coverage, untangle, type Point, type Polygon, type Polyline } from './polygon.ts'
import { AREA, type Area, type Projection } from './project.ts'

export type { Point, Polygon, Polyline }

export interface RoadEdge {
  from: number
  to: number
  lanes: number
  oneway: boolean // if so, points run in the direction of travel
  points: Point[]
}

export interface Roads {
  surfaces: Polygon[]
  markings: Polygon[]
  kerbs: Polyline[] // each with the road on its left (seen from above, facing along it)
  graph: { nodes: Point[]; edges: RoadEdge[] }
}

const DRIVABLE = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
])
const MARKINGS = new Set(['center line', 'lane separator'])
const KERB_STEP = 0.5 // metres: kerbs are found along each polygon edge at this spacing
const PROBE = 0.05 // metres: how far outside an edge we look for more road

const isDrivable = (tags: Tags) =>
  DRIVABLE.has(tags.highway) && (tags.tunnel === undefined || tags.tunnel === 'no') && tags.area !== 'yes'

export function buildRoads(osm: Osm, proj: Projection, area: Area = AREA): Roads {
  const ways = drivableWays(osm)
  const { plain, markings } = runOsm2streets(toXml(ways, osm), area)
  const polygons = (fc: FeatureCollection, keep: (f: Feature) => boolean) =>
    fc.features
      .filter((f) => f.geometry.type === 'Polygon' && keep(f))
      .flatMap((f) => untangle(clipRing(f.geometry.coordinates[0].slice(0, -1), area).map(([lon, lat]) => proj.toLocal(lat, lon))))

  const surfaces = polygons(plain, () => true)
  const onRoad = coverage(surfaces)
  const inArea = ([x, z]: Point) => {
    const [lat, lon] = proj.toLatLon(x, z)
    return lat > area.south && lat < area.north && lon > area.west && lon < area.east
  }
  return {
    surfaces,
    markings: polygons(markings, (f) => MARKINGS.has(f.properties.type)),
    kerbs: kerbsOf(surfaces, onRoad, inArea),
    graph: graphOf(ways, osm, proj, area, onRoad),
  }
}

// A [lon, lat] ring cut to the area (Sutherland-Hodgman). Where it leaves and comes back, the result runs along
// the area's edge and back; untangle() then splits it there and drops the zero-width parts.
function clipRing(ring: number[][], area: Area): number[][] {
  const sides: [axis: 0 | 1, bound: number, keep: 1 | -1][] = [[0, area.west, 1], [0, area.east, -1], [1, area.south, 1], [1, area.north, -1]]
  let out = ring
  for (const [axis, bound, keep] of sides) {
    const before = out
    const isIn = (p: number[]) => (p[axis] - bound) * keep >= 0
    out = []
    before.forEach((p, i) => {
      const q = before[(i + 1) % before.length]
      if (isIn(p)) out.push(p)
      if (isIn(p) === isIn(q)) return
      const t = (bound - p[axis]) / (q[axis] - p[axis])
      const cut = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
      cut[axis] = bound
      out.push(cut)
    })
  }
  return out
}

interface Way {
  id: number
  nodes: number[]
  tags: Tags
}

// The drivable ways, split where a way comes back to a node it has already passed (osm2streets skips such a
// road outright). Pieces after the first get negative ids, which OSM files use for new objects.
function drivableWays(osm: Osm): Way[] {
  const ways: Way[] = []
  let fresh = 0
  for (const way of osm.ways) {
    if (!isDrivable(way.tags)) continue
    let piece: number[] = []
    const pieces = [piece]
    for (const id of way.nodes) {
      if (!osm.nodes.has(id) || id === piece[piece.length - 1]) continue
      if (piece.includes(id)) pieces.push((piece = [piece[piece.length - 1]]))
      piece.push(id)
    }
    pieces.filter((p) => p.length >= 2).forEach((nodes, i) => ways.push({ id: i ? --fresh : way.id, nodes, tags: way.tags }))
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
      out.push(`<node id="${id}" lat="${node.lat}" lon="${node.lon}"/>`)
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
function runOsm2streets(xml: string, area: Area): { plain: FeatureCollection; markings: FeatureCollection } {
  if (!wasmReady) {
    initSync(readFileSync(createRequire(import.meta.url).resolve('osm2streets-js/osm2streets_js_bg.wasm')))
    wasmReady = true
  }
  const { west, south, east, north } = area
  const ring = [[west, south], [east, south], [east, north], [west, north], [west, south]]
  const clip = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] }
  const options = { debug_each_step: false, dual_carriageway_experiment: false, sidepath_zipping_experiment: false, inferred_sidewalks: false, osm2lanes: false }

  const said: string[] = []
  const quiet = (...args: unknown[]) => void said.push(args.map(String).join(' '))
  const { log, info, warn, error, debug } = console
  Object.assign(console, { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet })
  let network: JsStreetNetwork | undefined
  try {
    network = new JsStreetNetwork(xml, JSON.stringify(clip), options)
    return { plain: JSON.parse(network.toGeojsonPlain()), markings: JSON.parse(network.toLaneMarkingsGeojson()) }
  } catch (e) {
    throw new Error(`osm2streets failed: ${String(e)}\n${said.slice(-20).join('\n')}`)
  } finally {
    Object.assign(console, { log, info, warn, error, debug })
    network?.free()
  }
}

// A kerb is where the road surface ends: each polygon edge is walked in short steps, and a step is kerb if just
// outside it there is no more road (and it is not the area's edge, where roads are cut off). Rings run
// counter-clockwise, so outside is on the right; consecutive kerb steps are joined, across polygons too.
function kerbsOf(surfaces: Polygon[], onRoad: (p: Point) => boolean, inArea: (p: Point) => boolean): Polyline[] {
  const lines: Polyline[] = []
  for (const ring of surfaces) {
    const own: Polyline[] = []
    let line: Polyline | null = null
    let first = false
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
      if (i === 0) first = kerb[0]
      for (let k = 0; k < steps; k++) {
        if (!kerb[k]) {
          line = null
          continue
        }
        if (!line) own.push((line = [k ? at(k / steps) : a]))
        if (k === steps - 1) line.push(b)
        else if (!kerb[k + 1]) line.push(at((k + 1) / steps))
      }
    }
    // The kerb running into the ring's first vertex carries on into the ring's first kerb.
    if (first && line && line !== own[0]) {
      own[0] = [...line, ...own[0].slice(1)]
      own.pop()
    }
    lines.push(...own)
  }
  return joinEnds(lines)
}

// Join polylines where one ends exactly where another starts.
function joinEnds(lines: Polyline[]): Polyline[] {
  const key = (p: Point) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`
  const starting = new Map<string, number[]>()
  lines.forEach((l, i) => {
    const k = key(l[0])
    starting.set(k, [...(starting.get(k) ?? []), i])
  })
  const used = new Set<number>()
  const out: Polyline[] = []
  lines.forEach((l, i) => {
    if (used.has(i)) return
    used.add(i)
    const joined = [...l]
    for (;;) {
      const next = starting.get(key(joined[joined.length - 1]))?.find((j) => !used.has(j))
      if (next === undefined) break
      used.add(next)
      joined.push(...lines[next].slice(1))
    }
    out.push(joined)
  })
  return out
}

// One-way and lane count as a driver reads them. `lanes` is a minimum (research §5), and a two-way road has at
// least one each way.
function traffic(tags: Tags): { oneway: boolean; reverse: boolean; lanes: number } {
  const reverse = tags.oneway === '-1'
  const implied = tags.highway === 'motorway' || tags.junction === 'roundabout' || tags.junction === 'circular'
  const oneway = reverse || ['yes', 'true', '1'].includes(tags.oneway) || (tags.oneway === undefined && implied)
  const tagged = Number.parseInt(tags.lanes ?? '', 10)
  const least = oneway ? 1 : 2
  return { oneway, reverse, lanes: tagged > 0 ? Math.max(tagged, least) : least }
}

interface Vertex {
  lat: number
  lon: number
  id?: number // the OSM node, unless the area's edge cut the way here
}

// The part of segment p-q inside the area, as fractions along it (Liang-Barsky), or null.
function inside(p: Vertex, q: Vertex, area: Area): [number, number] | null {
  let [t0, t1] = [0, 1]
  for (const [from, delta, lo, hi] of [[p.lon, q.lon - p.lon, area.west, area.east], [p.lat, q.lat - p.lat, area.south, area.north]]) {
    if (delta === 0) {
      if (from < lo || from > hi) return null
      continue
    }
    const [ta, tb] = [(lo - from) / delta, (hi - from) / delta]
    t0 = Math.max(t0, Math.min(ta, tb))
    t1 = Math.min(t1, Math.max(ta, tb))
    if (t0 >= t1) return null
  }
  return [t0, t1]
}

// A polyline cut to the area: the runs of it inside, each ending at a vertex or at the area's edge.
function clip(line: Vertex[], area: Area): Vertex[][] {
  const runs: Vertex[][] = []
  let run: Vertex[] = []
  for (let i = 0; i + 1 < line.length; i++) {
    const [p, q] = [line[i], line[i + 1]]
    const span = inside(p, q, area)
    const at = (t: number): Vertex => ({ lat: p.lat + (q.lat - p.lat) * t, lon: p.lon + (q.lon - p.lon) * t })
    if (!span) {
      if (run.length) runs.push(run)
      run = []
      continue
    }
    if (!run.length) run.push(span[0] > 0 ? at(span[0]) : p)
    run.push(span[1] < 1 ? at(span[1]) : q)
    if (span[1] < 1) {
      runs.push(run)
      run = []
    }
  }
  if (run.length) runs.push(run)
  return runs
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
    const { oneway, reverse, lanes } = traffic(way.tags)
    let stretch: Vertex[] = []
    way.nodes.forEach((id, i) => {
      const { lat, lon } = osm.nodes.get(id)!
      stretch.push({ lat, lon, id })
      if (i === 0 || (i < way.nodes.length - 1 && uses.get(id)! < 2)) return
      for (const run of clip(stretch, area)) {
        if (reverse) run.reverse()
        const [from, to] = [node(run[0]), node(run[run.length - 1])]
        const inner = run.slice(1, -1).map((v) => proj.toLocal(v.lat, v.lon))
        const edge = { from, to, lanes, oneway, points: [points[from], ...inner, points[to]] }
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
