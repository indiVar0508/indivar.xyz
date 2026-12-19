// A shrub and its bougainvillea bracts (M4 S4): lobed, leafy silhouettes rather than green rocks.
//
// The bed is 2,528 foliage placements, so this is where the triangle budget is spent: the near shrub is five overlapping
// lobes whose rims are pushed in and out, plus eight leaf cards standing out of the crown to break the outline (132
// triangles); the far one is a single lobe with one leaf card (24). Both are built one unit tall with their base on y = 0,
// which is what the median's placement assumes, and both keep the vertex ramp — dark where the mass meets the bed, light on
// its exposed tops, each lobe carrying its own warm or cool cast — that made the bed read as bushes.
//
// The bougainvillea's bracts are a separate geometry in the same unit space: they ride the shrub's own instance matrix, and
// take the same wind flexibility at their height, so they stay attached to the branches while the bed moves under them.
import { rng } from '@runek/core'
import { PLANT_LOOK } from './look'
import { add, append, boundsOf, finish, lobe, octahedron, part, quad, shade, transform, type Part, type Vec } from './geom'

export type PlantLod = 'near' | 'far'

const LOOK = PLANT_LOOK
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** The shrub's nominal lobes (before the unit normalisation): centre, radii, and a size up the crown. */
const LOBES: { at: Vec; radii: Vec }[] = [
  { at: [0, 0.3, 0], radii: [0.5, 0.33, 0.5] },
  { at: [0.22, 0.46, -0.12], radii: [0.32, 0.26, 0.32] },
  { at: [-0.2, 0.42, 0.14], radii: [0.3, 0.25, 0.3] },
  { at: [0.04, 0.58, -0.18], radii: [0.24, 0.22, 0.24] },
  { at: [-0.06, 0.56, 0.16], radii: [0.22, 0.2, 0.22] },
]

/** The unit-space scale and offset a shrub's (and its bracts') geometry is built with. */
export interface ShrubFrame {
  scale: Vec
  offset: Vec
}

/**
 * A shrub's geometry, one unit tall and one across, base on y = 0. `seed` moves the lobes' rims and the leaf cards; the
 * near LOD keeps five lobes and eight cards, the far one a lobe and a card (it is a silhouette at that range).
 */
export function shrubGeometry(lod: PlantLod = 'near', seed = 1): Part {
  const next = rng(seed)
  const lobes = part()
  const lobesUsed = lod === 'near' ? LOBES : [LOBES[0]!]
  lobesUsed.forEach((lobeAt, i) => {
    const tint = i % 2 === 0 ? LOOK.ramp.warm : LOOK.ramp.cool
    lobe(
      lobes,
      lobeAt.at,
      lobeAt.radii,
      // A 12% push in and out per vertex: a bush's uneven rim, not a sphere's.
      () => (next() - 0.5) * 0.24,
      (x, y) => {
        // The vertex colour is the RAMP only: the green itself is the instance's colour (medianLook.ts's colourOf), and
        // the shader multiplies the two. Painting the green here as well squared it — green × green — and a bed meant to be
        // a hedge came out nearly black.
        const value = LOOK.ramp.base + (LOOK.ramp.top - LOOK.ramp.base) * clamp01(y / 0.9) + (next() - 0.5) * LOOK.ramp.mottle
        return { colour: [value * tint[0], value * tint[1], value * tint[2]], wind: 0 }
      },
    )
  })
  const frame = frameOf(lobes)
  // The rim's leaves: cards that stand out of the crown and break its outline, the top ones loosest in the wind.
  const leaves = part()
  const cards = lod === 'near' ? 8 : 1
  for (let i = 0; i < cards; i++) {
    const angle = (i / cards) * Math.PI * 2 + next() * 0.5
    const reach = (lod === 'near' ? 0.32 : 0.3) + next() * 0.08
    const [rx, rz] = [Math.cos(angle), Math.sin(angle)]
    const low = 0.28 + next() * 0.16
    const tall = low + 0.14 + next() * 0.08
    const base: Vec = [rx * 0.18, low, rz * 0.18]
    const side: Vec = [-rz * 0.1, 0.04, rx * 0.1]
    // A long thin diamond standing out of the crown: the leaf whose rim breaks the shrub's outline. It leans out and up,
    // so it reads as a shoot rather than a spike, and its underside (the second copy) is painted darker.
    const tip: Vec = [rx * reach, tall, rz * reach]
    const lean: Vec = [rx * reach * 0.4, low + (tall - low) * 0.3, rz * reach * 0.4]
    // A leaf card's own shade over the instance's green, like the lobes' ramp (never the green itself).
    const green: Vec = [1.02 + next() * 0.16, 1.05 + next() * 0.18, 0.92 + next() * 0.14]
    const flex = 0.86 + next() * 0.1
    quad(leaves, base, add(lean, side), tip, add(lean, [-side[0], -side[1], -side[2]]), green, 0.78, shade(green, 1.06), green, shade(green, 0.94), 0.8, flex, 0.9)
    quad(leaves, add(lean, [-side[0], -side[1], -side[2]]), tip, add(lean, side), base, shade(green, 0.6), 0.78, shade(green, 0.66), shade(green, 0.7), shade(green, 0.6), 0.9, flex, 0.8)
  }
  transform(lobes, frame.scale, frame.offset, (x, y) => shrubFlex(y))
  transform(leaves, frame.scale, frame.offset)
  const shrub = part()
  append(shrub, lobes)
  append(shrub, leaves)
  return shrub
}

/** The shrub's unit frame from its lobes' nominal bounds: one unit tall, one across, base on y = 0, centred on x/z. */
function frameOf(lobes: Part): ShrubFrame {
  const [min, max] = boundsOf(lobes)
  const height = Math.max(0.001, max[1] - min[1])
  const across = Math.max(0.001, Math.max(max[0] - min[0], max[2] - min[2]))
  return { scale: [1 / across, 1 / height, 1 / across], offset: [-((min[0] + max[0]) / 2) / across, -min[1] / height, -((min[2] + max[2]) / 2) / across] }
}

/** How loose a shrub vertex is in the wind: still at the bed, looser up the crown. The bracts use the same function, so
 *  they move with the branch they grow on instead of sliding off it. */
export const shrubFlex = (y: number): number => 0.1 + 0.8 * clamp01(y) ** 1.4

/** The bracts' geometry in the shrub's unit space: flattened magenta lobes over the crown and on its driver-facing -x side. */
export function flowerGeometry(lod: PlantLod = 'near', seed = 1): Part {
  const next = rng(seed)
  const p = part()
  const count = lod === 'near' ? 6 : 2
  const places: { at: Vec; radii: Vec }[] = [
    { at: [-0.3, 0.82, -0.2], radii: [0.17, 0.08, 0.19] },
    { at: [-0.42, 0.9, 0.04], radii: [0.19, 0.085, 0.2] },
    { at: [-0.26, 0.98, 0.24], radii: [0.15, 0.07, 0.16] },
    { at: [-0.46, 1.02, -0.16], radii: [0.13, 0.06, 0.15] },
    { at: [-0.2, 1.08, 0.02], radii: [0.11, 0.055, 0.13] },
    { at: [-0.36, 1.12, 0.16], radii: [0.1, 0.05, 0.11] },
  ]
  for (let i = 0; i < count; i++) {
    const bract = places[i]!
    // The upper bracts take the palest tint: a cluster, not one flat pink.
    // The bracts' vertex colour is a brightness ramp with a pale tip; the magenta is the instance's colour (flowerColour).
    const pale = (i / count) * 0.5
    const colour = shade([0.86, 0.82, 0.9] as Vec, 1 + pale * 0.5)
    const jitter = 0.94 + next() * 0.12
    octahedron(
      p,
      bract.at,
      [bract.radii[0] * jitter, bract.radii[1] * jitter, bract.radii[2] * jitter],
      colour,
      shrubFlex(bract.at[1]),
    )
  }
  return p
}

/** A shrub's or a bract's triangles at a LOD, for the budgets (and the report). */
export function shrubTriangles(lod: PlantLod = 'near'): number {
  return finish(shrubGeometry(lod, 1)).getAttribute('position').count / 3
}

export function flowerTriangles(lod: PlantLod = 'near'): number {
  return finish(flowerGeometry(lod, 1)).getAttribute('position').count / 3
}
