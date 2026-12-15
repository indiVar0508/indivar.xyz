// A sky whose material belongs to one world (G1 fix 6): three's Sky makes a fresh ShaderMaterial per instance, unlike
// three-stdlib's (one module-level material shared by every instance), so a closed renderer's dispose listener on it goes
// when the sky does. This helper keeps that construction and its disposal together, and unit-testable without a canvas.
import { type ShaderMaterial } from 'three';
import { Sky as ThreeSky } from 'three/examples/jsm/objects/Sky.js';

export type SkyMeshLook = {
  sunPosition: readonly [number, number, number];
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
};

/** drei's Sky defaults: a 1 km dome, a Mie directional G of 0.8 (three's own default). */
const SCALE = 1000;

/**
 * The dome's fade uniform (C1 fix 6, G1's deferred note; fixed in C round 2): how much of the sky the dome still draws, 0
 * to 1. The fragment carries it in its ALPHA ONLY, and the material blends with what is behind it (the preset's fog
 * colour, attached as the scene's background), so the dome crossfades to the stars around dark 0.8 instead of the two
 * swapping in one frame. Multiplying the colour too attenuated the dome twice (fade²); this is one uniform inside the
 * dome's own program: no second program, and no recompile.
 */
export const SKY_FADE = 'uSkyFade';

/** The line three's Sky writes its colour to, and the fade that reads it (its own shader, one program). */
const COLOUR_LINE = 'gl_FragColor = vec4( texColor, 1.0 );';

/** A per-world sky mesh with drei's defaults and the drive world's look. */
export function createSkyMesh(): ThreeSky {
  const sky = new ThreeSky();
  sky.scale.setScalar(SCALE);
  const material = sky.material as ShaderMaterial;
  material.uniforms[SKY_FADE] = { value: 1 };
  material.transparent = true;
  material.fragmentShader = material.fragmentShader
    .replace('uniform float time;', 'uniform float time;\nuniform float uSkyFade;')
    .replace('void main() {', 'void main() {\n\t\t\t// Faded away (the stars have the sky): nothing to draw, and no scattering to work out.\n\t\t\tif ( uSkyFade <= 0.001 ) { gl_FragColor = vec4( 0.0 ); return; }')
    .replace(COLOUR_LINE, 'gl_FragColor = vec4( texColor, uSkyFade );');
  // The dome is the background: first in the transparent pass (transparent is not part of three's program key, so this
  // adds no variant), so the sea, the glows and everything else still draw over it.
  sky.renderOrder = -1000;
  return sky;
}

/** How much of the sky the dome draws (C1 fix 6): 1 by day, 0 once the stars have it. */
export function setSkyFade(sky: ThreeSky, fade: number): void {
  (sky.material as ShaderMaterial).uniforms[SKY_FADE]!.value = fade;
}

/** Writes a preset's look into the sky's uniforms: no material or program is rebuilt. */
export function setSkyMesh(sky: ThreeSky, look: SkyMeshLook): void {
  const uniforms = (sky.material as ShaderMaterial).uniforms;
  uniforms.sunPosition!.value.set(...look.sunPosition);
  uniforms.turbidity!.value = look.turbidity;
  uniforms.rayleigh!.value = look.rayleigh;
  uniforms.mieCoefficient!.value = look.mieCoefficient;
  uniforms.mieDirectionalG!.value = 0.8;
}

/** Disposes the geometry and material this world made, so a closed renderer keeps no listener on either. */
export function disposeSkyMesh(sky: ThreeSky): void {
  sky.geometry.dispose();
  (sky.material as ShaderMaterial).dispose();
}
