// The sea face's cross-section from the seaward kerb out: the promenade, the sitting wall and the revetment, the two
// returns that close its ends, and the shoreline the land is cut back to them from. Geometry is built from one kerb
// line, so the tests use a straight one (4.5 m left of a northbound carriageway, running south) as the real stretch has,
// and the snapshot for the real chain.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { WATER_LEVEL } from '../../src/world/format.ts'
import type { Mesh } from './buildings.ts'
import { readOsm } from './osm.ts'
import { buildingWalls } from './buildings.ts'
import { seaWall } from './coast.ts'
import { distanceToSegment, type Point, type Polyline } from './polygon.ts'
import { AREA, projection } from './project.ts'
import { buildRoads } from './roads.ts'
import {
  chainOf,
  crossingSegments,
  isSimpleLine,
  pointAlong,
  PROMENADE_HEIGHT,
  PROMENADE_WIDTH,
  REVETMENT_EDGE_Y,
  REVETMENT_WIDTH,
  seaface,
  seafaceLines,
  type SeaFace,
  seaSideChain,
  seawardAt,
  seawardKerb,
  stationOf,
  STRETCH_END,
  STRETCH_WAYS,
  RETURN_THICKNESS,
  WALL_ABOVE,
  WALL_TOP,
  WALL_WIDTH,
} from './seaface.ts'

type Triangle = [number, number, number][]
function triangles(mesh: Mesh): Triangle[] {
  const out: Triangle[] = []
  for (let t = 0; t < mesh.indices.length; t += 3) {
    out.push(
      [0, 1, 2].map((k) => {
        const i = mesh.indices[t + k] * 3
        return [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]] as [number, number, number]
      }),
    )
  }
  return out
}
function normal([a, b, c]: Triangle): [number, number, number] {
  const [u, v] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const length = Math.hypot(...n)
  return n.map((x) => x / length) as [number, number, number]
}
// The topmost surface of a mesh at a ground point, or null if the mesh does not cover it.
function topAt(mesh: Mesh, [x, z]: Point): number | null {
  let best: number | null = null
  for (const t of triangles(mesh)) {
    const [a, b, c] = t
    const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
    if (Math.abs(det) < 1e-9) continue
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det
    if (l1 < -1e-9 || l2 < -1e-9 || 1 - l1 - l2 < -1e-9) continue
    const y = l1 * a[1] + l2 * b[1] + (1 - l1 - l2) * c[1]
    best = best === null ? y : Math.max(best, y)
  }
  return best
}
// How many of a mesh's triangles cover a ground point in plan, strictly inside them (an edge shared by two is not a
// point of either).
function coversStrictly(mesh: Mesh, [x, z]: Point): number {
  let count = 0
  for (const t of triangles(mesh)) {
    const [a, b, c] = t
    const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
    if (Math.abs(det) < 1e-9) continue
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det
    if (l1 > 1e-7 && l2 > 1e-7 && 1 - l1 - l2 > 1e-7) count++
  }
  return count
}
const between = (a: Point, c: Point, u: number, width: number): Point => {
  const t = u / width
  return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t]
}
const lengthOf = (line: Polyline) => line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i][0], b[1] - line[i][1]), 0)
const pointAlongLine = (line: Polyline, s: number): Point => {
  let walked = 0
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (s <= walked + length || i === line.length - 2) {
      const t = Math.max(0, Math.min(1, (s - walked) / length))
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    }
    walked += length
  }
  return line[0]
}
// A point `out` metres seaward of the kerb at z = 50: the kerb runs south, so its right is the sea (west).
const seawardOf = (out: number): Point => [-4.5 - out, 50]

// A carriageway northbound along x = 0 from z = 100 (south) to z = 0 (north): the sea is 4.5 m to its left (west).
const chain = chainOf([
  [0, 100],
  [0, 0],
])
// Its seaward kerb: 4.5 m west of the centreline, running the other way (north to south), as osm2streets draws it.
const kerbLine: Polyline = [
  [-4.5, 0],
  [-4.5, 100],
]
// The shoreline 30 m beyond the kerb, running south with the land on its left, as the snapshot's coastline does.
const coast: Polyline[] = [
  [
    [-34.5, -60],
    [-34.5, 160],
  ],
]

describe('the chain of sea-side ways', () => {
  const snapshot = readOsm(gunzipSync(readFileSync(new URL('../../world/mumbai/osm/marine-drive-2026-11-28.osm.gz', import.meta.url))).toString('utf8'))
  const real = seaSideChain(snapshot, projection(AREA))

  it('runs the sea-side carriageway from Nariman Point north, with the bay on its left', () => {
    expect(real.ways.length).toBe(17)
    expect(real.length).toBeGreaterThan(3300)
    expect(real.length).toBeLessThan(3500)
    const mid = pointAlong(real, 600)
    const [sx, sz] = seawardAt(real, 600)
    expect(stationOf(real, [mid[0] + sx * 10, mid[1] + sz * 10]).lateral).toBeCloseTo(10, 6)
    expect(stationOf(real, [mid[0] - sx * 10, mid[1] - sz * 10]).lateral).toBeCloseTo(-10, 6)
  })

  it('names the ways of the classic stretch, Nariman Point to the Coastal Road reclamation', () => {
    expect(STRETCH_WAYS).toEqual([
      1190354053, 22846055, 1444852909, 1503296248, 1422597186, 1444852910, 1136639104, 1136639105, 1444852911,
      1453296553, 1136629034, 1444852906, 1444852905, 1558097379, 1558097378, 1136622918,
    ])
    expect(STRETCH_END).toBeGreaterThan(1500)
    expect(STRETCH_END).toBeLessThan(1600)
    for (const id of STRETCH_WAYS) expect(real.ways).toContain(id)
    // The stretch ends inside the last of its ways, not at the chain's end.
    expect(STRETCH_WAYS[STRETCH_WAYS.length - 1]).toBe(real.ways[real.ways.length - 2])
  })
})

describe('the cross-section', () => {
  const face = seaface(chain, [kerbLine], coast)
  const lines = seafaceLines(kerbLine)

  it('runs the promenade 8 m from the seaward kerb, raised 0.15 m like the pavements', () => {
    expect(PROMENADE_WIDTH).toBeGreaterThanOrEqual(7)
    expect(PROMENADE_WIDTH).toBeLessThanOrEqual(9)
    expect(PROMENADE_HEIGHT).toBeCloseTo(0.15, 6)
    for (let d = 0.5; d < PROMENADE_WIDTH; d += 0.5) expect(topAt(face.promenade, seawardOf(d))).toBeCloseTo(PROMENADE_HEIGHT, 6)
    // The kerb face climbs from the road to the promenade, on the road's side.
    const kerbFaces = triangles(face.promenade).filter((t) => t.every(([x]) => Math.abs(x + 4.5) < 1e-6))
    expect(kerbFaces.length).toBeGreaterThan(0)
    for (const t of kerbFaces) expect(normal(t)[0]).toBeGreaterThan(0.9) // faces east, back at the road
  })

  it('puts a sitting wall 0.72 m high (round 1’s 0.6 lifted 20%) and 0.6 m wide on the promenade edge, rounded on top', () => {
    expect(WALL_WIDTH).toBeCloseTo(0.6, 6)
    expect(WALL_ABOVE).toBeCloseTo(0.72, 6)
    const crest = PROMENADE_HEIGHT + WALL_ABOVE
    expect(topAt(face.wall, seawardOf(PROMENADE_WIDTH + WALL_WIDTH / 2))).toBeCloseTo(crest, 6)
    // The promenade-side edge of the crest is lower than its middle: it is rolled, not square.
    expect(topAt(face.wall, seawardOf(PROMENADE_WIDTH + 0.01))!).toBeLessThan(crest)
    expect(topAt(face.wall, seawardOf(PROMENADE_WIDTH + 0.3))).toBeCloseTo(crest, 6)
    expect(topAt(face.wall, seawardOf(PROMENADE_WIDTH + 0.59))).toBeCloseTo(crest, 6)
  })

  it('stands the sitting wall in the collision as a box: front, top, back and both ends', () => {
    // The box's faces: its front on the promenade's edge (x = -12.5), its back on the wall's seaward face (-13.1), its
    // top at the crest, and a face at each end.
    const faces = triangles(face.wallCollision)
    const near = (v: number, to: number) => Math.abs(v - to) < 1e-6
    const front = faces.filter((t) => t.every(([x]) => near(x, -4.5 - PROMENADE_WIDTH)))
    const back = faces.filter((t) => t.every(([x]) => near(x, -4.5 - PROMENADE_WIDTH - WALL_WIDTH)))
    const top = faces.filter((t) => t.every(([, y]) => near(y, WALL_TOP)))
    const ends = faces.filter((t) => t.every(([, , z]) => near(z, 0) || near(z, 100)))
    for (const [name, list] of [
      ['front', front],
      ['back', back],
      ['top', top],
      ['ends', ends],
    ] as [string, Triangle[]][]) expect(list.length, `the box's ${name}`).toBeGreaterThan(0)
    for (const t of front) expect(normal(t)[0]).toBeGreaterThan(0.9) // towards the promenade
    for (const t of back) expect(normal(t)[0]).toBeLessThan(-0.9) // towards the sea
    for (const t of top) expect(normal(t)[1]).toBeGreaterThan(0.9)
    // It reaches the ground and the crest everywhere, so nothing can pass under or over it.
    for (const [name, list] of [
      ['front', front],
      ['back', back],
    ] as [string, Triangle[]][]) {
      expect(Math.min(...list.flatMap((t) => t.map(([, y]) => y))), name).toBeCloseTo(0, 6)
      expect(Math.max(...list.flatMap((t) => t.map(([, y]) => y))), name).toBeCloseTo(WALL_TOP, 6)
    }
  })

  it('slopes a 12 m revetment from the wall top down below the water at its outer edge', () => {
    expect(REVETMENT_WIDTH).toBeGreaterThanOrEqual(10)
    expect(REVETMENT_EDGE_Y).toBeLessThan(WATER_LEVEL)
    for (let d = PROMENADE_WIDTH + WALL_WIDTH + 0.1; d < PROMENADE_WIDTH + WALL_WIDTH + REVETMENT_WIDTH - 0.2; d += 0.5) {
      const y = topAt(face.revetment, seawardOf(d))
      expect(y).not.toBeNull()
      expect(y!).toBeLessThanOrEqual(PROMENADE_HEIGHT + WALL_ABOVE + 1e-6)
      expect(y!).toBeGreaterThanOrEqual(REVETMENT_EDGE_Y - 1e-6)
    }
    // Its outer edge is under water.
    expect(topAt(face.revetment, seawardOf(PROMENADE_WIDTH + WALL_WIDTH + REVETMENT_WIDTH - 0.05))!).toBeLessThan(WATER_LEVEL)
    const ys = triangles(face.revetment).flatMap((t) => t.map(([, y]) => y))
    expect(Math.min(...ys)).toBeCloseTo(REVETMENT_EDGE_Y, 6)
    for (const t of triangles(face.revetment)) expect(normal(t)[1]).toBeGreaterThan(0)
  })

  it('has no bare flat ground between the kerb and the wall', () => {
    for (let d = 0.05; d < PROMENADE_WIDTH + WALL_WIDTH; d += 0.25) {
      const top = Math.max(topAt(face.promenade, seawardOf(d)) ?? -Infinity, topAt(face.wall, seawardOf(d)) ?? -Infinity)
      expect(top).toBeGreaterThan(PROMENADE_HEIGHT - 1e-6)
    }
  })

  it('lines up the kerb, the wall and the revetment edge, each the same distance from the kerb throughout', () => {
    for (const line of [lines.kerb, lines.wall, lines.revetment]) expect(line).toHaveLength(2)
    expect(lines.wall).toEqual([
      [-13.1, 0],
      [-13.1, 100],
    ])
    expect(lines.revetment).toEqual([
      [-25.1, 0],
      [-25.1, 100],
    ])
    // The kerb, its promenade edge and the wall's seaward face are a point each, so the cross-section can be swept.
    expect(face.inner).toEqual([
      [-12.5, 0],
      [-12.5, 100],
    ])
  })

  it('hands the shore back with the wall standing in for the coastline along the stretch', () => {
    // One piece: the coast in, round the revetment's end edge, along the wall, and out again to the coast.
    expect(face.boundary).toHaveLength(1)
    const [boundary] = face.boundary
    const wallStart = boundary.findIndex(([x]) => Math.abs(x + 13.1) < 1e-6)
    expect(wallStart).toBeGreaterThan(0)
    expect(boundary[wallStart - 1][0]).toBeCloseTo(-25.1, 6) // the revetment's end edge, off to seaward
    // The stretch's part of the coastline keeps its old 1 m sea wall: it is cut out of the pieces drawn there.
    expect(face.seawall).toHaveLength(2)
    expect(lengthOf(face.seawall[0]) + lengthOf(face.seawall[1])).toBeCloseTo(lengthOf(coast[0]) - 100, 6)
  })

  it('closes both ends on the land’s own seam, with a return wall from the old sea wall to the new one', () => {
    // Each seam runs from the new wall's seaward corner, out along the revetment's end edge, to where the coastline and
    // its old sea wall end.
    // Stored in the land boundary's direction: the north one comes in from the coast, the south one goes out to it.
    expect(face.seams).toEqual([
      [
        [-34.5, 0],
        [-25.1, 0],
        [-13.1, 0],
      ],
      [
        [-13.1, 100],
        [-25.1, 100],
        [-34.5, 100],
      ],
    ])
    // The return stands on the seam: its seaward face on it, its top the sitting wall's, and its sill down the revetment's
    // end edge to below the water, so the revetment's end is closed too.
    const all = triangles(face.wall)
    expect(Math.min(...all.flatMap((t) => t.map(([, y]) => y)))).toBeCloseTo(REVETMENT_EDGE_Y, 6)
    expect(Math.max(...all.flatMap((t) => t.map(([, y]) => y)))).toBeCloseTo(WALL_TOP, 6)
    // The sill: at the coast end the return's face reaches from below the water to the sitting wall's top, so it closes
    // the old sea wall's junction and the gap under the revetment's edge in one.
    for (const seam of face.seams) {
      // Stored in the boundary's direction, so the coast end is the first seam in one and the last in the other.
      const coast = seam.reduce((a, b) => (Math.abs(b[0] + 34.5) < Math.abs(a[0] + 34.5) ? b : a))
      const ys = all.flatMap((t) => t.filter(([vx, , vz]) => Math.hypot(vx - coast[0], vz - coast[1]) < 1e-6).map(([, y]) => y))
      expect(ys.length, `the return's face at the coast, x ${coast[0]}`).toBeGreaterThan(0)
      expect(Math.min(...ys), `the sill at the coast, x ${coast[0]}`).toBeCloseTo(REVETMENT_EDGE_Y, 6)
      expect(Math.max(...ys)).toBeCloseTo(WALL_TOP, 6)
    }
    // The barrier's plan path starts at the old sea wall's north end, goes round both returns, and ends at its south.
    expect(face.barrier[0]).toEqual([-34.5, 0])
    expect(face.barrier[face.barrier.length - 1]).toEqual([-34.5, 100])
    expect(face.barrier).toContainEqual([-12.5, 0])
    expect(face.barrier).toContainEqual([-12.5, 100])
  })

  it("keeps every mesh's triangles facing out", () => {
    for (const t of triangles(face.promenade)) expect(normal(t)[1]).toBeGreaterThanOrEqual(-1e-9)
    for (const t of triangles(face.wall)) expect(normal(t)[1]).toBeGreaterThanOrEqual(-1e-9)
    for (const t of triangles(face.revetment)) expect(normal(t)[1]).toBeGreaterThan(0)
  })

  it('cuts the stretch out of the kerb the pavements may still run along, both shared endpoints kept', () => {
    const joined: Polyline = [
      [-4.5, 0],
      [-4.5, 50],
      [-4.5, 100],
      [-70, 120],
      [-90, 150],
    ]
    const cut = seaface(chain, [joined], coast)
    expect(cut.lines.kerb).toEqual([
      [-4.5, 0],
      [-4.5, 50],
      [-4.5, 100],
    ])
    // The pavement keeps the kerb outside the stretch, from the stretch's own last point on: the 20 m after the
    // stretch is not lost, and neither is the segment up to its first.
    expect(cut.pavementKerbs[0]).toEqual([
      [-4.5, 100],
      [-70, 120],
      [-90, 150],
    ])
  })

  it('measures the stretch from the station, not the kerb', () => {
    expect(stationOf(chain, [-4.5, 50]).s).toBeCloseTo(50, 6)
    expect(stationOf(chain, [-4.5, 50]).lateral).toBeCloseTo(4.5, 6)
    expect(stationOf(chain, [-4.5, 50]).d).toBeCloseTo(4.5, 6)
    expect(stationOf(chain, [4.5, 50]).lateral).toBeCloseTo(-4.5, 6)
    expect(pointAlong(chain, 25)).toEqual([0, 75])
    expect(seawardAt(chain, 25)).toEqual([-1, 0])
    expect(seawardKerb(chain, [kerbLine]).kerb).toEqual(kerbLine)
    expect(seawardKerb(chain, [kerbLine]).source.from).toBe(0)
    expect(seawardKerb(chain, [kerbLine]).source.to).toBe(1)
  })
})

describe('the real stretch’s lines and bands', () => {
  let real: SeaFace

  beforeAll(() => {
    const osm = readOsm(gunzipSync(readFileSync(new URL('../../world/mumbai/osm/marine-drive-2026-11-28.osm.gz', import.meta.url))).toString('utf8'))
    const proj = projection(AREA)
    const roads = buildRoads(osm, proj, AREA, buildingWalls(osm, proj, []))
    real = seaface(seaSideChain(osm, proj), roads.kerbs, seaWall(osm, proj))
  }, 180_000)

  it('offsets the wall and the revetment from the kerb, not by chaining their offsets', () => {
    const lines = seafaceLines(kerbLine)
    expect(distanceToSegment(lines.wall[0], lines.kerb[0], lines.kerb[1])).toBeCloseTo(PROMENADE_WIDTH + WALL_WIDTH, 6)
    expect(distanceToSegment(lines.revetment[0], lines.kerb[0], lines.kerb[1])).toBeCloseTo(PROMENADE_WIDTH + WALL_WIDTH + REVETMENT_WIDTH, 6)
  })

  it('exports three lines that do not cross themselves, though the drawn kerb zigzags', () => {
    expect(crossingSegments(real.lines.kerb)).toBeNull()
    expect(crossingSegments(real.lines.wall)).toBeNull()
    expect(crossingSegments(real.lines.revetment)).toBeNull()
    for (const line of [real.lines.kerb, real.lines.wall, real.lines.revetment, real.inner]) expect(isSimpleLine(line)).toBe(true)
  })

  it('builds each band of the wall and the revetment without a triangle folded over another', () => {
    // Every point of the wall's band (the 0.6 m between the promenade's edge and the wall's seaward face) is inside one
    // triangle, not two, and the revetment's slope likewise: a fold would put two there.
    const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
    for (let i = 0; i + 1 < real.lines.kerb.length; i++) {
      for (const t of [0.1, 0.5, 0.9]) {
        for (const u of [0.02, 0.02, 0.1, 0.3, 0.5, 0.58]) {
          const q = lerp(between(real.inner[i], real.lines.wall[i], u, WALL_WIDTH), between(real.inner[i + 1], real.lines.wall[i + 1], u, WALL_WIDTH), t)
          expect(coversStrictly(real.wall, q), `the wall at ${i}, ${t}, ${u} m in`).toBe(1)
        }
        for (const u of [0.1, 4, 8, 11.5]) {
          const q = lerp(between(real.lines.wall[i], real.lines.revetment[i], u, REVETMENT_WIDTH), between(real.lines.wall[i + 1], real.lines.revetment[i + 1], u, REVETMENT_WIDTH), t)
          expect(coversStrictly(real.revetment, q), `the revetment at ${i}, ${t}, ${u} m out`).toBeLessThanOrEqual(1)
        }
      }
    }
  })
})
