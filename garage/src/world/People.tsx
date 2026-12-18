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
// Culling (PE1fix 1, 3): the figures are bucketed by their own station along the promenade's kerb line — 256 m a block — and
// each bucket is its own instanced mesh with its own bounding sphere, frustum culling left on. The sphere is taken from the
// whole instance buffer AND from every walker's and jogger's swept route, because a bucket whose `count` is 0 computes an
// empty sphere at the world origin and a walker's matrix is rewritten outside the box its bake position would give it. A
// block's *visibility* follows the world's own haze range (haze.ts, as the tiles', the stone's and the lamps' do) so that
// nothing ever appears or disappears inside the haze. The far distance is a *fade* of the instance count rather than a
// switch, so a block is never drawn at the count it was not drawing a frame ago: figures thin out one at a time across
// PEOPLE_FADE, which at those distances is under ten pixels of haze.
//
// Walkers and joggers move: their station along the kerb line advances or falls back each frame, and every drawn mover's
// matrix is rewritten every frame — a far one's too, so a walker never freezes and then snaps back into place. The route is
// a chain of interpolated cross-sections (promenadeFrame), not the nearest segment's normal: the normal of the segment a
// walker is in jumps by up to 5 m at a bend, which used to teleport it across the promenade and onto the carriageway. Each
// one turns round at its block's ends rather than popping from one to the other, and the route is inset from the promenade's
// own ends.
import { useLayoutEffect, useMemo } from 'react'
import { Box3, BufferGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Sphere, Vector3 } from 'three'
import { useCutoff } from './Cutoffs'
import { awayAt, boundsAt, boundsDistance, boundsOf, frameView, haze, type Bounds, type View } from './haze'
import { night } from './night'
import { patchInstancedLambert } from './instancedLambert'
import { PERSON, STREET, TILE } from './format'
import { figureParts, FIGURE_HEIGHT, furnitureParts, STRIDE, type FigureParts } from './peopleFigure'

/** The figures are bucketed by the grid's 256 m tile, by their own station along the promenade: one instanced mesh a block a
 *  pose a part. A station interval is the walkers' own measure, so a mover's route cannot leave its bucket. */
export const PEOPLE_BLOCK = TILE
/** The distance band (m) a block's figures thin out across: all of them within the near end, none past the far one. A
 *  switch at one distance used to pop whole blocks; a figure here is under ten pixels, and the haze hides the rest.
 *  INT2fix 5 measured the narrower 95–150 m band against this one and it does not pay: the people's whole cost uncapped
 *  is 0.5–1.4 ms of a ~12–14 ms frame, and the gate's medians for the commit with the band (f664083, 23.5 ms) against the
 *  one without it (47c107b, 22.9 ms) differ by less than the gate's own run-to-run spread, so the band was put back. */
export const PEOPLE_FADE = [110, 180] as const
/** The route's inset from the promenade's own ends (m): a walker turns round before the end wall, not inside it. */
export const ROUTE_INSET = 3
/** The share of the crowd drawn by day: the brief has the evenings busiest, so the day is thinner. */
export const DAY_SHARE = 0.62
/** The two moving poses, as the bake's POSES order has them (0 sit, 1 stand, 2 walk, 3 jog). */
export const MOVING = [2, 3] as const
/** Bench and bin paint (sRGB): a dark municipal green, and a galvanised grey. */
export const FURNITURE_TINT = [0x2f4a33, 0x4b5150] as const
/** How far a figure reaches from its own origin in plan (m): its arms and its stride, at the widest build. */
const FIGURE_REACH = 0.7
/** How tall a figure may stand above the ground it stands on (m), with its bob. */
const FIGURE_TOP = 2

type Part = keyof FigureParts
/** A key's part: one of the figure's three, or the two builds of a moving pose's legs. */
type KeyPart = Part | 'legs'
/** A bucket's mesh: one part of one pose in one block (the furniture's `pose` is -1). */
type Bucket = { mesh: InstancedMesh; part: Part | 'furniture'; pose: number; total: number }
/** One block of the grid: its meshes, its bounds for the distance cutoff, and the movers the cutoff animates. */
type Piece = { key: string; bounds: Bounds; buckets: Bucket[]; movers: Mover[]; hidden: boolean }
/** One walker or jogger: its skin and top meshes, its two leg builds (the same index in each), where it walks, and how
 *  fast. `walked` is the ground it has covered, which is what picks the leg: stride phase is distance, not time. */
type Mover = { meshes: InstancedMesh[]; legs: [InstancedMesh, InstancedMesh]; index: number; pose: number; station: number; lateral: number; speed: number; low: number; high: number; height: number; build: number; y: number; phase: number; stride: number; walked: number }
/** What the per-frame cutoff reads and writes: the page's crowd, and its clock. */
export type Crowd = { pieces: Piece[]; movers: Mover[]; clock: number; frame: PromenadeFrame }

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

/**
 * The promenade line with the cross-section its offsets are taken from (PE1fix 2). At each vertex the *bisector* of the two
 * segments that meet there, and how far out that corner's cross-section must sit for the offset line to keep its distance
 * from both (the mitre, clamped): a point `lateral` metres off the line is then a continuous function of the station, and a
 * walker at a bend turns rather than jumping the width of the segment's normal. The line's right is the sea, as the sea
 * face's own lines are offset.
 */
export type PromenadeFrame = PromenadeLine & { right: Float64Array; yaw: Float64Array }

export function promenadeFrame(points: [number, number][]): PromenadeFrame {
  const line = promenadeLine(points)
  const n = points.length
  const right = new Float64Array(n * 2)
  const yaw = new Float64Array(n)
  const segment = (i: number): [number, number] => {
    const j = Math.min(n - 1, i + 1)
    const [dx, dz] = [points[j]![0] - points[i]![0], points[j]![1] - points[i]![1]]
    const length = Math.hypot(dx, dz) || 1
    return [dx / length, dz / length]
  }
  for (let i = 0; i < n; i++) {
    const before = i > 0 ? segment(i - 1) : null
    const after = i + 1 < n ? segment(i) : null
    const [ux, uz] = before && after ? [before[0] + after[0], before[1] + after[1]] : (after ?? before)!
    const length = Math.hypot(ux, uz) || 1
    const [bx, bz] = [ux / length, uz / length]
    // How far out the mitre reaches: 1/cos(half the turn), clamped so a hairpin cannot throw a cross-section 20 m out.
    const cos = after ? bx * after[0] + bz * after[1] : 1
    const mitre = Math.min(1.5, 1 / Math.max(cos, 0.5))
    right[i * 2] = -bz * mitre
    right[i * 2 + 1] = bx * mitre
    yaw[i] = Math.atan2(-bx, -bz)
  }
  return { ...line, right, yaw }
}

/** Where a walker at a station and a lateral is, and which way it faces along the line: the frame's own cross-sections,
 *  interpolated. Written into `out`, which the per-frame path reuses: nothing here allocates. */
export type RoutePoint = { x: number; z: number; yaw: number }
export const routeScratch: RoutePoint = { x: 0, z: 0, yaw: 0 }

/** The shortest way round from one angle to another, `t` of the way (radians). */
export function turn(from: number, to: number, t: number): number {
  let d = (to - from) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return from + d * t
}

export function routeAt(frame: PromenadeFrame, station: number, lateral: number, out: RoutePoint = routeScratch): RoutePoint {
  const { points, stations, right, yaw } = frame
  const last = stations.length - 1
  const at = Math.min(stations[last]!, Math.max(0, station))
  let i = 0
  while (i + 2 < stations.length && at > stations[i + 1]!) i++
  const length = stations[i + 1]! - stations[i]!
  const t = length > 0 ? Math.min(1, Math.max(0, (at - stations[i]!) / length)) : 0
  const [ax, az] = points[i]!
  const [bx, bz] = points[i + 1]!
  // The cross-section, interpolated between the two vertices' own: continuous at the vertex, where both give the same one.
  const rx = right[i * 2]! + (right[i * 2 + 2]! - right[i * 2]!) * t
  const rz = right[i * 2 + 1]! + (right[i * 2 + 3]! - right[i * 2 + 1]!) * t
  out.x = ax + (bx - ax) * t + rx * lateral
  out.z = az + (bz - az) * t + rz * lateral
  out.yaw = turn(yaw[i]!, yaw[i + 1]!, t)
  return out
}

/** The share of a block's figures drawn at `d` metres: all of them at the near end of PEOPLE_FADE, none past its far end. */
export function fadeAt(d: number): number {
  const [near, far] = PEOPLE_FADE
  return Math.min(1, Math.max(0, (far - d) / (far - near)))
}

/**
 * The four poses' and the furniture's geometries, made once for the page (a figure never changes; only its place). A moving
 * pose has two builds, one a half stride behind the other (PE1fix look 5): its legs are drawn from whichever it is on.
 */
let geometries: { poses: FigureParts[]; strides: [FigureParts, FigureParts][]; bench: BufferGeometry; bin: BufferGeometry } | null = null
export function peopleGeometries() {
  geometries ??= {
    poses: [0, 1, 2, 3].map((pose) => figureParts(pose)),
    // Only the legs differ down the stride, but the arms do too (they oppose the legs), and both live on the moving poses.
    strides: [2, 3].map((pose) => [figureParts(pose, 0), figureParts(pose, 1)] as [FigureParts, FigureParts]),
    ...furnitureParts(),
  }
  return geometries
}

/** The crowd's one material: the traffic's own instanced Lambert (vertex coloured, per-instance colour, the shared program
 *  of instancedLambert.ts), named for the composition pass. Shared by every block, every pose and the furniture, as the tetrapods' stone is. */
let peopleMaterial: MeshLambertMaterial | null = null
export function crowdMaterial(): MeshLambertMaterial {
  peopleMaterial ??= patchInstancedLambert(new MeshLambertMaterial({ name: 'people', vertexColors: true }))
  return peopleMaterial
}

/**
 * Frees what a renderer made of the page's shared figures and material when the world closes (Area.tsx): they live outside
 * any tile, and three hangs a 'dispose' listener on every part it uploads, so without this each closed world's renderer — and
 * its WebGL context — stays alive behind them (leak.spec, as the tetrapods' stone and the roof tanks once did). The arrays
 * stay: the next world's renderer uploads them again.
 */
export function releasePeopleModels(): void {
  if (geometries) {
    for (const parts of geometries.poses) for (const geometry of Object.values(parts)) geometry.dispose()
    for (const pair of geometries.strides) for (const parts of pair) for (const geometry of Object.values(parts)) geometry.dispose()
    geometries.bench.dispose()
    geometries.bin.dispose()
  }
  peopleMaterial?.dispose()
}

const colour = new Color()
const matrix = new Matrix4()
const position = new Vector3()
const rotation = new Quaternion()
const scale = new Vector3()
const up = new Vector3(0, 1, 0)
/** A figure's own across axis (its +x): what a walker leans forward about, pivoting at its feet. */
const across = new Vector3(1, 0, 0)
const lean = new Quaternion()
/** The leg build a mover is not on: its triangles are still submitted, collapsed to a point. */
const collapsed = new Matrix4().makeScale(0, 0, 0)
/** Everything `updateCrowd` writes into, exported so a test can hold the per-frame path to using these same objects on
 *  every frame: no matrix, vector, route point or result object is made inside a frame (PE1fix 6). */
export const crowdScratch = { matrix, position, rotation, scale, lean, collapsed, route: routeScratch }
/** The promenade's own top (m), as the bake builds it (tools/world/seaface.ts's PROMENADE_HEIGHT): where the furniture stands.
 *  A person's row carries its own height — a sitter's is the wall's cap — but the furniture's does not, so it is named here. */
const FURNITURE_Y = 0.15

/** The promenade's people and furniture, from area.json's two flat arrays and the sea face's kerb line. */
export function People({ people, street, promenade }: { people: number[]; street: number[]; promenade: PromenadeLine }) {
  const built = useMemo(() => buildCrowd(people, street, promenade), [people, street, promenade])

  useCutoff((camera, dt) => updateCrowd(built, frameView(camera), night.value > 0.3, dt))

  useLayoutEffect(
    () => () => {
      // The geometries and the material are the page's (a drive outlives the world, as the tetrapods' are): a block's own
      // instance buffers are freed with it, and the shared parts when the area closes (releasePeopleModels).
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

/**
 * One frame of the crowd (PE1fix 3, 6): what each block draws, and where every drawn mover is. No allocations: the matrices
 * and the route point are the module's own scratch, so this runs a few times a hundred blocks a frame without feeding the
 * collector. The block's count is a fade of its distance (never a switch), and every mover in a drawn block has its matrix
 * rewritten — a far one's too, or it would freeze and then snap when the camera came back.
 */
export function updateCrowd(crowd: Crowd, view: View, evening: boolean, dt: number): void {
  crowd.clock += dt
  for (const piece of crowd.pieces) {
    piece.hidden = awayAt(boundsAt(piece.bounds, haze, view), piece.hidden)
    const fade = piece.hidden ? 0 : fadeAt(boundsDistance(piece.bounds, view))
    // What a block draws is its instance count, not its visibility: an instanced draw with no instances submits nothing. A
    // visibility change only ever lands past the range the haze would hide what the block holds (haze.spec), so a block
    // that is not haze-hidden stays visible and merely thins out.
    for (const { mesh, part, total } of piece.buckets) {
      mesh.visible = !piece.hidden
      mesh.count = fade <= 0 ? 0 : Math.max(1, Math.round(total * fade * (evening || part === 'furniture' ? 1 : DAY_SHARE)))
    }
    if (piece.hidden) continue
    for (const mover of piece.movers) {
      // Every part of a bucket has the same count, so the first mesh's says whether this one is drawn.
      if (mover.meshes[0]!.count <= mover.index) continue
      const at = routeAt(crowd.frame, mover.station, mover.lateral, routeScratch)
      const yaw = mover.speed < 0 ? at.yaw + Math.PI : at.yaw
      const bob = Math.sin(crowd.clock * (mover.pose === 3 ? 7.2 : 4.6) + mover.phase) * (mover.pose === 3 ? 0.035 : 0.018)
      const length = mover.height / FIGURE_HEIGHT
      // A walker leans a little forward and a jogger more (look 5), turning about its own feet, so the soles stay on the
      // ground it is standing on.
      lean.setFromAxisAngle(across, mover.pose === 3 ? -0.12 : -0.05)
      rotation.setFromAxisAngle(up, yaw).multiply(lean)
      scale.set(length * mover.build, length, length * mover.build)
      position.set(at.x, mover.y + bob, at.z)
      matrix.compose(position, rotation, scale)
      for (const mesh of mover.meshes) {
        mesh.setMatrixAt(mover.index, matrix)
        mesh.instanceMatrix.needsUpdate = true
      }
      // The stride (look 5): the legs alternate by the ground covered, and the build the figure is not on is collapsed.
      const step = Math.floor(mover.walked / mover.stride) & 1
      const drawn = mover.legs[step]!
      const hidden = mover.legs[1 - step]!
      drawn.setMatrixAt(mover.index, matrix)
      drawn.instanceMatrix.needsUpdate = true
      hidden.setMatrixAt(mover.index, collapsed)
      hidden.instanceMatrix.needsUpdate = true
    }
  }
  // The walkers' own stations advance here, once a frame, whatever the camera saw: their walk is part of the world's time.
  for (const mover of crowd.movers) {
    mover.station += mover.speed * dt
    mover.walked += Math.abs(mover.speed) * dt
    if (mover.station < mover.low) {
      mover.station = mover.low
      mover.speed = Math.abs(mover.speed)
    } else if (mover.station > mover.high) {
      mover.station = mover.high
      mover.speed = -Math.abs(mover.speed)
    }
  }
}

/** A person's place in the day's trimming order: its own place along the promenade, hashed, so a bucket's dropped tail is
 *  a scatter of figures and not its far end. */
const seedOf = (x: number, z: number, station: number): number => {
  const v = Math.sin(x * 12.9898 + z * 78.233 + station * 37.719) * 43758.5453
  return v - Math.floor(v)
}

/** The block a station is in: the promenade's own 256 m intervals, which is what a walker's route is measured against. */
const blockOfStation = (station: number): string => `${Math.floor(station / PEOPLE_BLOCK)}`

/** The crowd: a mesh a bucket, every person written into it, and the movers the cutoff animates. */
export function buildCrowd(people: number[], street: number[], promenade: PromenadeLine): Crowd {
  const frame = promenadeFrame(promenade.points)
  const parts = peopleGeometries()
  const material = crowdMaterial()
  const counts = new Map<string, number>()
  const keyOf = (block: string, pose: number, part: Part): string => `${block}:${pose}:${part}`
  /** The key a figure part is written at. A moving pose's legs are two buckets (look 5): the two halves of its stride. */
  const legKey = (block: string, pose: number, step: number): string => `${block}:${pose}:legs:${step}`
  const keysOf = (block: string, pose: number, part: Part): string[] =>
    part === 'bottom' && (pose === 2 || pose === 3) ? [legKey(block, pose, 0), legKey(block, pose, 1)] : [keyOf(block, pose, part)]
  const furn = (block: string, kind: number): string => `${block}:f${kind}`
  const moving = (pose: number): boolean => pose === 2 || pose === 3
  const span = promenade.stations[promenade.stations.length - 1] ?? 0
  // The furniture's station is read back from its own place: the bake writes where it stands, not where it is along the line.
  const streetStation = (i: number): number => stationAlong(promenade, [street[i]!, street[i + 1]!])
  for (let i = 0; i + PERSON <= people.length; i += PERSON) {
    const [x, z, , , pose, , , , , , station] = people.slice(i, i + PERSON) as number[]
    const block = blockOfStation(station!)
    for (const part of ['skin', 'top', 'bottom'] as const) for (const key of keysOf(block, pose!, part)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const key = furn(blockOfStation(streetStation(i)), street[i + 3]!)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const meshes = new Map<string, InstancedMesh>()
  const buckets = new Map<string, Bucket[]>()
  for (const [key, count] of counts) {
    const [block, poseOrKind, part, step] = key.split(':') as [string, string, KeyPart | undefined, string | undefined]
    const pose = part ? Number(poseOrKind) : -1
    // A moving pose's legs have their own two builds; everything else has one geometry a part.
    const geometry = part
      ? part === 'legs'
        ? parts.strides[pose - 2]![Number(step)]!.bottom
        : parts.poses[pose]![part]
      : Number(poseOrKind.slice(1)) === 0
        ? parts.bench
        : parts.bin
    const mesh = new InstancedMesh(geometry, material, count)
    mesh.name = `people-${key.replaceAll(':', '-')}`
    mesh.count = 0
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3)
    meshes.set(key, mesh)
    buckets.set(block, [...(buckets.get(block) ?? []), { mesh, part: part === 'legs' ? 'bottom' : (part ?? 'furniture'), pose, total: count }])
  }
  const next = new Map<string, number>()
  const take = (key: string): number => {
    const at = next.get(key) ?? 0
    next.set(key, at + 1)
    return at
  }
  const movers: Mover[] = []
  // The rows the figures are written in: a hash of their own place, not the bake's order. By day a share of each bucket is
  // left out (the instance count), and that share is a bucket's last instances. In the bake's order those are the block's
  // far end, so a block would empty from one end in every daylight frame; in this order the ones left out are scattered.
  const order = Array.from({ length: Math.floor(people.length / PERSON) }, (_, row) => row).sort(
    (a, b) => seedOf(people[a * PERSON]!, people[a * PERSON + 1]!, people[a * PERSON + 10]!) - seedOf(people[b * PERSON]!, people[b * PERSON + 1]!, people[b * PERSON + 10]!),
  )
  for (const row of order) {
    const i = row * PERSON
    const [x, z, y, yaw, pose, height, build, top, bottom, skin, station, lateral, speed] = people.slice(i, i + PERSON) as [
      number, number, number, number, number, number, number, number, number, number, number, number, number,
    ]
    const block = blockOfStation(station)
    const length = height / FIGURE_HEIGHT
    // A figure that stands looks its own way, a little off the bake's facing (look 5): a row of people at the wall is not a
    // row of mannequins. Sitters keep theirs exactly, because their seat is placed by the edge they face (PE1fix 5).
    rotation.setFromAxisAngle(up, pose === 1 ? yaw + (seedOf(x, z, station) - 0.5) * 0.36 : yaw)
    scale.set(length * build, length, length * build)
    position.set(x, y, z)
    matrix.compose(position, rotation, scale)
    const index = take(keyOf(block, pose, 'skin'))
    // The legs of a moving pose are written into both builds at the same index: the frame picks which one is drawn.
    const steps = moving(pose) ? [0, 1] : [-1]
    for (const part of ['skin', 'top', 'bottom'] as const) {
      for (const step of part === 'bottom' && moving(pose) ? steps : [-1]) {
        const key = step < 0 ? keyOf(block, pose, part) : legKey(block, pose, step)
        const mesh = meshes.get(key)!
        mesh.setMatrixAt(index, matrix)
        mesh.setColorAt(index, colour.setHex(part === 'skin' ? skin : part === 'top' ? top : bottom))
      }
    }
    if (MOVING.includes(pose as 2 | 3)) {
      // Its own block's stretch of the promenade, inset from the promenade's ends: it turns round at the ends instead of
      // vanishing into the next block or standing inside the sea face's end wall.
      const blockStart = Number(block) * PEOPLE_BLOCK
      const low = Math.max(ROUTE_INSET, blockStart)
      const high = Math.min(span - ROUTE_INSET, blockStart + PEOPLE_BLOCK)
      movers.push({
        meshes: [meshes.get(keyOf(block, pose, 'skin'))!, meshes.get(keyOf(block, pose, 'top'))!],
        legs: [meshes.get(legKey(block, pose, 0))!, meshes.get(legKey(block, pose, 1))!],
        index,
        pose,
        station: Math.min(high, Math.max(low, station)),
        lateral,
        speed: speed || 1,
        low: Math.min(low, high),
        high: Math.max(low, high),
        height,
        build,
        y,
        phase: (x * 0.37 + z * 0.61) % 6.28,
        stride: STRIDE[pose === 3 ? 1 : 0],
        // Where it is in its stride when the world opens: the bake's own station, so a pair walking together is not in step.
        walked: Math.abs(station) % (STRIDE[pose === 3 ? 1 : 0] * 2),
      })
    }
  }
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const [x, z, yaw, kind, length] = street.slice(i, i + STREET) as [number, number, number, number, number]
    const key = furn(blockOfStation(streetStation(i)), kind)
    const mesh = meshes.get(key)
    if (!mesh) continue
    const index = take(key)
    rotation.setFromAxisAngle(up, yaw)
    // A bench's length runs across its own x (its slats are 1.7 m long): the instance stretches it to the baked length.
    scale.set(length / 1.7, 1, 1)
    position.set(x, FURNITURE_Y, z)
    matrix.compose(position, rotation, scale)
    mesh.setMatrixAt(index, matrix)
    mesh.setColorAt(index, colour.setHex(FURNITURE_TINT[kind] ?? FURNITURE_TINT[0]))
  }
  const pieces: Piece[] = []
  for (const [block, list] of buckets) {
    const own = movers.filter((mover) => list.some(({ mesh }) => mover.meshes.includes(mesh)))
    // Each mesh's own box: every instance in its whole buffer (not only the drawn count), and every mover's swept route.
    const boxes = new Map<InstancedMesh, Box3>()
    for (const { mesh } of list) boxes.set(mesh, boundsOf(mesh).box)
    const sweep = new Box3()
    for (const mover of own) {
      sweptBox(frame, mover, sweep)
      for (const mesh of mover.meshes) boxes.get(mesh)?.union(sweep)
    }
    const box = new Box3()
    for (const one of boxes.values()) box.union(one)
    for (const [mesh, own] of boxes) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      // The sphere from the box that holds the instances and the routes: computed while `count` is 0, three would take it
      // from an empty buffer and centre it at the world's origin (the blocker the review found).
      mesh.boundingSphere ??= new Sphere()
      own.getBoundingSphere(mesh.boundingSphere)
    }
    pieces.push({ key: block, bounds: { box, centre: box.getCenter(new Vector3()), half: box.getSize(new Vector3()).multiplyScalar(0.5) }, buckets: list, movers: own, hidden: false })
  }
  return { pieces, movers, clock: 0, frame }
}

/** A mover's swept box: its route from end to end, each point as wide as a figure reaches and as tall as one stands. */
function sweptBox(frame: PromenadeFrame, mover: Mover, out: Box3): void {
  out.makeEmpty()
  const point = new Vector3()
  for (let station = mover.low; station <= mover.high; station += 2) {
    const at = routeAt(frame, station, mover.lateral, routeScratch)
    out.expandByPoint(point.set(at.x - FIGURE_REACH, mover.y, at.z - FIGURE_REACH))
    out.expandByPoint(point.set(at.x + FIGURE_REACH, mover.y + FIGURE_TOP, at.z + FIGURE_REACH))
  }
  const at = routeAt(frame, mover.high, mover.lateral, routeScratch)
  out.expandByPoint(point.set(at.x - FIGURE_REACH, mover.y, at.z - FIGURE_REACH))
  out.expandByPoint(point.set(at.x + FIGURE_REACH, mover.y + FIGURE_TOP, at.z + FIGURE_REACH))
}
