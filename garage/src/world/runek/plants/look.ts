// The planting's own palette (M4 S4), self-contained so these builders could be contributed to runek as they stand.
// Everything is sRGB; the builders convert to the working space.
//
// S4's colour fix: the median's bed used to be four greens with a bright `#91ac48` among them, lit by a 1.45 crown
// multiplier and a warm-yellow lobe cast. In linear light that top came out as a neon lime. These greens are real foliage
// greens (hue 88-100°, never more yellow than that) and the crown multiplier is small enough that the sunlit tops stay
// under a bleached leaf's brightness.
export const PLANT_LOOK = {
  /** The bed's greens, from a shaded hedge to a sunlit one: the same species in four lights, not four plants. */
  greens: [0x33502a, 0x40612f, 0x4d7238, 0x587c40],
  /** The ramp every cluster's vertices carry over its instance's green: dark where it meets the bed, light on its tops. */
  ramp: {
    base: 0.62,
    top: 1.22,
    mottle: 0.09,
    /** Each lobe's own warm or cool cast. Both stay near 1: a cast is a tint, not a second colour. */
    warm: [1.06, 1, 0.93] as const,
    cool: [0.9, 1, 1.07] as const,
  },
  /** A palm's fronds: young, green, and the sun-bleached old ones that hang lowest; the underside is painted this much
   *  darker than the upper face, so a crown read from the road is not one flat sheet. */
  frond: {
    young: 0x3d6330,
    mid: 0x486d35,
    old: 0x8a875b,
    rib: 0x59753a,
    underside: 0.6,
    coconut: 0x5d4a2a,
  },
  /** The bougainvillea's bracts: raspberry and fuchsia, with a pale tip on the highest lobes. */
  flower: {
    bracts: [0xb01a56, 0xc2185b, 0xd62a6e, 0xe04a86],
    tip: 0xf2a6c0,
  },
  /** Trunks: the coconut palm's ringed grey-brown, the ashoka's darker bark. */
  bark: { palm: 0x6b5b46, ashoka: 0x4c3f30 },
  /** The ashoka: a dark column with the lightest, yellowest new growth at its apex. */
  ashoka: { crown: [0x2c4a2b, 0x35552c, 0x263f22], fresh: 0x62803c, underside: 0.62 },
} as const
