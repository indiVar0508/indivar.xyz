// The facade's one program (M3 FA1): the patch is applied once to the shared building material, under its own cache key,
// and it reads the attributes the bake writes under the names three's GLTFLoader gives them (`_FACADE` and `_BUILDING`
// lowercased). No loop over samples in the fragment half: it is per-pixel on a lot of the screen.
import { MeshStandardMaterial } from 'three';
import { expect, it } from 'vitest';
import { lightWindows, windowLevel } from './windows';

it('patches the building material once, under its own program key', () => {
  const material = new MeshStandardMaterial();
  lightWindows(material);
  lightWindows(material); // already patched: one patch, one program
  expect(material.userData.windows).toBe(true);
  expect(material.customProgramCacheKey()).toBe('garage-facade-2');
  // A lambert or a basic material is not the building material.
  const plain = new MeshStandardMaterial();
  expect(plain.customProgramCacheKey()).not.toBe('garage-facade-2');
});

it("declares the attributes the tile's GLB writes, and adds no loop to the fragment shader", () => {
  const material = new MeshStandardMaterial();
  lightWindows(material);
  const shader = { uniforms: {} as Record<string, unknown>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <emissivemap_fragment>' };
  material.onBeforeCompile!(shader as never, undefined as never);
  expect(shader.vertexShader).toContain('attribute vec3 _facade;');
  expect(shader.vertexShader).toContain('attribute float _building;');
  expect(shader.fragmentShader).toContain('vFacade');
  expect(shader.fragmentShader).not.toMatch(/for\s*\(/);
  // The lit windows' uniform is the preset's own object, so a change of time of day relights without a recompile.
  expect(shader.uniforms.uLitShare).toBe(windowLevel.share);
  expect(shader.uniforms.uWinGlow).toBe(windowLevel.glow);
});
