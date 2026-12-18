// The promenade's people (M3 PE1; spec 2026-12-14 §4, "People"): the bake's placement rules — seated on the wall or standing
// and walking on the promenade, never on the carriageway, the revetment or the water — the densities the brief asks for, the
// colours, and what the committed area.json actually carries.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  BOTTOMS,
  FURNITURE_GAP,
  FURNITURE_LATERAL,
  GROUP_GAP_NEAR,
  NEAR_START,
  PEOPLE_SEED,
  PERSON,
  POSES,
  SKINS,
  STREET,
  TOPS,
  WALK_GAP_NEAR,
  people,
  peopleRows,
  promenadeOf,
  stationOn,
  streetFurniture,
  streetRows,
} from './people.ts'
import { CAP_LAND, CAP_SEA, sitterLateral } from './people.ts'
import { PROMENADE_WIDTH, WALL_ROLL, WALL_TOP, WALL_WIDTH } from './seaface.ts'
import { FIGURE_HEIGHT } from '../../src/world/figureSize.ts'
import { skeleton } from '../../src/world/peopleFigure.ts'
import { AREA_VERSION, PERSON as PERSON_STRIDE, STREET as STREET_STRIDE } from '../../src/world/format.ts'

const area = JSON.parse(readFileSync(new URL('../../public/world/mumbai/area.json', import.meta.url), 'utf8')) as {
  version: number
  spawn: { position: [number, number, number] }
  seaface: { kerb: [number, number][] }
  people: number[]
  street: number[]
}

// A straight northbound kerb line 600 m long, the sea on its right (as the sea face's own line runs): the promenade's own
// metres, and a spawn 100 m along it.
const kerb: [number, number][] = [
  [0, 0],
  [0, -600],
]
const promenade = promenadeOf(kerb)
const spawn: [number, number] = [2, -100]
const crowd = people(promenade, spawn, promenade.length, PEOPLE_SEED)

const stationsOf = (list: typeof crowd, pose: number): number[] => list.filter((p) => p.pose === pose).map((p) => p.station).sort((a, b) => a - b)
const committed = area.people.length / PERSON_STRIDE

describe('the promenade’s people', () => {
  it('places the same promenade every bake, from one seed', () => {
    const again = people(promenade, spawn, promenade.length, PEOPLE_SEED)
    expect(again).toEqual(crowd)
    // A different seed is a different promenade: nothing here is a fixed table.
    const other = people(promenade, spawn, promenade.length, PEOPLE_SEED + 5)
    expect(other.length).toBeGreaterThan(0)
    expect(other).not.toEqual(crowd)
  })

  it('puts every one of them on the promenade, or seated on the wall — never on the road, the stones or in the sea', () => {
    const sit = crowd.filter((p) => p.pose === POSES.indexOf('sit'))
    expect(sit.length).toBeGreaterThan(40)
    for (const person of sit) {
      // Seated on the wall's 0.6 m cap, its own top: legs over the sea side or the promenade side, but the seat is the cap.
      expect(person.lateral, 'a sitter inside the wall’s cap').toBeGreaterThanOrEqual(PROMENADE_WIDTH + 0.1)
      expect(person.lateral, 'a sitter inside the wall’s cap').toBeLessThanOrEqual(PROMENADE_WIDTH + WALL_WIDTH - 0.1)
      expect(person.y).toBeCloseTo(WALL_TOP, 6)
    }
    const standing = crowd.filter((p) => p.pose !== POSES.indexOf('sit'))
    expect(standing.length).toBeGreaterThan(40)
    for (const person of standing) {
      // On the paving: 2 m clear of the kerb (the walkers' band) and clear of the wall's foot.
      expect(person.lateral, 'a walker on the promenade').toBeGreaterThanOrEqual(1.5)
      expect(person.lateral, 'a walker clear of the wall').toBeLessThanOrEqual(PROMENADE_WIDTH - 0.3)
      expect(person.y).toBeCloseTo(0.15, 6)
    }
    // And the same read back from the line itself: every one of them is between the kerb and the wall.
    for (const person of crowd) {
      const at = stationOn(promenade, [person.x, person.z])
      expect(at.lateral, `person at ${person.x}, ${person.z}`).toBeGreaterThanOrEqual(0.3)
      expect(at.lateral, `person at ${person.x}, ${person.z}`).toBeLessThanOrEqual(PROMENADE_WIDTH + WALL_WIDTH)
    }
  })

  it('is denser near the start, in the brief’s bands (a group every 15-30 m, a walker every 10-20 m)', () => {
    const near = (s: number): boolean => Math.abs(s - 100) < NEAR_START
    const sitNear = crowd.filter((p) => p.pose === 0 && near(p.station)).length
    const sitFar = crowd.filter((p) => p.pose === 0 && !near(p.station)).length
    // A rate, not a count: the near band is 350 m of the 600, so the density is what says it is busier there.
    const nearRate = sitNear / 350
    const farRate = sitFar / 250
    expect(nearRate).toBeGreaterThan(farRate * 1.15)
    // The groups' own spacing along the wall: inside the brief's near band, and no wider than its far band.
    // A group is its sitters within a metre and a half of each other (they sit 0.55-0.8 m apart); the next group starts a
    // gap later.
    const groups: number[] = []
    let last: number | null = null
    for (const s of stationsOf(crowd, 0)) {
      if (last === null || s - last > 1.5) groups.push(s)
      last = s
    }
    const gaps = groups.slice(1).map((s, i) => s - groups[i]!)
    const inside = gaps.filter((_, i) => near(groups[i + 1]!))
    expect(inside.length).toBeGreaterThan(5)
    for (const gap of inside) {
      expect(gap, 'a sitting group’s gap near the start').toBeGreaterThanOrEqual(GROUP_GAP_NEAR[0] - 1)
      expect(gap, 'a sitting group’s gap near the start').toBeLessThanOrEqual(GROUP_GAP_NEAR[1] + 1)
    }
    // Walkers: every 10-20 m near the start, both ways.
    const walkers = stationsOf(crowd, 2)
    const walkGaps: number[] = []
    for (let i = 1; i < walkers.length; i++) if (Math.abs(walkers[i]! - 100) < NEAR_START) walkGaps.push(walkers[i]! - walkers[i - 1]!)
    expect(walkGaps.length).toBeGreaterThan(10)
    for (const gap of walkGaps) {
      expect(gap).toBeGreaterThanOrEqual(WALK_GAP_NEAR[0] - 1)
      expect(gap).toBeLessThanOrEqual(WALK_GAP_NEAR[1] + 1)
    }
    console.log(`crowd of ${crowd.length}: ${crowd.filter((p) => p.pose === 0).length} seated, ${crowd.filter((p) => p.pose === 1).length} standing, ${crowd.filter((p) => p.pose === 2).length} walking, ${crowd.filter((p) => p.pose === 3).length} jogging`)
  })

  it('walks and jogs along the promenade, and sits still', () => {
    for (const person of crowd) {
      if (person.pose === 2 || person.pose === 3) {
        // Signed, so both directions are walked: a slow walk (0.3-1.6 m/s) or a jog (0.4-3.4 m/s), never in place.
        expect(Math.abs(person.speed)).toBeGreaterThan(0.2)
        expect(Math.abs(person.speed)).toBeLessThan(person.pose === 3 ? 3.5 : 1.7)
        // The facing is along the line (the bake's own yaw from the direction it walks).
        expect(Number.isFinite(person.yaw)).toBe(true)
      } else {
        expect(person.speed).toBe(0)
      }
    }
    // Both ways: some walkers and joggers head each way.
    for (const pose of [2, 3]) {
      const speeds = crowd.filter((p) => p.pose === pose).map((p) => p.speed)
      expect(speeds.some((s) => s > 0)).toBe(true)
      expect(speeds.some((s) => s < 0)).toBe(true)
    }
  })

  it('dresses them from the brief’s palette: whites and pastels, deep saris, dark trousers, and a South Asian skin range', () => {
    const tops = new Set<number>(Object.values(TOPS).flat())
    const bottoms = new Set<number>(Object.values(BOTTOMS).flat())
    for (const person of crowd) {
      expect(tops.has(person.top), `top ${person.top.toString(16)}`).toBe(true)
      // A sari's drape is its own top colour (one deep colour, top and bottom), so a bottom is a bottom or a top.
      expect(bottoms.has(person.bottom) || tops.has(person.bottom), `bottom ${person.bottom.toString(16)}`).toBe(true)
      expect(SKINS).toContain(person.skin as (typeof SKINS)[number])
      // A figure a person's size, and a body its own.
      expect(person.height).toBeGreaterThanOrEqual(1.45)
      expect(person.height).toBeLessThanOrEqual(1.9)
      expect(person.build).toBeGreaterThanOrEqual(0.85)
      expect(person.build).toBeLessThanOrEqual(1.2)
    }
    // The realistic range: the light end and the deep end both turn up, and the palette is not one tone.
    const skins = new Set(crowd.map((p) => p.skin))
    expect(skins.size).toBeGreaterThanOrEqual(5)
    const light = crowd.filter((p) => p.skin === SKINS[0]).length
    const deep = crowd.filter((p) => p.skin === SKINS[SKINS.length - 1]).length
    expect(light).toBeGreaterThan(0)
    expect(deep).toBeGreaterThan(0)
    // White and pastel shirts are the common case; the deep colours (a sari's red, green, blue) are not.
    expect(TOPS.pale.length + TOPS.pastel.length).toBeGreaterThan(TOPS.deep.length)
    console.log(`clothing: ${new Set(crowd.map((p) => p.top)).size} tops, ${new Set(crowd.map((p) => p.bottom)).size} bottoms, ${skins.size} skin tones`)
  })

  it('carries a bench or a bin every 40-80 m on the promenade’s road side, out of the walkers’ way', () => {
    const street = streetFurniture(promenade, promenade.length)
    expect(street.length).toBeGreaterThan(4)
    const stations = street.map((piece) => stationOn(promenade, [piece.x, piece.z]).station)
    for (let i = 1; i < stations.length; i++) {
      const gap = stations[i]! - stations[i - 1]!
      expect(gap, 'furniture every 40-80 m').toBeGreaterThanOrEqual(FURNITURE_GAP[0] - 1)
      expect(gap, 'furniture every 40-80 m').toBeLessThanOrEqual(FURNITURE_GAP[1] + 1)
    }
    for (const piece of street) {
      const at = stationOn(promenade, [piece.x, piece.z])
      expect(at.lateral).toBeGreaterThanOrEqual(FURNITURE_LATERAL[0] - 0.05)
      expect(at.lateral).toBeLessThanOrEqual(FURNITURE_LATERAL[1] + 0.05)
      expect([0, 1]).toContain(piece.kind)
    }
    // Both kinds turn up, and both are on the road side: nothing stands in the walking band.
    expect(new Set(street.map((piece) => piece.kind)).size).toBe(2)
    console.log(`furniture: ${street.length} pieces, ${street.filter((p) => p.kind === 0).length} benches, ${street.filter((p) => p.kind === 1).length} bins`)
  })

  it('writes one flat row a person and a piece', () => {
    expect(PERSON).toBe(13)
    expect(STREET).toBe(5)
    const rows = peopleRows(crowd)
    expect(rows.length).toBe(crowd.length * PERSON)
    expect(rows.every(Number.isFinite)).toBe(true)
    const street = streetRows(streetFurniture(promenade, promenade.length))
    expect(street.length % STREET).toBe(0)
  })
})

describe('the committed area file', () => {
  it('carries the people at PERSON numbers each, in the sea face’s own band', () => {
    expect(area.version).toBe(AREA_VERSION)
    expect(area.people.length % PERSON).toBe(0)
    expect(committed).toBeGreaterThan(150)
    const promenade = promenadeOf(area.seaface.kerb as [number, number][])
    const rows: number[][] = []
    for (let i = 0; i < area.people.length; i += PERSON) rows.push(area.people.slice(i, i + PERSON))
    let seated = 0
    for (const [x, z, y, yaw, pose, height, build, top, bottom, skin, station, lateral, speed] of rows as [
      number, number, number, number, number, number, number, number, number, number, number, number, number,
    ][]) {
      expect([x, z, y, yaw, pose, height, build, top, bottom, skin, station, lateral, speed].every(Number.isFinite)).toBe(true)
      expect(pose).toBeGreaterThanOrEqual(0)
      expect(pose).toBeLessThan(POSES.length)
      // The lateral the file carries, and the one read back from the committed kerb line, agree to the bake's rounding.
      const at = stationOn(promenade, [x, z])
      expect(Math.abs(at.lateral - lateral), `person at ${x}, ${z}`).toBeLessThan(0.2)
      if (pose === POSES.indexOf('sit')) {
        seated++
        expect(lateral).toBeGreaterThanOrEqual(PROMENADE_WIDTH + 0.1)
        expect(lateral).toBeLessThanOrEqual(PROMENADE_WIDTH + WALL_WIDTH - 0.1)
        expect(y).toBeCloseTo(WALL_TOP, 2)
      } else {
        expect(lateral).toBeGreaterThanOrEqual(1.4)
        expect(lateral).toBeLessThanOrEqual(PROMENADE_WIDTH - 0.25)
        expect(y).toBeCloseTo(0.15, 2)
      }
      // Nobody in the water and nobody on the carriageway: the lateral is the sea face's own measure of both.
      expect(lateral).toBeLessThan(PROMENADE_WIDTH + WALL_WIDTH + 0.01)
      expect(lateral).toBeGreaterThan(0.2)
    }
    expect(seated).toBeGreaterThan(60)
    console.log(`committed: ${committed} people, ${seated} of them seated on the wall`)
  })

  // PE1fix 5: the review found 35 sitters with both ankles inside the cap's footprint — their feet in the wall. The seat is
  // now placed by the edge the sitter faces and its own scaled thigh: the shins hang over that edge.
  it('seats every sitter so its shins hang over the edge it faces, never inside the cap', () => {
    const promenade = promenadeOf(area.seaface.kerb as [number, number][])
    const sitters: number[][] = []
    for (let i = 0; i < area.people.length; i += PERSON) {
      const row = area.people.slice(i, i + PERSON)
      if (row[4] === POSES.indexOf('sit')) sitters.push(row)
    }
    expect(sitters.length).toBeGreaterThan(60)
    const ankle = skeleton(0).legs[0].ankle
    let sea = 0
    let land = 0
    let worst = 0
    for (const [x, z, , yaw, , height, build] of sitters as [number, number, number, number, number, number, number][]) {
      const scale = height / FIGURE_HEIGHT
      // The seat is on the cap's flat top, clear of both of its edges.
      const seat = stationOn(promenade, [x, z])
      expect(seat.lateral, 'the seat on the cap').toBeGreaterThan(PROMENADE_WIDTH + 0.04)
      expect(seat.lateral, 'the seat on the cap').toBeLessThan(PROMENADE_WIDTH + WALL_WIDTH - 0.02)
      expect(seat.lateral, 'the seat clear of the roll').toBeGreaterThan(CAP_LAND - 0.02)
      // The figure's own ankle, turned by its yaw and scaled by its height, in the world.
      const [ax, az] = [ankle[0] * scale * build, ankle[2] * scale]
      const world: [number, number] = [x + ax * Math.cos(yaw) + az * Math.sin(yaw), z - ax * Math.sin(yaw) + az * Math.cos(yaw)]
      const at = stationOn(promenade, world)
      const facingSea = at.lateral > seat.lateral
      if (facingSea) {
        sea++
        // Past the seaward edge: the shins hang over it, and the ankle is outside the cap's footprint.
        expect(at.lateral, 'a sea-facing sitter’s ankles over the sea edge').toBeGreaterThan(CAP_SEA)
        worst = Math.max(worst, Math.abs(at.lateral - CAP_SEA))
      } else {
        land++
        expect(at.lateral, 'a land-facing sitter’s ankles over the land edge').toBeLessThan(CAP_LAND)
        worst = Math.max(worst, Math.abs(at.lateral - CAP_LAND))
      }
    }
    console.log(`sitters: ${sitters.length}, ${sea} facing the sea, ${land} the promenade; ankles up to ${worst.toFixed(2)} m past the edge`)
    expect(sea, 'most sit facing the sea').toBeGreaterThan(land)
    // And the seat is chosen from the facing and the height, never one lateral for all of them: at every height in the
    // crowd's band, the seat is on the cap and the ankle is past the edge it faces.
    const ankleReach = -skeleton(0).legs[0].ankle[2]
    for (const height of [1.5, 1.7, 1.88]) {
      const reach = ankleReach * (height / FIGURE_HEIGHT)
      for (const facing of ['sea', 'land'] as const) {
        const seat = sitterLateral(facing, height)
        expect(seat, 'the seat on the flat top').toBeGreaterThan(CAP_LAND - 0.02)
        expect(seat, 'the seat on the flat top').toBeLessThan(CAP_SEA + 0.02)
      }
      expect(sitterLateral('sea', height) + reach, 'a sea-facing ankle past the sea edge').toBeGreaterThan(CAP_SEA)
      expect(sitterLateral('land', height) - reach, 'a land-facing ankle past the land edge').toBeLessThan(CAP_LAND)
    }
    expect(WALL_ROLL).toBeGreaterThan(0)
  })

  it('carries the furniture, all of it on the far side of the walkers', () => {
    expect(area.street.length % STREET_STRIDE).toBe(0)
    expect(area.street.length / STREET_STRIDE).toBeGreaterThan(10)
    const promenade = promenadeOf(area.seaface.kerb as [number, number][])
    for (let i = 0; i < area.street.length; i += STREET_STRIDE) {
      const [x, z, yaw, kind, length] = area.street.slice(i, i + STREET_STRIDE)! as [number, number, number, number, number]
      expect([x, z, yaw].every(Number.isFinite)).toBe(true)
      expect([0, 1]).toContain(kind)
      expect(length).toBeGreaterThan(0.3)
      expect(stationOn(promenade, [x, z]).lateral).toBeLessThan(FURNITURE_LATERAL[1] + 0.1)
    }
    // The brief's own density: a piece every 40-80 m of the promenade.
    const stations = []
    for (let i = 0; i < area.street.length; i += STREET_STRIDE) stations.push(stationOn(promenade, [area.street[i]!, area.street[i + 1]!]).station)
    stations.sort((a, b) => a - b)
    const span = stations[stations.length - 1]! - stations[0]!
    expect(span / (stations.length - 1)).toBeGreaterThanOrEqual(35)
    expect(span / (stations.length - 1)).toBeLessThanOrEqual(85)
    console.log(`street: ${stations.length} pieces over ${span.toFixed(0)} m, a piece every ${(span / (stations.length - 1)).toFixed(0)} m`)
  })
})

// The brief's mix, measured on the committed crowd: most in the whites and pastels of the city's shirts and kurtas, a good
// share in the deep reds, greens and blues of its saris — and the pale/pastel majority is a majority, not a token.
it('dresses most of the crowd in white and pastel, with the deep saris the rest', () => {
  const tops: number[] = []
  for (let i = 0; i < area.people.length; i += PERSON) tops.push(area.people[i + 7]!)
  const share = (list: readonly number[]): number => tops.filter((top) => list.includes(top)).length / tops.length
  const pale = share(TOPS.pale)
  const pastel = share(TOPS.pastel)
  const deep = share(TOPS.deep)
  console.log(`tops: pale ${(pale * 100).toFixed(0)}%, pastel ${(pastel * 100).toFixed(0)}%, deep ${(deep * 100).toFixed(0)}%, uniform ${(share(TOPS.uniform) * 100).toFixed(0)}%`)
  expect(pale).toBeGreaterThan(0.2)
  expect(pale + pastel).toBeGreaterThan(0.45)
  expect(deep).toBeGreaterThan(0.1)
})
