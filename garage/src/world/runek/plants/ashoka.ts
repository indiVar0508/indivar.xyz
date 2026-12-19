// An ashoka (M4 S4): the median's other tree, a narrow column with drooping compound leaves. The bake grows one every 30-60 m
// alternating with the palms, 24 of them in the bed, and the review's note was that its crown was five stacked balls.
//
// Here the crown is a column of leaf sprays: on a short central stem, sprays at golden angles up the apex, each carrying
// three to four long leaves that leave it outward and hang down (their tips are their lowest points). The trunk and two
// branches are tapered rods; the new growth at the top is the lightest and yellowest. A near crown is 16 sprays; a far one
// eight single leaves, so it still reads as a dark column over the bed.
import { rng } from '@runek/core'
import { PLANT_LOOK } from './look'
import { add, cross, finish, leaf, linear, mix, norm, part, rod, scale, shade, type Part, type Vec, UP } from './geom'

export type PlantLod = 'near' | 'far'

/** How tall the tree is built (m): the median scales an instance by the tree's height over this. */
export const ASHOKA_BUILT = 4.32

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const GOLDEN = Math.PI * (3 - Math.sqrt(5))

/** The ashoka's own wind: still at the foot, loose at the top of the column. */
const crownFlex = (y: number): number => 0.16 + 0.72 * clamp01((y - 1.7) / 2.7) ** 1.3

export function ashokaGeometry(lod: PlantLod = 'near', seed = 1): Part {
  const next = rng(seed)
  const bark = linear(PLANT_LOOK.bark.ashoka)
  const crowns = PLANT_LOOK.ashoka.crown.map(linear)
  const fresh = linear(PLANT_LOOK.ashoka.fresh)
  const p = part()
  // The trunk and the two branches that hold the crown's column: a slim, slightly leaning stem, not a pole.
  const top: Vec = [0.03 + next() * 0.03, 2.05, 0.02 + next() * 0.02]
  rod(p, [0, 0, 0], top, 0.13, 0.09, lod === 'near' ? 6 : 4, bark, (y) => 0.03 + 0.1 * clamp01(y / 2), lod === 'near' ? 5 : 2)
  rod(p, add(top, [0, -0.15, 0]), [top[0] + 0.16, 2.9, top[2] - 0.07], 0.06, 0.035, lod === 'near' ? 4 : 3, bark, crownFlex, lod === 'near' ? 2 : 1)
  rod(p, add(top, [0, -0.3, 0]), [top[0] - 0.14, 2.75, top[2] + 0.1], 0.055, 0.03, lod === 'near' ? 4 : 3, bark, crownFlex, lod === 'near' ? 2 : 1)
  // The crown: a column of sprays from 2.0 m to the apex, longest and drooping most in the middle, new growth on top.
  const sprays = lod === 'near' ? 16 : 8
  const perSpray = lod === 'near' ? 4 : 1
  for (let i = 0; i < sprays; i++) {
    const t = sprays > 1 ? i / (sprays - 1) : 0.5
    const y = 1.95 + t * 2.3 + (next() - 0.5) * 0.1
    const angle = i * GOLDEN + (next() - 0.5) * 0.5
    const spread = 0.2 + 0.18 * Math.sin(Math.PI * t) + next() * 0.06
    const crown = crowns[i % crowns.length]!
    const freshShare = clamp01((y - 3.2) / 1.1)
    const leafColour = mix(shade(crown, 0.86 + 0.3 * clamp01((y - 1.8) / 2.6)), fresh, freshShare * 0.7)
    for (let j = 0; j < perSpray; j++) {
      const a = angle + (j - (perSpray - 1) / 2) * 0.62 + (next() - 0.5) * 0.2
      const out: Vec = [Math.cos(a), 0, Math.sin(a)]
      const length = (0.34 + 0.16 * Math.sin(Math.PI * t)) * (0.86 + next() * 0.28)
      const base: Vec = [0.02 + out[0] * spread * 0.25, y + (next() - 0.5) * 0.08, 0.01 + out[2] * spread * 0.25]
      // Out and down: the midrib droops, the tip is the leaf's lowest point. Sideways is the leaf's own across direction.
      const mid = add(base, [out[0] * length * 0.45, -length * 0.12, out[2] * length * 0.45])
      const tip = add(mid, [out[0] * length * 0.55, -length * 0.5, out[2] * length * 0.55])
      const across = scale(norm(cross(out, UP)), 0.05 + length * 0.06)
      const flexBase = crownFlex(y)
      leaf(
        p,
        base,
        add(mid, across),
        tip,
        add(mid, scale(across, -1)),
        leafColour,
        shade(leafColour, PLANT_LOOK.ashoka.underside),
        flexBase,
        Math.min(1, flexBase + 0.1),
        Math.min(1, flexBase + 0.22),
        Math.min(1, flexBase + 0.1),
      )
    }
  }
  return p
}

/** The ashoka's triangles at a LOD, for the budgets (and the report). */
export function ashokaTriangles(lod: PlantLod = 'near'): number {
  return finish(ashokaGeometry(lod, 1)).getAttribute('position').count / 3
}
