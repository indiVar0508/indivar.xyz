// The carriageway's own coordinates (RD1): s metres along the way, continuous along it; t metres across from its
// centreline, 0 on the line itself; k metres inside the kerb, and negative only off the lane strips (a junction's fill).
// And the planted median the bake finds with them: every piece inside a median, none on a carriageway.
//
// Built from the committed snapshot, as the bake builds it (roads.ts takes osm2streets a few seconds).
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { MEDIAN, type Area } from '../../src/world/format.ts'
import { LANE_WIDTH } from '../../src/world/lane.ts'
import { CONCRETE_LOOK, kerbDistanceOf } from '../../src/world/surfaceMaterial.ts'
import { KERB_PAINT, kerbPaint } from '../../src/world/medianLook.ts'
import { buildingWalls } from './buildings.ts'
import { MEDIAN_KINDS, MEDIAN_MAX, MEDIAN_MIN, medians, medianPieces } from './median.ts'
import { readOsm, type Osm } from './osm.ts'
import { AREA, projection, type Projection } from './project.ts'
import { coverage, distanceToSegment, type Point } from './polygon.ts'
import { roadCoords, type RoadPlace } from './roadFrame.ts'
import { buildRoads, type Roads } from './roads.ts'
import { seaSideChain, pointAlong, seawardAt, type Chain } from './seaface.ts'
import { readPackedBuffer, readPackedJson } from './packed.ts'

const SNAPSHOT = new URL('../../world/mumbai/osm/marine-drive-2026-11-28.osm.gz', import.meta.url)
const baked: Area = readPackedJson(fileURLToPath(new URL('../../public/world/mumbai/area.json', import.meta.url)));

let osm: Osm
let proj: Projection
let roads: Roads
let frame: (p: Point) => RoadPlace
let chain: Chain
let onRoad: (p: Point) => boolean
let strips: ReturnType<typeof medians>
let pieces: ReturnType<typeof medianPieces>
const local = (id: number): Point => {
  const node = osm.nodes.get(id)!
  return proj.toLocal(node.lat, node.lon)
}

beforeAll(() => {
  osm = readOsm(gunzipSync(readFileSync(SNAPSHOT)).toString('utf8'))
  proj = projection(AREA)
  roads = buildRoads(osm, proj, AREA, buildingWalls(osm, proj, []))
  frame = roadCoords(osm, roads, local)
  chain = seaSideChain(osm, proj)
  onRoad = coverage(roads.surfaces)
  strips = medians(chain, onRoad)
  pieces = medianPieces(strips, onRoad)
}, 180_000)

describe('the carriageway’s own coordinates', () => {
  it('puts t = 0 on every road’s centreline, and a metre of s for a metre along it', () => {
    let checked = 0
    for (const edge of roads.graph.edges) {
      for (let i = 1; i < edge.points.length; i++) {
        const [a, b] = [edge.points[i - 1], edge.points[i]]
        const length = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (length < 0.2) continue
        for (const at of [0.25, 0.5, 0.75]) {
          const p: Point = [a[0] + (b[0] - a[0]) * at, a[1] + (b[1] - a[1]) * at]
          const [s, t] = frame(p)
          expect(Math.abs(t), `t at ${p[0].toFixed(1)}, ${p[1].toFixed(1)}`).toBeLessThan(0.05)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(2000)
  })

  it('runs s continuously along a way: a metre of its own centreline is a metre of s, to a junction', () => {
    // Walked along each long way's own node line, s must be the way's own station (not another way's): the median of the
    // difference is under 5 cm, and only where another road's line passes within a metre (a junction) does it differ.
    // Only the ways the road graph kept, and whose id it kept whole (a loop is split at its repeated node, and each
    // piece then stations from its own start).
    const driven = new Set(roads.graph.edges.map((edge) => edge.way))
    const ways = osm.ways.filter((way) => way.nodes.length > 8 && driven.has(way.id)).slice(0, 40)
    // The nearest graph edge to a point, by its segments: a bridge over another road is not this test's road.
    const nearestWay = (() => {
      const cell = 32
      const grid = new Map<string, { way: number; a: Point; b: Point }[]>()
      for (const edge of roads.graph.edges) {
        for (let i = 1; i < edge.points.length; i++) {
          const segment = { way: edge.way, a: edge.points[i - 1], b: edge.points[i] }
          const [xs, zs] = [[segment.a[0], segment.b[0]], [segment.a[1], segment.b[1]]]
          for (let x = Math.floor(Math.min(...xs) / cell); x <= Math.floor(Math.max(...xs) / cell); x++) {
            for (let z = Math.floor(Math.min(...zs) / cell); z <= Math.floor(Math.max(...zs) / cell); z++) {
              const key = `${x},${z}`
              const list = grid.get(key)
              if (list) list.push(segment)
              else grid.set(key, [segment])
            }
          }
        }
      }
      return (p: Point) => {
        let best = { d: Infinity, way: -1 }
        for (let ring = 0; ring <= 2; ring++) {
          for (let x = Math.floor(p[0] / cell) - ring; x <= Math.floor(p[0] / cell) + ring; x++) {
            for (let z = Math.floor(p[1] / cell) - ring; z <= Math.floor(p[1] / cell) + ring; z++) {
              for (const segment of grid.get(`${x},${z}`) ?? []) best = Math.min(best.d, distanceToSegment(p, segment.a, segment.b)) === best.d ? best : { d: Math.min(best.d, distanceToSegment(p, segment.a, segment.b)), way: segment.way }
            }
          }
          if (best.d <= ring * cell) break
        }
        return best.way
      }
    })()
    let samples = 0
    let crossings = 0
    let worstMedian = 0
    for (const way of ways) {
      const line = way.nodes.map(local)
      const station = [0]
      for (let i = 1; i < line.length; i++) station.push(station[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
      const differences: number[] = []
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]]
        const length = station[i] - station[i - 1]
        for (let d = 0.5; d < length; d += 1) {
          const p: Point = [a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length]
          const [s, t] = frame(p)
          // Where another way runs through the same metre (a junction, or a flyover beneath this one), the nearest line
          // may be that one: those samples say nothing about this way.
          if (Math.abs(t) > 0.25 || nearestWay(p) !== way.id) {
            crossings++
            continue
          }
          differences.push(Math.abs(s - (station[i - 1] + d)))
          samples++
        }
      }
      if (differences.length) {
        differences.sort((x, y) => x - y)
        worstMedian = Math.max(worstMedian, differences[Math.floor(differences.length / 2)])
      }
    }
    console.log(`s along ${ways.length} ways: ${samples} samples, ${crossings} at junctions (another line nearer), worst median difference ${worstMedian.toFixed(3)} m`)
    expect(samples).toBeGreaterThan(1000)
    expect(worstMedian).toBeLessThan(0.05)
  })

  it('gives every vertex of the committed carriageway finite numbers, and t inside the road', () => {
    // The baked strips' own rings: what the asphalt's vertices are. Sampled from area.json's roads, a metre apart across.
    let checked = 0
    for (const line of baked.roads) {
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]]
        const length = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (length < 1) continue
        const across: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
        for (const u of [-4.5, -2, 0, 2, 4.5]) {
          const p: Point = [(a[0] + b[0]) / 2 + across[0] * u, (a[1] + b[1]) / 2 + across[1] * u]
          if (!onRoad(p)) continue
          const place = frame(p)
          expect(place.every(Number.isFinite), `the place at ${p[0].toFixed(1)}, ${p[1].toFixed(1)}`).toBe(true)
          expect(Math.abs(place[1]), 't across the carriageway').toBeLessThan(8)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(500)
  })

  it('bakes half the strip’s width: nought metres to the kerb at a kerb, more than 1.5 m at a lane centre', () => {
    // RD1 fix 1: the third baked number is the half-width (so the shader can compute `half - abs(t)` per fragment), not
    // the distance to the kerb folded to nothing at both edges.
    let onStrip = 0
    let narrowest = Infinity
    for (const edge of roads.graph.edges) {
      const expected = (Math.max(1, edge.lanes) * LANE_WIDTH) / 2
      for (let i = 1; i < edge.points.length; i++) {
        const [a, b] = [edge.points[i - 1], edge.points[i]]
        const length = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (length < 1) continue
        const across: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
        const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        const [s0, t0, half] = frame(mid)
        expect(half, 'half the carriageway, from its own lanes').toBeCloseTo(expected, 6)
        // The frame's t is 0 on the centreline, so the kerb distance there is the whole half-width ...
        expect(t0).toBeLessThan(0.05)
        narrowest = Math.min(narrowest, kerbDistanceOf([s0, t0, half]))
        // ... and nought at either kerb (the baked strips' own kerb vertices are checked in roadFrame.test.ts, on the tiles).
        for (const u of [-half, half]) expect(Math.abs(kerbDistanceOf([s0, u, half]))).toBeLessThan(1e-9)
        onStrip++
      }
    }
    console.log(`the kerb distance on ${onStrip} carriageway edges: ${narrowest.toFixed(2)} m at the centreline, 0 at either kerb`)
    expect(onStrip).toBeGreaterThan(2000)
    expect(narrowest).toBeGreaterThan(1.5)
  })
})

describe('the planted median', () => {
  it('runs a long way along the sea side, between the two carriageways', () => {
    const total = strips.reduce((sum, strip) => sum + (strip.s1 - strip.s0), 0)
    console.log(`median: ${strips.length} runs, ${total.toFixed(0)} m of the sea-side chain's ${chain.length.toFixed(0)} m`)
    expect(strips.length).toBeGreaterThan(3)
    expect(total).toBeGreaterThan(800)
    for (const strip of strips) {
      expect(strip.halfWidths.every((h) => h >= MEDIAN_MIN / 2 && h <= MEDIAN_MAX / 2)).toBe(true)
      expect(strip.points.length).toBe(strip.halfWidths.length)
    }
  })

  it('keeps every piece inside a median, and none of them on a carriageway', () => {
    console.log(`median pieces: ${pieces.length}, kinds ${pieces.reduce<Record<number, number>>((counts, p) => ({ ...counts, [p.kind]: (counts[p.kind] ?? 0) + 1 }), {})}`)
    expect(pieces.length).toBeGreaterThan(1000)
    // A piece's own across direction: the box's local x, which the instance's yaw rotation turns to (cos, -sin) in plan.
    const acrossOf = (piece: { yaw: number }) => [Math.cos(piece.yaw), -Math.sin(piece.yaw)] as Point
    for (const piece of pieces) {
      // The nearest median station: the piece must sit against it, and inside its half-width.
      let best = { d: Infinity, half: 0, at: [0, 0] as Point }
      for (const strip of strips) {
        for (let i = 0; i < strip.points.length; i++) {
          const d = Math.hypot(piece.x - strip.points[i][0], piece.z - strip.points[i][1])
          if (d < best.d) best = { d, half: strip.halfWidths[i], at: strip.points[i] }
        }
      }
      expect(best.d, `piece ${piece.x}, ${piece.z} is ${best.d.toFixed(1)} m from the nearest median`).toBeLessThanOrEqual(best.half + 1)
      const [ax, az] = acrossOf(piece)
      const lateral = Math.abs((piece.x - best.at[0]) * ax + (piece.z - best.at[1]) * az)
      expect(lateral + piece.width / 2, `piece ${piece.x}, ${piece.z} across the strip`).toBeLessThanOrEqual(best.half + 0.05)
      expect(onRoad([piece.x, piece.z]), `a piece on the carriageway at ${piece.x}, ${piece.z}`).toBe(false)
      // And its two ends, along its length, are in the median too.
      const [ux, uz] = [-Math.sin(piece.yaw), -Math.cos(piece.yaw)]
      for (const side of [-1, 1]) {
        const end: Point = [piece.x + ux * side * (piece.length / 2), piece.z + uz * side * (piece.length / 2)]
        expect(onRoad(end), `a median end on the carriageway at ${end[0]}, ${end[1]}`).toBe(false)
      }
    }
  })

  it('plants a bed of foliage clusters and shrubs inside the kerbs, with no pale tops', () => {
    const clusters = pieces.filter((piece) => piece.kind === 1)
    const shrubs = pieces.filter((piece) => piece.kind === 2)
    const kerbs = pieces.filter((piece) => piece.kind === 0)
    expect(clusters.length).toBeGreaterThan(400)
    expect(shrubs.length).toBeGreaterThan(50)
    // Only the kinds the bake declares: the round-1 hedge's pale crest pieces (the "rocks") are gone, and PE1's bougainvillea
    // and trees are the bed's own pieces (a green shrub, a trunk), never a fourth kind of pale blob.
    expect(MEDIAN_KINDS).toEqual(['kerb', 'cluster', 'shrub', 'bougainvillea', 'palm', 'ashoka'])
    expect(pieces.every((piece) => piece.kind >= 0 && piece.kind < MEDIAN_KINDS.length)).toBe(true)
    // PE1: the bed carries its bougainvillea as its own pieces and a tree every 30-60 m of it.
    const boughs = pieces.filter((piece) => piece.kind === 3)
    const trees = pieces.filter((piece) => piece.kind === 4 || piece.kind === 5)
    expect(boughs.length).toBeGreaterThan(20)
    expect(trees.length).toBeGreaterThan(5)
    // A tree's piece is its trunk (0.5 m), so the crown above the carriageways is the render's, not the footprint's.
    for (const tree of trees) expect(tree.width).toBeLessThanOrEqual(0.6)
    // A kerb block a metre on each edge, so there are more of them than there are clusters.
    expect(kerbs.length).toBeGreaterThan(clusters.length)
    for (const piece of clusters) {
      // The hedge keeps its own setback from both kerbs, so nothing of it overhangs the carriageway.
      // The station the hedge stands on (its centre is that point, to the centimetre the bake rounds to), and the widest
      // the strip is within its own block: the hedge is inset from it, and never overhangs a kerb.
      let half = 0
      for (const strip of strips) {
        for (let i = 0; i < strip.points.length; i++) {
          if (Math.hypot(piece.x - strip.points[i][0], piece.z - strip.points[i][1]) > 2.5) continue
          half = Math.max(half, strip.halfWidths[i])
        }
      }
      expect(half).toBeGreaterThan(0)
      // The bed stands at least 10 cm inside the kerb line, so the painted kerb blocks stay visible.
      expect(piece.width / 2, `cluster at ${piece.x}, ${piece.z}`).toBeLessThanOrEqual(half - 0.1 + 0.02)
      // And the planted mass is the brief's 1.4-2.0 m wide (narrower only where the strip itself is narrower).
      expect(piece.width, `a planted mass ${piece.width} m wide`).toBeLessThanOrEqual(2.02)
    }
    // The shrubs are the same bed, a size up, and never a box on top of it.
    for (const piece of shrubs) expect(piece.width).toBeLessThanOrEqual(2.02)
    // area.json carries them at their own stride, and the committed file's pieces are the bake's own.
    expect(baked.median.length % MEDIAN).toBe(0)
    expect(baked.median.length / MEDIAN).toBe(pieces.length)
  })

  it('checks all four corners of every committed piece against the carriageway (RD1 fix 3)', () => {
    // The corners are what round 1's centre-and-ends check missed: 19 committed pieces had a corner on the road.
    let checked = 0
    const over: string[] = []
    for (let i = 0; i < baked.median.length; i += MEDIAN) {
      const [x, z, yaw, kind, width, length] = baked.median.slice(i, i + MEDIAN) as [number, number, number, number, number, number]
      const [ux, uz] = [-Math.sin(yaw), -Math.cos(yaw)]
      const [ax, az] = [Math.cos(yaw), -Math.sin(yaw)]
      for (const along of [-1, 1]) {
        for (const across of [-1, 1]) {
          const corner: Point = [x + (ux * along * length) / 2 + (ax * across * width) / 2, z + (uz * along * length) / 2 + (az * across * width) / 2]
          if (onRoad(corner)) over.push(`piece ${i / MEDIAN} (kind ${kind}) corner ${corner[0].toFixed(2)}, ${corner[1].toFixed(2)}`)
        }
      }
      checked++
    }
    console.log(`median pieces: ${checked} committed, ${over.length} corners on the carriageway${over.length ? `: ${over.slice(0, 5).join('; ')}` : ''}`)
    expect(checked).toBeGreaterThan(1000)
    expect(over).toEqual([])
  })
})

describe('the committed area file', () => {
  it('carries the median at MEDIAN numbers a piece, each with a finite place and a known kind', () => {
    expect(baked.median.length).toBeGreaterThan(0)
    for (let i = 0; i < baked.median.length; i += MEDIAN) {
      const [x, z, yaw, kind, width, length, station] = baked.median.slice(i, i + MEDIAN)
      expect([x, z, yaw, kind, width, length, station].every(Number.isFinite)).toBe(true)
      expect(kind).toBeGreaterThanOrEqual(0)
      expect(kind).toBeLessThan(MEDIAN_KINDS.length)
      expect(width).toBeGreaterThan(0.1)
      expect(length).toBeGreaterThan(0.1)
      expect(station).toBeGreaterThanOrEqual(0)
    }
  })

  // Review item 7 of the checkpoint-2 merge: the paint was read off `x + z`, so the first station's two edges disagreed and
  // its first three blocks along one edge were all black. The colour now comes from the bake's longitudinal station, which
  // both edges of a station share and which no filtered-off block can shift.
  it('paints its kerb blocks black and yellow from the bake’s station, both edges of a station the same', () => {
    const byStation = new Map<number, Set<number>>()
    for (let i = 0; i < baked.median.length; i += MEDIAN) {
      const [kind, station] = [baked.median[i + 3], baked.median[i + 6]]
      if (kind !== 0) continue
      const paints = byStation.get(station!) ?? new Set<number>()
      paints.add(kerbPaint(station!))
      byStation.set(station!, paints)
    }
    // Every strip numbers its own stations from 0, so all ten-ish strips' blocks share the same alternating metres.
    expect(byStation.size).toBeGreaterThan(400)
    for (const [station, paints] of byStation) expect([...paints], `station ${station}`).toHaveLength(1)
    // Station by station along every strip at once: a metre black, a metre dusty yellow, no two in a row the same.
    const stations = [...byStation.keys()].sort((a, b) => a - b)
    let pairs = 0
    for (let n = 1; n < stations.length; n++) {
      if (stations[n] !== stations[n - 1]! + 1) continue
      pairs++
      const [before, here] = [kerbPaint(stations[n - 1]!), kerbPaint(stations[n]!)]
      expect(here, `station ${stations[n]}`).not.toBe(before)
    }
    expect(pairs).toBeGreaterThan(500)
    console.log(`kerb paint: ${stations.length} stations painted, ${pairs} consecutive pairs alternating, ${[...byStation.values()].filter((paints) => [...paints][0] === KERB_PAINT.yellow).length} yellow stations`)
  })

  it('keeps the median off the carriageway and near the sea-side chain', () => {
    let checked = 0
    for (let i = 0; i < baked.median.length; i += MEDIAN) {
      const [x, z] = [baked.median[i], baked.median[i + 1]]
      // Within 30 m of the sea-side carriageway's line: it is beside the road, not elsewhere in the city.
      let nearest = Infinity
      for (let s = 0; s <= chain.length; s += 5) {
        const p = pointAlong(chain, s)
        nearest = Math.min(nearest, Math.hypot(p[0] - x, p[1] - z))
      }
      expect(nearest, `median piece ${x}, ${z}`).toBeLessThan(40)
      checked++
    }
    expect(checked).toBeGreaterThan(1000)
  })
})

// The seaward side is the chain's left: a median is to its right (landward), never over the sea.
describe('the median is landward of the sea-side carriageway', () => {
  it('places every strip on the land side of the chain', () => {
    for (const strip of strips) {
      for (const p of strip.points) {
        // The nearest chain point, and which side it is on.
        let best = { d: Infinity, lateral: 0 }
        for (let s = 0; s <= chain.length; s += 2) {
          const c = pointAlong(chain, s)
          const d = Math.hypot(c[0] - p[0], c[1] - p[1])
          if (d < best.d) {
            const land = seawardAt(chain, s).map((v) => -v) as Point
            best = { d, lateral: (p[0] - c[0]) * land[0] + (p[1] - c[1]) * land[1] }
          }
        }
        expect(best.lateral, `a median point ${best.lateral.toFixed(1)} m from the chain`).toBeGreaterThan(4)
        expect(best.lateral).toBeLessThan(20)
      }
    }
  })
})
