// The tetrapod: the concrete armour unit the sea face's revetment is built of (spec 2026-12-14 §4, "Tetrapods"). An
// original model, built here in code: four tapered arms on the tetrahedral directions from one centre, so no arm points at
// another and the unit reads the same from any side. Each arm is a frustum of the same eight (near) or four (far) sided
// shaft: base radius 0.42 m at 0.16 m from the centre, a long taper to 0.27 m at 0.94 m, a short chamfer to 0.21 m at the
// 1.0 m tip and a flat tip face, so the unit is 2.0 m across and its tips are blunt, not spiked. The sides' normals are
// smooth (each arm is one rounded shaft); only the tip faces are hard.
//
// Three levels of detail, all from this same table of rings: near 112 triangles, middle 40, far 28. The world draws each
// inside its own band (TETRAPOD_NEAR_LOD, TETRAPOD_MID_LOD; src/world/Tetrapods.tsx), thinned by stoneShare past them.
//
// The bake writes a tile's units to `<i>_<j>.tet` (encodeTetrapods; the world reads them with decodeTetrapods), so this
// module is imported by both the bake and the drive world and must not touch the DOM or three.
import { mulberry32 } from '../random.ts'

/** Where a tetrapod's arms reach, in metres from its centre: the unit is about 2 m across at scale 1. */
export const TETRAPOD_ARM = 1.0
/** A unit's base radius at the centre knot and its radius at the tip face, in metres (scale 1). */
export const TETRAPOD_BASE = 0.42
export const TETRAPOD_TIP = 0.27
/**
 * The three levels of detail, by the distance (m) from the camera to the cell's middle (src/world/Tetrapods.tsx): the near
 * model inside TETRAPOD_NEAR_LOD, the cheap middle one inside TETRAPOD_MID_LOD, the far one beyond. At 60 m a unit is under
 * 25 px on a desktop canvas and the 4-sided middle model reads as the 6-sided one; at 160 m it is 10 px, where 28 triangles
 * are plenty. The near level is the stone's whole cost (112 triangles a unit), so its band is short.
 */
export const TETRAPOD_NEAR_LOD = 55
export const TETRAPOD_MID_LOD = 160

/** The share of a cell's units each level draws. The field overlaps three times over (9 units a metre of a 12 m band, each
 *  2 m across), so half of it is under other stone: the drawn half is the *proudest* half (the units whose crest stands
 *  highest above the bed), which is why a shorter share reads as the same bank with recognisable tips rather than as a
 *  thinner one. */
export const TETRAPOD_NEAR_SHARE = 0.4
export const TETRAPOD_MID_SHARE = 0.4
/** The density's own distances and band (m): past the middle level the far stone halves by 180 m and thins to three in ten
 *  by 320 m, each eased over this band, a unit at a time, so no 64 m cell's stone steps at once. */
export const TETRAPOD_HALF_LOD = 180
export const TETRAPOD_THIN_LOD = 320
export const TETRAPOD_BAND = 40
/** What the far field keeps of the middle level's share past the half and the thin distance: half, then a fifth of it, so
 *  the stone 350 m out — behind the haze, at six pixels a unit — is a lighter line on the water, not a bank. */
export const TETRAPOD_FAR_KEEPS = [0.5, 0.18] as const

/** The share of a cell's units drawn at `distance` metres: the level's own share inside the level's band, then a smooth
 *  thinning past the middle level, and never a step (a 40 m band, `TETRAPOD_BAND`, over which the share slides). */
export function stoneShare(distance: number): number {
  if (distance < TETRAPOD_NEAR_LOD) return TETRAPOD_NEAR_SHARE
  if (distance < TETRAPOD_MID_LOD) return TETRAPOD_MID_SHARE
  const half = Math.min(1, Math.max(0, (distance - (TETRAPOD_HALF_LOD - TETRAPOD_BAND / 2)) / TETRAPOD_BAND))
  const thin = Math.min(1, Math.max(0, (distance - (TETRAPOD_THIN_LOD - TETRAPOD_BAND / 2)) / TETRAPOD_BAND))
  return TETRAPOD_MID_SHARE * (1 - (1 - TETRAPOD_FAR_KEEPS[0]) * half - (TETRAPOD_FAR_KEEPS[0] - TETRAPOD_FAR_KEEPS[1]) * thin)
}

/** The four arm directions: the tetrahedral directions from the centre, unit length. */
export const TETRAPOD_ARMS: readonly (readonly [number, number, number])[] = [
  [1, 1, 1],
  [1, -1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
].map((arm) => {
  const length = Math.hypot(...arm)
  return arm.map((v) => v / length) as [number, number, number]
})

/** A mesh in the form the world's materials take: flat arrays, indexed triangles. */
export interface TetrapodMesh {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

type V3 = [number, number, number]
type Readonly3 = readonly [number, number, number]
type Ring = { t: number; r: number }
const NEAR_RINGS: readonly Ring[] = [
  { t: 0.16, r: TETRAPOD_BASE },
  { t: 0.94, r: TETRAPOD_TIP },
  { t: 1.0, r: 0.21 },
]
const MID_RINGS: readonly Ring[] = [
  { t: 0.16, r: TETRAPOD_BASE },
  { t: 1.0, r: 0.25 },
]
const FAR_RINGS: readonly Ring[] = [
  { t: 0.16, r: TETRAPOD_BASE },
  { t: 1.0, r: 0.24 },
]

/** A level of detail: the near model, the cheap middle one, and the far one. */
export type TetrapodLod = 'near' | 'mid' | 'far'

/** The triangles of one level of detail: `near` 112, `mid` 40, `far` 28. */
export function tetrapodMesh(lod: TetrapodLod): TetrapodMesh {
  const sides = lod === 'near' ? 6 : lod === 'mid' ? 4 : 3
  const rings = lod === 'near' ? NEAR_RINGS : lod === 'mid' ? MID_RINGS : FAR_RINGS
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const push = (p: Readonly3, n: Readonly3 = [0, 0, 0]): number => {
    positions.push(p[0], p[1], p[2])
    normals.push(n[0], n[1], n[2])
    return positions.length / 3 - 1
  }
  for (const arm of TETRAPOD_ARMS) {
    // A frame across the arm: one perpendicular, and the other by cross product.
    const [ax, ay, az] = arm
    const across: V3 = Math.abs(ay) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const u: V3 = normalize([ay * across[2] - az * across[1], az * across[0] - ax * across[2], ax * across[1] - ay * across[0]])
    const v: V3 = [ay * u[2] - az * u[1], az * u[0] - ax * u[2], ax * u[1] - ay * u[0]]
    const ring = (t: number, r: number): V3[] =>
      Array.from({ length: sides }, (_, k) => {
        const angle = (k / sides) * Math.PI * 2
        const [c, s] = [Math.cos(angle), Math.sin(angle)]
        return [ax * t + (u[0] * c + v[0] * s) * r, ay * t + (u[1] * c + v[1] * s) * r, az * t + (u[2] * c + v[2] * s) * r]
      })
    // The shaft: one ring of shared vertices per station, its normals accumulated from the bands either side of it, so
    // the arm is smooth down its length (the "softened edges").
    const stations = rings.map(({ t, r }) => ring(t, r))
    const shaft = stations.map((points) => points.map((p) => push(p)))
    for (let i = 0; i + 1 < stations.length; i++) {
      for (let k = 0; k < sides; k++) {
        const [k2] = [(k + 1) % sides]
        const quad = [stations[i]![k]!, stations[i]![k2]!, stations[i + 1]![k2]!, stations[i + 1]![k]!]
        // Two triangles per band, wound so they face out of the shaft.
        addTriangle(positions, normals, indices, [shaft[i]![k]!, shaft[i]![k2]!, shaft[i + 1]![k2]!], quad, arm)
        addTriangle(positions, normals, indices, [shaft[i]![k]!, shaft[i + 1]![k2]!, shaft[i + 1]![k]!], quad, arm)
      }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!)
      // A shaft vertex no triangle touched (none: every band vertex is in two) keeps a radial normal if it must.
      if (length > 0) for (let c = 0; c < 3; c++) normals[i + c]! /= length
    }
    // The flat tip: a fan of its own vertices (hard edges, unlike the shaft), facing the arm's way.
    const tipRing = stations[stations.length - 1]!
    const tip = tipRing.map((p) => push(p, arm))
    for (let k = 1; k + 1 < sides; k++) indices.push(tip[0]!, tip[k]!, tip[k + 1]!)
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) }
}

// A triangle of a shaft band, wound to face outward (the side the quad's own normal points at), with its face normal
// added to the three vertices it uses.
function addTriangle(positions: number[], normals: number[], indices: number[], ids: [number, number, number], quad: Readonly3[], arm: Readonly3): void {
  const [a, b, c] = ids.map((i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]] as V3)
  const face = cross([b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!])
  // The quad's outward side is away from its own centre's radial offset from the arm: flip if the normal points inward.
  const centre: V3 = [(quad[0]![0] + quad[2]![0]) / 2, (quad[0]![1] + quad[2]![1]) / 2, (quad[0]![2] + quad[2]![2]) / 2]
  const outward: V3 = [centre[0]! - arm[0] * dot(centre, arm), centre[1]! - arm[1] * dot(centre, arm), centre[2]! - arm[2] * dot(centre, arm)]
  if (dot(face, outward) < 0) {
    indices.push(ids[0]!, ids[2]!, ids[1]!)
    for (const i of ids) for (let k = 0; k < 3; k++) normals[i * 3 + k]! -= face[k]!
  } else {
    indices.push(ids[0]!, ids[1]!, ids[2]!)
    for (const i of ids) for (let k = 0; k < 3; k++) normals[i * 3 + k]! += face[k]!
  }
}

const cross = (a: Readonly3, b: Readonly3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: Readonly3, b: Readonly3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

function normalize([x, y, z]: V3): V3 {
  const length = Math.hypot(x, y, z) || 1
  return [x / length, y / length, z / length]
}

/** One tetrapod as the bake places it, and a tile's file keeps it: where its centre is, how it is turned, its scale, its
 *  tint (sRGB, 0 to 1), and how far (m) its highest tip stands above the bed at its own foot — its exposure, the number the
 *  bake sorts a cell's stone by (the proudest first) and lightens its tint with. */
export interface Tetrapod {
  x: number
  y: number
  z: number
  /** Its orientation as a unit quaternion. */
  qx: number
  qy: number
  qz: number
  qw: number
  /** 0.85 to 1.15, or 1.2 to 1.3 for the one unit in seven the bake enlarges. */
  scale: number
  r: number
  g: number
  b: number
  /** Metres from the bed at the unit's own foot to its highest tip: how far out of the rubble it stands, which is what
   *  lightens its tint. */
  exposure: number
  /** Metres its highest tip stands above the field's local crest line: how far it is lifted clear of the units beside it.
   *  A cell's stone is drawn proudest first, so the units a thinning drops are the ones that were flush with the rubble. */
  proud: number
}

/** A tile's tetrapods: `<i>_<j>.tet` is "TDP1", the count as a little-endian u32, then 13 float32 per unit (the 12th is
 *  its exposure and the 13th its proudness; round 1's files had 11). */
export const TETRAPOD_MAGIC = 'TDP1'
export const TETRAPOD_STRIDE = 13
const HEADER = TETRAPOD_MAGIC.length + 4

export function encodeTetrapods(units: readonly Tetrapod[]): Uint8Array {
  const buffer = new ArrayBuffer(HEADER + units.length * TETRAPOD_STRIDE * 4)
  const view = new DataView(buffer)
  for (let k = 0; k < TETRAPOD_MAGIC.length; k++) view.setUint8(k, TETRAPOD_MAGIC.charCodeAt(k))
  view.setUint32(TETRAPOD_MAGIC.length, units.length, true)
  let at = HEADER
  for (const unit of units) {
    for (const value of [unit.x, unit.y, unit.z, unit.qx, unit.qy, unit.qz, unit.qw, unit.scale, unit.r, unit.g, unit.b, unit.exposure, unit.proud]) {
      view.setFloat32(at, value, true)
      at += 4
    }
  }
  return new Uint8Array(buffer)
}

/** A tile's units, from its `.tet` file; `name` heads any error. */
export function decodeTetrapods(buffer: ArrayBuffer, name = 'tetrapod file'): Tetrapod[] {
  const view = new DataView(buffer)
  const magic = buffer.byteLength >= HEADER ? String.fromCharCode(...new Uint8Array(buffer, 0, TETRAPOD_MAGIC.length)) : ''
  if (magic !== TETRAPOD_MAGIC) throw new Error(`${name}: not a tetrapod file: it does not start with ${TETRAPOD_MAGIC}`)
  const count = view.getUint32(TETRAPOD_MAGIC.length, true)
  if (buffer.byteLength !== HEADER + count * TETRAPOD_STRIDE * 4) {
    throw new Error(`${name}: ${buffer.byteLength} bytes; ${count} tetrapods need ${HEADER + count * TETRAPOD_STRIDE * 4}`)
  }
  const read = ((): (() => number) => {
    let at = HEADER
    return () => {
      const value = view.getFloat32(at, true)
      at += 4
      return value
    }
  })()
  return Array.from({ length: count }, () => {
    const unit = { x: read(), y: read(), z: read(), qx: read(), qy: read(), qz: read(), qw: read(), scale: read(), r: read(), g: read(), b: read(), exposure: read(), proud: read() }
    return unit
  })
}

/**
 * A tile's stone from its `.tet`: none when area.json says the tile has none (the file is not even requested), and
 * exactly the count area.json says otherwise. A file that is short or long is a failed load, not a shorter field: the
 * tile is fetched again (Area.tsx's `tileLoads` forgets a failed load), never drawn with stone missing.
 */
export function tileTetrapods(buffer: ArrayBuffer, name: string, expected: number): Tetrapod[] {
  if (expected === 0) return []
  const units = decodeTetrapods(buffer, name)
  if (units.length !== expected) throw new Error(`${name}: ${units.length} tetrapods; area.json lists ${expected} for the tile`)
  return units
}

/** How far (m) a unit's highest arm reaches above its centre, at its own orientation and scale: its crest, the point the
 *  bake's rows are set by (tools/world/seaface.ts). */
export function tetrapodReach(unit: Pick<Tetrapod, 'qx' | 'qy' | 'qz' | 'qw' | 'scale'>): number {
  return unit.scale * TETRAPOD_ARM * Math.max(...TETRAPOD_ARMS.map((arm) => armY(arm, unit.qx, unit.qy, unit.qz, unit.qw)))
}

/** The height of a unit's highest tip: its centre's height plus its reach. */
export const tetrapodCrest = (unit: Tetrapod): number => unit.y + tetrapodReach(unit)

/** How high an arm points after the rotation `q` (the y row of the quaternion's rotation matrix). */
export function armY([x, y, z]: readonly [number, number, number], qx: number, qy: number, qz: number, qw: number): number {
  return 2 * (qx * qy + qz * qw) * x + (1 - 2 * (qx * qx + qz * qz)) * y + 2 * (qy * qz - qx * qw) * z
}

/** A random unit quaternion (uniform over the rotations), from a seeded stream: Shoemake's method. */
export function randomQuaternion(random: () => number): [number, number, number, number] {
  const [u1, u2, u3] = [random(), random(), random()]
  const [a, b] = [Math.sqrt(1 - u1), Math.sqrt(u1)]
  return [a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2), b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)]
}

/** A tetrapod's tint: mostly weathered concrete grey, a quarter older and darker, a tenth new and pale, and a damp,
 *  slightly green darker grey for the units standing at the waterline (spec §4, "a damp band of algae at the waterline"). */
export const TETRAPOD_TINTS = {
  weathered: ['#6f6e69', '#8a8984'],
  old: '#55554f',
  fresh: '#b2b0a8',
  damp: '#4d5148',
} as const

/** How far (m) a unit's crest (its highest tip) must be from the water for it to be drawn damp: the splash band. A unit's
 *  centre is a metre or more lower (its arms reach 1 m), so the crest is what reads as "at the waterline" — a tenth of the
 *  field's centres would be "within 0.5 m of the water" if every unit in the splash zone were counted. */
export const TETRAPOD_DAMP = 0.6

/** The share the exposed upper stone is lightened by, and how far (m) above the bed a unit's crest must stand to take all
 *  of it: 15% for stone at the bed's own level, 20% for a tip TETRAPOD_SUNLIT out of it (spec §4, "the dry tops read
 *  lighter than the wet stone"). */
export const TETRAPOD_LIGHTEN = [0.15, 0.2] as const
export const TETRAPOD_SUNLIT = 0.5

/** The tint the bake gives one unit, from its seeded stream, the height (m) of its highest tip above the water and how far
 *  (m) that tip stands above the bed: the exposed upper surfaces are lightened, so the proud tips read as tips and the
 *  bank is not one dark mass. */
export function tetrapodTint(random: () => number, crestY: number, waterLevel: number, exposure = 0): [number, number, number] {
  const pick = random()
  let hex: string
  if (Math.abs(crestY - waterLevel) <= TETRAPOD_DAMP) hex = TETRAPOD_TINTS.damp
  else if (pick < 0.1) hex = TETRAPOD_TINTS.fresh
  else if (pick < 0.35) hex = TETRAPOD_TINTS.old
  else {
    const [from, to] = TETRAPOD_TINTS.weathered
    hex = mixHex(from, to, random())
  }
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
  // 15–20% lighter, in proportion to how far the crest stands out of the bed: the exposed tips catch the sky.
  const sunlit = 1 + TETRAPOD_LIGHTEN[0] + (TETRAPOD_LIGHTEN[1] - TETRAPOD_LIGHTEN[0]) * Math.max(0, Math.min(1, exposure / TETRAPOD_SUNLIT))
  return [r! * sunlit, g! * sunlit, b! * sunlit]
}

function mixHex(a: string, b: string, t: number): string {
  const channels = [1, 3, 5].map((at) => Math.round(parseInt(a.slice(at, at + 2), 16) * (1 - t) + parseInt(b.slice(at, at + 2), 16) * t))
  return `#${channels.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/** The seeded stream the bake's placement uses: one seed, the same placement every bake. */
export const tetrapodRandom = (seed: number): (() => number) => mulberry32(seed)
