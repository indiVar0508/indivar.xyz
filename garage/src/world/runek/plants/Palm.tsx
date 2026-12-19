// A single coconut palm, as a runek-style component (M4 S4). The median does not use it — it draws the same builders as one
// InstancedMesh per LOD, which is what a bed of 59 trees needs — but this is the contribution-shaped piece: base props,
// JSON-serializable props with defaults, a seeded geometry built once in useMemo, and the planting wind program shared with
// the rest of the plants.
//
// Its fronds and trunk are `palmGeometry` (palm.ts): 1,396 triangles near, or the 180-triangle far silhouette. There is no
// TSL twin of the wind patch yet (the drive is WebGL only, common.md).
import { useEffect, useMemo } from 'react'
import { MeshLambertMaterial, type BufferGeometry } from 'three'
import { useWorld, type Vec3 } from '@runek/core'
import { finish } from './geom'
import { palmGeometry, PALM_BUILT } from './palm'
import { patchFoliageWind } from './wind'

export interface PalmProps {
  /** Where the trunk's foot stands, in world units. */
  position?: Vec3
  /** Yaw/pitch/roll in radians (the median's pieces are yaw-only, so the default is flat). */
  rotation?: Vec3
  /** Seeds the lean, the frond spread and the coconuts: the same seed is the same palm on every machine. */
  seed?: number
  /** Crown height in metres; the geometry is built 5.45 m tall and scaled to it. */
  height?: number
  /** `near` keeps the feathery leaflets, `far` the tapered strips (for a palm that is never close). */
  lod?: 'near' | 'far'
}

/** One coconut palm standing at `position`, drawn with the plants' shared wind. */
export function Palm({ position = [0, 0, 0], rotation = [0, 0, 0], seed = 1, height = 5.45, lod = 'near' }: PalmProps) {
  const { unit } = useWorld()
  const scale = (height * unit) / PALM_BUILT
  const geometry = useMemo<BufferGeometry>(() => finish(palmGeometry(lod, seed)), [lod, seed])
  const material = useMemo(
    () =>
      patchFoliageWind(
        new MeshLambertMaterial({
          vertexColors: true,
          // The leaflets are built two-sided with their underside painted darker; the trunk and the bracts are closed, so
          // front faces are enough and a back face never shows through.
        }),
      ),
    [],
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])
  return <mesh position={position} rotation={rotation} geometry={geometry} material={material} scale={scale} name="palm" />
}
