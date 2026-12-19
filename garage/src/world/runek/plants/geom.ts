// The planting builders' kit (M4 S4): a triangle soup with three attributes — where a vertex is, what colour it carries,
// and how much the wind may move it (`windFlex`, 0 at the root to 1 at a frond tip). Pure and renderer-free apart from the
// final BufferGeometry, so a builder's triangle count can be read in a test without a browser.
//
// Degenerate triangles are dropped as they are added: a leaflet that folds to a line is a vertex the wind can pull into a
// spike, and the review's silhouette checks count triangles, not the ones nobody sees.
import { BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, type Color } from 'three'

export type Vec = [number, number, number]

export const UP: Vec = [0, 1, 0]
/** `v` scaled by `k`. */
export const scale = (v: Vec, k: number): Vec => [v[0] * k, v[1] * k, v[2] * k]
/** `a` x `b`. */
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
/** `v` as a unit vector (zero stays zero rather than NaN). */
export const norm = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** A growing triangle soup: positions, per-vertex linear colours and per-vertex wind flexibility. */
export interface Part {
  positions: number[]
  colours: number[]
  wind: number[]
}

export const part = (): Part => ({ positions: [], colours: [], wind: [] })

/** Linear rgb from an sRGB hex, which is the space three's vertex colours are read in. */
export function hex(value: number): Vec {
  const colour = colorOf(value)
  return [colour[0], colour[1], colour[2]]
}

const scratch: Vec = [0, 0, 0]
function colorOf(value: number): Vec {
  // The same conversion three's Color does on construction, without keeping a Color per vertex.
  const r = ((value >> 16) & 255) / 255
  const g = ((value >> 8) & 255) / 255
  const b = (value & 255) / 255
  const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  scratch[0] = linear(r)
  scratch[1] = linear(g)
  scratch[2] = linear(b)
  return scratch
}

/** A colour as linear rgb, the same from an sRGB hex, a three Color or a triplet already in the working space. */
export function linear(value: number | Color | Vec): Vec {
  if (typeof value === 'number') return hex(value)
  if (Array.isArray(value)) return [value[0], value[1], value[2]]
  return [value.r, value.g, value.b]
}

/** `a` scaled by `k`. */
export const shade = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]

/** `a` mixed toward `b` by `t` (0..1). */
export const mix = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Adds `a + b`. */
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]

/** The square of a triangle's doubled area: a triangle flatter than this is dropped. */
const FLAT = 1e-12
function flat(a: Vec, b: Vec, c: Vec): boolean {
  const abx = b[0] - a[0]
  const aby = b[1] - a[1]
  const abz = b[2] - a[2]
  const acx = c[0] - a[0]
  const acy = c[1] - a[1]
  const acz = c[2] - a[2]
  const cx = aby * acz - abz * acy
  const cy = abz * acx - abx * acz
  const cz = abx * acy - aby * acx
  return cx * cx + cy * cy + cz * cz < FLAT
}

/**
 * One triangle. Every corner has its own colour and its own wind flexibility (which defaults to the first corner's), so a
 * leaflet can go from stiff at its base to loose at its tip in one face. A flat triangle adds nothing and is dropped.
 */
export function tri(
  p: Part,
  a: Vec,
  b: Vec,
  c: Vec,
  colour: Vec,
  wind = 0,
  cb: Vec = colour,
  cc: Vec = colour,
  wb = wind,
  wc = wind,
): void {
  if (flat(a, b, c)) return
  for (const v of [a, b, c]) p.positions.push(v[0], v[1], v[2])
  for (const c3 of [colour, cb, cc]) p.colours.push(c3[0], c3[1], c3[2])
  p.wind.push(wind, wb, wc)
}

/** A quad wound a, b, c, d: two triangles. The corners' colours and wind flexibilities pair the same way. */
export function quad(p: Part, a: Vec, b: Vec, c: Vec, d: Vec, colour: Vec, wind = 0, cb: Vec = colour, cc: Vec = cb, cd: Vec = cc, wb = wind, wc = wind, wd = wind): void {
  tri(p, a, b, c, colour, wind, cb, cc, wb, wc)
  tri(p, a, c, d, colour, wind, cc, cd, wc, wd)
}

/**
 * A flat two-sided leaf: the face and its mirror, the mirror painted `under` (a leaf's underside is in its own shade). Four
 * triangles an upright leaf, and it stays visible from below the way runek's double-sided crown does.
 */
export function leaf(p: Part, a: Vec, b: Vec, c: Vec, d: Vec, colour: Vec, under: Vec, wind = 0, wb = wind, wc = wind, wd = wind): void {
  quad(p, a, b, c, d, colour, wind, colour, colour, colour, wb, wc, wd)
  // The mirror, wound the other way round, with the underside's own colour.
  quad(p, a, d, c, b, under, wind, under, under, under, wd, wc, wb)
}

/** An icosahedron lobe, `radius` tall/wide/as deep as `radii`, centred on `at`, its vertices pushed in and out by a
 *  seeded 12% so its outline is a bush's and not a ball's. Each vertex's colour and wind come from `paint`. */
export function lobe(
  p: Part,
  at: Vec,
  radii: Vec,
  push: (x: number, y: number, z: number) => number,
  paint: (x: number, y: number, z: number) => { colour: Vec; wind: number },
  segments = 0,
): void {
  const source = new IcosahedronGeometry(1, segments)
  const position = source.getAttribute('position')
  const corners: { at: Vec; colour: Vec; wind: number }[] = []
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const y = position.getY(i)
    const z = position.getZ(i)
    const k = 1 + push(x, y, z)
    const local: Vec = [at[0] + x * radii[0] * k, at[1] + y * radii[1] * k, at[2] + z * radii[2] * k]
    const { colour, wind } = paint(local[0], local[1], local[2])
    corners.push({ at: local, colour, wind })
  }
  source.dispose()
  for (let i = 0; i < corners.length; i += 3) {
    const [a, b, c] = [corners[i]!, corners[i + 1]!, corners[i + 2]!]
    tri(p, a.at, b.at, c.at, a.colour, a.wind, b.colour, c.colour, b.wind, c.wind)
  }
}

/** Moves, scales and shades a kit-built part in place (the shrub is normalised to one unit tall, as the median's placement
 *  assumes). Colours and wind are untouched unless `windFrom` re-derives the wind from the new places. */
export function transform(p: Part, scale: Vec, offset: Vec, windFrom?: (x: number, y: number, z: number) => number): void {
  for (let i = 0; i < p.positions.length; i += 3) {
    p.positions[i] = p.positions[i]! * scale[0] + offset[0]
    p.positions[i + 1] = p.positions[i + 1]! * scale[1] + offset[1]
    p.positions[i + 2] = p.positions[i + 2]! * scale[2] + offset[2]
    if (windFrom) p.wind[i / 3] = windFrom(p.positions[i]!, p.positions[i + 1]!, p.positions[i + 2]!)
  }
}

/** The part's own bounds, as `[min, max]`. */
export function boundsOf(p: Part): [Vec, Vec] {
  const min: Vec = [Infinity, Infinity, Infinity]
  const max: Vec = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = p.positions[i + k]!
      if (v < min[k]!) min[k] = v
      if (v > max[k]!) max[k] = v
    }
  }
  return [min, max]
}

/** The part as a BufferGeometry: position, vertex colour and the wind flexibility, with normals. */
export function finish(p: Part): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(p.positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(p.colours, 3))
  geometry.setAttribute('windFlex', new Float32BufferAttribute(p.wind, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/** A geometry's triangles. */
export const triangles = (geometry: BufferGeometry): number => geometry.getAttribute('position').count / 3

/** Appends `source`'s triangles to `target` (the shrub's lobes and its leaf sprigs are built apart, then scaled together). */
export function append(target: Part, source: Part): void {
  for (const v of source.positions) target.positions.push(v)
  for (const v of source.colours) target.colours.push(v)
  for (const v of source.wind) target.wind.push(v)
}

/**
 * A flattened octahedron, its six corners at ±`radii` from `at`: eight triangles. A bougainvillea bract is a thin
 * papery lobe, and an octahedron is the cheapest closed shape that reads as one from every side.
 */
export function octahedron(p: Part, at: Vec, radii: Vec, colour: Vec, wind: number): void {
  const corners: Vec[] = [
    [at[0] + radii[0], at[1], at[2]],
    [at[0] - radii[0], at[1], at[2]],
    [at[0], at[1] + radii[1], at[2]],
    [at[0], at[1] - radii[1], at[2]],
    [at[0], at[1], at[2] + radii[2]],
    [at[0], at[1], at[2] - radii[2]],
  ]
  const faces: [number, number, number][] = [
    [0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0],
    [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5],
  ]
  for (const [a, b, c] of faces) tri(p, corners[a]!, corners[b]!, corners[c]!, colour, wind)
}

/** A straight tapered rod from `from` to `to` (`sides` around), its vertices' wind from `windFrom`. */
export function rod(
  p: Part,
  from: Vec,
  to: Vec,
  r0: number,
  r1: number,
  sides: number,
  colour: Vec,
  windFrom: (y: number) => number = () => 0,
  bands = 1,
): void {
  const axis: Vec = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
  const length = Math.hypot(axis[0], axis[1], axis[2]) || 1
  const along: Vec = [axis[0] / length, axis[1] / length, axis[2] / length]
  const right = norm(cross(along, Math.abs(along[1]) > 0.99 ? [1, 0, 0] : UP))
  const forward = norm(cross(right, along))
  const rings: Vec[][] = []
  for (let b = 0; b <= bands; b++) {
    const t = b / bands
    const centre: Vec = [from[0] + axis[0] * t, from[1] + axis[1] * t, from[2] + axis[2] * t]
    const radius = r0 + (r1 - r0) * t
    const corners: Vec[] = []
    for (let s = 0; s < sides; s++) {
      const angle = (s / sides) * Math.PI * 2
      corners.push(add(centre, add(scale(right, Math.cos(angle) * radius), scale(forward, Math.sin(angle) * radius))))
    }
    rings.push(corners)
  }
  for (let b = 0; b < bands; b++) {
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides
      const a = rings[b]!
      const c = rings[b + 1]!
      const wa = windFrom(from[1] + (axis[1] * b) / bands)
      const wb = windFrom(from[1] + (axis[1] * (b + 1)) / bands)
      quad(p, a[s]!, a[s1]!, c[s1]!, c[s]!, colour, wa, colour, colour, colour, wa, wb, wb)
    }
  }
}
