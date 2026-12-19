// The promenade crowd's skinned figures (S2): pure, seeded geometry built around the clip rig's own rest pose, so the same
// 23 bones that animate the crowd's clips drive this body. A ring-built torso, tubes for the limbs, a face with a nose, brow
// and ears, a hair cap or bun, mitten hands and shoes — the "ring-torso" recipe from the motion project's
// characters.rs (MIT OR Apache-2.0), reworked here for this rig and its variants.
//
// Every vertex carries four skin influences and a region id: skin, hair, upper garment, lower garment, drape/accessory and
// shoe. One instance therefore carries several colours through the palette the renderer passes in, and one draw covers a
// whole person. The geometry is built at the rig's rest size (about 1.7 m), facing +Z like the rig; the renderer turns it.
//
// Determinism: the only seed use is picking the hair bun and the child's head size, both from `rng(seed)`-style hashing, so
// building the same variant at the same seed twice gives identical arrays (a test holds it).
import { BufferGeometry, Float32BufferAttribute, Uint8BufferAttribute } from 'three'
import { BONE, BONES } from './rig.ts'
import type { ClipSet } from './clips.ts'

/** What one person wears, and with what body: chosen per person from the bake's own data and a hash of its place. */
export type Variant = 'man' | 'sari' | 'salwar' | 'jogger' | 'child' | 'elder'
export const VARIANTS: readonly Variant[] = ['man', 'sari', 'salwar', 'jogger', 'child', 'elder'] as const

/** The two levels of detail: the near one seen within the people's haze band, the far one beyond it. */
export type Lod = 'near' | 'far'

/** A skinned figure geometry and what it cost. */
export type Figure = { geometry: BufferGeometry; triangles: number }

/** Region ids, in the shader's palette order. */
export const REGION = { skin: 0, hair: 1, upper: 2, lower: 3, drape: 4, shoe: 5 } as const

type Vec = [number, number, number]
type Weight = [number, number] // two influences are enough at this size; a vertex is near one or two bones

const v = (x: number, y: number, z: number): Vec => [x, y, z]
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s]
const lerp = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** A tiny seeded PRNG (mulberry32, the same one the bake uses): geometry never touches Math.random. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The rig's rest joint positions, from the file's rest pose and hierarchy: the bind pose every vertex is authored in. */
export function restPositions(set: ClipSet): Vec[] {
  const out: Vec[] = BONES.map(() => [0, 0, 0])
  const world: { r: number[]; t: Vec }[] = BONES.map(() => ({ r: [0, 0, 0, 1], t: [0, 0, 0] }))
  const rotate = (q: number[], p: Vec): Vec => {
    const [x, y, z, w] = q as [number, number, number, number]
    const ix = w * p[0] + y * p[2] - z * p[1]
    const iy = w * p[1] + z * p[0] - x * p[2]
    const iz = w * p[2] + x * p[1] - y * p[0]
    const iw = -x * p[0] - y * p[1] - z * p[2]
    return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x]
  }
  for (let b = 0; b < BONES.length; b++) {
    const parent = BONES[b]!.parent
    const localT: Vec = [set.restT[b * 3]!, set.restT[b * 3 + 1]!, set.restT[b * 3 + 2]!]
    const localR = Array.from(set.restR.subarray(b * 4, b * 4 + 4))
    if (parent < 0) {
      world[b] = { r: localR, t: localT }
    } else {
      const p = world[parent]!
      const rotated = rotate(p.r, localT)
      world[b] = { r: qmul(p.r, localR), t: add(p.t, rotated) }
    }
    out[b] = world[b]!.t
  }
  return out
}

function qmul(a: number[], b: number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number]
  const [bx, by, bz, bw] = b as [number, number, number, number]
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

/** Weights by y along the spine: a vertex at `y` is shared by the two spine bones around it. */
function spineWeights(rest: Vec[], y: number): Weight[] {
  const chain = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'].map((name) => BONE[name]!)
  const ys = chain.map((b) => rest[b]![1])
  if (y <= ys[0]!) return [[chain[0]!, 1]]
  if (y >= ys[ys.length - 1]!) return [[chain[chain.length - 1]!, 1]]
  for (let i = 0; i + 1 < chain.length; i++) {
    if (y <= ys[i + 1]!) {
      const t = (y - ys[i]!) / Math.max(1e-6, ys[i + 1]! - ys[i]!)
      return [
        [chain[i]!, 1 - t],
        [chain[i + 1]!, t],
      ]
    }
  }
  return [[chain[chain.length - 1]!, 1]]
}

const W1 = (bone: number): Weight[] => [[bone, 1]]
const W2 = (a: number, b: number, t: number): Weight[] =>
  t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [
    [a, 1 - t],
    [b, t],
  ]

/** The mesh under construction: flat arrays, indexed later. */
type Acc = {
  position: number[]
  skinIndex: number[]
  skinWeight: number[]
  region: number[]
  index: number[]
  vertices: number
}

const empty = (): Acc => ({ position: [], skinIndex: [], skinWeight: [], region: [], index: [], vertices: 0 })

/** One vertex, with up to four influences packed for the shader. The first two weights are the body's; a ring vertex's
 *  remaining two slots are zero. */
function vertex(acc: Acc, p: Vec, weights: Weight[], region: number): number {
  acc.position.push(p[0], p[1], p[2])
  const pairs = weights.filter(([, w]) => w > 1e-4).slice(0, 4)
  const total = pairs.reduce((sum, [, w]) => sum + w, 0) || 1
  for (let i = 0; i < 4; i++) {
    const pair = pairs[i]
    acc.skinIndex.push(pair ? pair[0] : 0)
    acc.skinWeight.push(pair ? pair[1] / total : 0)
  }
  acc.region.push(region)
  return acc.vertices++
}

/** The frame around a limb's axis: two unit vectors across it. */
function frame(axis: Vec): [Vec, Vec] {
  const ref: Vec = Math.abs(axis[1]) > 0.9 ? v(0, 0, 1) : v(0, 1, 0)
  const right = unit(cross(ref, axis))
  return [right, unit(cross(axis, right))]
}

/** A ring of `sides` vertices round `centre`, in the plane across `axis`, elliptical (`across` × `depth`). */
function ring(acc: Acc, centre: Vec, axis: Vec, across: number, depth: number, sides: number, weights: Weight[], region: number, phase = 0): number {
  const [right, up] = frame(axis)
  const first = acc.vertices
  for (let i = 0; i < sides; i++) {
    const angle = phase + (i / sides) * Math.PI * 2
    const p = add(centre, add(mul(right, Math.cos(angle) * across), mul(up, Math.sin(angle) * depth)))
    vertex(acc, p, weights, region)
  }
  return first
}

/** Bridges two rings of the same side count with quads (two triangles each). */
function bridge(acc: Acc, a: number, b: number, sides: number): void {
  for (let i = 0; i < sides; i++) {
    const a0 = a + i, a1 = a + ((i + 1) % sides)
    const b0 = b + i, b1 = b + ((i + 1) % sides)
    acc.index.push(a0, b0, b1, a0, b1, a1)
  }
}

/** Closes a ring with a fan to a centre point. */
function cap(acc: Acc, first: number, sides: number, centre: Vec, weights: Weight[], region: number): void {
  const c = vertex(acc, centre, weights, region)
  for (let i = 0; i < sides; i++) acc.index.push(c, first + i, first + ((i + 1) % sides))
}

/** A tapered tube from `a` to `b`, its radius easing out at the joints so a bent knee keeps its volume. Rings along the
 *  segment are shared between the two bones by `wa`→`wb`; `sides` is the only LOD knob that matters at this size. */
function tube(acc: Acc, a: Vec, b: Vec, ra: number, rb: number, sides: number, boneA: number, boneB: number, region: number, rings: number, capEnds: boolean, bulge = 0.08): void {
  const axis = unit(sub(b, a))
  const centres: number[] = []
  for (let r = 0; r <= rings; r++) {
    const t = r / rings
    const centre = lerp(a, b, t)
    // A little thickness over the joint: r * (1 + bulge * sin(pi t)), so elbows and knees read as joints not hinges.
    const radius = (ra + (rb - ra) * t) * (1 + bulge * Math.sin(Math.PI * t))
    centres.push(ring(acc, centre, axis, radius, radius * 0.94, sides, W2(boneA, boneB, t), region))
  }
  for (let r = 0; r < rings; r++) bridge(acc, centres[r]!, centres[r + 1]!, sides)
  if (capEnds) {
    cap(acc, centres[0]!, sides, a, W1(boneA), region)
    cap(acc, centres[rings]!, sides, b, W1(boneB), region)
  }
}

/** The torso as stacked elliptical rings from the pelvis to the collar bones, weighted by height down the spine. */
function torso(acc: Acc, rest: Vec[], sides: number, rings: number, region: number, profile: (t: number) => [number, number], bottom: number, top: number, zBias = 0.01): void {
  const centres: number[] = []
  for (let r = 0; r <= rings; r++) {
    const t = r / rings
    const y = bottom + (top - bottom) * t
    const [across, depth] = profile(t)
    centres.push(ring(acc, [0, y, zBias * Math.sin(Math.PI * t)], v(0, 1, 0), across, depth, sides, spineWeights(rest, y), region, 0.2))
  }
  for (let r = 0; r < rings; r++) bridge(acc, centres[r]!, centres[r + 1]!, sides)
  cap(acc, centres[0]!, sides, [0, bottom, 0], spineWeights(rest, bottom), region)
  cap(acc, centres[rings]!, sides, [0, top, 0], spineWeights(rest, top), region)
}

/** A UV sphere for the head and its hair, squashed to a skull: `region` and `weights` make the same builder serve both. */
function sphere(acc: Acc, centre: Vec, radius: number, squash: Vec, sides: number, stacks: number, weights: Weight[], region: number, from = 0, to = Math.PI): void {
  const rows: number[] = []
  for (let s = 0; s <= stacks; s++) {
    const phi = from + ((to - from) * s) / stacks
    const y = Math.cos(phi) * radius * squash[1]
    const r = Math.sin(phi) * radius
    const row = acc.vertices
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2
      vertex(acc, [centre[0] + Math.cos(a) * r * squash[0], centre[1] + y, centre[2] + Math.sin(a) * r * squash[2]], weights, region)
    }
    rows.push(row)
  }
  for (let s = 0; s < stacks; s++) bridge(acc, rows[s]!, rows[s + 1]!, sides)
  // The poles are single vertices, so a closed sphere does not leak at the top and bottom.
  if (from > 0.01) {
    const c = vertex(acc, [centre[0], centre[1] + Math.cos(from) * radius * squash[1], centre[2]], weights, region)
    for (let i = 0; i < sides; i++) acc.index.push(c, rows[0]! + ((i + 1) % sides), rows[0]! + i)
  }
  if (to < Math.PI - 0.01) {
    const c = vertex(acc, [centre[0], centre[1] + Math.cos(to) * radius * squash[1], centre[2]], weights, region)
    for (let i = 0; i < sides; i++) acc.index.push(c, rows[stacks]! + i, rows[stacks]! + ((i + 1) % sides))
  }
}

/** A small box, weighted to one bone: features, ears, a bun, a phone. */
function box(acc: Acc, centre: Vec, size: Vec, weights: Weight[], region: number): void {
  const [x, y, z] = size
  const corners: Vec[] = []
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) corners.push([centre[0] + (sx * x) / 2, centre[1] + (sy * y) / 2, centre[2] + (sz * z) / 2])
  const start = acc.vertices
  for (const c of corners) vertex(acc, c, weights, region)
  const f = (a: number, b: number, c: number, d: number): void => { acc.index.push(start + a, start + b, start + c, start + a, start + c, start + d) }
  // The corner order is x-major, then y, then z: +z face is 1,3,7,5; -z is 0,4,6,2; +x 4,5,7,6; -x 0,2,3,1; +y 2,6,7,3; -y 0,1,5,4.
  f(1, 3, 7, 5)
  f(0, 4, 6, 2)
  f(4, 5, 7, 6)
  f(0, 2, 3, 1)
  f(2, 6, 7, 3)
  f(0, 1, 5, 4)
}

/** A flat ribbon between two points across `width`, its faces doubled so it is visible from both sides: a pallu, a dupatta. */
function ribbon(acc: Acc, a: Vec, b: Vec, width: number, weightsA: Weight[], weightsB: Weight[], region: number): void {
  const axis = unit(sub(b, a))
  const [right] = frame(axis)
  const al = add(a, mul(right, -width / 2)), ar = add(a, mul(right, width / 2))
  const bl = add(b, mul(right, -width / 2)), br = add(b, mul(right, width / 2))
  // Slightly domed across the width so it is not a flat plane.
  const am = add(add(a, mul(right, -width / 4)), mul(sub(a, b), 0.02))
  const bm = add(add(b, mul(right, -width / 4)), mul(sub(b, a), 0.02))
  const i0 = vertex(acc, al, weightsA, region)
  const i1 = vertex(acc, am, weightsA, region)
  const i2 = vertex(acc, ar, weightsA, region)
  const i3 = vertex(acc, bl, weightsB, region)
  const i4 = vertex(acc, bm, weightsB, region)
  const i5 = vertex(acc, br, weightsB, region)
  acc.index.push(i0, i3, i4, i0, i4, i1, i1, i4, i5, i1, i5, i2)
  acc.index.push(i0, i4, i3, i0, i1, i4, i1, i5, i4, i1, i2, i5)
}

/** The face: a nose, a brow and two ears, all skin; two dark eyes in the hair's dark colour. `f` is the rig's forward (+Z). */
function face(acc: Acc, head: Vec, scale: number, skinWeights: Weight[], hairWeights: Weight[]): void {
  const f = head[2]
  box(acc, [0, head[1] + 0.008 * scale, f + 0.103 * scale], [0.032 * scale, 0.058 * scale, 0.03 * scale], skinWeights, REGION.skin)
  box(acc, [0, head[1] + 0.055 * scale, f + 0.088 * scale], [0.1 * scale, 0.018 * scale, 0.026 * scale], skinWeights, REGION.skin)
  for (const side of [-1, 1]) {
    box(acc, [side * 0.096 * scale, head[1] + 0.012 * scale, f - 0.005 * scale], [0.02 * scale, 0.058 * scale, 0.032 * scale], skinWeights, REGION.skin)
    box(acc, [side * 0.034 * scale, head[1] + 0.028 * scale, f + 0.093 * scale], [0.022 * scale, 0.018 * scale, 0.012 * scale], hairWeights, REGION.hair)
  }
}

/** One variant's body: the same skeleton, different clothes and a few different proportions. */
export function buildFigure(set: ClipSet, variant: Variant, lod: Lod, seed = 1): Figure {
  const acc = empty()
  const rest = restPositions(set)
  const near = lod === 'near'
  const sides = near ? 10 : 3
  const rings = near ? 4 : 2
  const headSides = near ? 10 : 4
  const headStacks = near ? 6 : 3
  const limbRings = near ? 2 : 1
  const rand = rng(seed * 2654435761 + variant.length * 97)
  const child = variant === 'child'
  const woman = variant === 'sari' || variant === 'salwar'
  const jogger = variant === 'jogger'
  const elder = variant === 'elder'
  const headScale = child ? 1.16 : woman ? 0.96 : 1
  const hip = rest[BONE.pelvis!]!
  const p = (name: string): Vec => rest[BONE[name]!]!
  const head = p('Head')
  const neck = p('neck_01')
  const shoulderL = p('clavicle_l')
  const shoulderR = p('clavicle_r')
  const spineTop = p('spine_03')
  const kneeL = p('calf_l'), kneeR = p('calf_r')
  const ankleL = p('foot_l'), ankleR = p('foot_r')
  const ballL = p('ball_l'), ballR = p('ball_r')
  const hipL = p('thigh_l'), hipR = p('thigh_r')
  const wristL = p('hand_l'), wristR = p('hand_r')
  const elbowL = p('lowerarm_l'), elbowR = p('lowerarm_r')
  const armL = p('upperarm_l'), armR = p('upperarm_r')

  // The torso's profile: waist, chest, shoulders. A child's is rounder, a woman's narrower at the waist.
  const torsoProfile = (t: number): [number, number] => {
    const waist = woman ? 0.125 : child ? 0.13 : 0.15
    const chest = woman ? 0.16 : child ? 0.15 : 0.185
    const shoulder = woman ? 0.17 : child ? 0.155 : 0.205
    const w = waist + (chest - waist) * Math.min(1, t / 0.55)
    const s = chest + (shoulder - chest) * Math.max(0, (t - 0.55) / 0.45)
    return [t < 0.55 ? w : s, (t < 0.55 ? w : s) * 0.62]
  }
  const bottom = hip[1] - 0.06
  const top = spineTop[1] + 0.045
  const upperRegion = REGION.upper
  // The upper garment: a man's shirt, a woman's kameez or blouse, a jogger's t-shirt.
  const tunic = variant === 'salwar'
  torso(acc, rest, sides, near ? rings + 2 : rings, upperRegion, torsoProfile, bottom, tunic ? p('calf_l')[1] + 0.18 : top, 0.01)
  // The neck and the head.
  tube(acc, [0, top - 0.04, 0], [0, head[1] - 0.09 * headScale, 0], 0.055, 0.05, near ? 8 : 4, BONE.neck_01!, BONE.Head!, REGION.skin, near ? 2 : 1, false, 0)
  sphere(acc, [head[0], head[1] + 0.03 * headScale, 0], 0.105 * headScale, [1, 1.14, 0.94], headSides, headStacks, W1(BONE.Head!), REGION.skin, 0.12, Math.PI - 0.1)
  face(acc, [head[0], head[1] + 0.012 * headScale, 0.01], headScale, W1(BONE.Head!), W1(BONE.Head!))
  // The hair: a cap over the top and back of the skull, and for some a bun; a jogger keeps a short cap.
  sphere(acc, [head[0], head[1] + 0.033 * headScale, -0.012], 0.112 * headScale, [1.02, 1.12, 1], headSides, Math.max(3, headStacks - 2), W1(BONE.Head!), REGION.hair, 0, Math.PI * 0.62)
  if (!jogger && !child && rand() > 0.25) box(acc, [head[0], head[1] + 0.02 * headScale, -0.13 * headScale], [0.1 * headScale, 0.1 * headScale, 0.09 * headScale], W1(BONE.Head!), REGION.hair)

  // The arms: upper arm sleeve (or skin for a sleeveless sari blouse), forearm, mitten hand.
  const sleeveUpper = !(variant === 'sari')
  for (const side of [-1, 1] as const) {
    const shoulder = side > 0 ? shoulderL : shoulderR
    const upper = side > 0 ? armL : armR
    const elbow = side > 0 ? elbowL : elbowR
    const wrist = side > 0 ? wristL : wristR
    const upperBone = side > 0 ? BONE.upperarm_l! : BONE.upperarm_r!
    const lowerBone = side > 0 ? BONE.lowerarm_l! : BONE.lowerarm_r!
    const handBone = side > 0 ? BONE.hand_l! : BONE.hand_r!
    // The rig is a T-pose: upper arm from the shoulder joint to the elbow, then the forearm. The clips bring the arms down.
    const start = lerp(shoulder, upper, 0.55)
    tube(acc, start, elbow, 0.058, 0.045, near ? 9 : 4, upperBone, lowerBone, sleeveUpper ? REGION.upper : REGION.skin, limbRings, true)
    tube(acc, elbow, wrist, 0.043, 0.032, near ? 8 : 4, lowerBone, handBone, REGION.skin, limbRings, true)
    // A mitten: a squashed sphere past the wrist.
    const handDir = unit(sub(wrist, elbow))
    const handCentre = add(wrist, mul(handDir, 0.045))
    sphere(acc, handCentre, 0.045, [1.15, 1.15, 0.7], near ? 6 : 4, near ? 4 : 2, W1(handBone), REGION.skin, 0.3, Math.PI - 0.3)
  }

  // The legs: trousers, shorts, a sari drape or a salwar's loose trousers.
  for (const side of [-1, 1] as const) {
    const hipJoint = side > 0 ? hipL : hipR
    const knee = side > 0 ? kneeL : kneeR
    const ankle = side > 0 ? ankleL : ankleR
    const ball = side > 0 ? ballL : ballR
    const thighBone = side > 0 ? BONE.thigh_l! : BONE.thigh_r!
    const calfBone = side > 0 ? BONE.calf_l! : BONE.calf_r!
    const footBone = side > 0 ? BONE.foot_l! : BONE.foot_r!
    const ballBone = side > 0 ? BONE.ball_l! : BONE.ball_r!
    // The upper leg always has some cloth; a sari and a salwar cover the shin too.
    const shorts = jogger
    const covered = !shorts
    tube(acc, hipJoint, knee, 0.082, 0.062, near ? 9 : 4, thighBone, calfBone, REGION.lower, limbRings, true)
    if (covered) tube(acc, knee, ankle, 0.058, 0.043, near ? 8 : 4, calfBone, footBone, REGION.lower, limbRings, true)
    else tube(acc, knee, ankle, 0.055, 0.04, near ? 8 : 4, calfBone, footBone, REGION.skin, limbRings, true)
    // The shoe: a block from the heel to past the toes with its sole on y = 0, so a standing figure does not float or sink.
    box(acc, [ankle[0], 0.0425, ankle[2] + 0.06], [0.09, 0.085, 0.25], W2(footBone, ballBone, 0.4), REGION.shoe)
  }

  // The garment variants that are more than a colour.
  if (variant === 'sari') {
    // A skirt from the waist to the ankles: rings weighted to the pelvis at the top and to the two thighs below, split by
    // the vertex's side so the drape follows the legs as they walk.
    const skirtRings = near ? 7 : 3
    const centres: number[] = []
    for (let r = 0; r <= skirtRings; r++) {
      const t = r / skirtRings
      const y = hip[1] + 0.06 - (hip[1] + 0.06 - 0.16) * t
      const radius = 0.16 + 0.09 * t * t
      const row = acc.vertices
      const w = t < 0.22 ? spineWeights(rest, y) : t < 0.55 ? W2(BONE.pelvis!, BONE.thigh_l!, 0.35) : W2(BONE.thigh_l!, BONE.thigh_r!, 0.5)
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2
        const px = Math.cos(a) * radius
        const pz = Math.sin(a) * radius * 0.8
        // Below the hips the two sides follow their own thigh, so the skirt opens as the legs stride.
        const weights: Weight[] = t < 0.3 ? w : px > 0 ? [[BONE.thigh_r!, 0.72], [BONE.pelvis!, 0.28]] : [[BONE.thigh_l!, 0.72], [BONE.pelvis!, 0.28]]
        vertex(acc, [px, y, pz], weights, REGION.drape)
      }
      centres.push(row)
    }
    for (let r = 0; r < skirtRings; r++) bridge(acc, centres[r]!, centres[r + 1]!, sides)
    cap(acc, centres[skirtRings]!, sides, [0, 0.16, 0], W2(BONE.thigh_l!, BONE.thigh_r!, 0.5), REGION.drape)
    // The pallu: a ribbon over one shoulder down across the chest to the opposite hip.
    const left = shoulderL
    ribbon(acc, add(left, v(0.0, 0.02, 0.03)), add(hip, v(0.06, 0.12, 0.09)), 0.2, W2(BONE.spine_03!, BONE.spine_02!, 0.35), W2(BONE.pelvis!, BONE.spine_01!, 0.5), REGION.drape)
  } else if (variant === 'salwar') {
    // Loose trousers: a wider tube over each shin, gathered at the ankle; the tunic above covers the hips.
    for (const side of [-1, 1] as const) {
      const knee = side > 0 ? kneeL : kneeR
      const ankle = side > 0 ? ankleL : ankleR
      const calfBone = side > 0 ? BONE.calf_l! : BONE.calf_r!
      const thighBone = side > 0 ? BONE.thigh_l! : BONE.thigh_r!
      tube(acc, [knee[0], knee[1], knee[2]], [ankle[0], ankle[1] + 0.03, ankle[2]], 0.095, 0.06, near ? 7 : 4, calfBone, thighBone, REGION.lower, near ? 3 : 1, true, 0.12)
    }
    // The dupatta: a ribbon from the neck over the chest and hanging down one side.
    ribbon(acc, add(neck, v(0.02, -0.02, 0.06)), add(hip, v(0.1, 0.18, 0.1)), 0.16, W1(BONE.neck_01!), W2(BONE.pelvis!, BONE.spine_01!, 0.5), REGION.drape)
  } else if (jogger) {
    // Shorts: the upper leg is already drawn; add a hem band just above the knee in the lower garment's colour.
    for (const side of [-1, 1] as const) {
      const hipJoint = side > 0 ? hipL : hipR
      const knee = side > 0 ? kneeL : kneeR
      const thighBone = side > 0 ? BONE.thigh_l! : BONE.thigh_r!
      const calfBone = side > 0 ? BONE.calf_l! : BONE.calf_r!
      tube(acc, lerp(hipJoint, knee, 0.5), lerp(hipJoint, knee, 0.72), 0.086, 0.075, near ? 7 : 4, thighBone, calfBone, REGION.lower, near ? 1 : 1, false)
    }
  }
  void elder
  void woman
  void child

  // Build the buffers: position, the four-influence skin, the region, and smooth normals from the shared vertices.
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(acc.position, 3))
  geometry.setAttribute('aSkinIndex', new Uint8BufferAttribute(acc.skinIndex, 4))
  geometry.setAttribute('aSkinWeight', new Float32BufferAttribute(acc.skinWeight, 4))
  geometry.setAttribute('aRegion', new Float32BufferAttribute(acc.region, 1))
  geometry.setIndex(acc.index)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return { geometry, triangles: acc.index.length / 3 }
}
