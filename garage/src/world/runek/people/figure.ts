// The promenade crowd's skinned figures (S2, reworked in S2b): pure, seeded geometry built around the clip rig's own rest pose,
// so the same 23 bones that animate the crowd's clips drive this body. Limbs are single continuous sweeps of rings (shoulder →
// elbow → wrist → hand, hip → knee → ankle) whose skin weights hand over from one bone to the next only near each joint, so an
// elbow bends where an elbow is and the upper arm stays straight; the torso is stacked elliptical rings from the crotch to the
// collar with a real waist, chest, shoulder slope and hips; the head has a jaw-less egg of a skull, a nose, a brow, eyes, a
// mouth line, ears and a hair cap seated back on the skull so a hairline shows. The ring-torso idea comes from the motion
// project's characters.rs (MIT OR Apache-2.0); the construction below is this crowd's own.
//
// Every vertex carries up to three skin influences (the shader reads three; only a skirt's use the third) and a region id: skin, hair, upper garment, lower garment,
// drape, shoe, grey hair, and a near-black for eyes and mouth. One instance therefore carries several colours through the
// palette the renderer passes in, and one draw covers a whole person. The geometry is built at the rig's rest size (about
// 1.7 m), facing +Z like the rig; the renderer turns it. Normals are smooth over shared vertices, with a duplicated ring
// wherever the region changes (a hem, a cuff) so that edge stays crisp.
//
// Determinism: the only seed use is the small per-person choices (hair, sleeves), all from a mulberry32 stream, so building
// the same variant at the same seed twice gives identical arrays (a test holds it).
import { BufferGeometry, Float32BufferAttribute, Uint8BufferAttribute } from 'three'
import { BONE, BONES } from './rig.ts'
import type { ClipSet } from './clips.ts'

/** What one person wears, and with what body: chosen per person from the bake's own data and a hash of its place. */
export type Variant = 'man' | 'sari' | 'salwar' | 'jogger' | 'child' | 'elder'
export const VARIANTS: readonly Variant[] = ['man', 'sari', 'salwar', 'jogger', 'child', 'elder'] as const

/** The two levels of detail: the near one seen close to the camera, the far one beyond it. */
export type Lod = 'near' | 'far'

/** A skinned figure geometry and what it cost. */
export type Figure = { geometry: BufferGeometry; triangles: number }

/** Region ids, in the shader's palette order. `grey` is an elder's hair; `dark` is the eyes and the mouth. */
export const REGION = { skin: 0, hair: 1, upper: 2, lower: 3, drape: 4, shoe: 5, grey: 6, dark: 7 } as const

type Vec = [number, number, number]
type Weight = [number, number] // [bone, weight]; the shader reads up to three influences

const v = (x: number, y: number, z: number): Vec => [x, y, z]
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s]
const lerp = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const mix = (a: number, b: number, t: number): number => a + (b - a) * t
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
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

/** The spine chain's bones, pelvis up, for weights by height. */
const SPINE = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'].map((name) => BONE[name]!)

/** Weights by y along the spine: a vertex at `y` is shared by the two spine bones around it. */
function spineWeights(rest: Vec[], y: number): Weight[] {
  const ys = SPINE.map((b) => rest[b]![1])
  if (y <= ys[0]!) return [[SPINE[0]!, 1]]
  if (y >= ys[ys.length - 1]!) return [[SPINE[SPINE.length - 1]!, 1]]
  for (let i = 0; i + 1 < SPINE.length; i++) {
    if (y <= ys[i + 1]!) {
      const t = (y - ys[i]!) / Math.max(1e-6, ys[i + 1]! - ys[i]!)
      return [
        [SPINE[i]!, 1 - t],
        [SPINE[i + 1]!, t],
      ]
    }
  }
  return [[SPINE[SPINE.length - 1]!, 1]]
}

const W1 = (bone: number): Weight[] => [[bone, 1]]
const W2 = (a: number, b: number, t: number): Weight[] => (t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [[a, 1 - t], [b, t]])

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

/** One vertex with up to three influences packed for the shader (four slots, the last zero). */
function vertex(acc: Acc, p: Vec, weights: Weight[], region: number): number {
  acc.position.push(p[0], p[1], p[2])
  const pairs = weights.filter(([, w]) => w > 1e-4).slice(0, 3)
  const total = pairs.reduce((sum, [, w]) => sum + w, 0) || 1
  for (let i = 0; i < 4; i++) {
    const pair = pairs[i]
    acc.skinIndex.push(pair ? pair[0] : 0)
    acc.skinWeight.push(pair ? pair[1] / total : 0)
  }
  acc.region.push(region)
  return acc.vertices++
}

/** The frame around an axis: two unit vectors across it, `across` first (x for a vertical axis, z for a horizontal one is
 *  `depth`), the same orientation every ring so quads do not twist. */
function frame(axis: Vec): [Vec, Vec] {
  const ref: Vec = Math.abs(axis[1]) > 0.9 ? v(0, 0, 1) : v(0, 1, 0)
  const right = unit(cross(ref, axis))
  return [right, unit(cross(axis, right))]
}

/** One ring of a sweep: where it is, which way the sweep runs, its two radii, its weights and its region. `after` is the
 *  region the NEXT quads take: a ring that has it is emitted twice at the same place, so a hem is a hard edge. */
type RingSpec = { c: Vec; axis: Vec; a: number; b: number; w: Weight[]; region: number; after?: number; phase?: number }

/** A ring of `sides` vertices; returns the index of the first. */
function ring(acc: Acc, r: RingSpec, sides: number, region: number): number {
  const [right, up] = frame(r.axis)
  const first = acc.vertices
  const phase = r.phase ?? 0
  for (let i = 0; i < sides; i++) {
    const angle = phase + (i / sides) * Math.PI * 2
    vertex(acc, add(r.c, add(mul(right, Math.cos(angle) * r.a), mul(up, Math.sin(angle) * r.b))), r.w, region)
  }
  return first
}

/** Bridges two rings of the same side count with quads (two triangles each). */
function bridge(acc: Acc, a: number, b: number, sides: number): void {
  for (let i = 0; i < sides; i++) {
    const a0 = a + i, a1 = a + ((i + 1) % sides)
    const b0 = b + i, b1 = b + ((i + 1) % sides)
    // Outward-facing for a ring built counter-clockwise about its axis (frame() makes it so) and swept along +axis.
    acc.index.push(a0, b1, b0, a0, a1, b1)
  }
}

/** Closes a ring with a fan to a centre point. `flip` winds it the other way, for the ring at the far end of a sweep. */
function fan(acc: Acc, first: number, sides: number, centre: Vec, weights: Weight[], region: number, flip: boolean): void {
  const c = vertex(acc, centre, weights, region)
  for (let i = 0; i < sides; i++) {
    if (flip) acc.index.push(c, first + i, first + ((i + 1) % sides))
    else acc.index.push(c, first + ((i + 1) % sides), first + i)
  }
}

/** A sweep of rings along a path, ends closed with a domed cap of depth `domeStart`/`domeEnd` (0 = a flat fan). The frame
 *  of every ring comes from its own axis, so the quads between rings keep one winding whichever way the limb runs. */
function sweep(acc: Acc, rings: RingSpec[], sides: number, domeStart = 0, domeEnd = 0): void {
  const firsts: number[] = []
  const first = rings[0]!
  if (domeStart > 0) {
    const tip = ring(acc, { ...first, c: sub(first.c, mul(first.axis, domeStart * 0.62)), a: first.a * 0.72, b: first.b * 0.72 }, sides, first.region)
    firsts.push(tip)
  }
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i]!
    firsts.push(ring(acc, r, sides, r.region))
    if (r.after !== undefined) firsts.push(ring(acc, r, sides, r.after))
  }
  const last = rings[rings.length - 1]!
  if (domeEnd > 0) firsts.push(ring(acc, { ...last, c: add(last.c, mul(last.axis, domeEnd * 0.62)), a: last.a * 0.72, b: last.b * 0.72 }, sides, last.after ?? last.region))
  for (let i = 0; i + 1 < firsts.length; i++) bridge(acc, firsts[i]!, firsts[i + 1]!, sides)
  const startC = domeStart > 0 ? sub(first.c, mul(first.axis, domeStart)) : first.c
  const endC = domeEnd > 0 ? add(last.c, mul(last.axis, domeEnd)) : last.c
  fan(acc, firsts[0]!, sides, startC, first.w, first.region, false)
  fan(acc, firsts[firsts.length - 1]!, sides, endC, last.w, last.after ?? last.region, true)
}

/** One joint of a limb chain: its place, and the bone that carries the segment that starts there. */
type Joint = { p: Vec; bone: number }

/** The skin weights for a point a fraction `t` along the segment owned by `bone`: all its own except near the two joints,
 *  where half hands over to the neighbour at the joint itself, so both sides of a joint agree and the bend is local. */
function jointWeights(bone: number, previous: number | null, next: number | null, t: number, reach: number): Weight[] {
  if (previous !== null && t < reach) return W2(bone, previous, 0.5 * (1 - t / reach))
  if (next !== null && t > 1 - reach) return W2(bone, next, 0.5 * ((t - (1 - reach)) / reach))
  return W1(bone)
}

/** A chain of joints swept into one continuous limb: `radius(u)` gives the two radii at the chain fraction `u` (0..1 along
 *  its whole length), `regionAt(u)` the region (a change of region makes a hard edge), `perSegment` rings a segment. */
function limbRings(joints: Joint[], parent: number | null, perSegment: number[], radius: (u: number) => [number, number], regionAt: (u: number) => number, reach = 0.3): RingSpec[] {
  const lengths = joints.slice(0, -1).map((joint, i) => Math.hypot(...sub(joints[i + 1]!.p, joint.p)))
  const total = lengths.reduce((sum, l) => sum + l, 0)
  const rings: RingSpec[] = []
  const us: number[] = []
  let run = 0
  for (let s = 0; s + 1 < joints.length; s++) {
    const a = joints[s]!, b = joints[s + 1]!
    const axis = unit(sub(b.p, a.p))
    const count = perSegment[s] ?? 3
    const previous = s > 0 ? joints[s - 1]!.bone : parent
    const next = s + 2 < joints.length ? b.bone : null
    // The last ring of the final segment is its end; every other segment's end is the next one's start.
    const lastOne = s + 2 === joints.length
    for (let k = 0; k <= count - (lastOne ? 0 : 1); k++) {
      const t = k / count
      const u = (run + t * lengths[s]!) / total
      const [ra, rb] = radius(u)
      rings.push({ c: lerp(a.p, b.p, t), axis, a: ra, b: rb, w: jointWeights(a.bone, previous, next, t, reach), region: regionAt(u) })
      us.push(u)
    }
    run += lengths[s]!
  }
  // A hem sits on the last ring of the old region, which then also carries the new one, so the edge is hard.
  for (let i = 0; i + 1 < rings.length; i++) {
    const nextRegion = rings[i + 1]!.region
    if (nextRegion !== rings[i]!.region) rings[i]!.after = nextRegion
  }
  return rings
}

/** A flat strip of `rows` along a path of points, doubled so it shows from both sides: a pallu, a dupatta. The strip lies
 *  across the path in the plane facing +Z; each point carries its own weights. */
function strip(acc: Acc, points: Vec[], widths: number[], weights: Weight[][], region: number): void {
  const left: number[] = []
  const right: number[] = []
  for (let i = 0; i < points.length; i++) {
    const tangent = unit(sub(points[Math.min(points.length - 1, i + 1)]!, points[Math.max(0, i - 1)]!))
    const across = unit(cross(tangent, v(0, 0, 1)))
    left.push(vertex(acc, add(points[i]!, mul(across, -widths[i]! / 2)), weights[i]!, region))
    right.push(vertex(acc, add(points[i]!, mul(across, widths[i]! / 2)), weights[i]!, region))
  }
  for (let i = 0; i + 1 < points.length; i++) {
    acc.index.push(left[i]!, left[i + 1]!, right[i + 1]!, left[i]!, right[i + 1]!, right[i]!)
    acc.index.push(left[i]!, right[i + 1]!, left[i + 1]!, left[i]!, right[i]!, right[i + 1]!)
  }
}

/** A UV sphere for heads, hair and joints, an ellipsoid by `squash`: `from`/`to` (radians from the top pole) make it a cap. */
function sphere(acc: Acc, centre: Vec, radius: number, squash: Vec, sides: number, stacks: number, weights: Weight[], region: number, from = 0, to = Math.PI, phase = 0): void {
  const rows: number[] = []
  const poleTop = from <= 0.001
  const poleBottom = to >= Math.PI - 0.001
  for (let s = poleTop ? 1 : 0; s <= (poleBottom ? stacks - 1 : stacks); s++) {
    const phi = from + ((to - from) * s) / stacks
    const y = Math.cos(phi) * radius * squash[1]
    const r = Math.sin(phi) * radius
    const row = acc.vertices
    for (let i = 0; i < sides; i++) {
      const a = phase + (i / sides) * Math.PI * 2
      vertex(acc, [centre[0] + Math.cos(a) * r * squash[0], centre[1] + y, centre[2] + Math.sin(a) * r * squash[2]], weights, region)
    }
    rows.push(row)
  }
  for (let s = 0; s + 1 < rows.length; s++) bridge(acc, rows[s]!, rows[s + 1]!, sides)
  if (poleTop) {
    const c = vertex(acc, [centre[0], centre[1] + radius * squash[1], centre[2]], weights, region)
    for (let i = 0; i < sides; i++) acc.index.push(c, rows[0]! + ((i + 1) % sides), rows[0]! + i)
  }
  if (poleBottom) {
    const c = vertex(acc, [centre[0], centre[1] - radius * squash[1], centre[2]], weights, region)
    const last = rows[rows.length - 1]!
    for (let i = 0; i < sides; i++) acc.index.push(c, last + i, last + ((i + 1) % sides))
  }
}

/** The torso's cross-sections: half-width, half-depth and the centre's z at a height. Linear between the keys; the rings sit
 *  at the keys, so the shape is what they say. Heights are the rig's own (crotch .78, waist 1.05, chest 1.28, collar 1.49). */
type Key = { y: number; hw: number; hd: number; z: number }
const TORSO: Key[] = [
  { y: 0.79, hw: 0.158, hd: 0.098, z: -0.045 },
  { y: 0.86, hw: 0.174, hd: 0.122, z: -0.034 },
  { y: 0.95, hw: 0.17, hd: 0.118, z: -0.028 },
  { y: 1.05, hw: 0.142, hd: 0.093, z: -0.016 },
  { y: 1.15, hw: 0.152, hd: 0.1, z: -0.004 },
  { y: 1.26, hw: 0.172, hd: 0.112, z: 0.006 },
  { y: 1.37, hw: 0.186, hd: 0.104, z: 0.004 },
  { y: 1.43, hw: 0.168, hd: 0.086, z: 0 },
  { y: 1.47, hw: 0.108, hd: 0.07, z: -0.004 },
  { y: 1.5, hw: 0.058, hd: 0.058, z: -0.006 },
]

function keyAt(y: number): Key {
  if (y <= TORSO[0]!.y) return TORSO[0]!
  for (let i = 0; i + 1 < TORSO.length; i++) {
    const a = TORSO[i]!, b = TORSO[i + 1]!
    if (y <= b.y) {
      const t = (y - a.y) / (b.y - a.y)
      return { y, hw: mix(a.hw, b.hw, t), hd: mix(a.hd, b.hd, t), z: mix(a.z, b.z, t) }
    }
  }
  return TORSO[TORSO.length - 1]!
}

type Body = { hip: number; waist: number; chest: number; shoulder: number; depth: number }

/** The torso between two heights as stacked rings (`rings` of them, plus the keys that fall between), each ring taking the
 *  profile at its height scaled by `swell` (a garment's thickness) and the body's own proportions. */
function torso(acc: Acc, rest: Vec[], from: number, to: number, rings: number, sides: number, body: Body, swell: number, regionAt: (y: number) => number, flare?: (y: number) => number): void {
  const specs: RingSpec[] = []
  for (let r = 0; r <= rings; r++) {
    const y = from + ((to - from) * r) / rings
    const key = keyAt(y)
    // The body's proportions: hips below the waist, chest and shoulders above it; the same factor eases across the waist.
    const lower = 1 - smooth(0.9, 1.1, y)
    const upper = smooth(1.1, 1.3, y)
    const top = smooth(1.3, 1.43, y)
    const scale = mix(mix(body.waist, body.hip, lower), mix(body.chest, body.shoulder, top), upper)
    const f = (flare?.(y) ?? 1) * swell
    specs.push({
      c: [0, y, key.z],
      axis: v(0, 1, 0),
      a: key.hw * scale * f,
      b: key.hd * body.depth * f,
      w: spineWeights(rest, y),
      region: regionAt(y),
      phase: 0.2,
    })
  }
  for (let i = 0; i + 1 < specs.length; i++) if (specs[i + 1]!.region !== specs[i]!.region) specs[i]!.after = specs[i + 1]!.region
  sweep(acc, specs, sides)
}

/** The face: eyes, brows, nose, mouth and ears on a head whose centre is `c` (rig space). `s` scales everything for a child. */
function face(acc: Acc, c: Vec, s: number, weights: Weight[], near: boolean, elder: boolean): void {
  // The skull is an ellipsoid (rx .088, ry .112, rz .1): its front is at about c.z + .1 at the eyes, a little less above.
  const fz = c[2] + 0.092 * s
  sphere(acc, [0, c[1] - 0.01 * s, fz + 0.012 * s], 0.026 * s, [0.62, 1.12, 0.9], near ? 6 : 4, near ? 4 : 2, weights, REGION.skin)
  if (!near) return
  for (const side of [-1, 1]) {
    // Eyes: dark beads set into the skull; a brow ridge over each.
    sphere(acc, [side * 0.033 * s, c[1] + 0.024 * s, fz - 0.004 * s], 0.0105 * s, [1.05, 0.7, 0.6], 6, 3, weights, REGION.dark)
    sphere(acc, [side * 0.034 * s, c[1] + 0.045 * s, fz - 0.012 * s], 0.016 * s, [1.5, 0.35, 0.7], 6, 3, weights, elder ? REGION.grey : REGION.hair)
    // Ears.
    sphere(acc, [side * 0.088 * s, c[1] - 0.004 * s, c[2] - 0.004 * s], 0.026 * s, [0.38, 1, 0.7], 6, 3, weights, REGION.skin)
  }
  sphere(acc, [0, c[1] - 0.049 * s, fz - 0.006 * s], 0.019 * s, [1.5, 0.28, 0.5], 6, 3, weights, REGION.dark)
}

/** A mitten hand along `dir` from the wrist, flat to the palm, with a thumb: two sweeps, the hand's three rings and a stub. */
function hand(acc: Acc, wrist: Vec, dir: Vec, handBone: number, forearmBone: number, sides: number, scale: number, near: boolean): void {
  const tip = add(wrist, mul(dir, 0.1 * scale))
  const axis = dir
  const rings: RingSpec[] = [
    { c: add(wrist, mul(dir, -0.005)), axis, a: 0.026 * scale, b: 0.02 * scale, w: W2(handBone, forearmBone, 0.3), region: REGION.skin },
    { c: lerp(wrist, tip, 0.3), axis, a: 0.036 * scale, b: 0.016 * scale, w: W1(handBone), region: REGION.skin },
    { c: lerp(wrist, tip, 0.7), axis, a: 0.034 * scale, b: 0.014 * scale, w: W1(handBone), region: REGION.skin },
    { c: tip, axis, a: 0.02 * scale, b: 0.011 * scale, w: W1(handBone), region: REGION.skin },
  ]
  sweep(acc, near ? rings : [rings[0]!, rings[2]!], sides, 0, 0.012 * scale)
  if (near) sphere(acc, add(lerp(wrist, tip, 0.28), v(0, 0, 0.034 * scale)), 0.014 * scale, [1.7, 0.8, 0.8], 5, 3, W1(handBone), REGION.skin)
}

/** A skirt of rings from `top` down to `bottom`, its radius given by `radius(y)`: the part above the hips follows the spine,
 *  below it each side follows its own thigh and (past the knee) its own shin, and the centre line follows the pelvis, so the
 *  drape opens as the legs stride and does not tear down the middle. Up to three influences a vertex. */
function skirt(acc: Acc, rest: Vec[], top: number, bottom: number, rings: number, sides: number, radius: (y: number) => number, depth: number, region: number, throughKnee: boolean): void {
  const rows: number[] = []
  for (let r = 0; r <= rings; r++) {
    const y = mix(top, bottom, r / rings)
    const rad = radius(y)
    const row = acc.vertices
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2
      const px = Math.cos(a) * rad
      const pz = Math.sin(a) * rad * depth - 0.012
      const left = px > 0
      const edge = smooth(0, 0.075, Math.abs(px))
      const thigh = left ? BONE.thigh_l! : BONE.thigh_r!
      const calf = left ? BONE.calf_l! : BONE.calf_r!
      let w: Weight[]
      if (y > 0.93) w = spineWeights(rest, y)
      else if (throughKnee) {
        const follow = edge * smooth(0.93, 0.62, y)
        const shin = smooth(0.56, 0.36, y)
        w = [[BONE.pelvis!, 1 - follow], [thigh, follow * (1 - shin)], [calf, follow * shin]]
      } else {
        // A tunic: the front and back of the hem follow BOTH thighs equally, each side its own, so a forward thigh never
        // pokes through cloth that stayed with the pelvis.
        const hang = 1 - smooth(0.93, 0.74, y)
        const toLeft = 0.5 + 0.5 * Math.max(-1, Math.min(1, px / 0.08))
        w = [[BONE.pelvis!, 1 - hang], [BONE.thigh_l!, hang * toLeft], [BONE.thigh_r!, hang * (1 - toLeft)]]
      }
      vertex(acc, [px, y, pz], w, region)
    }
    rows.push(row)
  }
  for (let r = 0; r < rings; r++) bridge(acc, rows[r]!, rows[r + 1]!, sides)
  fan(acc, rows[0]!, sides, [0, top, -0.005], spineWeights(rest, top), region, false)
}

/** One variant's body: the same skeleton, different clothes and a few different proportions. */
export function buildFigure(set: ClipSet, variant: Variant, lod: Lod, seed = 1): Figure {
  const acc = empty()
  const rest = restPositions(set)
  const near = lod === 'near'
  const rand = rng(seed * 2654435761 + variant.length * 97)
  const child = variant === 'child'
  const woman = variant === 'sari' || variant === 'salwar'
  const jogger = variant === 'jogger'
  const elder = variant === 'elder'
  const sari = variant === 'sari'
  const salwar = variant === 'salwar'
  const sides = near ? 12 : 5
  const limbSides = near ? 9 : 4
  const body: Body = woman
    ? { hip: 1.06, waist: 0.9, chest: 0.94, shoulder: 0.88, depth: 0.96 }
    : child
      ? { hip: 0.98, waist: 1.0, chest: 0.95, shoulder: 0.86, depth: 1.08 }
      : elder
        ? { hip: 1.0, waist: 1.12, chest: 1.0, shoulder: 0.97, depth: 1.05 }
        : jogger
          ? { hip: 0.94, waist: 0.92, chest: 1.0, shoulder: 1.0, depth: 0.96 }
          : { hip: 1, waist: 1, chest: 1, shoulder: 1, depth: 1 }
  const limb = child ? 0.92 : woman ? 0.9 : 1
  const p = (name: string): Vec => rest[BONE[name]!]!
  const head = p('Head')
  const neck = p('neck_01')

  // The torso. A man's shirt hangs from the collar to just below the hips over his trousers; a woman's blouse stops above the
  // waist (a sari's midriff is bare); a salwar kameez runs to mid-thigh and flares; a jogger's t-shirt is plain.
  const shirtHem = salwar ? 0.86 : sari ? 1.13 : jogger ? 0.9 : elder ? 0.83 : child ? 0.86 : 0.84
  const trousers = !sari
  const trouserTop = 0.96
  if (trousers && !salwar) torso(acc, rest, keyAt(0).y, trouserTop, near ? 4 : 2, sides, body, 1, () => REGION.lower)
  if (sari) torso(acc, rest, 0.97, 1.13, near ? 2 : 1, sides, body, 1, () => REGION.skin)
  torso(acc, rest, shirtHem, 1.5, near ? 8 : 4, sides, body, trousers && !salwar ? 1.04 : 1.025, () => REGION.upper)
  // The kameez below the hips: a flared skirt to mid-thigh that follows the thighs, like the sari's but open at the sides.
  if (salwar) skirt(acc, rest, 0.87, 0.64, near ? 5 : 2, sides, (y) => mix(0.19, 0.235, smooth(0.87, 0.64, y)), 0.66, REGION.upper, false)

  // The neck and the head. The head's centre is above the head bone (which sits at the jaw's level in this rig).
  const headScale = child ? 1.16 : woman ? 0.96 : 1
  const headC: Vec = [0, head[1] + 0.066 * headScale, head[2] - 0.002]
  const neckRings: RingSpec[] = [
    { c: [0, neck[1] - 0.012, neck[2] + 0.002], axis: v(0, 1, 0), a: 0.056, b: 0.054, w: W1(BONE.neck_01!), region: REGION.skin },
    { c: [0, head[1] - 0.03, head[2] - 0.004], axis: v(0, 1, 0), a: 0.049, b: 0.05, w: W2(BONE.neck_01!, BONE.Head!, 0.6), region: REGION.skin },
    { c: [0, head[1] + 0.02, head[2] - 0.004], axis: v(0, 1, 0), a: 0.05, b: 0.052, w: W1(BONE.Head!), region: REGION.skin },
  ]
  sweep(acc, near ? neckRings : [neckRings[0]!, neckRings[2]!], near ? 9 : 3)
  const headSides = near ? 12 : 5
  const headStacks = near ? 8 : 3
  const skull = headScale
  sphere(acc, headC, 0.1 * skull, [0.88, 1.12, 1.0], headSides, headStacks, W1(BONE.Head!), REGION.skin)
  face(acc, headC, headScale, W1(BONE.Head!), near, elder)
  // The hair: a cap seated back and up on the skull, so a hairline shows over the forehead; women get a bun or a plait and
  // the cap closer to the neck; a jogger wears a cap's worth; an elder's is grey and thin.
  const hairRegion = elder ? REGION.grey : REGION.hair
  const capBack = woman ? 0.034 : 0.024
  sphere(acc, [0, headC[1] + 0.012 * skull, headC[2] - capBack * skull], 0.104 * skull, [0.93, elder ? 1.05 : 1.12, 1.03], headSides, Math.max(3, headStacks - 3), W1(BONE.Head!), hairRegion, 0, Math.PI * (woman ? 0.7 : 0.58))
  if (woman) {
    if (rand() > 0.5) {
      sphere(acc, [0, headC[1] + 0.045 * skull, headC[2] - 0.108 * skull], 0.05 * skull, [1, 0.9, 1], near ? 7 : 5, near ? 4 : 3, W1(BONE.Head!), hairRegion)
    } else {
      // A long plait down the back, following the head then the upper spine.
      const rings: RingSpec[] = []
      const top = v(0, headC[1] - 0.02, headC[2] - 0.1)
      const bottom = v(0, 1.13, p('spine_03')[2] - 0.12)
      for (let i = 0; i <= (near ? 5 : 2); i++) {
        const t = i / (near ? 5 : 2)
        rings.push({ c: lerp(top, bottom, t), axis: unit(sub(bottom, top)), a: 0.032 * (1 - 0.4 * t), b: 0.03 * (1 - 0.4 * t), w: W2(BONE.Head!, BONE.spine_03!, smooth(0, 0.5, t)), region: hairRegion })
      }
      sweep(acc, rings, near ? 6 : 4, 0, 0.02)
    }
  } else if (!jogger && !child && !elder && rand() > 0.9) {
    // A rare man with a longer back of the hair.
    sphere(acc, [0, headC[1] - 0.02, headC[2] - 0.07], 0.06, [1, 1, 0.8], 6, 3, W1(BONE.Head!), hairRegion)
  }

  // The arms: one sweep from the shoulder joint through the elbow to the wrist, then the hand. A sleeve covers it down to
  // `sleeve` (a fraction of the shoulder-to-wrist length); a sari blouse's is a cap, a kameez runs to the wrist.
  const sleeve = salwar ? 0.97 : sari ? 0.2 : jogger || child ? 0.24 : elder ? 0.46 : rand() > 0.55 ? 0.46 : 0.24
  const armRegion = (u: number): number => (u < sleeve ? REGION.upper : REGION.skin)
  for (const side of [1, -1] as const) {
    const L = side > 0
    const shoulder = p(L ? 'upperarm_l' : 'upperarm_r')
    const elbow = p(L ? 'lowerarm_l' : 'lowerarm_r')
    const wrist = p(L ? 'hand_l' : 'hand_r')
    const upperBone = L ? BONE.upperarm_l! : BONE.upperarm_r!
    const lowerBone = L ? BONE.lowerarm_l! : BONE.lowerarm_r!
    const handBone = L ? BONE.hand_l! : BONE.hand_r!
    const clavicle = L ? BONE.clavicle_l! : BONE.clavicle_r!
    const radius = (u: number): [number, number] => {
      // A deltoid at the shoulder, a slimmer elbow, a wrist; the sleeve is a hair thicker than the arm in it.
      const base = u < 0.12 ? mix(0.046, 0.05, u / 0.12) : u < 0.5 ? mix(0.05, 0.039, (u - 0.12) / 0.38) : mix(0.039, 0.03, (u - 0.5) / 0.5)
      const cloth = u < sleeve ? 1.08 : 1
      return [base * limb * cloth, base * limb * cloth * 0.96]
    }
    // The shoulder end is pushed in a little, so the ball of the joint sits inside the deltoid of the torso.
    const start = add(shoulder, v(side * -0.022, 0.004, 0.0))
    const rings = limbRings([{ p: start, bone: upperBone }, { p: elbow, bone: lowerBone }, { p: wrist, bone: handBone }], clavicle, near ? [5, 5] : [1, 1], radius, armRegion, 0.3)
    // The last joint's own weight must be the forearm's, not the hand's: the sweep ends AT the wrist.
    sweep(acc, rings, near ? limbSides : 3, near ? 0.05 : 0, 0)
    if (near) hand(acc, wrist, unit(sub(wrist, elbow)), handBone, lowerBone, 8, limb, near)
  }

  // The legs: one sweep hip → knee → ankle; trousers, a sari's petticoat (under the drape), shorts for a jogger.
  const legRegion = (u: number): number => (jogger && u > 0.27 ? REGION.skin : REGION.lower)
  for (const side of [1, -1] as const) {
    const L = side > 0
    const hipJoint = p(L ? 'thigh_l' : 'thigh_r')
    const knee = p(L ? 'calf_l' : 'calf_r')
    const ankle = p(L ? 'foot_l' : 'foot_r')
    const thighBone = L ? BONE.thigh_l! : BONE.thigh_r!
    const calfBone = L ? BONE.calf_l! : BONE.calf_r!
    const footBone = L ? BONE.foot_l! : BONE.foot_r!
    const ballBone = L ? BONE.ball_l! : BONE.ball_r!
    const ball = p(L ? 'ball_l' : 'ball_r')
    const loose = salwar ? 1.12 : sari ? 0.92 : 1
    const radius = (u: number): [number, number] => {
      // Thigh, knee, calf bulge, ankle; the trousers' cuff drops over the shoe.
      const r = u < 0.1 ? mix(0.074, 0.082, u / 0.1) : u < 0.5 ? mix(0.082, 0.058, (u - 0.1) / 0.4) : u < 0.62 ? mix(0.058, 0.056, (u - 0.5) / 0.12) : mix(0.056, 0.04, (u - 0.62) / 0.38)
      const calf = 1 + 0.12 * Math.exp(-(((u - 0.68) / 0.1) ** 2))
      const cuff = salwar ? 1 + 0.15 * (1 - smooth(0.8, 1, u)) : 1
      return [r * limb * calf * loose * cuff, r * limb * calf * loose * cuff * 0.94]
    }
    const start = add(hipJoint, v(side * 0.004, 0.015, 0))
    const rings = limbRings([{ p: start, bone: thighBone }, { p: knee, bone: calfBone }, { p: add(ankle, v(0, 0.012, 0)), bone: footBone }], BONE.pelvis!, near ? [6, 6] : [1, 1], radius, legRegion, 0.28)
    sweep(acc, rings, limbSides + (near ? 1 : 0), near ? 0.06 : 0, 0)
    // The shoe: a rounded wedge from the heel to past the toes with its sole on y = 0, so a standing figure does not float
    // or sink, and the toe is where the ball bone is.
    const heel = v(ankle[0], 0.04, ankle[2] - 0.058)
    const toe = v(ball[0], 0.04, ball[2] + 0.078)
    const axis = unit(sub(toe, heel))
    const shoeRings: RingSpec[] = [0, 0.33, 0.7, 1].map((t, i) => {
      const w = [0.036, 0.047, 0.05, 0.036][i]! * limb
      const h = [0.04, 0.04, 0.034, 0.024][i]!
      return { c: lerp(heel, toe, t), axis, a: w, b: h, w: W2(footBone, ballBone, t > 0.8 ? 0.5 : 0), region: REGION.shoe }
    })
    sweep(acc, near ? shoeRings : [shoeRings[0]!, shoeRings[3]!], near ? 8 : 4, near ? 0.03 : 0, near ? 0.026 : 0)
  }

  // The garments that are more than a colour.
  if (sari) {
    // The sari: a wrap from the waist to the ankles, a little full at the hips, tapering at the knee and flaring to the hem.
    skirt(acc, rest, 1.0, 0.07, near ? 10 : 4, sides, (y) => (y > 0.8 ? mix(0.155, 0.192, smooth(1.0, 0.86, y)) : y > 0.5 ? mix(0.192, 0.165, smooth(0.8, 0.52, y)) : mix(0.165, 0.205, smooth(0.5, 0.07, y))), 0.72, REGION.drape, true)
    // The pallu: from the left shoulder across the chest to the right hip, with the tail falling down the back.
    const s3 = BONE.spine_03!, s2 = BONE.spine_02!, s1 = BONE.spine_01!, pv = BONE.pelvis!
    strip(acc, [v(0.1, 1.455, 0.02), v(0.07, 1.36, 0.128), v(-0.02, 1.22, 0.12), v(-0.12, 1.06, 0.1), v(-0.17, 0.96, 0.05)], [0.15, 0.14, 0.14, 0.13, 0.13], [W1(s3), W1(s3), W1(s2), W1(s1), W1(pv)], REGION.drape)
    strip(acc, [v(0.1, 1.455, 0.0), v(0.13, 1.36, -0.1), v(0.13, 1.18, -0.115), v(0.14, 0.98, -0.1), v(0.15, 0.86, -0.085)], [0.15, 0.17, 0.17, 0.17, 0.17], [W1(s3), W1(s3), W1(s2), W1(s1), W1(pv)], REGION.drape)
  } else if (salwar) {
    // The dupatta: a scarf over both shoulders, its two ends hanging down the front.
    const s3 = BONE.spine_03!, s2 = BONE.spine_02!, s1 = BONE.spine_01!
    strip(acc, [v(-0.07, 1.47, 0.04), v(-0.06, 1.36, 0.125), v(-0.07, 1.22, 0.125), v(-0.08, 1.08, 0.115), v(-0.08, 0.98, 0.1)], [0.1, 0.12, 0.13, 0.13, 0.13], [W1(s3), W1(s3), W1(s2), W1(s1), W1(s1)], REGION.drape)
    strip(acc, [v(0.0, 1.47, -0.02), v(0.1, 1.45, -0.06), v(0.15, 1.36, -0.08), v(0.15, 1.2, -0.115), v(0.15, 1.04, -0.105)], [0.1, 0.12, 0.14, 0.15, 0.15], [W1(s3), W1(s3), W1(s3), W1(s2), W1(s1)], REGION.drape)
  } else if (jogger) {
    // A cap's brim and a band: the hair cap's colour is the drape, so a jogger reads as one in a hat or a headband.
    sphere(acc, [0, head[1] + 0.12 * headScale, head[2] + 0.005], 0.07 * headScale, [1.15, 0.12, 1.2], near ? 8 : 5, 2, W1(BONE.Head!), REGION.drape, 0, Math.PI / 2)
  }

  // Build the buffers: position, the skin influences, the region, and smooth normals from the shared vertices.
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
