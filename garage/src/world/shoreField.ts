// The coast's distance field: metres out from the revetment's outer edge — where the foam breaks and where the murky water
// at the stone begins and ends — baked once into one small texture at load, so the water's fragment shader samples a value
// instead of walking the coast's line segment by segment (round 1: 36 segments a fragment, in every water pixel of the
// frame; the paving walked the kerb's line the same way and walked it no more either: see surface.ts).
//
// The field is a box aligned to the coast: a frame with an origin on the shore line and two axes, one along the coast and
// one across it (shoreFieldFrame). It covers the strip the water needs — SHORE_FIELD_LAND metres landward of the shore out
// to SHORE_FIELD_SEA metres seaward — at SHORE_TEXEL metres a texel: about 1066 x 169 texels, 176 KB of R8.
//
// The channel is sqrt-encoded against its range: v = sqrt(clamp(d / DMAX)). That keeps it sharp where it matters (at 1 m the
// step is 2 cm) while an 8-bit channel still resolves the foam's 0..32 m band to about 0.2 m.
import type { Vector2 } from 'three'

/** The seaward range of the shore channel (m): the distance out from the revetment's edge the field resolves. */
export const SHORE_FIELD_MAX = 32
/** How far seaward of the revetment's edge the field reaches (m), and how far landward of it. */
export const SHORE_FIELD_SEA = 30
export const SHORE_FIELD_LAND = 4
/** The texel's size (m): 1024 texels along the stretch's 1470 m, and 152 across its 215 m. */
export const SHORE_TEXEL = 1.45

export type Point2 = readonly [number, number]

/** The field's frame: where the texture's (0, 0) texel corner is in the world, the two unit axes, and the texel size. */
export type ShoreFieldFrame = {
  /** The world point of texel (0, 0)'s corner. */
  origin: [number, number]
  /** The unit vector along the coast (the field's x). */
  along: [number, number]
  /** The unit vector across it (the field's y): the along vector turned a quarter turn. */
  across: [number, number]
  texel: number
  width: number
  height: number
}

export type ShoreField = { data: Uint8Array; frame: ShoreFieldFrame }

/** The frame the coast's lines fit in: their own bounding box in coast coordinates, padded, at SHORE_TEXEL a texel. */
export function shoreFieldFrame(shore: readonly Point2[], kerb: readonly Point2[], texel = SHORE_TEXEL): ShoreFieldFrame {
  const [a, b] = [shore[0]!, shore[shore.length - 1]!]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const along: [number, number] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
  const across: [number, number] = [-along[1], along[0]]
  let [minU, maxU, minV, maxV] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const [x, z] of [...shore, ...kerb]) {
    const uv = toCoast({ origin: [a[0], a[1]], along, across, texel: 1, width: 1, height: 1 }, x, z)
    minU = Math.min(minU, uv[0])
    maxU = Math.max(maxU, uv[0])
    minV = Math.min(minV, uv[1])
    maxV = Math.max(maxV, uv[1])
  }
  // Across: the whole band
  // the shaders ask about — every point within SHORE_FIELD_SEA of the shore or SHORE_FIELD_LAND of the kerb — on BOTH
  // sides of the lines' own box: the coast bends by 160 m in this frame, so a point landward of the shore at one bulge can
  // be further down the across axis than any line's own point.
  // Along: SHORE_FIELD_SEA past each end, so a point 30 m out beyond the coast's own last point is still inside the map.
  minU -= SHORE_FIELD_SEA
  maxU += SHORE_FIELD_SEA
  minV -= SHORE_FIELD_LAND
  maxV += SHORE_FIELD_SEA
  const width = Math.ceil((maxU - minU) / texel)
  const height = Math.ceil((maxV - minV) / texel)
  const origin: [number, number] = [a[0] + along[0] * minU + across[0] * minV, a[1] + along[1] * minU + across[1] * minV]
  return { origin, along, across, texel, width, height }
}

/** A point's (along, across) metres in a frame, from its world x and z. */
function toCoast(frame: ShoreFieldFrame, x: number, z: number): [number, number] {
  const [dx, dz] = [x - frame.origin[0], z - frame.origin[1]]
  return [dx * frame.along[0] + dz * frame.along[1], dx * frame.across[0] + dz * frame.across[1]]
}

/** Metres from a point to a polyline, in plan (the scan the field is baked from, and the one the tests compare it with). */
export function distanceToLine(line: readonly Point2[], x: number, z: number): number {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]!
    const [bx, bz] = line[i + 1]!
    const [dx, dz] = [bx - ax, bz - az]
    const length = Math.hypot(dx, dz)
    if (length === 0) continue
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (length * length)))
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)))
  }
  return best
}

/** The signed distance to a polyline: positive on its right (the sea, for the sea face's lines), negative on its left. The
 *  field keeps the magnitude only (the kerb channel); this is what the bake's own checks read. */
export function signedDistanceToLine(line: readonly Point2[], x: number, z: number): number {
  let best = { distance: Infinity, sign: 1 }
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i]!
    const [bx, bz] = line[i + 1]!
    const [dx, dz] = [bx - ax, bz - az]
    const length = Math.hypot(dx, dz)
    if (length === 0) continue
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (length * length)))
    const [qx, qz] = [ax + dx * t, az + dz * t]
    const distance = Math.hypot(x - qx, z - qz)
    // The right of the segment's direction, (-dz, dx) / length: the sea side of the sea face's lines.
    if (distance < best.distance) best = { distance, sign: Math.sign((x - qx) * (-dz / length) + (z - qz) * (dx / length)) || 1 }
  }
  return best.distance * best.sign
}

/** sqrt-encode one distance into a byte, and decode it again: R's unsigned shore metres, G's signed kerb metres. */
export const encodeShore = (metres: number): number => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, metres / SHORE_FIELD_MAX))))
export const decodeShore = (byte: number): number => (byte / 255) ** 2 * SHORE_FIELD_MAX

/**
 * Bakes the field: one texel of one channel pair a point, the shore distance from the revetment's outer edge and the signed
 * distance from the seaward kerb. `kerb` may be empty (no kerb channel: all zeros, which decodes as a large negative
 * distance, and the paving's strip simply never shows).
 */
export function buildShoreField(shore: readonly Point2[], kerb: readonly Point2[], texel = SHORE_TEXEL): ShoreField {
  const frame = shoreFieldFrame(shore, kerb, texel)
  const data = new Uint8Array(frame.width * frame.height)
  for (let j = 0; j < frame.height; j++) {
    for (let i = 0; i < frame.width; i++) {
      // The texel's centre, in the world.
      const [u, v] = [(i + 0.5) * texel, (j + 0.5) * texel]
      const x = frame.origin[0] + frame.along[0] * u + frame.across[0] * v
      const z = frame.origin[1] + frame.along[1] * u + frame.across[1] * v
      data[j * frame.width + i] = encodeShore(shore.length >= 2 ? distanceToLine(shore, x, z) : 0)
    }
  }
  return { data, frame }
}

/**
 * The field's file on the wire (`public/world/mumbai/shore.bin`, fetched with the area's version): a short header, then
 * one byte a texel. It is baked offline (tools/bake-world.ts) because the scan above is 1 066 x 169 texels against 36
 * segments — 1.5–2.2 s on the main thread, which the loading screen used to pay on every trip (LD1, review item 1). The
 * frame travels with the bytes so the page never recomputes it, and the file is small enough that the header's 36 bytes
 * cost nothing (the whole band is under 0.2 MB raw, about 150 KB gzipped).
 */
export const SHORE_FILE = 'shore.bin'
const SHORE_MAGIC = 0x53484631 // 'SHF1'
const SHORE_HEADER = 4 + 2 + 2 + 4 + 4 * 6 // magic, width, height, texel, origin (2), along (2), across (2)

/** The field as the file it is served as. */
export function encodeShoreField(field: ShoreField): Uint8Array {
  const { data, frame } = field
  const bytes = new Uint8Array(SHORE_HEADER + data.length)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, SHORE_MAGIC, true)
  view.setUint16(4, frame.width, true)
  view.setUint16(6, frame.height, true)
  view.setFloat32(8, frame.texel, true)
  view.setFloat32(12, frame.origin[0], true)
  view.setFloat32(16, frame.origin[1], true)
  view.setFloat32(20, frame.along[0], true)
  view.setFloat32(24, frame.along[1], true)
  view.setFloat32(28, frame.across[0], true)
  view.setFloat32(32, frame.across[1], true)
  bytes.set(data, SHORE_HEADER)
  return bytes
}

/** The field back from its file, checked: a short or foreign file is a clear error rather than a skewed map. */
export function decodeShoreField(bytes: Uint8Array | ArrayBuffer): ShoreField {
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (body.length < SHORE_HEADER) throw new Error(`${SHORE_FILE}: ${body.length} bytes, too short for a shore field`)
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  if (view.getUint32(0, true) !== SHORE_MAGIC) throw new Error(`${SHORE_FILE}: not a shore field (bad magic)`)
  const [width, height, texel] = [view.getUint16(4, true), view.getUint16(6, true), view.getFloat32(8, true)]
  if (body.length !== SHORE_HEADER + width * height) throw new Error(`${SHORE_FILE}: ${width}x${height} texels, but ${body.length - SHORE_HEADER} bytes of field`)
  const frame: ShoreFieldFrame = {
    width,
    height,
    texel,
    origin: [view.getFloat32(12, true), view.getFloat32(16, true)],
    along: [view.getFloat32(20, true), view.getFloat32(24, true)],
    across: [view.getFloat32(28, true), view.getFloat32(32, true)],
  }
  // A copy of the header's own bytes: the DataTexture takes this array, and the response buffer is not ours to keep.
  return { data: body.slice(SHORE_HEADER, SHORE_HEADER + width * height), frame }
}

/** The field's value at a world point, bilinearly (exactly what the shader's one texture fetch gives), with its position
 *  in texels so a test can compare it with the scan the field was baked from. */
export function sampleShoreField(field: ShoreField, x: number, z: number): { shore: number; texel: [number, number] } {
  const { frame } = field
  const [u, v] = toCoast(frame, x, z)
  const [fx, fy] = [u / frame.texel - 0.5, v / frame.texel - 0.5]
  const [i0, j0] = [Math.floor(fx), Math.floor(fy)]
  const [tx, ty] = [fx - i0, fy - j0]
  const at = (i: number, j: number): number => {
    const ci = Math.min(frame.width - 1, Math.max(0, i))
    const cj = Math.min(frame.height - 1, Math.max(0, j))
    return field.data[cj * frame.width + ci]!
  }
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t
  return {
    shore: decodeShore(mix(mix(at(i0, j0), at(i0 + 1, j0), tx), mix(at(i0, j0 + 1), at(i0 + 1, j0 + 1), tx), ty)),
    texel: [i0, j0],
  }
}

/**
 * The GLSL the water's and the paving's fragment shaders share: the field's uniforms, the one fetch, and the two distances.
 * `uFieldReady` is 0 until area.json's lines have been baked into the map (before that, no foam and no kerb strip: the sea
 * is open water, the promenade is plain paving).
 */
export const SHORE_FIELD_GLSL = /* glsl */ `
  uniform sampler2D uFieldMap;
  uniform vec4 uFieldOrigin;   // origin x, z, and the unit vector along the coast (x, z)
  uniform vec2 uFieldTexel;    // metres a texel (x, y)
  uniform vec2 uFieldSize;     // texels (x, y)
  uniform float uFieldReady;   // 0 until the coast's lines are in the map

  /** Metres out from the revetment's outer edge: the field's R channel, sqrt-encoded over SHORE_FIELD_MAX. */
  float shoreDistance(vec2 q) {
    vec2 d = q - uFieldOrigin.xy;
    vec2 uv = vec2(dot(d, uFieldOrigin.zw), dot(d, vec2(-uFieldOrigin.w, uFieldOrigin.z))) / uFieldTexel;
    // uv is in texels; the hardware's bilinear fetch already puts texel i's centre at (i + 0.5) / size: nothing is added.
    float v = texture2D(uFieldMap, uv / uFieldSize).r;
    return v * v * ${SHORE_FIELD_MAX.toFixed(1)};
  }
`

/** The uniform values a material holds: the map and the frame it is read through (shared by the water and the paving). */
export type ShoreFieldUniforms = {
  uFieldMap: { value: unknown }
  uFieldOrigin: { value: Vector2 & { z?: number; w?: number } }
  uFieldTexel: { value: Vector2 }
  uFieldSize: { value: Vector2 }
  uFieldReady: { value: number }
}
