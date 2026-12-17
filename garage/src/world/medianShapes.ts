// The planted median's shapes (M3 PE1; RD1 fix 9): a shrub of several overlapping lobes, the bougainvillea's flower lobes,
// and the two taller trees the bed carries every 30–60 m. All built here in code, and all on the median's one instanced
// material (src/world/Median.tsx), so none of them adds a shader program.
//
// The vertex colours do the shading the brief asks for: a cluster's lobes are the instance's green multiplied by a ramp —
// darker where the mass meets the bed, lighter at its top, mottled by a vertex hash — so the bed reads as bushes, not as
// green blobs. A tree's geometry carries its own bark and crown colours, so one instanced draw is a whole palm.
//
// Triangles: a cluster of three lobes is 60, the flower lobes 80, a palm 150, an ashoka 120 (the brief's ≤ 300 for a tree).
import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { blob, box, mergePainted, paintBy, rod, type Vec } from './lowpoly'
import { BOUGAINVILLEA, FOLIAGE, TREE, hash } from './medianLook'

/** A number in 0..1 from a vertex's place: the mottle in a shrub's own colour. */
const mottle = (x: number, y: number, z: number): number => hash(x * 91.7 + y * 23.3 + z * 47.1) - 0.5

/** A shrub: `lobes` overlapping icosahedra, normalised to 1 unit tall and 1 unit across, so an instance's scale is its own
 *  (width, height, length) as the bake wrote them. Its vertices are painted base-dark to top-light, with a little mottle. */
export function shrubGeometry(lobes: readonly Vec[] = [[0, 0.3, 0], [0.22, 0.5, -0.12], [-0.2, 0.44, 0.14]], sizes: readonly Vec[] = [[1, 0.66, 1], [0.64, 0.52, 0.64], [0.6, 0.5, 0.6]]): BufferGeometry {
  const parts = lobes.map((at, i) => blob(0.5, at, sizes[i] ?? [0.6, 0.5, 0.6]))
  const merged = mergePainted(parts.map((geometry) => [geometry, 1] as [BufferGeometry, number]))
  merged.computeBoundingBox()
  const box = merged.boundingBox!
  const height = Math.max(0.001, box.max.y - box.min.y)
  const across = Math.max(0.001, Math.max(box.max.x - box.min.x, box.max.z - box.min.z))
  // One unit tall and one across, sitting on y = 0: an instance's scale is then metres.
  merged.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2)
  merged.scale(1 / across, 1 / height, 1 / across)
  merged.computeBoundingSphere()
  // The shade the bed's greens are multiplied by: dark under the leaves, light on the crown, dappled in between.
  paintBy(merged, (x, y, z) => {
    const value = FOLIAGE.base + (FOLIAGE.top - FOLIAGE.base) * Math.min(1, Math.max(0, y)) + mottle(x, y, z) * FOLIAGE.mottle
    return [value, value, value]
  })
  return merged
}

/** The bougainvillea's flower lobes: four small ones on the shrub's top and out over one side, in the upper half of the
 *  shrub's own unit space (so the same instance matrix places them), lightest at their tops. */
export function flowerGeometry(): BufferGeometry {
  const lobes: Vec[] = [
    [0.18, 0.82, 0.06],
    [0.5, 0.74, 0.02],
    [-0.16, 0.86, -0.16],
    [0.3, 0.98, -0.1],
  ]
  const merged = mergePainted(lobes.map((at, i) => [blob(0.5, at, i === 1 ? [0.4, 0.36, 0.4] : [0.34, 0.3, 0.34]), 1] as [BufferGeometry, number]))
  paintBy(merged, (x, y, z) => {
    const value = 0.72 + 0.45 * Math.min(1, Math.max(0, (y - BOUGAINVILLEA.rise) / 0.7)) + mottle(x, y, z) * 0.12
    return [value, value, value]
  })
  merged.computeBoundingSphere()
  return merged
}

/** The linear rgb of a hex, as a vertex colour: three's vertex colours are in the working (linear) space. */
const linear = (hex: number): Vec => {
  const colour = new Color(hex)
  return [colour.r, colour.g, colour.b]
}

/** A palm: a leaning six-sided trunk with a crown of nine fronds and a knot of small nuts, about 6 m tall (an instance
 *  scales it), 150 triangles. */
export function palmGeometry(): BufferGeometry {
  const bark = linear(TREE.bark[0])
  const frond = linear(TREE.crown[1])
  const tip: Vec = [0.36, 4.9, 0.1]
  const parts: [BufferGeometry, Vec][] = [
    [rod([0, 0, 0], [0.14, 2.6, 0.04], 0.2, 0.15, 6), bark],
    [rod([0.14, 2.6, 0.04], tip, 0.15, 0.11, 6), bark],
    [blob(0.3, tip, [1, 0.8, 1]), linear(TREE.crown[2])],
  ]
  for (let k = 0; k < 9; k++) {
    const angle = (k / 9) * Math.PI * 2 + 0.35
    // A frond: a long thin blade, pitched down and out from the crown, its tip a little lower than its root.
    const root: Vec = [tip[0], tip[1] + 0.06, tip[2]]
    const reach = 1.75 + 0.35 * hash(k * 3.1)
    // Its long axis runs out from the crown (the box's centre is half a frond out), not through it.
    const leaf = box([0.24, 0.05, reach], [0, 0, reach / 2])
    leaf.rotateX(-0.42 - 0.3 * hash(k * 5.7))
    leaf.rotateY(angle)
    leaf.translate(root[0], root[1], root[2])
    parts.push([leaf, frond])
  }
  return mergePainted(parts)
}

/** An ashoka: a slim trunk under a narrow, tall crown of four stacked lobes, about 4.6 m tall (an instance scales it), 120
 *  triangles. */
export function ashokaGeometry(): BufferGeometry {
  const bark = linear(TREE.bark[1])
  const crown = linear(TREE.crown[0])
  const deep = linear(TREE.crown[2])
  const parts: [BufferGeometry, Vec][] = [
    [rod([0, 0, 0], [0.05, 2.5, 0.02], 0.17, 0.1, 6), bark],
    [rod([0.05, 2.3, 0.02], [-0.1, 3.5, 0.06], 0.075, 0.05, 5), bark],
    [rod([0.05, 2.5, 0.02], [0.22, 3.6, -0.04], 0.07, 0.05, 5), bark],
    [blob(0.85, [0.02, 2.75, 0.02], [1.15, 0.85, 1.15]), crown],
    [blob(0.78, [0.04, 3.35, 0.04], [1.05, 0.9, 1.05]), deep],
    [blob(0.62, [-0.02, 3.85, 0], [1, 0.95, 1]), crown],
    [blob(0.42, [0.02, 4.3, 0.02], [0.95, 1.1, 0.95]), deep],
  ]
  return mergePainted(parts)
}

/** A kerb block's paint, as the world draws it: a unit box a metre long (the instance's scale is its width, its painted
 *  height and its length), with only the three faces a driver can see — its two long sides and its top. Its underside is
 *  inside the median's bed and its ends are inside its neighbours, so drawing them is 6 triangles nobody can see: the two
 *  kerbs of a strip are thousands of instances, and this halves their cost. */
export function kerbGeometry(): BufferGeometry {
  const [lo, hi] = [-0.5, 0.5]
  // Four corners a face, wound anticlockwise as seen from the side the face looks at: two triangles each.
  const quad = (a: Vec, b: Vec, c: Vec, d: Vec): Vec[] => [a, b, c, a, c, d]
  const positions = [
    // The +x side.
    ...quad([hi, lo, lo], [hi, hi, hi], [hi, lo, hi], [hi, hi, lo]),
    // The -x side.
    ...quad([lo, lo, hi], [lo, hi, lo], [lo, lo, lo], [lo, hi, hi]),
    // The top.
    ...quad([lo, hi, lo], [lo, hi, hi], [hi, hi, hi], [hi, hi, lo]),
  ]
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions.flat(), 3))
  geometry.computeVertexNormals()
  return geometry
}
