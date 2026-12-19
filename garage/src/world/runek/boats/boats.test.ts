// The boats' builders (M4 S7): pure and seeded, so one seed is one boat on every machine; the two levels of detail stay in
// their triangle budgets; nothing is a degenerate triangle; the outer hull faces outward; the hull's baked parts and its
// painted planking are told apart by the `unpaint` flag; and a mooring never lets two hulls overlap.
import { describe, expect, it } from 'vitest'
import type { BufferGeometry } from 'three'
import { boatRadius, mooring } from './cluster'
import { KOLI, KOLI_RADIUS, KOLI_VARIANTS, koliGeometry, koliPart } from './koli'
import { finish, triangles } from './kit'
import { SAIL, SAIL_RADIUS, sailGeometry, sailPart } from './sailboat'

const same = (a: BufferGeometry, b: BufferGeometry): void => {
  for (const name of ['position', 'color', 'unpaint']) {
    const [x, y] = [a.getAttribute(name).array, b.getAttribute(name).array]
    expect(x.length, name).toBe(y.length)
    for (let i = 0; i < x.length; i++) expect(x[i], `${name} ${i}`).toBe(y[i])
  }
}

describe('the boat builders', () => {
  it('build the same boat from one seed, on every machine', () => {
    for (const lod of ['near', 'far'] as const) {
      for (let v = 0; v < KOLI_VARIANTS; v++) same(koliGeometry(lod, v, 9), koliGeometry(lod, v, 9))
      same(sailGeometry(lod), sailGeometry(lod))
    }
  })

  it('keep the Koli boat inside its triangle budgets, and print them', () => {
    const counts = {
      koliNear: [0, 1, 2].map((v) => triangles(koliGeometry('near', v))),
      koliFar: [0, 1, 2].map((v) => triangles(koliGeometry('far', v))),
      sailNear: triangles(sailGeometry('near')),
      sailFar: triangles(sailGeometry('far')),
    }
    console.log('boat triangles', JSON.stringify(counts))
    for (const n of counts.koliNear) {
      expect(n).toBeGreaterThan(600)
      expect(n).toBeLessThanOrEqual(1300)
    }
    for (const n of counts.koliFar) {
      expect(n).toBeGreaterThan(120)
      expect(n).toBeLessThanOrEqual(400)
    }
    expect(counts.sailNear).toBeLessThanOrEqual(260)
    expect(counts.sailFar).toBeLessThanOrEqual(120)
  })

  it('leave no triangle without area', () => {
    for (const geometry of [koliGeometry('near'), koliGeometry('far'), sailGeometry('near'), sailGeometry('far')]) {
      const p = geometry.getAttribute('position')
      for (let i = 0; i < p.count; i += 3) {
        const [abx, aby, abz] = [p.getX(i + 1) - p.getX(i), p.getY(i + 1) - p.getY(i), p.getZ(i + 1) - p.getZ(i)]
        const [acx, acy, acz] = [p.getX(i + 2) - p.getX(i), p.getY(i + 2) - p.getY(i), p.getZ(i + 2) - p.getZ(i)]
        const area2 = (aby * acz - abz * acy) ** 2 + (abz * acx - abx * acz) ** 2 + (abx * acy - aby * acx) ** 2
        expect(area2, `triangle ${i / 3}`).toBeGreaterThan(1e-12)
      }
    }
  })

  it('hold a boat of the stated size, bow at +z, waterline at y = 0', () => {
    const koli = koliPart('near')
    const xs = koli.positions.filter((_, i) => i % 3 === 0)
    const ys = koli.positions.filter((_, i) => i % 3 === 1)
    const zs = koli.positions.filter((_, i) => i % 3 === 2)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(KOLI.beam * 0.95)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(KOLI.beam * 1.45) // the cabin roof's overhang and the rail
    expect(Math.min(...ys)).toBeCloseTo(-KOLI.draft, 1)
    expect(Math.max(...ys)).toBeCloseTo(KOLI.mastTop, 1)
    // The bow's rake carries the stem a little past the nominal half length; the transom sits just inside the stern.
    expect(Math.max(...zs)).toBeGreaterThan(KOLI.length / 2)
    expect(Math.max(...zs)).toBeLessThan(KOLI.length / 2 + 1.1)
    expect(Math.min(...zs)).toBeGreaterThan(-KOLI.length / 2 - 0.5)
    // Everything is within the radius the cull and the placement use.
    for (let i = 0; i < xs.length; i++) expect(Math.hypot(xs[i]!, zs[i]!)).toBeLessThanOrEqual(KOLI_RADIUS)
    const sail = sailPart('near')
    for (let i = 0; i < sail.positions.length; i += 3) expect(Math.hypot(sail.positions[i]!, sail.positions[i + 2]!)).toBeLessThanOrEqual(SAIL_RADIUS)
    expect(Math.max(...sail.positions.filter((_, i) => i % 3 === 1))).toBeCloseTo(SAIL.freeboard + SAIL.mastHeight, 0)
  })

  it('face the outer planking outward and the deck up', () => {
    const geometry = koliGeometry('near')
    const position = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const unpaint = geometry.getAttribute('unpaint')
    let painted = 0
    for (let i = 0; i < position.count; i++) {
      if (unpaint.getX(i) > 0.5) continue
      painted++
      // A painted vertex is a flank or the transom: its normal points away from the centreline (x), or aft (-z) for the transom.
      // Which side the triangle is on: its own centroid, since a stem vertex sits on the centreline.
      const first = i - (i % 3)
      const side = Math.sign(position.getX(first) + position.getX(first + 1) + position.getX(first + 2)) || 1
      const out = normal.getX(i) * side + (normal.getZ(i) < -0.9 ? 1 : 0)
      expect(out, `painted vertex ${i} faces outward`).toBeGreaterThan(0)
    }
    expect(painted).toBeGreaterThan(100)
    // The baked colours are not white: only the planking carries the paint flag.
    const colour = geometry.getAttribute('color')
    for (let i = 0; i < position.count; i++) if (unpaint.getX(i) > 0.5) expect(colour.getX(i) + colour.getY(i) + colour.getZ(i), `baked vertex ${i}`).toBeLessThan(2.99)
  })

  it('makes variants that differ, so a cluster does not repaint one boat', () => {
    const [a, b] = [finish(koliPart('near', 0)), finish(koliPart('near', 1))]
    let different = 0
    const [ca, cb] = [a.getAttribute('color').array, b.getAttribute('color').array]
    for (let i = 0; i < Math.min(ca.length, cb.length); i++) if (ca[i] !== cb[i]) different++
    expect(different).toBeGreaterThan(100)
  })
})

describe('the mooring scatter', () => {
  const options = { count: 6, spread: 40, heading: 1, sail: 0.3 }
  it('is the same on every machine', () => {
    expect(mooring(10, 20, 5, options)).toEqual(mooring(10, 20, 5, options))
    expect(mooring(10, 20, 5, options)).not.toEqual(mooring(10, 20, 6, options))
  })
  it('keeps clear water between any two hulls and every boat inside the spread', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const boats = mooring(0, 0, seed, options)
      expect(boats.length).toBeGreaterThanOrEqual(4)
      for (const [i, a] of boats.entries()) {
        expect(Math.hypot(a.x, a.z)).toBeLessThanOrEqual(options.spread + 1e-6)
        for (const b of boats.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(boatRadius(a.kind) * a.scale + boatRadius(b.kind) * b.scale)
      }
    }
  })
})
