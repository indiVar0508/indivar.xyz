import { describe, expect, it, vi } from 'vitest'
import type { Osm, OsmNode, Tags } from './osm.ts'
import { AREA, projection } from './project.ts'

// untangle() always hands back simple counter-clockwise rings, so no OSM input reaches the check behind it. Here it
// passes rings through as drawn, so the check before triangulating is what stands between a bad ring and earcut.
vi.mock('./polygon.ts', async (original) => ({
  ...(await original<typeof import('./polygon.ts')>()),
  untangle: (ring: [number, number][]) => (ring.length >= 3 ? [ring] : []),
}))
const { buildingWalls, extrudeBuildings } = await import('./buildings.ts')

const proj = projection(AREA)
type LatLon = [lat: number, lon: number]
// A 20 m square drawn anticlockwise seen from above (east, north, west, south), and a 6 m courtyard in it.
const outline: LatLon[] = [[18.94, 72.82], [18.94, 72.8202], [18.9402, 72.8202], [18.9402, 72.82]]
const courtyard: LatLon[] = [[18.94007, 72.82007], [18.94007, 72.82013], [18.94013, 72.82013], [18.94013, 72.82007]]

function extract(rings: { id: number; ring: LatLon[]; tags?: Tags }[], relation?: { outer: number; inner: number }): Osm {
  const nodes = new Map<number, OsmNode>()
  const ways = rings.map(({ id, ring, tags = {} }, w) => {
    const ids = ring.map(([lat, lon], k) => {
      nodes.set(w * 100 + k + 1, { lat, lon, tags: {} })
      return w * 100 + k + 1
    })
    return { id, nodes: [...ids, ids[0]], tags }
  })
  const relations = relation
    ? [{ id: 900, tags: { type: 'multipolygon', building: 'yes' }, members: [{ type: 'way', ref: relation.outer, role: 'outer' }, { type: 'way', ref: relation.inner, role: 'inner' }] }]
    : []
  return { nodes, ways, relations }
}
const build = (osm: Osm) => () => extrudeBuildings(osm, proj, [])
const walls = (osm: Osm) => () => buildingWalls(osm, proj, [])

describe('building rings before triangulating', () => {
  it('pass a simple anticlockwise outline and a clockwise courtyard', () => {
    const osm = extract([{ id: 1, ring: outline }, { id: 2, ring: courtyard }], { outer: 1, inner: 2 })
    expect(build(osm)().roofs.indices.length).toBeGreaterThan(0)
  })

  it('stop the bake at an outline that crosses itself, naming its way and where it is', () => {
    const bowtie: LatLon[] = [outline[0], outline[2], outline[1], outline[3]]
    const osm = extract([{ id: 7, ring: bowtie, tags: { building: 'yes' } }])
    expect(build(osm)).toThrow(/^the outline of way 7 at 18\.940000, 72\.820000 \(x -?\d+\.\d, z -?\d+\.\d\) is not simple \(4 points\)$/)
    expect(walls(osm)).toThrow(/outline of way 7 .* is not simple/)
  })

  it('stop the bake at an outline that runs clockwise', () => {
    const osm = extract([{ id: 8, ring: [...outline].reverse(), tags: { building: 'yes' } }])
    expect(build(osm)).toThrow(/outline of way 8 at .* runs clockwise or has no area/)
  })

  it('stop the bake at a courtyard that crosses itself', () => {
    const bowtie: LatLon[] = [courtyard[0], courtyard[2], courtyard[1], courtyard[3]]
    const osm = extract([{ id: 1, ring: outline }, { id: 2, ring: bowtie }], { outer: 1, inner: 2 })
    expect(build(osm)).toThrow(/^the courtyard of way 2 at 18\.9401[0-9]+, 72\.8200[0-9]+ \(x .*\) is not simple \(4 points\)$/)
  })
})
