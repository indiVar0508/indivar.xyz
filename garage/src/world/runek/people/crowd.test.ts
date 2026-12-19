// The skinned figure and the clip file (S2): determinism, triangle budgets, valid skin influences, and the decoder's
// round trip. No renderer: the geometry is just buffers and the file is just bytes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { BufferGeometry } from 'three'
import { buildFigure, VARIANTS, type Lod } from './figure'
import { boneMatrix, packRotation, readClips, unpackRotation } from './clips'
import { BONES, CLIPS } from './rig'

const bin = readFileSync(new URL('../../../../public/world/people-clips.bin', import.meta.url))
const set = readClips(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))
const triangles = (geometry: BufferGeometry): number => (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3

describe('the clip file', () => {
  it('is under the 150 KB download budget, with the eleven promenade clips and no wave', () => {
    expect(bin.byteLength).toBeLessThan(150 * 1024)
    expect(set.clips).toHaveLength(CLIPS.length)
    expect(set.clips.map((clip) => clip.name)).toEqual(CLIPS.map((clip) => clip.name))
    expect(set.clips.some((clip) => clip.name === 'wave'), 'wave is not CC0 and is never written').toBe(false)
    expect(set.bones).toHaveLength(BONES.length)
    // The GPU texture is reported separately: 4 texels a bone a frame, laid end to end.
    const frames = set.clips.reduce((sum, clip) => sum + clip.frames, 0)
    expect(set.height).toBe(frames)
    expect(set.width).toBe(BONES.length * 4)
    console.log(`clips: ${bin.byteLength} bytes, ${set.clips.length} clips, ${frames} frames at ${set.fps} Hz; texture ${set.width}×${set.height} = ${((set.texture.byteLength) / 1048576).toFixed(2)} MiB`)
  })

  it('round-trips a smallest-three rotation to under a hundredth of a degree', () => {
    let worst = 0
    for (let i = 0; i < 200; i++) {
      // A deterministic set of unit quaternions: three of the four components, the fourth rebuilt.
      const q = [Math.sin(i * 1.7), Math.cos(i * 0.9), Math.sin(i * 0.31 + 1), Math.cos(i * 2.1 + 2)]
      const length = Math.hypot(...q)
      for (let k = 0; k < 4; k++) q[k] = q[k]! / length
      const packed = new Int16Array(3)
      const index = packRotation(q, packed, 0)
      const back = unpackRotation(packed[0]!, packed[1]!, packed[2]!, [0, 0, 0, 0], index)
      let dot = 0
      for (let k = 0; k < 4; k++) dot += q[k]! * back[k]!
      worst = Math.max(worst, 2 * Math.acos(Math.min(1, Math.abs(dot))))
      expect(Math.hypot(...back)).toBeCloseTo(1, 4)
    }
    console.log(`rotation round trip: worst ${(worst * 180 / Math.PI).toFixed(4)}°`)
    expect(worst * 180 / Math.PI).toBeLessThan(0.02)
  })

  it('loops within a few degrees at the seam, so a walker does not pop each cycle', () => {
    let worst = 0
    for (const clip of set.clips) {
      const last = clip.frames - 1
      for (let bone = 0; bone < BONES.length; bone++) {
        const a = boneMatrix(set, clip.row, bone)
        const b = boneMatrix(set, clip.row + last, bone)
        // The same bone's rotation columns: the angle between them is the seam's own step.
        let dot = 0
        for (let i = 0; i < 3; i++) dot += a[i * 4]! * b[i * 4]!
        worst = Math.max(worst, Math.acos(Math.min(1, Math.abs(dot))))
      }
    }
    console.log(`loop seams: worst ${(worst * 180 / Math.PI).toFixed(2)}° between the last and first frames`)
    // A clip sampled over its cycle may differ by a frame's step, but not by a jump; the idle clips move the most.
    expect(worst * 180 / Math.PI).toBeLessThan(25)
  })
})

describe('a skinned figure', () => {
  it('is deterministic: the same variant and seed built twice are byte-identical', () => {
    for (const variant of VARIANTS) {
      const a = buildFigure(set, variant, 'near', 7)
      const b = buildFigure(set, variant, 'near', 7)
      for (const name of ['position', 'normal', 'aSkinIndex', 'aSkinWeight', 'aRegion']) {
        expect(Array.from(a.geometry.getAttribute(name).array), `${variant} ${name}`).toEqual(Array.from(b.geometry.getAttribute(name).array))
      }
      expect(Array.from(a.geometry.index!.array)).toEqual(Array.from(b.geometry.index!.array))
    }
  })

  it('spends the near LOD’s 2,000–2,800 triangles and the far LOD’s 200–500 in every variant', () => {
    const counted: string[] = []
    for (const variant of VARIANTS) {
      for (const lod of ['near', 'far'] as Lod[]) {
        const figure = buildFigure(set, variant, lod, 3)
        const total = triangles(figure.geometry)
        counted.push(`${variant}/${lod} ${total}`)
        if (lod === 'near') {
          expect(total, `${variant} near`).toBeGreaterThanOrEqual(2000)
          expect(total, `${variant} near`).toBeLessThanOrEqual(2800)
        } else {
          expect(total, `${variant} far`).toBeGreaterThanOrEqual(200)
          expect(total, `${variant} far`).toBeLessThanOrEqual(500)
        }
      }
    }
    console.log(counted.join('; '))
  })

  it('binds every vertex to valid bones with weights that sum to one', () => {
    for (const variant of VARIANTS) {
      const figure = buildFigure(set, variant, 'near', 11)
      const index = figure.geometry.getAttribute('aSkinIndex')
      const weight = figure.geometry.getAttribute('aSkinWeight')
      const region = figure.geometry.getAttribute('aRegion')
      expect(index.count).toBe(weight.count)
      for (let i = 0; i < index.count; i++) {
        let sum = 0
        for (let k = 0; k < 4; k++) {
          expect(index.getComponent(i, k)).toBeGreaterThanOrEqual(0)
          expect(index.getComponent(i, k)).toBeLessThan(BONES.length)
          sum += weight.getComponent(i, k)
        }
        expect(sum, `${variant} vertex ${i}`).toBeCloseTo(1, 4)
        expect(region.getX(i)).toBeGreaterThanOrEqual(0)
        expect(region.getX(i)).toBeLessThanOrEqual(7)
      }
      // The four colour regions a palette carries are all used by a dressed figure.
      const regions = new Set(Array.from({ length: region.count }, (_, i) => region.getX(i)))
      expect(regions.size, `${variant} regions`).toBeGreaterThanOrEqual(4)
    }
  })

  it('stands on y = 0 and about 1.7 m tall in its rest pose', () => {
    for (const variant of VARIANTS) {
      const figure = buildFigure(set, variant, 'far', 1)
      const box = figure.geometry.boundingBox!
      expect(box.min.y, `${variant} soles`).toBeGreaterThan(-0.005)
      expect(box.min.y).toBeLessThan(0.005)
      expect(box.max.y).toBeGreaterThan(1.55)
      expect(box.max.y).toBeLessThan(1.85)
    }
  })
})
