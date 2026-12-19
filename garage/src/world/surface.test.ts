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

describe('the sea face grain far from the origin', () => {
  // Hashes in float32, step by step as the GPU runs them.
  const f = Math.fround;
  const fract = (x: number) => f(x - Math.floor(x));
  // surfaceHash: fract(p × (127.1, 311.7)). On whole-number cells 127.1·x keeps only 0.1·x of fraction (10 values), and
  // far out float32 loses even those.
  const slabHash = (x: number, y: number) => {
    let [px, py] = [fract(f(f(x) * f(127.1))), fract(f(f(y) * f(311.7)))];
    const d = f(f(px * f(px + f(34.23))) + f(py * f(py + f(34.23))));
    [px, py] = [f(px + d), f(py + d)];
    return fract(f(px * py));
  };
  // surfaceCellHash: small multipliers (the street's stHash form), so a cell's number keeps its fraction kilometres out.
  const cellHash = (x: number, y: number) => {
    let [qx, qy, qz] = [fract(f(f(x) * f(0.1031))), fract(f(f(y) * f(0.103))), fract(f(f(x) * f(0.0973)))];
    const d = f(f(f(qx * f(qy + f(33.33))) + f(qy * f(qz + f(33.33)))) + f(qz * f(qx + f(33.33))));
    [qx, qy, qz] = [f(qx + d), f(qy + d), f(qz + d)];
    return fract(f(f(qx + qy) * qz));
  };
  const cells = (z: number): [number, number][] => {
    const out: [number, number][] = [];
    for (let a = 0; a < 40; a++) for (let b = 0; b < 40; b++) out.push([Math.floor(120 * 22) + a, Math.floor(z * 22) + b]);
    return out;
  };
  const distinct = (hash: (x: number, y: number) => number, list: [number, number][]) => new Set(list.map(([x, y]) => hash(x, y))).size;

  it('hashes the grain lattice with a hash that keeps its spread kilometres from the origin', () => {
    // The paving grain runs at 22 cells a metre. At the start (z ≈ 447) and 1.5 km on, the slab hash gives the 1,600
    // grain cells a few dozen values (blocky grain); the cell hash spreads them as evenly as a uniform, at every distance.
    const spread = (list: [number, number][]) => {
      const v = list.map(([x, y]) => cellHash(x, y));
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    };
    for (const z of [447, 1500, 2400]) {
      expect(distinct(slabHash, cells(z))).toBeLessThan(200);
      // ~1,250 of 1,600 on this machine's model at every distance, and as even as a uniform's 0.289.
      expect(distinct(cellHash, cells(z))).toBeGreaterThan(1000);
      expect(spread(cells(z))).toBeGreaterThan(0.26);
    }
    // And the shader's value noise is built on the cell hash, not the slab hash.
    const fragment = chained('paving').code.fragmentShader;
    const noise = fragment.slice(fragment.indexOf('float surfaceNoise('), fragment.indexOf('float surfaceNoise(') + 400);
    expect(noise).toContain('surfaceCellHash(i)');
    expect(noise).not.toContain('surfaceHash(');
  });
});
