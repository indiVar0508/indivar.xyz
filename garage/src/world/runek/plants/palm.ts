// A coconut palm (M4 S4), after runek's `Palm` frond technique (oss/runek/packages/components/src/Palm.tsx): fronds grown on
// a golden angle with an age-dependent arch, each a curved rachis carrying leaflets that leave it at a forward angle and
// droop under their own weight, a leaning bowed trunk with rings, a crown knot and a few coconuts.
//
// Adapted to our budget rather than copied whole: runek's 16 fronds × 22 leaflets is 1,856 triangles in the crown alone.
// Here the near LOD is 12 fronds × 7 leaflets a side (1,056 crown triangles), the far LOD 6 fronds of plain tapered strips
// (~112 in all). Both LODs are built at the same crown height and lean, so a tree swapping between them does not jump.
//
// Every leaflet is two-sided, its underside painted darker (TREE's `underside`), so a crown seen from the road is not one
// flat sheet and never disappears from below. `windFlex` is 0 at the base and 1 at a leaflet's tip: the shader's job
// (wind.ts) is only to say how far a "1" goes today.
import { rng } from '@runek/core'
import { PLANT_LOOK } from './look'
import { add, cross, finish, leaf, linear, mix, norm, part, quad, scale, shade, lobe, type Part, type Vec } from './geom'

/** How tall the geometry is built (m): the median scales an instance by the tree's height over this. */
export const PALM_BUILT = 5.9

export type PlantLod = 'near' | 'far'

const GOLDEN = Math.PI * (3 - Math.sqrt(5))

/** A trunk vertex's flexibility: nearly nothing at the root, a hand's width at the crown. */
const trunkFlex = (y: number, height: number): number => 0.03 + 0.26 * clamp01(y / Math.max(height, 0.001)) ** 2

/** The palm's parts: the whole tree in one part (one InstancedMesh draws it). */
export function palmGeometry(lod: PlantLod = 'near', seed = 1): Part {
  const next = rng(seed)
  const leaf = PLANT_LOOK.frond
  const bark = linear(PLANT_LOOK.bark.palm)
  const young = linear(leaf.young)
  const mid = linear(leaf.mid)
  const old = linear(leaf.old)
  const under = leaf.underside
  const p = part()
  // The trunk's lean and its bow, from the seed: the crown is offset along a direction of its own, and the trunk's own
  // middle bulges a little the other way (a coconut palm leans out over the road).
  const leanYaw = next() * Math.PI * 2
  const lean = 0.12 + next() * 0.16
  const crownY = 4.75 + next() * 0.12
  const crown: Vec = [Math.cos(leanYaw) * lean * crownY, crownY, Math.sin(leanYaw) * lean * crownY]
  trunk(p, crown, bark, lod === 'near' ? 6 : 4, lod === 'near' ? 7 : 4, next)
  const fronds = lod === 'near' ? 14 : 8
  for (let i = 0; i < fronds; i++) {
    const age = fronds > 1 ? i / (fronds - 1) : 0.5
    const yaw = i * GOLDEN + (next() - 0.5) * 0.4
    // A coconut crown is an umbrella: the youngest fronds climb briefly and arch over, the middle ones leave nearly level and
    // fall away outward, the oldest hang almost straight down. So the heading a frond ends at (`tipAngle`) is below the
    // horizontal for every frond, and the bend is whatever takes its launch angle there.
    const rise = 0.78 - 0.9 * age + (next() - 0.5) * 0.2
    const tipAngle = -0.5 - 0.95 * age ** 0.85 + (next() - 0.5) * 0.16
    const bend = rise - tipAngle
    const length = (3.0 + 0.7 * age) * (0.9 + next() * 0.2)
    const tint = 0.92 + next() * 0.16
    // Young fronds are green, old ones sun-bleach to a grey-yellow, the underside of each a shade under its upper face.
    const green = mix(mid, old, age ** 1.4 * 0.55)
    const colour = shade(mix(young, green, clamp01(age * 2.2)), tint)
    const root = add(crown, [Math.cos(yaw) * 0.16, 0.1, Math.sin(yaw) * 0.16])
    if (lod === 'near') frond(p, root, yaw, rise, bend, length, colour, shade(colour, under), next)
    else strip(p, root, yaw, rise, bend, length, shade(colour, 0.82), shade(colour, under * 0.82))
  }
  // The knot the fronds grow out of, dark under them.
  lobe(
    p,
    [crown[0], crown[1] + 0.08, crown[2]],
    [0.3, 0.22, 0.3],
    () => 0,
    () => ({ colour: shade(linear(leaf.rib), 0.55), wind: 0.5 }),
  )
  // Three coconuts under the crown, on the side it leans away from.
  const nuts = lod === 'near' ? 3 : 0
  const coconut = linear(leaf.coconut)
  for (let i = 0; i < nuts; i++) {
    const a = (i / nuts) * Math.PI * 2 + leanYaw + 0.6
    lobe(
      p,
      [crown[0] + Math.cos(a) * 0.24, crown[1] - 0.12 - 0.04 * i, crown[2] + Math.sin(a) * 0.24],
      [0.11, 0.11, 0.11],
      () => 0,
      () => ({ colour: coconut, wind: 0.62 }),
    )
  }
  return p
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/**
 * The trunk: a quadratic Bézier from the root to the crown, a ring a segment, its radius tapering to the crown. Each ring is
 * a shade darker than the one before it, so a driver sees the bands of a palm trunk rather than a bare tube.
 */
function trunk(p: Part, crown: Vec, bark: Vec, sides: number, segments: number, next: () => number): void {
  const side: Vec = norm([-crown[2], 0, crown[0]])
  const ctrl: Vec = [crown[0] * 0.18, crown[1] * 0.55, crown[2] * 0.18]
  const at = (t: number): Vec => {
    const u = 1 - t
    return [2 * u * t * ctrl[0] + t * t * crown[0], 2 * u * t * ctrl[1] + t * t * crown[1], 2 * u * t * ctrl[2] + t * t * crown[2]]
  }
  const rings: { centre: Vec; corners: Vec[]; dark: number }[] = []
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const centre = i === 0 ? [0, 0, 0] as Vec : at(t)
    const a = at(Math.max(0, t - 0.02))
    const b = at(Math.min(1, t + 0.02))
    const tangent = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]])
    // A ring is a shade darker than the segment under it, and its radius is bumped a little: the bands of a palm's trunk.
    const radius = (0.2 - 0.1 * t) * (i % 2 === 0 ? 1.05 : 0.97) * (0.98 + next() * 0.04)
    // One fixed sideways reference (perpendicular to the lean) for every ring: switching reference near the vertical
    // base twisted the first rings a quarter turn against the rest, an hourglass in the trunk.
    const d = side[0] * tangent[0] + side[1] * tangent[1] + side[2] * tangent[2]
    const right = norm([side[0] - tangent[0] * d, side[1] - tangent[1] * d, side[2] - tangent[2] * d])
    const forward = norm(cross(right, tangent))
    const corners: Vec[] = []
    for (let s = 0; s < sides; s++) {
      const angle = (s / sides) * Math.PI * 2
      corners.push(add(centre, add(scale(right, Math.cos(angle) * radius), scale(forward, Math.sin(angle) * radius))))
    }
    rings.push({ centre, corners, dark: i % 2 === 0 ? 0.82 : 1 })
  }
  for (let i = 0; i < segments; i++) {
    const a = rings[i]!
    const b = rings[i + 1]!
    const fa = trunkFlex(a.centre[1], crown[1])
    const fb = trunkFlex(b.centre[1], crown[1])
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides
      quad(p, a.corners[s]!, a.corners[s1]!, b.corners[s1]!, b.corners[s]!, shade(bark, a.dark), fa, shade(bark, a.dark), shade(bark, b.dark), shade(bark, b.dark), fa, fb, fb)
    }
  }
}

/** A frond-local point, in the frond's own (along, up, across) frame, placed in the tree. */
function frame(root: Vec, yaw: number) {
  const out: Vec = [Math.cos(yaw), 0, Math.sin(yaw)]
  const side: Vec = [-Math.sin(yaw), 0, Math.cos(yaw)]
  return (along: number, up: number, across: number): Vec => [
    root[0] + out[0] * along + side[0] * across,
    root[1] + up,
    root[2] + out[2] * along + side[2] * across,
  ]
}

/** The rachis's spine: `steps` samples of a heading that curls further down toward the tip. */
function spine(rise: number, bend: number, length: number, steps: number): { x: number; y: number; angle: number }[] {
  const points: { x: number; y: number; angle: number }[] = []
  let x = 0
  let y = 0
  const ds = length / steps
  for (let k = 0; k <= steps; k++) {
    const angle = rise - bend * (k / steps) ** 1.2
    points.push({ x, y, angle })
    // March along the heading at the segment's middle, so a coarse far-LOD spine still reaches the tip's droop.
    const mid = rise - bend * ((k + 0.5) / steps) ** 1.2
    x += Math.cos(mid) * ds
    y += Math.sin(mid) * ds
  }
  return points
}

const sample = (points: { x: number; y: number; angle: number }[], u: number) => {
  const n = points.length - 1
  const i = Math.min(Math.floor(u * n), n - 1)
  const t = u * n - i
  const a = points[i]!
  const b = points[i + 1]!
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: a.angle + (b.angle - a.angle) * t }
}

/** A near frond: its rachis ribbon and 7 leaflets a side, every leaflet a folded two-sided card. 88 triangles. */
function frond(p: Part, root: Vec, yaw: number, rise: number, bend: number, length: number, colour: Vec, under: Vec, next: () => number): void {
  const steps = 8
  const points = spine(rise, bend, length, steps)
  const at = frame(root, yaw)
  const rib = shade(colour, 0.86)
  const ribWidth = length * 0.016
  for (let k = 0; k < steps; k++) {
    const a = points[k]!
    const b = points[k + 1]!
    const wa = ribWidth * (1 - (0.7 * k) / steps)
    const wb = ribWidth * (1 - (0.7 * (k + 1)) / steps)
    const fa = 0.5 + 0.4 * (k / steps)
    const fb = 0.5 + 0.4 * ((k + 1) / steps)
    // The rachis is a narrow strip and stays one-sided: the leaflets either side of it carry the crown's coverage, and a
    // doubled rib is 16 triangles a frond of budget the crown needs more.
    quad(p, at(a.x, a.y, -wa), at(a.x, a.y, wa), at(b.x, b.y, wb), at(b.x, b.y, -wb), rib, fa, rib, rib, rib, fa, fb, fb)
  }
  const perSide = 9
  const longest = length * 0.5
  const tipColour = mix(colour, linear(PLANT_LOOK.frond.old), 0.25)
  for (let j = 0; j < perSide; j++) {
    const u = 0.12 + (0.86 * (j + 0.5)) / perSide
    const point = sample(points, u)
    // Leaflets are longest at the middle of the rachis and shorten to the tip, like a feather.
    const reach = longest * Math.sin(Math.PI * (0.15 + 0.85 * u)) ** 0.6 * (0.94 + next() * 0.12)
    const width = longest * 0.07
    const tangent: Vec = [Math.cos(point.angle), Math.sin(point.angle), 0]
    const below: Vec = [Math.sin(point.angle), -Math.cos(point.angle), 0]
    const flexBase = 0.5 + 0.42 * u
    for (const s of [-1, 1]) {
      const dir = (droop: number): Vec => {
        const v = add([0, 0, s * Math.cos(droop)], scale(below, Math.sin(droop)))
        return norm(add(scale(v, Math.cos(0.55)), scale(tangent, Math.sin(0.55))))
      }
      const inner = dir(0.6)
      const outer = dir(1.1)
      const base: Vec = [point.x, point.y, 0]
      const mid2 = add(base, scale(inner, reach * 0.5))
      const tip = add(mid2, scale(outer, reach * 0.5))
      const along = norm(add(tangent, scale(inner, -tangent[0] * inner[0] - tangent[1] * inner[1])))
      const spread = scale(along, width)
      const B = at(base[0], base[1], base[2])
      const L = at(mid2[0] + spread[0], mid2[1] + spread[1], mid2[2] + spread[2])
      const R = at(mid2[0] - spread[0], mid2[1] - spread[1], mid2[2] - spread[2])
      const T = at(tip[0], tip[1], tip[2])
      const flexTip = Math.min(1, flexBase + 0.1)
      leaf(p, B, L, T, R, mix(colour, tipColour, 0.35 + 0.3 * u), under, flexBase, flexBase + 0.06, flexTip, flexBase + 0.06)
    }
  }
}

/**
 * A far frond: its silhouette only — a tapered strip folded into a shallow V along the rachis (both wings hang below it, as
 * the leaflets do), two-sided, 16 triangles. Without the fold a far crown reads as flat paddles.
 */
function strip(p: Part, root: Vec, yaw: number, rise: number, bend: number, length: number, colour: Vec, under: Vec): void {
  const steps = 2
  const points = spine(rise, bend, length, steps)
  const at = frame(root, yaw)
  const half = [0.36, 0.32, 0.05]
  const flex = [0.5, 0.78, 1]
  for (const s of [-1, 1]) {
    for (let k = 0; k < steps; k++) {
      const a = points[k]!
      const b = points[k + 1]!
      const wa = length * half[k]!
      const wb = length * half[k + 1]!
      // The wing's outer edge sits lower than the rachis by half its width.
      leaf(p, at(a.x, a.y, 0), at(b.x, b.y, 0), at(b.x, b.y - wb * 0.5, s * wb), at(a.x, a.y - wa * 0.5, s * wa), colour, under, flex[k]!, flex[k + 1]!, flex[k + 1]!, flex[k]!)
    }
  }
}

/** The palm's triangle count at a LOD, for the budget checks (and the report). */
export function palmTriangles(lod: PlantLod = 'near'): number {
  return finish(palmGeometry(lod, 1)).getAttribute('position').count / 3
}
