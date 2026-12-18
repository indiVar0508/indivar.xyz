// G1 fix 6: every world's sky owns its material and geometry, and disposes them when it closes (a renderer keeps a
// dispose listener on each material it uploads, so a shared one would keep every closed renderer alive).
import { expect, it } from 'vitest';
import { SKY_FADE, createSkyMesh, disposeSkyMesh, setSkyFade, setSkyMesh } from './skyMesh';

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

// C1 fix 6: the dome crossfades to the stars around dark 0.8, through a uniform of its own program (three's Sky's).
it('fades the sky dome with a uniform inside its own shader, and no second program', () => {
  const sky = createSkyMesh();
  const material = sky.material as { transparent: boolean; fragmentShader: string; uniforms: Record<string, { value: unknown }> };
  expect(material.transparent).toBe(true);
  // The uniform is declared, used in both the colour and the alpha, and the faded dome costs one early-out.
  expect(material.fragmentShader).toContain('uniform float uSkyFade;');
  expect(material.fragmentShader).toContain('gl_FragColor = vec4( texColor, uSkyFade );');
  // The colour is NOT attenuated by the fade as well: the blend's own alpha does that once (C1 fix C round 2).
  expect(material.fragmentShader).not.toContain('texColor * uSkyFade');
  expect(material.fragmentShader).toContain('if ( uSkyFade <= 0.001 )');
  // The dome is the background: drawn first in the transparent pass, so the sea and the glows still draw over it.
  expect(sky.renderOrder).toBe(-1000);
  expect(material.uniforms[SKY_FADE]!.value).toBe(1);
  setSkyFade(sky, 0.25);
  expect(material.uniforms[SKY_FADE]!.value).toBe(0.25);
  disposeSkyMesh(sky);
});
