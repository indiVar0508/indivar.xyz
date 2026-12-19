// The world's one instanced-Lambert program (C2fix item 1): two materials patched by the same function must give three ONE
// program — the same custom key and the same vertex source — and a geometry with no `unpaint` attribute must still take the
// full instance colour (GL reads a disabled attribute as 0; the shader's mix must leave the instance colour whole).
import { MeshLambertMaterial, ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { INSTANCED_LAMBERT_KEY, instancedVertexShader, patchInstancedLambert } from './instancedLambert';
import { tetrapodMaterial } from './Tetrapods';

/** three's Lambert vertex shader as the material hands it to onBeforeCompile (the includes still unreplaced). */
const LAMBERT_VERTEX = ShaderChunk.meshlambert_vert;

/** The shader a material's onBeforeCompile makes of `source`. */
function compiled(material: MeshLambertMaterial, source = LAMBERT_VERTEX): string {
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: source, fragmentShader: '' };
  material.onBeforeCompile(shader as never, {} as never);
  return shader.vertexShader;
}

/** The shader's own colour line, in JS: vColor starts at the vertex colour, then the instance colour is mixed in by
 *  (1 - unpaint). A missing `unpaint` attribute reads 0 from GL, which is what `undefined` stands for here. */
function vColor(vertex: readonly [number, number, number], instance: readonly [number, number, number], unpaint?: number): [number, number, number] {
  const paint = 1 - (unpaint ?? 0);
  return vertex.map((v, i) => v * (1 + (instance[i]! - 1) * paint)) as [number, number, number];
}

describe('patchInstancedLambert', () => {
  it('gives two patched materials one program: the same cache key and the same patched source', () => {
    const traffic = patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true }));
    const stone = patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true }));
    expect(traffic.customProgramCacheKey()).toBe(INSTANCED_LAMBERT_KEY);
    expect(stone.customProgramCacheKey()).toBe(traffic.customProgramCacheKey());
    expect(compiled(stone)).toBe(compiled(traffic));
    // And the function object is not what keys the program (three's default would hash the source): two separate closures,
    // one key. `tetrapodMaterial()` is the real page's stone, patched at its creation, and it gives the same key.
    expect(stone.onBeforeCompile).not.toBe(traffic.onBeforeCompile);
    expect(tetrapodMaterial().customProgramCacheKey()).toBe(INSTANCED_LAMBERT_KEY);
  });

  it('declares the attribute and applies the instance colour only where it is 0', () => {
    const source = compiled(patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true })));
    expect(source).toContain('attribute float unpaint;');
    expect(source).toContain('vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, 1.0 - unpaint );');
    // three's own colour chunk is gone: nothing multiplies the instance colour in unconditionally.
    expect(source).not.toContain('vColor.rgb *= instanceColor.rgb;');
  });

  it('reads the paint flag where it is already set: three runs color_vertex before begin_vertex', () => {
    const source = compiled(patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true })));
    const use = /mix\( vec3\( 1\.0 \), instanceColor\.rgb, 1\.0 - (\w+) \)/.exec(source);
    expect(use).not.toBeNull();
    const name = use![1]!;
    // The attribute itself is declared in the header, so reading it is always safe; a varying must be written first,
    // or the mix reads an unset value and the glass, tyres and lamps take the body's paint.
    if (name !== 'unpaint') {
      const set = source.indexOf(`${name} = `);
      expect(set).toBeGreaterThan(-1);
      expect(set).toBeLessThan(use!.index);
    }
  });

  it('gives a geometry without `unpaint` the full instance colour, and keeps a baked vertex its own', () => {
    const white: [number, number, number] = [1, 1, 1];
    const red: [number, number, number] = [0.62, 0.05, 0.04];
    // No attribute (the stone, the tanks, the median): GL's default is 0, so the instance colour lands whole.
    vColor(white, red).forEach((v, i) => expect(v).toBeCloseTo(red[i]!, 6));
    // unpaint = 0 (a painted car body): the same.
    vColor(white, red, 0).forEach((v, i) => expect(v).toBeCloseTo(red[i]!, 6));
    // unpaint = 1 (glass, plates, lamps, bumpers): the vertex's baked colour is untouched, whatever the instance's paint.
    vColor([0.08, 0.1, 0.12], red, 1).forEach((v, i) => expect(v).toBeCloseTo([0.08, 0.1, 0.12][i]!, 6));
    // And the world's own stone material is patched at its creation (a Mesh has no attributes of its own).
    expect(tetrapodMaterial().vertexColors).toBe(true);
  });

  it('patches the material three already made for the stone and gives every user the same key', () => {
    expect(patchInstancedLambert(new MeshLambertMaterial()).customProgramCacheKey()).toBe(INSTANCED_LAMBERT_KEY);
    // The patched source is the material's own vertex shader plus the patch: a second material gives the same text.
    expect(instancedVertexShader(LAMBERT_VERTEX)).toBe(compiled(patchInstancedLambert(new MeshLambertMaterial())));
  });
});
