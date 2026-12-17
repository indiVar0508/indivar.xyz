// The stone's disposal (a SF1 fix): every one of a cell's instanced meshes is freed, and none is detached while the
// list is walked — the old loop removed children as it iterated them, so it skipped every second mesh and took the near
// level of detail out of the group for good on a React effect replay.
import { BufferGeometry, Color, Group, InstancedMesh, MeshLambertMaterial } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { disposeStones, releaseStoneModels, tetrapodGeometries, tetrapodMaterial } from './Tetrapods'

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
