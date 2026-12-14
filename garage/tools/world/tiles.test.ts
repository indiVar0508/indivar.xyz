import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { describe, expect, it } from 'vitest'
import { area, type Polygon } from './polygon.ts'
import { clipToTiles, splitByTile, tileGlb } from './tiles.ts'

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
    expect(y).toBeCloseTo(0.02, 6)
    expect(root.listMeshes()[0].listPrimitives()[0].getAttribute('NORMAL')).not.toBeNull()
  })
})
