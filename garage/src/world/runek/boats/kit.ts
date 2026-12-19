// The boats' geometry kit (M4 S7): a triangle soup with a vertex colour and an `unpaint` flag per vertex, flat-shaded, every
// triangle wound so its own normal agrees with an `outward` hint. Pure and renderer-free until `finish`, so a builder's
// triangle count and winding can be read in a test without a browser.
//
// `unpaint` is the world's shared instanced-Lambert program's flag (src/world/instancedLambert.ts): 0 where the instance's
// colour paints the vertex (the hull's planking, in the boat's own colour), 1 where the vertex keeps its baked colour (the
// antifoul, the stripe, the deck, the cabin, the rigging). One geometry therefore serves every colour of hull.
//
// Colours are sRGB hexes, converted to the linear working space once, here.
import { BufferGeometry, Float32BufferAttribute } from 'three'

export type Vec = [number, number, number]

/** A growing triangle soup: positions, per-vertex linear colours, and the paint flag. */
export interface Part {
  positions: number[]
  colours: number[]
  unpaint: number[]
}

export const part = (): Part => ({ positions: [], colours: [], unpaint: [] })

const linear1 = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** Linear rgb from an sRGB hex, the space three's vertex colours are read in. */
export function hex(value: number): Vec {
  return [linear1(((value >> 16) & 255) / 255), linear1(((value >> 8) & 255) / 255), linear1((value & 255) / 255)]
}

/** `a` scaled by `k`. */
export const shade = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]

/** What a triangle is made of: its colour, and whether the instance's paint tints it (`paint`) or it is baked (`solid`). */
export type Paint = { colour: Vec; paint?: boolean }
export const solid = (colour: Vec): Paint => ({ colour })
/** Planking that takes the instance's colour: white here, multiplied by the instance in the shader. */
export const painted = (shadeBy = 1): Paint => ({ colour: [shadeBy, shadeBy, shadeBy], paint: true })

/** The square of a triangle's doubled area, under which a triangle is dropped (a collapsed bow row is a seam, not a face). */
const FLAT = 1e-10

/** One triangle, wound so its normal agrees with `outward` (a direction, not a point). A flat triangle adds nothing. */
export function tri(p: Part, a: Vec, b: Vec, c: Vec, paint: Paint, outward: Vec): void {
  const abx = b[0] - a[0]
  const aby = b[1] - a[1]
  const abz = b[2] - a[2]
  const acx = c[0] - a[0]
  const acy = c[1] - a[1]
  const acz = c[2] - a[2]
  const nx = aby * acz - abz * acy
  const ny = abz * acx - abx * acz
  const nz = abx * acy - aby * acx
  if (nx * nx + ny * ny + nz * nz < FLAT) return
  const flip = nx * outward[0] + ny * outward[1] + nz * outward[2] < 0
  const corners = flip ? [a, c, b] : [a, b, c]
  for (const v of corners) {
    p.positions.push(v[0], v[1], v[2])
    p.colours.push(paint.colour[0], paint.colour[1], paint.colour[2])
    p.unpaint.push(paint.paint ? 0 : 1)
  }
}

/** A quad a, b, c, d (in order round its edge), two triangles, facing `outward`. */
export function quad(p: Part, a: Vec, b: Vec, c: Vec, d: Vec, paint: Paint, outward: Vec): void {
  tri(p, a, b, c, paint, outward)
  tri(p, a, c, d, paint, outward)
}

/** The point halfway between two, and a vector's difference, for the builders' own arithmetic. */
export const lerp = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** An axis-aligned box, `lo` to `hi`, 12 triangles; `skip` leaves out a face ('-y' for a box that stands on a deck). */
export function box(p: Part, lo: Vec, hi: Vec, paint: Paint, skip?: '-y' | '+y'): void {
  const [x0, y0, z0] = lo
  const [x1, y1, z1] = hi
  if (skip !== '-y') quad(p, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], paint, [0, -1, 0])
  if (skip !== '+y') quad(p, [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], paint, [0, 1, 0])
  quad(p, [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], paint, [0, 0, -1])
  quad(p, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], paint, [0, 0, 1])
  quad(p, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], paint, [-1, 0, 0])
  quad(p, [x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], paint, [1, 0, 0])
}

/** A closed prism round the axis from `from` to `to`: `sides` faces, radius `r0` at the start and `r1` at the end. */
export function rod(p: Part, from: Vec, to: Vec, r0: number, r1: number, sides: number, paint: Paint, caps = false): void {
  const axis: Vec = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
  const length = Math.hypot(axis[0], axis[1], axis[2]) || 1
  const along: Vec = [axis[0] / length, axis[1] / length, axis[2] / length]
  // Any vector not parallel to the axis starts the ring's frame.
  const ref: Vec = Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
  const u0: Vec = [along[1] * ref[2] - along[2] * ref[1], along[2] * ref[0] - along[0] * ref[2], along[0] * ref[1] - along[1] * ref[0]]
  const ul = Math.hypot(u0[0], u0[1], u0[2]) || 1
  const u: Vec = [u0[0] / ul, u0[1] / ul, u0[2] / ul]
  const v: Vec = [along[1] * u[2] - along[2] * u[1], along[2] * u[0] - along[0] * u[2], along[0] * u[1] - along[1] * u[0]]
  const ring = (centre: Vec, r: number, k: number): { at: Vec; out: Vec } => {
    const a = (k / sides) * Math.PI * 2
    const out: Vec = [u[0] * Math.cos(a) + v[0] * Math.sin(a), u[1] * Math.cos(a) + v[1] * Math.sin(a), u[2] * Math.cos(a) + v[2] * Math.sin(a)]
    return { at: [centre[0] + out[0] * r, centre[1] + out[1] * r, centre[2] + out[2] * r], out }
  }
  for (let k = 0; k < sides; k++) {
    const [a0, a1] = [ring(from, r0, k), ring(from, r0, k + 1)]
    const [b0, b1] = [ring(to, r1, k), ring(to, r1, k + 1)]
    quad(p, a0.at, a1.at, b1.at, b0.at, paint, a0.out)
    if (caps) {
      tri(p, from, a1.at, a0.at, paint, [-along[0], -along[1], -along[2]])
      tri(p, to, b0.at, b1.at, paint, along)
    }
  }
}

/** A flat, two-sided triangle: a pennant or a sail. The back is `back`'s colour (a sail's far side is in its own shade). */
export function flag(p: Part, a: Vec, b: Vec, c: Vec, front: Paint, back: Paint, normal: Vec): void {
  tri(p, a, b, c, front, normal)
  tri(p, a, b, c, back, [-normal[0], -normal[1], -normal[2]])
}

/** The part as a BufferGeometry: position, vertex colour, the `unpaint` flag, and flat normals. */
export function finish(p: Part): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(p.positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(p.colours, 3))
  geometry.setAttribute('unpaint', new Float32BufferAttribute(p.unpaint, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/** A geometry's triangles. */
export const triangles = (geometry: BufferGeometry): number => geometry.getAttribute('position').count / 3

/** The part's own bounds, `[min, max]`. */
export function boundsOf(p: Part): [Vec, Vec] {
  const min: Vec = [Infinity, Infinity, Infinity]
  const max: Vec = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const value = p.positions[i + k]!
      if (value < min[k]!) min[k] = value
      if (value > max[k]!) max[k] = value
    }
  }
  return [min, max]
}
