// The people's and the median's built geometry (M3 PE1): the figures' triangle counts and their three parts, the furniture,
// and the shrubs and trees the median draws. No renderer: the geometries are just buffers, counted here.
import { describe, expect, it, vi } from 'vitest'
import type { BufferGeometry } from 'three'
import { FIGURE_HEIGHT, furnitureParts, figureParts } from './peopleFigure'
import { crowdMaterial, peopleGeometries, releasePeopleModels } from './People'
import { ashokaGeometry, flowerGeometry, kerbGeometry, palmGeometry, shrubGeometry } from './medianShapes'
import { BOUGAINVILLEA, FOLIAGE } from './medianLook'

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
    expect(standing.min).toBeGreaterThanOrEqual(-0.05)
    const sitting = { min: whole(0).minY, max: whole(0).maxY }
    // Its seat is its origin: the shins hang below it, over the wall's side, and its head is about a metre above.
    expect(sitting.min).toBeLessThan(-0.2)
    expect(sitting.max).toBeGreaterThan(0.75)
    expect(sitting.max - sitting.min).toBeLessThan(1.3)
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
    const shade = colours(shrub)
    expect(Math.min(...shade)).toBeLessThan(FOLIAGE.base + 0.05)
    expect(Math.max(...shade)).toBeGreaterThan(FOLIAGE.top - 0.05)
    console.log(`shrub: ${triangles(shrub)} triangles, shade ${Math.min(...shade).toFixed(2)}-${Math.max(...shade).toFixed(2)}`)
  })

  it('puts the bougainvillea’s flowers on the top and out over one side, never all over it', () => {
    const flowers = flowerGeometry()
    const box = bounds(flowers)
    // Above the green mass (the shrub's own unit space) and out over one side: x reaches further than it sinks.
    expect(box.min.y).toBeGreaterThan(0.35)
    expect(box.max.y).toBeGreaterThan(1.1)
    expect(box.max.x).toBeGreaterThan(0.6)
    expect(box.min.x).toBeGreaterThan(-0.4)
    expect(triangles(flowers)).toBe(80)
    expect(BOUGAINVILLEA.side).toBeGreaterThan(0.2)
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

  it('makes a palm and an ashoka of at most 300 triangles each, tall enough to read above the bed', () => {
    const palm = palmGeometry()
    const ashoka = ashokaGeometry()
    for (const [name, geometry, height] of [['palm', palm, 4.9], ['ashoka', ashoka, 4.4]] as const) {
      expect(triangles(geometry), name).toBeLessThanOrEqual(300)
      expect(triangles(geometry), name).toBeGreaterThan(80)
      const box = bounds(geometry)
      expect(box.max.y - box.min.y, name).toBeGreaterThan(height - 1)
      expect(Math.abs(box.max.y - box.min.y - height), name).toBeLessThan(1.6)
      // The crown is wider than the trunk (0.5 m): that is what stands over the carriageway while the trunk stays in the bed.
      expect(Math.max(box.max.x - box.min.x, box.max.z - box.min.z), name).toBeGreaterThan(1.4)
      console.log(`${name}: ${triangles(geometry)} triangles, ${(box.max.y - box.min.y).toFixed(1)} m tall, ${(box.max.x - box.min.x).toFixed(1)} m across`)
    }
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
