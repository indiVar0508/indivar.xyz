// The sea face's patch (surface.ts): the relief it adds on top of the street's patch, and that the two chained patches
// still make one program per material chain.
import { MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { patchSurface } from './surface';
import { SURFACE_KIND, surfaceOf } from './surfaceMaterial';

const shader = () => ({
  uniforms: {} as Record<string, { value: unknown }>,
  vertexShader: '#include <common>\n#include <begin_vertex>',
  fragmentShader: '#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>',
});

const chained = (kind: 'paving' | 'wall') => {
  const material = new MeshStandardMaterial();
  surfaceOf(material, SURFACE_KIND.kerb);
  patchSurface(material, kind);
  const code = shader();
  material.onBeforeCompile(code as never, null as never);
  return { material, code };
};

describe('the sea face patch', () => {
  it('tilts the normal after the normal maps, from the paving\'s analytic slope and the wall\'s height', () => {
    const { code } = chained('paving');
    const fragment = code.fragmentShader;
    expect(fragment.indexOf('#include <normal_fragment_maps>')).toBeLessThan(fragment.indexOf('dFdx(seaH)'));
    expect(fragment).toContain('viewMatrix * vec4(-seaG.x');
    // The street's own relief runs too, and the shared function is defined once (guarded), so two chained patches link.
    expect(fragment).toContain('dFdx(stH)');
    expect(fragment.match(/#ifndef RELIEF_NORMAL/g)).toHaveLength(2);
  });

  it('keeps one program key for the promenade and the wall, and no derivative is taken inside the branch on distance', () => {
    const a = chained('paving').material.customProgramCacheKey();
    const b = chained('wall').material.customProgramCacheKey();
    expect(a).toBe(b);
    const glsl = chained('paving').code.fragmentShader;
    // The grain's footprint is taken before the branch, and the branch itself holds the noise and nothing that differentiates.
    const branch = glsl.match(/if \(distance\(cameraPosition, vSurfaceWorld\) < 14\.0\) seaGrain = [^;]*;/);
    expect(branch).not.toBeNull();
    expect(glsl.indexOf('float seaFoot = max(fwidth(')).toBeLessThan(glsl.indexOf(branch![0]));
    expect(branch![0].replace(/smoothstep\([^)]*\)/, '')).not.toMatch(/fwidth|dFdx|dFdy/);
  });

  it('has no reversed smoothstep edges', () => {
    const glsl = chained('wall').code.fragmentShader;
    for (const match of glsl.matchAll(/smoothstep\(\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*,/g)) {
      expect(Number(match[2]), match[0]).toBeGreaterThan(Number(match[1]));
    }
  });
});
