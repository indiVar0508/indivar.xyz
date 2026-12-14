import { Stars } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { lazyModule, useNodeRenderer, useSun, type Vec3 } from '@runek/core'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { createSkyMesh, disposeSkyMesh, setSkyMesh, type SkyMeshLook } from './skyMesh'

// The WebGPU (TSL) twins of drei's Sky and Stars, loaded only under a node renderer.
const skyNodes = lazyModule(() => import('./nodes/sky'))
type SkyNodes = Awaited<ReturnType<typeof skyNodes>>

export interface SkyProps {
  /** Accepted for the component contract; this component has no seeded variation yet. */
  seed?: number
  /** Direction of the sun; also where the bright spot appears. Set this to pin the
   *  sky to a fixed sun and bypass the world's day/night cycle. */
  sunPosition?: Vec3
  turbidity?: number
  rayleigh?: number
  /** The aerosol (Mie) coefficient: lower is clearer air, and a bluer sky. */
  mieCoefficient?: number
  /** Background when the sun is below the horizon. */
  nightColor?: string
  /** Whether the stars show. The starfield is mounted and compiled either way, so a change of stars never links a
   *  program: only its visibility changes. */
  stars?: boolean
}

/**
 * Procedural atmospheric sky (no textures). With no explicit `sunPosition` it
 * follows the world's time-of-day (`<World time>` / `timezone`): the sun arcs
 * overhead by day, and at night the dome swaps to a dark sky with a procedural
 * starfield. Pass `sunPosition` to pin a fixed sun and opt out of the cycle, and
 * `stars` to say whether the starfield shows.
 */
export function Sky({
  sunPosition,
  turbidity = 8,
  rayleigh = 1.4,
  mieCoefficient = 0.005,
  nightColor = '#04060e',
  stars: showStars = false,
}: SkyProps) {
  const sun = useSun()
  const nodes = useNodeRenderer() ? skyNodes() : null
  if (nodes) {
    const position = sunPosition ?? sun.position
    const stars = sunPosition ? showStars : !sun.day
    return (
      <>
        <group visible={!stars}>
          <NodeSky nodes={nodes} sun={position} turbidity={turbidity} rayleigh={rayleigh} mieCoefficient={mieCoefficient} />
        </group>
        <group visible={stars}>
          <NodeStars nodes={nodes} nightColor={nightColor} />
        </group>
      </>
    )
  }
  if (sunPosition) {
    // Both are mounted: switching time of day only changes which one is drawn, and never a program.
    return (
      <>
        <group visible={!showStars}>
          <WebGLSky sunPosition={sunPosition} turbidity={turbidity} rayleigh={rayleigh} mieCoefficient={mieCoefficient} />
        </group>
        <group visible={showStars}>
          <Stars radius={80} depth={50} count={2500} factor={4} saturation={0} fade speed={0.4} />
        </group>
      </>
    )
  }

  if (!sun.day) {
    return (
      <>
        <color attach="background" args={[nightColor]} />
        <Stars radius={80} depth={50} count={2500} factor={4} saturation={0} fade speed={0.4} />
      </>
    )
  }
  return <WebGLSky sunPosition={sun.position} turbidity={turbidity} rayleigh={rayleigh} mieCoefficient={mieCoefficient} />
}

/** The WebGL sky: one mesh and one material per world (three's own Sky), disposed with the world (G1 fix 6). */
function WebGLSky({ sunPosition, turbidity, rayleigh, mieCoefficient }: SkyMeshLook) {
  const sky = useMemo(createSkyMesh, [])
  useEffect(() => () => disposeSkyMesh(sky), [sky])
  useLayoutEffect(() => {
    setSkyMesh(sky, { sunPosition, turbidity, rayleigh, mieCoefficient })
  }, [sky, sunPosition, turbidity, rayleigh, mieCoefficient])
  return <primitive object={sky} />
}

function NodeSky({
  nodes,
  sun,
  turbidity,
  rayleigh,
  mieCoefficient,
}: {
  nodes: SkyNodes
  sun: Vec3
  turbidity: number
  rayleigh: number
  mieCoefficient: number
}) {
  const sky = useMemo(() => nodes.skyMesh(), [nodes])
  useEffect(() => () => (sky.material as { dispose(): void }).dispose(), [sky])
  sky.turbidity.value = turbidity
  sky.rayleigh.value = rayleigh
  sky.sunPosition.value.set(...sun)
  sky.mieCoefficient.value = mieCoefficient
  return <primitive object={sky} />
}

function NodeStars({ nodes, nightColor }: { nodes: SkyNodes; nightColor: string }) {
  const stars = useMemo(
    () => nodes.starField({ radius: 80, depth: 50, count: 2500, factor: 4, fade: true }),
    [nodes],
  )
  useEffect(() => () => stars.dispose(), [stars])
  useFrame(({ clock }) => {
    stars.time.value = clock.elapsedTime * 0.4
  })
  return (
    <>
      <color attach="background" args={[nightColor]} />
      <primitive object={stars.mesh} />
    </>
  )
}

// Mounted wherever the viewer is when a world streams.
Sky.stream = false
