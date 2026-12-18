import { describe, expect, it } from 'vitest'
import type { Mesh } from './buildings.ts'
import { PAVEMENT_HEIGHT, PAVEMENT_WIDTH, pavements } from './pavements.ts'
import { area, contains, type Point, type Polygon } from './polygon.ts'

// Local metres, x east and z = -north (polygon.ts): a road 20 m long and 10 m wide, north of the kerb along z = 0.
const road: Polygon = [[0, 0], [20, 0], [20, -10], [0, -10]]
const kerb = [[0, 0], [20, 0]] as Point[] // heading east, the road on its left

type Triangle = [number, number, number][]
function triangles(mesh: Mesh): Triangle[] {
  const out: Triangle[] = []
  for (let t = 0; t < mesh.indices.length; t += 3) {
    out.push([0, 1, 2].map((k) => {
      const i = mesh.indices[t + k] * 3
      return [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]] as [number, number, number]
    }))
  }
  return out
}
const flat = (t: Triangle): Polygon => t.map(([x, , z]) => [x, z])
const tops = (mesh: Mesh) => triangles(mesh).filter((t) => t.every((v) => Math.abs(v[1] - PAVEMENT_HEIGHT) < 1e-6))
const faces = (mesh: Mesh) => triangles(mesh).filter((t) => t.some((v) => v[1] === 0))
const covered = (mesh: Mesh, p: Point) => tops(mesh).some((t) => contains(flat(t), p))
// The way a triangle faces: the cross product of its edges, by the right-hand rule.
function normal([a, b, c]: Triangle): [number, number, number] {
  const [u, v] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const length = Math.hypot(...n)
  return n.map((x) => x / length) as [number, number, number]
}
const none = { roads: [road], buildings: [], shore: [], aside: [] }

describe('pavements', () => {
  expect(area(road)).toBeGreaterThan(0)

  it('run along the kerb on its right, away from the road, 3 m wide and 0.15 m up', () => {
    const mesh = pavements([kerb], none).render
    expect(PAVEMENT_WIDTH).toBe(3)
    expect(PAVEMENT_HEIGHT).toBe(0.15)
    for (const p of [[0.5, 0.1], [10, 1.5], [19.5, 2.95]] as Point[]) expect(covered(mesh, p)).toBe(true)
    for (const p of [[10, -0.1], [10, -5], [10, 3.05], [-0.5, 1], [20.5, 1]] as Point[]) expect(covered(mesh, p)).toBe(false)
    for (const t of tops(mesh)) expect(normal(t)[1]).toBeCloseTo(1, 9)
  })

  it('have a vertical kerb face from the ground to the top, facing the road', () => {
    const kerbFace = faces(pavements([kerb], none).render).filter((t) => t.every((v) => Math.abs(v[2]) < 1e-9))
    expect(kerbFace.length).toBeGreaterThan(0)
    const ys = kerbFace.flatMap((t) => t.map((v) => v[1]))
    expect(Math.min(...ys)).toBe(0)
    expect(Math.max(...ys)).toBeCloseTo(PAVEMENT_HEIGHT, 6)
    const xs = kerbFace.flatMap((t) => t.map((v) => v[0]))
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 20])
    for (const t of kerbFace) expect(normal(t)).toEqual([0, 0, -1].map((x) => expect.closeTo(x, 9)))
  })

  it('give collision the tops and the kerb face, and only draw the outer edge and the ends', () => {
    const { render, collision } = pavements([kerb], none)
    expect(tops(collision)).toHaveLength(tops(render).length)
    const sides = faces(collision)
    expect(sides.length).toBeGreaterThan(0)
    for (const t of sides) for (const v of t) expect(Math.abs(v[2])).toBeLessThan(1e-9)
    expect(faces(render).some((t) => t.every((v) => Math.abs(v[2] - 3) < 1e-6))).toBe(true)
  })

  it('keep its width round a gentle bend, without a gap or an overlap', () => {
    const turn = Math.PI / 18 // 10° to the right, so the pavement is on the inside of the bend
    const mesh = pavements([[[0, 0], [20, 0], [20 + 20 * Math.cos(turn), 20 * Math.sin(turn)]]], none).render
    for (const p of [[20, 2.9], [30, 4.5], [10, 2.9]] as Point[]) expect(covered(mesh, p), `${p}`).toBe(true)
    const total = tops(mesh).reduce((sum, t) => sum + area(flat(t)), 0)
    expect(total).toBeCloseTo(3 * 40 - 9 * Math.tan(turn / 2), 3)
  })

  it('stop at a building, and never cover it', () => {
    const building: Polygon = [[5, 6], [10, 6], [10, 1.5], [5, 1.5]]
    expect(area(building)).toBeGreaterThan(0)
    const mesh = pavements([kerb], { ...none, buildings: [building] }).render
    expect(covered(mesh, [7.5, 1.45])).toBe(true)
    expect(covered(mesh, [2, 2.9])).toBe(true)
    expect(covered(mesh, [12, 2.9])).toBe(true)
    for (let x = 5.05; x < 10; x += 0.1) {
      for (let z = 1.55; z < 3; z += 0.1) expect(covered(mesh, [x, z]), `${x}, ${z}`).toBe(false)
    }
  })

  it('stop at another road, and at the shore', () => {
    const other: Polygon = [[0, 8], [20, 8], [20, 2], [0, 2]]
    const toRoad = pavements([kerb], { ...none, roads: [road, other] }).render
    expect(covered(toRoad, [10, 1.95])).toBe(true)
    expect(covered(toRoad, [10, 2.05])).toBe(false)
    const toSea = pavements([kerb], { ...none, shore: [[[-5, 1], [25, 1]]] }).render
    expect(covered(toSea, [10, 0.95])).toBe(true)
    expect(covered(toSea, [10, 1.05])).toBe(false)
  })

  it('round the outside of a corner without a gap', () => {
    // East along the south side, then north up the east side: the road is on the left all the way.
    const mesh = pavements([[[0, 0], [20, 0], [20, -10]]], none).render
    for (const p of [[21.5, 1.5], [22.8, 0.2], [20.2, 2.8], [22, -5]] as Point[]) expect(covered(mesh, p), `${p}`).toBe(true)
    for (const t of tops(mesh)) expect(normal(t)[1]).toBeCloseTo(1, 9)
  })

  it('fill the inside of a corner without folding over', () => {
    // An L of road: north of z = 0 and east of x = 20. The kerb turns right round the block's corner.
    const corner: Polygon = [[0, 0], [20, 0], [20, 10], [30, 10], [30, -10], [0, -10]]
    expect(area(corner)).toBeGreaterThan(0)
    const mesh = pavements([[[0, 0], [20, 0], [20, 10]]], { ...none, roads: [corner] }).render
    for (const p of [[19, 1], [17.5, 2.5], [10, 2], [18, 8]] as Point[]) expect(covered(mesh, p), `${p}`).toBe(true)
    for (const p of [[21, 5], [10, -1], [16, 4]] as Point[]) expect(covered(mesh, p), `${p}`).toBe(false)
    for (const t of tops(mesh)) expect(normal(t)[1]).toBeCloseTo(1, 9)
  })
})
