// A small sailboat for the bay (M4 S7), adapted from runek's `Sailboat` (packages/components/src/Sailboat.tsx, MIT,
// Copyright (c) 2026 nullorder): the same station-built hull (a pointed bow, a transom stern, a V section whose breadth and
// keel line come from `sin(pi t)` curves), the same mast, boom and swung-out mainsail — with a jib added and the whole
// boat written as geometry for an InstancedMesh, not as four meshes and three materials. runek's bob (`clock.elapsedTime`)
// is dropped: the boats ride the sea's own swell (ride.ts). The hull's planking is painted by the instance colour.
//
// Local frame as runek's: +z is the bow, the waterline at y = 0, the deck at +freeboard and the keel at -draft. Metres at
// the nominal length SAIL.length (runek's own 5.5 m: a dinghy-cruiser; the instance's scale takes it up to a small yacht).
import { box, finish, flag, hex, part, painted, quad, rod, shade, solid, tri, type Part, type Vec } from './kit'

export const SAIL = { length: 5.5, beam: 2, freeboard: 0.5, draft: 0.6, mastHeight: 4.6, boomLength: 3.2 } as const

/** The hull colours a sailboat may be painted: white, navy, cream, a pale blue. */
export const SAIL_HULLS: readonly number[] = [0xf2efe6, 0x1b3a63, 0xe6d9b4, 0x8fb4cf]

export type SailLod = 'near' | 'far'

const DECK = 0x9a7b55
const MAST = 0xcfc7b4
const SAILCLOTH = 0xefe8d2

/** Builds the sailboat at one level of detail. */
export function sailPart(lod: SailLod): Part {
  const { length: L, beam: B, freeboard: fb, draft: dr, mastHeight: mastH, boomLength: boomL } = SAIL
  const p = part()
  const stations = lod === 'near' ? 14 : 7
  const t0 = 0.12
  const hbMult = (t: number): number => Math.sin(Math.PI * t) ** 0.6
  const rocker = (t: number): number => Math.sin(Math.PI * t) ** 0.5
  const st = Array.from({ length: stations }, (_, i) => {
    const t = t0 + (i / (stations - 1)) * (1 - t0)
    return { z: -L / 2 + (i / (stations - 1)) * L, hb: (B / 2) * hbMult(t), ky: -dr * rocker(t) }
  })
  const deck = solid(hex(DECK))
  const topside = painted(1)
  const below = painted(0.55)
  for (let i = 0; i < stations - 1; i++) {
    const [s, n] = [st[i]!, st[i + 1]!]
    for (const side of [-1, 1]) {
      const Ls: Vec = [side * s.hb, fb, s.z]
      const Ln: Vec = [side * n.hb, fb, n.z]
      // runek's hull is one flat panel a side from the rail to the keel; here a waterline point splits it into the painted
      // topside and the darker bottom, which is what lets a hull read as a hull.
      // The V section runs straight from the rail to the keel, so it crosses y = 0 at the fraction -ky / (fb - ky) of the rail's breadth.
      const Ks: Vec = [0, s.ky, s.z]
      const Kn: Vec = [0, n.ky, n.z]
      const Wsa: Vec = [side * s.hb * (-s.ky / (fb - s.ky)), 0, s.z]
      const Wna: Vec = [side * n.hb * (-n.ky / (fb - n.ky)), 0, n.z]
      quad(p, Ls, Ln, Wna, Wsa, topside, [side, 0.2, 0])
      quad(p, Wsa, Wna, Kn, Ks, below, [side, -0.6, 0])
    }
    // The deck, flat between the rails.
    quad(p, [-s.hb, fb, s.z], [s.hb, fb, s.z], [n.hb, fb, n.z], [-n.hb, fb, n.z], deck, [0, 1, 0])
  }
  // The transom.
  const s0 = st[0]!
  tri(p, [-s0.hb, fb, s0.z], [s0.hb, fb, s0.z], [0, s0.ky, s0.z], painted(0.85), [0, 0, -1])

  // The mast, a cabin hatch, the boom and the mainsail (swung out a touch, pivoting at the mast, as runek's is).
  const mastZ = 0.12 * L
  rod(p, [0, fb, mastZ], [0, fb + mastH, mastZ], 0.06, 0.04, lod === 'near' ? 6 : 4, solid(hex(MAST)))
  if (lod === 'near') box(p, [-0.38, fb, -0.55], [0.38, fb + 0.3, 0.45], solid(hex(0xd9d0b8)), '-y')
  const boomAngle = 0.2
  const goose = 0.7
  const swing = (v: Vec): Vec => [v[0] * Math.cos(boomAngle) + v[2] * Math.sin(boomAngle), v[1], -v[0] * Math.sin(boomAngle) + v[2] * Math.cos(boomAngle)]
  const move = (v: Vec): Vec => {
    const r = swing(v)
    return [r[0], r[1] + fb, r[2] + mastZ]
  }
  rod(p, move([0, goose, 0]), move([0, goose, -boomL]), 0.04, 0.04, lod === 'near' ? 5 : 3, solid(hex(MAST)))
  const cloth = solid(hex(SAILCLOTH))
  const clothBack = solid(shade(hex(SAILCLOTH), 0.82))
  const head = move([0, mastH, 0])
  const tack = move([0, goose, 0])
  const clew = move([0, goose, -boomL])
  const nrm = (a: Vec, b: Vec, c: Vec): Vec => {
    const u: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v: Vec = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  }
  flag(p, head, tack, clew, cloth, clothBack, nrm(head, tack, clew))
  // A jib from the masthead to the bow (new here: runek's boat sails main only).
  const bow: Vec = [0, fb + 0.25, L / 2 - 0.15]
  const jibHead: Vec = [0, fb + mastH * 0.9, mastZ + 0.05]
  const jibClew: Vec = [0.18, fb + 0.45, mastZ + 0.9]
  flag(p, jibHead, bow, jibClew, cloth, clothBack, nrm(jibHead, bow, jibClew))
  return p
}

export const sailGeometry = (lod: SailLod) => finish(sailPart(lod))

/** Where a lantern hangs: on the mast, over the deck. */
export const SAIL_LANTERN: Vec = [0, SAIL.freeboard + 2.2, 0.12 * SAIL.length]

/** The boat's radius from its origin (m), for culling and for the placement's clearances. */
export const SAIL_RADIUS = 3.6
