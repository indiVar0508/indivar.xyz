// The planting builders (M4 S4): every one of them is pure and seeded, so the same seed gives the same triangles on every
// machine; the two LODs stay inside their budgets; and no builder leaves a degenerate triangle for the wind to pull into a
// spike. The counts printed here are the numbers the report and the LOD budgets are set from.
import { BufferGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { ashokaGeometry, ashokaTriangles, ASHOKA_BUILT } from './ashoka'
import { finish, type Part } from './geom'
import { palmGeometry, palmTriangles, PALM_BUILT } from './palm'
import { flowerGeometry, flowerTriangles, shrubGeometry, shrubTriangles } from './shrub'
import { gustAt, swayAt, WIND_FLUTTER_REACH, WIND_PERIOD, WIND_REACH, windTime } from './wind'

const built = (p: Part): BufferGeometry => finish(p)
const count = (p: Part): number => built(p).getAttribute('position').count / 3

/** The same soup, vertex for vertex: two builds of one seed are one geometry. */
function same(a: Part, b: Part): void {
  expect(a.positions.length, 'vertex count').toBe(b.positions.length)
  for (let i = 0; i < a.positions.length; i++) expect(a.positions[i], `position ${i}`).toBe(b.positions[i])
  for (let i = 0; i < a.colours.length; i++) expect(a.colours[i], `colour ${i}`).toBe(b.colours[i])
  for (let i = 0; i < a.wind.length; i++) expect(a.wind[i], `wind ${i}`).toBe(b.wind[i])
}

/** No triangle with no area: the builders drop them as they are added, so none can reach a shader. */
function noDegenerate(geometry: BufferGeometry): void {
  const position = geometry.getAttribute('position')
  for (let i = 0; i < position.count; i += 3) {
    const [ax, ay, az] = [position.getX(i), position.getY(i), position.getZ(i)]
    const [bx, by, bz] = [position.getX(i + 1), position.getY(i + 1), position.getZ(i + 1)]
    const [cx, cy, cz] = [position.getX(i + 2), position.getY(i + 2), position.getZ(i + 2)]
    const [abx, aby, abz] = [bx - ax, by - ay, bz - az]
    const [acx, acy, acz] = [cx - ax, cy - ay, cz - az]
    const area2 = (aby * acz - abz * acy) ** 2 + (abz * acx - abx * acz) ** 2 + (abx * acy - aby * acx) ** 2
    expect(area2, `triangle ${i / 3}`).toBeGreaterThan(1e-12)
  }
}

const heightOf = (geometry: BufferGeometry): number => {
  geometry.computeBoundingBox()
  return geometry.boundingBox!.max.y - geometry.boundingBox!.min.y
}

describe('the planting builders', () => {
  it('build the same geometry from one seed, on every machine', () => {
    for (const build of [
      () => palmGeometry('near', 7),
      () => palmGeometry('far', 7),
      () => ashokaGeometry('near', 7),
      () => shrubGeometry('near', 7),
      () => flowerGeometry('near', 7),
    ]) {
      same(build(), build())
    }
    // And another seed is another plant, not the same one twice.
    expect(palmGeometry('near', 7).positions.slice(0, 9)).not.toEqual(palmGeometry('near', 8).positions.slice(0, 9))
    expect(shrubGeometry('near', 7).positions.slice(0, 9)).not.toEqual(shrubGeometry('near', 8).positions.slice(0, 9))
  })

  it('spends its triangles where the brief puts them', () => {
    const near = palmTriangles('near')
    const far = palmTriangles('far')
    console.log(`palm: near ${near}, far ${far} triangles`)
    expect(near).toBeGreaterThanOrEqual(800)
    expect(near).toBeLessThanOrEqual(1500)
    expect(far).toBeGreaterThanOrEqual(80)
    expect(far).toBeLessThanOrEqual(200)
    const ashoka = { near: ashokaTriangles('near'), far: ashokaTriangles('far') }
    console.log(`ashoka: near ${ashoka.near}, far ${ashoka.far} triangles`)
    expect(ashoka.near).toBeGreaterThan(250)
    expect(ashoka.near).toBeLessThan(700)
    expect(ashoka.far).toBeGreaterThan(30)
    expect(ashoka.far).toBeLessThan(160)
    const shrub = { near: shrubTriangles('near'), far: shrubTriangles('far') }
    const flower = { near: flowerTriangles('near'), far: flowerTriangles('far') }
    console.log(`shrub: near ${shrub.near}, far ${shrub.far}; flower: near ${flower.near}, far ${flower.far} triangles`)
    // The bed is 2,528 placements: the far shrub is the one that has to stay cheap, the near one may be a bush.
    expect(shrub.near).toBeGreaterThan(90)
    expect(shrub.near).toBeLessThanOrEqual(180)
    expect(shrub.far).toBeLessThanOrEqual(32)
    expect(flower.near).toBeGreaterThanOrEqual(32)
    expect(flower.near).toBeLessThanOrEqual(64)
    expect(flower.far).toBeLessThanOrEqual(20)
  })

  it('leaves no degenerate triangle in any LOD', () => {
    for (const p of [
      palmGeometry('near'),
      palmGeometry('far'),
      ashokaGeometry('near'),
      ashokaGeometry('far'),
      shrubGeometry('near'),
      shrubGeometry('far'),
      flowerGeometry('near'),
      flowerGeometry('far'),
    ]) {
      noDegenerate(built(p))
    }
  })

  it('gives the palm a coconut crown: fronds arch over and hang, they do not stand up like a fern', () => {
    for (const seed of [1, 2, 3, 7, 11]) {
      const g = built(palmGeometry('near', seed))
      const pos = g.getAttribute('position')
      const flex = g.getAttribute('windFlex')
      // The crown point: the knot lobe's centre is the highest-y vertex of the trunk; find it as the mean of vertices
      // within 0.5 m of the trunk's top ring, which is where every frond starts.
      let crownY = 0
      for (let i = 0; i < pos.count; i++) if (flex.getX(i) < 0.3 && pos.getY(i) > crownY) crownY = pos.getY(i)
      // Leaflet and frond tips (flex near 1) that are well out from the crown: most must end below the crown point.
      let outer = 0
      let below = 0
      let highest = 0
      let lowest = Infinity
      for (let i = 0; i < pos.count; i++) {
        if (flex.getX(i) < 0.85) continue
        outer++
        if (pos.getY(i) < crownY) below++
        highest = Math.max(highest, pos.getY(i) - crownY)
        lowest = Math.min(lowest, pos.getY(i) - crownY)
      }
      console.log(`palm seed ${seed}: ${below}/${outer} tips below the crown, highest ${highest.toFixed(2)} m above, lowest ${lowest.toFixed(2)} m below`)
      expect(below / outer, `seed ${seed}`).toBeGreaterThan(0.7)
      // The upper fronds rise briefly: under a metre and a half above the crown, never a fern's two metres.
      expect(highest).toBeLessThan(1.5)
      // The lowest, oldest fronds hang nearly straight down, well under the crown.
      expect(lowest).toBeLessThan(-1.8)
    }
  })

  it('builds the trees at the height the median scales them by', () => {
    const palm = built(palmGeometry('near'))
    const ashoka = built(ashokaGeometry('near'))
    console.log(`palm built ${heightOf(palm).toFixed(2)} m (constant ${PALM_BUILT}), ashoka ${heightOf(ashoka).toFixed(2)} m (${ASHOKA_BUILT})`)
    expect(Math.abs(heightOf(palm) - PALM_BUILT)).toBeLessThan(0.12)
    expect(Math.abs(heightOf(ashoka) - ASHOKA_BUILT)).toBeLessThan(0.12)
    // A palm's crown is wider than its trunk; the ashoka is a column, taller than it is wide.
    const box = (g: BufferGeometry) => g.boundingBox!
    expect(Math.max(box(palm).max.x - box(palm).min.x, box(palm).max.z - box(palm).min.z)).toBeGreaterThan(3)
    const column = Math.max(box(ashoka).max.x - box(ashoka).min.x, box(ashoka).max.z - box(ashoka).min.z)
    expect(column).toBeGreaterThan(0.6)
    expect(column).toBeLessThan(2.2)
  })

  it('sits a shrub on the bed, one unit tall and one across, as the placement assumes', () => {
    for (const lod of ['near', 'far'] as const) {
      const shrub = built(shrubGeometry(lod))
      shrub.computeBoundingBox()
      const box = shrub.boundingBox!
      expect(box.min.y, `${lod} shrub base`).toBeCloseTo(0, 2)
      expect(box.max.y - box.min.y).toBeCloseTo(1, 1)
      // The lobes normalise to one across; the leaf cards that break its outline reach just past that.
      expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z)).toBeGreaterThan(0.95)
      expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z)).toBeLessThan(1.2)
      // Its crown is loose in the wind, its base is not.
      const wind = shrub.getAttribute('windFlex')
      expect(wind.getX(0)).toBeLessThan(0.5)
      expect(Math.max(...Array.from({ length: wind.count }, (_, i) => wind.getX(i)))).toBeGreaterThan(0.8)
    }
    // The bracts ride the same unit space: above the crown, on the driver-facing -x side.
    const flowers = built(flowerGeometry('near'))
    flowers.computeBoundingBox()
    expect(flowers.boundingBox!.min.y).toBeGreaterThan(0.6)
    expect(flowers.boundingBox!.max.x).toBeLessThan(0)
  })
})

describe('the planting wind', () => {
  it('is a sea breeze: centimetres at a shrub’s tips, decimetres at a palm’s', () => {
    let worst = 0
    for (let t = 0; t < WIND_PERIOD; t += 0.5) {
      for (let n = 0; n < 12; n++) {
        // A shrub a metre tall at full flexibility, the loosest a plant gets.
        const [dx, , dz] = swayAt(0, 0.8, 0, n * 7, 0, 1, 1, t)
        worst = Math.max(worst, Math.hypot(dx, dz))
      }
    }
    console.log(`wind: worst shrub-tip sway ${(worst * 100).toFixed(1)} cm (reach ${WIND_REACH} m per metre of height)`)
    expect(worst).toBeGreaterThan(0.03)
    expect(worst).toBeLessThan(0.2)
    // A palm's crown, at the top of its height, stays under a quarter of a metre: a breeze, not a storm.
    const palm = Math.max(...Array.from({ length: 200 }, (_, i) => Math.hypot(...swayAt(0, 4, 0, i * 3, 0, 5.3, 1, i * 0.7).filter((_, k) => k !== 1))))
    expect(palm).toBeLessThan(0.25)
    expect(palm).toBeGreaterThan(0.05)
    // The flutter is small next to the gust it rides on.
    expect(WIND_FLUTTER_REACH).toBeLessThan(WIND_REACH / 4)
  })

  it('moves neighbouring plants together, and a plant’s own leaves with it', () => {
    const t = 31.7
    // Two plants half a metre apart see the same gust within a few percent: the bed leans as a bed.
    const a = gustAt(120, -400, t)
    const b = gustAt(120.5, -400, t)
    // The gust's own wavelength is 30 m (wave number 0.21), so half a metre is a few percent of a cycle.
    expect(Math.abs(a - b)).toBeLessThan(0.06)
    // But a plant 40 m away is in its own part of the field.
    expect(Math.abs(a - gustAt(160, -400, t))).toBeGreaterThan(0.001)
    // Two leaves of one plant, 10 cm apart, move together (the gust is the root's); only their small flutter differs.
    const leafA = swayAt(0.1, 3, 0, 0, 0, 5, 0.9, t)
    const leafB = swayAt(0.2, 3, 0, 0, 0, 5, 0.9, t)
    expect(Math.abs(leafA[0] - leafB[0])).toBe(0)
    expect(Math.abs(leafA[2] - leafB[2])).toBeLessThan(0.03)
  })

  it('wraps the world clock without a jump', () => {
    // Every frequency is an integer multiple of 2π/240 s, so the phase at 240 s is the phase at 0 s: no visible skip.
    expect(gustAt(12, -30, 0)).toBeCloseTo(gustAt(12, -30, WIND_PERIOD), 9)
    expect(windTime(0)).toBe(0)
    expect(windTime(WIND_PERIOD * 1000)).toBe(0)
    expect(windTime(90 * 1000)).toBeCloseTo(90, 9)
    // Two frames half a second apart are not the same frame.
    expect(Math.abs(gustAt(12, -30, 10) - gustAt(12, -30, 10.5))).toBeGreaterThan(1e-3)
  })
})
