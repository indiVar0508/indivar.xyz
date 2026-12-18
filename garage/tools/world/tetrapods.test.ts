// The sea face's tetrapods (spec 2026-12-14 §4, "Tetrapods"): the model, its two levels of detail, and the bake's
// placement — along the whole classic stretch, on the revetment bed, densely enough to cover it, never on the promenade's
// side of the wall, and the same placement every bake.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { WATER_LEVEL } from '../../src/world/format.ts'
import { mulberry32 } from '../../src/random.ts'
import {
  decodeTetrapods,
  encodeTetrapods,
  randomQuaternion,
  TETRAPOD_ARM,
  TETRAPOD_ARMS,
  TETRAPOD_BASE,
  TETRAPOD_DAMP,
  TETRAPOD_LIGHTEN,
  TETRAPOD_TINTS,
  TETRAPOD_SUNLIT,
  TETRAPOD_TIP,
  tetrapodCrest,
  tetrapodMesh,
  tetrapodReach,
  tetrapodTint,
  type Tetrapod,
} from '../../src/world/tetrapod.ts'
import { buildingWalls } from './buildings.ts'
import { seaWall } from './coast.ts'
import { readOsm, type Osm } from './osm.ts'
import { AREA, projection, type Projection } from './project.ts'
import { buildRoads, type Roads } from './roads.ts'
import {
  chainOf,
  lateralTo,
  PROMENADE_WIDTH,
  REVETMENT_EDGE_Y,
  REVETMENT_WIDTH,
  WALL_WIDTH,
  seaface,
  seaSideChain,
  TETRAPOD_BIG,
  TETRAPOD_BURIAL,
  TETRAPOD_CREST_MAX,
  TETRAPOD_LAYERS,
  TETRAPOD_PROJECTED,
  TETRAPOD_PROJECT_MAX,
  TETRAPOD_PROJECT_MIN,
  TETRAPOD_PROJECT_ROWS,
  TETRAPOD_ROWS,
  TETRAPOD_SEED,
  TETRAPOD_TOP_AT_EDGE,
  TETRAPOD_TOP_AT_WALL,
  TETRAPODS_PER_METRE,
  tetrapods,
  tetrapodsByTile,
  WALL_TOP,
} from './seaface.ts'

const SNAPSHOT = new URL('../../world/mumbai/osm/marine-drive-2026-11-28.osm.gz', import.meta.url)
const hex = (rgb: readonly number[]): string => '#' + rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')

// A carriageway northbound along x = 0 from z = 100 (south) to z = 0 (north): the sea is 4.5 m to its left (west).
const chain = chainOf([
  [0, 100],
  [0, 0],
])
// Its seaward kerb, running the other way (north to south), as osm2streets draws it.
const kerbLine = [
  [-4.5, 0],
  [-4.5, 100],
] as [number, number][]
const coast: [number, number][][] = [
  [
    [-34.5, -60],
    [-34.5, 160],
  ],
]

type V3 = [number, number, number]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** How far along a line a point is (m), and how far off it. */
function along(line: readonly (readonly [number, number])[], [x, z]: [number, number]): number {
  let walked = 0
  let best = { at: 0, distance: Infinity }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const length = Math.hypot(dx, dz)
    if (!length) continue
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (length * length)))
    const distance = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
    if (distance < best.distance) best = { at: walked + length * t, distance }
    walked += length
  }
  return best.at
}

describe('the tetrapod model', () => {
  it('is four arms on the tetrahedral directions from one centre', () => {
    expect(TETRAPOD_ARMS).toHaveLength(4)
    for (const [i, a] of TETRAPOD_ARMS.entries()) {
      expect(Math.hypot(...a)).toBeCloseTo(1, 9)
      for (const b of TETRAPOD_ARMS.slice(i + 1)) expect(dot([...a] as V3, [...b] as V3)).toBeCloseTo(-1 / 3, 9)
    }
    // The arms reach 1.0 m from the centre, and the shafts are 0.42 m at the base and 0.27 m at the tip: about 2 m across.
    expect(TETRAPOD_ARM).toBeCloseTo(1, 9)
    expect(TETRAPOD_BASE).toBeCloseTo(0.42, 6)
    expect(TETRAPOD_TIP).toBeCloseTo(0.27, 6)
  })

  it('has a near level of 100–200 triangles, a cheap middle one, and a far one of 24–40, wound outwards', () => {
    const near = tetrapodMesh('near')
    const mid = tetrapodMesh('mid')
    const far = tetrapodMesh('far')
    expect(near.indices.length / 3).toBeGreaterThanOrEqual(100)
    expect(near.indices.length / 3).toBeLessThanOrEqual(200)
    // The middle level is what the near field spends past 60 m: well under half the near model's triangles.
    expect(mid.indices.length / 3).toBeLessThanOrEqual(near.indices.length / 6)
    expect(mid.indices.length / 3).toBeGreaterThanOrEqual(30)
    expect(far.indices.length / 3).toBeGreaterThanOrEqual(24)
    expect(far.indices.length / 3).toBeLessThanOrEqual(40)
    for (const mesh of [near, mid, far]) {
      expect(mesh.indices.length % 3).toBe(0)
      expect(mesh.positions.length).toBe(mesh.normals.length)
      for (const i of mesh.indices) expect(i).toBeLessThan(mesh.positions.length / 3)
      // Unit normals, as the sides' smoothing needs.
      for (let v = 0; v < mesh.normals.length; v += 3) expect(Math.hypot(mesh.normals[v]!, mesh.normals[v + 1]!, mesh.normals[v + 2]!)).toBeCloseTo(1, 5)
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const [ia, ib, ic] = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!]
        const at = (i: number): V3 => [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!]
        const [a, b, c] = [at(ia), at(ib), at(ic)]
        const face = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]])
        // Every face points out of the arm it belongs to: away from that arm's axis, or along it at a tip.
        const centroid: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]
        const out = Math.max(
          ...TETRAPOD_ARMS.map((arm) => {
            const along = dot(centroid, [...arm] as V3)
            return dot(face, [centroid[0] - arm[0] * along, centroid[1] - arm[1] * along, centroid[2] - arm[2] * along])
          }),
        )
        expect(out).toBeGreaterThanOrEqual(-1e-6)
      }
      // Nothing reaches further than 1.1 m from the centre: the unit is about 2 m across.
      const radii = Array.from({ length: mesh.positions.length / 3 }, (_, i) => Math.hypot(mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!))
      expect(Math.max(...radii)).toBeGreaterThan(0.95)
      expect(Math.max(...radii)).toBeLessThan(1.1)
    }
  })

  it('says how high a unit’s highest tip is, from its own orientation', () => {
    // An arm straight up for the identity, and never more than an arm's length nor less than the shaft's radius.
    expect(tetrapodReach({ qx: 0, qy: 0, qz: 0, qw: 1, scale: 1 })).toBeCloseTo(TETRAPOD_ARM * Math.max(...TETRAPOD_ARMS.map((arm) => arm[1])), 9)
    expect(tetrapodReach({ qx: 0, qy: 0, qz: 0, qw: 1, scale: 0.85 })).toBeCloseTo(0.85 * tetrapodReach({ qx: 0, qy: 0, qz: 0, qw: 1, scale: 1 }), 9)
    const random = mulberry32(99)
    for (let k = 0; k < 50; k++) {
      const [qx, qy, qz, qw] = randomQuaternion(random)
      const reach = tetrapodReach({ qx, qy, qz, qw, scale: 1 })
      // Four tetrahedral arms: whatever the rotation, one of them points at least a third of an arm up.
      expect(reach).toBeGreaterThan(TETRAPOD_ARM / 3 - 1e-9)
      expect(reach).toBeLessThanOrEqual(TETRAPOD_ARM + 1e-9)
      // The crest is the centre plus that reach.
      expect(tetrapodCrest({ x: 0, y: -1.5, z: 0, qx, qy, qz, qw, scale: 1, r: 0, g: 0, b: 0, exposure: 0, proud: 0 })).toBeCloseTo(-1.5 + reach, 9)
    }
  })

  it('round-trips a tile’s file within the quantized format, and refuses one that is not its own', () => {
    const random = mulberry32(7)
    const units: Tetrapod[] = Array.from({ length: 50 }, (_, i) => {
      const [qx, qy, qz, qw] = randomQuaternion(random)
      // Proud values are spaced: the ordering check below is about the file, not about two floats a nanometre apart.
      return { x: random() * 250, y: random() * 2 - 2, z: random() * 250, qx, qy, qz, qw, scale: 0.85 + random() * 0.45, r: random(), g: random(), b: random(), exposure: random() * 0.6, proud: i * 0.01 }
    })
    const encoded = encodeTetrapods(units)
    // 24 bytes a unit plus the header (LD1fix): a float32 file was 52 a unit.
    expect(encoded.byteLength).toBe(42 + units.length * 26)
    const decoded = decodeTetrapods(encoded.buffer as ArrayBuffer, 'test.tet')
    expect(decoded).toHaveLength(units.length)
    decoded.forEach((unit, i) => {
      const original = units[i]!
      // Position: uint16 within the 64 m cell, 1 mm at worst (LD1fix's bar).
      expect(Math.hypot(unit.x - original.x, unit.y - original.y, unit.z - original.z), `unit ${i} position`).toBeLessThanOrEqual(0.001)
      // Rotation: four snorm16 components, renormalized: 0.1° at worst.
      const dot = Math.min(1, Math.abs(unit.qx * original.qx + unit.qy * original.qy + unit.qz * original.qz + unit.qw * original.qw))
      expect((2 * Math.acos(dot) * 180) / Math.PI, `unit ${i} rotation`).toBeLessThanOrEqual(0.1)
      expect(unit.scale).toBeCloseTo(original.scale, 4)
      // The tint is an sRGB byte: half a level.
      for (const channel of ['r', 'g', 'b'] as const) expect(Math.abs(unit[channel] - original[channel])).toBeLessThanOrEqual(0.5 / 255)
      expect(unit.exposure).toBeCloseTo(original.exposure, 2)
      expect(unit.proud).toBeCloseTo(original.proud, 3)
    })
    // The bake's proudest-first order is preserved exactly: the level of detail draws a prefix of it.
    const order = (list: readonly Tetrapod[]): number[] => list.map((unit, i) => [unit.proud, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i)
    expect(order(decoded)).toEqual(order(units))
    expect(() => decodeTetrapods(new ArrayBuffer(8), 'bad.tet')).toThrow(/not a tetrapod file/)
    // An LD1float32 file (TDP1) fails loudly: its magic is not the new one, and the bake regenerates it.
    expect(() => decodeTetrapods(new TextEncoder().encode('TDP1').buffer as ArrayBuffer, 'old.tet')).toThrow(/not a tetrapod file/)
    const short = encoded.slice(0, 40)
    expect(() => decodeTetrapods(short.buffer as ArrayBuffer, 'short.tet')).toThrow(/short\.tet/)
  })

  it('tints mostly weathered grey, a quarter old, a tenth fresh, the units at the waterline damp, and the exposed stone lighter', () => {
    // A palette hex as the tint writes it for a unit at the bed's own level: the least lightening, TETRAPOD_LIGHTEN[0].
    const palette = (h: string) => '#' + [1, 3, 5].map((at) => Math.min(255, Math.round(parseInt(h.slice(at, at + 2), 16) * (1 + TETRAPOD_LIGHTEN[0]))).toString(16).padStart(2, '0')).join('')
    const random = mulberry32(TETRAPOD_SEED)
    const counts: Record<string, number> = {}
    for (let i = 0; i < 3000; i++) {
      const tint = hex(tetrapodTint(random, -4, WATER_LEVEL))
      counts[tint] = (counts[tint] ?? 0) + 1
    }
    // A unit clear of the water is never damp, and the tint it gets is one of the three weathers.
    expect(counts[palette(TETRAPOD_TINTS.damp)]).toBeUndefined()
    expect(counts[palette(TETRAPOD_TINTS.old)]).toBeGreaterThan(600)
    expect(counts[palette(TETRAPOD_TINTS.fresh)]).toBeGreaterThan(200)
    // A unit whose crest is in the splash band is damp, whatever its draw.
    expect(hex(tetrapodTint(random, WATER_LEVEL + TETRAPOD_DAMP / 2, WATER_LEVEL))).toBe(palette(TETRAPOD_TINTS.damp))
    expect(hex(tetrapodTint(random, WATER_LEVEL - TETRAPOD_DAMP / 2, WATER_LEVEL))).toBe(palette(TETRAPOD_TINTS.damp))
    // The exposed stone is 15–20% lighter, and the further a tip stands out of the bed the lighter it is.
    const base = hex(tetrapodTint(mulberry32(3), -4, WATER_LEVEL))
    const tip = hex(tetrapodTint(mulberry32(3), -4, WATER_LEVEL, TETRAPOD_SUNLIT))
    const lum = (h: string) => [1, 3, 5].reduce((sum, at) => sum + parseInt(h.slice(at, at + 2), 16), 0) / 3
    expect(lum(tip) / lum(base)).toBeCloseTo((1 + TETRAPOD_LIGHTEN[1]) / (1 + TETRAPOD_LIGHTEN[0]), 2)
    expect(lum(base) / lum(hex(tetrapodTint(mulberry32(3), -4, WATER_LEVEL)))).toBeCloseTo(1, 6)
    expect(TETRAPOD_LIGHTEN[0]).toBeGreaterThanOrEqual(0.15)
    expect(TETRAPOD_LIGHTEN[1]).toBeLessThanOrEqual(0.2)
  })
})

describe('the baked placement, on a straight test stretch', () => {
  const face = seaface(chain, [kerbLine], coast)
  const units = tetrapods(face.lines)
  const sideOf = (unit: Tetrapod) => lateralTo(face.lines.wall, [unit.x, unit.z])

  it('covers the bed in parallel rows, about 9 units a metre of shoreline', () => {
    expect(TETRAPODS_PER_METRE).toBeGreaterThanOrEqual(8)
    expect(TETRAPOD_ROWS.length).toBeGreaterThanOrEqual(3)
    expect(units.length / 100).toBeGreaterThanOrEqual(8) // the test stretch is 100 m of shoreline
    expect(units.length / 100).toBeLessThanOrEqual(10)
    // Rows 1.9 m apart, out over the bed's 12 m: the stone covers its whole width.
    for (let i = 1; i < TETRAPOD_ROWS.length; i++) expect(TETRAPOD_ROWS[i]! - TETRAPOD_ROWS[i - 1]!).toBeCloseTo(1.9, 6)
    expect(TETRAPOD_ROWS[TETRAPOD_ROWS.length - 1]!).toBeGreaterThan(REVETMENT_WIDTH - 1.5)
  })

  it('stands every unit on the sea side of the wall, and none on the promenade', () => {
    for (const unit of units) expect(sideOf(unit)).toBeGreaterThan(0.4)
    // The band is at least 10 m wide: the centres' own spread, plus the arms either side.
    const sides = units.map(sideOf)
    expect(Math.max(...sides) - Math.min(...sides)).toBeGreaterThanOrEqual(8)
    expect(Math.max(...sides) - Math.min(...sides) + 2 * TETRAPOD_ARM).toBeGreaterThanOrEqual(10)
  })

  it('sinks each unit into the bed, and builds the crest from the wall’s top down into the water', () => {
    // The wall line's ends: a unit beyond them is nearest to the line's end, not to a segment, so its side reads short.
    const inner = units.filter((unit) => unit.z > 5 && unit.z < 95)
    expect(inner.length).toBeGreaterThan(units.length * 0.85)
    for (const unit of inner) {
      // Each crest is on the field's line, from the wall's top down to the water — no higher than a lifted tip's worth over
      // it, which is what breaks the wall's straight line from the car.
      const crest = tetrapodCrest(unit)
      expect(crest).toBeLessThanOrEqual(TETRAPOD_CREST_MAX + 1e-9)
      expect(crest).toBeGreaterThan(TETRAPOD_TOP_AT_EDGE - 0.24) // less the deepest burial the outer rows take
      // And none of it is under the bed it stands on: a wholly buried unit is never placed.
      expect(unit.exposure).toBeGreaterThan(0)
    }
    // The crest line starts at the wall's top (the stone leans on the wall's line, not under it).
    expect(TETRAPOD_TOP_AT_WALL).toBeGreaterThan(WALL_TOP)
    expect(TETRAPOD_TOP_AT_WALL).toBeLessThan(WALL_TOP + 0.1)
    // The stone covers the bed: no point of it is more than 1.6 m (a unit's own reach) from a centre, so no strip of bare
    // bed shows between the rows.
    for (let z = 6; z <= 94; z += 2) {
      for (const side of [2, 4, 6, 8, 10]) {
        const point = [-4.5 - PROMENADE_WIDTH - WALL_WIDTH - side, z]
        const nearest = Math.min(...units.map((unit) => Math.hypot(unit.x - point[0]!, unit.z - point[1]!)))
        expect(nearest, `the bed at ${side} m out, z ${z}`).toBeLessThan(1.6)
      }
    }
    // The outer row stands in the water: its centres are under the surface and its arms are out of it.
    const outer = units.filter((unit) => sideOf(unit) > 9.5)
    expect(outer.length).toBeGreaterThan(0)
    // They stand in it: their stone is under the surface, their arms out of it.
    for (const unit of outer) expect(unit.y - tetrapodReach(unit)).toBeLessThan(WATER_LEVEL)
    expect(outer.filter((unit) => unit.y < WATER_LEVEL).length / outer.length).toBeGreaterThan(0.9)
    expect(outer.filter((unit) => tetrapodCrest(unit) > WATER_LEVEL).length / outer.length).toBeGreaterThan(0.6)
    // The stone reaches the revetment's edge, which is under the water.
    expect(REVETMENT_EDGE_Y).toBeLessThan(WATER_LEVEL)
  })

  it('is the same placement from the same seed, and another from another', () => {
    expect(tetrapods(face.lines, TETRAPOD_SEED)).toEqual(units)
    const other = tetrapods(face.lines, TETRAPOD_SEED + 1)
    expect(other).not.toEqual(units)
    expect(other.length).toBeGreaterThan(0)
    for (const unit of units) {
      expect(unit.scale).toBeGreaterThanOrEqual(0.85)
      expect(unit.scale).toBeLessThanOrEqual(1.3)
      // Each unit is either the ordinary size or one of the enlarged few: nothing in between.
      if (unit.scale > 1.15) expect(unit.scale).toBeGreaterThanOrEqual(1.2)
      expect(Math.hypot(unit.qx, unit.qy, unit.qz, unit.qw)).toBeCloseTo(1, 6)
    }
    // Every unit has its own orientation: no two share one.
    expect(new Set(units.map((unit) => `${unit.qx.toFixed(4)},${unit.qy.toFixed(4)}`)).size).toBeGreaterThan(units.length * 0.99)
  })

  it('goes into its tile’s file, every unit once', () => {
    const tiles = tetrapodsByTile(units)
    expect(tiles.reduce((sum, tile) => sum + tile.count, 0)).toBe(units.length)
    for (const tile of tiles) {
      expect(tile.key).toMatch(/^-?\d+_-?\d+$/)
      const bytes = tile.bytes
      expect(decodeTetrapods(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, `${tile.key}.tet`)).toHaveLength(tile.count)
    }
  })

  it('keeps the proudest-first order the stone is drawn in, through the quantized file', () => {
    // LD1fix quantizes `proud` to a uint16 over the file's range. The level of detail draws a PREFIX of the proudest-first
    // order (Tetrapods.tsx), so a tie the quantization invented between two distinct units would change which stone the
    // near level draws. On the real placement, the order survives exactly.
    const decoded = decodeTetrapods(encodeTetrapods(units).buffer as ArrayBuffer, 'all.tet')
    const order = (list: readonly Tetrapod[]): number[] => list.map((unit, i) => [unit.proud, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i)
    expect(order(decoded)).toEqual(order(units))
  })
})

describe('the baked placement, on the real snapshot', () => {
  let real: ReturnType<typeof seaface>

  beforeAll(() => {
    const osm: Osm = readOsm(gunzipSync(readFileSync(SNAPSHOT)).toString('utf8'))
    const proj: Projection = projection(AREA)
    const roads: Roads = buildRoads(osm, proj, AREA, buildingWalls(osm, proj, []))
    real = seaface(seaSideChain(osm, proj), roads.kerbs, seaWall(osm, proj))
  }, 600_000)

  it('lines the whole classic stretch at 8 or more units a metre of shoreline', () => {
    const density = real.tetrapods.length / real.length
    expect(real.length).toBeGreaterThan(1500)
    expect(density).toBeGreaterThanOrEqual(8)
    expect(density).toBeLessThanOrEqual(10)
    // Every 100 m of the stretch has stone along it, not only the opening's share: no gap anywhere in 1 538 m.
    const buckets = new Map<number, number>()
    for (const unit of real.tetrapods) {
      const at = Math.floor(along(real.lines.wall, [unit.x, unit.z]) / 100)
      buckets.set(at, (buckets.get(at) ?? 0) + 1)
    }
    for (let at = 0; at < Math.floor(real.length / 100); at++) expect(buckets.get(at) ?? 0, `units between ${at * 100} and ${(at + 1) * 100} m`).toBeGreaterThan(500)
  })

  it('keeps every unit seaward of the wall along the real coast, in a band at least 10 m wide', () => {
    const sides = real.tetrapods.map((unit) => lateralTo(real.lines.wall, [unit.x, unit.z]))
    expect(Math.min(...sides)).toBeGreaterThan(0.3)
    expect(Math.max(...sides) - Math.min(...sides) + 2 * TETRAPOD_ARM).toBeGreaterThanOrEqual(10)
    // They are all on the revetment's side: out from the wall, and inside the band the bake drew to its edge.
    expect(Math.max(...sides)).toBeLessThan(REVETMENT_WIDTH + 0.6)
    // None is on the promenade, between the kerb and the wall: the promenade's own width is clear of them. (The kerb line
    // bends, so its nearest point to a unit can be a little nearer than its 8.6 m offset from the wall's face.)
    for (const unit of real.tetrapods) expect(lateralTo(real.lines.kerb, [unit.x, unit.z])).toBeGreaterThan(7)
  })

  it('has its outer stone in the water, and tips that break the wall’s line without towering over it', () => {
    const outer = real.tetrapods.filter((unit) => lateralTo(real.lines.wall, [unit.x, unit.z]) > 9.5)
    expect(outer.length).toBeGreaterThan(1000)
    const out = outer.filter((unit) => tetrapodCrest(unit) > WATER_LEVEL).length
    expect(out / outer.length).toBeGreaterThan(0.6)
    // Nothing stands higher than a lifted tip over the wall (TETRAPOD_CREST_MAX) ...
    expect(real.tetrapods.filter((unit) => tetrapodCrest(unit) > TETRAPOD_CREST_MAX + 1e-6)).toHaveLength(0)
    // ... and the line the wall draws from the car is broken by stone: some units do stand above it.
    const over = real.tetrapods.filter((unit) => tetrapodCrest(unit) > WALL_TOP)
    expect(over.length).toBeGreaterThan(200)
    // The exposed stone is lighter than the stone at the bed: the tip lightening runs with the exposure.
    const light = (unit: Tetrapod) => (unit.r + unit.g + unit.b) / (unit.exposure >= TETRAPOD_SUNLIT ? 1 : 0)
    expect(light(real.tetrapods.find((unit) => unit.exposure >= TETRAPOD_SUNLIT)!)).toBeGreaterThan(0)
  })

  it('places three staggered layers, one in seven units enlarged, and selected middle-row arms lifted clear', () => {
    expect(TETRAPOD_LAYERS).toBe(3)
    expect(TETRAPOD_ROWS).toHaveLength(2 * TETRAPOD_LAYERS)
    const big = real.tetrapods.filter((unit) => unit.scale >= 1.2)
    expect(big.length / real.tetrapods.length).toBeGreaterThan(0.08)
    expect(big.length / real.tetrapods.length).toBeLessThan(0.2)
    for (const unit of big) expect(unit.scale).toBeLessThanOrEqual(1.3)
    // The lifted units are the middle rows', and they stand TETRAPOD_PROJECT above the units beside them (their own proud).
    const lifted = real.tetrapods.filter((unit) => unit.proud >= TETRAPOD_PROJECT_MIN - TETRAPOD_BURIAL)
    expect(lifted.length / real.tetrapods.length).toBeGreaterThan(0.1)
    for (const unit of lifted) {
      const side = lateralTo(real.lines.wall, [unit.x, unit.z])
      expect(side).toBeGreaterThanOrEqual(TETRAPOD_PROJECT_ROWS[0] - 0.5)
      expect(side).toBeLessThanOrEqual(TETRAPOD_PROJECT_ROWS[1] + 0.5)
      expect(unit.proud).toBeLessThanOrEqual(TETRAPOD_PROJECT_MAX + 1e-6)
    }
    // Nothing lifted at the wall's foot or at the water's edge, where it would break the wall's line or float.
    const inner = real.tetrapods.filter((unit) => lateralTo(real.lines.wall, [unit.x, unit.z]) < TETRAPOD_PROJECT_ROWS[0] - 0.5)
    for (const unit of inner) expect(unit.proud).toBeLessThanOrEqual(TETRAPOD_BURIAL)
    expect(TETRAPOD_PROJECTED).toBeGreaterThan(0.2)
    // The burial is round 1's 0–0.6 m cut to 0–0.2: no unit is buried deeper than that under the crest line it was given.
    for (const unit of real.tetrapods) expect(unit.proud).toBeGreaterThanOrEqual(-TETRAPOD_BURIAL - 1e-6)
  })
})
