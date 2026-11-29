// Cutting the bake into 256 m tiles on the local grid (src/world/format.ts) and writing a tile's render GLB.
//
// Meshes go to tiles triangle by triangle, by where each triangle's centre is; a triangle across a tile's edge is
// not split, so a tile's meshes can reach a little past its square. Polygons as big as the land are cut along the
// tile edges instead, so no tile holds a triangle kilometres long.
//
// A tile's GLB has one mesh per material, merged, each on a node of the same name, with flat-shaded normals and no
// UVs (shaders that need them use world x and z, so overlapping road polygons look the same). The colours are M1's
// plain stand-ins. Geometry is meshopt-compressed, as tools/build-drivetrain.ts does with the gltf-transform CLI.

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

export function splitByTile(mesh: Mesh): Map<string, Mesh> {
  const tiles = new Map<string, { positions: number[]; indices: number[]; remap: Map<number, number> }>()
  const { positions, indices } = mesh
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [indices[t], indices[t + 1], indices[t + 2]]
    const x = corners.reduce((sum, i) => sum + positions[i * 3], 0) / 3
    const z = corners.reduce((sum, i) => sum + positions[i * 3 + 2], 0) / 3
    const key = tileName(...tileOf(x, z))
    let tile = tiles.get(key)
    if (!tile) tiles.set(key, (tile = { positions: [], indices: [], remap: new Map() }))
    for (const i of corners) {
      let j = tile.remap.get(i)
      if (j === undefined) {
        j = tile.positions.length / 3
        tile.remap.set(i, j)
        tile.positions.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
      }
      tile.indices.push(j)
    }
  }
  return new Map([...tiles].map(([key, t]) => [key, { positions: new Float32Array(t.positions), indices: new Uint32Array(t.indices) }]))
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
    const accessor = (type: 'VEC3' | 'SCALAR', array: Float32Array | Uint16Array | Uint32Array) => document.createAccessor().setType(type).setArray(array as TypedArray).setBuffer(buffer)
    const indices = mesh.positions.length / 3 <= 0xffff ? new Uint16Array(mesh.indices) : mesh.indices
    const primitive = document
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', mesh.positions))
      .setAttribute('NORMAL', accessor('VEC3', normals(mesh)))
      .setIndices(accessor('SCALAR', indices))
      .setMaterial(material)
    scene.addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)))
  }
  await document.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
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
