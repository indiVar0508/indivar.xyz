// The traffic's colliders (TR1fix): one pooled body a kind, its single collider resized to whichever model its vehicle
// is drawn with. Rapier's own world answers where the collider actually ends up, which is where the old code went
// wrong: it was placed with `setTranslation`, so a slot that had been a single-decker gave the double-decker that took
// it the single-decker's vertical offset and a bottom 0.625 m underground.
import * as RAPIER from '@dimforge/rapier3d/rapier.js';
import { describe, expect, it } from 'vitest';
import { colliderPlacement, fitCollider, LIFT } from './collider';
import { MASS, MODEL_SIZE, type ModelName } from './sizes';
import { lookOf } from './models';

/** A world with one pooled body a kind, as Traffic.tsx makes them: disabled and parked far below the ground. */
function pool() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const { width, height, length } = MODEL_SIZE.bus;
  // Sized as Traffic.tsx makes it: the kind's envelope, lifted as `fitCollider` lifts a model.
  const tall = height - (LIFT - 0.12);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, -100, 0)
      .enabledTranslations(true, false, true)
      .enabledRotations(false, true, false)
      .setCanSleep(false)
      .setEnabled(false),
  );
  const collider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(width / 2, tall / 2, length / 2).setTranslation(0, tall / 2 + LIFT, 0),
    body,
  );
  return { world, body, collider };
}

/** Put the body at a pose on the ground, as a slot is placed. */
function place(world: RAPIER.World, body: RAPIER.RigidBody, x: number, z: number): void {
  body.setEnabled(true);
  body.setTranslation({ x, y: 0, z }, true);
  body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  world.step();
}

describe("a pooled slot's collider", () => {
  it('sits on the body whatever model the slot is handed, and never underground', () => {
    const { world, body, collider } = pool();
    // One slot, three models: a single-decker, then a double-decker in its place, then a taxi in that one's place.
    const models: ModelName[] = ['bus', 'decker', 'taxi'];
    for (const [step, model] of models.entries()) {
      place(world, body, 12 * step, -30 * step);
      fitCollider(collider, model, MASS[model === 'decker' ? 'bus' : 'taxi']);
      world.step();
      const centre = collider.translation();
      const { y: half } = collider.halfExtents();
      const bottom = centre.y - half;
      const top = centre.y + half;
      const expected = colliderPlacement(model);
      // The collider is centred on the body it belongs to (no horizontal drift from a previous pose)...
      expect(centre.x).toBeCloseTo(12 * step, 6);
      expect(centre.z).toBeCloseTo(-30 * step, 6);
      // ...its bottom is the collider lift above the road, within 2 cm, and its top the model's own...
      expect(Math.abs(bottom - LIFT), `${model} bottom at ${bottom.toFixed(3)}`).toBeLessThan(0.02);
      expect(bottom, `${model} collider underground`).toBeGreaterThan(0);
      expect(Math.abs(top - expected.top)).toBeLessThan(0.02);
      // ...and its footprint is that model's own length and width.
      const halfExtents = collider.halfExtents();
      expect(halfExtents.z * 2).toBeCloseTo(MODEL_SIZE[model].length, 6);
      expect(halfExtents.x * 2).toBeCloseTo(MODEL_SIZE[model].width, 6);
    }
  });

  it('is the size and height of the model the page draws for a vehicle', () => {
    // The slot switch the review reproduced: a bus variant that is a single-decker, then one that is a double-decker,
    // then a taxi — chosen exactly as the page chooses them.
    const { world, body, collider } = pool();
    const kinds = [
      { kind: 'bus' as const, variant: 1, id: 4, colour: 'single-decker' },
      { kind: 'bus' as const, variant: 3, id: 9, colour: 'double-decker' },
      { kind: 'taxi' as const, variant: 2, id: 11, colour: 'taxi' },
    ];
    for (const { kind, variant, id } of kinds) {
      const { model } = lookOf(kind, variant, id);
      place(world, body, 0, 0);
      fitCollider(collider, model, MASS[kind]);
      world.step();
      const { y: half } = collider.halfExtents();
      expect(Math.abs(collider.translation().y - half - LIFT)).toBeLessThan(0.02);
      expect(half * 2).toBeCloseTo(MODEL_SIZE[model].height - (LIFT - 0.12), 6);
    }
  });
});
