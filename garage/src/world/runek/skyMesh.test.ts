// G1 fix 6: every world's sky owns its material and geometry, and disposes them when it closes (a renderer keeps a
// dispose listener on each material it uploads, so a shared one would keep every closed renderer alive).
import { expect, it } from 'vitest';
import { createSkyMesh, disposeSkyMesh, setSkyMesh } from './skyMesh';

it('gives each sky its own material and geometry, and disposes them on unmount', () => {
  const first = createSkyMesh();
  const second = createSkyMesh();
  expect(first.material).not.toBe(second.material);
  expect(first.geometry).not.toBe(second.geometry);

  setSkyMesh(first, { sunPosition: [1, 0.2, 0.3], turbidity: 6, rayleigh: 2.4, mieCoefficient: 0.004 });
  const uniforms = (first.material as { uniforms: Record<string, { value: unknown }> }).uniforms;
  expect((uniforms.sunPosition!.value as { toArray(): number[] }).toArray()).toEqual([1, 0.2, 0.3]);
  expect(uniforms.turbidity!.value).toBe(6);
  expect(uniforms.mieDirectionalG!.value).toBe(0.8);

  const disposed: string[] = [];
  first.geometry.addEventListener('dispose', () => disposed.push('geometry'));
  (first.material as { addEventListener(type: string, listener: () => void): void }).addEventListener('dispose', () => disposed.push('material'));
  disposeSkyMesh(first);
  expect(disposed.sort()).toEqual(['geometry', 'material']);
  // The second world's sky is untouched.
  expect(second.material).toBeDefined();
});
