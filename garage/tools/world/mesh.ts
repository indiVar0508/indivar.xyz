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
  /** Three numbers per vertex (the surface shader's s, t and metres from the kerb), when the mesh has them: see roadFrame.ts. */
  uvs?: number[]
}

export const builder = (): Builder => ({ positions: [], indices: [] })

/** A vertex; `st` is the surface shader's own coordinates, given only to a mesh whose builder records them. */
export function vertex(b: Builder, [x, z]: Point, y: number, st?: [number, number, number]): number {
  b.positions.push(x, y, z)
  if (b.uvs) b.uvs.push(...(st ?? [0, 0, 0]))
  return b.positions.length / 3 - 1
}

// A vertical quad over a-c from y0 up to y1, facing the right of a→c; `st` gives each of a and c the surface shader's
// coordinates (roadFrame.ts), used by the painted kerbs.
export function face(b: Builder, a: Point, c: Point, y0: number, y1: number, st?: [number, number, number][]): void {
  const i = vertex(b, a, y0, st?.[0])
  vertex(b, c, y0, st?.[1])
  vertex(b, c, y1, st?.[1])
  vertex(b, a, y1, st?.[0])
  b.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
}

export const toMesh = (b: Builder): Mesh => ({ positions: new Float32Array(b.positions), indices: new Uint32Array(b.indices), ...(b.uvs ? { uvs: new Float32Array(b.uvs) } : {}) })

export function merge(meshes: Mesh[]): Mesh {
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0))
  const indices = new Uint32Array(meshes.reduce((n, m) => n + m.indices.length, 0))
  // A merge keeps the surface coordinates if any part has them; a part without them gets zeroes (it is not a road).
  const anyUv = meshes.some((m) => m.uvs)
  const uvs = anyUv ? new Float32Array(positions.length) : undefined
  let [p, i] = [0, 0]
  for (const mesh of meshes) {
    positions.set(mesh.positions, p)
    if (uvs) {
      if (mesh.uvs) uvs.set(mesh.uvs, p)
      else uvs.fill(0, p, p + mesh.positions.length)
    }
    for (const k of mesh.indices) indices[i++] = p / 3 + k
    p += mesh.positions.length
  }
  // The buildings' own attributes ride along with their vertices (a tile merges one material's parts). Each keeps its
  // element type: the layout is a 32-bit integer, the trim a byte (LD1).
  const size = (name: 'facade' | 'building' | 'layout' | 'trim') => meshes.reduce((n, m) => n + (m[name]?.length ?? 0), 0)
  const facade = meshes.some((m) => m.facade) ? new Float32Array(size('facade')) : undefined
  const building = meshes.some((m) => m.building) ? new Float32Array(size('building')) : undefined
  const layout = meshes.some((m) => m.layout) ? new Float32Array(size('layout')) : undefined
  const trim = meshes.some((m) => m.trim) ? new Uint8Array(size('trim')) : undefined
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
    ...(uvs ? { uvs } : {}),
    ...(facade ? { facade } : {}),
    ...(building ? { building } : {}),
    ...(layout ? { layout } : {}),
    ...(trim ? { trim } : {}),
  }
}

// Flat polygons at height y, facing up. Each must be simple and counter-clockwise; anything else fails the bake,
// saying what it was and where. `st` gives each vertex its surface coordinates and is also told the polygon it is
// triangulating: a road surface's frame is its polygon's (roadFrame.ts), not its nearest way's per vertex.
export function flat(polygons: Polygon[], y: number, what: string, where: (p: Point) => string, st?: (p: Point, polygon: Polygon) => [number, number, number] | null): Mesh {
  const b = builder()
  if (st) b.uvs = []
  for (const polygon of polygons) {
    checkRing(polygon, what, where)
    const base = b.positions.length / 3
    for (const p of polygon) vertex(b, p, y, st ? (st(p, polygon) ?? [0, 0, 0]) : undefined)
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

/**
 * A mesh's vertices given their own coordinates (metres along `line`, metres from it, 0) by nearest projection: the
 * promenade's kerb paint reads them, so its vertical face and the first 0.3 m of its top are one band of blocks.
 */
export function projectSt(mesh: Mesh, line: Polyline): Mesh {
  const stations = [0]
  for (let i = 1; i < line.length; i++) stations.push(stations[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  const uvs = new Float32Array(mesh.positions.length)
  for (let v = 0; v < mesh.positions.length; v += 3) {
    const [x, z] = [mesh.positions[v], mesh.positions[v + 2]]
    let best = { s: 0, d: Infinity }
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]]
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
      const span = Math.hypot(dx, dz)
      if (span < 1e-9) continue
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (span * span)))
      const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
      if (d < best.d) best = { s: stations[i] + span * t, d }
    }
    uvs[v] = best.s
    uvs[v + 1] = Number.isFinite(best.d) ? best.d : 0
  }
  return { ...mesh, uvs }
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
