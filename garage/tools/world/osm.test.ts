import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readOsm } from './osm.ts'

const osm = readOsm(readFileSync(new URL('./fixtures/crossing.osm', import.meta.url), 'utf8'))

describe('readOsm', () => {
  it('reads nodes with coordinates and tags', () => {
    expect(osm.nodes.size).toBe(10)
    expect(osm.nodes.get(2)).toEqual({ lat: 18.94, lon: 72.82, tags: {} })
    expect(osm.nodes.get(6)?.tags).toEqual({ name: 'Tower' })
  })

  it('finds 2 roads with their tags and node refs', () => {
    const roads = osm.ways.filter((w) => w.tags.highway)
    expect(roads.map((w) => w.id)).toEqual([100, 101])
    expect(roads[0].nodes).toEqual([1, 2, 3])
    expect(roads[0].tags).toEqual({ highway: 'primary', name: 'North Road' })
  })

  it('finds 1 building and 1 coastline', () => {
    const buildings = osm.ways.filter((w) => w.tags.building)
    expect(buildings).toHaveLength(1)
    expect(buildings[0].tags['building:levels']).toBe('5')
    expect(buildings[0].nodes).toEqual([6, 7, 8, 6])
    expect(osm.ways.filter((w) => w.tags.natural === 'coastline')).toHaveLength(1)
  })

  it('reads relations with members', () => {
    expect(osm.relations).toEqual([
      { id: 200, members: [{ type: 'way', ref: 102, role: 'outer' }], tags: { type: 'multipolygon', building: 'yes' } },
    ])
  })

  it('decodes the predefined entities and numeric references in tag values', () => {
    const xml = `<osm><node id="1" lat="1" lon="2"><tag k="name" v="A &amp; B &quot;q&quot; &apos;s&apos; &lt;t&gt; &#233; &#xE9; &#x1F600;"/></node></osm>`
    expect(readOsm(xml).nodes.get(1)?.tags.name).toBe('A & B "q" \'s\' <t> \u00e9 \u00e9 \u{1F600}')
  })

  it('decodes once: an escaped ampersand is not decoded again', () => {
    const xml = `<osm><node id="1" lat="1" lon="2"><tag k="name" v="&amp;lt; &amp;#233;"/></node></osm>`
    expect(readOsm(xml).nodes.get(1)?.tags.name).toBe('&lt; &#233;')
  })

  it('does not expand custom entities or DOCTYPE definitions', () => {
    const evil = `<?xml version="1.0"?><!DOCTYPE osm [<!ENTITY x "BOOM">]><osm><node id="1" lat="1" lon="2"><tag k="name" v="&x;"/></node></osm>`
    expect(readOsm(evil).nodes.get(1)?.tags.name).toBe('&x;')
  })

  it('reads an empty document', () => {
    const empty = readOsm('<osm version="0.6"></osm>')
    expect(empty.nodes.size).toBe(0)
    expect(empty.ways).toEqual([])
    expect(empty.relations).toEqual([])
  })
})
