import { describe, expect, it } from 'vitest'
import type { Osm, OsmNode, OsmWay, Tags } from './osm.ts'
import { AREA, projection } from './project.ts'
import { findSpawn, REST_HEIGHT, SPAWN_IN, START_WAY } from './spawn.ts'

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

describe('findSpawn', () => {
  it('starts SPAWN_IN metres along the start way from its first node, facing along it', () => {
    expect(START_WAY).toBe(22846055)
    expect(SPAWN_IN).toBe(25)
    const line: LatLon[] = [[18.929846, 72.821904], [18.9302, 72.8221], [18.93035, 72.82218]]
    const spawn = findSpawn(extract([startWay(line)]), proj)
    const [a, b] = [local(line[0]), local(line[1])]
    const [length, along] = [Math.hypot(b[0] - a[0], b[1] - a[1]), [b[0] - a[0], b[1] - a[1]]]
    const dir = along.map((v) => v / length)
    expect(spawn.way).toBe(START_WAY)
    expect(spawn.length).toBeCloseTo(length + Math.hypot(...local(line[2]).map((v, i) => v - b[i])), 6)
    expect(spawn.position[0]).toBeCloseTo(a[0] + dir[0] * SPAWN_IN, 6)
    expect(spawn.position[1]).toBe(REST_HEIGHT)
    expect(spawn.position[2]).toBeCloseTo(a[1] + dir[1] * SPAWN_IN, 6)
    expect(spawn.heading).toBeCloseTo(Math.atan2(-dir[0], -dir[1]), 9)
  })

  it('walks past the first segment onto the second when the way bends', () => {
    // 20 m north, then 40 m east: the point is 5 m along the second segment, facing east.
    const [a, b, c]: LatLon[] = [[18.93, 72.82], [18.93 + 20 / 111320, 72.82], [18.93 + 20 / 111320, 72.82 + 40 / 104600]]
    const spawn = findSpawn(extract([startWay([a, b, c])]), proj)
    expect(spawn.heading).toBeCloseTo(-Math.PI / 2, 3)
    expect(spawn.position[0]).toBeGreaterThan(local(b)[0])
    expect(spawn.position[2]).toBeCloseTo(local(b)[1], 1)
  })

  it('says so when the start way is missing or has no room', () => {
    expect(() => findSpawn(extract([{ id: 1, tags: { highway: 'primary' }, line: [[18.93, 72.82], [18.931, 72.82]] }]), proj)).toThrow(/22846055/)
    expect(() => findSpawn(extract([startWay([[18.93, 72.82], [18.93, 72.8201]])]), proj)).toThrow(/short|length/i)
  })
})
