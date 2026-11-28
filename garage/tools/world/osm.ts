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

// With entity processing off, the predefined entities and numeric references arrive verbatim, so decode
// exactly those, in one pass (no double decoding). Anything else, a custom entity included, stays as written.
const PREDEFINED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function decode(value: string): string {
  return value.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (whole, name?: string, dec?: string, hex?: string) => {
    if (name) return PREDEFINED[name]
    const code = dec !== undefined ? Number(dec) : parseInt(hex as string, 16)
    return code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole
  })
}

function tagsOf(el: RawElement): Tags {
  const tags: Tags = {}
  for (const t of el.tag ?? []) tags[decode(t.k)] = decode(t.v)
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
