// The crowd's renderer (S2): near and far InstancedMeshes a block × variant, all drawing through one custom Lambert program whose
// vertex shader skins from the clip bone texture (crowd.ts builds the meshes and the contact blobs under the people; this component only mounts them). The group is
// named for the composition pass and holds the meshes as primitives, as the world's other built-once meshes do.
//
// WebGL only: the shader has no TSL/WebGPU twin yet (common.md allows that in M4), said here so a later port knows.
import { useLayoutEffect } from 'react'
import { crowdMeshes, type Crowd } from './people/crowd'

/** Props: the built crowd. `position`, `rotation` and `seed` are not used — the crowd's places come from the bake, which is
 *  the world data the app passes in — but they are part of the runek component shape and are accepted for it. */
export type PedestriansProps = {
  /** The block × variant × LOD meshes and their per-frame update (crowd.ts). */
  crowd: Crowd
  /** The group's own placement, default at the world origin. */
  position?: [number, number, number]
  /** The group's rotation, default none. */
  rotation?: [number, number, number]
  /** The world seed, default 1 (the bake's own seed already decides the crowd). */
  seed?: number
}

/** Mounts the crowd's instanced meshes. The parent owns the per-frame update (People.tsx's cutoff), so this stays a pure
 *  mount and unmount: no per-figure CPU skinning and no per-frame React work. */
export function Pedestrians({ crowd, position = [0, 0, 0], rotation = [0, 0, 0], seed = 1 }: PedestriansProps) {
  useLayoutEffect(() => {
    return () => {
      // The meshes are owned by the crowd (releaseCrowd), which the area's close calls; this only stops drawing them.
      for (const mesh of crowdMeshes(crowd)) mesh.visible = false
    }
  }, [crowd])
  return (
    <group name="pedestrians" position={position} rotation={rotation} userData={{ seed }}>
      {crowdMeshes(crowd).map((mesh) => <primitive key={mesh.name || mesh.uuid} object={mesh} />)}
    </group>
  )
}
