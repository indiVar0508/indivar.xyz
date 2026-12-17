// The promenade's people, drawn (M3 PE1; spec 2026-12-14 §4, "People"). The bake places them (tools/world/people.ts) and
// writes them into area.json at PERSON numbers each; this draws each as an instanced low-poly figure in four poses and three
// parts — the skin, the upper garment and the lower garment, one instanced draw a part, because an instanced Lambert
// material carries ONE colour per instance and a person has three (face, shirt, trousers).
//
// The material is a plain instanced MeshLambertMaterial with vertex colours and an instance colour: the traffic's own
// program (src/world/traffic/Traffic.tsx), as the tetrapods' and the median's materials are, so the crowd adds no shader
// program to the world. The geometry is white, so the instance colour is the garment (the hair is a dark vertex colour, so
// it stays dark whatever the skin).
//
// Culling: the figures are bucketed by the grid's 256 m block (as the lamps and the median are), each bucket its own
// instanced mesh with its own bounds, frustum culling left on, and hidden past PEOPLE_FAR (150 m) — a promenade 300 m up
// the road is not 250 figures of vertex work. The evening is busiest: by day a share of each bucket is left out (the count),
// in the evening all of it draws.
//
// Walkers and joggers move: their station along the promenade's own kerb line advances or falls back each frame, and within
// PEOPLE_MOVE metres of the camera their matrices are rewritten (a few dozen a frame, never the whole crowd). Each one turns
// round at its block's ends rather than popping from one to the other.
import { useLayoutEffect, useMemo } from 'react'
import { Box3, BufferGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three'
import { useCutoff } from './Cutoffs'
import { awayAt, boundsOf, frameView, type Bounds } from './haze'
import { night } from './night'
import { PERSON, STREET, TILE } from './format'
import { figureParts, FIGURE_HEIGHT, furnitureParts, type FigureParts } from './peopleFigure'

/** The figures are bucketed by the grid's 256 m tile: one instanced mesh a block a pose a part, culled by its own bounds. */
export const PEOPLE_BLOCK = TILE
/** Past this distance (m) a block's figures are not drawn: under 15 px there, and the haze owns that band. */
export const PEOPLE_FAR = 150
/** The band's hysteresis (m): a block hidden at 150 m is drawn again at 135, so a camera rocking at the cutoff cannot pop. */
export const PEOPLE_NEAR = 135
/** Within this distance (m) of the camera a walker's or a jogger's matrix is rewritten each frame. */
export const PEOPLE_MOVE = 80
/** The share of the crowd drawn by day: the brief has the evenings busiest, so the day is thinner. */
export const DAY_SHARE = 0.62
/** The two moving poses, as the bake's POSES order has them (0 sit, 1 stand, 2 walk, 3 jog). */
export const MOVING = [2, 3] as const
/** Bench and bin paint (sRGB): a dark municipal green, and a galvanised grey. */
export const FURNITURE_TINT = [0x2f4a33, 0x4b5150] as const

type Part = keyof FigureParts
/** A bucket's mesh: one part of one pose in one block (the furniture's `pose` is -1). */
type Bucket = { mesh: InstancedMesh; part: Part | 'furniture'; pose: number; total: number }
/** One block of the grid: its meshes, its bounds for the distance cutoff, and the movers the cutoff animates. */
type Piece = { key: string; bounds: Bounds; buckets: Bucket[]; movers: Mover[]; hidden: boolean }
/** One walker or jogger: its three parts' mesh (and its index in each), where it walks, and how fast. */
type Mover = { meshes: InstancedMesh[]; index: number; pose: number; station: number; lateral: number; speed: number; low: number; high: number; height: number; build: number; phase: number }

/** The promenade's kerb line as the walkers read it: the stations and the points, from area.json's own rounded line. */
export type PromenadeLine = { points: [number, number][]; stations: number[] }

export function promenadeLine(points: [number, number][]): PromenadeLine {
  const stations = [0]
  for (let i = 1; i < points.length; i++) stations.push(stations[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]))
  return { points, stations }
}

/** The point `s` metres along a line, and the unit direction it runs in there. */
export function lineAt(line: PromenadeLine, s: number): { point: [number, number]; dir: [number, number] } {
  const { points, stations } = line
  const at = Math.min(stations[stations.length - 1]!, Math.max(0, s))
  for (let i = 0; i + 1 < points.length; i++) {
    const length = stations[i + 1]! - stations[i]!
    if (length <= 0) continue
    if (at <= stations[i + 1]! || i === points.length - 2) {
      const t = Math.min(1, Math.max(0, (at - stations[i]!) / length))
      const [a, b] = [points[i]!, points[i + 1]!]
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
    }
  }
  return { point: points[points.length - 1]!, dir: [0, -1] }
}

/** The station (m) of a point against a promenade line. */
export function stationAlong(line: PromenadeLine, [x, z]: [number, number]): number {
  let best = { station: 0, d: Infinity }
  for (let i = 0; i + 1 < line.points.length; i++) {
    const length = line.stations[i + 1]! - line.stations[i]!
    if (length <= 0) continue
    const [a, b] = [line.points[i]!, line.points[i + 1]!]
    const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    const t = Math.min(length, Math.max(0, (x - a[0]) * dx + (z - a[1]) * dz))
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
    if (d < best.d) best = { station: line.stations[i]! + t, d }
  }
  return best.station
}

/** The four poses' and the furniture's geometries, made once for the page (a figure never changes; only its place). */
let geometries: { poses: FigureParts[]; bench: BufferGeometry; bin: BufferGeometry } | null = null
function peopleGeometries() {
  geometries ??= { poses: [0, 1, 2, 3].map((pose) => figureParts(pose)), ...furnitureParts() }
  return geometries
}

/** The crowd's one material: the traffic's own instanced Lambert (vertex coloured, per-instance colour), named for the
 *  composition pass. Shared by every block, every pose and the furniture, as the tetrapods' stone is. */
let peopleMaterial: MeshLambertMaterial | null = null
function crowdMaterial(): MeshLambertMaterial {
  peopleMaterial ??= new MeshLambertMaterial({ name: 'people', vertexColors: true })
  return peopleMaterial
}

const colour = new Color()
const matrix = new Matrix4()
const position = new Vector3()
const rotation = new Quaternion()
const scale = new Vector3()
const up = new Vector3(0, 1, 0)
const PROMENADE_Y = 0.15

/** The promenade's people and furniture, from area.json's two flat arrays and the sea face's kerb line. */
export function People({ people, street, promenade }: { people: number[]; street: number[]; promenade: PromenadeLine }) {
  const built = useMemo(() => build(people, street, promenade), [people, street, promenade])

  useCutoff((camera, dt) => {
    const view = frameView(camera)
    const evening = night.value > 0.3
    built.clock += dt
    for (const piece of built.pieces) {
      const distance = Math.hypot(piece.bounds.centre.x - view.at.x, piece.bounds.centre.z - view.at.z)
      piece.hidden = awayAt(distance, piece.hidden, { measure: 'distance', show: PEOPLE_NEAR, hide: PEOPLE_FAR })
      for (const { mesh, part, total } of piece.buckets) {
        mesh.visible = !piece.hidden
        // The evening is busiest: by day a share of each bucket is left out. Every part of a bucket gets the same count,
        // so a figure never lost its shirt and kept its trousers.
        mesh.count = piece.hidden ? 0 : part === 'furniture' ? total : evening ? total : Math.max(1, Math.round(total * DAY_SHARE))
      }
      if (piece.hidden) continue
      for (const mover of piece.movers) {
        const { point, dir } = lineAt(promenade, mover.station)
        if (Math.hypot(point[0] - view.at.x, point[1] - view.at.z) > PEOPLE_MOVE) continue
        const way = mover.speed < 0 ? -1 : 1
        const yaw = Math.atan2(-dir[0] * way, -dir[1] * way)
        const bob = Math.sin(built.clock * (mover.pose === 3 ? 7.2 : 4.6) + mover.phase) * (mover.pose === 3 ? 0.035 : 0.018)
        const length = mover.height / FIGURE_HEIGHT
        rotation.setFromAxisAngle(up, yaw)
        scale.set(length * mover.build, length, length * mover.build)
        position.set(point[0] - dir[1] * mover.lateral, PROMENADE_Y + bob, point[1] + dir[0] * mover.lateral)
        matrix.compose(position, rotation, scale)
        for (const mesh of mover.meshes) {
          mesh.setMatrixAt(mover.index, matrix)
          mesh.instanceMatrix.needsUpdate = true
        }
      }
    }
    // The walkers' own stations advance here, once a frame, whatever the camera saw: their walk is part of the world's time.
    for (const mover of built.movers) {
      mover.station += mover.speed * dt
      if (mover.station < mover.low) {
        mover.station = mover.low
        mover.speed = Math.abs(mover.speed)
      } else if (mover.station > mover.high) {
        mover.station = mover.high
        mover.speed = -Math.abs(mover.speed)
      }
    }
  })

  useLayoutEffect(
    () => () => {
      // The geometries and the material are the page's (a drive outlives the world, as the tetrapods' are): a block's own
      // instance buffers are freed with it.
      for (const piece of built.pieces) for (const { mesh } of piece.buckets) mesh.dispose()
    },
    [built],
  )

  if (!built.pieces.length) return null
  return (
    <group name="people">
      {built.pieces.flatMap((piece) => piece.buckets.map(({ mesh }, index) => <primitive key={`${piece.key}-${index}`} object={mesh} />))}
    </group>
  )
}

/** The bucket a plan position is in: the grid's own tiles. */
const blockOf = (x: number, z: number): string => `${Math.floor(x / PEOPLE_BLOCK)}_${Math.floor(z / PEOPLE_BLOCK)}`

/** The crowd: a mesh a bucket, every person written into it, and the movers the cutoff animates. */
function build(people: number[], street: number[], promenade: PromenadeLine) {
  const parts = peopleGeometries()
  const material = crowdMaterial()
  const counts = new Map<string, number>()
  const keyOf = (block: string, pose: number, part: Part): string => `${block}:${pose}:${part}`
  const furn = (block: string, kind: number): string => `${block}:f${kind}`
  for (let i = 0; i + PERSON <= people.length; i += PERSON) {
    const [x, z, , , pose] = people.slice(i, i + PERSON) as [number, number, number, number, number]
    const block = blockOf(x, z)
    for (const part of ['skin', 'top', 'bottom'] as const) counts.set(keyOf(block, pose, part), (counts.get(keyOf(block, pose, part)) ?? 0) + 1)
  }
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const [x, z, , kind] = street.slice(i, i + STREET) as [number, number, number, number, number]
    counts.set(furn(blockOf(x, z), kind), (counts.get(furn(blockOf(x, z), kind)) ?? 0) + 1)
  }
  const meshes = new Map<string, InstancedMesh>()
  const buckets = new Map<string, Bucket[]>()
  for (const [key, count] of counts) {
    const [block, poseOrKind, part] = key.split(':') as [string, string, Part | undefined]
    const pose = part ? Number(poseOrKind) : -1
    const geometry = part ? parts.poses[pose]![part] : Number(poseOrKind.slice(1)) === 0 ? parts.bench : parts.bin
    const mesh = new InstancedMesh(geometry, material, count)
    mesh.name = `people-${key.replaceAll(':', '-')}`
    mesh.count = 0
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3)
    meshes.set(key, mesh)
    buckets.set(block, [...(buckets.get(block) ?? []), { mesh, part: part ?? 'furniture', pose, total: count }])
  }
  const next = new Map<string, number>()
  const take = (key: string): number => {
    const at = next.get(key) ?? 0
    next.set(key, at + 1)
    return at
  }
  const span = promenade.stations[promenade.stations.length - 1] ?? 0
  const movers: Mover[] = []
  for (let i = 0; i + PERSON <= people.length; i += PERSON) {
    const [x, z, y, yaw, pose, height, build, top, bottom, skin, station, lateral, speed] = people.slice(i, i + PERSON) as [
      number, number, number, number, number, number, number, number, number, number, number, number, number,
    ]
    const block = blockOf(x, z)
    const length = height / FIGURE_HEIGHT
    rotation.setFromAxisAngle(up, yaw)
    scale.set(length * build, length, length * build)
    position.set(x, y, z)
    matrix.compose(position, rotation, scale)
    const index = take(keyOf(block, pose, 'skin'))
    for (const part of ['skin', 'top', 'bottom'] as const) {
      const mesh = meshes.get(keyOf(block, pose, part))!
      mesh.setMatrixAt(index, matrix)
      mesh.setColorAt(index, colour.setHex(part === 'skin' ? skin : part === 'top' ? top : bottom))
    }
    if (MOVING.includes(pose as 2 | 3)) {
      // Its own block's stretch of the promenade: it turns round at the ends instead of vanishing into the next block.
      const blockStart = Math.floor(station / PEOPLE_BLOCK) * PEOPLE_BLOCK
      movers.push({
        meshes: (['skin', 'top', 'bottom'] as const).map((part) => meshes.get(keyOf(block, pose, part))!),
        index,
        pose,
        station,
        lateral,
        speed: speed || 1,
        low: Math.max(0, blockStart),
        high: Math.min(span, blockStart + PEOPLE_BLOCK),
        height,
        build,
        phase: (x * 0.37 + z * 0.61) % 6.28,
      })
    }
  }
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const [x, z, yaw, kind, length] = street.slice(i, i + STREET) as [number, number, number, number, number]
    const key = furn(blockOf(x, z), kind)
    const mesh = meshes.get(key)
    if (!mesh) continue
    const index = take(key)
    rotation.setFromAxisAngle(up, yaw)
    // A bench's length runs across its own x (its slats are 1.7 m long): the instance stretches it to the baked length.
    scale.set(length / 1.7, 1, 1)
    position.set(x, PROMENADE_Y, z)
    matrix.compose(position, rotation, scale)
    mesh.setMatrixAt(index, matrix)
    mesh.setColorAt(index, colour.setHex(FURNITURE_TINT[kind] ?? FURNITURE_TINT[0]))
  }
  const pieces: Piece[] = []
  for (const [block, list] of buckets) {
    const box = new Box3()
    for (const { mesh } of list) box.union(boundsOf(mesh).box)
    const bounds: Bounds = { box, centre: box.getCenter(new Vector3()), half: box.getSize(new Vector3()).multiplyScalar(0.5) }
    const own = movers.filter((mover) => list.some(({ mesh }) => mover.meshes.includes(mesh)))
    for (const { mesh } of list) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      // Its own bounds, padded a little: the walkers travel through their block, and a culled block is a whole block.
      mesh.computeBoundingSphere()
      if (mesh.boundingSphere) mesh.boundingSphere.radius += own.length ? 8 : 2
    }
    pieces.push({ key: block, bounds, buckets: list, movers: own, hidden: false })
  }
  return { pieces, movers, clock: 0 }
}
