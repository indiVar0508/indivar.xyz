import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readOsm } from './osm.ts'
import { area, contains, isSimple, type Point, type Polygon } from './polygon.ts'
import { AREA, projection } from './project.ts'
import { buildRoads } from './roads.ts'

// The fixture: North Road (way 100, primary, nodes 1-2-3) runs north; way 101 (residential, lanes=2, oneway,
// nodes 4-2-5) runs east. They cross at node 2.
const xml = readFileSync(new URL('./fixtures/crossing.osm', import.meta.url), 'utf8')
const proj = projection(AREA)
const osm = readOsm(xml)
const roads = buildRoads(osm, proj)
const at = (id: number): Point => {
  const node = osm.nodes.get(id)!
  return proj.toLocal(node.lat, node.lon)
}
const crossing = at(2)
const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
const covered = (surfaces: Polygon[], p: Point) => surfaces.some((s) => contains(s, p))

function distanceToSegment(p: Point, a: Point, b: Point) {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)))
  return dist(p, lerp(a, b, t))
}
const distanceToKerb = (p: Point) =>
  Math.min(...roads.kerbs.flatMap((line) => line.slice(1).map((b, i) => distanceToSegment(p, line[i], b))))

// The surface's width through p, along the unit direction n: the nearest boundary crossings on either side.
function widthAt(ring: Polygon, p: Point, n: Point) {
  let [ahead, behind] = [Infinity, Infinity]
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]
    const [ex, ez] = [b[0] - a[0], b[1] - a[1]]
    const det = n[0] * -ez - n[1] * -ex
    if (det === 0) return
    const [rx, rz] = [a[0] - p[0], a[1] - p[1]]
    const t = (rx * -ez - rz * -ex) / det
    const s = (n[0] * rz - n[1] * rx) / det
    if (s < 0 || s > 1) return
    if (t >= 0) ahead = Math.min(ahead, t)
    else behind = Math.min(behind, -t)
  })
  return ahead + behind
}

describe('buildRoads', () => {
  it('fills one junction polygon where the roads cross, spanning both roads', () => {
    const junctions = roads.surfaces.filter((s) => contains(s, crossing))
    expect(junctions).toHaveLength(1)
    for (const [dx, dz] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) {
      expect(contains(junctions[0], [crossing[0] + dx, crossing[1] + dz])).toBe(true)
    }
  })

  it("covers each road's centreline", () => {
    // Every metre, from 1 cm past one node to 1 cm short of the next (a dead end's surface ends at its node).
    for (const [a, b] of [[1, 2], [2, 3], [4, 2], [2, 5]].map(([i, j]) => [at(i), at(j)])) {
      const [length, steps] = [dist(a, b), Math.ceil(dist(a, b))]
      for (let i = 0; i <= steps; i++) {
        const t = Math.min(Math.max(i / steps, 0.01 / length), 1 - 0.01 / length)
        expect(covered(roads.surfaces, lerp(a, b, t))).toBe(true)
      }
    }
  })

  it('makes a road tagged lanes=2 6.0 m wide', () => {
    const p = lerp(crossing, at(5), 0.5)
    const [dx, dz] = [at(5)[0] - crossing[0], at(5)[1] - crossing[1]]
    const normal: Point = [-dz / Math.hypot(dx, dz), dx / Math.hypot(dx, dz)]
    const surface = roads.surfaces.find((s) => contains(s, p))!
    expect(Math.abs(widthAt(surface, p, normal) - 6.0)).toBeLessThan(0.1)
  })

  it('makes every surface polygon simple and counter-clockwise', () => {
    expect(roads.surfaces.length).toBeGreaterThan(0)
    for (const s of roads.surfaces) {
      expect(isSimple(s)).toBe(true)
      expect(area(s)).toBeGreaterThan(0)
    }
    expect(roads.markings.length).toBeGreaterThan(0)
    for (const m of roads.markings) expect(area(m.ring)).toBeGreaterThan(0)
  })

  it('runs kerbs along both sides of a road, but never across one short of its dead end', () => {
    const p = lerp(crossing, at(5), 0.5)
    expect(distanceToKerb([p[0], p[1] - 3])).toBeLessThan(0.1)
    expect(distanceToKerb([p[0], p[1] + 3])).toBeLessThan(0.1)
    for (const end of [1, 3, 4, 5].map(at)) {
      const steps = Math.ceil(dist(crossing, end))
      for (let i = 0; i <= steps * 0.9; i++) expect(distanceToKerb(lerp(crossing, end, i / steps))).toBeGreaterThan(2.9)
    }
  })

  it('joins kerbs as far as they go, each with the road on its left', () => {
    // Cutting the area through the roads breaks the kerb that rings them into pieces that must join up again.
    for (const cut of [{}, { north: 18.941 }, { south: 18.939 }, { east: 72.8205 }]) {
      const { surfaces, kerbs } = buildRoads(osm, proj, { ...AREA, ...cut })
      kerbs.forEach((line, i) => {
        const others = kerbs.filter((_, j) => j !== i)
        expect(others.some((o) => dist(o[0], line[line.length - 1]) < 1e-3)).toBe(false)
        line.slice(1).forEach((b, k) => {
          const a = line[k]
          const [dx, dz] = [(b[0] - a[0]) / dist(a, b), (b[1] - a[1]) / dist(a, b)]
          const mid = lerp(a, b, 0.5)
          expect(covered(surfaces, [mid[0] + dz * 0.1, mid[1] - dx * 0.1])).toBe(true) // left, seen from above
          expect(covered(surfaces, [mid[0] - dz * 0.1, mid[1] + dx * 0.1])).toBe(false)
        })
      })
    }
  })

  it('joins the four road halves at one graph node, with lanes and one-way from the tags', () => {
    const { nodes, edges } = roads.graph
    expect(edges).toHaveLength(4)
    const centre = nodes.findIndex((n) => dist(n, crossing) < 0.01)
    expect(edges.filter((e) => e.from === centre || e.to === centre)).toHaveLength(4)
    for (const e of edges) {
      expect(e.points[0]).toEqual(nodes[e.from])
      expect(e.points.at(-1)).toEqual(nodes[e.to])
    }
    const east = edges.filter((e) => e.oneway)
    expect(east).toHaveLength(2)
    expect(east.every((e) => e.lanes === 2 && e.points[0][0] < e.points.at(-1)![0])).toBe(true)
    expect(edges.filter((e) => !e.oneway).every((e) => e.lanes === 2)).toBe(true)
  })

  it.each([
    ['a tunnel', '<tag k="highway" v="residential"/>', '<tag k="highway" v="residential"/><tag k="tunnel" v="yes"/>'],
    ['a footway', '<tag k="highway" v="residential"/>', '<tag k="highway" v="footway"/>'],
  ])('leaves out %s', (_, from, to) => {
    const without = buildRoads(readOsm(xml.replace(from, to)), proj)
    expect(covered(without.surfaces, lerp(crossing, at(5), 0.5))).toBe(false)
    expect(without.graph.edges).toHaveLength(1)
  })

  it.each([
    ['below ground (layer=-1)', '<tag k="layer" v="-1"/>'],
    ['covered', '<tag k="covered" v="yes"/>'],
  ])('builds a road %s unless part of it runs under a building', (_, tag) => {
    const tagged = readOsm(xml.replace('<tag k="highway" v="residential"/>', `<tag k="highway" v="residential"/>${tag}`))
    const p = lerp(crossing, at(5), 0.5)
    const square = (x: number, z: number): Polygon => [[x - 5, z + 5], [x + 5, z + 5], [x + 5, z - 5], [x - 5, z - 5]]

    for (const open of [buildRoads(tagged, proj), buildRoads(tagged, proj, AREA, [square(p[0], p[1] - 30)])]) {
      expect(covered(open.surfaces, p)).toBe(true)
      expect(open.graph.edges).toHaveLength(4)
    }
    const under = buildRoads(tagged, proj, AREA, [square(p[0], p[1] - 30), square(p[0], p[1])]) // 10 m of it inside
    expect(covered(under.surfaces, p)).toBe(false)
    expect(under.graph.edges).toHaveLength(1)
  })

  it('keeps a road on a bridge (layer=1) or tagged covered=no', () => {
    for (const tags of ['<tag k="layer" v="1"/>', '<tag k="covered" v="no"/>']) {
      const kept = buildRoads(readOsm(xml.replace('<tag k="highway" v="residential"/>', `<tag k="highway" v="residential"/>${tags}`)), proj)
      expect(covered(kept.surfaces, lerp(crossing, at(5), 0.5))).toBe(true)
      expect(kept.graph.edges).toHaveLength(4)
    }
  })

  it('keeps no graph edge where osm2streets made no surface (a 20 m dead-end service road)', () => {
    // Node 11 is put into North Road between nodes 1 and 2; the service road runs 20 m east from it.
    const stub = xml
      .replace('<nd ref="1"/><nd ref="2"/>', '<nd ref="1"/><nd ref="11"/><nd ref="2"/>')
      .replace('</osm>', `<node id="11" lat="18.939" lon="72.82"/><node id="12" lat="18.939" lon="72.82019"/>
        <way id="104"><nd ref="11"/><nd ref="12"/><tag k="highway" v="service"/></way></osm>`)
    const withStub = buildRoads(readOsm(stub), proj)
    const [start, end] = [proj.toLocal(18.939, 72.82), proj.toLocal(18.939, 72.82019)]
    expect(covered(withStub.surfaces, lerp(start, end, 0.6))).toBe(false)
    expect(withStub.graph.nodes.some((n) => dist(n, end) < 1)).toBe(false)
    expect(withStub.graph.edges).toHaveLength(5)
  })

  it('ends roads that leave the area at its edge', () => {
    const north = 18.941
    const clipped = buildRoads(osm, proj, { ...AREA, north })
    const edgeZ = proj.toLocal(north, 72.82)[1]
    for (const s of clipped.surfaces) for (const p of s) expect(p[1]).toBeGreaterThan(edgeZ - 0.01)
    expect(covered(clipped.surfaces, [crossing[0], edgeZ + 1])).toBe(true)
    expect(clipped.graph.nodes.some((n) => Math.abs(n[1] - edgeZ) < 0.01)).toBe(true)
    expect(clipped.graph.nodes.every((n) => n[1] > edgeZ - 0.01)).toBe(true)
  })
})
