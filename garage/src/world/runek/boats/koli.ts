// A Koli fishing boat for Back Bay (M4 S7): a long, low wooden hull with a raked bow, a low aft wheelhouse, a mast with a
// string of pennants, and crates and a net on the deck. Original geometry, no real vessel recreated.
//
// The hull's plan and sheer come from stations along the keel, the technique runek's `Sailboat` hull (MIT, Copyright (c)
// 2026 nullorder) uses — a breadth and a keel line per station, mirrored port and starboard — worked into a boat with a
// raked stem, a transom, a freeboard that rises toward the bow and a rail. runek's `Ship` hull generator is the reference
// for the banded skin (rows of quads between a station's cross-section nodes), written here for a planked hull of ten
// metres, not a three-master; none of its furnishing, rigging or materials is used.
//
// One geometry serves every colour of hull: the planking above the waterline is `paint` (the instance colour tints it) and
// everything else (the antifoul, the stripe, deck, cabin, rigging) is baked. Three baked variants differ in their stripe,
// cabin and pennants, so a cluster of boats does not repaint the same boat.
//
// Local frame: +z is the bow, y up, the waterline at y = 0, x across. Metres, at the nominal length KOLI.length.
import { rng } from '@runek/core'
import { box, finish, flag, hex, part, painted, quad, rod, shade, solid, tri, type Part, type Vec } from './kit'

/** The nominal boat, metres. The instance's scale takes it up or down a little. */
export const KOLI = { length: 9, beam: 2.7, draft: 0.55, deck: 0.5, mastTop: 5.9, mastZ: 1.15 } as const

/** The hull colours the app may paint a Koli boat: blue, red, mustard, green, teal and a faded white — the harbour's own. */
export const KOLI_HULLS: readonly number[] = [0x1f5fa8, 0xc4302b, 0xdba02a, 0x2a8a55, 0x16868a, 0xe6e0cf, 0x2b6cb0, 0xb8452c]

export type KoliLod = 'near' | 'far'

/** The three baked variants' own colours: stripe at the rail, the cabin walls and roof, and a pennant palette. */
const VARIANTS = [
  { rail: 0xf1ead6, cabin: 0xe9e1c8, roof: 0x1f5fa8, inner: 0xcdbf9a, flags: [0xd93b2f, 0xf2b01e, 0x2c9a55, 0xe7e1d0] },
  { rail: 0xe8b82a, cabin: 0xdcd2b8, roof: 0xb8352b, inner: 0xc9b48a, flags: [0xf2b01e, 0x1f6fb5, 0xd93b2f, 0xf06a1f] },
  { rail: 0xd8d2c0, cabin: 0x9ec3c9, roof: 0xf0efe6, inner: 0xbfae86, flags: [0x2c9a55, 0xd93b2f, 0xf2b01e, 0x1f6fb5] },
] as const
export const KOLI_VARIANTS = VARIANTS.length

const ANTIFOUL = 0x5a1f1b
const DECK = 0x8a6a47
const DECK_WORN = 0x7a5c3d
const WOOD = 0x6b4a2f
const HATCH = 0x9b7a52
const GLASS = 0x2a3b45
const NET = 0x5f7568
const CRATES = [0xd8602a, 0x2b6cb0, 0xc9c0a8, 0x3a8a5a]

// The hull's plan, sheer and keel, as functions of t, 0 at the transom and 1 at the stem.
/** The beam fraction at t: a broad quarter, full amidships, then a long fine bow. */
const breadth = (t: number): number => (t < 0.42 ? 0.7 + 0.3 * Math.sin(((Math.PI / 2) * t) / 0.42) : Math.max(0, Math.cos((Math.PI / 2) * ((t - 0.42) / 0.58))) ** 0.8)
/** The gunwale's height above the waterline: lowest just aft of amidships, rising to a high bow and a little at the stern. */
const sheer = (t: number): number => 1.02 + 0.92 * t ** 3.2 + 0.26 * (1 - t) ** 2
/** The keel's depth below the waterline: the full draft aft, cut away forward. */
const keel = (t: number): number => -KOLI.draft * (1 - 0.92 * t ** 3.5)
/** How far (m) a node at height fraction `h` (0 keel, 1 gunwale) is pushed along z to rake the stem and the transom. */
const rake = (t: number, h: number): number => 0.95 * h * t ** 2.2 - 0.16 * h * (1 - t) ** 2

type Row = { paint: 'antifoul' | 'paint' | 'rail' }

/** One station's cross-section, outermost first: where each node is (x for the starboard side) and its height fraction. */
function section(t: number): { x: number; y: number; h: number }[] {
  const hb = (KOLI.beam / 2) * breadth(t)
  const k = keel(t)
  const s = sheer(t)
  const span = s - k
  const node = (x: number, y: number) => ({ x, y, h: (y - k) / span })
  return [node(0, k), node(hb * 0.78, k * 0.42), node(hb * 0.955, 0), node(hb, s * 0.46), node(hb, s * 0.8), node(hb, s)]
}
const ROWS: Row[] = [{ paint: 'antifoul' }, { paint: 'antifoul' }, { paint: 'paint' }, { paint: 'paint' }, { paint: 'rail' }]

/** Builds one baked variant of the Koli boat at one level of detail. */
export function koliPart(lod: KoliLod, variant = 0, seed = 1): Part {
  const look = VARIANTS[((variant % VARIANTS.length) + VARIANTS.length) % VARIANTS.length]!
  const next = rng(seed * 7919 + variant)
  const p = part()
  const stations = lod === 'near' ? 15 : 8
  const ts = Array.from({ length: stations }, (_, i) => i / (stations - 1))
  const L = KOLI.length
  const zAt = (t: number, h: number): number => -L / 2 + t * L + rake(t, h)
  const antifoul = solid(hex(ANTIFOUL))
  const rail = solid(hex(look.rail))
  const skin = (row: Row, shadeBy: number) => (row.paint === 'antifoul' ? antifoul : row.paint === 'rail' ? rail : painted(shadeBy))
  const deckY = KOLI.deck
  // The deck's own height fraction at a station: the raked stem sits further forward higher up, so the deck's end must follow it.
  const hDeck = (t: number): number => (deckY - keel(t)) / (sheer(t) - keel(t))

  // The outer skin: a quad a row between neighbouring stations, mirrored. Under the waterline the far boat merges the two
  // antifoul rows, which nobody sees (the sea is over them).
  for (let i = 0; i < ts.length - 1; i++) {
    const [ta, tb] = [ts[i]!, ts[i + 1]!]
    const [sa, sb] = [section(ta), section(tb)]
    for (let r = 0; r < ROWS.length; r++) {
      if (lod === 'far' && r === 1) continue
      const r0 = lod === 'far' && r === 0 ? 0 : r
      const r1 = lod === 'far' && r === 0 ? 2 : r + 1
      // A touch of shade along the planking, so a long flank is not one flat tone.
      const shadeBy = 0.9 + 0.1 * Math.sin(i * 1.7 + r)
      for (const side of [-1, 1]) {
        const at = (s: { x: number; y: number; h: number }[], t: number, n: number): Vec => [side * s[n]!.x, s[n]!.y, zAt(t, s[n]!.h)]
        const A = at(sa, ta, r0)
        const B = at(sb, tb, r0)
        const C = at(sb, tb, r1)
        const D = at(sa, ta, r1)
        quad(p, A, B, C, D, skin(ROWS[r]!, shadeBy), [side, 0, 0])
      }
    }
  }

  // The transom: the stern's flat face, from the keel to the rail.
  {
    const s = section(0)
    for (let r = 0; r < ROWS.length; r++) {
      const A: Vec = [-s[r]!.x, s[r]!.y, zAt(0, s[r]!.h)]
      const B: Vec = [s[r]!.x, s[r]!.y, zAt(0, s[r]!.h)]
      const C: Vec = [s[r + 1]!.x, s[r + 1]!.y, zAt(0, s[r + 1]!.h)]
      const D: Vec = [-s[r + 1]!.x, s[r + 1]!.y, zAt(0, s[r + 1]!.h)]
      if (lod === 'far' && r === 1) continue
      quad(p, A, B, C, D, skin(ROWS[r]!, 1), [0, 0, -1])
    }
  }

  // The rail, the bulwark's inside and the deck.
  const inner = solid(hex(look.inner))
  const wood = solid(hex(WOOD))
  for (let i = 0; i < ts.length - 1; i++) {
    const [ta, tb] = [ts[i]!, ts[i + 1]!]
    const [sa, sb] = [section(ta), section(tb)]
    const [ha, hb] = [sa[5]!, sb[5]!]
    for (const side of [-1, 1]) {
      const topA: Vec = [side * ha.x, ha.y, zAt(ta, 1)]
      const topB: Vec = [side * hb.x, hb.y, zAt(tb, 1)]
      const inA: Vec = [side * ha.x * 0.93, ha.y, zAt(ta, 1)]
      const inB: Vec = [side * hb.x * 0.93, hb.y, zAt(tb, 1)]
      const floorA: Vec = [side * ha.x * 0.9, deckY, zAt(ta, hDeck(ta))]
      const floorB: Vec = [side * hb.x * 0.9, deckY, zAt(tb, hDeck(tb))]
      // The rail's top, and the bulwark's inner face looking across the boat.
      quad(p, topA, topB, inB, inA, wood, [0, 1, 0])
      if (lod === 'near' || i % 2 === 0) quad(p, inA, inB, floorB, floorA, inner, [-side, 0, 0])
    }
    // The deck: three strips of planking, the middle one a different weathering.
    const edges = (s: typeof sa): number[] => {
      const w = s[5]!.x * 0.9
      return [-w, -w / 3, w / 3, w]
    }
    const [ea, eb] = [edges(sa), edges(sb)]
    const strips = lod === 'near' ? 3 : 1
    for (let k = 0; k < strips; k++) {
      const [k0, k1] = strips === 1 ? [0, 3] : [k, k + 1]
      const paint = solid(hex(k === 1 ? DECK_WORN : DECK))
      quad(p, [ea[k0]!, deckY, zAt(ta, hDeck(ta))], [eb[k0]!, deckY, zAt(tb, hDeck(tb))], [eb[k1]!, deckY, zAt(tb, hDeck(tb))], [ea[k1]!, deckY, zAt(ta, hDeck(ta))], paint, [0, 1, 0])
    }
  }

  // The wheelhouse: a small cabin aft with a roof that overhangs, dark windows and a pipe.
  const cabinZ = -L * 0.3
  const [cw, cl, ch] = [0.78, 1.0, 1.4]
  box(p, [-cw, deckY, cabinZ - cl], [cw, deckY + ch, cabinZ + cl], solid(hex(look.cabin)), '-y')
  box(p, [-cw - 0.18, deckY + ch, cabinZ - cl - 0.18], [cw + 0.18, deckY + ch + 0.09, cabinZ + cl + 0.28], solid(hex(look.roof)), '-y')
  const glass = solid(hex(GLASS))
  const wy = [deckY + 0.55, deckY + 1.12]
  // The front (toward the bow) and the two sides, each window pushed 1 cm off the wall so it does not z-fight.
  quad(p, [-cw * 0.7, wy[0]!, cabinZ + cl + 0.01], [cw * 0.7, wy[0]!, cabinZ + cl + 0.01], [cw * 0.7, wy[1]!, cabinZ + cl + 0.01], [-cw * 0.7, wy[1]!, cabinZ + cl + 0.01], glass, [0, 0, 1])
  if (lod === 'near') {
    for (const side of [-1, 1]) quad(p, [side * (cw + 0.01), wy[0]!, cabinZ - cl * 0.5], [side * (cw + 0.01), wy[0]!, cabinZ + cl * 0.6], [side * (cw + 0.01), wy[1]!, cabinZ + cl * 0.6], [side * (cw + 0.01), wy[1]!, cabinZ - cl * 0.5], glass, [side, 0, 0])
    // The exhaust stack on the cabin roof.
    rod(p, [0.4, deckY + ch + 0.09, cabinZ - 0.5], [0.4, deckY + ch + 0.75, cabinZ - 0.5], 0.09, 0.07, 6, solid(hex(0x3a3a3c)))
  }

  // The hatch cover amidships and, in the near boat, the cargo: crates, a heap of net and a basket.
  const midZ = -L * 0.02
  box(p, [-0.62, deckY, midZ - 0.8], [0.62, deckY + 0.16, midZ + 0.8], solid(hex(HATCH)), '-y')
  if (lod === 'near') {
    const spots: [number, number][] = [
      [-0.62, 1.7],
      [0.58, 1.95],
      [-0.5, 2.7],
      [0.45, -1.15],
    ]
    spots.forEach(([x, z], i) => {
      const grow = 0.34 + next() * 0.12
      const colour = CRATES[Math.floor(next() * CRATES.length)]!
      box(p, [x - 0.28, deckY, z - 0.2], [x + 0.28, deckY + grow, z + 0.2], solid(hex(colour)), '-y')
      if (i === 0) box(p, [x - 0.26, deckY + grow, z - 0.18], [x + 0.26, deckY + grow + 0.28, z + 0.18], solid(hex(CRATES[(i + 1) % CRATES.length]!)), '-y')
    })
    // A heap of net on the foredeck: a squashed ten-sided mound.
    const net = solid(hex(NET))
    const cx = 0.1
    const cz = 3.1
    const ring = 7
    const top: Vec = [cx, deckY + 0.34, cz]
    for (let k = 0; k < ring; k++) {
      const [a0, a1] = [(k / ring) * Math.PI * 2, ((k + 1) / ring) * Math.PI * 2]
      const [r0, r1] = [0.5 + 0.12 * next(), 0.5 + 0.12 * next()]
      tri(p, top, [cx + Math.cos(a0) * r0, deckY, cz + Math.sin(a0) * r0 * 0.8], [cx + Math.cos(a1) * r1, deckY, cz + Math.sin(a1) * r1 * 0.8], net, [Math.cos((a0 + a1) / 2), 0.6, Math.sin((a0 + a1) / 2)])
    }
  }

  // The mast with a stay and a string of pennants to the bow and the stern, and a flag at its head.
  const mastBase: Vec = [0, deckY, KOLI.mastZ]
  const mastTop: Vec = [0, KOLI.mastTop, KOLI.mastZ]
  rod(p, mastBase, mastTop, 0.075, 0.045, lod === 'near' ? 6 : 4, solid(hex(WOOD)))
  const pennants = look.flags.map((c) => solid(hex(c)))
  const string = (from: Vec, to: Vec): void => {
    const count = lod === 'near' ? 6 : 3
    for (let i = 0; i < count; i++) {
      const t0 = (i + 0.15) / count
      const t1 = (i + 0.85) / count
      const a = [from[0] + (to[0] - from[0]) * t0, from[1] + (to[1] - from[1]) * t0, from[2] + (to[2] - from[2]) * t0] as Vec
      const b = [from[0] + (to[0] - from[0]) * t1, from[1] + (to[1] - from[1]) * t1, from[2] + (to[2] - from[2]) * t1] as Vec
      const drop = 0.34
      const c: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - drop, (a[2] + b[2]) / 2]
      const paint = pennants[i % pennants.length]!
      // The string's own plane carries the pennant hanging in the line's vertical plane; the wind turns it a little.
      flag(p, a, b, c, paint, solid(shade(paint.colour, 0.72)), [1, 0, 0])
    }
  }
  string([0, KOLI.mastTop - 0.1, KOLI.mastZ], [0, sheer(1) - 0.2, zAt(1, 1) - 0.12])
  string([0, KOLI.mastTop - 0.1, KOLI.mastZ], [0, deckY + 1.3, cabinZ - cl - 0.1])
  // The flag at the head: saffron over green.
  const head = KOLI.mastTop
  flag(p, [0, head, KOLI.mastZ], [0, head - 0.3, KOLI.mastZ - 0.7], [0, head - 0.3, KOLI.mastZ], solid(hex(0xf08a1e)), solid(hex(0xb8641a)), [1, 0, 0])
  return p
}

/** The geometry of a Koli boat: its level of detail, baked variant and (for the cargo's little differences) seed. */
export const koliGeometry = (lod: KoliLod, variant = 0, seed = 1) => finish(koliPart(lod, variant, seed))

/** Where a lantern hangs on a Koli boat, in the boat's own frame: at the mast, above the deck. */
export const KOLI_LANTERN: Vec = [0, 3.6, KOLI.mastZ + 0.1]

/** The Koli boat's radius from its origin (m): what the placement keeps clear and what the cull test uses. */
export const KOLI_RADIUS = 5.6
