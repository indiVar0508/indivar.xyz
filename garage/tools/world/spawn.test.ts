import { describe, expect, it } from 'vitest'
import type { Osm, OsmNode, OsmWay, Tags } from './osm.ts'
import { AREA, projection } from './project.ts'
import { findSpawn, REST_HEIGHT, SPAWN_IN } from './spawn.ts'

const proj = projection(AREA)
const MD = 72.82 // Marine Drive runs north along this meridian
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

const marineDrive = { id: 1, tags: { highway: 'primary', name: 'Marine Drive', oneway: 'yes' }, line: [18.93, 18.932, 18.936, 18.937, 18.94, 18.9404, 18.944, 18.95].map((lat): LatLon => [lat, MD]) }
const service = (id: number, lat: number, tags: Tags = {}) => ({ id, tags: { highway: 'service', ...tags }, line: [[lat, MD], [lat, MD + 0.0005]] as LatLon[] })
const local = (at: LatLon) => proj.toLocal(...at)

describe('findSpawn', () => {
  it('takes the first public service road north of the line that meets Marine Drive, at its far end, facing Marine Drive', () => {
    const osm = extract([
      marineDrive,
      service(10, 18.932), // south of the line
      service(11, 18.936, { access: 'private' }),
      service(12, 18.936, { access: 'customers' }),
      { id: 13, tags: { highway: 'residential' }, line: [[18.937, MD], [18.937, MD + 0.0005]] },
      { id: 14, tags: { highway: 'service' }, line: [[18.9385, MD + 0.0002], [18.9385, MD + 0.0007]] }, // meets nothing
      service(16, 18.944),
      service(15, 18.94),
    ])
    const spawn = findSpawn(osm, proj, 18.934)
    expect(spawn.way).toBe(15)
    const [end, start] = [local([18.94, MD + 0.0005]), local([18.94, MD])]
    const along = [start[0] - end[0], start[1] - end[1]].map((v) => v / Math.hypot(start[0] - end[0], start[1] - end[1]))
    expect(spawn.length).toBeCloseTo(Math.hypot(start[0] - end[0], start[1] - end[1]), 6)
    expect(spawn.position[0]).toBeCloseTo(end[0] + along[0] * SPAWN_IN, 6)
    expect(spawn.position[1]).toBe(REST_HEIGHT)
    expect(spawn.position[2]).toBeCloseTo(end[1] + along[1] * SPAWN_IN, 6)
    expect(REST_HEIGHT).toBe(0.5)
    // Marine Drive is to the west: heading a quarter turn from north, anticlockwise seen from above.
    expect(spawn.heading).toBeCloseTo(Math.PI / 2, 2)
  })

  it('on a road that leaves Marine Drive and comes back, starts at the point farthest from it, facing the nearer way back', () => {
    // East 32 m, then 54 m north-east, then 63 m west back to Marine Drive: the far corner is 63 m from it.
    const loop = { id: 20, tags: { highway: 'service' }, line: [[18.94, MD], [18.94, MD + 0.0003], [18.9404, MD + 0.0006], [18.9404, MD]] as LatLon[] }
    const spawn = findSpawn(extract([marineDrive, loop]), proj, 18.934)
    expect(spawn.way).toBe(20)
    const [far, next] = [local([18.9404, MD + 0.0006]), local([18.9404, MD])]
    const along = [next[0] - far[0], next[1] - far[1]].map((v) => v / Math.hypot(next[0] - far[0], next[1] - far[1]))
    expect(spawn.position[0]).toBeCloseTo(far[0] + along[0] * SPAWN_IN, 6)
    expect(spawn.position[2]).toBeCloseTo(far[1] + along[1] * SPAWN_IN, 6)
    expect(spawn.heading).toBeCloseTo(Math.atan2(-along[0], -along[1]), 9)
  })

  it('says so when no road fits', () => {
    expect(() => findSpawn(extract([marineDrive, service(10, 18.932)]), proj, 18.934)).toThrow(/no public service road/)
  })
})
