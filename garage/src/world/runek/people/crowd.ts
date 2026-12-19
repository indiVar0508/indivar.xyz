// The crowd's instanced data and per-frame update (S2): the bake's people, sorted into block × variant × LOD buckets, each an
// InstancedMesh whose vertex shader skins from the clip bone texture. Ported from M3's People.tsx: the route-following, the
// block culling, the haze-range visibility, the PEOPLE_FADE thinning, the seating clearance and the furniture all keep their
// old logic; only what a figure is — skinned geometry and clips instead of three flat parts in four poses — is new.
//
// Motion that belongs to the world is a uniform clock: the shader picks each instance's clip frame from its own phase and
// playback rate, so a frame changes only the walkers' matrices and the one clock, not hundreds of attributes.
import { Box3, BufferGeometry, Color, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, NearestFilter, Quaternion, RGBAFormat, Sphere, Vector3 } from 'three'
import { awayAt, boundsAt, boundsDistance, frameView, haze, type Bounds, type View } from '../../haze'
import { night } from '../../night'
import { patchInstancedLambert } from '../../instancedLambert'
import { PERSON, STREET, TILE } from '../../format'
import { furnitureParts, FIGURE_HEIGHT } from '../../peopleFigure'
import type { ClipSet } from './clips'
import { buildFigure, REGION, restPositions, type Lod, type Variant } from './figure'
import { BONE, CLIPS } from './rig'

export { BONE }
export type { Lod, Variant }

/** The distance (m) a block switches from its near LOD to its far one. Inside the haze band (110 m), so the switch is under
 *  the haze and a figure there is a few pixels; the meshes' instance order is identical, so the thinning does not move. */
export const LOD_NEAR = 30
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

/** One bucket's mesh: a block's variant at one LOD (the furniture's variant is null). */
export type Bucket = { mesh: InstancedMesh; lod: Lod | null; total: number }
export type Piece = { key: string; bounds: Bounds; buckets: Bucket[]; movers: Mover[]; hidden: boolean }

/** A walker or jogger: where it walks, how fast, and its instance slot in both LODs' buckets. */
export type Mover = {
  slots: { mesh: InstancedMesh; index: number }[]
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

export type Crowd = { pieces: Piece[]; movers: Mover[]; clock: number; frame: PromenadeFrame; set: ClipSet; uniforms: CrowdUniforms; geometries: BufferGeometry[]; materials: MeshLambertMaterial[] }

export type CrowdUniforms = {
  uBoneTex: { value: unknown }
  uClipRow: { value: Float32Array }
  uClipFrames: { value: Float32Array }
  uClock: { value: number }
  uRestPos: { value: Float32Array }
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
  if (hash < 0.62) return { name: 'walk', loop: true }
  if (hash < 0.85) return { name: 'walk_carry', loop: true }
  return { name: 'walk_formal', loop: true }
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

/** The shared material: one program for both LODs and every variant, a MeshLambertMaterial whose vertex shader skins from
 *  the clip texture before the instance matrix. No TSL twin yet: the drive is WebGL only (common.md allows that, said here). */
export function crowdMaterial(set: ClipSet): { material: MeshLambertMaterial; uniforms: CrowdUniforms } {
  const rest = new Float32Array(23 * 3)
  const rows = new Float32Array(CLIPS.length)
  const frames = new Float32Array(CLIPS.length)
  set.clips.forEach((clip, i) => {
    rows[i] = clip.row
    frames[i] = clip.frames
  })
  // The rig's rest joint positions, for the elder's stoop: the shader rotates a spine bone about its own rest origin.
  const restPositions = boneRestPositions(set)
  rest.set(restPositions)
  const uniforms: CrowdUniforms = {
    uBoneTex: { value: null },
    uClipRow: { value: rows },
    uClipFrames: { value: frames },
    uClock: { value: 0 },
    uRestPos: { value: rest },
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
uniform vec3 uRestPos[23];
varying vec3 vRegion;
mat4 gB0; mat4 gB1;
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
mat4 spineBend(const in mat4 m, const in float bone, const in float angle) {
  if (abs(angle) < 0.001) return m;
  vec3 p = uRestPos[int(bone)];
  mat4 around = mat4(1.0);
  around[3].xyz = p - vec3(0.0);
  mat4 un = mat4(1.0);
  un[3].xyz = -p;
  float c = cos(angle), s = sin(angle);
  mat4 r = mat4(1.0);
  r[1][1] = c; r[1][2] = s; r[2][1] = -s; r[2][2] = c;
  return m * around * r * un;
}
vec3 regionColour(const in float r) {
  int i = int(r + 0.5);
  if (i == 0) return aSkin;
  if (i == 1) return aSkin * 0.11;
  if (i == 2) return aTop;
  if (i == 3) return aBottom;
  if (i == 4) return aDrape;
  return aBottom * 0.28;
}`,
      )
      .replace(
        '#include <skinnormal_vertex>',
        `float clipIndex = aClip.x;
float clipFrame = mod((uClock + aClip.y) * aClip.z * ${FPS}.0, uClipFrames[int(clipIndex)]);
float row = uClipRow[int(clipIndex)] + floor(clipFrame);
gB0 = boneAt(aSkinIndex.x, row);
gB1 = boneAt(aSkinIndex.y, row);
gB1 = spineBend(gB1, aSkinIndex.y, aClip.w);
vec3 n0 = mat3(gB0) * objectNormal;
vec3 n1 = mat3(gB1) * objectNormal;
objectNormal = normalize(n0 * aSkinWeight.x + n1 * aSkinWeight.y);
vRegion = regionColour(aRegion);`,
      )
      .replace(
        '#include <skinning_vertex>',
        `// Two influences are all this figure's rings use; the other two slots stay zero, so the shader does not fetch them.
vec4 posed = gB0 * vec4(transformed, 1.0) * aSkinWeight.x
  + gB1 * vec4(transformed, 1.0) * aSkinWeight.y;
transformed = posed.xyz;`,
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

function boneRestPositions(set: ClipSet): number[] {
  // The rest world positions, from the file's local rest transforms: only the translation columns are needed for the bend.
  const out = new Array(23 * 3).fill(0)
  const world: { q: number[]; p: number[] }[] = Array.from({ length: 23 }, () => ({ q: [0, 0, 0, 1], p: [0, 0, 0] }))
  const rotate = (q: number[], p: number[]): number[] => {
    const [x, y, z, w] = q as [number, number, number, number]
    const ix = w * p[0]! + y * p[2]! - z * p[1]!
    const iy = w * p[1]! + z * p[0]! - x * p[2]!
    const iz = w * p[2]! + x * p[1]! - y * p[0]!
    const iw = -x * p[0]! - y * p[1]! - z * p[2]!
    return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x]
  }
  for (let b = 0; b < 23; b++) {
    const parent = set.parents[b]!
    const local = [set.restT[b * 3]!, set.restT[b * 3 + 1]!, set.restT[b * 3 + 2]!]
    const q = Array.from(set.restR.subarray(b * 4, b * 4 + 4))
    if (parent === 0xff) world[b] = { q, p: local }
    else {
      const p = world[parent]!
      world[b] = { q: quatMul(p.q, q), p: [p.p[0]! + rotate(p.q, local)[0]!, p.p[1]! + rotate(p.q, local)[1]!, p.p[2]! + rotate(p.q, local)[2]!] }
    }
    out[b * 3] = world[b]!.p[0]!
    out[b * 3 + 1] = world[b]!.p[1]!
    out[b * 3 + 2] = world[b]!.p[2]!
  }
  return out
}

function quatMul(a: number[], b: number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number]
  const [bx, by, bz, bw] = b as [number, number, number, number]
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]
}

/** The LOD/variant base geometries, built once per world. */
export function peopleGeometries(set: ClipSet): Map<string, BufferGeometry> {
  const map = new Map<string, BufferGeometry>()
  for (const variant of ['man', 'sari', 'salwar', 'jogger', 'child', 'elder'] as Variant[]) {
    for (const lod of ['near', 'far'] as Lod[]) map.set(`${variant}:${lod}`, buildFigure(set, variant, lod, 17).geometry)
  }
  return map
}

/** A geometry that shares a base figure's vertex buffers and carries its own instance attributes. */
function instancedCopy(base: BufferGeometry, count: number): BufferGeometry {
  const geometry = new BufferGeometry()
  for (const name of ['position', 'normal', 'aSkinIndex', 'aSkinWeight', 'aRegion']) geometry.setAttribute(name, base.getAttribute(name))
  geometry.setIndex(base.getIndex())
  geometry.boundingBox = base.boundingBox
  geometry.boundingSphere = base.boundingSphere
  for (const [name, size] of [['aSkin', 3], ['aTop', 3], ['aBottom', 3], ['aDrape', 3], ['aClip', 4]] as const) {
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

/** Builds the whole crowd: buckets, instances, movers and their conservative bounds. */
export function buildCrowd(people: number[], street: number[], promenade: PromenadeLine, set: ClipSet): Crowd {
  const frame = promenadeFrame(promenade.points)
  const geometries = peopleGeometries(set)
  const { material, uniforms } = crowdMaterial(set)
  const furnitureMaterial = patchInstancedLambert(new MeshLambertMaterial({ name: 'people-furniture', vertexColors: true }))
  const seat = new Map<string, Vector3>()
  // A sitter's pelvis is placed on the wall's cap: the clip's own posed pelvis, not the figure's feet.
  for (const clip of set.clips) {
    if (!clip.name.startsWith('sit')) continue
    const restPelvis = new Vector3(...restPositions(set)[BONE.pelvis!]!)
    seat.set(clip.name, posedPoint(set, clip.row, BONE.pelvis!, restPelvis))
  }
  const variantOfRow = (row: { x: number; z: number; station: number; height: number; pose: number }) => variantOf(row)
  const keys = new Map<string, number>()
  const rows: { row: number[]; variant: Variant; clip: { name: string; loop: boolean }; hash: number }[] = []
  for (let i = 0; i + PERSON <= people.length; i += PERSON) {
    const row = people.slice(i, i + PERSON) as number[]
    const x = row[0]!, z = row[1]!, pose = row[4]!, height = row[5]!, station = row[10]!
    const hash = seedOf(x, z, station)
    const variant = variantOfRow({ x, z, station, height, pose })
    rows.push({ row, variant, clip: clipOf(variant, pose, hash), hash })
    for (const lod of ['near', 'far'] as Lod[]) {
      const key = `${blockOfStation(station)}:${variant}:${lod}`
      keys.set(key, (keys.get(key) ?? 0) + 1)
    }
  }
  const buckets = new Map<string, { mesh: InstancedMesh; lod: Lod; total: number; next: number }>()
  for (const [key, count] of keys) {
    const [block, variant, lod] = key.split(':') as [string, Variant, Lod]
    const geometry = instancedCopy(geometries.get(`${variant}:${lod}`)!, count)
    const mesh = new InstancedMesh(geometry, material, count)
    mesh.name = `people-${block}-${variant}-${lod}`
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.count = 0
    mesh.frustumCulled = true
    mesh.boundingSphere = new Sphere()
    buckets.set(key, { mesh, lod, total: count, next: 0 })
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
  // A scatter order, so a bucket's dropped tail by day is spread along it, not its far end (M3 PE1).
  rows.sort((a, b) => seedOf(a.row[0]!, a.row[1]!, a.row[10]!) - seedOf(b.row[0]!, b.row[1]!, b.row[10]!))
  for (const { row, variant, clip, hash } of rows) {
    const [x, z, y, yaw, pose, height, build, top, bottom, skin, station, lateral, speed] = row as [number, number, number, number, number, number, number, number, number, number, number, number, number]
    const block = blockOfStation(station)
    const length = height / FIGURE_HEIGHT
    // The clip and its row in the file.
    const clipMeta = set.clips.find((c) => c.name === clip.name)!
    const clipIndex = set.clips.indexOf(clipMeta)
    const rate = pose >= 2 ? Math.abs(speed) / Math.max(0.05, clipMeta.ground * length) : 0.7 + hash * 0.5
    // A sitter's own seat: its posed pelvis is put where the bake put its seat, and its feet hang over the wall.
    let ox = x, oy = y, oz = z
    if (pose === 0) {
      const pelvis = seat.get(clip.name) ?? new Vector3(0, 0.54, -0.33)
      const c = Math.cos(yaw + Math.PI), s = Math.sin(yaw + Math.PI)
      // Rotate the rig-space pelvis offset into the world's turned frame, then take it out of the instance's place.
      const rx = pelvis.x * c + pelvis.z * s
      const rz = -pelvis.x * s + pelvis.z * c
      ox = x - rx * length
      oz = z - rz * length
      oy = y - (pelvis.y - 0.06) * length
    }
    rotation.setFromAxisAngle(up, yaw + Math.PI)
    scale.set(length * build, length, length * build)
    position.set(ox, oy, oz)
    matrix.compose(position, rotation, scale)
    const facing = pose === 2 || pose === 3 ? yaw : yaw
    const slots: { mesh: InstancedMesh; index: number }[] = []
    for (const lod of ['near', 'far'] as Lod[]) {
      const bucket = buckets.get(`${block}:${variant}:${lod}`)!
      const index = bucket.next++
      bucket.mesh.setMatrixAt(index, matrix)
      const geometry = bucket.mesh.geometry
      const attr = (name: string) => geometry.getAttribute(name) as InstancedBufferAttribute
      const skinAttr = attr('aSkin'), topAttr = attr('aTop'), bottomAttr = attr('aBottom'), drapeAttr = attr('aDrape'), clipAttr = attr('aClip')
      colour.setHex(skin)
      skinAttr.setXYZ(index, colour.r, colour.g, colour.b)
      colour.setHex(top)
      topAttr.setXYZ(index, colour.r, colour.g, colour.b)
      colour.setHex(bottom)
      bottomAttr.setXYZ(index, colour.r, colour.g, colour.b)
      // The drape is the garment's own colour; a sari's pallu and a salwar's dupatta read as the top or the lower.
      colour.setHex(variant === 'sari' ? bottom : top)
      drapeAttr.setXYZ(index, colour.r, colour.g, colour.b)
      clipAttr.setXYZW(index, clipIndex, hash * (clipMeta.frames / FPS), rate, variant === 'elder' ? 0.14 : 0)
      for (const name of ['aSkin', 'aTop', 'aBottom', 'aDrape', 'aClip']) attr(name).needsUpdate = true
      slots.push({ mesh: bucket.mesh, index })
    }
    if (MOVING.includes(pose as 2 | 3)) {
      const blockStart = Number(block) * PEOPLE_BLOCK
      const low = Math.max(ROUTE_INSET, blockStart)
      const high = Math.min(promenade.stations[promenade.stations.length - 1]! - ROUTE_INSET, blockStart + PEOPLE_BLOCK)
      movers.push({
        slots,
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
      })
    }
  }
  for (let i = 0; i + STREET <= street.length; i += STREET) {
    const [x, z, yaw, kind, length] = street.slice(i, i + STREET) as [number, number, number, number, number]
    const key = `${blockOfStation(streetStation(i))}:${kind}`
    const bucket = furniture.get(key)
    if (!bucket) continue
    const index = bucket.next++
    rotation.setFromAxisAngle(up, yaw)
    scale.set(length / 1.7, 1, 1)
    position.set(x, FURNITURE_Y, z)
    matrix.compose(position, rotation, scale)
    bucket.mesh.setMatrixAt(index, matrix)
    bucket.mesh.setColorAt(index, colour.setHex(FURNITURE_TINT[kind] ?? FURNITURE_TINT[0]))
  }
  // Pieces: the block's buckets plus its furniture, with bounds over every instance and every mover's swept route.
  const pieces: Piece[] = []
  const byBlock = new Map<string, Bucket[]>()
  for (const [key, bucket] of buckets) {
    const block = key.split(':')[0]!
    byBlock.set(block, [...(byBlock.get(block) ?? []), { mesh: bucket.mesh, lod: bucket.lod, total: bucket.total }])
    bucket.mesh.instanceMatrix.needsUpdate = true
  }
  for (const [key, bucket] of furniture) {
    const block = key.split(':')[0]!
    byBlock.set(block, [...(byBlock.get(block) ?? []), { mesh: bucket.mesh, lod: null, total: bucket.total }])
    bucket.mesh.instanceMatrix.needsUpdate = true
    if (bucket.mesh.instanceColor) bucket.mesh.instanceColor.needsUpdate = true
  }
  for (const [block, list] of byBlock) {
    const box = new Box3()
    for (const { mesh } of list) {
      mesh.geometry.computeBoundingBox()
      const instance = new Matrix4()
      const corner = new Vector3()
      for (let i = 0; i < mesh.instanceMatrix.count; i++) {
        mesh.getMatrixAt(i, instance)
        const b = mesh.geometry.boundingBox!
        for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
          corner.set(x, y, z).applyMatrix4(instance)
          box.expandByPoint(corner)
        }
      }
      mesh.boundingSphere ??= new Sphere()
      const sphere = new Sphere()
      box.getBoundingSphere(sphere)
      mesh.boundingSphere.copy(sphere)
    }
    const own = movers.filter((mover) => list.some(({ mesh }) => mover.slots.some((slot) => slot.mesh === mesh)))
    const sweep = new Box3()
    for (const mover of own) sweptBox(frame, mover, sweep)
    if (own.length) box.union(sweep)
    const sphere = new Sphere()
    box.getBoundingSphere(sphere)
    for (const { mesh } of list) mesh.boundingSphere!.copy(sphere)
    pieces.push({ key: block, bounds: { box, centre: box.getCenter(new Vector3()), half: box.getSize(new Vector3()).multiplyScalar(0.5) }, buckets: list, movers: own, hidden: false })
  }
  return { pieces, movers, clock: 0, frame, set, uniforms, geometries: [...geometries.values()], materials: [material, furnitureMaterial] }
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

/** One frame: the haze cutoff, the LOD switch, the fade counts, and the movers' matrices. The clip time is a uniform. */
export function updateCrowd(crowd: Crowd, view: View, evening: boolean, dt: number): void {
  crowd.clock += dt
  crowd.uniforms.uClock.value = crowd.clock
  for (const piece of crowd.pieces) {
    piece.hidden = awayAt(boundsAt(piece.bounds, haze, view), piece.hidden)
    const distance = boundsDistance(piece.bounds, view)
    const fade = piece.hidden ? 0 : fadeAt(distance)
    const near = distance < LOD_NEAR
    for (const bucket of piece.buckets) {
      if (bucket.lod === null) {
        bucket.mesh.visible = !piece.hidden
        bucket.mesh.count = fade <= 0 ? 0 : Math.max(1, Math.round(bucket.total * fade))
      } else {
        const drawn = !piece.hidden && bucket.lod === (near ? 'near' : 'far')
        bucket.mesh.visible = drawn
        // The same count on both LODs, and the same scatter order: the thinning never jumps when the LOD switches.
        bucket.mesh.count = !drawn || fade <= 0 ? 0 : Math.max(1, Math.round(bucket.total * fade * (evening ? 1 : DAY_SHARE)))
      }
    }
    if (piece.hidden) continue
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
      for (const slot of mover.slots) {
        slot.mesh.setMatrixAt(slot.index, matrix)
        slot.mesh.instanceMatrix.needsUpdate = true
      }
    }
  }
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

/** Frees a world's crowd geometry, materials and its bone texture (made per build by crowdMaterial; the clip arrays stay). */
export function releaseCrowd(crowd: Crowd): void {
  ;(crowd.uniforms.uBoneTex.value as { dispose(): void } | null)?.dispose()
  for (const piece of crowd.pieces) for (const { mesh } of piece.buckets) {
    mesh.geometry.dispose()
    mesh.dispose()
  }
  for (const geometry of crowd.geometries) geometry.dispose()
  for (const material of crowd.materials) material.dispose()
}

export { frameView, night, REGION }
