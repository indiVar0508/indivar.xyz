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

/** A per-world sky mesh with drei's defaults and the drive world's look. */
export function createSkyMesh(): ThreeSky {
  const sky = new ThreeSky();
  sky.scale.setScalar(SCALE);
  return sky;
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
