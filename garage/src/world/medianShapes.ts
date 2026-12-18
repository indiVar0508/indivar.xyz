// The planted median's shapes (M3 PE1; PE1fix look 1-4): a shrub of several overlapping lobes, the bougainvillea's flower
// lobes, and the two taller trees the bed carries every 30–60 m. All built here in code, and all on the median's one
// instanced material (src/world/Median.tsx), so none of them adds a shader program.
//
// The vertex colours do the shading the brief asks for: a cluster's lobes are the instance's green multiplied by a ramp —
// darker where the mass meets the bed, lighter at its top, mottled by a vertex hash, and each lobe carrying its own warm or
// cool cast — so the bed reads as bushes, not as green blobs. A tree's geometry carries its own bark and crown colours, so
// one instanced draw is a whole palm.
//
// Triangles: a cluster of three lobes is 60, the five flower lobes 40, a palm 164, an ashoka 132 (the brief's ≤ 300 a tree).
// Every one of them is wound outward (PE1fix 4): a face's normal points away from its part's own centre, so a lit face is
// lit on the side a driver sees.
import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { blob, box, mergePainted, mergePaintedParts, octahedron, paint, paintBy, rod, type Vec } from './lowpoly'
import { BOUGAINVILLEA, FOLIAGE, TREE, hash } from './medianLook'

/** A number in 0..1 from a vertex's place: the mottle in a shrub's own colour. */
const mottle = (x: number, y: number, z: number): number => hash(x * 91.7 + y * 23.3 + z * 47.1) - 0.5
/** Puts a value in 0..1. */
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** A shrub: `lobes` overlapping icosahedra, normalised to 1 unit tall and 1 unit across, so an instance's scale is its own
 *  (width, height, length) as the bake wrote them. Its vertices are painted base-dark to top-light with a little mottle, and
 *  each lobe carries its own warm or cool cast (PE1fix look 1): one bush is never one flat green. */
export function shrubGeometry(lobes: readonly Vec[] = [[0, 0.3, 0], [0.22, 0.5, -0.12], [-0.2, 0.44, 0.14]], sizes: readonly Vec[] = [[1, 0.66, 1], [0.64, 0.52, 0.64], [0.6, 0.5, 0.6]]): BufferGeometry {
  const parts = lobes.map((at, i) => blob(0.5, at, sizes[i] ?? [0.6, 0.5, 0.6]))
  const merged = mergePainted(parts.map((geometry) => [geometry, 1] as [BufferGeometry, number]))
  merged.computeBoundingBox()
  const box = merged.boundingBox!
  const height = Math.max(0.001, box.max.y - box.min.y)
  const across = Math.max(0.001, Math.max(box.max.x - box.min.x, box.max.z - box.min.z))
  const [midX, midZ] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2]
  // One unit tall and one across, sitting on y = 0: an instance's scale is then metres.
  merged.translate(-midX, -box.min.y, -midZ)
  merged.scale(1 / across, 1 / height, 1 / across)
  merged.computeBoundingSphere()
  // Where each lobe's centre is in that unit space, so a vertex can be given its own lobe's cast.
  const centres = lobes.map((at): Vec => [(at[0] - midX) / across, (at[1] - box.min.y) / height, (at[2] - midZ) / across])
  const tints = lobes.map((_, i) => (i % 2 === 0 ? FOLIAGE.warm : FOLIAGE.cool))
  // The shade the bed's greens are multiplied by: dark under the leaves, light on the crown, dappled in between.
  paintBy(merged, (x, y, z) => {
    const value = FOLIAGE.base + (FOLIAGE.top - FOLIAGE.base) * clamp01(y) + mottle(x, y, z) * FOLIAGE.mottle
    let nearest = 0
    let best = Infinity
    for (let i = 0; i < centres.length; i++) {
      const at = centres[i]!
      const d = (x - at[0]) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2
      if (d < best) {
        best = d
        nearest = i
      }
    }
    const tint = tints[nearest]!
    return [value * tint[0], value * tint[1], value * tint[2]]
  })
  return merged
}

/** The bougainvillea's flower lobes (PE1fix look 2): five staggered flattened octahedra, 40 triangles, on the cluster's
 *  driver-facing -x side and above its crown — the side the review found the flowers had turned their backs on. They sit in
 *  the shrub's own unit space, so the same instance matrix places them over the green mass. */
export function flowerGeometry(): BufferGeometry {
  const lobes: { at: Vec; size: Vec }[] = [
    { at: [-0.34, BOUGAINVILLEA.rise + 0.36, -0.22], size: [0.21, 0.1, 0.25] },
    { at: [-0.46, BOUGAINVILLEA.rise + 0.46, 0.04], size: [0.24, 0.105, 0.26] },
    { at: [-0.28, BOUGAINVILLEA.rise + 0.56, 0.26], size: [0.18, 0.087, 0.2] },
    { at: [-0.5, BOUGAINVILLEA.rise + 0.6, -0.18], size: [0.15, 0.075, 0.19] },
    { at: [-0.2, BOUGAINVILLEA.rise + 0.68, 0.02], size: [0.13, 0.065, 0.15] },
  ]
  const merged = mergePainted(lobes.map(({ at, size }) => [octahedron(1, at, size), 1] as [BufferGeometry, number]))
  // A lobe's own top takes the palest tint (the tip colour), its underside the deepest: a cluster of flowers, not a slab.
  paintBy(merged, (x, y, z) => {
    const rise = (y - BOUGAINVILLEA.rise) / 0.8
    const value = 0.78 + 0.42 * clamp01(rise) + mottle(x, y, z) * 0.14
    const pale = 0.5 * clamp01(rise) ** 2
    return [value + pale * 0.55, value + pale * 0.2, value + pale * 0.35]
  })
  merged.computeBoundingSphere()
  return merged
}

/** The linear rgb of a hex, as a vertex colour: three's vertex colours are in the working (linear) space. */
const linear = (hex: number): Vec => {
  const colour = new Color(hex)
  return [colour.r, colour.g, colour.b]
}

/**
 * One palm frond (PE1fix look 3): a tapered strip of leaflet mass, sampled at four sections whose heights rise out of the
 * crown and then droop (−0.7 m at the tip), twisted along its own length and tapering to a point. Built twice, the second
 * copy reversed, so the underside is lit as an underside: 3 spans × 2 triangles × 2 sides = 12 triangles. `root` is the
 * crown's centre (already at the tree's top), `angle` the direction it runs out in, and `droop` scales the sections' heights.
 */
function frond(root: Vec, angle: number, length: number, width: number, droop: number, twist: number, green: Vec, tint: number): BufferGeometry {
  const rise = [0, 0.45, 0.15, -0.7]
  const half = [0.5, 0.42, 0.28, 0.05]
  const [dx, dz] = [Math.cos(angle), Math.sin(angle)]
  const section: Vec[] = []
  for (let j = 0; j < rise.length; j++) {
    const u = j / (rise.length - 1)
    const centre: Vec = [root[0] + dx * length * u, root[1] + rise[j]! * droop, root[2] + dz * length * u]
    // The strip's across direction, rolled about the frond's own length by the twist, so no two fronds are the same sheet.
    const roll = twist * u
    const side: Vec = [-dz * Math.cos(roll), Math.sin(roll), dx * Math.cos(roll)]
    const reach = width * half[j]!
    section.push([centre[0] - side[0] * reach, centre[1] - side[1] * reach, centre[2] - side[2] * reach])
    section.push([centre[0] + side[0] * reach, centre[1] + side[1] * reach, centre[2] + side[2] * reach])
  }
  const positions: number[] = []
  const span = (a: Vec, b: Vec, c: Vec, d: Vec, flip: boolean): void => {
    for (const face of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) positions.push(...face)
  }
  for (let j = 0; j < 3; j++) {
    const [l0, r0, l1, r1] = [section[j * 2]!, section[j * 2 + 1]!, section[j * 2 + 2]!, section[j * 2 + 3]!]
    span(l0, r0, r1, l1, false)
    span(l0, r0, r1, l1, true)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  // Darker at the root, lighter and yellower to the tip: the leaflet mass catches the light along its length.
  paintBy(geometry, (x, y, z) => {
    const u = clamp01(Math.hypot(x - root[0], z - root[2]) / length)
    const value = (0.66 + 0.5 * u) * tint
    return [green[0] * value + 0.05 * u * u, green[1] * value + 0.07 * u * u, green[2] * value]
  })
  return geometry
}

/** A palm (PE1fix look 3): a leaning six-sided trunk with a crown of ten staggered fronds and a knot of small nuts, about
 *  4.9 m tall as it is built (an instance scales it), 164 triangles. */
export function palmGeometry(): BufferGeometry {
  const bark = linear(TREE.bark[0])
  const deep = linear(TREE.crown[2])
  const green = linear(TREE.crown[1])
  const top: Vec = [0.3, 4.4, 0.06]
  const parts: BufferGeometry[] = [
    paint(rod([0, 0, 0], [0.14, 2.3, 0.04], 0.2, 0.15, 6), bark),
    paint(rod([0.14, 2.3, 0.04], top, 0.15, 0.11, 6), bark),
    paint(blob(0.34, [top[0], top[1] + 0.1, top[2]], [1, 0.72, 1]), deep),
  ]
  for (let k = 0; k < 10; k++) {
    const angle = (k / 10) * Math.PI * 2 + 0.35 + (hash(k * 2.7) - 0.5) * 0.34
    const length = 2 + 0.6 * hash(k * 3.1 + 1.3)
    const width = 0.45 + 0.2 * hash(k * 5.7 + 0.4)
    const droop = 0.82 + 0.4 * hash(k * 7.3 + 2.1)
    const twist = (hash(k * 1.9 + 4.2) - 0.5) * 1.1
    const tint = 0.9 + 0.24 * hash(k * 3.3 + 5.5)
    parts.push(frond([top[0], top[1] + 0.14, top[2]], angle, length, width, droop, twist, green, tint))
  }
  return mergePaintedParts(parts)
}

/**
 * An ashoka (PE1fix look 4): a slim trunk under a columnar crown of five elongated, offset lobes — nearly constant in width,
 * tapered only at the apex — with their outer lower vertices pulled down into a hanging skirt, and the new growth on top
 * the lightest. About 4.4 m tall as it is built (an instance scales it), 132 triangles.
 */
export function ashokaGeometry(): BufferGeometry {
  const bark = linear(TREE.bark[1])
  const crown = linear(TREE.crown[0])
  const parts: BufferGeometry[] = [
    paint(rod([0, 0, 0], [0.04, 2.2, 0.02], 0.16, 0.11, 6), bark),
    paint(rod([0.04, 2.0, 0.02], [-0.08, 2.9, 0.05], 0.08, 0.06, 5), bark),
    paint(rod([0.04, 2.2, 0.02], [0.18, 2.85, -0.03], 0.075, 0.055, 5), bark),
  ]
  const lobes: Vec[] = [
    [0, 2.15, 0.04],
    [0.26, 2.6, -0.1],
    [-0.2, 3.0, 0.16],
    [0.14, 3.4, 0.1],
    [-0.04, 3.78, -0.05],
  ]
  const geometry = mergePainted(lobes.map((at, i) => [blob(0.5, at, [0.98 - i * 0.05, 1.05, 0.98 - i * 0.05]), 1] as [BufferGeometry, number]))
  // The hanging skirt: the outer, lower vertices of every lobe are pulled down, so the crown's outline is a curtain of
  // leaves rather than five stacked balls.
  const position = geometry.getAttribute('position')
  for (const at of lobes) {
    const radius = 0.5 * 0.98
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
      if (y > at[1] || Math.hypot(x - at[0], z - at[2]) < radius * 0.42) continue
      position.setY(i, y - 0.22 - 0.12 * hash(x * 7.1 + z * 3.3))
    }
  }
  geometry.setAttribute('position', new Float32BufferAttribute(position.array as Float32Array, 3))
  geometry.computeBoundingSphere()
  // Dark at the skirt, lighter up the column, and the apex's new growth the lightest and the most yellow.
  paintBy(geometry, (x, y, z) => {
    const value = 0.68 + 0.5 * clamp01((y - 1.9) / 2.5) + mottle(x, y, z) * 0.08
    const fresh = clamp01((y - 3.1) / 1.3)
    return [crown[0] * value * (1 + 0.3 * fresh), crown[1] * value * (1 + 0.36 * fresh), crown[2] * value * (1 + 0.12 * fresh)]
  })
  parts.push(geometry)
  return mergePaintedParts(parts)
}

/** A kerb block's paint, as the world draws it: a unit box a metre long (the instance's scale is its width, its painted
 *  height and its length), with only the three faces a driver can see — its two long sides and its top. Its underside is
 *  inside the median's bed and its ends are inside its neighbours, so drawing them is 6 triangles nobody can see: the two
 *  kerbs of a strip are thousands of instances, and this halves their cost. */
export function kerbGeometry(): BufferGeometry {
  const [lo, hi] = [-0.5, 0.5]
  // Four corners a face, listed round the rectangle and wound anticlockwise as seen from the side the face looks at: two
  // triangles each. PE1fix 4: each side's corners used to cross (a bow tie), so half of every kerb block's side triangles
  // faced into the bed and half out of it.
  const quad = (a: Vec, b: Vec, c: Vec, d: Vec): Vec[] => [a, b, c, a, c, d]
  const positions = [
    // The +x side: its corners run round the (z, y) rectangle, anticlockwise seen from +x.
    ...quad([hi, lo, hi], [hi, lo, lo], [hi, hi, lo], [hi, hi, hi]),
    // The -x side, the same round the other way.
    ...quad([lo, lo, lo], [lo, lo, hi], [lo, hi, hi], [lo, hi, lo]),
    // The top: the +y face.
    ...quad([lo, hi, lo], [lo, hi, hi], [hi, hi, hi], [hi, hi, lo]),
  ]
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions.flat(), 3))
  geometry.computeVertexNormals()
  return geometry
}
