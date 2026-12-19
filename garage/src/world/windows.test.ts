// The facade's one program (M3 FA1, fixed in FA1fix): the patch is applied once to the shared building material, under its
// own cache key, and it reads the attributes the bake writes under the names three's GLTFLoader gives them (`_FACADE`,
// `_BUILDING`, `_LAYOUT` and `_TRIM` lowercased). No loop over samples in the fragment half: it is per-pixel on a lot of
// the screen, so the tests below also hold it to a hash budget and to the shader rules GLSL is easy to break.
import { MeshStandardMaterial } from 'three';
import { expect, it } from 'vitest';
import { facadeShader, lightWindows, windowLevel } from './windows';

const patched = () => {
  const material = new MeshStandardMaterial();
  lightWindows(material);
  const shader = { uniforms: {} as Record<string, unknown>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <emissivemap_fragment>' };
  material.onBeforeCompile!(shader as never, undefined as never);
  return { material, shader };
};

it('patches the building material once, under its own program key', () => {
  const material = new MeshStandardMaterial();
  lightWindows(material);
  lightWindows(material); // already patched: one patch, one program
  expect(material.userData.windows).toBe(true);
  expect(material.customProgramCacheKey()).toBe('garage-facade-3');
  // A lambert or a basic material is not the building material.
  const plain = new MeshStandardMaterial();
  expect(plain.customProgramCacheKey()).not.toBe('garage-facade-3');
});

it("declares the attributes the tile's GLB writes, and adds no loop to the fragment shader", () => {
  const { shader } = patched();
  expect(shader.vertexShader).toContain('attribute vec3 _facade;');
  expect(shader.vertexShader).toContain('attribute float _building;');
  // LD1: one packed integer an vertex (23 bits of layout, exact in the float the attribute reads as).
  expect(shader.vertexShader).toContain('attribute float _layout;');
  expect(shader.vertexShader).toContain('attribute float _trim;');
  expect(shader.fragmentShader).toContain('vFacade');
  expect(shader.fragmentShader).toContain('vLayout');
  expect(shader.fragmentShader).toContain('vTrim');
  // The layout and trim codes are constant across a triangle: flat in both stages, literally, in the GLSL3 source
  // (LD1fix, review A3). Interpolation could round the low bits before the fragment's mod/floor decoding.
  expect(shader.vertexShader).toContain('flat out float vLayout;');
  expect(shader.vertexShader).toContain('flat out float vTrim;');
  expect(shader.fragmentShader).toContain('flat in float vLayout;');
  expect(shader.fragmentShader).toContain('flat in float vTrim;');
  expect(shader.fragmentShader).not.toMatch(/for\s*\(/);
  // The lit windows' uniform is the preset's own object, so a change of time of day relights without a recompile.
  expect(shader.uniforms.uLitShare).toBe(windowLevel.share);
  expect(shader.uniforms.uWinGlow).toBe(windowLevel.glow);
});

it('hashes the weathering by cell, from the sill down, and never calls a hash with fract of an integer', () => {
  const { fragment } = facadeShader;
  // The streak's cell is the integer coordinate itself (floor(u * 1.6)), not fract() of it plus a building constant.
  expect(fragment).toContain('cellHash(vec2(floor(u * 1.6), id * 91.0))');
  expect(fragment).not.toMatch(/facadeHash/);
  // It is measured downward from the sill (sill - h), so the 0.85 to 1.6 m fade runs.
  expect(fragment).toContain('float below = sill - h;');
  expect(fragment).toContain('smoothstep(0.05, 0.28, below)');
  expect(fragment).toContain('1.0 - smoothstep(0.85, 1.6, below)');
  // The hash itself takes a cell: no sine and no `fract(x) * 127.1` of a constant.
  const hash = facadeShader.decl.slice(facadeShader.decl.indexOf('float cellHash'));
  expect(hash).not.toContain('sin(');
});

it('puts the chajja shadow just above the window head, under the upper slab', () => {
  const { fragment } = facadeShader;
  // The head is at `head` (2.10 to 2.45 m above the floor); the shadow starts the moment past it and runs to the slab at
  // 3 m, which is where a projecting chajja actually darkens the wall.
  expect(fragment).toContain('smoothstep(head + 0.02, head + 0.16, h)');
  expect(fragment).toContain('1.0 - smoothstep(STOREY - 0.22, STOREY - 0.06, h)');
  // And it is not the old, reversed band that darkened the slab itself.
  expect(fragment).not.toContain('smoothstep(0.03, 0.12, fv)');
});

it('has no reversed smoothstep edges, which GLSL leaves undefined', () => {
  const { fragment, vertex, decl } = facadeShader;
  for (const source of [fragment, vertex, decl]) {
    for (const match of source.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) {
      expect(Number(match[2]), `smoothstep(${match[1]}, ${match[2]}, …)`).toBeGreaterThan(Number(match[1]));
    }
  }
  // The base's grime was the one reversed edge: 1 - smoothstep(a, b, x) with a < b, never smoothstep(1.25, 0, v).
  expect(fragment).toContain('1.0 - smoothstep(0.0, 1.3, v)');
});

it('costs at most six hashes a fragment, and fades its fine detail by both derivatives', () => {
  const { fragment } = facadeShader;
  const hashes = [...fragment.matchAll(/cellHash\(/g)].length + [...fragment.matchAll(/windowHash\(/g)].length;
  expect(hashes).toBeLessThanOrEqual(6);
  // Round 1 had about 14 through two sine hashes; this one counts its cells with one function.
  expect(fragment).not.toMatch(/facadeHash|windowHash/);
  // Both directions of the facade: fine steps fade before they are a pixel, at the pixel's own footprint.
  expect(fragment).toContain('float au = max(fwidth(u), 1e-4);');
  expect(fragment).toContain('float av = max(fwidth(v), 1e-4);');
  for (const detail of ['frame * fadeFine', 'sillLine * open * inBay * fadeFine', 'streak * (1.0 - ground) * fadeMid', 'fract(v * 5.0)) * fadeFine']) {
    expect(fragment).toContain(detail);
  }
  // The per-building layout is read from the attribute's one integer, never hashed here (LD1).
  expect(fragment).toContain('mod(vLayout, 16384.0)');
  expect(fragment).toContain('mod(floor(vLayout / 65536.0), 8.0)');
  // The palette is the vertex half's (bits 21–23), so no fragment pays for it.
  expect(fragment).not.toContain('2097152.0');
});

it('draws glass: a bright pane, a Fresnel sky reflection, a light frame and curtains in a quarter of the bays', () => {
  const { fragment, vertex } = facadeShader;
  // Fresnel on the wall's normal, against the eye vector to the camera.
  expect(fragment).toContain('normalize(cameraPosition - vWinPos)');
  expect(fragment).toMatch(/float fresnel = pow\(1\.0 - clamp\(abs\(dot\(wn, eye\)\)/);
  // 15 to 30 % of the sky by angle.
  expect(fragment).toContain('mix(0.15, 0.30, fresnel)');
  // The pane itself is 2 to 3 times round 1's (0.075 to 0.21 against about 0.02 to 0.05).
  expect(fragment).toContain('vec3(0.075, 0.090, 0.105)');
  expect(fragment).toContain('vec3(0.155, 0.180, 0.210)');
  // A 10 cm frame, lighter than the wall, and a warm cloth in a quarter of the bays over the lower part of the pane.
  expect(fragment).toContain('halfPane + 0.10');
  expect(fragment).toContain('wallColor * 1.16 + 0.010');
  expect(fragment).toContain('step(bayKey, 0.25)');
  expect(fragment).toContain('0.4 + 0.3 * fract(bayKey * 7.13)');
  // The building's own colour is worked out once per vertex, not once per pixel.
  expect(vertex).toContain("PALETTE[int(clamp(palette, 0.0, 6.0))]");
  expect(vertex).toContain('mod(floor(_layout / 2097152.0), 8.0)');
});

it('keeps the night lit windows, takes its ground floor from the layout, and adds no golden warmth', () => {
  const { fragment } = facadeShader;
  // Checkpoint 1's rule: the preset's share of windows, warm and varied, on this grid.
  expect(fragment).toContain('step(key, uLitShare)');
  expect(fragment).toContain('totalEmissiveRadiance += mix(vec3(1.0, 0.62, 0.30)');
  // A quarter of the frontage is shutters, the rest doorways and a 1.2 m compound wall line.
  expect(fragment).toContain('float shutter = step(0.75, gkey);');
  expect(fragment).toContain('float door = step(0.42, gkey) * (1.0 - shutter);');
  expect(fragment).toContain('abs(v - 1.2)');
  // No extra golden-hour warmth: the palette is the wall's own colour at every preset.
  expect(fragment).not.toContain('golden');
  // The real trim's two codes skip the grid and lighten the wall by 8 %.
  // LD1: the code is one normalized byte (128 the tint, 255 the plain), so the shader reads 0.502 and 1.0 in 0–1.
  expect(fragment).toContain('vTrim > 0.25');
  expect(fragment).toContain('vTrim < 0.75 ? 1.08 : 1.0');
});

it('sets the windows back and tilts the normal by the facade height, with the derivatives taken outside every branch (S5)', () => {
  const { fragment, decl } = facadeShader;
  expect(decl).toContain('vec3 reliefNormal(');
  expect(fragment).toContain('facadeH = -0.09 * win * fadeMid');
  // The tilt is the body's last statement, after the wall block's closing braces, so its derivatives are uniform.
  const tilt = fragment.indexOf('normal = reliefNormal(-vViewPosition, normal, vec2(dFdx(facadeH), dFdy(facadeH)), faceDirection);');
  expect(tilt).toBeGreaterThan(fragment.indexOf('diffuseColor.rgb = wallColor;'));
  expect(fragment.slice(tilt)).not.toMatch(/\bif\b/);
  // The weathering's hashed cells became smooth sines and soft stripes: the real hash count stayed within the bound.
  expect([...fragment.matchAll(/cellHash\(/g)].length).toBeLessThanOrEqual(6);
});
