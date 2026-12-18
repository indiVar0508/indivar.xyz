import { describe, expect, it } from 'vitest'
import type { Osm, OsmNode, Tags } from './osm.ts'
import { area, type Point, type Polygon } from './polygon.ts'
import { AREA, projection } from './project.ts'
import type { RoadEdge } from './roads.ts'
import { faces, portalWalls, slab } from './walls.ts'

const proj = projection(AREA)
const LON = 72.82
// Nodes 1, 2, 3 run north along LON; node 4 is east of node 2.
const nodes = new Map<number, OsmNode>([
  [1, { lat: 18.94, lon: LON, tags: {} }],
  [2, { lat: 18.9405, lon: LON, tags: {} }],
  [3, { lat: 18.941, lon: LON, tags: {} }],
  [4, { lat: 18.9405, lon: LON + 0.0005, tags: {} }],
])
const at = (id: number): Point => proj.toLocal(nodes.get(id)!.lat, nodes.get(id)!.lon)
const way = (id: number, ids: number[], tags: Tags) => ({ id, nodes: ids, tags })
const edge = (from: Point, to: Point): RoadEdge => ({
  from: 0,
  to: 0,
  way: 10,
  parent: 10,
  highway: 'residential',
  lanes: 2,
  oneway: false,
  dir: 0,
  lanesForward: 1,
  lanesBackward: 1,
  cls: 4,
  points: [from, to],
})
// A road 6 m wide along the meridian, from z0 to z1 (z1 north of z0, so smaller).
const strip = (z0: number, z1: number): Polygon => [[at(1)[0] - 3, z0], [at(1)[0] + 3, z0], [at(1)[0] + 3, z1], [at(1)[0] - 3, z1]]

describe('portalWalls', () => {
  it('span a road where it goes on into a tunnel, across it at the meeting point', () => {
    const osm: Osm = { nodes, relations: [], ways: [way(10, [1, 2], { highway: 'residential' }), way(11, [2, 3], { highway: 'residential', tunnel: 'yes', layer: '-1' })] }
    const surface = strip(at(1)[1], at(2)[1])
    expect(area(surface)).toBeGreaterThan(0)
    const walls = portalWalls(osm, proj, { surfaces: [surface], graph: { nodes: [at(1), at(2)], edges: [edge(at(1), at(2))] } })
    expect(walls).toHaveLength(1)
    const [a, b] = walls[0]
    // Across the road (east-west), through the meeting point, a little wider than the road.
    expect(a[1]).toBeCloseTo(at(2)[1], 3)
    expect(b[1]).toBeCloseTo(at(2)[1], 3)
    expect(Math.min(a[0], b[0])).toBeLessThan(at(2)[0] - 3)
    expect(Math.max(a[0], b[0])).toBeGreaterThan(at(2)[0] + 3)
    expect(Math.abs(a[0] - b[0])).toBeLessThan(8)
  })

  it('stop short of a road that runs on beside the portal', () => {
    // A carriageway 7 m wide touching the portal road's east side and going on north past the portal.
    const osm: Osm = { nodes, relations: [], ways: [way(10, [1, 2], { highway: 'residential' }), way(11, [2, 3], { highway: 'residential', tunnel: 'yes' })] }
    const x = at(1)[0]
    const beside: Polygon = [[x + 3, at(1)[1]], [x + 10, at(1)[1]], [x + 10, at(3)[1]], [x + 3, at(3)[1]]]
    expect(area(beside)).toBeGreaterThan(0)
    const graph = { nodes: [at(1), at(2)], edges: [edge(at(1), at(2))] }
    const [[a, b]] = portalWalls(osm, proj, { surfaces: [strip(at(1)[1], at(2)[1]), beside], graph })
    expect(Math.min(a[0], b[0])).toBeLessThan(x - 3)
    expect(Math.max(a[0], b[0])).toBeGreaterThan(x + 2.8)
    expect(Math.max(a[0], b[0])).toBeLessThan(x + 3.15)
  })

  it('leave a road alone where a tunnel only branches off it', () => {
    const osm: Osm = {
      nodes,
      relations: [],
      ways: [way(10, [1, 2, 3], { highway: 'residential' }), way(11, [2, 4], { highway: 'service', tunnel: 'building_passage' })],
    }
    const graph = { nodes: [at(1), at(2), at(3)], edges: [edge(at(1), at(2)), edge(at(2), at(3))] }
    expect(portalWalls(osm, proj, { surfaces: [strip(at(1)[1], at(3)[1])], graph })).toEqual([])
  })
})

describe('faces', () => {
  it('stand a wall of the given height along each line, facing its right', () => {
    const mesh = faces([[[0, 0], [10, 0], [10, -5]]], 1.2)
    expect(mesh.indices).toHaveLength(12)
    const ys = [...mesh.positions].filter((_, k) => k % 3 === 1)
    expect(Math.min(...ys)).toBe(0)
    expect(Math.max(...ys)).toBeCloseTo(1.2, 6)
    // The first quad runs east, so its right is south (+z).
    const [i0, i1, i2] = [...mesh.indices.slice(0, 3)].map((i) => [...mesh.positions.slice(i * 3, i * 3 + 3)])
    const [u, v] = [i1.map((x, k) => x - i0[k]), i2.map((x, k) => x - i0[k])]
    expect(u[0] * v[1] - u[1] * v[0]).toBeGreaterThan(0)
  })
})

describe('slab', () => {
  it('stands a wall of the given height and thickness on the right of a line: a face each side and a top', () => {
    const mesh = slab([[[0, 0], [10, 0]]], 1.2, 0.3) // east, so its right is south (+z)
    const triangles = Array.from({ length: mesh.indices.length / 3 }, (_, t) =>
      [0, 1, 2].map((k) => [...mesh.positions.slice(mesh.indices[t * 3 + k] * 3, mesh.indices[t * 3 + k] * 3 + 3)]),
    )
    expect(triangles).toHaveLength(6)
    const facing = triangles.map(([a, b, c]) => {
      const [u, v] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])]
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      return n.map((x) => Math.sign(Math.round(x * 1e6)))
    })
    // Two triangles face north (back over the line), two face up (the top), two face south (the far side).
    expect(facing.map((n) => n.join(',')).sort()).toEqual(['0,0,-1', '0,0,-1', '0,0,1', '0,0,1', '0,1,0', '0,1,0'])
    const zs = [...mesh.positions].filter((_, k) => k % 3 === 2)
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([0, expect.closeTo(0.3, 6)])
    const ys = [...mesh.positions].filter((_, k) => k % 3 === 1)
    expect(Math.max(...ys)).toBeCloseTo(1.2, 6)
  })
})
