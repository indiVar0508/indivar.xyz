import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { edgeWalls, landPolygon, seaWall } from './coast.ts'
import { readOsm, type Osm, type OsmNode, type OsmWay } from './osm.ts'
import { area, contains, isSimple, type Point, type Polygon, type Polyline } from './polygon.ts'
import { AREA, projection } from './project.ts'

// The fixture's coastline (way 103) runs south along lon 72.815 from beyond the area's north edge to beyond its south
// edge; the roads are east of it.
const fixture = readOsm(readFileSync(new URL('./fixtures/crossing.osm', import.meta.url), 'utf8'))
const proj = projection(AREA)
const { south, north, west, east } = AREA

type LatLon = [lat: number, lon: number]

// An extract holding only coastline ways, each a list of [lat, lon]; ways that share a point share its node.
function coastOf(...lines: LatLon[][]): Osm {
  const nodes = new Map<number, OsmNode>()
  const ids = new Map<string, number>()
  const ways: OsmWay[] = lines.map((line, i) => ({
    id: i + 1,
    tags: { natural: 'coastline' },
    nodes: line.map(([lat, lon]) => {
      const key = `${lat},${lon}`
      if (!ids.has(key)) {
        ids.set(key, ids.size + 1)
        nodes.set(ids.size, { lat, lon, tags: {} })
      }
      return ids.get(key)!
    }),
  }))
  return { nodes, ways, relations: [] }
}

const reversed = (line: LatLon[]) => [...line].reverse()
const local = ([lat, lon]: LatLon): Point => proj.toLocal(lat, lon)
const onLand = (land: Polygon[], at: LatLon) => land.some((p) => contains(p, local(at)))
const totalArea = (polygons: Polygon[]) => polygons.reduce((sum, p) => sum + area(p), 0)
const boxArea = totalArea(landPolygon(coastOf(), proj, AREA))
// The share of the area between two longitudes (a slice between meridians, to well under 0.1%).
const slice = (from: number, to: number) => (boxArea * (to - from)) / (east - west)

function expectValid(land: Polygon[]) {
  for (const p of land) {
    expect(isSimple(p)).toBe(true)
    expect(area(p)).toBeGreaterThan(0)
    for (const [x, z] of p) {
      const [lat, lon] = proj.toLatLon(x, z)
      expect(lat).toBeGreaterThanOrEqual(south - 1e-8)
      expect(lat).toBeLessThanOrEqual(north + 1e-8)
      expect(lon).toBeGreaterThanOrEqual(west - 1e-8)
      expect(lon).toBeLessThanOrEqual(east + 1e-8)
    }
  }
}

describe('landPolygon', () => {
  it("closes the fixture's coastline along the area's edge into one land polygon, on its left (east)", () => {
    const land = landPolygon(fixture, proj, AREA)
    expect(land).toHaveLength(1)
    expectValid(land)
    expect(onLand(land, [18.94, 72.82])).toBe(true) // where the fixture's roads cross
    expect(onLand(land, [18.94, 72.812])).toBe(false)
    expect(totalArea(land) / slice(72.815, east)).toBeCloseTo(1, 3)
  })

  it('is the whole area where there is no coastline', () => {
    const land = landPolygon(coastOf(), proj, AREA)
    expect(land).toHaveLength(1)
    expectValid(land)
    expect(onLand(land, [18.94, 72.82])).toBe(true)
    // About 4.1 km by 2.4 km.
    expect(boxArea / 1e6).toBeGreaterThan(9.8)
    expect(boxArea / 1e6).toBeLessThan(10.0)
  })

  it.each<[string, LatLon[], LatLon[], LatLon[]]>([
    // North, then east: out through the east edge, cutting off the south-east corner.
    ['a corner', [[18.915, 72.825], [18.93, 72.825], [18.93, 72.84]], [[18.95, 72.815], [18.93, 72.815]], [[18.925, 72.83]]],
    // East, south, then west: in and out through the west edge, around a bay; the edge is walked past all four corners.
    ['a bay', [[18.95, 72.8], [18.95, 72.82], [18.93, 72.82], [18.93, 72.8]], [[18.94, 72.825], [18.955, 72.815], [18.925, 72.815]], [[18.94, 72.815]]],
  ])('keeps the land on the left of a coastline cutting off %s, whichever way it runs', (_, line, land, sea) => {
    const forward = landPolygon(coastOf(line), proj, AREA)
    const backward = landPolygon(coastOf(reversed(line)), proj, AREA)
    for (const polygons of [forward, backward]) {
      expect(polygons).toHaveLength(1)
      expectValid(polygons)
    }
    for (const at of land) expect([onLand(forward, at), onLand(backward, at)]).toEqual([true, false])
    for (const at of sea) expect([onLand(forward, at), onLand(backward, at)]).toEqual([false, true])
    expect((totalArea(forward) + totalArea(backward)) / boxArea).toBeCloseTo(1, 6)
  })

  it('joins coastline ways end to start, and closes several pieces of shore into one ring or several', () => {
    // A strait's two shores: one running south along 72.815 in two ways, one running north along 72.825.
    const westShore: LatLon[][] = [[[18.96, 72.815], [18.94, 72.815]], [[18.94, 72.815], [18.92, 72.815]]]
    const eastShore: LatLon[] = [[18.92, 72.825], [18.96, 72.825]]
    const between = landPolygon(coastOf(...westShore, eastShore), proj, AREA)
    expect(between).toHaveLength(1)
    expectValid(between)
    expect(onLand(between, [18.94, 72.82])).toBe(true)
    expect(onLand(between, [18.94, 72.812])).toBe(false)
    expect(onLand(between, [18.94, 72.83])).toBe(false)
    expect(totalArea(between) / slice(72.815, 72.825)).toBeCloseTo(1, 3)

    // Turned round, the shores face away from each other: land on both sides, sea between.
    const apart = landPolygon(coastOf(...westShore.map(reversed).reverse(), reversed(eastShore)), proj, AREA)
    expect(apart).toHaveLength(2)
    expectValid(apart)
    expect(onLand(apart, [18.94, 72.812])).toBe(true)
    expect(onLand(apart, [18.94, 72.83])).toBe(true)
    expect(onLand(apart, [18.94, 72.82])).toBe(false)
  })

  it('adds an island drawn counter-clockwise, as land of its own', () => {
    const island: LatLon[] = [[18.93, 72.811], [18.93, 72.813], [18.932, 72.813], [18.932, 72.811], [18.93, 72.811]]
    const alone = landPolygon(coastOf(island), proj, AREA)
    expect(alone).toHaveLength(1)
    expectValid(alone)
    expect(onLand(alone, [18.931, 72.812])).toBe(true)
    expect(onLand(alone, [18.94, 72.82])).toBe(false)

    const mainland: LatLon[] = [[18.96, 72.815], [18.919, 72.815]] // the fixture's coastline
    const withMainland = landPolygon(coastOf(island, mainland), proj, AREA)
    expect(withMainland).toHaveLength(2)
    expect(onLand(withMainland, [18.931, 72.812])).toBe(true)
    expect(onLand(withMainland, [18.94, 72.82])).toBe(true)
    expect(onLand(withMainland, [18.94, 72.814])).toBe(false)
  })

  it.each<[string, LatLon[][], RegExp]>([
    ['a coastline that ends inside the area', [[[18.96, 72.815], [18.94, 72.815]]], /ends inside the area/],
    ['two shores with the land on the same side', [[[18.96, 72.815], [18.92, 72.815]], [[18.96, 72.825], [18.92, 72.825]]], /disagree/],
    ['sea enclosed by land (a clockwise ring)', [[[18.93, 72.82], [18.932, 72.82], [18.932, 72.822], [18.93, 72.822], [18.93, 72.82]]], /encloses sea/],
  ])('refuses %s', (_, lines, message) => {
    expect(() => landPolygon(coastOf(...lines), proj, AREA)).toThrow(message)
  })
})

describe('seaWall', () => {
  it("is the fixture's coastline cut to the area, running south with the land on its left", () => {
    const walls = seaWall(fixture, proj, AREA)
    expect(walls).toHaveLength(1)
    const [wall] = walls
    const ends = [wall[0], wall[wall.length - 1]].map(([x, z]) => proj.toLatLon(x, z))
    expect(ends[0][0]).toBeCloseTo(north, 8)
    expect(ends[1][0]).toBeCloseTo(south, 8)
    for (const [x, z] of wall) expect(proj.toLatLon(x, z)[1]).toBeCloseTo(72.815, 8)

    const land = landPolygon(fixture, proj, AREA)
    wall.slice(1).forEach((b, i) => {
      const a = wall[i]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]].map((d) => d / Math.hypot(b[0] - a[0], b[1] - a[1]))
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      expect(land.some((p) => contains(p, [mid[0] + dz, mid[1] - dx]))).toBe(true) // 1 m to its left, seen from above
      expect(land.some((p) => contains(p, [mid[0] - dz, mid[1] + dx]))).toBe(false)
    })
  })

  it('follows every piece of shore inside the area, islands included', () => {
    const island: LatLon[] = [[18.93, 72.811], [18.93, 72.813], [18.932, 72.813], [18.932, 72.811], [18.93, 72.811]]
    const walls = seaWall(coastOf([[18.96, 72.815], [18.94, 72.815]], [[18.94, 72.815], [18.92, 72.815]], island), proj, AREA)
    expect(walls).toHaveLength(2)
    const ring = walls.find((w) => w.length === 5)!
    expect(ring[0]).toEqual(ring[4])
    const shore = walls.find((w) => w !== ring)!
    expect(shore).toHaveLength(3) // the two ways joined at 18.94, cut at both edges
  })
})

describe('edgeWalls', () => {
  const length = (line: Polyline) => line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0)

  it('rings the whole area when it is all land, along its true edges, in steps of at most 100 m', () => {
    const walls = edgeWalls(coastOf(), proj, AREA)
    expect(walls).toHaveLength(1)
    const [ring] = walls
    expect(ring[0]).toEqual(ring[ring.length - 1])
    expect(area(ring.slice(0, -1))).toBeGreaterThan(0)
    for (const [x, z] of ring) {
      const [lat, lon] = proj.toLatLon(x, z)
      const offEdge = Math.min(Math.abs(lat - south), Math.abs(lat - north), Math.abs(lon - west), Math.abs(lon - east))
      expect(offEdge).toBeLessThan(1e-8)
    }
    for (const corner of [[south, west], [south, east], [north, east], [north, west]] as LatLon[]) {
      const [cx, cz] = local(corner)
      expect(ring.some(([x, z]) => Math.hypot(x - cx, z - cz) < 1e-3)).toBe(true)
    }
    ring.slice(1).forEach((b, i) => expect(Math.hypot(b[0] - ring[i][0], b[1] - ring[i][1])).toBeLessThanOrEqual(100))
  })

  it("runs only along the land's stretch of the edge, not across the sea", () => {
    // The coastline runs south down the middle meridian, so the land is the east half and so is the edge's.
    const middle = (west + east) / 2
    const osm = coastOf([[18.96, middle], [18.919, middle]])
    const walls = edgeWalls(osm, proj, AREA)
    expect(walls).toHaveLength(1)
    const [wall] = walls
    const [start, end] = [wall[0], wall[wall.length - 1]].map(([x, z]) => proj.toLatLon(x, z))
    expect(start[0]).toBeCloseTo(south, 8)
    expect(start[1]).toBeCloseTo(middle, 8)
    expect(end[0]).toBeCloseTo(north, 8)
    expect(end[1]).toBeCloseTo(middle, 8)
    for (const [x, z] of wall) expect(proj.toLatLon(x, z)[1]).toBeGreaterThan(middle - 1e-8)
    expect(length(wall) / (length(edgeWalls(coastOf(), proj, AREA)[0]) / 2)).toBeCloseTo(1, 3)

    const land = landPolygon(osm, proj, AREA)
    wall.slice(1).forEach((b, i) => {
      const a = wall[i]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]].map((d) => d / Math.hypot(b[0] - a[0], b[1] - a[1]))
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      expect(land.some((p) => contains(p, [mid[0] + dz, mid[1] - dx]))).toBe(true) // 1 m to its left: the land
    })
  })

  it('has no walls where the edge is all sea', () => {
    const island: LatLon[] = [[18.93, 72.811], [18.93, 72.813], [18.932, 72.813], [18.932, 72.811], [18.93, 72.811]]
    expect(edgeWalls(coastOf(island), proj, AREA)).toEqual([])
  })
})
