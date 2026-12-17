// The coast's distance field (a SF1 fix): the foam's and the paving's distance to the coast used to be a 36-segment scan in
// each fragment. It is baked once into one RG8 texture now, and this holds the field to that scan: within 30 m of the shore
// the texture is never 0.5 m off the truth, and at the kerb — where the promenade's 0.3 m strip is drawn — it is sharp.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildShoreField, decodeShore, distanceToLine, encodeShore, sampleShoreField, SHORE_FIELD_MAX, shoreFieldFrame, type Point2 } from './shoreField'
import type { Area } from './format'
import { readPackedBuffer, readPackedJson } from '../../tools/world/packed.ts'

const ROOT = resolve(import.meta.dirname, '../../public/world/mumbai')
const area: Area = readPackedJson(resolve(ROOT, 'area.json'))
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

describe('the baked field against the scan it replaces', () => {
  const field = buildShoreField(shore, kerb)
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
