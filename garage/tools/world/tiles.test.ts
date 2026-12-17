import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { describe, expect, it } from 'vitest'
import { BAY_PITCH, packLayout } from '../../src/world/facade.ts'
import { area, type Polygon } from './polygon.ts'
import { clipByTile, clipToTiles, splitByTile, tileGlb } from './tiles.ts'

const mesh = (positions: number[], indices: number[]) => ({ positions: new Float32Array(positions), indices: new Uint32Array(indices) })

describe('splitByTile', () => {
  it("puts each triangle in the 256 m tile its centre is in, with only that tile's vertices", () => {
    // One triangle about (10, 0, 10); one about (-20, 0, 600), whose first corner is in tile 0_2.
    const tiles = splitByTile(mesh([0, 0, 0, 30, 0, 0, 0, 0, 30, 10, 0, 590, -40, 0, 610, -30, 0, 600], [0, 2, 1, 3, 5, 4]))
    expect([...tiles.keys()].sort()).toEqual(['-1_2', '0_0'])
    expect([...tiles.get('0_0')!.positions]).toEqual([0, 0, 0, 0, 0, 30, 30, 0, 0])
    expect([...tiles.get('0_0')!.indices]).toEqual([0, 1, 2])
    expect([...tiles.get('-1_2')!.positions]).toEqual([10, 0, 590, -30, 0, 600, -40, 0, 610])
  })

  it('carries a building\'s facade coordinates and id with its vertices', () => {
    // One triangle with the bake's own facade and building attributes (buildings.ts).
    const walls = {
      ...mesh([0, 0, 0, 30, 0, 0, 0, 12, 30], [0, 1, 2]),
      facade: new Float32Array([0, 0, 12 / 256, 30 / 1024, 0, 12 / 256, 0, 12 / 256, 12 / 256]),
      building: new Float32Array([0.4, 0.4, 0.4]),
    }
    for (const part of splitByTile(walls).values()) {
      expect(part.facade).toHaveLength(part.positions.length)
      expect(part.building).toHaveLength(part.positions.length / 3)
      for (const id of part.building!) expect(id).toBeCloseTo(0.4, 7)
    }
  })
})

describe('clipByTile', () => {
  it('cuts a triangle at the tile edges, both halves complete and meeting exactly', () => {
    // A quad 40 m wide across x = 256: 236 to 276.
    const tiles = clipByTile(mesh([236, 0, 0, 276, 0, 0, 276, 0, 40, 236, 0, 0, 276, 0, 40, 236, 0, 40], [0, 1, 2, 3, 4, 5]))
    expect([...tiles.keys()].sort()).toEqual(['0_0', '1_0'])
    const [left, right] = [tiles.get('0_0')!, tiles.get('1_0')!]
    // Each side has the whole of its own part, up to the shared edge, and no more.
    for (const [tile, most] of [[left, 256], [right, Infinity]] as const) {
      for (let v = 0; v < tile.positions.length; v += 3) expect(tile.positions[v]).toBeLessThanOrEqual(most)
    }
    for (let v = 0; v < right.positions.length; v += 3) expect(right.positions[v]).toBeGreaterThanOrEqual(256)
    // The cut leaves a point at x = 256 on both sides, at the same place: the pieces meet.
    const onEdge = (tile: typeof left) => [...tile.positions].filter((_, k) => k % 3 === 0 && tile.positions[k] === 256)
    expect(onEdge(left).length).toBeGreaterThan(0)
    expect(onEdge(right).length).toBeGreaterThan(0)
    // The whole area is kept: half of the quad's 40 m by 40 m each side.
    const plan = (tile: { positions: Float32Array; indices: Uint32Array }) => {
      let sum = 0
      for (let t = 0; t < tile.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => [tile.positions[tile.indices[t + k] * 3], tile.positions[tile.indices[t + k] * 3 + 2]])
        sum += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
      }
      return sum
    }
    expect(plan(left) + plan(right)).toBeCloseTo(40 * 40, 3)
  })

  it('keeps a vertical wall face, which has no plan area at all', () => {
    const tiles = clipByTile(mesh([250, 0, 0, 250, 0.75, 0, 250, 0.75, 20, 250, 0, 0, 250, 0.75, 20, 250, 0, 20], [0, 1, 2, 0, 2, 3]))
    expect(tiles.get('0_0')!.indices.length).toBeGreaterThan(0)
  })
})

describe('clipToTiles', () => {
  it('cuts polygons along the tile edges, losing nothing', () => {
    const land: Polygon = [[-100, 50], [300, 50], [300, -50], [-100, -50]]
    const tiles = clipToTiles([land])
    expect([...tiles.keys()].sort()).toEqual(['-1_-1', '-1_0', '0_-1', '0_0', '1_-1', '1_0'])
    const total = [...tiles.values()].flat().reduce((sum, p) => sum + area(p), 0)
    expect(total).toBeCloseTo(area(land), 6)
    for (const [key, pieces] of tiles) {
      const [i, j] = key.split('_').map(Number)
      for (const [x, z] of pieces.flat()) {
        expect(x).toBeGreaterThanOrEqual(i * 256)
        expect(x).toBeLessThanOrEqual((i + 1) * 256)
        expect(z).toBeGreaterThanOrEqual(j * 256)
        expect(z).toBeLessThanOrEqual((j + 1) * 256)
      }
    }
  })
})

describe('tileGlb', () => {
  it('writes one meshopt-compressed mesh per material, named for it', async () => {
    const glb = await tileGlb({
      road: mesh([0, 0.02, 0, 10, 0.02, 10, 10, 0.02, 0], [0, 1, 2]),
      ground: mesh([0, 0, 0, 0, 0, 200, 200, 0, 200, 200, 0, 0], [0, 1, 2, 0, 2, 3]),
    })
    await MeshoptDecoder.ready
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    const document = await io.readBinary(glb)
    const root = document.getRoot()
    expect(root.listExtensionsUsed().map((e) => e.extensionName)).toContain('EXT_meshopt_compression')
    expect(root.listMeshes().map((m) => m.getName())).toEqual(['road', 'ground'])
    expect(root.listNodes().map((n) => n.getName())).toEqual(['road', 'ground'])
    expect(root.listMaterials().map((m) => m.getName())).toEqual(['road', 'ground'])
    const road = root.listNodes()[0]
    const corner = road.getMesh()!.listPrimitives()[0].getAttribute('POSITION')!.getElement(1, [])
    const world = road.getWorldMatrix()
    const y = world[1] * corner[0] + world[5] * corner[1] + world[9] * corner[2] + world[13]
    // The tile's quantization grid is shared by all its meshes (a 16-bit grid over the tile's own bounds), so a
    // position comes back within a millimetre or two of where it went in.
    expect(y).toBeCloseTo(0.02, 2)
    expect(root.listMeshes()[0].listPrimitives()[0].getAttribute('NORMAL')).not.toBeNull()
  })

  it("writes a building's facade coordinates and id, quantized with the tile", async () => {
    // 3 m of wall east, 12 m up: u 0 to 3, v 0 to 12, and a building id.
    const walls = {
      ...mesh([0, 0, 0, 3, 0, 0, 3, 12, 0, 0, 12, 0], [0, 1, 2, 0, 2, 3]),
      facade: new Float32Array([0, 0, 12 / 256, 3 / 1024, 0, 12 / 256, 3 / 1024, 12 / 256, 12 / 256, 0, 12 / 256, 12 / 256]),
      building: new Float32Array([0.375, 0.375, 0.375, 0.375]),
    }
    const glb = await tileGlb({ building: walls })
    await MeshoptDecoder.ready
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    const document = await io.readBinary(glb)
    const prim = document.getRoot().listNodes()[0].getMesh()!.listPrimitives()[0]
    const facade = prim.getAttribute('_FACADE')!
    const building = prim.getAttribute('_BUILDING')!
    expect(facade).not.toBeNull()
    expect(building).not.toBeNull()
    // The quantized values are normalized integers: the shader reads them back as the [0, 1) numbers baked in.
    expect(facade.getNormalized()).toBe(true)
    expect(building.getNormalized()).toBe(true)
    const value = (accessor: typeof facade) => Array.from({ length: accessor.getCount() }, (_, i) => accessor.getElement(i, []))
    // `getElement` reads a normalized accessor back as the float it encodes.
    const decoded = value(facade)
    expect(decoded[1]![0]! * 1024).toBeCloseTo(3, 2) // u in metres (2 cm of quantization)
    expect(decoded[2]![1]! * 256).toBeCloseTo(12, 2) // v in metres
    expect(decoded[0]![2]! * 256).toBeCloseTo(12, 2) // the roof height
    for (const [id] of value(building)) expect(id).toBeCloseTo(0.375, 3)
  })

  it("writes the layout and the trim code, so the shader draws the grid the trim is built on", async () => {
    // One wall vertex with a packed layout (LD1: one integer) and one trim vertex (a 1, a tint slab's code).
    const packed = packLayout({ pitch: BAY_PITCH.min + BAY_PITCH.range / 2, groupBays: 3, balconyEvery: 3, style: 0.7, palette: 3 });
    const walls = {
      ...mesh([0, 0, 0, 3, 0, 0, 0, 0, 3], [0, 1, 2]),
      facade: new Float32Array([0, 0, 12 / 256, 3 / 1024, 0, 12 / 256, 0, 12 / 256, 12 / 256]),
      building: new Float32Array([0.375, 0.375, 0.375]),
      layout: new Float32Array([packed, packed, packed]),
      trim: new Uint8Array([0, 128, 255]),
    }
    const glb = await tileGlb({ building: walls })
    await MeshoptDecoder.ready
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    const document = await io.readBinary(glb)
    const prim = document.getRoot().listNodes()[0].getMesh()!.listPrimitives()[0]
    const layout = prim.getAttribute('_LAYOUT')!
    const trim = prim.getAttribute('_TRIM')!
    expect(layout).not.toBeNull()
    expect(trim).not.toBeNull()
    // LD1: the layout is one float a vertex (an integer's 24 bits, exact in a float32 — three binds an integer-typed
    // attribute with vertexAttribIPointer, which a `float` shader input rejects), the trim one normalized byte.
    expect(layout.getComponentType()).toBe(5126) // FLOAT
    expect(trim.getComponentType()).toBe(5121) // UNSIGNED_BYTE
    expect(trim.getNormalized()).toBe(true)
    expect(prim.getAttribute('_LAYOUT')!.getType()).toBe('SCALAR')
    const values = Array.from({ length: layout.getCount() }, (_, i) => layout.getElement(i, [])[0]!)
    for (const value of values) expect(value).toBe(packed)
    const codes = Array.from({ length: trim.getCount() }, (_, i) => trim.getElement(i, [])[0]!)
    // Normalized, so the file's 0, 128 and 255 come back as 0, 0.502 and 1: the shader's own thresholds (> 0.25,
    // < 0.75) are the ones it has always had.
    expect(codes[0]).toBe(0)
    expect(codes[1]).toBeCloseTo(128 / 255, 3)
    expect(codes[2]).toBeCloseTo(1, 3)
  })

  it('carries the layout and the trim code through splitByTile', () => {
    const walls = {
      ...mesh([0, 0, 0, 30, 0, 0, 0, 12, 30], [0, 1, 2]),
      facade: new Float32Array([0, 0, 12 / 256, 30 / 1024, 0, 12 / 256, 0, 12 / 256, 12 / 256]),
      building: new Float32Array([0.4, 0.4, 0.4]),
      layout: new Float32Array([7, 7, 7]),
      trim: new Uint8Array([128, 255, 255]),
    }
    for (const part of splitByTile(walls).values()) {
      expect(part.layout).toHaveLength(part.positions.length / 3)
      expect(part.trim).toHaveLength(part.positions.length / 3)
      expect(new Set(part.layout)).toEqual(new Set([7]))
    }
  })

  it('snaps all of a tile\'s meshes to one grid, so meshes that share an edge leave no crack', async () => {
    // Two meshes that share the corners (100, 0.15, 100) and (140, 0.15, 140): the promenade's top, 256 m across, and
    // the wall's face, 40 m. Each mesh's own grid would quantize the shared corners apart (the promenade's step is a
    // centimetre and a half); one grid over the tile snaps them to the same place.
    const shared = [100, 0.15, 100, 140, 0.15, 140]
    const promenade = mesh([0, 0.15, 0, 256, 0.15, 0, ...shared], [0, 1, 2, 0, 2, 3])
    const wall = mesh([...shared, 140, 0.75, 140, 100, 0.75, 100], [0, 1, 2, 0, 2, 3])
    const glb = await tileGlb({ promenade, wall })
    await MeshoptDecoder.ready
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    const document = await io.readBinary(glb)
    const world = document.getRoot().listNodes().map((node) => {
      const m = node.getWorldMatrix()
      const position = node.getMesh()!.listPrimitives()[0].getAttribute('POSITION')!
      return Array.from({ length: position.getCount() }, (_, i) => {
        const corner = position.getElement(i, [])
        const [x, y, z] = [corner[0]!, corner[1]!, corner[2]!]
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
      })
    })
    for (const point of [shared.slice(0, 3), shared.slice(3)]) {
      for (const vertices of world) {
        const near = vertices.filter(([x, y, z]) => Math.hypot(x - point[0], y - point[1], z - point[2]) < 0.003)
        expect(near, `the shared corner ${point.join(',')}`).toHaveLength(1)
      }
    }
  })
})
