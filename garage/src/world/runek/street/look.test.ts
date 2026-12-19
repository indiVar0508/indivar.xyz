// The street surface's look: defaults in one place, clamped, deterministic in the seed (runek's rule: the same props and seed
// give the same result on every machine).
import { describe, expect, it } from 'vitest'
import { resolveStreetLook, STREET_DEFAULTS, streetLookKey } from './look'
import { streetStrip } from './strip'
import { RELIEF_GLSL, reliefApply } from './relief'
import { MeshStandardMaterial } from 'three'
import { streetGlsl, SURFACE_GLSL, SURFACE_KIND, surfaceOf } from '../../surfaceMaterial'

describe('resolveStreetLook', () => {
  it('gives the drive its own look for no props, with an empty program-key suffix', () => {
    const look = resolveStreetLook()
    expect(look.seed).toEqual([0, 0])
    expect(look.lane).toBe(STREET_DEFAULTS.laneWidth)
    expect(look.wear).toBe(1)
    expect(look.staining).toBe(1)
    expect(streetLookKey(look)).toBe('')
    // The drive's shader is the default look's shader.
    expect(streetGlsl(look)).toEqual(SURFACE_GLSL)
  })

  it('is deterministic: the same props and seed give the same look and the same shader source', () => {
    const props = { seed: 7, wear: 0.8, laneWidth: 3.5, kerbBlock: 1.2 }
    const a = resolveStreetLook(props)
    const b = resolveStreetLook({ ...props })
    expect(a).toEqual(b)
    expect(streetGlsl(a)).toEqual(streetGlsl(b))
    expect(streetLookKey(a)).toBe(streetLookKey(b))
  })

  it('moves every lattice with the seed, and a different seed is a different program key', () => {
    const one = resolveStreetLook({ seed: 2 })
    const two = resolveStreetLook({ seed: 3 })
    expect(one.seed).not.toEqual(two.seed)
    expect(streetLookKey(one)).not.toBe(streetLookKey(two))
    // The seed reaches the compiled source: two looks, two sources.
    const source = (look: ReturnType<typeof resolveStreetLook>) => {
      const material = new MeshStandardMaterial()
      surfaceOf(material, SURFACE_KIND.concrete, look, { value: 0 })
      const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' }
      material.onBeforeCompile(shader as never, null as never)
      return shader.fragmentShader
    }
    expect(source(one)).toContain('const vec2 ST_SEED = vec2(')
    expect(source(one)).not.toBe(source(two))
    for (const value of [...one.seed, ...two.seed]) {
      expect(value).toBeGreaterThan(0)
      expect(value).toBeLessThan(4100)
    }
  })

  it('clamps every prop into its range, and never returns NaN', () => {
    const wild = resolveStreetLook({ laneWidth: 99, panelLength: -4, wear: 7, staining: -1, markingWear: Number.NaN, kerbBlock: 0, kerbScuff: 3, relief: 50 })
    expect(wild.lane).toBe(4.5)
    expect(wild.panel).toBe(2)
    expect(wild.wear).toBe(2)
    expect(wild.staining).toBe(0)
    expect(wild.markingChip).toBe(0)
    expect(wild.kerbBlock).toBe(0.5)
    expect(wild.kerbScuff).toBe(2)
    expect(wild.relief).toBe(2)
    for (const value of Object.values(wild).flat()) expect(Number.isFinite(value as number)).toBe(true)
  })

  it('writes the look into the shader: lane width, panel length, wear and the kerb block', () => {
    const glsl = streetGlsl(resolveStreetLook({ laneWidth: 3.6, panelLength: 6, wear: 1, kerbBlock: 1.5 }))
    expect(glsl.concrete).toContain('float panel = s / 6.0;')
    expect(glsl.concrete).toContain('stLine((t + vSt.z) / 3.6')
    expect(glsl.concrete).toContain('float wearK = 2.0;')
    expect(glsl.kerb).toContain('float blockUnit = s / 1.5;')
  })

  it('keeps every smoothstep edge ascending in every look, and a relief of 0 is flat', () => {
    for (const look of [resolveStreetLook(), resolveStreetLook({ wear: 1, markingWear: 1, kerbScuff: 0 }), resolveStreetLook({ wear: 0, markingWear: 0, kerbScuff: 1 })]) {
      for (const [kind, glsl] of Object.entries(streetGlsl(look))) {
        for (const match of glsl.matchAll(/smoothstep\(\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*,/g)) {
          expect(Number(match[2]), `${kind}: ${match[0]}`).toBeGreaterThan(Number(match[1]))
        }
      }
    }
    expect(streetGlsl(resolveStreetLook({ relief: 0 })).concrete).toContain('stH *= 0.0;')
  })
})

describe('streetStrip', () => {
  it('is two triangles with the bake\'s _st frame, the same every time', () => {
    const a = streetStrip(2, 3.2, 60)
    const b = streetStrip(2, 3.2, 60)
    expect(a).toEqual(b)
    expect(a.index.length / 3).toBe(2)
    // s runs 0..length, t is signed across, the third number is the strip's half-width: the shader's kerb distance is half - |t|.
    Array.from(a.st).forEach((value, i) => expect(value).toBeCloseTo([0, -3.2, 3.2, 0, 3.2, 3.2, 60, -3.2, 3.2, 60, 3.2, 3.2][i], 5))
    expect(streetStrip(0, 3.2, 10).st[2]).toBeCloseTo(1.6, 6)
  })
})

describe('the relief shader', () => {
  it('is guarded so two chained patches can both include it, and caps the slope', () => {
    expect(RELIEF_GLSL).toContain('#ifndef RELIEF_NORMAL')
    expect(RELIEF_GLSL).toContain('0.3 * abs(det)')
    // Derivatives of the height are taken in the block it writes, with no branch of its own.
    expect(reliefApply('seaH', '1.0')).toContain('dFdx(seaH)')
    expect(reliefApply('seaH', '1.0')).not.toContain('if (')
  })
})
