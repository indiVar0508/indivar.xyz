// The stone's disposal (a SF1 fix): every one of a cell's instanced meshes is freed, and none is detached while the
// list is walked — the old loop removed children as it iterated them, so it skipped every second mesh and took the near
// level of detail out of the group for good on a React effect replay.
import { BufferGeometry, Color, Group, InstancedMesh, MeshLambertMaterial, PerspectiveCamera } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { buildStoneCells, disposeStones, placeStoneCells, releaseStoneModels, tetrapodGeometries, tetrapodMaterial } from './Tetrapods'
import { TETRAPOD_LODS } from './Tetrapods'
import type { Tetrapod } from './tetrapod'

/** Two cells' worth of meshes: a near and a far level each, as Tetrapods.tsx builds them. */
function stoneGroup(): { group: Group; meshes: InstancedMesh[] } {
  const group = new Group()
  const material = new MeshLambertMaterial()
  const geometry = new BufferGeometry()
  const meshes = ['cell-a-near', 'cell-a-far', 'cell-b-near', 'cell-b-far'].map((name) => {
    const mesh = new InstancedMesh(geometry, material, 2)
    mesh.name = name
    mesh.setMatrixAt(0, mesh.matrix)
    mesh.setColorAt(0, new Color(1, 1, 1))
    group.add(mesh)
    return mesh
  })
  return { group, meshes }
}

describe('disposeStones', () => {
  it('disposes every mesh, not every second one', () => {
    const { group, meshes } = stoneGroup()
    const spies = meshes.map((mesh) => vi.spyOn(mesh, 'dispose'))
    disposeStones(group)
    for (const spy of spies) expect(spy).toHaveBeenCalledOnce()
  })

  it('detaches nothing, so both levels of detail are still there after it runs', () => {
    const { group, meshes } = stoneGroup()
    disposeStones(group)
    expect(group.children).toEqual(meshes)
    expect(group.children.map((child) => child.name)).toEqual(['cell-a-near', 'cell-a-far', 'cell-b-near', 'cell-b-far'])
    // An effect replay (React StrictMode runs a cleanup and its effect again) finds the same tree: a second pass frees the
    // same buffers again and still leaves the group whole.
    disposeStones(group)
    expect(group.children).toEqual(meshes)
  })
})

describe('releaseStoneModels', () => {
  // The three models and the stone's material are made once for the page and shared by every tile: a renderer that drew
  // them hangs a 'dispose' listener on each, so without this every closed world's renderer stays alive (leak.spec).
  it("frees the shared models and the stone's material when a world closes, and keeps them for the next world", () => {
    const parts = [...Object.values(tetrapodGeometries()), tetrapodMaterial()]
    const freed = parts.map((part) => {
      const listener = vi.fn()
      part.addEventListener('dispose', listener)
      return listener
    })
    releaseStoneModels()
    for (const listener of freed) expect(listener).toHaveBeenCalledTimes(1)
    // Nothing is lost: the next world's renderer uploads the same arrays again.
    expect(tetrapodGeometries().near.getAttribute('position').count).toBeGreaterThan(0)
  })
})

// C2fix item 3: one instanced mesh a cell, and no level-of-detail work for a cell the haze has hidden. Before, a cell was
// three meshes (all visible together, two with count 0) and every frame recomputed every cell's distance, level and share,
// hidden ones included.
const unit = (x: number, z: number, proud = 0): Tetrapod => ({ x, y: 0.6, z, qx: 0, qy: 0, qz: 0, qw: 1, scale: 1, r: 0.7, g: 0.7, b: 0.68, exposure: 0.4, proud })

/** A camera at `at`, looking down its -z (three's default), which is where `frameView` reads the eye from. */
function eye(x: number, y: number, z: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(60, 16 / 9, 0.15, 4000)
  camera.position.set(x, y, z)
  camera.updateMatrixWorld(true)
  return camera
}

describe('one stone mesh a cell (C2fix item 3)', () => {
  const { group, pieces } = buildStoneCells([unit(1, 1), unit(5, 2), unit(9, 3), unit(70, 1), unit(75, 2)], 't')

  it('builds one instanced mesh a cell, not three levels of three', () => {
    expect(group.children).toHaveLength(pieces.length)
    expect(pieces.length).toBe(2)
    expect(group.children).toHaveLength(2)
    for (const child of group.children) {
      expect(child).toBeInstanceOf(InstancedMesh)
      expect((child as InstancedMesh).count).toBe(0)
      expect(child.visible).toBe(false)
      expect(child.name.endsWith('-tetrapod')).toBe(true)
    }
    // Every cell holds its units' matrices once: the three levels were three copies of the same buffer.
    expect((pieces[0]!.mesh as InstancedMesh).instanceMatrix.count).toBe(3)
  })

  it("draws it: the level's geometry on the one mesh, the share as its count, and at most one mesh a cell", () => {
    const camera = eye(0, 2, 0)
    // The first cell's middle is 5 m from the eye: the near model, 40% of its three units (one, rounded).
    const at = pieces[0]!
    at.centre.set(0, 0.6, -5)
    placeStoneCells([at], camera)
    expect(at.level).toBe('near')
    expect(at.mesh.geometry).toBe(tetrapodGeometries().near)
    expect(at.mesh.visible).toBe(true)
    expect(at.mesh.count).toBe(Math.round(3 * 0.4))
    // One mesh a cell, and it is the one that draws: no zero-count sibling in the group.
    expect(group.children.filter((child) => (child as InstancedMesh).count > 0)).toHaveLength(1)
    // The switch is the geometry, not a second mesh: 100 m out is the middle model, 400 m the far one.
    at.centre.set(0, 0.6, -100)
    placeStoneCells([at], camera)
    expect(at.mesh.geometry).toBe(tetrapodGeometries().mid)
    at.centre.set(0, 0.6, -400)
    placeStoneCells([at], camera)
    expect(at.mesh.geometry).toBe(tetrapodGeometries().far)
    expect(at.mesh.visible).toBe(true)
  })

  it('computes nothing for a hidden cell: no distance, no level, no share', () => {
    const camera = eye(0, 2, 0)
    // A cell 2 km up the road (built there, so its box is there too) is past the desktop haze's hide distance (515 m), so
    // the haze swallows it.
    const far = buildStoneCells([unit(0, -2000), unit(4, -2004)], 'far').pieces[0]!
    const result = placeStoneCells([far], camera)
    expect(result).toEqual({ placed: 0, hidden: 1 })
    expect(far.hidden).toBe(true)
    expect(far.mesh.visible).toBe(false)
    expect(far.mesh.count).toBe(0)
    // No level was chosen: the cell never even asked how far it was, so its geometry was not touched.
    expect(far.level).toBeNull()
    expect(far.mesh.geometry).toBe(tetrapodGeometries().near)
    // And it comes back to the near model when it is shown again (a cell built at the eye).
    const near = buildStoneCells([unit(0, -5), unit(4, -5)], 'near').pieces[0]!
    expect(placeStoneCells([near], camera)).toEqual({ placed: 1, hidden: 0 })
    expect(near.level).toBe('near')
    expect(near.mesh.count).toBeGreaterThan(0)
  })

  it("keeps the cell's bounds conservative enough for every model it can switch to", () => {
    const sphere = pieces[0]!.mesh.boundingSphere!
    const widest = Math.max(...TETRAPOD_LODS.map((lod) => tetrapodGeometries()[lod].boundingSphere!.radius))
    expect(sphere).not.toBeNull()
    expect(sphere.radius).toBeGreaterThanOrEqual(widest)
    // The instance at scale 1 is inside it, and the box the haze reads covers the same stone.
    expect(pieces[0]!.bounds.half.x).toBeGreaterThan(0)
    expect(pieces[0]!.bounds.half.z).toBeGreaterThan(0)
  })
})
