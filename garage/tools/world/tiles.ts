// Cutting the bake into 256 m tiles on the local grid (src/world/format.ts) and writing a tile's render GLB.
//
// Meshes go to tiles triangle by triangle, by where each triangle's centre is; a triangle across a tile's edge is
// not split, so a tile's meshes can reach a little past its square. The sea face's meshes and collision are cut at the
// tile edges instead (clipByTile): its barrier is split by a tile edge, never by a centroid, so a tile's own file holds
// every metre of wall inside its square. Polygons as big as the land are cut along the tile edges too, so no tile holds
// a triangle kilometres long.
//
// A tile's GLB has one mesh per material, merged, each on a node of the same name, with flat-shaded normals and no
// texture coordinates (shaders that need them use world x and z, so overlapping road polygons look the same). The road,
// the markings, the pavements and the promenade also carry `_ST`, their own metres along and across the road (roadFrame.ts). The colours are M1's
// plain stand-ins. Geometry is meshopt-compressed, as tools/build-drivetrain.ts does with the gltf-transform CLI; its
// quantization grid is the whole tile's (16 bits, so under 1 cm for a tile), not each mesh's own, so the meshes that
// share an edge (the promenade and the wall, the wall and the revetment) snap to it alike and leave no crack.

import { Document, Logger, NodeIO, type TypedArray } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { meshopt } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import { TILE, tileName } from '../../src/world/format.ts'
import { WORLD_MESHES, type WorldMesh } from '../../src/world/manifest.ts'
import type { Mesh } from './buildings.ts'
import { clipRing } from './clip.ts'
import { untangle, type Polygon } from './polygon.ts'

export const tileOf = (x: number, z: number): [i: number, j: number] => [Math.floor(x / TILE), Math.floor(z / TILE)]

/**
 * A mesh cut to the tile squares: each triangle is clipped at the tile edges before it is written, so a quad that
 * crosses an edge is split there and each tile owns its complete share of it. Splitting by a triangle's centre instead
 * left one tile with a half quad and the other with none, so a streamed tile could lose part of a wall that is inside
 * its own square. The pieces meet exactly: an edge cut by the same tile line gives the same point from both triangles.
 */
export function clipByTile(mesh: Mesh): Map<string, Mesh> {
  const tiles = new Map<string, { positions: number[]; indices: number[]; uvs?: number[] }>()
  const { positions, indices } = mesh
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [0, 1, 2].map((k) => indices[t + k] * 3)
    // A corner carries its own surface coordinates (roadFrame.ts) as the last three numbers, so a cut point's are
    // interpolated exactly as its position is.
    const corner = (i: number): number[] =>
      mesh.uvs ? [positions[i], positions[i + 1], positions[i + 2], mesh.uvs![i], mesh.uvs![i + 1], mesh.uvs![i + 2]] : [positions[i], positions[i + 1], positions[i + 2]]
    const triangle = corners.map(corner)
    const [xs, zs] = [triangle.map((p) => p[0]), triangle.map((p) => p[2])]
    const [i0, i1] = [Math.floor(Math.min(...xs) / TILE), Math.floor(Math.max(...xs) / TILE)]
    const [j0, j1] = [Math.floor(Math.min(...zs) / TILE), Math.floor(Math.max(...zs) / TILE)]
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        // The square is closed: a triangle on an edge lands in both tiles, and the piece with no area is dropped.
        const piece = clipTriangle(triangle, i * TILE, (i + 1) * TILE, j * TILE, (j + 1) * TILE)
        // A wall's face is vertical: no plan area at all, and still a triangle. Only a piece with no area in space is
        // dropped (a triangle that touches the square at one point).
        if (area3(piece) <= 1e-9) continue
        const key = tileName(i, j)
        let tile = tiles.get(key)
        if (!tile) tiles.set(key, (tile = { positions: [], indices: [], ...(mesh.uvs ? { uvs: [] } : {}) }))
        const base = tile.positions.length / 3
        for (const p of piece) {
          tile.positions.push(p[0], p[1], p[2])
          if (tile.uvs) tile.uvs.push(p[3] ?? 0, p[4] ?? 0, p[5] ?? 0)
        }
        for (let k = 1; k + 1 < piece.length; k++) tile.indices.push(base, base + k, base + k + 1)
      }
    }
  }
  return new Map([...tiles].map(([key, t]) => [key, { positions: new Float32Array(t.positions), indices: new Uint32Array(t.indices), ...(t.uvs ? { uvs: new Float32Array(t.uvs) } : {}) }]))
}

type V3 = [number, number, number]

// A triangle cut to a square in plan (Sutherland-Hodgman, x and z), its heights (and any further vertex numbers) carried
// along the edges it is cut at.
function clipTriangle<T extends number[]>(triangle: T[], west: number, east: number, south: number, north: number): T[] {
  let out = triangle
  for (const [at, bound, keep] of [
    [0, west, 1],
    [0, east, -1],
    [2, south, 1],
    [2, north, -1],
  ] as [0 | 2, number, 1 | -1][]) {
    const before = out
    out = []
    before.forEach((p, k) => {
      const q = before[(k + 1) % before.length]
      const [gp, gq] = [(p[at]! - bound) * keep, (q[at]! - bound) * keep]
      const [inP, inQ] = [gp >= 0, gq >= 0]
      if (inP) out.push(p)
      if (inP === inQ) return
      const s = gp / (gp - gq)
      out.push(p.map((v, n) => v + (q[n]! - v) * s) as T)
    })
    if (out.length < 3) return []
  }
  return out
}

// A polygon's area in space: half the length of the vector sum of its corners' cross products (exact for a planar one).
function area3(polygon: number[][]): number {
  let [cx, cy, cz] = [0, 0, 0]
  for (let i = 0; i < polygon.length; i++) {
    const [a, b] = [polygon[i], polygon[(i + 1) % polygon.length]]
    cx += a[1] * b[2] - a[2] * b[1]
    cy += a[2] * b[0] - a[0] * b[2]
    cz += a[0] * b[1] - a[1] * b[0]
  }
  return Math.hypot(cx, cy, cz) / 2
}

export function splitByTile(mesh: Mesh): Map<string, Mesh> {
  const tiles = new Map<string, { positions: number[]; indices: number[]; remap: Map<number, number>; uvs?: number[]; facade: number[]; building: number[]; layout: number[]; trim: number[] }>()
  const { positions, indices, facade, building, layout, trim } = mesh
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [indices[t], indices[t + 1], indices[t + 2]]
    const x = corners.reduce((sum, i) => sum + positions[i * 3], 0) / 3
    const z = corners.reduce((sum, i) => sum + positions[i * 3 + 2], 0) / 3
    const key = tileName(...tileOf(x, z))
    let tile = tiles.get(key)
    if (!tile) tiles.set(key, (tile = { positions: [], indices: [], remap: new Map(), ...(mesh.uvs ? { uvs: [] } : {}), facade: [], building: [], layout: [], trim: [] }))
    for (const i of corners) {
      let j = tile.remap.get(i)
      if (j === undefined) {
        j = tile.positions.length / 3
        tile.remap.set(i, j)
        tile.positions.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
        if (tile.uvs) tile.uvs.push(mesh.uvs![i * 3], mesh.uvs![i * 3 + 1], mesh.uvs![i * 3 + 2])
        if (facade) tile.facade.push(facade[i * 3], facade[i * 3 + 1], facade[i * 3 + 2])
        if (building) tile.building.push(building[i])
        if (layout) tile.layout.push(layout[i])
        if (trim) tile.trim.push(trim[i])
      }
      tile.indices.push(j)
    }
  }
  const meshOf = ({
    positions,
    indices,
    facade: f,
    building: b,
    layout: l,
    trim: t,
    uvs: u,
  }: {
    positions: number[]
    indices: number[]
    facade: number[]
    building: number[]
    layout: number[]
    trim: number[]
    uvs?: number[]
  }): Mesh => ({
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    ...(u ? { uvs: new Float32Array(u) } : {}),
    ...(f.length ? { facade: new Float32Array(f) } : {}),
    ...(b.length ? { building: new Float32Array(b) } : {}),
    ...(l.length ? { layout: new Float32Array(l) } : {}),
    ...(t.length ? { trim: new Uint8Array(t) } : {}),
  })
  return new Map([...tiles].map(([key, t]) => [key, meshOf(t)]))
}

// Polygons cut along the tile edges, as simple counter-clockwise pieces by tile.
export function clipToTiles(polygons: Polygon[]): Map<string, Polygon[]> {
  const tiles = new Map<string, Polygon[]>()
  for (const polygon of polygons) {
    const [xs, zs] = [polygon.map((p) => p[0]), polygon.map((p) => p[1])]
    const [i0, j0] = tileOf(Math.min(...xs), Math.min(...zs))
    const [i1, j1] = tileOf(Math.max(...xs), Math.max(...zs))
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        // clipRing cuts [lon, lat] rings to a box of meridians and parallels; on the grid, x is the one and z the other.
        const box = { west: i * TILE, east: (i + 1) * TILE, south: j * TILE, north: (j + 1) * TILE }
        const pieces = untangle(clipRing(polygon, box) as Polygon)
        if (!pieces.length) continue
        const key = tileName(i, j)
        tiles.set(key, [...(tiles.get(key) ?? []), ...pieces])
      }
    }
  }
  return tiles
}

// Linear base colours and roughness: M1's plain look until the procedural shaders arrive.
const LOOK: Record<WorldMesh, [r: number, g: number, b: number, roughness: number]> = {
  road: [0.03, 0.03, 0.035, 0.85],
  marking: [0.62, 0.6, 0.55, 0.7],
  pavement: [0.26, 0.24, 0.21, 0.9],
  ground: [0.16, 0.13, 0.09, 1],
  building: [0.55, 0.47, 0.36, 0.9],
  roof: [0.22, 0.21, 0.2, 0.95],
  seawall: [0.32, 0.3, 0.27, 0.9],
  promenade: [0.485, 0.457, 0.392, 0.9], // pale beige-grey paving: #b9b4a8, linear (src/world/surface.ts dresses it)
  wall: [0.396, 0.381, 0.343, 0.88], // light grey, weathered concrete: #a9a69e, linear (src/world/surface.ts dresses it)
  revetment: [0.26, 0.26, 0.26, 0.95], // mid grey rubble bed
  barrier: [0.4, 0.39, 0.37, 0.9], // plain concrete
}

let io: NodeIO | undefined

export async function tileGlb(meshes: Partial<Record<WorldMesh, Mesh>>): Promise<Uint8Array> {
  await MeshoptEncoder.ready
  io ??= new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
  const document = new Document().setLogger(new Logger(Logger.Verbosity.WARN))
  const buffer = document.createBuffer()
  const scene = document.createScene('tile')
  document.getRoot().setDefaultScene(scene)
  for (const name of WORLD_MESHES) {
    const mesh = meshes[name]
    if (!mesh?.indices.length) continue
    const [r, g, b, roughness] = LOOK[name]
    const material = document.createMaterial(name).setBaseColorFactor([r, g, b, 1]).setRoughnessFactor(roughness).setMetallicFactor(0)
    const accessor = (type: 'VEC3' | 'VEC4' | 'SCALAR', array: Float32Array | Uint8Array | Uint16Array | Uint32Array, normalized = false) =>
      document.createAccessor().setType(type).setArray(array as TypedArray).setBuffer(buffer).setNormalized(normalized)
    const indices = mesh.positions.length / 3 <= 0xffff ? new Uint16Array(mesh.indices) : mesh.indices
    const primitive = document
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', mesh.positions))
      .setAttribute('NORMAL', accessor('VEC3', normals(mesh)))
      .setIndices(accessor('SCALAR', indices))
      .setMaterial(material)
    // The surface shader's own coordinates (roadFrame.ts): an application attribute, so meshopt's texture-coordinate
    // quantisation never rounds a joint's metres away (`_ST` reads back as geometry.attributes._st).
    if (mesh.uvs) primitive.setAttribute('_ST', accessor('VEC3', mesh.uvs))
    // The buildings' facade coordinates and ids (buildings.ts): the facade shader's inputs, quantized to 16 bits like the
    // positions, so a metre of u is under 2 cm (see meshopt's quantizeGeneric below). They stay inside [0, 1] because
    // meshopt skips an attribute out of that range.
    if (mesh.facade) primitive.setAttribute('_FACADE', accessor('VEC3', mesh.facade))
    if (mesh.building) primitive.setAttribute('_BUILDING', accessor('SCALAR', mesh.building))
    // LD1: the layout is ONE number a vertex (24 bits packed, exact in a float32) instead of four 16-bit floats, and the
    // trim code is one byte a vertex instead of a float. The layout's values are out of [-1, 1] on purpose, so meshopt
    // leaves the float32 alone (its quantizer skips it and says so). The trim is normalized into 0–1 because three binds
    // an integer-typed attribute with vertexAttribIPointer, which a `float` input in the shader would reject.
    if (mesh.layout) primitive.setAttribute('_LAYOUT', accessor('SCALAR', mesh.layout))
    if (mesh.trim) primitive.setAttribute('_TRIM', accessor('SCALAR', mesh.trim, true))
    scene.addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)))
  }
  await document.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizationVolume: 'scene', quantizePosition: 16, quantizeGeneric: 16 }))
  return io.writeBinary(document)
}

// Each vertex's normal: the sum of its triangles' (area-weighted) normals, unit length. The bake gives every crease
// its own vertices, so these come out flat.
function normals({ positions, indices }: Mesh): Float32Array {
  const out = new Float32Array(positions.length)
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
    const u = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]]
    const v = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) out[i + k] += n[k]
  }
  for (let i = 0; i < out.length; i += 3) {
    const length = Math.hypot(out[i], out[i + 1], out[i + 2])
    if (length > 0) for (let k = 0; k < 3; k++) out[i + k] /= length
    else out[i + 1] = 1
  }
  return out
}
