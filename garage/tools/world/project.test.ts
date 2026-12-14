import { describe, expect, it } from 'vitest'
import { AREA, projection } from './project.ts'

const corners: [number, number][] = [
  [AREA.south, AREA.west],
  [AREA.south, AREA.east],
  [AREA.north, AREA.west],
  [AREA.north, AREA.east],
]

// Geodesic distance on the WGS84 ellipsoid (Vincenty's inverse formula). A sphere, geodesic included,
// is off by metres here because the meridian and parallel radii of curvature differ.
function geodesic(a: [number, number], b: [number, number]): number {
  const A = 6378137
  const f = 1 / 298.257223563
  const B = A * (1 - f)
  const rad = Math.PI / 180
  const U1 = Math.atan((1 - f) * Math.tan(a[0] * rad))
  const U2 = Math.atan((1 - f) * Math.tan(b[0] * rad))
  const L = (b[1] - a[1]) * rad
  let lambda = L
  let sinSigma = 0, cosSigma = 0, sigma = 0, cos2Alpha = 0, cos2SigmaM = 0
  for (let i = 0; i < 100; i++) {
    sinSigma = Math.hypot(Math.cos(U2) * Math.sin(lambda), Math.cos(U1) * Math.sin(U2) - Math.sin(U1) * Math.cos(U2) * Math.cos(lambda))
    cosSigma = Math.sin(U1) * Math.sin(U2) + Math.cos(U1) * Math.cos(U2) * Math.cos(lambda)
    sigma = Math.atan2(sinSigma, cosSigma)
    const sinAlpha = (Math.cos(U1) * Math.cos(U2) * Math.sin(lambda)) / sinSigma
    cos2Alpha = 1 - sinAlpha * sinAlpha
    cos2SigmaM = cos2Alpha === 0 ? 0 : cosSigma - (2 * Math.sin(U1) * Math.sin(U2)) / cos2Alpha
    const C = (f / 16) * cos2Alpha * (4 + f * (4 - 3 * cos2Alpha))
    const next = L + (1 - C) * f * sinAlpha * (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)))
    if (Math.abs(next - lambda) < 1e-12) { lambda = next; break }
    lambda = next
  }
  const u2 = (cos2Alpha * (A * A - B * B)) / (B * B)
  const K1 = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)))
  const K0 = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)))
  const dSigma = K1 * sinSigma * (cos2SigmaM + (K1 / 4) * (cosSigma * (-1 + 2 * cos2SigmaM ** 2) - (K1 / 6) * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)))
  return B * K0 * (sigma - dSigma)
}

describe('projection', () => {
  const p = projection(AREA)
  const centre: [number, number] = [(AREA.south + AREA.north) / 2, (AREA.west + AREA.east) / 2]

  it('maps the centre to the origin', () => {
    const [x, z] = p.toLocal(...centre)
    expect(Math.abs(x)).toBeLessThan(1e-6)
    expect(Math.abs(z)).toBeLessThan(1e-6)
  })

  it('puts north at -z and east at +x', () => {
    expect(p.toLocal(AREA.north, centre[1])[1]).toBeLessThan(-1000)
    expect(p.toLocal(AREA.south, centre[1])[1]).toBeGreaterThan(1000)
    expect(p.toLocal(centre[0], AREA.east)[0]).toBeGreaterThan(1000)
  })

  it('round-trips the corners to under 1e-7 degrees', () => {
    for (const [lat, lon] of corners) {
      const [x, z] = p.toLocal(lat, lon)
      const [lat2, lon2] = p.toLatLon(x, z)
      expect(Math.abs(lat2 - lat)).toBeLessThan(1e-7)
      expect(Math.abs(lon2 - lon)).toBeLessThan(1e-7)
    }
  })

  it('agrees with the ellipsoid geodesic between corners to 0.1 m', () => {
    for (let i = 0; i < corners.length; i++) {
      for (let j = i + 1; j < corners.length; j++) {
        const [x1, z1] = p.toLocal(...corners[i])
        const [x2, z2] = p.toLocal(...corners[j])
        const planar = Math.hypot(x2 - x1, z2 - z1)
        expect(Math.abs(planar - geodesic(corners[i], corners[j]))).toBeLessThan(0.1)
      }
    }
  })
})
