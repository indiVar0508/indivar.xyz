// Builds public/world/people-clips.bin: the promenade crowd's animation clips, quantized for the download (S2). It reads
// Quaternius' Universal Animation Library skeleton (CC0; the source GLB is NOT committed, see tools/data/people/LICENSE.md),
// keeps the 23 body bones the crowd's rig has (fingers dropped), resamples the twelve clips the promenade uses at 30 Hz,
// strips the walkers' root travel (the route already moves them), and writes smallest-three rotations plus pelvis
// translations. `wave` is never read: it is the motion project's own, not CC0.
//
// Usage: npm run build:people
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { NodeIO, type Accessor, type Animation, type Node } from '@gltf-transform/core'
import { packRotation } from '../src/world/runek/people/clips.ts'
import { BONES, CLIPS } from '../src/world/runek/people/rig.ts'

const root = resolve(import.meta.dirname, '..')
/** The source library, read in place: it is CC0 and 868 KB, too big to commit beside a 100 KB generated file. */
const SOURCE = '/home/indivar/github/indivar0508/oss/motion/crates/motion-sdk-render/assets/animations/humanoid-library.glb'
const OUTPUT = join(root, 'public/world/people-clips.bin')
const FPS = 30
const TRANSLATION_SCALE = 8192
const LOOPING = new Set<string>(CLIPS.map((clip) => clip.name))

const io = new NodeIO()
const doc = await io.read(SOURCE)
const library = doc.getRoot()
const byName = new Map(library.listNodes().map((node) => [node.getName(), node]))
const boneNodes = BONES.map((bone) => {
  const node = byName.get(bone.gltf)
  if (!node) throw new Error(`the source has no bone ${bone.gltf}`)
  return node
})

/** A channel sampler evaluated at `t`: LINEAR or STEP between its own keys. */
function sample(animation: Animation, node: Node, path: 'rotation' | 'translation', t: number, out: number[]): boolean {
  const channel = animation.listChannels().find((c) => c.getTargetNode() === node && c.getTargetPath() === path)
  if (!channel) return false
  const sampler = channel.getSampler()
  if (!sampler) return false
  const times = sampler.getInput()
  const values = sampler.getOutput()
  if (!times || !values) return false
  const step = sampler.getInterpolation() === 'STEP'
  const n = times.getCount()
  let i = 0
  while (i + 1 < n && times.getElement(i + 1, [])[0]! <= t) i++
  const t0 = times.getElement(i, [])[0]!
  const t1 = i + 1 < n && !step ? times.getElement(i + 1, [])[0]! : t0
  const k = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0
  const a = values.getElement(i, [])
  if (!channel || k === 0 || t1 <= t0) {
    for (let c = 0; c < a.length; c++) out[c] = a[c]!
    return true
  }
  const b = values.getElement(i + 1, [])
  for (let c = 0; c < a.length; c++) out[c] = a[c]! + (b[c]! - a[c]!) * k
  return true
}

type Packed = {
  name: string
  frames: number
  ground: number
  mask: number
  rot: Int16Array
  rotIndex: Uint8Array
  trans: Int16Array
  transBones: number[]
}

let at = 16 + BONES.length * 28 + BONES.length
const restT: number[] = []
const restR: number[] = []
for (const node of boneNodes) {
  restT.push(...node.getTranslation())
  restR.push(...node.getRotation())
}

const packed: Packed[] = []
for (const { name } of CLIPS) {
  const animation = library.listAnimations().find((a) => a.getName() === name)
  if (!animation) throw new Error(`the source has no clip ${name}`)
  // The clip's duration is its longest channel, so a slow idle keeps all its keys.
  let duration = 0
  for (const channel of animation.listChannels()) {
    const input = channel.getSampler()?.getInput()
    duration = Math.max(duration, input?.getMax([])[0] ?? 0)
  }
  const frames = Math.max(1, Math.round(duration * FPS))
  // The root's travel: the walk advances along +Z; the route moves the figure, so the pose must not also move it.
  const rootIndex = BONES.findIndex((bone) => bone.gltf === 'root')
  const firstRoot = [0, 0, 0]
  const lastRoot = [0, 0, 0]
  const hasRoot = sample(animation, boneNodes[rootIndex]!, 'translation', 0, firstRoot) &&
    sample(animation, boneNodes[rootIndex]!, 'translation', duration, lastRoot)
  const travel = hasRoot ? lastRoot[2]! - firstRoot[2]! : 0
  const ground = frames > 1 ? Math.abs(travel) / (frames / FPS) : 0
  const transBones: number[] = []
  for (let b = 0; b < BONES.length; b++) {
    // The root's travel is removed below; every other animated translation (the pelvis's bob and seated height) is kept.
    if (b === rootIndex) continue
    if (animation.listChannels().some((c) => c.getTargetNode() === boneNodes[b] && c.getTargetPath() === 'translation')) transBones.push(b)
  }
  const mask = transBones.reduce((bits, b) => bits | (1 << b), 0)
  const rot = new Int16Array(frames * BONES.length * 3)
  const rotIndex = new Uint8Array(frames * BONES.length)
  const trans = new Int16Array(frames * transBones.length * 3)
  const q: number[] = [0, 0, 0, 1]
  const t: number[] = [0, 0, 0]
  for (let f = 0; f < frames; f++) {
    const time = (f / FPS) % (duration || 1)
    for (let b = 0; b < BONES.length; b++) {
      if (sample(animation, boneNodes[b]!, 'rotation', time, q)) {
        const length = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1
        for (let i = 0; i < 4; i++) q[i] = q[i]! / length
      } else {
        q.splice(0, 4, ...restR.slice(b * 4, b * 4 + 4))
      }
      rotIndex[f * BONES.length + b] = packRotation(q, rot, (f * BONES.length + b) * 3)
    }
    for (let k = 0; k < transBones.length; k++) {
      const b = transBones[k]!
      if (!sample(animation, boneNodes[b]!, 'translation', time, t)) t.splice(0, 3, ...restT.slice(b * 3, b * 3 + 3))
      const base = (f * transBones.length + k) * 3
      trans[base] = Math.round(t[0]! * TRANSLATION_SCALE)
      trans[base + 1] = Math.round(t[1]! * TRANSLATION_SCALE)
      trans[base + 2] = Math.round(t[2]! * TRANSLATION_SCALE)
    }
  }
  packed.push({ name, frames, ground, mask, rot, rotIndex, trans, transBones })
  at += 1 + Buffer.byteLength(name) + 2 + 4 + 4 + 1 + rot.byteLength + rotIndex.byteLength + trans.byteLength
}

const size = at
const out = Buffer.alloc(size)
out.writeUInt32LE(0x31504c50, 0)
out.writeUInt16LE(1, 4)
out.writeUInt16LE(BONES.length, 6)
out.writeUInt16LE(packed.length, 8)
out.writeUInt16LE(FPS, 10)
out.writeUInt32LE(0, 12)
let offset = 16
for (let b = 0; b < BONES.length; b++) {
  for (let k = 0; k < 3; k++) { out.writeFloatLE(restT[b * 3 + k]!, offset); offset += 4 }
  for (let k = 0; k < 4; k++) { out.writeFloatLE(restR[b * 4 + k]!, offset); offset += 4 }
}
for (const bone of BONES) { out.writeUInt8(bone.parent < 0 ? 0xff : bone.parent, offset); offset++ }
for (const clip of packed) {
  const name = Buffer.from(clip.name)
  out.writeUInt8(name.length, offset); offset += 1
  name.copy(out, offset); offset += name.length
  out.writeUInt16LE(clip.frames, offset); offset += 2
  out.writeFloatLE(clip.ground, offset); offset += 4
  out.writeUInt32LE(clip.mask, offset); offset += 4
  out.writeUInt8(LOOPING.has(clip.name) ? 1 : 0, offset); offset += 1
  for (const value of clip.rot) { out.writeInt16LE(value, offset); offset += 2 }
  for (const value of clip.rotIndex) { out.writeUInt8(value, offset); offset += 1 }
  for (const value of clip.trans) { out.writeInt16LE(value, offset); offset += 2 }
}
if (offset !== size) throw new Error(`wrote ${offset} bytes, planned ${size}`)
writeFileSync(OUTPUT, out)
const frames = packed.reduce((sum, clip) => sum + clip.frames, 0)
console.log(`people-clips.bin: ${size} bytes (${(size / 1024).toFixed(1)} KB), ${packed.length} clips, ${frames} frames, ${BONES.length} bones`)
for (const clip of packed) console.log(`  ${clip.name.padEnd(18)} ${clip.frames} frames, ground ${clip.ground.toFixed(2)} m/s`)
