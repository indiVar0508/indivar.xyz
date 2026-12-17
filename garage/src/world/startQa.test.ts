// S2's QA start override (src/world/startQa.ts): where a candidate opening view stands. The synthetic cases hold the rule
// on a bare area — a kerb line and the sea-side carriageway beside it — and the last group resolves every candidate on the
// committed area.json, so a station that no road stands at, or a lane that would put the car off the carriageway, fails
// here rather than in a screenshot.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { roadInfoOf, type Area } from './format'
import { LANE_WIDTH, measuredLane } from './lane'
import { poseOf, startById, started, STARTS, type StartCandidate } from './startQa'
import { readPackedBuffer, readPackedJson } from '../../tools/world/packed.ts'

const area: Area = readPackedJson(resolve(import.meta.dirname, '../../public/world/mumbai/area.json'))
/** The traffic's own lane width on the bare area: a 4.2 m half-width draws the three lanes in to 2.65 m each. */
const BARE_LANE = measuredLane(4.2, true, 3, 0, 'outer').width

/**
 * A bare area: the sea face's kerb runs north 400 m from (0, 0) (north is -z), the sea-side carriageway's centreline 12 m
 * inland of it (at x = 12) and the inland carriageway 20 m further (at x = 32), both one-way, three lanes.
 */
function bare(): Pick<Area, 'roads' | 'roadInfo' | 'seaface' | 'spawn'> {
  const kerb: [number, number][] = [
    [0, 0],
    [0, -200],
    [0, -400],
  ]
  const road = (x: number): [number, number][] => [
    [x, 40],
    [x, -440],
  ]
  const roads = [road(12), road(32)]
  // dir 1 (one-way along its points), 3 lanes forward, none backward, class 1 (primary), half-width 42 dm.
  const roadInfo = [1, 3, 0, 1, 42, 1, 3, 0, 1, 42]
  return { roads, roadInfo, seaface: { kerb, wall: [], revetment: [] }, spawn: { position: [12, 0.5, 0], heading: 0 } }
}

const lane = (kerb: number, which: 'outer' | 'inner'): StartCandidate => ({ id: 'test', kerb, lane: which, way: 0, along: 0, note: '' })

describe("a candidate's pose", () => {
  it('stands in the lane at its station, facing the way the road runs', () => {
    const outer = poseOf(bare(), lane(100, 'outer'))!
    const inner = poseOf(bare(), lane(100, 'inner'))!
    // The kerb runs north (-z); the sea-side carriageway's centreline is 12 m east of it, so the outer (sea-side) lane is
    // BARE_LANE west of that centreline and the inner one as far east (traffic's measured layout, not LANE_WIDTH).
    expect(outer.position[0]).toBeCloseTo(12 - BARE_LANE, 6)
    expect(outer.position[2]).toBeCloseTo(-100, 6)
    expect(inner.position[0]).toBeCloseTo(12 + BARE_LANE, 6)
    expect(inner.position[2]).toBeCloseTo(-100, 6)
    expect(outer.position[1]).toBe(area.spawn.position[1])
    expect(outer.heading).toBeCloseTo(0, 9)
    expect(inner.heading).toBeCloseTo(0, 9)
  })

  it('picks the sea-side carriageway, not the one across the median', () => {
    // The inland carriageway (x = 32) has the kerb on its right, so it is never the road a candidate stands beside.
    for (const station of [10, 200, 390]) {
      const pose = poseOf(bare(), lane(station, 'outer'))!
      expect(pose.position[0]).toBeLessThan(32 - LANE_WIDTH)
      expect(pose.position[2]).toBeCloseTo(-station, 6)
    }
  })

  it('places a centreline candidate at its kerb station, on the centreline', () => {
    const today = { id: 'a-today', kerb: 15, lane: null, way: 0, along: 0, note: '' }
    const pose = poseOf(bare(), today)!
    expect(pose.position[0]).toBeCloseTo(12, 6)
    expect(pose.position[2]).toBeCloseTo(-15, 6)
    expect(pose.position[1]).toBe(bare().spawn.position[1])
    expect(pose.heading).toBeCloseTo(0, 9)
  })

  it('says so when no sea-side road stands at the station', () => {
    const empty = { ...bare(), roads: [], roadInfo: [] }
    expect(poseOf(empty, lane(100, 'outer'))).toBeNull()
  })
})

describe('the start address', () => {
  it('names its candidates, and no others', () => {
    expect(STARTS.map(({ id }) => id)).toEqual(['a-today', 'b-outer', 'b-inner', 'c-outer', 'c-inner', 'd-outer', 'd-inner', 'e-outer', 'e-inner'])
    expect(startById('c-outer')?.lane).toBe('outer')
    expect(startById('c-inner')?.lane).toBe('inner')
    expect(startById('today')).toBeNull()
  })

  it('leaves production and every page without ?start= on the bake\'s start', () => {
    // The tests run with no page address, so nothing is asked for and the area comes back as it is.
    expect(started(area)).toBe(area)
  })

  it('ignores ?start= without ?qa', () => {
    expect(started(area, { qa: false, search: '?start=c-outer' })).toBe(area)
  })

  it('moves the start, and everything chosen from it, with ?qa&start=c-outer', () => {
    const c = poseOf(area, startById('c-outer')!)!
    const moved = started(area, { qa: true, search: '?qa&start=c-outer' })
    expect(moved).not.toBe(area)
    expect(Math.hypot(moved.spawn.position[0] - c.position[0], moved.spawn.position[2] - c.position[2])).toBeLessThan(0.001)
    expect(moved.spawn.heading).toBeCloseTo(c.heading, 9)
    // Everything derived from the spawn follows the object the page loads.
    expect(moved.spawn.position).not.toEqual(area.spawn.position)
    expect(moved.tiles).toBe(area.tiles)
    expect(moved.roads).toBe(area.roads)
  })

  it('moves a candidate along its way when the address fine-tunes it', () => {
    const base = started(area, { qa: true, search: '?qa&start=c-outer' })
    const fine = started(area, { qa: true, search: '?qa&start=c-outer&at=195' })
    expect(Math.hypot(fine.spawn.position[0] - base.spawn.position[0], fine.spawn.position[2] - base.spawn.position[2])).toBeGreaterThan(3)
    expect(Math.hypot(fine.spawn.position[0] - base.spawn.position[0], fine.spawn.position[2] - base.spawn.position[2])).toBeLessThan(10)
  })
})

describe('every candidate on the committed area', () => {
  it('stands on a lane of the sea-side carriageway, between the kerb and the median', () => {
    for (const candidate of STARTS) {
      const pose = poseOf(area, candidate)
      expect(pose, `${candidate.id} has no road`).not.toBeNull()
      const [x, , z] = pose!.position
      // The nearest road, its distance and which side of it: the car must be within a lane width of a one-way, northbound
      // road whose left-hand edge is the sea.
      let best = { d: Infinity, side: 0, info: roadInfoOf(area, 0) }
      for (let road = 0; road < area.roads.length; road++) {
        const info = roadInfoOf(area, road)
        if (info.dir !== 1 || info.lanesBackward > 0) continue
        const line = area.roads[road]!
        for (let i = 1; i < line.length; i++) {
          const [a, b] = [line[i - 1]!, line[i]!]
          const length = Math.hypot(b[0] - a[0], b[1] - a[1])
          if (length < 1e-9) continue
          const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
          const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length))
          const [qx, qz] = [a[0] + dx * length * t, a[1] + dz * length * t]
          const d = Math.hypot(x - qx, z - qz)
          if (d < best.d) best = { d, side: (x - qx) * dz + (z - qz) * -dx, info }
        }
      }
      // In a lane, not off the carriageway: no more than a lane's width from the centreline.
      expect(best.d, `${candidate.id} is ${best.d.toFixed(1)} m from a road`).toBeLessThan(LANE_WIDTH + 0.6)
      if (candidate.lane) {
        // The outer lane is on the road's left (the sea side), the inner one on its right, from traffic's measured layout.
        const info = best.info
        const expected = Math.abs(measuredLane(info.halfWidth / 10, info.dir === 1, info.lanesForward, info.lanesBackward, candidate.lane).offset)
        expect(Math.sign(best.side), `${candidate.id} is on the wrong side of the road`).toBe(candidate.lane === 'outer' ? 1 : -1)
        expect(Math.abs(Math.abs(best.side) - expected), `${candidate.id} is not a lane out`).toBeLessThan(0.01)
      } else {
        expect(best.d, `${candidate.id} is not on the centreline`).toBeLessThan(0.01)
      }
      expect(pose!.heading).toBeTypeOf('number')
    }
  })

  it('does not move the stations when the default start is baked somewhere else along the kerb', () => {
    // A spawn at the northern end of the kerb (baking e there) used to reverse the inferred southern end and move every
    // candidate. The stations are anchored on the kerb's own coordinates, so every pose stays put.
    const [x, , z] = area.spawn.position
    const northern = { ...area, spawn: { position: [area.seaface.kerb[0]![0], area.spawn.position[1], area.seaface.kerb[0]![1]] as [number, number, number], heading: area.spawn.heading } }
    const elsewhere = { ...area, spawn: { position: [x + 500, area.spawn.position[1], z - 500] as [number, number, number], heading: 0.25 } }
    for (const candidate of STARTS) {
      const base = poseOf(area, candidate)!
      for (const moved of [northern, elsewhere]) {
        const pose = poseOf(moved, candidate)!
        expect(pose.position[0]).toBeCloseTo(base.position[0], 9)
        expect(pose.position[2]).toBeCloseTo(base.position[2], 9)
        expect(pose.heading).toBeCloseTo(base.heading, 9)
      }
    }
  })

  it('spreads the candidates along the stretch, none in the same place', () => {
    const poses = STARTS.map((candidate) => poseOf(area, candidate)!)
    for (let i = 0; i < poses.length; i++) {
      for (let j = i + 1; j < poses.length; j++) {
        const [a, b] = [poses[i]!.position, poses[j]!.position]
        expect(Math.hypot(a[0] - b[0], a[2] - b[2]), `${STARTS[i]!.id} and ${STARTS[j]!.id}`).toBeGreaterThan(1)
      }
    }
  })

  it('reports the station each candidate stands at, for the record', () => {
    for (const candidate of STARTS) {
      const pose = poseOf(area, candidate)!
      console.log(
        `${candidate.id.padEnd(8)} way ${String(candidate.way).padStart(10)} +${String(candidate.along).padStart(4)} m ${(candidate.lane ?? 'centre').padEnd(6)} ` +
          `kerb ${String(candidate.kerb).padStart(4)} m -> x ${pose.position[0].toFixed(1)}, z ${pose.position[2].toFixed(1)}, heading ${((pose.heading * 180) / Math.PI).toFixed(1)}°`,
      )
    }
  })
})
