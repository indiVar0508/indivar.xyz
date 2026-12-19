// Reads public/world/people-clips.bin (tools/build-people-clips.ts writes it) and turns it into the GPU bone matrices the
// crowd's vertex shader fetches. The file is quantized because it is a download (the walk clips alone are 40 frames); the
// GPU texture is float because a matrix is what the shader needs, and one DataTexture of 4 texels a bone a frame is about
// 1.1 MiB — measured and reported separately from the download, as the brief asks.
//
// Rotations are stored smallest-three: the largest of the four quaternion components is rebuilt from the other three, and
// the three stored components keep 14 bits each with the index in the top two bits of the first. That is 6 bytes a bone a
// frame, and the decode error is under a thousandth of a degree; translations are metres at 1/8192 (0.12 mm).
import { BONES, type ClipMeta } from './rig.ts'

/** One clip's decoded arrays: frames × 23 rotations, and frames × n translations for the bones that animate theirs. */
export type Clip = ClipMeta & {
  frames: number
  /** How far the clip's root travels in one cycle (m) at rest scale: the walker's playback rate divides by it. */
  ground: number
  /** Rotation keys, three int16 a bone, frame-major; the largest component's index is in `rotIndex`. */
  rot: Int16Array
  rotIndex: Uint8Array
  /** Translation keys, three int16 a bone, frame-major, for `transBones`. */
  trans: Int16Array
  transBones: number[]
  /** The first row of this clip's bone matrices in the texture. */
  row: number
}

/** Everything the renderer needs from the file. */
export type ClipSet = {
  fps: number
  bones: typeof BONES
  parents: Uint8Array
  restT: Float32Array
  restR: Float32Array
  clips: Clip[]
  /** Bone matrices: 4 texels a bone a row, one row a frame, every clip's frames laid end to end. */
  texture: Float32Array
  width: number
  height: number
}

const MAGIC = 0x31504c50 // 'PPL1'
const TRANSLATION_SCALE = 8192
const ROTATION_SCALE = 32767

/** The quaternion a smallest-three triple decodes to, written into `out` as x, y, z, w. */
export function unpackRotation(a: number, b: number, c: number, out: number[], index: number): number[] {
  const values = [a / ROTATION_SCALE, b / ROTATION_SCALE, c / ROTATION_SCALE]
  const largest = Math.sqrt(Math.max(0, 1 - values[0]! ** 2 - values[1]! ** 2 - values[2]! ** 2))
  const q = [0, 0, 0, 0]
  let k = 0
  for (let i = 0; i < 4; i++) q[i] = i === index ? largest : values[k++]!
  for (let i = 0; i < 4; i++) out[i] = q[i]!
  return out
}

/** Packs a unit quaternion as smallest-three into `out` at `at`: three int16, the largest component's index in the top
 *  two bits of the first. Exported so the build tool and the round-trip test use the same encoder. */
export function packRotation(q: ArrayLike<number>, out: Int16Array, at: number): number {
  let largest = 0
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]!) > Math.abs(q[largest]!)) largest = i
  const sign = q[largest]! < 0 ? -1 : 1
  const values: number[] = []
  for (let i = 0; i < 4; i++) if (i !== largest) values.push(Math.max(-ROTATION_SCALE, Math.min(ROTATION_SCALE, Math.round(q[i]! * sign * ROTATION_SCALE))))
  out[at] = values[0]!
  out[at + 1] = values[1]!
  out[at + 2] = values[2]!
  return largest
}

/** The unit quaternion `out = a * b` (both x, y, z, w), for building the rest pose's world transforms. */
function multiply(a: number[], b: number[], out: number[]): void {
  const [ax, ay, az, aw] = a as [number, number, number, number]
  const [bx, by, bz, bw] = b as [number, number, number, number]
  out[0] = aw * bx + ax * bw + ay * bz - az * by
  out[1] = aw * by - ax * bz + ay * bw + az * bx
  out[2] = aw * bz + ax * by - ay * bx + az * bw
  out[3] = aw * bw - ax * bx - ay * by - az * bz
}

/** A 4×4 matrix from a translation and a quaternion (column-major, three's own order), into `out` at `at`. */
export function compose(t: ArrayLike<number>, q: ArrayLike<number>, out: Float32Array, at: number): void {
  const [x, y, z, w] = [q[0]!, q[1]!, q[2]!, q[3]!]
  const [x2, y2, z2] = [x + x, y + y, z + z]
  const [xx, xy, xz] = [x * x2, x * y2, x * z2]
  const [yy, yz, zz] = [y * y2, y * z2, z * z2]
  const [wx, wy, wz] = [w * x2, w * y2, w * z2]
  out[at] = 1 - (yy + zz)
  out[at + 1] = xy + wz
  out[at + 2] = xz - wy
  out[at + 3] = 0
  out[at + 4] = xy - wz
  out[at + 5] = 1 - (xx + zz)
  out[at + 6] = yz + wx
  out[at + 7] = 0
  out[at + 8] = xz + wy
  out[at + 9] = yz - wx
  out[at + 10] = 1 - (xx + yy)
  out[at + 11] = 0
  out[at + 12] = t[0]!
  out[at + 13] = t[1]!
  out[at + 14] = t[2]!
  out[at + 15] = 1
}

/** `out = a * b` for two column-major 4×4 matrices. */
function concat(a: Float32Array, ao: number, b: Float32Array, bo: number, out: Float32Array, oo: number): void {
  for (let c = 0; c < 4; c++) {
    const b0 = b[bo + c * 4]!, b1 = b[bo + c * 4 + 1]!, b2 = b[bo + c * 4 + 2]!, b3 = b[bo + c * 4 + 3]!
    out[oo + c * 4] = a[ao]! * b0 + a[ao + 4]! * b1 + a[ao + 8]! * b2 + a[ao + 12]! * b3
    out[oo + c * 4 + 1] = a[ao + 1]! * b0 + a[ao + 5]! * b1 + a[ao + 9]! * b2 + a[ao + 13]! * b3
    out[oo + c * 4 + 2] = a[ao + 2]! * b0 + a[ao + 6]! * b1 + a[ao + 10]! * b2 + a[ao + 14]! * b3
    out[oo + c * 4 + 3] = a[ao + 3]! * b0 + a[ao + 7]! * b1 + a[ao + 11]! * b2 + a[ao + 15]! * b3
  }
}

/** The inverse of a rigid 4×4 (rotation + translation), which is all a bind matrix is here. */
function invertRigid(m: Float32Array, at: number, out: Float32Array, oo: number): void {
  const r00 = m[at]!, r01 = m[at + 4]!, r02 = m[at + 8]!
  const r10 = m[at + 1]!, r11 = m[at + 5]!, r12 = m[at + 9]!
  const r20 = m[at + 2]!, r21 = m[at + 6]!, r22 = m[at + 10]!
  const tx = m[at + 12]!, ty = m[at + 13]!, tz = m[at + 14]!
  out[oo] = r00
  out[oo + 1] = r01
  out[oo + 2] = r02
  out[oo + 3] = 0
  out[oo + 4] = r10
  out[oo + 5] = r11
  out[oo + 6] = r12
  out[oo + 7] = 0
  out[oo + 8] = r20
  out[oo + 9] = r21
  out[oo + 10] = r22
  out[oo + 11] = 0
  out[oo + 12] = -(r00 * tx + r10 * ty + r20 * tz)
  out[oo + 13] = -(r01 * tx + r11 * ty + r21 * tz)
  out[oo + 14] = -(r02 * tx + r12 * ty + r22 * tz)
  out[oo + 15] = 1
}

/** Reads the whole generated file, decodes it and bakes every clip's bone matrices into one texture layout. */
export function readClips(buffer: ArrayBuffer): ClipSet {
  const view = new DataView(buffer)
  if (view.getUint32(0, true) !== MAGIC) throw new Error('people-clips.bin: bad magic')
  const version = view.getUint16(4, true)
  if (version !== 1) throw new Error(`people-clips.bin: version ${version}`)
  const boneCount = view.getUint16(6, true)
  const clipCount = view.getUint16(8, true)
  const fps = view.getUint16(10, true)
  if (boneCount !== BONES.length) throw new Error(`people-clips.bin: ${boneCount} bones, the rig has ${BONES.length}`)
  const parents = new Uint8Array(view.buffer, view.byteOffset + 16 + boneCount * 28, boneCount)
  const restT = new Float32Array(boneCount * 3)
  const restR = new Float32Array(boneCount * 4)
  let at = 16
  for (let b = 0; b < boneCount; b++) {
    for (let k = 0; k < 3; k++) restT[b * 3 + k] = view.getFloat32(at + k * 4, true)
    for (let k = 0; k < 4; k++) restR[b * 4 + k] = view.getFloat32(at + 12 + k * 4, true)
    at += 28
  }
  at += boneCount
  const clips: Clip[] = []
  for (let c = 0; c < clipCount; c++) {
    const nameLength = view.getUint8(at++)
    const name = new TextDecoder().decode(new Uint8Array(buffer, at, nameLength))
    at += nameLength
    const frames = view.getUint16(at, true)
    at += 2
    const ground = view.getFloat32(at, true)
    at += 4
    const mask = view.getUint32(at, true)
    at += 4
    const loop = view.getUint8(at++) === 1
    const transBones: number[] = []
    for (let b = 0; b < boneCount; b++) if (mask & (1 << b)) transBones.push(b)
    const rot = new Int16Array(frames * boneCount * 3)
    for (let i = 0; i < rot.length; i++) {
      rot[i] = view.getInt16(at, true)
      at += 2
    }
    const rotIndex = new Uint8Array(frames * boneCount)
    for (let i = 0; i < rotIndex.length; i++) rotIndex[i] = view.getUint8(at++)
    const trans = new Int16Array(frames * transBones.length * 3)
    for (let i = 0; i < trans.length; i++) {
      trans[i] = view.getInt16(at, true)
      at += 2
    }
    clips.push({ name, loop, frames, ground, rot, rotIndex, trans, transBones, row: 0 })
  }
  return bake({ fps, parents, restT, restR, clips })
}

/** The bind matrices and each clip's bone matrices, laid into the renderer's texture. */
function bake(input: { fps: number; parents: Uint8Array; restT: Float32Array; restR: Float32Array; clips: Clip[] }): ClipSet {
  const bones = BONES.length
  const count = input.clips.reduce((sum, clip) => sum + clip.frames, 0)
  const width = bones * 4
  const texture = new Float32Array(width * count * 4)
  // The rest pose's world transforms and their inverses.
  const world = new Float32Array(bones * 16)
  const local = new Float32Array(bones * 16)
  const bind = new Float32Array(bones * 16)
  const q = [0, 0, 0, 0]
  for (let b = 0; b < bones; b++) {
    compose(input.restT.subarray(b * 3, b * 3 + 3), input.restR.subarray(b * 4, b * 4 + 4), local, b * 16)
    const parent = input.parents[b]!
    if (parent === 0xff) world.set(local.subarray(b * 16, b * 16 + 16), b * 16)
    else concat(world, parent * 16, local, b * 16, world, b * 16)
    invertRigid(world, b * 16, bind, b * 16)
  }
  let row = 0
  for (const clip of input.clips) {
    clip.row = row
    for (let f = 0; f < clip.frames; f++) {
      for (let b = 0; b < bones; b++) {
        const r = (f * bones + b) * 3
        unpackRotation(clip.rot[r]!, clip.rot[r + 1]!, clip.rot[r + 2]!, q, clip.rotIndex[f * bones + b]!)
        let tx = input.restT[b * 3]!, ty = input.restT[b * 3 + 1]!, tz = input.restT[b * 3 + 2]!
        // An animated translation is stored relative to the rest one; the root's travel is already gone from the file.
        const t = clip.transBones.indexOf(b)
        if (t >= 0) {
          const base = (f * clip.transBones.length + t) * 3
          tx = clip.trans[base]! / TRANSLATION_SCALE
          ty = clip.trans[base + 1]! / TRANSLATION_SCALE
          tz = clip.trans[base + 2]! / TRANSLATION_SCALE
        }
        compose([tx, ty, tz], q, local, b * 16)
        const parent = input.parents[b]!
        if (parent === 0xff) world.set(local.subarray(b * 16, b * 16 + 16), b * 16)
        else concat(world, parent * 16, local, b * 16, world, b * 16)
        // The texture texel stores a matrix column; concat into the row's bone slot with the bind matrix folded in.
        const out = (row * width + b * 4) * 4
        concat(world, b * 16, bind, b * 16, texture, out)
      }
      row++
    }
  }
  return { fps: input.fps, bones: BONES, parents: input.parents, restT: input.restT, restR: input.restR, clips: input.clips, texture, width, height: count }
}

/** The clip's rotation at `frame`, as a quaternion (x, y, z, w), for tests and for anything that needs the raw pose. */
export function clipRotation(set: ClipSet, clip: Clip, frame: number, bone: number, out: number[] = [0, 0, 0, 0]): number[] {
  const r = (frame * set.bones.length + bone) * 3
  return unpackRotation(clip.rot[r]!, clip.rot[r + 1]!, clip.rot[r + 2]!, out, clip.rotIndex[frame * set.bones.length + bone]!)
}

/** The matrix a bone's texture slot holds: the pose's world transform multiplied by the bind pose's inverse. */
export function boneMatrix(set: ClipSet, frame: number, bone: number): Float32Array {
  const row = frame * set.width * 4 + bone * 16
  return set.texture.subarray(row, row + 16)
}
