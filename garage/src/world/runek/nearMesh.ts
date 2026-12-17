// The near water's mesh (M3 SF2). The ocean was a 1,500 m plane in 200 steps — 7.5 m between vertices — so a 22 m swell was
// three samples across and a 5 m chop was not there at all; the water could only be shaded as a flat sheet with fine
// ripples. The swells need vertices where the water is seen from the car (25–300 m out) and nothing at all at the patch's
// edge, which is 700 m away and under the haze.
//
// So the patch is one grid of the same 200 × 200 quads, warped: both axes are stretched by an exponential, dense at the
// centre and coarse at the rim. The centre is the camera's own place (the patch follows the camera), so the water just
// off the sea face — 25 m to the left, 30–200 m ahead — has a vertex every 0.4–3 m and the rim, where the geometry is under
// the fog, every 20 m. Same vertex count, same triangles, 30× the detail where the eye is.
//
// The warp is the one the LOD budget is read against (swell.ts's LOD_NEAR/LOD_FAR): spacing grows as
//   half · k · e^(k|u|) / (e^k − 1) · (2 / segments)   per step,
// which is about 0.4 m at the camera, 2.6 m at 50 m, 4.9 m at 100 m, 13.9 m at 300 m and 34 m at the rim, for the desktop's
// 1,500 m patch (`stepAt` and `distanceOfStep`, measured by `nearMesh.test.ts`; the phone's 160 segments make the centre
// 0.47 m).
import { BufferAttribute, BufferGeometry } from 'three'

/** How hard the grid is pulled toward its centre: the exponent the axes are warped with. 4.5 gives the spacing above. */
export const WARP = 4.5

/** The warp of one axis: `t` in -1..1 to a position in ±`half` m, exponential so steps grow with distance. */
export function warp(t: number, half: number, k = WARP): number {
  const sign = t < 0 ? -1 : 1
  const a = Math.abs(t)
  const e = Math.exp(k) - 1
  return sign * ((half * Math.expm1(k * a)) / e)
}

/** The step between two neighbouring vertices at `t` (a warp coordinate in -1..1), for the tests and the LOD's budget. */
export function stepAt(t: number, half: number, segments: number, k = WARP): number {
  const a = Math.abs(t)
  return ((half * k * Math.exp(k * a)) / (Math.exp(k) - 1)) * (2 / segments)
}

/** The distance from the centre (m) at which a step reaches `spacing` (m): inverts `stepAt` for the LOD's own account. */
export function distanceOfStep(spacing: number, half: number, segments: number, k = WARP): number {
  const t = Math.log((spacing * segments * (Math.exp(k) - 1)) / (2 * half * k)) / k
  return warp(Math.min(1, Math.max(0, t)), half, k)
}

/** A square of `segments` × `segments` quads, its vertices warped toward its centre, as a geometry in the XY plane (the
 *  ocean's own frame: the mesh is turned -90° about x, so its local y runs along the world's -z and local z is up). */
export function warpedPlane(size: number, segments: number, k = WARP): BufferGeometry {
  const half = size / 2
  const count = segments + 1
  const positions = new Float32Array(count * count * 3)
  for (let j = 0; j < count; j++) {
    const y = warp(-1 + (2 * j) / segments, half, k)
    for (let i = 0; i < count; i++) {
      const x = warp(-1 + (2 * i) / segments, half, k)
      const at = (j * count + i) * 3
      positions[at] = x
      positions[at + 1] = y
      positions[at + 2] = 0
    }
  }
  const index = new Uint32Array(segments * segments * 6)
  let n = 0
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * count + i
      const b = a + 1
      const c = a + count
      const d = c + 1
      // Counter-clockwise seen from the plane's own +z, which the mesh's -90° turn about x makes the world's up: the same
      // winding three's own plane has, so the sea is drawn with its front face up.
      index[n++] = a
      index[n++] = b
      index[n++] = c
      index[n++] = b
      index[n++] = d
      index[n++] = c
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(new BufferAttribute(index, 1))
  geometry.computeBoundingSphere()
  return geometry
}
