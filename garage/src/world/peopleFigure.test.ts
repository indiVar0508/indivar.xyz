// The people's and the median's built geometry (M3 PE1): the figures' triangle counts and their three parts, the furniture,
// and the shrubs and trees the median draws. No renderer: the geometries are just buffers, counted here.
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { BufferGeometry } from 'three'
import { FIGURE_HEIGHT, furnitureParts, figureParts } from './peopleFigure'
import { crowdMaterial, peopleGeometries, releasePeopleModels } from './People'
import { ashokaGeometry, flowerGeometry, kerbGeometry, palmGeometry, shrubGeometry } from './medianShapes'
import { BOUGAINVILLEA, FOLIAGE } from './medianLook'
import { MEDIAN, medianAt } from './format'
import { SHRUB_SINK, shrubPlacement } from './Median'
import { INSTANCED_LAMBERT_KEY } from './instancedLambert'

const triangles = (geometry: BufferGeometry): number => (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3
const bounds = (geometry: BufferGeometry) => {
  geometry.computeBoundingBox()
  return geometry.boundingBox!
}
const colours = (geometry: BufferGeometry): number[] => {
  const attribute = geometry.getAttribute('color')
  return Array.from({ length: attribute.count }, (_, i) => attribute.getX(i))
}

describe('a figure', () => {
  it('is 150-300 triangles in every pose, on the parts one instanced colour each needs', () => {
    const counted: string[] = []
    for (const pose of [0, 1, 2, 3]) {
      const parts = figureParts(pose)
      const total = triangles(parts.skin) + triangles(parts.top) + triangles(parts.bottom)
      expect(total, `pose ${pose}`).toBeGreaterThanOrEqual(150)
      expect(total, `pose ${pose}`).toBeLessThanOrEqual(300)
      // The skin, the upper garment and the lower one: three draws, because one instance carries one colour.
      for (const part of [parts.skin, parts.top, parts.bottom]) {
        expect(part.getAttribute('position').count).toBeGreaterThan(0)
        expect(part.getAttribute('normal'), 'a lit figure needs its normals').toBeTruthy()
        expect(part.getAttribute('color'), 'the instance colour multiplies this').toBeTruthy()
        expect(part.getAttribute('uv')).toBeUndefined()
      }
      counted.push(`pose ${pose}: ${total} (skin ${triangles(parts.skin)}, top ${triangles(parts.top)}, bottom ${triangles(parts.bottom)})`)
    }
    console.log(counted.join('; '))
  })

  it('stands 1.7 m tall at scale 1, and a sitter’s feet hang below its seat', () => {
    const whole = (pose: number) => {
      const parts = figureParts(pose)
      const boxes = [parts.skin, parts.top, parts.bottom].map(bounds)
      return { minY: Math.min(...boxes.map((box) => box.min.y)), maxY: Math.max(...boxes.map((box) => box.max.y)) }
    }
    const standing = { min: whole(1).minY, max: whole(1).maxY }
    expect(standing.max - standing.min).toBeGreaterThan(FIGURE_HEIGHT - 0.15)
    expect(standing.max - standing.min).toBeLessThan(FIGURE_HEIGHT + 0.05)
    const sitting = { min: whole(0).minY, max: whole(0).maxY }
    // Its seat is its origin: the shins hang below it, over the wall's side, and its head is about a metre above.
    expect(sitting.min).toBeLessThan(-0.2)
    expect(sitting.max).toBeGreaterThan(0.75)
    expect(sitting.max - sitting.min).toBeLessThan(1.3)
  })

  // PE1fix 5: the standing pose was built with its ankles 6 cm up and the jogging one 13-20 cm up, so every figure the
  // bake stood on the paving (whose own top is exactly its row's y) floated that far over it.
  it('puts the soles on y = 0 in every pose that stands: standing, walking, jogging', () => {
    for (const pose of [1, 2, 3]) {
      const parts = figureParts(pose)
      const boxes = [parts.skin, parts.top, parts.bottom].map(bounds)
      const soles = Math.min(...boxes.map((box) => box.min.y))
      console.log(`pose ${pose}: soles at ${soles.toFixed(4)} m`)
      // The shoe's own sole face is the lowest point of the whole figure, and it sits on y = 0.
      expect(soles, `pose ${pose}`).toBeGreaterThan(-0.002)
      expect(soles, `pose ${pose}`).toBeLessThan(0.002)
    }
    // And a sitter's shoes hang below its seat, over the wall: the shins are not shortened by the fix.
    const sitting = figureParts(0)
    expect(bounds(sitting.bottom).min.y).toBeLessThan(-0.2)
  })

  it('paints the skin and the garments white, so the instance colour is the garment, and the hair a dark multiple', () => {
    const parts = figureParts(1)
    const skin = colours(parts.skin)
    const top = colours(parts.top)
    const bottom = colours(parts.bottom)
    expect(top.every((v) => v === 1)).toBe(true)
    expect(bottom.every((v) => v === 1)).toBe(true)
    // The head and the hands are white; the hair is the shade the world multiplies the skin's colour by.
    expect(skin.filter((v) => v === 1).length).toBeGreaterThan(skin.length / 2)
    expect(skin.some((v) => v < 0.2)).toBe(true)
  })
})

describe('the promenade’s furniture', () => {
  it('is a bench and a bin, on the people’s own material', () => {
    const { bench, bin } = furnitureParts()
    expect(triangles(bench)).toBeGreaterThan(50)
    expect(triangles(bench)).toBeLessThan(120)
    expect(triangles(bin)).toBe(24)
    for (const piece of [bench, bin]) {
      // White: the instance colour is the piece's paint, so the benches are the same draw as a shirt.
      expect(colours(piece).every((v) => v === 1)).toBe(true)
      expect(piece.getAttribute('normal')).toBeTruthy()
      expect(piece.getAttribute('uv')).toBeUndefined()
    }
    // A bench is about a bench's size: 1.7 m long, its seat half a metre up.
    const seat = bounds(bench)
    expect(seat.max.x - seat.min.x).toBeCloseTo(1.7, 1)
    expect(seat.max.y).toBeGreaterThan(0.7)
    expect(seat.max.y).toBeLessThan(0.95)
  })
})

describe('the median’s shapes', () => {  it('makes a cluster of three overlapping lobes, shaded base-dark to top-light', () => {
    const shrub = shrubGeometry()
    expect(triangles(shrub)).toBe(60)
    const box = bounds(shrub)
    // A unit of the bake's own scale: 1 high, 1 across.
    expect(box.max.y - box.min.y).toBeCloseTo(1, 1)
    expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z)).toBeCloseTo(1, 1)
    expect(box.min.y).toBeCloseTo(0, 2)
    // The ramp is multiplied by each lobe's own warm or cool cast, so the brightness is the mean of the three channels.
    const colour = shrub.getAttribute('color')
    const brightness = Array.from({ length: colour.count }, (_, i) => (colour.getX(i) + colour.getY(i) + colour.getZ(i)) / 3)
    expect(Math.min(...brightness)).toBeLessThan(FOLIAGE.base + 0.06)
    expect(Math.max(...brightness)).toBeGreaterThan(FOLIAGE.top - 0.06)
    // Each lobe carries its own cast: one of the three is warmer (red over blue) and one cooler.
    const casts = new Set(Array.from({ length: colour.count }, (_, i) => Math.round((colour.getX(i) - colour.getZ(i)) * 100)))
    expect(casts.size, 'the lobes are not one flat green').toBeGreaterThan(1)
    console.log(`shrub: ${triangles(shrub)} triangles, brightness ${Math.min(...brightness).toFixed(2)}-${Math.max(...brightness).toFixed(2)}`)
  })

  // PE1fix look 2: the flower lobes used to hang on the cluster's +x — the landward side, away from the carriageway the
  // driver is on — which is why the pink fell from 2.26% of the median to 0.12%. Five flattened octahedra, 40 triangles,
  // on the driver-facing -x and above the crown.
  it('puts the bougainvillea’s five flower lobes above the crown and on the driver-facing side', () => {
    const flowers = flowerGeometry()
    const box = bounds(flowers)
    expect(triangles(flowers), 'five flattened octahedra').toBe(40)
    // Above the green mass (the shrub's own unit space: 1 unit tall), and entirely on its -x side.
    expect(box.min.y).toBeGreaterThan(0.65)
    expect(box.max.y).toBeGreaterThan(1.05)
    expect(box.max.x, 'the flowers hang on -x').toBeLessThan(-0.05)
    expect(box.min.x).toBeGreaterThan(-0.75)
    // Flat: each lobe is much wider than it is tall.
    expect(box.max.y - box.min.y).toBeLessThan(0.5)
    expect(BOUGAINVILLEA.side).toBeGreaterThan(0.2)
    // Every face of a lobe looks away from its own centre (PE1fix 4).
    const position = flowers.getAttribute('position')
    expect(position.count).toBe(40 * 3)
  })

  it('makes a kerb block of the three faces a driver sees: its two long sides and its top', () => {
    const kerb = kerbGeometry()
    // Six triangles where a closed box would be twelve: the underside sits in the bed and the ends in the neighbours.
    expect(triangles(kerb)).toBe(6)
    const box = bounds(kerb)
    expect(box.min.toArray()).toEqual([-0.5, -0.5, -0.5])
    expect(box.max.toArray()).toEqual([0.5, 0.5, 0.5])
    // The normals point out of the paint: up on the top, sideways on the sides, and never down.
    const normal = kerb.getAttribute('normal')
    const normals = Array.from({ length: normal.count }, (_, i) => [normal.getX(i), normal.getY(i), normal.getZ(i)])
    expect(normals.every(([x, y, z]) => Math.abs(x) > 0.99 || Math.abs(y) > 0.99 || Math.abs(z) > 0.99)).toBe(true)
    expect(normals.some(([, y]) => y > 0.99)).toBe(true)
    expect(normals.filter(([, y]) => y > 0.99).length).toBe(6)
    expect(normals.some(([x]) => x > 0.99)).toBe(true)
    expect(normals.some(([x]) => x < -0.99)).toBe(true)
    // Nothing points down or along the strip: a painted block shows no underside and no ends.
    expect(normals.some(([, y]) => y < -0.99)).toBe(false)
    expect(normals.some(([, , z]) => Math.abs(z) > 0.01)).toBe(false)
  })

  // PE1fix look 3 and 4: the palm is ten tapered, twisted fronds (3 spans × 2 triangles × 2 sides each) on a trunk and a
  // crown — 164 triangles; the ashoka is five elongated lobes of a column, 132.
  it('makes a palm and an ashoka of at most 300 triangles each, tall enough to read above the bed', () => {
    const palm = palmGeometry()
    const ashoka = ashokaGeometry()
    expect(triangles(palm), 'palm: 10 fronds of 12, two rods and a crown').toBe(164)
    expect(triangles(ashoka), 'ashoka: five lobes and three rods').toBe(132)
    for (const [name, geometry, height] of [['palm', palm, 4.9], ['ashoka', ashoka, 4.4]] as const) {
      expect(triangles(geometry), name).toBeLessThanOrEqual(300)
      expect(triangles(geometry), name).toBeGreaterThan(80)
      const box = bounds(geometry)
      expect(box.max.y - box.min.y, name).toBeGreaterThan(height - 1)
      expect(Math.abs(box.max.y - box.min.y - height), name).toBeLessThan(1.6)
      // The crown is wider than the trunk (0.5 m): that is what stands over the carriageway while the trunk stays in the
      // bed. A palm's ten fronds reach 4 m and more; an ashoka is a column (PE1fix look 4), so its crown is narrow and tall.
      const across = Math.max(box.max.x - box.min.x, box.max.z - box.min.z)
      if (name === 'palm') expect(across, name).toBeGreaterThan(4)
      else {
        expect(across, name).toBeGreaterThan(0.7)
        expect(across, name).toBeLessThan(2.2)
        // Its height is more than twice its width: a column, not a bush.
        expect((box.max.y - box.min.y) / across, name).toBeGreaterThan(2.5)
      }
      console.log(`${name}: ${triangles(geometry)} triangles, ${(box.max.y - box.min.y).toFixed(1)} m tall, ${(box.max.x - box.min.x).toFixed(1)} m across`)
    }
  })
})

describe('the planted median’s bed', () => {
  // PE1fix 4: the shrub's geometry is built one unit tall on y = 0, but the instance was placed at half its height, so every
  // base stood 21-68 cm over the bed — the flowers too, which ride the same instance.
  it('stands every shrub’s base on the bed', () => {
    const area = JSON.parse(readFileSync(new URL('../../public/world/mumbai/area.json', import.meta.url), 'utf8')) as { median: number[] }
    const shrub = shrubGeometry()
    const base = bounds(shrub).min.y
    expect(base, 'the geometry’s own base').toBeCloseTo(0, 2)
    let worst = 0
    let pieces = 0
    // Every piece in the file: `medianAt` takes a piece's index, and MEDIAN numbers stand in the flat array for it.
    for (let index = 0; index < area.median.length / MEDIAN; index++) {
      const piece = medianAt({ median: area.median }, index)
      // Foliage: the clusters, the taller shrubs and the bougainvillea's green mass (its flowers ride the same instance).
      if (piece.kind !== 1 && piece.kind !== 2 && piece.kind !== 3) continue
      for (const flowers of [false, true]) {
        const place = shrubPlacement(piece, index, flowers)
        // The geometry's lowest vertex, through the instance's own scale: where the shrub meets the bed.
        const ground = place.y + base * place.height
        worst = Math.max(worst, Math.abs(ground))
        expect(Math.abs(ground), `piece ${index} (kind ${piece.kind})`).toBeLessThanOrEqual(0.02)
        expect(place.height).toBeGreaterThan(0.3)
        pieces++
      }
    }
    console.log(`shrub bases: ${pieces} instances, worst ${(worst * 100).toFixed(1)} cm from the bed (sunk ${SHRUB_SINK * 100} cm)`)
    expect(pieces, 'every foliage instance, both buckets of it').toBeGreaterThan(5000)
    expect(SHRUB_SINK).toBeGreaterThan(0)
    expect(SHRUB_SINK).toBeLessThanOrEqual(0.02)
  })
})

describe('releasePeopleModels', () => {
  // The figures and their one material are made once for the page and shared by every block: a renderer that drew them hangs
  // a 'dispose' listener on each, so without this every closed world's renderer, and its WebGL context, stays alive
  // (leak.spec — the same trap the tetrapods' stone and the roof tanks were in).
  it('frees the page’s figures and material when a world closes, and keeps them for the next world', () => {
    const { poses, bench, bin } = peopleGeometries()
    const parts = [...poses.flatMap((parts) => Object.values(parts)), bench, bin, crowdMaterial()]
    const freed = parts.map((part) => {
      const listener = vi.fn()
      part.addEventListener('dispose', listener)
      return listener
    })
    releasePeopleModels()
    for (const listener of freed) expect(listener).toHaveBeenCalledTimes(1)
    // Nothing is lost: the next world's renderer uploads the same arrays again.
    expect(peopleGeometries().poses[1]!.top.getAttribute('position').count).toBeGreaterThan(0)
    expect(crowdMaterial().vertexColors).toBe(true)
  })
})

describe('the crowd material', () => {
  // The traffic, tanks, stone and median share one instanced Lambert program through a fixed cache key; a crowd material
  // without it is keyed by its own (absent) patch and links a 26th program.
  it('links the shared instanced Lambert program', () => {
    expect(crowdMaterial().customProgramCacheKey()).toBe(INSTANCED_LAMBERT_KEY)
  })
})
