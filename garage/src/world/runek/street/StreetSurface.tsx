// A street's surface as a runek-style component: concrete laid in panels with joints, lane lines, tyre-polished wheel paths,
// oil, repairs and drain grates, drawn on a flat strip of `lanes` lanes, with relief that catches a low sun. The drive does
// not mount this component (its roads are baked meshes); it takes the same look through `surfaceOf(material, kind, look)`,
// which is what this component calls too, so a stretch of street here and the bake's road are drawn by one shader.
//
// What it would take to be the world's "street" component for any road (a later step, not built here): the strip would come
// from the world's own road data (centreline, lane count, kerb offsets) through props, the markings and kerb blocks would be
// meshes the component builds beside the carriageway with the same `_st` frame, and `night` would come from the world clock
// (`useWorld().now()`) instead of the prop below.
//
// WebGL only: the shader has no TSL/WebGPU twin yet (the drive runs WebGL).
import { useEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, MeshStandardMaterial } from 'three'
import { CONCRETE, SURFACE_KIND, surfaceOf } from '../../surfaceMaterial'
import { resolveStreetLook, STREET_DEFAULTS, type StreetSurfaceProps } from './look'
import { streetStrip } from './strip'

export type { StreetSurfaceProps }

/** Props: the street's look (look.ts) and a night level. */
export type StreetSurfaceComponentProps = StreetSurfaceProps & {
  /** How dark it is, 0 (day) to 1 (night): lifts the unlit pavement so its joints still read between lamps, default 0. */
  night?: number
}

/** Draws a strip of carriageway. With no props it is a 60 m, two-lane road in the drive's own concrete. */
export function StreetSurface(props: StreetSurfaceComponentProps) {
  const { position = [0, 0, 0], rotation = [0, 0, 0], seed = STREET_DEFAULTS.seed, night = 0 } = props
  const lanes = props.lanes ?? STREET_DEFAULTS.lanes
  const laneWidth = props.laneWidth ?? STREET_DEFAULTS.laneWidth
  const length = props.length ?? STREET_DEFAULTS.length
  const key = JSON.stringify([seed, laneWidth, lanes, length, props.panelLength, props.wear, props.staining, props.markingWear, props.kerbBlock, props.kerbScuff, props.relief])
  const geometry = useMemo(() => {
    const arrays = streetStrip(lanes, laneWidth, length)
    const built = new BufferGeometry()
    built.setAttribute('position', new BufferAttribute(arrays.positions, 3))
    built.setAttribute('_st', new BufferAttribute(arrays.st, 3))
    // Up for every vertex: the road is flat.
    built.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3))
    built.setIndex(new BufferAttribute(arrays.index, 1))
    return built
  }, [lanes, laneWidth, length])
  const material = useMemo(() => {
    const concrete = new MeshStandardMaterial({ color: CONCRETE, roughness: 0.95 })
    surfaceOf(concrete, SURFACE_KIND.concrete, resolveStreetLook({ ...props, seed }), { value: night })
    return concrete
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is every prop the look reads
  }, [key, night])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])
  return <mesh name="street-surface" geometry={geometry} material={material} position={position} rotation={rotation} userData={{ seed }} />
}
