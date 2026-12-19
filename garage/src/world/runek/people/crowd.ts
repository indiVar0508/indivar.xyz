// The crowd's instanced data and per-frame update (S2, S2b): the bake's people, sorted into block × variant groups, each with two
// InstancedMeshes (near and far figure) whose vertex shader skins from the clip bone texture. Every frame each person that is
// drawn goes into the near mesh if it is within LOD_NEAR of the camera and the far mesh if not, so the switch is per person
// (a group of people never pops at once) and only the few people close to the car pay for the detailed figure. Ported from M3's
// People.tsx: the route-following, the block culling, the haze-range visibility, the PEOPLE_FADE thinning, the seating clearance
// and the furniture all keep their old logic; only what a figure is — skinned geometry and clips — is new.
//
// Motion that belongs to the world is a uniform clock: the shader picks each instance's clip frame from its own phase and
// playback rate, so a frame changes only the walkers' matrices, whoever changed slot, and the one clock, not hundreds of attributes.
import { Box3, BufferGeometry, Color, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial, NearestFilter, PlaneGeometry, Quaternion, RGBAFormat, Sphere, Vector3 } from 'three'
import { awayAt, boundsAt, boundsDistance, frameView, haze, type Bounds, type View } from '../../haze'
import { night } from '../../night'
import { patchInstancedLambert } from '../../instancedLambert'
import { contactShadowMesh, releaseShadowMesh } from '../../components/ContactShadows'
import { PERSON, STREET, TILE } from '../../format'
import { furnitureParts, FIGURE_HEIGHT } from '../../peopleFigure'
import type { ClipSet } from './clips'
import { buildFigure, REGION, restPositions, type Lod, type Variant } from './figure'
import { BONE, CLIPS } from './rig'

export { BONE }
export type { Lod, Variant }

/** The distance (m) a block switches from its near LOD to its far one. Inside the haze band (110 m), so the switch is under
 *  the haze and a figure there is a few pixels; the meshes' instance order is identical, so the thinning does not move. */
export const LOD_NEAR = 22
/** The figures are bucketed by the grid's 256 m tile, by their own station along the promenade (M3 PE1). */
export const PEOPLE_BLOCK = 128
/** The distance band (m) a block's figures thin out across. */
export const PEOPLE_FADE = [110, 180] as const
export const ROUTE_INSET = 3
export const DAY_SHARE = 0.62
export const MOVING = [2, 3] as const
export const FURNITURE_TINT = [0x2f4a33, 0x4b5150] as const
const FIGURE_REACH = 1.05
const FIGURE_TOP = 2.05
const FURNITURE_Y = 0.15
const FPS = 30

export type PromenadeLine = { points: [number, number][]; stations: number[] }

export function promenadeLine(points: [number, number][]): PromenadeLine {
  const stations = [0]
  for (let i = 1; i < points.length; i++) stations.push(stations[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]))
  return { points, stations }
}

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
    const cos = after ? bx * after[0] + bz * after[1] : 1
    const mitre = Math.min(1.5, 1 / Math.max(cos, 0.5))
    right[i * 2] = -bz * mitre
    right[i * 2 + 1] = bx * mitre
    yaw[i] = Math.atan2(-bx, -bz)
  }
  return { ...line, right, yaw }
}

export type RoutePoint = { x: number; z: number; yaw: number }
export const routeScratch: RoutePoint = { x: 0, z: 0, yaw: 0 }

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
  const rx = right[i * 2]! + (right[i * 2 + 2]! - right[i * 2]!) * t
  const rz = right[i * 2 + 1]! + (right[i * 2 + 3]! - right[i * 2 + 1]!) * t
  out.x = ax + (bx - ax) * t + rx * lateral
  out.z = az + (bz - az) * t + rz * lateral
  out.yaw = turn(yaw[i]!, yaw[i + 1]!, t)
  return out
}

export function fadeAt(d: number): number {
  const [near, far] = PEOPLE_FADE
  return Math.min(1, Math.max(0, (far - d) / (far - near)))
}

/** A furniture mesh (a bench or a bin): one per block and kind, always at the same count. */
export type Bucket = { mesh: InstancedMesh; lod: null; total: number }

/** One person: what the bake placed, what it wears, and where it is drawn this frame. The LOD is per person: each frame the
 *  ones within LOD_NEAR of the camera are written into their group's near mesh and the rest into its far mesh. */
export type Person = {
  group: Group
  /** The person's rank in its group's scatter order: the first `count` ranks are the ones drawn as the crowd thins. */
  rank: number
  mover: Mover | null
  /** The instance matrix of a person who stays put (a sitter, a stander): written into whichever slot it takes. */
  matrix: Float32Array
  /** The ground under its feet (x, y, z) for the contact blob and the distance to the camera; a mover's x/z are live. */
  x: number
  y: number
  z: number
  yaw: number
  length: number
  build: number
  seated: boolean
  /** skin, top, bottom, drape (rgb each) then clip index, phase, rate, stoop. */
  look: Float32Array
  /** The slot it occupied last frame, so a LOD switch can be eased with a margin. */
  near: boolean
}

/** One block's people of one variant: the near and far meshes they are drawn through, and which person is in each slot. */
export type Group = {
  key: string
  persons: Person[]
  nearMesh: InstancedMesh
  farMesh: InstancedMesh
  nearSlots: Int32Array
  farSlots: Int32Array
}

export type Piece = { key: string; bounds: Bounds; groups: Group[]; furniture: Bucket[]; movers: Mover[]; hidden: boolean }

/** A walker or jogger: where it walks, how fast, and which person it is. */
export type Mover = {
  person: Person
  pose: number
  station: number
  lateral: number
  speed: number
  low: number
  high: number
  height: number
  build: number
  y: number
  phase: number
  /** The heading it is turning from/to, eased at a block's end instead of flipping instantly. */
  facing: number
  rate: number
}

export type Crowd = {
  pieces: Piece[]
  movers: Mover[]
  clock: number
  frame: PromenadeFrame
  set: ClipSet
  uniforms: CrowdUniforms
  geometries: BufferGeometry[]
  materials: MeshLambertMaterial[]
  /** Soft contact blobs under the standing and walking figures, one instanced draw (the vehicles' own decal, the same program). */
  blobs: InstancedMesh
  /** The people drawn this frame, by LOD (for the shots' counts and the tests). */
  drawn: { near: number; far: number }
}

export type CrowdUniforms = {
  uBoneTex: { value: unknown }
  uClipRow: { value: Float32Array }
  uClipFrames: { value: Float32Array }
  uClock: { value: number }
}

const seedOf = (x: number, z: number, station: number): number => {
  const value = Math.sin(x * 12.9898 + z * 78.233 + station * 37.719) * 43758.5453
  return value - Math.floor(value)
}
const blockOfStation = (station: number): string => `${Math.floor(station / PEOPLE_BLOCK)}`

/** Which body and clothes a baked row gets: the bake's height, its garments and a hash of its own place. Kept out of the
 *  bake on purpose — placement and density are the bake's, the look is the renderer's. */
export function variantOf(row: { x: number; z: number; station: number; height: number; pose: number }): Variant {
  const hash = seedOf(row.x, row.z, row.station)
  // The bake's shortest adults are 1.50 m, so a child is a short person at a few of the places, with a child's proportions
  // (a bigger head) rather than a shrunken adult.
  if (row.height < 1.45 || seedOf(row.x, row.z, row.station + 13) < 0.06) return 'child'
  if (row.pose === 3) return 'jogger'
  if (row.pose === 2) {
    if (hash < 0.1) return 'elder'
    if (hash < 0.35) return 'sari'
    if (hash < 0.58) return 'salwar'
    return 'man'
  }
  if (hash < 0.42) return hash < 0.23 ? 'sari' : 'salwar'
  if (hash < 0.52) return 'elder'
  return 'man'
}

/** The clip a row plays: standing talkers, walkers and joggers each draw from their own set, by a second hash. */
export function clipOf(variant: Variant, pose: number, hash: number): { name: string; loop: boolean } {
  if (pose === 0) return { name: hash < 0.5 ? 'sit' : 'sit_talking', loop: true }
  if (pose === 1) {
    if (hash < 0.35) return { name: 'idle', loop: true }
    if (hash < 0.55) return { name: 'idle_talking', loop: true }
    if (hash < 0.7) return { name: 'idle_phone', loop: true }
    if (hash < 0.85) return { name: 'idle_arms_crossed', loop: true }
    return { name: hash < 0.93 ? 'yes' : 'no', loop: true }
  }
  if (pose === 3) return { name: 'jog', loop: true }
  return { name: hash < 0.65 ? 'walk' : 'walk_formal', loop: true }
}

/** The pose's bone matrix applied to a rest-space point: used to seat a sitter by its posed pelvis, not its feet. */
function posedPoint(set: ClipSet, frame: number, bone: number, point: Vector3): Vector3 {
  const m = set.texture.subarray((frame * set.width + bone * 4) * 4, (frame * set.width + bone * 4) * 4 + 16)
  return new Vector3(
    m[0]! * point.x + m[4]! * point.y + m[8]! * point.z + m[12]!,
    m[1]! * point.x + m[5]! * point.y + m[9]! * point.z + m[13]!,
    m[2]! * point.x + m[6]! * point.y + m[10]! * point.z + m[14]!,
  )
}

/** Each sitting clip's posed pelvis (rig space, frame 0): a sitter is seated by it, not by its feet. */
export function seatPelvis(set: ClipSet): Map<string, Vector3> {
  const seat = new Map<string, Vector3>()
  for (const clip of set.clips) {
    if (!clip.name.startsWith('sit')) continue
    seat.set(clip.name, posedPoint(set, clip.row, BONE.pelvis!, new Vector3(...restPositions(set)[BONE.pelvis!]!)))
  }
  return seat
}

/** Where a sitter's origin goes so its posed pelvis lands on the bake's seat (x, z) and a hand's breadth above the wall's top
 *  (y): the instance is turned by `yaw + PI` and scaled by its own size, so the pelvis offset the clip pose has is turned
 *  and scaled the same way, then taken out of the seat. */
export function sitterOrigin(pelvis: Vector3 | undefined, x: number, y: number, z: number, yaw: number, length: number, build: number): [number, number, number] {
  const p = pelvis ?? new Vector3(0, 0.54, -0.33)
  const c = Math.cos(yaw + Math.PI), s = Math.sin(yaw + Math.PI)
  const rx = (p.x * c + p.z * s) * length * build
  const rz = (-p.x * s + p.z * c) * length * build
  return [x - rx, y - (p.y - SEAT_CLEARANCE) * length, z - rz]
}

/** How far above the wall's top the posed pelvis joint sits (m at rest size): the thigh tube's own radius, so the cloth rests on the cap. */
export const SEAT_CLEARANCE = 0.085

/** The shared material: one program for both LODs and every variant, a MeshLambertMaterial whose vertex shader skins from
 *  the clip texture before the instance matrix. No TSL twin yet: the drive is WebGL only (common.md allows that, said here). */
export function crowdMaterial(set: ClipSet): { material: MeshLambertMaterial; uniforms: CrowdUniforms } {
  const rows = new Float32Array(CLIPS.length)
  const frames = new Float32Array(CLIPS.length)
  set.clips.forEach((clip, i) => {
    rows[i] = clip.row
    frames[i] = clip.frames
  })
  const uniforms: CrowdUniforms = {
    uBoneTex: { value: null },
    uClipRow: { value: rows },
    uClipFrames: { value: frames },
    uClock: { value: 0 },
  }
  const boneTexture = new DataTexture(set.texture, set.width, set.height, RGBAFormat, FloatType)
  boneTexture.minFilter = NearestFilter
  boneTexture.magFilter = NearestFilter
  boneTexture.generateMipmaps = false
  boneTexture.needsUpdate = true
  uniforms.uBoneTex.value = boneTexture
  const material = new MeshLambertMaterial({ name: 'pedestrians' })
  // The compile owner reads a material's own `uniforms` to find its textures: this one must be uploaded before the reveal.
  ;(material as MeshLambertMaterial & { uniforms?: CrowdUniforms }).uniforms = uniforms
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aSkinIndex;
attribute vec4 aSkinWeight;
attribute float aRegion;
attribute vec3 aSkin;
attribute vec3 aTop;
attribute vec3 aBottom;
attribute vec3 aDrape;
attribute vec4 aClip;
uniform highp sampler2D uBoneTex;
uniform float uClipRow[${CLIPS.length}];
uniform float uClipFrames[${CLIPS.length}];
uniform float uClock;
varying vec3 vRegion;
mat4 gB0; mat4 gB1; mat4 gB2;
float gUpper = 0.0;
mat4 boneAt(const in float bone, const in float row) {
  int x = int(bone) * 4;
  int y = int(row);
  return mat4(
    texelFetch(uBoneTex, ivec2(x, y), 0),
    texelFetch(uBoneTex, ivec2(x + 1, y), 0),
    texelFetch(uBoneTex, ivec2(x + 2, y), 0),
    texelFetch(uBoneTex, ivec2(x + 3, y), 0)
  );
}
// 1 for the bones above the hips (spine, neck, head, clavicles and arms), 0 for the pelvis and the legs: an elder's stoop
// leans the upper body forward about the hip by this share.
float upperShare(const in float bone) { return (bone > 1.5 && bone < 14.5) ? 1.0 : 0.0; }
vec3 regionColour(const in float r) {
  int i = int(r + 0.5);
  if (i == 0) return aSkin;
  if (i == 1) return aSkin * 0.11;
  if (i == 2) return aTop;
  if (i == 3) return aBottom;
  if (i == 4) return aDrape;
  if (i == 5) return aBottom * 0.14 + vec3(0.05, 0.042, 0.04);
  if (i == 6) return vec3(0.66, 0.65, 0.62);
  return vec3(0.045, 0.032, 0.032);
}`,
      )
      .replace(
        '#include <skinnormal_vertex>',
        `float clipIndex = aClip.x;
float clipFrame = mod((uClock + aClip.y) * aClip.z * ${FPS}.0, uClipFrames[int(clipIndex)]);
float row = uClipRow[int(clipIndex)] + floor(clipFrame);
gB0 = boneAt(aSkinIndex.x, row);
gB1 = aSkinWeight.y > 0.0 ? boneAt(aSkinIndex.y, row) : gB0;
gB2 = aSkinWeight.z > 0.0 ? boneAt(aSkinIndex.z, row) : gB0;
gUpper = aSkinWeight.x * upperShare(aSkinIndex.x) + aSkinWeight.y * upperShare(aSkinIndex.y) + aSkinWeight.z * upperShare(aSkinIndex.z);
objectNormal = normalize(mat3(gB0) * objectNormal * aSkinWeight.x + mat3(gB1) * objectNormal * aSkinWeight.y + mat3(gB2) * objectNormal * aSkinWeight.z);
vRegion = regionColour(aRegion);`,
      )
      .replace(
        '#include <skinning_vertex>',
        `vec4 bindPos = vec4(transformed, 1.0);
vec3 posedPos = (gB0 * bindPos).xyz * aSkinWeight.x + (gB1 * bindPos).xyz * aSkinWeight.y + (gB2 * bindPos).xyz * aSkinWeight.z;
// An elder's stoop: the upper body leans forward about the hip joint, by the share of this vertex that rides an upper bone.
if (aClip.w != 0.0) {
  float lean = aClip.w * gUpper;
  float cs = cos(lean), sn = sin(lean);
  vec3 pivot = vec3(0.0, 0.917, -0.05);
  vec3 d = posedPos - pivot;
  posedPos = pivot + vec3(d.x, cs * d.y - sn * d.z, sn * d.y + cs * d.z);
  objectNormal = vec3(objectNormal.x, cs * objectNormal.y - sn * objectNormal.z, sn * objectNormal.y + cs * objectNormal.z);
}
transformed = posedPos;`,
      )
  }
  // One cache key for this shader; never the shared instanced-Lambert program.
  material.customProgramCacheKey = () => 'crowd/pedestrians/v1'
  // The Lambert fragment reads the region varying after its own colour work.
  const compile = material.onBeforeCompile!
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRegion;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb *= vRegion;')
  }
  return { material, uniforms }
}

/** The LOD/variant base geometries, built once per world. */
export function peopleGeometries(set: ClipSet): Map<string, BufferGeometry> {
  const map = new Map<string, BufferGeometry>()
  for (const variant of ['man', 'sari', 'salwar', 'jogger', 'child', 'elder'] as Variant[]) {
    for (const lod of ['near', 'far'] as Lod[]) map.set(`${variant}:${lod}`, buildFigure(set, variant, lod, 17).geometry)
  }
  return map
}

/** The per-instance attributes a group's meshes carry, in the order `writeLook` fills them. */
const LOOK_ATTRIBUTES = [['aSkin', 3], ['aTop', 3], ['aBottom', 3], ['aDrape', 3], ['aClip', 4]] as const

/** A geometry that shares a base figure's vertex buffers and carries its own instance attributes. */
function instancedCopy(base: BufferGeometry, count: number): BufferGeometry {
  const geometry = new BufferGeometry()
  for (const name of ['position', 'normal', 'aSkinIndex', 'aSkinWeight', 'aRegion']) geometry.setAttribute(name, base.getAttribute(name))
  geometry.setIndex(base.getIndex())
  geometry.boundingBox = base.boundingBox
  geometry.boundingSphere = base.boundingSphere
  for (const [name, size] of LOOK_ATTRIBUTES) {
    const attribute = new InstancedBufferAttribute(new Float32Array(count * size), size)
    attribute.setUsage(DynamicDrawUsage)
    geometry.setAttribute(name, attribute)
  }
  return geometry
}

const colour = new Color()
const matrix = new Matrix4()
const position = new Vector3()
const rotation = new Quaternion()
const scale = new Vector3()
const up = new Vector3(0, 1, 0)
export const crowdScratch = { matrix, position, rotation, scale, route: routeScratch }

/** How much farther than LOD_NEAR a person that is already near stays near: a figure standing at the line does not flicker. */
/** A layer no camera looks at: where an empty instanced mesh waits without a visibility flip. */
const EMPTY_LAYER = 31
const LOD_HOLD = 2.5
/** The contact blobs are drawn under the people this close to the camera: beyond it a blob is a pixel. */
const BLOB_RANGE = 75
/** A blob's footprint (m at rest size) and darkness: a pair of feet and a little around them, under a low sun. */
const BLOB_SIZE: [number, number] = [0.95, 0.72]
const BLOB_ALPHA = 0.5
/** The soft blobs' own mesh: the vehicles' decal when there is a document to paint it in, a plain one for a test. */
function blobMesh(capacity: number): InstancedMesh {
  if (typeof document !== 'undefined') return contactShadowMesh(capacity)
  const mesh = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new MeshBasicMaterial({ transparent: true }), capacity)
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3)
  mesh.count = 0
  mesh.frustumCulled = false
  return mesh
}

/** Builds the whole crowd: groups of persons, their near and far meshes, movers and conservative bounds. */
export function buildCrowd(people: number[], street: number[], promenade: PromenadeLine, set: ClipSet): Crowd {
  const frame = promenadeFrame(promenade.points)
  const geometries = peopleGeometries(set)
  const { material, uniforms } = crowdMaterial(set)
  const furnitureMaterial = patchInstancedLambert(new MeshLambertMaterial({ name: 'people-furniture', vertexColors: true }))
  const seat = seatPelvis(set)
  const rows: { row: number[]; variant: Variant; clip: { name: string; loop: boolean }; hash: number }[] = []
  const counts = new Map<string, number>()
  for (let i = 0; i + PERSON <= people.length; i += PERSON) {
    const row = people.slice(i, i + PERSON) as number[]
    const x = row[0]!, z = row[1]!, pose = row[4]!, height = row[5]!, station = row[10]!
    const hash = seedOf(x, z, station)
    const variant = variantOf({ x, z, station, height, pose })
    rows.push({ row, variant, clip: clipOf(variant, pose, hash), hash })
    const key = `${blockOfStation(station)}:${variant}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const groups = new Map<string, Group>()
  for (const [key, count] of counts) {
    const [block, variant] = key.split(':') as [string, Variant]
    const make = (lod: Lod): InstancedMesh => {
      const mesh = new InstancedMesh(instancedCopy(geometries.get(`${variant}:${lod}`)!, count), material, count)
      mesh.name = `people-${block}-${variant}-${lod}`
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.count = 0
      mesh.visible = false
      mesh.frustumCulled = true
      mesh.boundingSphere = new Sphere()
      return mesh
    }
    groups.set(key, { key, persons: [], nearMesh: make('near'), farMesh: make('far'), nearSlots: new Int32Array(count).fill(-1), farSlots: new Int32Array(count).fill(-1) })
  }
  // Furniture keeps its old two-part instanced Lambert draws.
  const furniture = new Map<string, { mesh: InstancedMesh; total: number; next: number }>()
  const furnCounts = new Map<string, number>()
  const streetStation = (i: number): number => stationAlong(promenade, [street[i]!, street[i + 1]!])
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const key = `${blockOfStation(streetStation(i))}:${street[i + 3]!}`
    furnCounts.set(key, (furnCounts.get(key) ?? 0) + 1)
  }
  const furniturePartsCache = furnitureParts()
  for (const [key, count] of furnCounts) {
    const kind = Number(key.split(':')[1])
    const mesh = new InstancedMesh(kind === 0 ? furniturePartsCache.bench : furniturePartsCache.bin, furnitureMaterial, count)
    mesh.name = `people-furniture-${key.replaceAll(':', '-')}`
    mesh.count = 0
    mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3)
    furniture.set(key, { mesh, total: count, next: 0 })
  }
  const movers: Mover[] = []
  // A scatter order, so a group's dropped tail by day is spread along it, not its far end (M3 PE1).
  rows.sort((a, b) => seedOf(a.row[0]!, a.row[1]!, a.row[10]!) - seedOf(b.row[0]!, b.row[1]!, b.row[10]!))
  for (const { row, variant, clip, hash } of rows) {
    const [x, z, y, yaw, pose, height, build, top, bottom, skin, station, lateral, bakedSpeed] = row as [number, number, number, number, number, number, number, number, number, number, number, number, number]
    const block = blockOfStation(station)
    const group = groups.get(`${block}:${variant}`)!
    const length = height / FIGURE_HEIGHT
    const clipMeta = set.clips.find((c) => c.name === clip.name)!
    const clipIndex = set.clips.indexOf(clipMeta)
    // The library's `jog` is a 5.4 m/s run; the bake's joggers go 1.4–3.4 m/s, which played in slow motion looks like a drifting
    // stride. They run a little faster than baked (never under a steady 3 m/s) so the clip plays at 0.55–0.9 of its own speed.
    const speed = pose === 3 ? Math.sign(bakedSpeed || 1) * Math.min(4.8, Math.max(3, Math.abs(bakedSpeed) * 1.4)) : bakedSpeed
    const rate = pose >= 2 ? Math.abs(speed) / Math.max(0.05, clipMeta.ground * length) : 0.7 + hash * 0.5
    // A sitter's own seat: its posed pelvis is put where the bake put its seat, and its feet hang over the wall.
    let ox = x, oy = y, oz = z
    if (pose === 0) [ox, oy, oz] = sitterOrigin(seat.get(clip.name), x, y, z, yaw, length, build)
    rotation.setFromAxisAngle(up, yaw + Math.PI)
    scale.set(length * build, length, length * build)
    position.set(ox, oy, oz)
    matrix.compose(position, rotation, scale)
    const look = new Float32Array(16)
    for (const [offset, hex] of [[0, skin], [3, top], [6, bottom], [9, variant === 'sari' ? bottom : top]] as const) {
      colour.setHex(hex)
      look[offset] = colour.r
      look[offset + 1] = colour.g
      look[offset + 2] = colour.b
    }
    look.set([clipIndex, hash * (clipMeta.frames / FPS), rate, variant === 'elder' ? 0.27 : 0], 12)
    const person: Person = { group, rank: group.persons.length, mover: null, matrix: matrix.toArray(new Float32Array(16)) as unknown as Float32Array, x, y, z, yaw, length, build, seated: pose === 0, look, near: false }
    group.persons.push(person)
    if (MOVING.includes(pose as 2 | 3)) {
      const blockStart = Number(block) * PEOPLE_BLOCK
      const low = Math.max(ROUTE_INSET, blockStart)
      const high = Math.min(promenade.stations[promenade.stations.length - 1]! - ROUTE_INSET, blockStart + PEOPLE_BLOCK)
      const mover: Mover = {
        person,
        pose,
        station: Math.min(high, Math.max(low, station)),
        lateral,
        speed: speed || 1,
        low: Math.min(low, high),
        high: Math.max(low, high),
        height,
        build,
        y,
        phase: hash * 6.28,
        facing: yaw,
        rate,
      }
      person.mover = mover
      movers.push(mover)
    }
  }
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const [x, z, yaw, kind, length] = street.slice(i, i + STREET) as [number, number, number, number, number]
    const bucket = furniture.get(`${blockOfStation(streetStation(i))}:${kind}`)
    if (!bucket) continue
    const index = bucket.next++
    rotation.setFromAxisAngle(up, yaw)
    scale.set(length / 1.7, 1, 1)
    position.set(x, FURNITURE_Y, z)
    matrix.compose(position, rotation, scale)
    bucket.mesh.setMatrixAt(index, matrix)
    bucket.mesh.setColorAt(index, colour.setHex(FURNITURE_TINT[kind] ?? FURNITURE_TINT[0]))
  }
  // Pieces: the block's groups plus its furniture, with bounds over every person and every mover's swept route.
  const pieces: Piece[] = []
  const blocks = new Set([...groups.keys()].map((key) => key.split(':')[0]!).concat([...furniture.keys()].map((key) => key.split(':')[0]!)))
  const corner = new Vector3()
  for (const block of blocks) {
    const own = [...groups.values()].filter((group) => group.key.startsWith(`${block}:`))
    const stock = [...furniture].filter(([key]) => key.startsWith(`${block}:`)).map(([, bucket]) => ({ mesh: bucket.mesh, lod: null, total: bucket.total }) as Bucket)
    for (const bucket of stock) {
      bucket.mesh.instanceMatrix.needsUpdate = true
      if (bucket.mesh.instanceColor) bucket.mesh.instanceColor.needsUpdate = true
    }
    const box = new Box3()
    for (const group of own) {
      const rest = group.nearMesh.geometry.boundingBox!
      for (const person of group.persons) {
        matrix.fromArray(person.matrix)
        for (const px of [rest.min.x, rest.max.x]) for (const py of [rest.min.y, rest.max.y]) for (const pz of [rest.min.z, rest.max.z]) box.expandByPoint(corner.set(px, py, pz).applyMatrix4(matrix))
      }
    }
    for (const bucket of stock) {
      bucket.mesh.geometry.computeBoundingBox()
      for (let i = 0; i < bucket.total; i++) {
        bucket.mesh.getMatrixAt(i, matrix)
        const b = bucket.mesh.geometry.boundingBox!
        for (const px of [b.min.x, b.max.x]) for (const py of [b.min.y, b.max.y]) for (const pz of [b.min.z, b.max.z]) box.expandByPoint(corner.set(px, py, pz).applyMatrix4(matrix))
      }
    }
    const blockMovers = own.flatMap((group) => group.persons.flatMap((person) => (person.mover ? [person.mover] : [])))
    const sweep = new Box3()
    for (const mover of blockMovers) {
      sweptBox(frame, mover, sweep)
      box.union(sweep)
    }
    const sphere = new Sphere()
    box.getBoundingSphere(sphere)
    for (const group of own) {
      group.nearMesh.boundingSphere!.copy(sphere)
      group.farMesh.boundingSphere!.copy(sphere)
    }
    for (const bucket of stock) {
      bucket.mesh.boundingSphere ??= new Sphere()
      bucket.mesh.boundingSphere.copy(sphere)
    }
    pieces.push({ key: block, bounds: { box, centre: box.getCenter(new Vector3()), half: box.getSize(new Vector3()).multiplyScalar(0.5) }, groups: own, furniture: stock, movers: blockMovers, hidden: false })
  }
  const blobs = blobMesh(Math.max(1, rows.length))
  blobs.name = 'people-blobs'
  // The vehicles' shadow counters read every decal's draw; these are the crowd's own and are not vehicle shadows.
  blobs.onBeforeRender = () => {}
  blobs.instanceColor!.array.fill(BLOB_ALPHA)
  const crowd: Crowd = { pieces, movers, clock: 0, frame, set, uniforms, geometries: [...geometries.values()], materials: [material, furnitureMaterial], blobs, drawn: { near: 0, far: 0 } }
  // The people who stay put are placed once: their slots are filled on the first frame that draws them.
  return crowd
}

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

/** Writes a person's colours, clip and playback into a mesh's instance attributes at `slot`. */
function writeLook(mesh: InstancedMesh, slot: number, person: Person): void {
  let at = 0
  for (const [name, size] of LOOK_ATTRIBUTES) {
    const attribute = mesh.geometry.getAttribute(name) as InstancedBufferAttribute
    const array = attribute.array as Float32Array
    for (let k = 0; k < size; k++) array[slot * size + k] = person.look[at + k]!
    attribute.needsUpdate = true
    at += size
  }
}

/** One frame: the haze cutoff, the fade counts, each person's LOD by its own distance, and the movers' matrices. The clip
 *  time is a uniform, so a frame writes only the movers' matrices and whoever changed slot. */
export function updateCrowd(crowd: Crowd, view: View, evening: boolean, dt: number): void {
  crowd.clock += dt
  crowd.uniforms.uClock.value = crowd.clock
  let near = 0, far = 0, blobs = 0
  const blobMatrix = crowd.blobs.instanceMatrix.array as Float32Array
  const eye = view.at
  const [blobWidth, blobDepth] = BLOB_SIZE
  for (const piece of crowd.pieces) {
    piece.hidden = awayAt(boundsAt(piece.bounds, haze, view), piece.hidden)
    const distance = boundsDistance(piece.bounds, view)
    const fade = piece.hidden ? 0 : fadeAt(distance)
    for (const bucket of piece.furniture) {
      bucket.mesh.visible = !piece.hidden
      bucket.mesh.count = fade <= 0 ? 0 : Math.max(1, Math.round(bucket.total * fade))
    }
    if (piece.hidden || fade <= 0) {
      for (const group of piece.groups) {
        group.nearMesh.visible = group.farMesh.visible = false
        group.nearMesh.count = group.farMesh.count = 0
        group.nearMesh.layers.set(EMPTY_LAYER)
        group.farMesh.layers.set(EMPTY_LAYER)
      }
      continue
    }
    for (const mover of piece.movers) {
      const at = routeAt(crowd.frame, mover.station, mover.lateral, routeScratch)
      // The bake's yaw is the route's own; when it turns round it keeps facing forward and eases round rather than flipping.
      const target = mover.speed < 0 ? at.yaw + Math.PI : at.yaw
      mover.facing = turn(mover.facing, target, Math.min(1, dt * 5))
      const length = mover.height / FIGURE_HEIGHT
      position.set(at.x, mover.y, at.z)
      rotation.setFromAxisAngle(up, mover.facing + Math.PI)
      scale.set(length * mover.build, length, length * mover.build)
      matrix.compose(position, rotation, scale)
      matrix.toArray(mover.person.matrix)
      mover.person.x = at.x
      mover.person.z = at.z
      mover.person.yaw = mover.facing
    }
    const share = fade * (evening ? 1 : DAY_SHARE)
    for (const group of piece.groups) {
      // The same persons, in the same scatter order, whatever their LOD: the thinning never jumps when one changes mesh.
      const drawn = Math.max(1, Math.round(group.persons.length * share))
      let nearCount = 0, farCount = 0
      let nearMoved = false, farMoved = false
      for (let r = 0; r < drawn; r++) {
        const person = group.persons[r]!
        const dx = eye.x - person.x, dy = eye.y - (person.y + 1), dz = eye.z - person.z
        const limit = person.near ? LOD_NEAR + LOD_HOLD : LOD_NEAR
        const d2 = dx * dx + dy * dy + dz * dz
        person.near = d2 < limit * limit
        const mesh = person.near ? group.nearMesh : group.farMesh
        const slots = person.near ? group.nearSlots : group.farSlots
        const slot = person.near ? nearCount++ : farCount++
        const fresh = slots[slot] !== r
        if (fresh) {
          slots[slot] = r
          writeLook(mesh, slot, person)
        }
        if (fresh || person.mover) {
          ;(mesh.instanceMatrix.array as Float32Array).set(person.matrix, slot * 16)
          if (person.near) nearMoved = true
          else farMoved = true
        }
        if (!person.seated && d2 < BLOB_RANGE * BLOB_RANGE && blobs < crowd.blobs.instanceMatrix.count) {
          position.set(person.x, person.y + 0.025, person.z)
          rotation.setFromAxisAngle(up, person.yaw)
          scale.set(blobWidth * person.length * person.build, 1, blobDepth * person.length)
          matrix.compose(position, rotation, scale)
          matrix.toArray(blobMatrix, blobs * 16)
          blobs++
        }
      }
      group.nearMesh.count = nearCount
      group.farMesh.count = farCount
      // `visible` belongs to the haze (a block appears or goes at its fog cutoffs, and the haze watch holds it to that), so a
      // mesh that is empty because nobody is that close is taken off the camera's layer instead: the LOD swapping one person
      // is not a flip, and an empty mesh must not cost a draw call.
      group.nearMesh.visible = group.farMesh.visible = true
      group.nearMesh.layers.set(nearCount > 0 ? 0 : EMPTY_LAYER)
      group.farMesh.layers.set(farCount > 0 ? 0 : EMPTY_LAYER)
      if (nearMoved) group.nearMesh.instanceMatrix.needsUpdate = true
      if (farMoved) group.farMesh.instanceMatrix.needsUpdate = true
      near += nearCount
      far += farCount
    }
  }
  crowd.blobs.count = blobs
  crowd.blobs.instanceMatrix.needsUpdate = true
  crowd.blobs.visible = blobs > 0
  crowd.drawn.near = near
  crowd.drawn.far = far
  for (const mover of crowd.movers) {
    mover.station += mover.speed * dt
    if (mover.station < mover.low) {
      mover.station = mover.low
      mover.speed = Math.abs(mover.speed)
    } else if (mover.station > mover.high) {
      mover.station = mover.high
      mover.speed = -Math.abs(mover.speed)
    }
  }
}

/** Every mesh the crowd draws: the groups' near and far meshes, the furniture, and the contact blobs. */
export function crowdMeshes(crowd: Crowd): InstancedMesh[] {
  return [...crowd.pieces.flatMap((piece) => [...piece.groups.flatMap((group) => [group.nearMesh, group.farMesh]), ...piece.furniture.map((bucket) => bucket.mesh)]), crowd.blobs]
}

/** Frees a world's crowd geometry, materials and its bone texture (made per build by crowdMaterial; the clip arrays stay). */
export function releaseCrowd(crowd: Crowd): void {
  ;(crowd.uniforms.uBoneTex.value as { dispose(): void } | null)?.dispose()
  for (const piece of crowd.pieces) {
    for (const group of piece.groups) for (const mesh of [group.nearMesh, group.farMesh]) {
      mesh.geometry.dispose()
      mesh.dispose()
    }
    for (const { mesh } of piece.furniture) {
      mesh.geometry.dispose()
      mesh.dispose()
    }
  }
  if (typeof document !== 'undefined') releaseShadowMesh(crowd.blobs)
  else {
    crowd.blobs.geometry.dispose()
    ;(crowd.blobs.material as MeshBasicMaterial).dispose()
    crowd.blobs.dispose()
  }
  for (const geometry of crowd.geometries) geometry.dispose()
  for (const material of crowd.materials) material.dispose()
}

export { frameView, night, REGION }
