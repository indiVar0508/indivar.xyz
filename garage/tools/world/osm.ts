import { XMLParser } from 'fast-xml-parser'

export type Tags = Record<string, string>

export interface OsmNode {
  lat: number
  lon: number
  tags: Tags
}
export interface OsmWay {
  id: number
  nodes: number[]
  tags: Tags
}
export interface OsmMember {
  type: string
  ref: number
  role: string
}
export interface OsmRelation {
  id: number
  members: OsmMember[]
  tags: Tags
}
export interface Osm {
  nodes: Map<number, OsmNode>
  ways: OsmWay[]
  relations: OsmRelation[]
}

// The snapshot is untrusted input: no entity expansion, no DOCTYPE processing. Attribute values stay
// strings (so tag values like "5" are not turned into numbers); ids and coordinates are converted below.
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  processEntities: false,
  ignoreDeclaration: true,
  isArray: (name) => name === 'node' || name === 'way' || name === 'relation' || name === 'nd' || name === 'tag' || name === 'member',
})

interface RawTag { k: string; v: string }
interface RawElement { id: string; lat?: string; lon?: string; tag?: RawTag[]; nd?: { ref: string }[]; member?: { type: string; ref: string; role: string }[] }

function tagsOf(el: RawElement): Tags {
  const tags: Tags = {}
  for (const t of el.tag ?? []) tags[t.k] = t.v
  return tags
}

export function readOsm(xml: string): Osm {
  const doc = parser.parse(xml) as { osm?: { node?: RawElement[]; way?: RawElement[]; relation?: RawElement[] } }
  const root = doc.osm ?? {}
  const nodes = new Map<number, OsmNode>()
  for (const n of root.node ?? []) nodes.set(Number(n.id), { lat: Number(n.lat), lon: Number(n.lon), tags: tagsOf(n) })
  const ways = (root.way ?? []).map((w) => ({ id: Number(w.id), nodes: (w.nd ?? []).map((nd) => Number(nd.ref)), tags: tagsOf(w) }))
  const relations = (root.relation ?? []).map((r) => ({
    id: Number(r.id),
    members: (r.member ?? []).map((m) => ({ type: m.type, ref: Number(m.ref), role: m.role })),
    tags: tagsOf(r),
  }))
  return { nodes, ways, relations }
}
