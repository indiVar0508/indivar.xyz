// Boats on the bay, as a runek-style component (M4 S7): small Koli fishing boats and sailboats moored on open water, each one
// riding the real swell of the sea beside it. They are drawn as instanced meshes — one per boat model and level of detail,
// 8 draw calls however many boats there are — with the world's shared instanced Lambert program (the planking takes the
// instance colour, everything else keeps its baked colour), so no shader program is added.
//
// What it does each frame, for the boats that are inside `range` and in the camera's view and no others:
//   - seats the hull on the ocean's own surface: the swell's sum of waves, at the ocean's time (seaClock.ts), faded with
//     the distance from the camera as the ocean's vertices fade it (ride.ts), so a hull stays in the water through crests
//     and troughs and is level where the drawn water is flat;
//   - swings it slowly on its mooring from the world clock (`useWorld().now()`), a few degrees either way;
//   - picks the near or the far model by distance (with hysteresis), and writes only those boats into the instance buffers,
//     so the triangle count is the boats that can be seen.
// Each boat also has a lantern: its world position and a fade go into `ref.current.lanterns` (for whatever draws the glows
// at night); this file draws no light and adds no shader.
//
// There is no TSL twin: nothing here is a shader (the lamp's glow is the app's, and the hulls use three's Lambert).
import { useFrame } from '@react-three/fiber'
import { rng, useWorld, type WorldComponentProps } from '@runek/core'
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { Color, Euler, Frustum, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Sphere, Vector3, type BufferGeometry } from 'three'
import { patchInstancedLambert } from '../../instancedLambert'
import { mooring, type BoatSpec } from './cluster'
import { KOLI, KOLI_LANTERN, KOLI_RADIUS, KOLI_VARIANTS, koliGeometry } from './koli'
import { ride, swing } from './ride'
import { SAIL, SAIL_LANTERN, SAIL_RADIUS, sailGeometry } from './sailboat'
import { seaClock } from '../seaClock'
import { TIDE } from '../Ocean'

export interface BoatsProps extends WorldComponentProps {
  /** The boats to moor; the default is a small cluster of five. */
  boats?: BoatSpec[]
  /** The mean water level boats float at, in world units (the ocean's own surface: its baseline plus the tide). */
  level?: number
  /** Boats farther than this from the camera (metres, or fog depth when `measure` is 'depth') are not drawn. */
  range?: number
  /** What `range` is measured in: the distance to the camera, or the depth along its view axis (what fog uses). */
  measure?: 'distance' | 'depth'
  /** Boats nearer than this get the detailed model, the rest the far one (metres). */
  near?: number
  /** The most boats it can draw at once (its instance buffers' size). */
  capacity?: number
}

/** What a parent can read: the lanterns' world positions and fades, and how many boats were drawn last frame. */
export interface BoatsHandle {
  /** x, y, z of each drawn boat's lantern, `count` of them. */
  lanterns: Float32Array
  /** Each lantern's brightness, 0..1: it fades out toward `range` so it goes with its hull. */
  fades: Float32Array
  /** How many boats were drawn (and lanterns are live). */
  count: number
  /** Boats drawn per model last frame, for the QA reads and the tests. */
  drawn: { koliNear: number; koliFar: number; sailNear: number; sailFar: number }
}

type Entry = { mesh: InstancedMesh; geometry: BufferGeometry; used: number }

const scratch = {
  matrix: new Matrix4(),
  quaternion: new Quaternion(),
  euler: new Euler(0, 0, 0, 'YXZ'),
  position: new Vector3(),
  scale: new Vector3(),
  colour: new Color(),
  frustum: new Frustum(),
  projection: new Matrix4(),
  forward: new Vector3(),
  point: new Vector3(),
  sphere: new Sphere(),
}

/** Moored Koli boats and small sailboats, riding the bay's swell. */
export const Boats = forwardRef<BoatsHandle, BoatsProps>(function Boats(
  { position = [0, 0, 0], rotation = [0, 0, 0], seed = 1, boats, level, range = 500, measure = 'distance', near = 200, capacity = 32 },
  ref,
) {
  const world = useWorld()
  const unit = world.unit
  const clock = world.now ?? (() => Date.now())
  const water = level ?? world.ground + TIDE
  const list = useMemo<BoatSpec[]>(() => boats ?? mooring(0, 0, seed, { count: 5, spread: 30, heading: 0, sail: 0.2 }), [boats, seed])

  // The eight models: a Koli boat in each of its baked variants and the sailboat, each near and far.
  const model = useMemo(() => {
    const material = patchInstancedLambert(new MeshLambertMaterial({ name: 'boat', vertexColors: true }))
    const entries = new Map<string, Entry>()
    const make = (key: string, geometry: BufferGeometry): void => {
      const mesh = new InstancedMesh(geometry, material, capacity)
      mesh.name = `boats-${key}`
      // The colour attribute must exist from the first compile: it is part of the program's key.
      mesh.setColorAt(0, scratch.colour.set(0xffffff))
      // Always visible, with a count of 0 while it has nothing to draw: three draws no instance for a count of 0 (and counts no
      // call), and a mesh that flipped `visible` as boats came and went at the edge of the view would read, to the haze's
      // no-pop recorder (hazeWatch.ts), as geometry appearing in clear air.
      mesh.count = 0
      // The boats are placed each frame from the camera's own view, so three's own frustum test has nothing to add (and
      // the instances' bounds would have to be recomputed every frame).
      mesh.frustumCulled = false
      entries.set(key, { mesh, geometry, used: 0 })
    }
    for (let v = 0; v < KOLI_VARIANTS; v++) for (const lod of ['near', 'far'] as const) make(`koli${v}-${lod}`, koliGeometry(lod, v, seed))
    for (const lod of ['near', 'far'] as const) make(`sail-${lod}`, sailGeometry(lod))
    return { material, entries }
  }, [capacity, seed])
  useEffect(
    () => () => {
      for (const entry of model.entries.values()) {
        entry.mesh.dispose()
        entry.geometry.dispose()
      }
      model.material.dispose()
    },
    [model],
  )

  // Each boat's own constants: the swing's phase and period, and its hull colour as an instance colour.
  const traits = useMemo(
    () =>
      list.map((boat) => {
        const next = rng(boat.seed * 31 + 7)
        return { phase: next() * Math.PI * 2, period: 22 + next() * 26, colour: new Color().setHex(boat.hull, 'srgb'), hidden: false, isNear: false }
      }),
    [list],
  )

  const handle = useRef<BoatsHandle>({
    lanterns: new Float32Array(capacity * 3),
    fades: new Float32Array(capacity),
    count: 0,
    drawn: { koliNear: 0, koliFar: 0, sailNear: 0, sailFar: 0 },
  })
  useImperativeHandle(ref, () => handle.current, [])

  useFrame(({ camera }) => {
    const out = handle.current
    for (const entry of model.entries.values()) entry.used = 0
    out.count = 0
    out.drawn.koliNear = out.drawn.koliFar = out.drawn.sailNear = out.drawn.sailFar = 0

    camera.updateMatrixWorld()
    scratch.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    scratch.frustum.setFromProjectionMatrix(scratch.projection)
    const e = camera.matrixWorld.elements
    scratch.forward.set(-e[8]!, -e[9]!, -e[10]!)
    const [cx, cy, cz] = [e[12]!, e[13]!, e[14]!]
    const seconds = clock() / 1000
    const yawGroup = rotation[1] ?? 0
    const [gc, gs] = [Math.cos(yawGroup), Math.sin(yawGroup)]

    for (let i = 0; i < list.length && out.count < capacity; i++) {
      const boat = list[i]!
      const trait = traits[i]!
      // The boat's place in the world: the group's own offset and turn about y.
      const wx = position[0] + boat.x * gc + boat.z * gs
      const wz = position[2] - boat.x * gs + boat.z * gc
      const dx = wx - cx
      const dz = wz - cz
      const flat = Math.hypot(dx, dz)
      const metric = measure === 'depth' ? dx * scratch.forward.x + (water - cy) * scratch.forward.y + dz * scratch.forward.z : Math.hypot(flat, water - cy)
      // 5% of hysteresis, as the world's haze cutoffs have: a boat on the line neither pops in nor out.
      const away = metric > (trait.hidden ? range : range * 1.05)
      trait.hidden = away
      if (away) continue
      const reach = (boat.kind === 'koli' ? KOLI_RADIUS : SAIL_RADIUS) * boat.scale * unit + 2
      if (!scratch.frustum.intersectsSphere(scratch.sphere.set(scratch.point.set(wx, water, wz), reach))) continue

      const length = (boat.kind === 'koli' ? KOLI.length : SAIL.length) * boat.scale * unit
      const beam = (boat.kind === 'koli' ? KOLI.beam : SAIL.beam) * boat.scale * unit
      const yaw = boat.yaw + yawGroup + swing(seconds, trait.phase, trait.period)
      const r = ride(wx, wz, yaw, length * 0.7, beam * 0.8, seaClock.time, flat, seaClock.height)
      // Sat 3 cm into the water: a hull rides on its waterline, not on a plane through the crest.
      const y = water + r.heave * unit - 0.03 * unit * boat.scale

      scratch.euler.set(r.pitch, yaw, r.roll, 'YXZ')
      scratch.quaternion.setFromEuler(scratch.euler)
      scratch.position.set(wx, y, wz)
      scratch.scale.setScalar(boat.scale * unit)
      scratch.matrix.compose(scratch.position, scratch.quaternion, scratch.scale)

      // Near or far, with 8% hysteresis on the switch.
      trait.isNear = flat < (trait.isNear ? near * 1.08 : near)
      const key = boat.kind === 'koli' ? `koli${((boat.seed % KOLI_VARIANTS) + KOLI_VARIANTS) % KOLI_VARIANTS}` : 'sail'
      const entry = model.entries.get(`${key}-${trait.isNear ? 'near' : 'far'}`)!
      if (entry.used >= capacity) continue
      entry.mesh.setMatrixAt(entry.used, scratch.matrix)
      entry.mesh.setColorAt(entry.used, trait.colour)
      entry.used++
      const slot = boat.kind === 'koli' ? (trait.isNear ? 'koliNear' : 'koliFar') : trait.isNear ? 'sailNear' : 'sailFar'
      out.drawn[slot]++

      // The lantern, hung where the model says, carried by the same matrix; it fades out over the last fifth of the range.
      const lamp = boat.kind === 'koli' ? KOLI_LANTERN : SAIL_LANTERN
      scratch.point.set(lamp[0], lamp[1], lamp[2]).applyMatrix4(scratch.matrix)
      out.lanterns[out.count * 3] = scratch.point.x
      out.lanterns[out.count * 3 + 1] = scratch.point.y
      out.lanterns[out.count * 3 + 2] = scratch.point.z
      const x = Math.min(1, Math.max(0, (metric - range * 0.78) / (range * 0.22)))
      out.fades[out.count] = 1 - x * x * (3 - 2 * x)
      out.count++
    }

    for (const entry of model.entries.values()) {
      const { mesh, used } = entry
      mesh.count = used
      if (used > 0) {
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      }
    }
  })

  return (
    <group name="boats">
      {[...model.entries.values()].map((entry) => (
        <primitive key={entry.mesh.name} object={entry.mesh} />
      ))}
    </group>
  )
})
