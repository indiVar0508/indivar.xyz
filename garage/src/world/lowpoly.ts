// A few low-poly solids, built in code and shared by the world's built figures and plants (M3 PE1): a tapered prism for a
// limb or a trunk, a box for a hand or a leaf, an icosahedron for a head or a shrub's lobe, and the merge that paints each
// part with its own vertex colour. No textures, no UVs: these are the world's cheapest shapes, and every one of them is a
// handful of triangles.
import { BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type Vec = [number, number, number]

/** A tapered prism from `from` to `to`, radius `r0` at `from` and `r1` at `to`: `sides` × 2 triangles, no caps (every end
 *  is inside another part). */
export function rod(from: Vec, to: Vec, r0: number, r1: number, sides = 6): BufferGeometry {
  const [a, b] = [new Vector3(...from), new Vector3(...to)]
  const length = a.distanceTo(b) || 0.001
  const geometry = new BufferGeometry()
  const positions: number[] = []
  const indices: number[] = []
  for (let ring = 0; ring < 2; ring++) {
    const radius = ring === 0 ? r0 : r1
    for (let side = 0; side < sides; side++) {
      const angle = (side / sides) * Math.PI * 2
      positions.push(Math.cos(angle) * radius, ring === 0 ? -length / 2 : length / 2, Math.sin(angle) * radius)
    }
  }
  for (let side = 0; side < sides; side++) {
    const [a0, a1] = [side, (side + 1) % sides]
    // Wound outward (PE1fix 4): the ring runs anticlockwise seen from +y with the angles it is built from, so the triangle
    // that faces out of the prism is (lower a, upper a+1, lower a+1) — the other order winds every rod inside out.
    indices.push(a0, sides + a1, a1, a0, sides + a0, sides + a1)
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize())
  geometry.applyMatrix4(new Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), turn, new Vector3(1, 1, 1)))
  return geometry
}

/** A box (`size` = width, height, depth) at `at`, turned `turn` radians about +y: 12 triangles. */
export function box(size: Vec, at: Vec, turn = 0): BufferGeometry {
  const geometry = new BufferGeometry()
  const [x, y, z] = [size[0] / 2, size[1] / 2, size[2] / 2]
  const corners: Vec[] = [
    [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
    [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z],
  ]
  // The six faces, each triangle wound anticlockwise seen from outside the box (PE1fix 4: they were all wound inward, so
  // every box this world builds — a shoe, a leaf, a bench slat — was lit from the wrong side and its faces culled).
  const faces = [0, 2, 1, 0, 3, 2, 5, 7, 4, 5, 6, 7, 4, 3, 0, 4, 7, 3, 1, 6, 5, 1, 2, 6, 3, 6, 2, 3, 7, 6, 4, 1, 5, 4, 0, 1]
  geometry.setAttribute('position', new Float32BufferAttribute(faces.flatMap((i) => corners[i]!), 3))
  geometry.setIndex(Array.from({ length: 36 }, (_, i) => i))
  geometry.computeVertexNormals()
  if (turn) geometry.rotateY(turn)
  geometry.translate(...at)
  return geometry
}

/** An icosahedron (`radius`), scaled and moved: 20 triangles, for a head, a hair cap or a shrub's lobe. */
export function blob(radius: number, at: Vec, scale: Vec = [1, 1, 1]): BufferGeometry {
  const geometry = new IcosahedronGeometry(radius, 0)
  geometry.scale(...scale)
  geometry.translate(...at)
  return geometry
}

/** Paints a geometry a uniform vertex colour and drops its UV: every part this world merges is one flat colour times the
 *  instance's, and nothing here is textured. The normals stay: they are what lights it. */
export function paint(geometry: BufferGeometry, value: number | Vec): BufferGeometry {
  // Every part merges with every other, and a merge needs all its geometries indexed or none of them: the primitives here
  // are turned into plain triangle soup, which is also what the GPU draws them as (nothing shares a vertex across a face,
  // so a flat face keeps its own normal).
  if (geometry.index) geometry = geometry.toNonIndexed()
  const count = geometry.getAttribute('position').count
  const rgb = typeof value === 'number' ? [value, value, value] : value
  const colours = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) colours.set(rgb, i * 3)
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3))
  geometry.deleteAttribute('uv')
  return geometry
}

/** Paints each vertex its own colour, from its own position (`shade` returns an rgb for the vertex at (x, y, z), in the
 *  geometry's local space): the shrub's darker base and lighter top, the tree's bark under its green. */
export function paintBy(geometry: BufferGeometry, shade: (x: number, y: number, z: number) => Vec): BufferGeometry {
  if (geometry.index) geometry = geometry.toNonIndexed()
  const position = geometry.getAttribute('position')
  const colours = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) colours.set(shade(position.getX(i), position.getY(i), position.getZ(i)), i * 3)
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3))
  geometry.deleteAttribute('uv')
  return geometry
}

/** The parts merged into one geometry, each painted first: one draw call's worth of a figure or a plant. */
export function mergePainted(parts: [BufferGeometry, number | Vec][]): BufferGeometry {
  const painted = parts.map(([geometry, value]) => paint(geometry, value))
  const merged = mergeGeometries(painted, false)
  for (const geometry of painted) geometry.dispose()
  if (!merged) throw new Error('the parts did not merge')
  merged.computeBoundingSphere()
  return merged
}

/** Parts that are already painted, merged into one geometry: a plant or a figure whose own parts carry their vertex
 *  colours (a palm's fronds are each their own green, so `mergePainted`'s one colour a part is not enough). */
export function mergePaintedParts(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  if (!merged) throw new Error('the parts did not merge')
  merged.computeBoundingSphere()
  return merged
}

/** An octahedron (`radius`), scaled and moved: 8 triangles — the bougainvillea's flattened flower lobes (PE1fix look 2).
 *  Wound outward, as `blob`'s icosahedron is. */
export function octahedron(radius: number, at: Vec, scale: Vec = [1, 1, 1]): BufferGeometry {
  const [r] = [radius]
  const corners: Vec[] = [
    [r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r],
  ]
  const faces = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5]
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(faces.flatMap((i) => corners[i]!), 3))
  geometry.setIndex(Array.from({ length: 24 }, (_, i) => i))
  geometry.scale(...scale)
  geometry.translate(...at)
  geometry.computeVertexNormals()
  return geometry
}
