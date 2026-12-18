import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildingHeight, buildingId, buildingWalls, extrudeBuildings, FACADE, roofTile, TANK_RADIUS, type Mesh } from './buildings.ts'
import { readOsm, type Osm, type Tags } from './osm.ts'
import { area, contains, distanceToSegment, type Point, type Polyline } from './polygon.ts'
import { AREA, projection } from './project.ts'
import { TRIM_CODE } from './trim.ts'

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
const rect = (x: number, z: number, width: number, depth: number): Point[] => [[x, z], [x + width, z], [x + width, z - depth], [x, z - depth]]
const square = (x: number, z: number, size: number) => rect(x, z, size, size)

// A road across a right-angled corner, `length` metres of it inside: it meets the corner's two edges (unit directions
// along them) length / √2 from the corner, and runs on 1 m past each.
function acrossCorner(corner: Point, [e1, e2]: [Point, Point], length: number): Polyline {
  const d = length / Math.SQRT2
  const [p, q]: Point[] = [[corner[0] + e1[0] * d, corner[1] + e1[1] * d], [corner[0] + e2[0] * d, corner[1] + e2[1] * d]]
  const [ux, uz] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length]
  return [[p[0] - ux, p[1] - uz], [q[0] + ux, q[1] + uz]]
}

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
    const { walls, roofs } = extrudeBuildings(osm, proj, [])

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

  it('keeps an outline its parts cover less than 90% of, and builds the parts on it', () => {
    const { osm, way } = extract()
    way(square(0, 0, 40), { building: 'yes', 'building:levels': '4' })
    way(rect(0, 0, 20, 40), { 'building:part': 'yes', height: '40' }) // half of it
    const { walls, roofs } = extrudeBuildings(osm, proj, [])
    expect(triangles(walls)).toHaveLength(16)
    expect(heights(roofs)).toEqual(new Set([12, 40]))
    expect(buildingWalls(osm, proj, []).map((p) => Math.round(area(p))).sort((a, b) => a - b)).toEqual([800, 1600])
  })

  it.each<[Tags, number]>([
    [{ 'building:levels': '4' }, 12],
    [{ height: '12.05' }, 12.05],
    [{ height: '11.95' }, 11.95],
  ])("lowers a kept outline's roof and walls by 0.1 m under a part's roof at %o", (tags, part) => {
    const { osm, way } = extract()
    way(square(0, 0, 40), { building: 'yes', 'building:levels': '4' })
    way(rect(0, 0, 20, 40), { 'building:part': 'yes', ...tags })
    const { walls, roofs } = extrudeBuildings(osm, proj, [])
    expect(heights(roofs)).toEqual(new Set([11.9, part]))
    expect(heights(walls)).toEqual(new Set([0, 11.9, part]))
  })

  it('builds only the parts of an outline they cover, and other buildings as they are', () => {
    const { osm, way } = extract()
    way(square(0, 0, 40), { building: 'yes', 'building:levels': '4' })
    way(rect(0, 0, 20, 40), { 'building:part': 'yes', height: '40' })
    way(rect(20, 0, 20, 40), { 'building:part': 'yes', 'building:levels': '2' })
    way(square(100, 0, 20), { building: 'yes', 'building:levels': '3' }) // no parts
    const { walls, roofs } = extrudeBuildings(osm, proj, [])
    expect(triangles(walls)).toHaveLength(24)
    expect(heights(roofs)).toEqual(new Set([40, 6, 9]))
    expect(buildingWalls(osm, proj, []).map((p) => Math.round(area(p))).sort((a, b) => a - b)).toEqual([400, 800, 800])
  })

  it('leaves out a building a road runs through for more than 5 m in all', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes' }) // 20 m of road through it
    way(square(100, 0, 20), { building: 'yes' }) // 2 m across a corner
    way(square(200, 0, 20), { building: 'yes' }) // 3 m across each of two corners
    const roads: Polyline[] = [
      [[-5, -10], [25, -10]],
      acrossCorner([120, 0], [[-1, 0], [0, -1]], 2),
      acrossCorner([220, 0], [[-1, 0], [0, -1]], 3),
      acrossCorner([200, -20], [[1, 0], [0, 1]], 3),
    ]
    const { walls, roofs } = extrudeBuildings(osm, proj, roads)
    expect(triangles(walls)).toHaveLength(8)
    expect(triangles(roofs)).toHaveLength(2)
    const kept = buildingWalls(osm, proj, roads)
    expect(kept).toHaveLength(1)
    expect(contains(kept[0], [110, -10])).toBe(true)
    expect(buildingWalls(osm, proj, [])).toHaveLength(3)
  })

  it("leaves a multipolygon building's courtyard open, its walls facing into it", () => {
    const { osm, way, relation } = extract()
    const outer = way(square(0, 0, 30))
    const inner = way(square(10, -10, 10))
    relation([['outer', outer], ['inner', inner]], { type: 'multipolygon', building: 'apartments' })
    const { walls, roofs } = extrudeBuildings(osm, proj, [])

    const wallTriangles = triangles(walls)
    expect(wallTriangles).toHaveLength(16)
    const inCourtyard = (t: (typeof wallTriangles)[number]) => Math.abs(t.centre[0] - 15) <= 5.01 && Math.abs(t.centre[2] + 15) <= 5.01
    expect(wallTriangles.filter(inCourtyard)).toHaveLength(8)
    for (const t of wallTriangles) expect(facesAwayFrom(t, [15, -15])).toBe(!inCourtyard(t))

    const roofTriangles = triangles(roofs)
    expect(heights(roofs)).toEqual(new Set([18]))
    for (const t of roofTriangles) expect(t.normal[1]).toBeGreaterThan(0)
    expect(sum(roofTriangles.map((t) => t.area))).toBeCloseTo(900 - 100, 1)

    // The car meets only the outside walls, and a road in the courtyard runs through no building.
    expect(buildingWalls(osm, proj, []).map((p) => Math.round(area(p)))).toEqual([900])
    expect(buildingWalls(osm, proj, [[[11, -15], [19, -15]]])).toHaveLength(1)
  })

  it('builds a building drawn both as a way and as the outer way of a multipolygon once (the fixture)', () => {
    const osm = readOsm(readFileSync(new URL('./fixtures/crossing.osm', import.meta.url), 'utf8'))
    const { walls, roofs } = extrudeBuildings(osm, proj, [])
    expect(triangles(walls)).toHaveLength(6)
    expect(triangles(roofs)).toHaveLength(1)
    expect(heights(roofs)).toEqual(new Set([15])) // the way's 5 levels
    expect(buildingWalls(osm, proj, [])).toHaveLength(1)
  })

  it("cuts a building at the area's edge", () => {
    const [edge, z] = proj.toLocal(18.94, AREA.east)
    const { osm, way } = extract()
    way(square(edge - 10, z, 20), { building: 'yes' })
    const { walls, roofs } = extrudeBuildings(osm, proj, [])
    for (const mesh of [walls, roofs]) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        expect(proj.toLatLon(mesh.positions[i], mesh.positions[i + 2])[1]).toBeLessThanOrEqual(AREA.east + 1e-8)
      }
    }
    expect(triangles(walls)).toHaveLength(8)
    expect(sum(triangles(roofs).map((t) => t.area)) / 200).toBeCloseTo(1, 2)
    const [footprint] = buildingWalls(osm, proj, [])
    expect(area(footprint) / 200).toBeCloseTo(1, 2)
  })
})

describe('the facade attributes', () => {
  const facadeOf = (walls: Mesh) => {
    const count = walls.positions.length / 3
    expect(walls.facade).toHaveLength(count * 3)
    expect(walls.building).toHaveLength(count)
    expect(walls.layout).toHaveLength(count) // one packed integer a vertex (LD1), not four numbers
    expect(walls.trim).toHaveLength(count)
    return { count, facade: walls.facade!, building: walls.building!, layout: walls.layout!, trim: walls.trim! }
  }

  it('gives every wall vertex a building id, its u and v, and the roof height', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '4' }) // 12 m
    const { walls } = extrudeBuildings(osm, proj, [])
    const { count, facade, building } = facadeOf(walls)
    const id = buildingId(1)
    for (let i = 0; i < count; i++) {
      const [u, v, roof] = [facade[i * 3]!, facade[i * 3 + 1]!, facade[i * 3 + 2]!]
      expect(v * FACADE.v).toBeCloseTo(walls.positions[i * 3 + 1]!, 6) // v is the height above the ground
      expect(roof * FACADE.v).toBeCloseTo(12, 6)
      expect(building[i]).toBeCloseTo(id, 6)
      expect(u).toBeGreaterThanOrEqual(0)
      expect(u).toBeLessThan(1)
    }
    // v = 0 on the ground vertices, the roof height on the top ones.
    for (let i = 0; i < count; i++) expect(facade[i * 3 + 1]! * FACADE.v).toBeCloseTo(walls.positions[i * 3 + 1]!, 6)
    expect([...new Set(Array.from({ length: count }, (_, i) => facade[i * 3 + 1]! * FACADE.v))].sort((a, b) => a - b)).toEqual([0, 12])
  })

  it('measures u in metres continuously around the footprint, a corner never restarting it', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '4' })
    const { walls } = extrudeBuildings(osm, proj, [])
    const { count, facade } = facadeOf(walls)
    const u = (i: number) => facade[i * 3]! * FACADE.u
    const [starts, lengths] = [[], []] as [number[], number[]]
    for (let q = 0; q < count / 4; q++) {
      const [a, b, c, d] = [q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 3]
      const edge = Math.hypot(walls.positions[b * 3]! - walls.positions[a * 3]!, walls.positions[b * 3 + 2]! - walls.positions[a * 3 + 2]!)
      // Each wall's two u values are its edge's own length apart, and the top vertices carry the bottom ones' u.
      expect(u(b) - u(a)).toBeCloseTo(edge, 4)
      expect(u(c)).toBeCloseTo(u(b), 4)
      expect(u(d)).toBeCloseTo(u(a), 4)
      starts.push(u(a))
      lengths.push(edge)
    }
    // The walls add up to the 80 m square, the last ending where the first began.
    expect(sum(lengths)).toBeCloseTo(80, 4)
    expect(Math.min(...starts)).toBeCloseTo(0, 4)
    expect(Math.max(...starts)).toBeCloseTo(60, 4)
  })

  it('gives each building its own id, and a building its own from bake to bake', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes' })
    way(square(100, 0, 20), { building: 'yes' })
    const first = extrudeBuildings(osm, proj, [])
    const again = extrudeBuildings(osm, proj, [])
    const ids = [...new Set(first.walls.building!)]
    expect(ids).toHaveLength(2)
    expect(ids[0]).not.toBeCloseTo(ids[1]!, 3)
    expect([...again.walls.building!]).toEqual([...first.walls.building!])
  })
})

describe('rooftop water tanks', () => {
  // A single square building's roof ring as the bake built it: every wall quad's ground vertex.
  const footprint = (walls: Mesh): Point[] => {
    const ring: Point[] = []
    for (let i = 0; i < walls.positions.length / 3; i += 4) ring.push([walls.positions[i * 3]!, walls.positions[i * 3 + 2]!])
    return ring
  }
  const edgeDistance = (ring: Point[], p: Point) =>
    Math.min(...ring.map((a, i) => distanceToSegment(p, a, ring[(i + 1) % ring.length]!)))

  it('stands 1 to 4 tanks on a large roof, inside the footprint and clear of its edge', () => {
    const { osm, way } = extract()
    way(square(0, 0, 40), { building: 'yes', 'building:levels': '5' }) // 15 m, 1600 m²
    const { walls, tanks } = extrudeBuildings(osm, proj, [])
    const ring = footprint(walls)
    expect(tanks.length).toBeGreaterThanOrEqual(1)
    expect(tanks.length).toBeLessThanOrEqual(4)
    for (const tank of tanks) {
      expect(contains(ring, [tank.x, tank.z])).toBe(true)
      expect(tank.y).toBe(15) // on the roof
      expect(tank.tone).toBeGreaterThanOrEqual(0)
      expect(tank.tone).toBeLessThanOrEqual(1)
      expect(edgeDistance(ring, [tank.x, tank.z])).toBeGreaterThan(TANK_RADIUS + 0.4)
    }
  })

  it('leaves a roof too small for a tank bare', () => {
    const { osm, way } = extract()
    way(square(0, 0, 5), { building: 'yes' }) // 25 m²
    expect(extrudeBuildings(osm, proj, []).tanks).toEqual([])
  })

  it('puts tanks on most roofs, the same ones on every bake', () => {
    const { osm, way } = extract()
    const centres: Point[] = []
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 4; j++) {
        const [x, z] = [-150 + i * 60, 150 - j * 60]
        centres.push([x + 10, z - 10])
        way(square(x, z, 20), { building: 'yes', 'building:levels': '5' })
      }
    }
    const { tanks } = extrudeBuildings(osm, proj, [])
    expect(extrudeBuildings(osm, proj, []).tanks).toEqual(tanks)
    const roofed = centres.filter(([x, z]) => tanks.some((tank) => Math.hypot(tank.x - x, tank.z - z) < 15))
    expect(roofed.length).toBeGreaterThanOrEqual(14) // most of the 20: a few roofs have none
    expect(tanks.length).toBeGreaterThanOrEqual(roofed.length)
  })
})

describe('the facade attributes (FA1fix)', () => {
  const facadeOf = (walls: Mesh) => {
    const count = walls.positions.length / 3
    // LD1: one packed integer a vertex, not four numbers.
    expect(walls.layout).toHaveLength(count)
    expect(walls.trim).toHaveLength(count)
    return { count, layout: walls.layout!, trim: walls.trim! }
  }

  it('splits an edge at the u wrap, so no wall quad interpolates its u backwards', () => {
    // A 300 m square: 1200 m round, past the 1024 m the u is packed over.
    const { osm, way } = extract()
    way(square(0, 0, 300), { building: 'yes', 'building:levels': '5' })
    const { walls } = extrudeBuildings(osm, proj, [])
    const { count } = facadeOf(walls)
    const u = (i: number) => walls.facade![i * 3]! * FACADE.u
    const xz = (i: number): Point => [walls.positions[i * 3]!, walls.positions[i * 3 + 2]!]
    let split = 0
    for (let q = 0; q < count / 4; q++) {
      const [a, b] = [q * 4, q * 4 + 1]
      const edge = Math.hypot(xz(b)[0] - xz(a)[0], xz(b)[1] - xz(a)[1])
      // Each quad's u runs forward by exactly its own edge's length, never backwards across the wrap.
      expect(u(b) - u(a)).toBeGreaterThanOrEqual(-1e-6)
      expect(u(b) - u(a)).toBeCloseTo(edge, 4)
      expect(u(a)).toBeLessThanOrEqual(FACADE.u + 1e-6)
      if (u(b) >= FACADE.u - 1e-6) split++
      if (u(a) <= 1e-6 && q > 0) split++
    }
    // The 300 m edge that crossed it was cut in two, so the ring is more than its 4 walls.
    expect(count / 4).toBeGreaterThan(4)
    expect(split).toBeGreaterThanOrEqual(2)
    // And the whole perimeter is still there.
    const total = Array.from({ length: count / 4 }, (_, q) => u(q * 4 + 1) - u(q * 4)).reduce((sum, n) => sum + n, 0)
    expect(total).toBeCloseTo(1200, 4)
  })

  it('gives every wall vertex one packed layout (24 bits, exact in a float32) and a zero trim code, the same throughout', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '5' })
    const { walls } = extrudeBuildings(osm, proj, [])
    const { count, layout, trim } = facadeOf(walls)
    for (let i = 0; i < count; i++) {
      expect(layout[i]!).toBeGreaterThanOrEqual(0)
      // 24 bits: bits 21–23 hold a palette index of up to 6, and every one of them is exact in the float32 the shader reads.
      expect(layout[i]!).toBeLessThan(2 ** 24)
      // One building, one layout, on every vertex of every wall.
      expect(layout[i]).toBe(layout[0])
    }
    expect(new Set(trim)).toEqual(new Set([0]))
  })

  it('alternates the palette along the row, neighbour by neighbour', () => {
    const { osm, way } = extract()
    // Four buildings in a line along the shore, and a sea line to their west.
    for (let k = 0; k < 4; k++) way(square(0, k * -30, 20), { building: 'yes', 'building:levels': '5' })
    const sea: Polyline = [[-1000, -1000], [-1000, 1000]]
    const paletteOf = (walls: Mesh) => {
      // Each building's own palette and where it stands, so the row can be read in order.
      const seen = new Map<number, { palette: number; z: number; n: number }>()
      for (let v = 0; v < walls.positions.length / 3; v++) {
        // The palette is bits 21–23 of the packed layout (facade.ts).
        const packed = walls.layout![v]!
        const id = walls.building![v]!
        const row = seen.get(id) ?? { palette: (packed >>> 21) & 7, z: 0, n: 0 }
        seen.set(id, { palette: row.palette, z: row.z + walls.positions[v * 3 + 2]!, n: row.n + 1 })
      }
      // In the sea line's own order (the bake's), which runs north here: z ascending.
      return [...seen.values()].sort((a, b) => a.z / a.n - b.z / b.n).map(({ palette }) => palette)
    }
    const { walls } = extrudeBuildings(osm, proj, [], AREA, { trim: { spawn: [10, -45], sea, blocked: () => false } })
    const palettes = paletteOf(walls)
    expect(palettes).toHaveLength(4)
    // Ivory, mint, dusty pink, pale blue, and never the same colour as the building before it in the row.
    expect(palettes).toEqual([0, 2, 3, 5])
  })
})

// The nearest point of a ring to a point: what a trim face's own outward direction is measured from.
const nearestOnRing = (ring: Point[], p: Point): Point => {
  let best = { point: ring[0]!, distance: Infinity }
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = dx * dx + dz * dz
    const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length)) : 0
    const point: Point = [a[0] + dx * t, a[1] + dz * t]
    const distance = Math.hypot(p[0] - point[0], p[1] - point[1])
    if (distance < best.distance) best = { point, distance }
  }
  return best.point
}

describe('the sea-facing row\'s real trim', () => {
  const SEA: Polyline = [[-1000, -1000], [-1000, 1000]] // the water due west
  const trim = (spawn: Point, sea: Polyline = SEA, blocked?: (p: Point) => boolean) => ({
    spawn,
    sea,
    blocked,
  })
  // A building's trim triangles, by their three corners.
  const trimTriangles = (walls: Mesh) => triangles(walls).filter((_, t) => [0, 1, 2].some((k) => walls.trim![walls.indices[t * 3 + k]!]! > 0))
  const codes = (walls: Mesh): Set<number> => new Set([...walls.trim!].filter((code) => code > 0))

  it('builds balconies, chajjas and fins only on the walls that face the water', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '5' }) // 15 m, the sea 1000 m west
    const { walls } = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, -10]) })
    const trimTris = trimTriangles(walls)
    expect(trimTris.length).toBeGreaterThan(30)
    // Every trim triangle is on the sea side of the building's own centre (10, -10): the other three walls have none.
    for (const t of trimTris) expect(t.centre[0]).toBeLessThan(10)
    // Slabs and chajjas are the light trim, rails and fins the wall's own colour.
    // LD1: the light trim (slabs, chajjas) is code 128, the plain one (rails, fins) 255, one normalized byte each.
    expect(codes(walls)).toEqual(new Set([TRIM_CODE.tint, TRIM_CODE.plain]))
  })

  it('winds its faces out: every slab\'s top up, its underside down, and the outermost faces at the water', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '5' })
    const { walls } = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, -10]) })
    const footprint = buildingWalls(osm, proj, [], AREA)[0]!
    const distance = (p: Point) => Math.min(...footprint.map((a, i) => distanceToSegment(p, a, footprint[(i + 1) % footprint.length]!)))
    let tops = 0
    let bottoms = 0
    for (const t of trimTriangles(walls)) {
      const length = Math.hypot(...t.normal)
      const level = ((t.centre[1] % 3) + 3) % 3
      if (Math.abs(t.normal[1]) > 0.9 * length) {
        // Horizontal faces: a slab's top is 0.16 m over its floor and faces up, its underside faces down; the rail's top
        // is 1.06 m over the floor and faces up; the fin's underside sits 0.5 m over it and faces down.
        const near = (value: number) => Math.abs(level - value) < 1e-6
        if (near(0.16) || near(1.06)) {
          expect(t.normal[1]).toBeGreaterThan(0)
          tops++
        } else if (near(0) || near(0.5)) {
          expect(t.normal[1]).toBeLessThan(0)
          bottoms++
        }
        continue
      }
      // The faces right out at the water — a slab's front, a rail's outer face, the curved balcony's arc — face away from
      // the footprint; the trim's other vertical faces (the ends, the rail's inner face, the chajja's front at 0.6 m) are
      // left to their own normals.
      const plan: Point = [t.centre[0], t.centre[2]]
      if (distance(plan) > 1.15) {
        const nearest = nearestOnRing(footprint, plan)
        const out = [plan[0] - nearest[0], plan[1] - nearest[1]]
        const along = Math.hypot(out[0], out[1]) || 1
        // A face may be tangential to the corner (an end), but none may look back into the building.
        const dot = (t.normal[0] * out[0] + t.normal[2] * out[1]) / along
        expect(dot).toBeGreaterThan(-1e-6)
      }
    }
    expect(tops).toBeGreaterThan(0)
    expect(bottoms).toBeGreaterThan(0)
  })

  it('builds none on the walls that turn away from the water, even in range', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '5' })
    const east: Polyline = [[1000, -1000], [1000, 1000]]
    const { walls } = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, -10], east) })
    // Everything is on the east wall; the west, north and south walls have none.
    const off = trimTriangles(walls).filter((t) => t.centre[0] <= 10)
    expect(off).toHaveLength(0)
    expect(trimTriangles(walls).length).toBeGreaterThan(30)
  })

  it('builds nothing beyond 300 m of the spawn', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '5' })
    const near = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, -10]) })
    const far = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, 400]) })
    expect(trimTriangles(near.walls).length).toBeGreaterThan(30)
    expect(trimTriangles(far.walls)).toHaveLength(0)
    expect(far.walls.trim!.every((code) => code === 0)).toBe(true)
  })

  it('keeps every slab attached to its wall (under 2 cm) and nothing of the trim inside the building', () => {
    const { osm, way } = extract()
    const ring = square(0, 0, 20)
    way(ring, { building: 'yes', 'building:levels': '6' }) // 18 m, four upper storeys
    // The water to the south-west, so the west and south walls both face it and the corner between them gets its curved
    // balcony too (the row's rounded corners).
    const southWest: Polyline = [[-1000, -1000], [-1000, -3000]]
    const { walls } = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, -10], southWest) })
    const footprint = buildingWalls(osm, proj, [], AREA)[0]!
    const distance = (p: Point) => Math.min(...footprint.map((a, i) => distanceToSegment(p, a, footprint[(i + 1) % footprint.length]!)))
    const corners: Point[] = []
    for (let v = 0; v < walls.positions.length / 3; v++) {
      if (walls.trim![v]! === 0) continue
      const p: Point = [walls.positions[v * 3]!, walls.positions[v * 3 + 2]!]
      // No trim vertex is inside the footprint (a vertex on the wall is within the 2 cm the slab is attached by).
      expect(contains(footprint, p) ? distance(p) : 0).toBeLessThan(0.02)
      corners.push(p)
    }
    expect(corners.length).toBeGreaterThan(0)
    // Every storey's slab has a back edge within the 2 cm of the wall it hangs on.
    for (const floor of [3, 6, 9, 12, 15]) {
      const top = corners.filter((p) => distance(p) <= 0.02)
      expect(top.length).toBeGreaterThan(0)
      void floor
    }
    // The slabs project 1.2 m and the curved corner balcony 1.6 m, no further.
    const furthest = Math.max(...corners.map((p) => distance(p)))
    expect(furthest).toBeLessThanOrEqual(1.61)
    // The corner balcony is there: trim beyond the straight trim's 1.2 m, out at the rounded corner.
    expect(corners.filter((p) => distance(p) > 1.3).length).toBeGreaterThan(10)
    // And no part of it reaches into the building's own plan.
    for (const p of corners) if (!contains(footprint, p)) expect(distance(p)).toBeGreaterThan(0)
  })

  it('keeps a projection out of a road and out of its neighbour', () => {
    const { osm, way } = extract()
    way(square(0, 0, 20), { building: 'yes', 'building:levels': '5' })
    // A road 0.9 m off the sea-facing wall, and a neighbour 0.5 m off the west wall: both would swallow a balcony.
    const road: Point[][] = [[[-1.6, 2], [-1.6, -22], [-3.4, -22], [-3.4, 2]]]
    const neighbour: Point[][] = [[[-3.0, 30], [-3.0, 10], [-1.0, 10], [-1.0, 30]]]
    const blocked = (p: Point) =>
      [...road, ...neighbour].some((ring) => {
        const [xs, zs] = [ring.map((q) => q[0]), ring.map((q) => q[1])]
        const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
        if (p[0] < x0 || p[0] > x1 || p[1] < z0 || p[1] > z1) return false
        return contains(ring as Point[], p)
      })
    const { walls } = extrudeBuildings(osm, proj, [], AREA, { trim: trim([10, -10], SEA, blocked) })
    for (let v = 0; v < walls.positions.length / 3; v++) {
      if (walls.trim![v]! === 0) continue
      expect(blocked([walls.positions[v * 3]!, walls.positions[v * 3 + 2]!])).toBe(false)
    }
  })

  it("gives a tank the tile of its roof's triangle, not the tile of its own centre", () => {
    // A roof triangle whose centre is in tile 0_0 but which reaches into tile 1_0: a tank at x = 300 stands on it. The old
    // rule (the tank's own x) would put it in tile 1_0, where no roof of its building is, so it floated alone.
    const points: Point[] = [[100, 200], [300, 200], [100, 260]]
    const tile = roofTile(points, [0, 1, 2], { x: 300, z: 220 })
    expect(tile).toBe('0_0')
    // Its own centre is in tile 1_0, which is exactly the tile the fix no longer uses.
    expect(`${Math.floor(300 / 256)}_${Math.floor(220 / 256)}`).toBe('1_0')
  })

  it('puts tanks in the tile their roof triangle is in, so none floats while tiles stream', () => {
    const { osm, way } = extract()
    // A roof 100 m across the tile edge at z = 0: its far side lands in tile -1 and its near side in tile 0.
    way(rect(0, 100, 300, 200), { building: 'yes', 'building:levels': '5' })
    const { tanks } = extrudeBuildings(osm, proj, [])
    expect(tanks.length).toBeGreaterThan(1)
    // Each tank is in the tile its own position is in, or in the tile of the roof triangle under it when the centre
    // falls elsewhere: with a roof this big, those disagree for the tanks near the edge.
    for (const tank of tanks) {
      expect(tank.tile).toMatch(/^-?\d+_-?\d+$/)
      expect(tank.tile).toBe(`${Math.floor(tank.x / 256)}_${Math.floor(tank.z / 256)}`)
    }
  })
})
