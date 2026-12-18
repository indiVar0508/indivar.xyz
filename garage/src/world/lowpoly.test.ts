// The world's low-poly solids (M3 PE1fix 4): every primitive the figures, the plants and the furniture are built from is
// wound outward, so a lit face is lit on the side it can be seen from. A face's normal must point away from its own part's
// centre — the brief's own rule — and that is what this counts.
import { BufferGeometry, Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { blob, box, mergePaintedParts, octahedron, paint, rod } from './lowpoly'

/** Every triangle's face normal, and its centroid, from the geometry's own positions. */
function faces(geometry: BufferGeometry): { normal: Vector3; centroid: Vector3 }[] {
  const position = geometry.getAttribute('position')
  const index = geometry.index
  const count = index ? index.count : position.count
  const out: { normal: Vector3; centroid: Vector3 }[] = []
  for (let i = 0; i + 2 < count; i += 3) {
    const at = (k: number): Vector3 => {
      const v = index ? index.getX(i + k) : i + k
      return new Vector3(position.getX(v), position.getY(v), position.getZ(v))
    }
    const [a, b, c] = [at(0), at(1), at(2)]
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    out.push({ normal, centroid: a.add(b).add(c).multiplyScalar(1 / 3) })
  }
  return out
}

/** How many of a geometry's faces look back at its own centre: a wound-outward part has none. */
function inward(geometry: BufferGeometry, centre: Vector3): number {
  return faces(geometry).filter(({ normal, centroid }) => normal.dot(centroid.clone().sub(centre)) <= 0).length
}

describe('the world’s primitives', () => {
  it('winds a rod’s triangles outward, all twelve of them', () => {
    const geometry = rod([0, 0, 0], [0.5, 2, 0.3], 0.2, 0.1, 6)
    expect(faces(geometry).length).toBe(12)
    // A tapered prism's own centre is the midpoint of its axis: every face looks away from it.
    expect(inward(geometry, new Vector3(0.25, 1, 0.15))).toBe(0)
  })

  it('winds a box’s twelve triangles outward', () => {
    const geometry = box([1, 0.6, 0.3], [0.2, 0.5, -1])
    expect(faces(geometry).length).toBe(12)
    expect(inward(geometry, new Vector3(0.2, 0.5, -1))).toBe(0)
  })

  it('winds an octahedron’s eight triangles outward, and an icosahedron’s twenty', () => {
    const flat = octahedron(1, [0.3, 0.4, -0.2], [0.2, 0.1, 0.26])
    expect(faces(flat).length).toBe(8)
    expect(inward(flat, new Vector3(0.3, 0.4, -0.2))).toBe(0)
    const round = blob(0.5, [1, 2, 3], [1, 1.2, 0.8])
    expect(faces(round).length).toBe(20)
    expect(inward(round, new Vector3(1, 2, 3))).toBe(0)
  })

  it('paints what it merges, and merges parts that already carry their own colours', () => {
    const one = paint(rod([0, 0, 0], [0, 1, 0], 0.1, 0.1, 6), [0.2, 0.6, 0.3])
    const two = paint(box([0.5, 0.5, 0.5], [1, 0, 0]), [0.9, 0.9, 0.9])
    const merged = mergePaintedParts([one, two])
    expect(faces(merged).length).toBe(24)
    expect(merged.getAttribute('color')).toBeTruthy()
    expect(merged.getAttribute('uv')).toBeUndefined()
    // The merged parts keep their own colours: the first's faces are green, the second's white.
    const colour = merged.getAttribute('color')
    const values = Array.from({ length: colour.count }, (_, i) => [colour.getX(i), colour.getY(i), colour.getZ(i)])
    expect(values.some(([r, g, b]) => Math.abs(r - 0.2) < 1e-6 && Math.abs(g - 0.6) < 1e-6 && Math.abs(b - 0.3) < 1e-6)).toBe(true)
    expect(values.some(([r]) => Math.abs(r - 0.9) < 1e-6)).toBe(true)
  })

  it('makes a box its own size, wherever it is put and whichever way it is turned', () => {
    const geometry = box([1, 0.5, 2], [3, -1, 4], Math.PI / 2)
    geometry.computeBoundingBox()
    const bounds = geometry.boundingBox ?? new Box3()
    // Turned a quarter turn about +y, its 1 m width runs along z and its 2 m depth along x.
    expect(bounds.max.x - bounds.min.x).toBeCloseTo(2, 5)
    expect(bounds.max.y - bounds.min.y).toBeCloseTo(0.5, 5)
    expect(bounds.max.z - bounds.min.z).toBeCloseTo(1, 5)
  })
})
