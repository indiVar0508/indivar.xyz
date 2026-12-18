// The people on Marine Drive's promenade (spec 2026-12-14 §4, "People"; M3 PE1). The sea face's 8 m promenade is the
// largest empty area in the opening view, and a promenade with nobody on it reads as a model. This bake places them: groups
// sitting on the sitting wall (most with their backs to the road, facing the sea, a few turned to talk), singles standing at
// the wall, walkers and joggers along the paving, and the promenade's own small furniture (benches and dustbins) on its road
// side. It writes them into area.json (PERSON numbers each) and the drive world draws them as instanced low-poly figures
// (src/world/People.tsx), so they add no shader program.
//
// Where they stand is the one fact the bake owns: the sea face's seaward kerb line (face.lines.kerb, already straightened),
// walked by station, offset seaward. A person is on the promenade — 0.35 m inside the kerb up to the wall's face — or seated
// on the wall's 0.6 m cap; never on the carriageway, the revetment or the water. The tests hold every committed person to
// that band (tools/world/people.test.ts).
//
// The stretch is busiest around the start and in the evening, as the brief has it: the groups are closer together in the
// opening 250 m either side of the spawn, and the world draws a share of them by day and all of them in the evening
// (src/world/People.tsx). Everything is seeded: one number, and the same promenade is placed on every bake.

import { mulberry32 } from '../../src/random.ts'
import { FIGURE_HEIGHT, SIT_REACH } from '../../src/world/figureSize.ts'
import { PROMENADE_HEIGHT, PROMENADE_WIDTH, WALL_ROLL, WALL_TOP, WALL_WIDTH } from './seaface.ts'
import type { Point, Polyline } from './polygon.ts'

/** The bake's seed: one number, and the promenade's people are placed the same way at every bake (a test holds it). */
export const PEOPLE_SEED = 20261217

/** `people` has this many numbers per person (src/world/format.ts), in this order. */
export const PERSON = 13
/** The poses `pose` in area.json encodes, in the order src/world/People.tsx builds them. */
export const POSES = ['sit', 'stand', 'walk', 'jog'] as const
export type Pose = (typeof POSES)[number]

/** The promenade's own bands (m from the seaward kerb): walkers keep clear of the kerb and of the wall's foot, the wall's
 *  cap is 0.6 m wide from the promenade's outer edge. */
export const WALK_BAND: readonly [number, number] = [1.9, 6.7]
export const STAND_BAND: readonly [number, number] = [6.9, 7.6]
export const SIT_LATERAL = [PROMENADE_WIDTH + 0.12, PROMENADE_WIDTH + WALL_WIDTH - 0.12] as const
/** How far inside the kerb the promenade's furniture stands (its road side), so it never blocks the walking band. */
export const FURNITURE_LATERAL = [0.55, 1.15] as const

/** The spacing (m) the brief asks for: a sitting group every 15–30 m and a walker every 10–20 m near the start, looser
 *  along the rest of the stretch. */
export const GROUP_GAP_NEAR = [15, 30] as const
export const GROUP_GAP_FAR = [20, 42] as const
export const WALK_GAP_NEAR = [10, 20] as const
export const WALK_GAP_FAR = [16, 34] as const
export const STAND_GAP = [55, 110] as const
export const JOG_GAP = [45, 80] as const
/** The opening stretch's own length either side of the spawn (m): denser there, as the brief has it. */
export const NEAR_START = 250
/** The furniture's spacing along the promenade (m): the brief's 40–80 m. */
export const FURNITURE_GAP = [40, 80] as const
/** The furniture kinds `street` in area.json encodes, in the order the world builds them. */
export const STREET_KINDS = ['bench', 'bin'] as const
/** `street` has this many numbers per piece: x, z, yaw, kind, length. */
export const STREET = 5

/** The clothing the bake draws from (sRGB hex). Tops are the whites and pastels of the city's shirts and kurtas, the deep
 *  reds, greens and blues of its saris and salwar kameez, and a few uniforms; bottoms are the dark trousers, jeans and the
 *  odd cream dhoti. A sari's lower half is its own colour (the bake sets both), so the drape is one deep colour. */
export const TOPS = {
  pale: [0xf2f0ea, 0xe6e9ec, 0xece4d4, 0xf0e2e0, 0xd9e2ea, 0xe8edda, 0xdfe4e6],
  pastel: [0xc6d7e6, 0xe6cfd4, 0xd6e2c8, 0xf0dfb8, 0xcfd3e8, 0xe9d3c2],
  deep: [0x8e1b2b, 0x14532d, 0x1e3a8a, 0x7c2d12, 0x5b1a4a, 0x14524f, 0x9a3412, 0x1f2937],
  uniform: [0xf5f5f2, 0xeaf0f6],
} as const;
export const BOTTOMS = {
  dark: [0x1c1f24, 0x2a2f38, 0x3b3f45, 0x24282e, 0x33383f],
  jeans: [0x2f3f53, 0x38495e, 0x27344a],
  light: [0xd9cfae, 0xcfc6a8, 0xe4dfd0],
} as const
/** A realistic South Asian skin-tone range, light to deep. Every figure's skin is one of these. */
export const SKINS = [0xf0c8a0, 0xe4b184, 0xd39a68, 0xc0854f, 0xa86b3d, 0x8f562f, 0x74432a, 0x5e3722] as const

/** One person on the promenade, as area.json carries it. */
export type Person = {
  /** Plan position (m) and the height its own origin stands at (its feet, or the wall's cap for a sitter). */
  x: number
  z: number
  y: number
  /** The direction it faces, as a rotation about +y (0 faces north, -z: a figure is built facing -z). */
  yaw: number
  pose: number
  /** Its height (m) and its build (a width factor): a few body shapes, never a crowd of clones. */
  height: number
  build: number
  /** The upper garment, the lower garment and the skin, sRGB hex. */
  top: number
  bottom: number
  skin: number
  /** Its station along the promenade's kerb line (m) and how far seaward of it it stands (m): where it is, in the sea
   *  face's own metres. A walker or a jogger moves along this station (speed, m/s, signed along the line). */
  station: number
  lateral: number
  speed: number
}

/** The promenade a bake places people along: the sea face's kerb line, and the two ends of the stretch. */
export interface Promenade {
  kerb: Polyline
  stations: number[]
  length: number
}

/** The sea face's kerb line as the promenade's own line, with its stations. */
export function promenadeOf(kerb: Polyline): Promenade {
  const stations = [0]
  for (let i = 1; i < kerb.length; i++) stations.push(stations[i - 1] + Math.hypot(kerb[i][0] - kerb[i - 1][0], kerb[i][1] - kerb[i - 1][1]))
  return { kerb, stations, length: stations[stations.length - 1] ?? 0 }
}

/** The point `s` metres along a line, and the unit direction it runs in there. */
function along(line: Polyline, stations: number[], s: number): { point: Point; dir: Point } {
  for (let i = 0; i + 1 < line.length; i++) {
    const length = stations[i + 1] - stations[i]
    if (length <= 0) continue
    if (s <= stations[i + 1] || i === line.length - 2) {
      const t = Math.min(1, Math.max(0, (s - stations[i]) / length))
      const [a, b] = [line[i], line[i + 1]]
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
    }
  }
  const [a, b] = [line[line.length - 2], line[line.length - 1]]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  return { point: b, dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] }
}

/** The station (m) of a point against a promenade, by its nearest segment. */
export function stationOn(promenade: Promenade, [x, z]: Point): { station: number; lateral: number } {
  let best = { station: 0, lateral: 0, d: Infinity }
  for (let i = 0; i + 1 < promenade.kerb.length; i++) {
    const [a, b] = [promenade.kerb[i], promenade.kerb[i + 1]]
    const length = promenade.stations[i + 1] - promenade.stations[i]
    if (length <= 0) continue
    const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    const t = Math.min(length, Math.max(0, (x - a[0]) * dx + (z - a[1]) * dz))
    const [qx, qz] = [a[0] + dx * t, a[1] + dz * t]
    const d = Math.hypot(x - qx, z - qz)
    if (d < best.d) {
      // The kerb's right is the sea (the sea face's own convention): the lateral is + inland-of-the-sea, i.e. seaward.
      best = { station: promenade.stations[i] + t, lateral: (x - qx) * -dz + (z - qz) * dx, d }
    }
  }
  return { station: best.station, lateral: best.lateral }
}

const pick = <T,>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length) % list.length]!
const between = (random: () => number, [lo, hi]: readonly [number, number]): number => lo + (hi - lo) * random()
const round = (v: number, digits = 2): number => Number(v.toFixed(digits))

/** The lateral a person of a pose stands at, and the height its origin sits at. */
const bands: Record<Pose, { lateral: readonly [number, number]; y: number }> = {
  sit: { lateral: SIT_LATERAL, y: WALL_TOP },
  stand: { lateral: STAND_BAND, y: PROMENADE_HEIGHT },
  walk: { lateral: WALK_BAND, y: PROMENADE_HEIGHT },
  jog: { lateral: [WALK_BAND[0] + 0.6, WALK_BAND[1] - 0.6], y: PROMENADE_HEIGHT },
}

/** The wall cap's flat top, as a lateral from the kerb (m): where the roll has risen to the crest on the promenade side,
 *  and the cap's seaward edge. A sitter's shins hang over one of them (PE1fix 5). */
export const CAP_LAND = PROMENADE_WIDTH + WALL_ROLL
export const CAP_SEA = PROMENADE_WIDTH + WALL_WIDTH

/**
 * The lateral a sitter's seat takes so that its shins hang over the edge it faces (PE1fix 5). The review found 35 sitters
 * with both ankles inside the cap's footprint: their feet were in the wall. The seat sits SIT_REACH inside the edge its
 * facing looks over (scaled by the figure's own height, which is what scales its thigh), which leaves the knee on the cap
 * and the shin and the shoe clear of the wall's face below it. `figureSize.ts` holds the reach the figure is built to, so the
 * two cannot drift apart.
 */
export function sitterLateral(facing: 'sea' | 'land', height: number): number {
  const reach = SIT_REACH * (height / FIGURE_HEIGHT)
  return facing === 'sea' ? CAP_SEA - reach : CAP_LAND + reach
}

/** A person at `station` and `lateral` on the promenade, facing `facing` ('sea', 'land' or 'along'/'against' the line). */
function personAt(
  promenade: Promenade,
  random: () => number,
  pose: Pose,
  station: number,
  facing: 'sea' | 'land' | 'along' | 'against',
): Person {
  const { point, dir } = along(promenade.kerb, promenade.stations, station)
  // The kerb's right is the sea, as the sea face's own lines are offset.
  const seaward: Point = [-dir[1], dir[0]]
  const band = bands[pose]
  // The lateral is drawn here, at its own place in the seed's sequence, even where a sitter's seat overrides it below: the
  // rest of the promenade is then placed by the same numbers the bake drew before this fix.
  const drawn = between(random, band.lateral)
  const toSea = Math.atan2(-seaward[0], -seaward[1])
  const along2 = Math.atan2(-dir[0], -dir[1])
  const yaw = facing === 'sea' ? toSea : facing === 'land' ? toSea + Math.PI : facing === 'along' ? along2 : along2 + Math.PI
  // A sari: its top and its drape are the same deep colour (one instance colour per figure, so the drape is the lower
  // garment and never a second shade). Otherwise the top and the bottom are drawn independently.
  const sari = pose !== 'jog' && random() < 0.22
  const top = sari ? pick(random, TOPS.deep) : random() < 0.16 ? pick(random, TOPS.deep) : random() < 0.5 ? pick(random, TOPS.pale) : pick(random, TOPS.pastel)
  const bottom = sari ? top : random() < 0.12 ? pick(random, BOTTOMS.light) : random() < 0.3 ? pick(random, BOTTOMS.jeans) : pick(random, BOTTOMS.dark)
  const school = pose !== 'sit' && random() < 0.06
  const height = round(between(random, [1.5, 1.88]), 2)
  const build = round(between(random, [0.88, 1.18]), 2)
  // A sitter's seat is chosen by the edge it faces; everyone else stands where the band drew.
  const lateral = pose === 'sit' ? sitterLateral(facing === 'land' ? 'land' : 'sea', height) : drawn
  const [x, z] = [point[0] + seaward[0] * lateral, point[1] + seaward[1] * lateral]
  return {
    x: round(x, 1),
    z: round(z, 1),
    y: band.y,
    yaw: round(yaw, 3),
    pose: POSES.indexOf(pose),
    height,
    build,
    top: school ? pick(random, TOPS.uniform) : top,
    bottom,
    skin: pick(random, SKINS),
    station: round(station, 1),
    lateral: round(lateral, 2),
    // A walking pace (0.55-1.6 m/s) or a jog (1.3-3.4 m/s), signed: never one standing still in the walking band.
    speed: pose === 'walk' ? round((random() < 0.5 ? -1 : 1) * (0.55 + 1.05 * random()), 2) : pose === 'jog' ? round((random() < 0.5 ? -1 : 1) * (1.3 + 2.1 * random()), 2) : 0,
  }
}

/**
 * The promenade's people: sitting groups, walkers, joggers and a few standing at the wall, plus the furniture on the road
 * side. Every spacing is seeded and every group is placed from the kerb line's own stations, so the bake places the same
 * promenade every time. `spawn` is the car's start: the stretch within `NEAR_START` of it is the busiest.
 */
export function people(promenade: Promenade, spawn: Point, end = promenade.length, seed = PEOPLE_SEED): Person[] {
  const random = mulberry32(seed)
  const start = stationOn(promenade, spawn).station
  const busy = (s: number): boolean => Math.abs(s - start) < NEAR_START
  const out: Person[] = []
  // Sitting groups, in twos and threes: most face the sea with their backs to the road, some turned to talk, and the
  // group's own row is a little straggled along the wall, not a row of mannequins.
  for (let s = 4; s < end; s += busy(s) ? between(random, GROUP_GAP_NEAR) : between(random, GROUP_GAP_FAR)) {
    const size = 2 + (random() < 0.55 ? 1 : 0)
    for (let k = 0; k < size; k++) {
      const at = Math.min(end - 1, s + (k - (size - 1) / 2) * between(random, [0.55, 0.8]))
      out.push(personAt(promenade, random, 'sit', at, random() < 0.62 ? 'sea' : random() < 0.75 ? 'land' : 'sea'))
    }
    // A pair standing by the wall every third group or so: someone talking to the sitters.
    if (random() < 0.28) out.push(personAt(promenade, random, 'stand', Math.min(end - 1, s + between(random, [-1.4, 1.4])), random() < 0.7 ? 'sea' : 'land'))
  }
  // Walkers, both ways, at their own lane within the walking band.
  for (let s = 2; s < end; s += busy(s) ? between(random, WALK_GAP_NEAR) : between(random, WALK_GAP_FAR)) {
    out.push(personAt(promenade, random, 'walk', s, random() < 0.5 ? 'along' : 'against'))
  }
  // Joggers, fewer and faster, mostly the seaward lane.
  for (let s = 12; s < end; s += between(random, JOG_GAP)) out.push(personAt(promenade, random, 'jog', s, random() < 0.5 ? 'along' : 'against'))
  // Singles at the wall, looking out: the ones who stop to watch the sea.
  for (let s = 9; s < end; s += between(random, STAND_GAP)) out.push(personAt(promenade, random, 'stand', s, random() < 0.8 ? 'sea' : 'along'))
  return out
}

/** One piece of the promenade's furniture: where it stands (m), which way it faces, what it is and how long it is. */
export type StreetPiece = { x: number; z: number; yaw: number; kind: number; length: number }

/** Benches and dustbins along the promenade's road side, every 40–80 m: nothing in the walking band, so nobody is blocked.
 *  A bench faces the sea (people sit looking out); a bin is beside it. */
export function streetFurniture(promenade: Promenade, end = promenade.length, seed = PEOPLE_SEED + 1): StreetPiece[] {
  const random = mulberry32(seed)
  const out: StreetPiece[] = []
  let bench = true
  for (let s = 26; s < end; s += between(random, FURNITURE_GAP)) {
    const { point, dir } = along(promenade.kerb, promenade.stations, s)
    const seaward: Point = [-dir[1], dir[0]]
    const lateral = between(random, FURNITURE_LATERAL)
    // A bench runs along the promenade (its length across the walk would be in the way); it faces the sea.
    const yaw = bench ? Math.atan2(-seaward[0], -seaward[1]) : Math.atan2(-dir[0], -dir[1])
    out.push({
      x: round(point[0] + seaward[0] * lateral, 1),
      z: round(point[1] + seaward[1] * lateral, 1),
      yaw: round(yaw, 3),
      kind: bench ? 0 : 1,
      length: round(bench ? 1.7 : 0.5, 2),
    })
    bench = !bench
  }
  return out
}

/** The flat arrays area.json carries: `people` at PERSON numbers a person, `street` at STREET numbers a piece. */
export function peopleRows(list: Person[]): number[] {
  return list.flatMap((p) => [p.x, p.z, p.y, p.yaw, p.pose, p.height, p.build, p.top, p.bottom, p.skin, p.station, p.lateral, p.speed])
}

export function streetRows(list: StreetPiece[]): number[] {
  return list.flatMap((p) => [p.x, p.z, p.yaw, p.kind, p.length])
}
