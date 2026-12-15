import { Stars } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { lazyModule, useNodeRenderer, useSun, type Vec3 } from '@runek/core'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { Group, Points, ShaderMaterial } from 'three'
import { createSkyMesh, disposeSkyMesh, setSkyFade, setSkyMesh, type SkyMeshLook } from './skyMesh'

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
  /** How far the stars have come up and the dome has gone, 0 to 1 (C1 fix 6): `stars` says whether there are any, this
   *  says how far through the crossfade they are. Omitted, the two swap in one frame, as before. */
  starFade?: { value: number }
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
  starFade,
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
    // Both are mounted: switching time of day only changes which one is drawn, and never a program. With a `starFade` the
    // two crossfade: the dome's own fade uniform, and the stars' colours, both of programs already linked (C1 fix 6).
    return (
      <>
        <WebGLSky sunPosition={sunPosition} turbidity={turbidity} rayleigh={rayleigh} mieCoefficient={mieCoefficient} fade={starFade} hidden={showStars} />
        <StarDome dim={starFade} show={showStars} />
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
function WebGLSky({ sunPosition, turbidity, rayleigh, mieCoefficient, fade, hidden }: SkyMeshLook & { fade?: { value: number }; hidden?: boolean }) {
  const sky = useMemo(createSkyMesh, [])
  useEffect(() => () => disposeSkyMesh(sky), [sky])
  useLayoutEffect(() => {
    setSkyMesh(sky, { sunPosition, turbidity, rayleigh, mieCoefficient })
  }, [sky, sunPosition, turbidity, rayleigh, mieCoefficient])
  // The dome fades out as the stars come up: one uniform, read every frame from the world's own eased value (C1 fix C
  // round 2). Once fully faded it is hidden, so the night's dome costs no draw at all; when the crossfade comes back up
  // it is shown again. Only the hide this component made is undone — the composition pass hides the dome itself, and
  // that hide must survive.
  const faded = useRef(false);
  useFrame(() => {
    const share = fade ? 1 - Math.min(1, Math.max(0, fade.value)) : hidden ? 0 : 1;
    setSkyFade(sky, share);
    if (share <= 0.001) {
      if (!faded.current) {
        faded.current = true;
        sky.visible = false;
      }
    } else if (faded.current) {
      faded.current = false;
      sky.visible = true;
    }
  })
  return <primitive object={sky} />
}

/** The starfield, with its brightness a uniform of the program drei's Stars already links (C1 fix 6, done properly in C
 *  round 2): no per-frame rewrite or upload of its 7,500-float colour buffer. */
function StarDome({ dim, show }: { dim?: { value: number }; show: boolean }) {
  const points = useRef<Points>(null)
  const group = useRef<Group>(null)
  const stars = useRef<{ value: number } | null>(null)
  useLayoutEffect(() => {
    const material = points.current?.material as (ShaderMaterial & { uniforms: Record<string, { value: number }> }) | undefined
    if (!material || stars.current) return
    // A layout effect, before the compile owner's first program: the star program is this one, with one more uniform.
    const brightness = { value: 1 }
    stars.current = brightness
    material.uniforms.uStars = brightness
    material.fragmentShader = material.fragmentShader
      .replace('uniform float fade;', 'uniform float fade;\nuniform float uStars;')
      .replace('gl_FragColor = vec4(vColor, opacity);', 'gl_FragColor = vec4(vColor * uStars, opacity);')
    material.needsUpdate = true
  }, [])
  useFrame(() => {
    const share = dim ? Math.min(1, Math.max(0, dim.value)) : show ? 1 : 0
    if (group.current) group.current.visible = share > 0.002
    const brightness = stars.current
    // One uniform write when it moves, and none at rest: the buffer is never touched again.
    if (brightness && Math.abs(brightness.value - share) > 0.002) brightness.value = share
  })
  return (
    <group ref={group} visible={show}>
      <Stars ref={points} radius={80} depth={50} count={2500} factor={4} saturation={0} fade speed={0.4} />
    </group>
  )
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
