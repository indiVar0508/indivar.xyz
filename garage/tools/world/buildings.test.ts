import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildingHeight, buildingWalls, extrudeBuildings, type Mesh } from './buildings.ts'
import { readOsm, type Osm, type Tags } from './osm.ts'
import { area, type Point } from './polygon.ts'
import { AREA, projection } from './project.ts'

const proj = projection(AREA)

// A small extract drawn in local metres: each way a closed ring of [x, z] points.
function extract() {
  const osm: Osm = { nodes: new Map(), ways: [], relations: [] }
  const way = (ring: Point[], tags: Tags = {}) => {
    const nodes = ring.map(([x, z]) => {
      const [lat, lon] = proj.toLatLon(x, z)
      osm.nodes.set(osm.nodes.size + 1, { lat, lon, tags: {} })
      return osm.nodes.size
    })
    osm.ways.push({ id: osm.ways.length + 1, nodes: [...nodes, nodes[0]], tags })
    return osm.ways.length
  }
  const relation = (members: [role: string, way: number][], tags: Tags) =>
    osm.relations.push({ id: osm.relations.length + 1, members: members.map(([role, ref]) => ({ type: 'way', ref, role })), tags })
  return { osm, way, relation }
}

// Counter-clockwise seen from above: east, north (z falls), west.
const square = (x: number, z: number, size: number): Point[] => [[x, z], [x + size, z], [x + size, z - size], [x, z - size]]

type Vec = [number, number, number]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

// Each triangle's normal by the right-hand rule (its length twice the triangle's area), centre and area.
function triangles(mesh: Mesh) {
  const corner = (i: number): Vec => [mesh.positions[3 * i], mesh.positions[3 * i + 1], mesh.positions[3 * i + 2]]
  return Array.from({ length: mesh.indices.length / 3 }, (_, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => corner(mesh.indices[3 * t + k]))
    const normal = cross(sub(b, a), sub(c, a))
    const centre: Vec = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
    return { normal, centre, area: Math.hypot(...normal) / 2 }
  })
}
const heights = (mesh: Mesh) => new Set(Array.from({ length: mesh.positions.length / 3 }, (_, i) => Math.round(mesh.positions[3 * i + 1] * 1000) / 1000))
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
// Whether a wall faces away from a point (seen from above): its normal points from the point towards the wall.
const facesAwayFrom = (t: ReturnType<typeof triangles>[number], [x, z]: Point) =>
  t.normal[0] * (t.centre[0] - x) + t.normal[2] * (t.centre[2] - z) > 0

describe('buildingHeight', () => {
  it.each<[Tags, number]>([
    [{ 'building:levels': '6' }, 18],
    [{ height: '40 m' }, 40],
    [{ building: 'yes' }, 12],
    [{ height: '40' }, 40],
    [{ height: '12.5' }, 12.5],
    [{ height: '40m', 'building:levels': '2' }, 40],
    [{ height: "40'", 'building:levels': '4' }, 12], // feet: not understood, so the levels
    [{ height: '130 ft', building: 'hotel' }, 24],
    [{ building: 'house' }, 7],
    [{ building: 'apartments' }, 18],
    [{ building: 'commercial' }, 15],
    [{ building: 'office' }, 21],
    [{ building: 'hotel' }, 24],
    [{ building: 'college' }, 12],
    [{ building: 'school' }, 12],
    [{ building: 'religious' }, 14],
    [{ building: 'church' }, 14],
    [{ building: 'temple' }, 14],
    [{ building: 'residential' }, 12],
    [{ building: 'constructor' }, 12],
    [{ 'building:part': 'yes' }, 12],
  ])('makes %o %d m high', (tags, metres) => {
    expect(buildingHeight(tags)).toBe(metres)
  })
})

describe('extrudeBuildings', () => {
  it.each([
    ['counter-clockwise', square(0, 0, 20)],
    ['clockwise', square(0, 0, 20).reverse()],
  ])('extrudes a square footprint drawn %s to 4 walls facing out and a 2-triangle roof facing up', (_, ring) => {
    const { osm, way } = extract()
    way(ring, { building: 'yes' })
    const { walls, roofs } = extrudeBuildings(osm, proj)

    const wallTriangles = triangles(walls)
    expect(wallTriangles).toHaveLength(8)
    expect(heights(walls)).toEqual(new Set([0, 12]))
    for (const t of wallTriangles) {
      expect(Math.abs(t.normal[1])).toBeLessThan(1e-6)
      expect(facesAwayFrom(t, [10, -10])).toBe(true)
    }
    const directions = new Set(wallTriangles.map((t) => t.normal.map((n) => Math.round(n / Math.hypot(...t.normal))).join()))
    expect(directions.size).toBe(4)
    expect(sum(wallTriangles.map((t) => t.area))).toBeCloseTo(4 * 20 * 12, 1)

    const roofTriangles = triangles(roofs)
    expect(roofTriangles).toHaveLength(2)
    expect(heights(roofs)).toEqual(new Set([12]))
    for (const t of roofTriangles) expect(t.normal[1]).toBeGreaterThan(0)
    expect(sum(roofTriangles.map((t) => t.area))).toBeCloseTo(400, 1)
  })

  it("builds a building's parts instead of its outline", () => {
    const { osm, way } = extract()
    way(square(0, 0, 40), { building: 'yes', 'building:levels': '4' })
    way(square(10, -10, 10), { 'building:part': 'yes', height: '40' })
    way(square(100, 0, 20), { building: 'yes', 'building:levels': '2' }) // no parts: built as it is
    const { walls, roofs } = extrudeBuildings(osm, proj)
    expect(triangles(walls)).toHaveLength(16)
    expect(heights(roofs)).toEqual(new Set([40, 6]))

    const footprints = buildingWalls(osm, proj)
    expect(footprints.map((p) => Math.round(area(p))).sort((a, b) => a - b)).toEqual([100, 400])
  })

  it("leaves a multipolygon building's courtyard open, its walls facing into it", () => {
    const { osm, way, relation } = extract()
    const outer = way(square(0, 0, 30))
    const inner = way(square(10, -10, 10))
    relation([['outer', outer], ['inner', inner]], { type: 'multipolygon', building: 'apartments' })
    const { walls, roofs } = extrudeBuildings(osm, proj)

    const wallTriangles = triangles(walls)
    expect(wallTriangles).toHaveLength(16)
    const inCourtyard = (t: (typeof wallTriangles)[number]) => Math.abs(t.centre[0] - 15) <= 5.01 && Math.abs(t.centre[2] + 15) <= 5.01
    expect(wallTriangles.filter(inCourtyard)).toHaveLength(8)
    for (const t of wallTriangles) expect(facesAwayFrom(t, [15, -15])).toBe(!inCourtyard(t))

    const roofTriangles = triangles(roofs)
    expect(heights(roofs)).toEqual(new Set([18]))
    for (const t of roofTriangles) expect(t.normal[1]).toBeGreaterThan(0)
    expect(sum(roofTriangles.map((t) => t.area))).toBeCloseTo(900 - 100, 1)

    // The car meets only the outside walls.
    expect(buildingWalls(osm, proj).map((p) => Math.round(area(p)))).toEqual([900])
  })

  it('builds a building drawn both as a way and as the outer way of a multipolygon once (the fixture)', () => {
    const osm = readOsm(readFileSync(new URL('./fixtures/crossing.osm', import.meta.url), 'utf8'))
    const { walls, roofs } = extrudeBuildings(osm, proj)
    expect(triangles(walls)).toHaveLength(6)
    expect(triangles(roofs)).toHaveLength(1)
    expect(heights(roofs)).toEqual(new Set([15])) // the way's 5 levels
    expect(buildingWalls(osm, proj)).toHaveLength(1)
  })

  it("cuts a building at the area's edge", () => {
    const [edge, z] = proj.toLocal(18.94, AREA.east)
    const { osm, way } = extract()
    way(square(edge - 10, z, 20), { building: 'yes' })
    const { walls, roofs } = extrudeBuildings(osm, proj)
    for (const mesh of [walls, roofs]) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        expect(proj.toLatLon(mesh.positions[i], mesh.positions[i + 2])[1]).toBeLessThanOrEqual(AREA.east + 1e-8)
      }
    }
    expect(triangles(walls)).toHaveLength(8)
    expect(sum(triangles(roofs).map((t) => t.area)) / 200).toBeCloseTo(1, 2)
    const [footprint] = buildingWalls(osm, proj)
    expect(area(footprint) / 200).toBeCloseTo(1, 2)
  })
})
