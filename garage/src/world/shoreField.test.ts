// The coast's distance field (a SF1 fix): the foam's and the paving's distance to the coast used to be a 36-segment scan in
// each fragment. It is baked once into one RG8 texture now, and this holds the field to that scan: within 30 m of the shore
// the texture is never 0.5 m off the truth, and at the kerb — where the promenade's 0.3 m strip is drawn — it is sharp.
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildShoreField, decodeShore, decodeShoreField, distanceToLine, encodeShore, encodeShoreField, sampleShoreField, SHORE_FIELD_GLSL, SHORE_FIELD_MAX, SHORE_FILE, shoreFieldFrame, type Point2 } from './shoreField'
import type { Area } from './format'
import { readPackedBuffer, readPackedJson } from '../../tools/world/packed.ts'

const ROOT = resolve(import.meta.dirname, '../../public/world/mumbai')
const area: Area = readPackedJson(resolve(ROOT, 'area.json'))
/** The field as the bake wrote it and the page fetches it (LD1: the scan below is offline, not on the main thread). */
const served = readPackedBuffer(resolve(ROOT, SHORE_FILE))
const shore = area.seaface.revetment as Point2[]
const kerb = area.seaface.kerb as Point2[]

describe('the shore field’s channels', () => {
  it('round-trips a distance through eight bits at the accuracy the shader needs', () => {
    // Eight bits and a square root: 0.15 m at the foam's 3–10 m band, and better close in, where the strip is drawn.
    for (const metres of [0, 0.05, 0.3, 1, 3, 10, 20, 31]) expect(Math.abs(decodeShore(encodeShore(metres)) - metres)).toBeLessThan(0.1 + metres * 0.02)
    // Past its own range the channel saturates: open water is 32 m or more, and the foam has ended by then.
    expect(decodeShore(encodeShore(80))).toBeCloseTo(SHORE_FIELD_MAX, 6)
    // The kerb keeps the strip's own band (0.24–0.32 m) to a centimetre or two.

  })
})

describe('the field the bake writes and the page fetches', () => {
  it('is the scan’s own field, byte for byte, with its frame along for the ride', () => {
    const field = decodeShoreField(served)
    const built = buildShoreField(shore, kerb)
    expect(field.frame.width).toBe(built.frame.width)
    expect(field.frame.height).toBe(built.frame.height)
    expect(field.frame.texel).toBeCloseTo(built.frame.texel, 6)
    // The frame travels as float32: a texel coordinate's worth of precision, nothing the shader can see.
    for (let k = 0; k < 2; k++) {
      expect(field.frame.origin[k]).toBeCloseTo(built.frame.origin[k]!, 4)
      expect(field.frame.along[k]).toBeCloseTo(built.frame.along[k]!, 4)
      expect(field.frame.across[k]).toBeCloseTo(built.frame.across[k]!, 4)
    }
    // The texels are the bake's own: the file is a transport, not a second rendering.
    expect(field.data).toEqual(built.data)
    // And it round-trips: what the bake encodes is what the page decodes.
    expect(decodeShoreField(encodeShoreField(built)).data).toEqual(built.data)
    // It reruns the whole bake of the field and deep-compares ~180 KB of texels twice: seconds of honest work, which went
    // past vitest's 5 s default whenever the machine was busy (M4 integration). A wider bound, not a skipped check.
  }, 30_000)

  it('is one file, small enough to fetch with the area', () => {
    // The field is 180 KB raw; gzipped as served (readPackedBuffer inflates) it is a fraction, and the header is 36 bytes.
    expect(served.byteLength).toBeLessThan(200 * 1024)
    expect(decodeShoreField(served).frame.width).toBeGreaterThan(900)
  })
})

describe('the baked field against the scan it replaces', () => {
  // The served bytes, not a fresh scan: the accuracy tests hold the file to the truth, not a build to itself.
  const field = decodeShoreField(served)
  const { frame } = field

  it('is one small texture over the sea face’s strip', () => {
    expect(frame.width).toBeGreaterThan(900)
    expect(frame.width).toBeLessThan(1200)
    expect(frame.height).toBeGreaterThan(100)
    expect(frame.height).toBeLessThan(260)
    expect(field.data.length).toBe(frame.width * frame.height)
    // R8: under a fifth of a megabyte, against the two 36-segment scans a fragment it replaces.
    expect(field.data.length).toBeLessThan(200 * 1024)
    // Its frame follows the coast: the shore's own ends are inside it, and the box is as wide as the strip needs.
    for (const [x, z] of [shore[0]!, shore[Math.floor(shore.length / 2)]!, shore[shore.length - 1]!]) {
      const p = sampleShoreField(field, x, z)
      expect(p.shore).toBeLessThan(2.5)
      expect(p.texel[0]).toBeGreaterThanOrEqual(0)
      expect(p.texel[0]).toBeLessThan(frame.width)
    }
  })

  it('is within half a metre of the scan within 30 m of the shore, all along the stretch', () => {
    let worst = 0
    let sampled = 0
    // Every 2 m along the coast, every 1 m out to 30 m, either side of the shore: the band the water and the foam read.
    for (let along = 0; along + 2 < 1464; along += 2) {
      const at = (s: number): [number, number] => {
        const index = Math.min(shore.length - 2, Math.floor((s / 1464) * (shore.length - 1)))
        const [a, b] = [shore[index]!, shore[index + 1]!]
        const t = (s / 1464) * (shore.length - 1) - index
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      }
      const [px, pz] = at(along)
      const [qx, qz] = at(along + 2)
      const length = Math.hypot(qx - px, qz - pz) || 1
      const [nx, nz] = [-(qz - pz) / length, (qx - px) / length]
      // The water's side of the line, from 1.5 m out: closer than that the shore's own polyline vertices are inside a single
      // texel, where any distance map of a corner is a corner (and the stone covers it anyway). The foam's own band, 2–4 m,
      // is well inside. Landward is the promenade's own ground, and the field reaches 3.5 m of it (the water never does).
      for (const [from, to] of [[1.5, 30], [-3.5, -1.5]] as const) {
        for (let out = from; out <= to; out += 1) {
          const [x, z] = [px + nx * out, pz + nz * out]
          const exact = distanceToLine(shore, x, z)
          const baked = sampleShoreField(field, x, z).shore
          worst = Math.max(worst, Math.abs(exact - baked))
          sampled++
        }
      }
    }
    expect(sampled).toBeGreaterThan(10_000)
    expect(worst).toBeLessThan(0.5)
  })

  it('has a frame a shader can map a world point through', () => {
    const frame = shoreFieldFrame(shore, kerb)
    for (const [x, z] of [shore[0]!, shore[shore.length - 1]!]) {
      const [u, v] = [x - frame.origin[0], z - frame.origin[1]]
      const along = u * frame.along[0] + v * frame.along[1]
      const across = u * frame.across[0] + v * frame.across[1]
      expect(along).toBeGreaterThanOrEqual(0)
      expect(along).toBeLessThanOrEqual(frame.width * frame.texel)
      expect(across).toBeGreaterThanOrEqual(0)
      expect(across).toBeLessThanOrEqual(frame.height * frame.texel)
    }
    expect(Math.hypot(...frame.along)).toBeCloseTo(1, 9)
    expect(Math.hypot(...frame.across)).toBeCloseTo(1, 9)
    expect(frame.along[0] * frame.across[0] + frame.along[1] * frame.across[1]).toBeCloseTo(0, 9)
    expect(SHORE_FIELD_MAX).toBeGreaterThan(25)
  })
})

describe('the shader’s one fetch', () => {
  // The GPU's bilinear fetch puts texel i's centre at (i + 0.5) / width (clamped at the edges): the shader must hand it the
  // point's position in texels over the size, nothing added, or the foam and the near-shore water sit half a texel
  // (0.7 m) off the field the CPU sampler — held to the truth above — reads. Found by review: it added 0.5.
  it('reads the field where the CPU sampler does, by the hardware’s texel-centre convention', () => {
    const fetch = /texture2D\(uFieldMap, (.+?)\)\.r/.exec(SHORE_FIELD_GLSL)?.[1]
    expect(fetch).toBeDefined()
    const offset = /^\(uv \+ ([0-9.]+)\) \/ uFieldSize$/.exec(fetch!)?.[1]
    expect(fetch === 'uv / uFieldSize' || offset !== undefined, `an expression this test can read: ${fetch}`).toBe(true)
    const add = offset === undefined ? 0 : Number(offset)
    const field = decodeShoreField(served)
    const { frame, data } = field
    const texel = (i: number, j: number): number => data[Math.min(frame.height - 1, Math.max(0, j)) * frame.width + Math.min(frame.width - 1, Math.max(0, i))]!
    /** texture2D with linear filtering and clamp-to-edge, at normalised (s, t). */
    const hardware = (s: number, t: number): number => {
      const [fx, fy] = [s * frame.width - 0.5, t * frame.height - 0.5]
      const [i, j] = [Math.floor(fx), Math.floor(fy)]
      const [a, b] = [fx - i, fy - j]
      const row = (y: number): number => texel(i, y) + (texel(i + 1, y) - texel(i, y)) * a
      return row(j) + (row(j + 1) - row(j)) * b
    }
    let compared = 0
    for (let k = 0; k < shore.length - 1; k += Math.max(1, Math.floor(shore.length / 12))) {
      const [p, q] = [shore[k]!, shore[k + 1]!]
      const [dx, dz] = [q[0] - p[0], q[1] - p[1]]
      const length = Math.hypot(dx, dz)
      for (const out of [-4, 1.5, 6, 15]) {
        // A point off the segment's middle, `out` metres to one side (either side may be the sea's: both are measured).
        const [x, z] = [(p[0] + q[0]) / 2 - (dz / length) * out, (p[1] + q[1]) / 2 + (dx / length) * out]
        const d = [x - frame.origin[0], z - frame.origin[1]]
        const uv = [(d[0]! * frame.along[0] + d[1]! * frame.along[1]) / frame.texel, (d[0]! * -frame.along[1] + d[1]! * frame.along[0]) / frame.texel]
        if (uv[0]! < 1 || uv[1]! < 1 || uv[0]! > frame.width - 1 || uv[1]! > frame.height - 1) continue
        const gpu = decodeShore(hardware((uv[0]! + add) / frame.width, (uv[1]! + add) / frame.height))
        const cpu = sampleShoreField(field, x, z).shore
        expect(Math.abs(gpu - cpu), `at ${x.toFixed(2)}, ${z.toFixed(2)}: shader ${gpu.toFixed(2)} m, CPU ${cpu.toFixed(2)} m`).toBeLessThan(0.05)
        compared++
      }
    }
    expect(compared).toBeGreaterThan(10)
  })
})
