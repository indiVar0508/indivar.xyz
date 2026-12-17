// Building triangle meshes for the world bake, in local metres (x east, y up, z = -north).
//
// A triangle faces the way its corners turn anticlockwise (the right-hand rule). Seen from above, a polygon that is
// counter-clockwise by polygon.ts's area() faces up when its triangles keep its order, and a quad stood up along a
// line from a to b faces the line's right, as buildings.ts's walls do.

import earcut from 'earcut'
import type { Mesh } from './buildings.ts'
import { checkRing, type Point, type Polygon, type Polyline } from './polygon.ts'

export interface Builder {
  positions: number[]
  indices: number[]
}

export const builder = (): Builder => ({ positions: [], indices: [] })

export function vertex(b: Builder, [x, z]: Point, y: number): number {
  b.positions.push(x, y, z)
  return b.positions.length / 3 - 1
}

// A vertical quad over a-c from y0 up to y1, facing the right of a→c.
export function face(b: Builder, a: Point, c: Point, y0: number, y1: number): void {
  const i = vertex(b, a, y0)
  vertex(b, c, y0)
  vertex(b, c, y1)
  vertex(b, a, y1)
  b.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
}

export const toMesh = (b: Builder): Mesh => ({ positions: new Float32Array(b.positions), indices: new Uint32Array(b.indices) })

export function merge(meshes: Mesh[]): Mesh {
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0))
  const indices = new Uint32Array(meshes.reduce((n, m) => n + m.indices.length, 0))
  let [p, i] = [0, 0]
  for (const mesh of meshes) {
    positions.set(mesh.positions, p)
    for (const k of mesh.indices) indices[i++] = p / 3 + k
    p += mesh.positions.length
  }
  // The buildings' own attributes ride along with their vertices (a tile merges one material's parts).
  const attrs = (['facade', 'building', 'layout', 'trim'] as const).map((name) => (meshes.some((m) => m[name]) ? new Float32Array(meshes.reduce((n, m) => n + (m[name]?.length ?? 0), 0)) : undefined))
  const [facade, building, layout, trim] = attrs
  let [f, b, l, t] = [0, 0, 0, 0]
  for (const mesh of meshes) {
    for (const [attribute, value] of [['facade', facade], ['building', building], ['layout', layout], ['trim', trim]] as const) {
      if (value && !mesh[attribute]) throw new Error(`merge: a mesh has no ${attribute} attributes while another does`)
    }
    if (facade && mesh.facade) {
      facade.set(mesh.facade, f)
      f += mesh.facade.length
    }
    if (building && mesh.building) {
      building.set(mesh.building, b)
      b += mesh.building.length
    }
    if (layout && mesh.layout) {
      layout.set(mesh.layout, l)
      l += mesh.layout.length
    }
    if (trim && mesh.trim) {
      trim.set(mesh.trim, t)
      t += mesh.trim.length
    }
  }
  return {
    positions,
    indices,
    ...(facade ? { facade } : {}),
    ...(building ? { building } : {}),
    ...(layout ? { layout } : {}),
    ...(trim ? { trim } : {}),
  }
}

// Flat polygons at height y, facing up. Each must be simple and counter-clockwise; anything else fails the bake,
// saying what it was and where.
export function flat(polygons: Polygon[], y: number, what: string, where: (p: Point) => string): Mesh {
  const b = builder()
  for (const polygon of polygons) {
    checkRing(polygon, what, where)
    const base = b.positions.length / 3
    for (const p of polygon) vertex(b, p, y)
    // Earcut's triangles are counter-clockwise with its y up, so it is given (east, north) = (x, -z).
    for (const i of earcut(polygon.flatMap(([x, z]) => [x, -z]))) b.indices.push(base + i)
  }
  return toMesh(b)
}

// A ring as a closed line: its first point again at the end.
export const closeRing = (ring: Polygon): Polyline => [...ring, ring[0]]

// A mesh as a flat triangle list, x y z per vertex: the form collision files keep.
export function triangleList(mesh: Mesh): Float32Array {
  const out = new Float32Array(mesh.indices.length * 3)
  mesh.indices.forEach((i, k) => out.set(mesh.positions.subarray(i * 3, i * 3 + 3), k * 3))
  return out
}

// The same mesh at another height, for one that is flat.
export const level = (mesh: Mesh, y: number): Mesh => ({
  positions: mesh.positions.map((v, k) => (k % 3 === 1 ? y : v)),
  indices: mesh.indices,
  facade: mesh.facade,
  building: mesh.building,
  layout: mesh.layout,
  trim: mesh.trim,
})
