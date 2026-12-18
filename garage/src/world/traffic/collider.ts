// Fitting a pooled traffic body's collider to the model a vehicle is drawn with (TR1fix). A body is made once a kind
// from its kind's envelope; when a slot changes model (a double-decker where a single-decker was, a taxi where either
// was) this resizes the one collider it has. The vertical placement must go through the *parent*: the body is the
// frame the model is drawn in, and a collider whose translation is set outright keeps a stale world height.
import { MODEL_SIZE, type ModelName } from './sizes.ts';

/** The part of a Rapier collider this touches (the page's collider and a test's both have it). */
export type Fittable = {
  setHalfExtents(extents: { x: number; y: number; z: number }): void;
  setTranslationWrtParent(translation: { x: number; y: number; z: number }): void;
  setMass(mass: number): void;
};

/** How far (m) above the ground a collider's bottom sits, so it never grazes the road or catches a 0.15 m kerb. */
export const LIFT = 0.2;
/** The lift the collider's top was measured against before (its top stays where it was at this lift). */
const OLD_LIFT = 0.12;

/** Where a model's collider sits in its body: half its height plus the lift, with its top 8 cm below the old one. */
export function colliderPlacement(model: ModelName): { half: { x: number; y: number; z: number }; centre: { x: number; y: number; z: number }; bottom: number; top: number } {
  const { length, width, height } = MODEL_SIZE[model];
  const tall = height - (LIFT - OLD_LIFT);
  return {
    half: { x: width / 2, y: tall / 2, z: length / 2 },
    centre: { x: 0, y: tall / 2 + LIFT, z: 0 },
    bottom: LIFT,
    top: tall + LIFT,
  };
}

/** Fit a pooled body's one collider to the model the vehicle now is. */
export function fitCollider(collider: Fittable, model: ModelName, mass: number): void {
  const { half, centre } = colliderPlacement(model);
  collider.setHalfExtents(half);
  // Relative to the body, not to the world: the body has moved since the collider was last sized (a slot handed back
  // to the pool and out again at another pose), and setting the translation outright leaves the old height behind
  // (a double-decker's collider sat 0.625 m underground, its bottom where a single-decker's middle was).
  collider.setTranslationWrtParent(centre);
  collider.setMass(mass);
}
