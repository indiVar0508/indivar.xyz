import { describe, expect, it } from 'vitest'
import type { Osm, OsmNode, OsmWay, Tags } from './osm.ts'
import { AREA, projection } from './project.ts'
import { DEFAULT_START, findSpawn, REST_HEIGHT, SPAWN_IN, START_AT, START_WAY, wayLaneWidth, type LaneChoice } from './spawn.ts'
import { LANE_WIDTH, laneOffset, MIN_LANE_WIDTH } from '../../src/world/lane.ts'

const proj = projection(AREA)
type LatLon = [lat: number, lon: number]

// An extract from ways given as [lat, lon] lists; ways that share a point share its node.
function extract(ways: { id: number; tags: Tags; line: LatLon[] }[]): Osm {
  const nodes = new Map<number, OsmNode>()
  const ids = new Map<string, number>()
  const node = ([lat, lon]: LatLon) => {
    const key = `${lat},${lon}`
    if (!ids.has(key)) {
      ids.set(key, ids.size + 1)
      nodes.set(ids.size, { lat, lon, tags: {} })
    }
    return ids.get(key)!
  }
  const out: OsmWay[] = ways.map(({ id, tags, line }) => ({ id, tags, nodes: line.map(node) }))
  return { nodes, ways: out, relations: [] }
}

const local = (at: LatLon) => proj.toLocal(...at)
// The start way: three nodes running NNE, 40 m and 20 m apart on the ground.
const startWay = (line: LatLon[]) => ({ id: START_WAY, tags: { highway: 'primary', name: 'Marine Drive', oneway: 'yes' }, line })
// Today's start, kept as S2's a-today candidate: way 22846055, 25 m along it, on the centreline.
const TODAY = { way: 22846055, at: SPAWN_IN }

describe('findSpawn', () => {
  it('starts SPAWN_IN metres along the way asked for, from its first node, facing along it', () => {
    expect(SPAWN_IN).toBe(25)
    expect(DEFAULT_START).toEqual({ way: START_WAY, at: START_AT, lane: 'outer' })
    const line: LatLon[] = [[18.929846, 72.821904], [18.9302, 72.8221], [18.93035, 72.82218]]
    const spawn = findSpawn(extract([{ ...startWay(line), id: TODAY.way }]), proj, TODAY)
    const [a, b] = [local(line[0]), local(line[1])]
    const [length, along] = [Math.hypot(b[0] - a[0], b[1] - a[1]), [b[0] - a[0], b[1] - a[1]]]
    const dir = along.map((v) => v / length)
    expect(spawn.way).toBe(TODAY.way)
    expect(spawn.length).toBeCloseTo(length + Math.hypot(...local(line[2]).map((v, i) => v - b[i])), 6)
    expect(spawn.position[0]).toBeCloseTo(a[0] + dir[0] * SPAWN_IN, 6)
    expect(spawn.position[1]).toBe(REST_HEIGHT)
    expect(spawn.position[2]).toBeCloseTo(a[1] + dir[1] * SPAWN_IN, 6)
    expect(spawn.heading).toBeCloseTo(Math.atan2(-dir[0], -dir[1]), 9)
  })

  it('walks past the first segment onto the second when the way bends', () => {
    // 20 m north, then 40 m east: the point is 5 m along the second segment, facing east.
    const [a, b, c]: LatLon[] = [[18.93, 72.82], [18.93 + 20 / 111320, 72.82], [18.93 + 20 / 111320, 72.82 + 40 / 104600]]
    const spawn = findSpawn(extract([{ ...startWay([a, b, c]), id: TODAY.way }]), proj, TODAY)
    expect(spawn.heading).toBeCloseTo(-Math.PI / 2, 3)
    expect(spawn.position[0]).toBeGreaterThan(local(b)[0])
    expect(spawn.position[2]).toBeCloseTo(local(b)[1], 1)
  })

  it('says so when the start way is missing or has no room', () => {
    expect(() => findSpawn(extract([{ id: 1, tags: { highway: 'primary' }, line: [[18.93, 72.82], [18.931, 72.82]] }]), proj, TODAY)).toThrow(/22846055/)
    expect(() => findSpawn(extract([startWay([[18.93, 72.82], [18.93, 72.8201]])]), proj)).toThrow(/short|length/i)
  })
})

// M3 S2: the drive can start in a lane of the way's carriageway, not only on its centreline.
describe('the start\'s lane', () => {
  // A way running north from the first node to the second, 60 m long: its points are projected, so its line is only
  // north to a few ten-thousandths of a metre, and the tests measure the lane against the line itself.
  const north = (tags: Tags = {}): LatLon[] => [[18.93, 72.82], [18.93 + 60 / 111320, 72.82]]
  const withTags = (tags: Tags, line: LatLon[]) => extract([{ ...startWay(line), tags: { ...startWay(line).tags, ...tags } }])
  const start = (osm: Osm, spot: { way: number; at: number; lane?: LaneChoice }) => findSpawn(osm, proj, spot)
  // The line's own direction, its left (the side the lane stands on) and a point `along` and `offset` from the first node.
  const lineOf = (line: LatLon[]) => {
    const [a, b] = [local(line[0]), local(line[1])]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    const at = (along: number, offset: number): [number, number] => [a[0] + dx * along + dz * offset, a[1] + dz * along - dx * offset]
    return { a, length, dir: [dx, dz] as [number, number], at }
  }

  it('keeps today\'s start on the centreline, with no lane asked for', () => {
    const line = north()
    const { at } = lineOf(line)
    const spawn = findSpawn(withTags({ lanes: '3' }, line), proj, { way: START_WAY, at: SPAWN_IN })
    expect(spawn.offset).toBe(0)
    const [x, z] = at(SPAWN_IN, 0)
    expect(spawn.position[0]).toBeCloseTo(x, 6)
    expect(spawn.position[2]).toBeCloseTo(z, 6)
  })

  it('puts the outer lane by the left kerb and the inner one by the median, a lane width either side of the centreline', () => {
    const line = north()
    const osm = withTags({ lanes: '3' }, line)
    const { dir, at } = lineOf(line)
    const outer = start(osm, { way: START_WAY, at: SPAWN_IN, lane: 'outer' })
    const inner = start(osm, { way: START_WAY, at: SPAWN_IN, lane: 'inner' })
    // Three lanes, no width tag: LANE_WIDTH each, so the outer lane's centre is one lane width to the left of the centre.
    expect(outer.offset).toBeCloseTo(LANE_WIDTH, 9)
    expect(inner.offset).toBeCloseTo(-LANE_WIDTH, 9)
    const [ox, oz] = at(SPAWN_IN, LANE_WIDTH)
    const [ix, iz] = at(SPAWN_IN, -LANE_WIDTH)
    expect(outer.position[0]).toBeCloseTo(ox, 6)
    expect(outer.position[2]).toBeCloseTo(oz, 6)
    expect(inner.position[0]).toBeCloseTo(ix, 6)
    expect(inner.position[2]).toBeCloseTo(iz, 6)
    // The lane changes the car's place across the road, not its distance along it or the way it faces.
    expect(Math.abs(outer.heading - inner.heading)).toBeLessThan(1e-9)
    expect(outer.heading).toBeCloseTo(Math.atan2(-dir[0], -dir[1]), 9)
  })

  it('takes the lane width from the way\'s own width, clamped the way the traffic clamps it', () => {
    // 9 m across, three lanes: 3 m each, inside LANE_WIDTH, so the outer lane is 1.5 lane widths (3 m) out.
    expect(wayLaneWidth({ id: START_WAY, nodes: [1, 2], tags: { lanes: '3', width: '9' } })).toBeCloseTo(3, 9)
    expect(laneOffset(3, 'outer', 9)).toBeCloseTo(3, 9)
    expect(laneOffset(3, 'inner', 9)).toBeCloseTo(-3, 9)
    // 15 m across, three lanes: 5 m each is wider than a lane, so LANE_WIDTH.
    expect(wayLaneWidth({ id: START_WAY, nodes: [1, 2], tags: { lanes: '3', width: '15' } })).toBeCloseTo(LANE_WIDTH, 9)
    // 4.5 m across, three lanes: 1.5 m each is narrower than a lane may be drawn, so MIN_LANE_WIDTH.
    expect(wayLaneWidth({ id: START_WAY, nodes: [1, 2], tags: { lanes: '3', width: '4.5' } })).toBeCloseTo(MIN_LANE_WIDTH, 9)
    // Two lanes: the outer lane is half a lane out, the inner one the same the other way.
    expect(laneOffset(2, 'outer')).toBeCloseTo(LANE_WIDTH / 2, 9)
    expect(laneOffset(2, 'inner')).toBeCloseTo(-LANE_WIDTH / 2, 9)
    // One lane: its centre is the centreline, for either choice.
    expect(laneOffset(1, 'outer')).toBe(0)
    expect(laneOffset(1, 'inner')).toBe(0)
  })

  it('uses traffic\'s measured lane layout when the carriageway has been measured', () => {
    const line = north()
    const osm = withTags({ lanes: '3' }, line)
    const measured = { halfWidth: 4, oneWay: true, lanesForward: 3, lanesBackward: 0 }
    const outer = findSpawn(osm, proj, { way: START_WAY, at: SPAWN_IN, lane: 'outer' }, measured)
    const inner = findSpawn(osm, proj, { way: START_WAY, at: SPAWN_IN, lane: 'inner' }, measured)
    // A 4.0 m half-width draws three lanes in to 2.39 m each (the traffic's laneLayout, with the widest bus now its real
    // 2.62 m — half a bus plus the kerb margin off the carriageway), not the snapshot's LANE_WIDTH.
    expect(outer.offset).toBeCloseTo(2.39, 9)
    expect(inner.offset).toBeCloseTo(-2.39, 9)
    expect(outer.offset).toBeLessThan(LANE_WIDTH)
  })

  it('drops a lane when the measured carriageway is too narrow, as the traffic does', () => {
    const line = north()
    const osm = withTags({ lanes: '3' }, line)
    // 3.0 m half-width: the traffic's layout keeps two lanes 2.78 m apart, and the outer one is 1.39 m out.
    const outer = findSpawn(osm, proj, { way: START_WAY, at: SPAWN_IN, lane: 'outer' }, { halfWidth: 3, oneWay: true, lanesForward: 3, lanesBackward: 0 })
    const inner = findSpawn(osm, proj, { way: START_WAY, at: SPAWN_IN, lane: 'inner' }, { halfWidth: 3, oneWay: true, lanesForward: 3, lanesBackward: 0 })
    expect(outer.offset).toBeCloseTo(1.39, 9)
    expect(inner.offset).toBeCloseTo(-1.39, 9)
  })

  it('starts anywhere along a way, in either lane', () => {
    const line = north()
    const osm = withTags({ lanes: '3' }, line)
    const { at } = lineOf(line)
    const spawn = start(osm, { way: START_WAY, at: 40, lane: 'outer' })
    const [x, z] = at(40, LANE_WIDTH)
    expect(spawn.position[0]).toBeCloseTo(x, 6)
    expect(spawn.position[2]).toBeCloseTo(z, 6)
    expect(spawn.position[1]).toBe(REST_HEIGHT)
    expect(spawn.offset).toBeCloseTo(LANE_WIDTH, 9)
  })

  it('says so when the way asked for is not there, or has no room', () => {
    const osm = withTags({ lanes: '3' }, north())
    expect(() => start(osm, { way: 1, at: SPAWN_IN, lane: 'outer' })).toThrow(/way 1/)
    expect(() => start(osm, { way: START_WAY, at: 600, lane: 'inner' })).toThrow(/short|length/i)
  })
})
