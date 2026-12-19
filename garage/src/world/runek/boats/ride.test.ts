// A boat's ride on the swell (M4 S7): the heights it is seated on are the ocean's own (swell.ts `displacedAt`, at the
// ocean's time), the heave follows a crest and a trough, a boat on flat water is level, and a hull stays within a few
// centimetres of the surface over a whole swell period — never in the air, never buried.
import { describe, expect, it } from 'vitest'
import { displacedAt, frequency, SWELL, SWELL_AMPLITUDE } from '../swell'
import { ride, surfaceHeight, swing } from './ride'

describe('the surface a boat is seated on', () => {
  it('is the height the displaced surface has over that world point', () => {
    for (let k = 0; k < 40; k++) {
      const [x, z, t] = [100 + k * 7.3, -50 + k * 3.1, k * 1.7]
      const h = surfaceHeight(x, z, t, Infinity)
      // Find the surface point that lands on (x, z) by brute force on a fine search and compare its height.
      let best = Infinity
      let bestH = 0
      for (let dx = -0.1; dx <= 0.1; dx += 0.005) {
        for (let dz = -0.1; dz <= 0.1; dz += 0.005) {
          const d = displacedAt([x + dx, z + dz], t)
          const miss = Math.hypot(d[0] - x, d[2] - z)
          if (miss < best) {
            best = miss
            bestH = d[1]
          }
        }
      }
      expect(Math.abs(h - bestH), `point ${k}`).toBeLessThan(0.004)
    }
  })

  it("never goes past the swell's own amplitude", () => {
    for (let k = 0; k < 500; k++) expect(Math.abs(surfaceHeight(k * 3.7, k * 1.3, k * 0.9, Infinity))).toBeLessThanOrEqual(SWELL_AMPLITUDE + 1e-9)
  })

  it('fades with distance as the ocean vertices do: nothing at the far edge of the longest wave', () => {
    expect(Math.abs(surfaceHeight(10, 10, 3, 5000))).toBeLessThan(1e-6)
    expect(Math.abs(surfaceHeight(10, 10, 3, 5))).toBeGreaterThan(0)
  })
})

describe('the boat on the swell', () => {
  const length = 9
  const beam = 2.7
  it('is level on flat water', () => {
    const r = ride(50, 50, 0.3, length * 0.7, beam * 0.8, 3, 5000)
    expect(r.heave).toBeCloseTo(0, 9)
    expect(r.pitch).toBeCloseTo(0, 9)
    expect(r.roll).toBeCloseTo(0, 9)
  })
  it('rises on a crest and falls in a trough over one period of the long swell', () => {
    const period = (2 * Math.PI) / frequency(SWELL[0]!.length)
    let [lo, hi] = [Infinity, -Infinity]
    for (let k = 0; k < 200; k++) {
      const r = ride(120, 40, -1.6, length * 0.7, beam * 0.8, (k / 200) * period, 20)
      lo = Math.min(lo, r.heave)
      hi = Math.max(hi, r.heave)
    }
    // A hull rides the swell with a good share of its amplitude, and never more than the total.
    expect(hi - lo).toBeGreaterThan(SWELL[0]!.amplitude * 1.2)
    expect(hi).toBeLessThanOrEqual(SWELL_AMPLITUDE)
    expect(lo).toBeGreaterThanOrEqual(-SWELL_AMPLITUDE)
  })
  it('pitches and rolls a few degrees at most, and the right way', () => {
    let worst = 0
    for (let k = 0; k < 600; k++) {
      const r = ride(200 + k, 30 - k * 0.5, 2 + k * 0.01, length * 0.7, beam * 0.8, k * 0.4, 30)
      worst = Math.max(worst, Math.abs(r.pitch), Math.abs(r.roll))
      // A raised bow has a negative pitch (three's rotation about x lowers +z for a positive angle).
      const [bow, stern, plus, minus] = r.samples
      if (bow - stern > 0.02) expect(r.pitch).toBeLessThan(0)
      if (plus - minus > 0.02) expect(r.roll).toBeGreaterThan(0)
    }
    expect(worst).toBeLessThan((10 * Math.PI) / 180)
    expect(worst).toBeGreaterThan((0.5 * Math.PI) / 180)
  })
  it('keeps the waterline within 12 cm of the water at the bow, stern and sides, for a whole minute', () => {
    // The boat's waterline plane through its centre, tilted by pitch and roll; the surface under each end must be within
    // a few centimetres of that plane, or the hull would float or sink visibly there.
    let worst = 0
    for (let boat = 0; boat < 12; boat++) {
      const [x, z, yaw] = [150 + boat * 41, -300 + boat * 29, boat * 0.7]
      for (let k = 0; k < 600; k++) {
        const t = k * 0.1
        const r = ride(x, z, yaw, length * 0.7, beam * 0.8, t, 60)
        const [bow, stern, plus, minus] = r.samples
        const half = (length * 0.7) / 2
        const planeBow = r.heave + Math.tan(-r.pitch) * half
        const planeStern = r.heave - Math.tan(-r.pitch) * half
        const planePlus = r.heave + Math.tan(r.roll) * ((beam * 0.8) / 2)
        const planeMinus = r.heave - Math.tan(r.roll) * ((beam * 0.8) / 2)
        worst = Math.max(worst, Math.abs(bow - planeBow), Math.abs(stern - planeStern), Math.abs(plus - planePlus), Math.abs(minus - planeMinus))
      }
    }
    console.log('worst waterline miss (m)', worst.toFixed(3))
    expect(worst).toBeLessThan(0.12)
  })
})

describe('the swing on the mooring', () => {
  it('stays within a few degrees of the boat heading and is not the same for every boat', () => {
    let worst = 0
    for (let k = 0; k < 2000; k++) worst = Math.max(worst, Math.abs(swing(k * 0.5, 1.2, 30)))
    expect(worst).toBeLessThan((11 * Math.PI) / 180)
    expect(worst).toBeGreaterThan((4 * Math.PI) / 180)
    expect(swing(100, 0.3, 30)).not.toBeCloseTo(swing(100, 2.1, 30), 3)
  })
})
