// One table of sizes (TR1fix): the sim's spacing, the colliders and the models read MODEL_SIZE, and the geometry is
// what it was measured from. These are the assertions that catch the table drifting apart again.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { Area } from '../format';
import { buildGeometry } from './models';
import { buildLanes } from './lanes';
import { createTraffic, type Player, type Vehicle } from './sim';
import { EXHAUST_MOUNT, HALF_BUS, MODEL_NAMES, MODEL_OF_KIND, MODEL_SIZE, SIZE, modelOf } from './sizes';

/** The geometry's bounding box. */
function boxOf(g: BufferGeometry) {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  return { length: max.z - min.z, width: max.x - min.x, height: max.y };
}

describe('the sizes table', () => {
  it.each(MODEL_NAMES)('%s: MODEL_SIZE is the geometry it was measured from', (name) => {
    const box = boxOf(buildGeometry(name));
    const stated = MODEL_SIZE[name];
    expect(Math.abs(box.length - stated.length), `${name} length`).toBeLessThan(0.06);
    expect(Math.abs(box.height - stated.height), `${name} height`).toBeLessThan(0.06);
    // The width is the body's: the wing mirrors may stand proud of it.
    expect(box.width - stated.width, `${name} width`).toBeGreaterThan(-0.02);
    expect(box.width - stated.width, `${name} width`).toBeLessThan(0.15);
  });

  it('gives each kind the envelope of the models it is drawn with', () => {
    for (const kind of Object.keys(MODEL_OF_KIND) as (keyof typeof MODEL_OF_KIND)[]) {
      const models = MODEL_OF_KIND[kind].map((name) => MODEL_SIZE[name]);
      expect(SIZE[kind].length).toBe(Math.max(...models.map((s) => s.length)));
      expect(SIZE[kind].width).toBe(Math.max(...models.map((s) => s.width)));
      expect(SIZE[kind].height).toBe(Math.max(...models.map((s) => s.height)));
    }
    // The envelope is the models' own lengths, not a rounded-down envelope kept for the sim's sake.
    expect(SIZE.taxi.length).toBeCloseTo(3.73, 2);
    expect(SIZE.bus.length).toBeCloseTo(12.05, 2);
    expect(SIZE.car.length).toBeCloseTo(4.75, 2);
    // A lane keeps half the widest body (the single-decker's 2.62 m) clear of the kerb.
    expect(HALF_BUS).toBeCloseTo(2.62 / 2, 2);
  });

  it('picks the model the page draws, from the same three inputs', () => {
    for (let id = 0; id < 9; id++)
      for (let variant = 0; variant < 10; variant++) {
        expect(['hatchback', 'sedan', 'suv']).toContain(modelOf('car', variant, id));
        expect(['bus', 'decker']).toContain(modelOf('bus', variant, id));
        expect(modelOf('taxi', variant, id)).toBe('taxi');
      }
    expect(modelOf('car', 0, 0)).toBe('hatchback');
    expect(modelOf('car', 0, 1)).toBe('sedan');
    expect(modelOf('car', 0, 2)).toBe('suv');
    expect(modelOf('bus', 3, 0)).toBe('decker');
    expect(modelOf('bus', 7, 0)).toBe('decker');
    expect(modelOf('bus', 2, 0)).toBe('bus');
  });

  it('sizes every vehicle the sim makes by its own model, not its kind', () => {
    const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'), 'utf8'));
    const graph = buildLanes(area.roads, area.roadInfo);
    const spawn: Player = { x: area.spawn.position[0], z: area.spawn.position[2], heading: area.spawn.heading, speed: 0 };
    const traffic = createTraffic(graph, { seed: 20261214, target: 120, seedInView: true });
    traffic.step(1 / 30, spawn);
    for (let step = 0; step < 120; step++) traffic.step(1 / 30, spawn);
    const seen = new Set<string>();
    for (const vehicle of traffic.vehicles) {
      const model = modelOf(vehicle.kind, vehicle.variant, vehicle.id);
      const size = MODEL_SIZE[model];
      expect(vehicle.length, `vehicle ${vehicle.id} (${model}) length`).toBeCloseTo(size.length, 6);
      expect(vehicle.width, `vehicle ${vehicle.id} (${model}) width`).toBeCloseTo(size.width, 6);
      seen.add(model);
    }
    // The population really did hold more than one model a kind (a decker and a single-decker, say).
    expect(seen.size).toBeGreaterThan(2);
    // And nothing is spaced by the old, shorter envelopes: the longest bus is 12.05 m nose to tail.
    const buses = traffic.vehicles.filter((v: Vehicle) => v.kind === 'bus');
    for (const bus of buses) expect(bus.length).toBeGreaterThan(9.9);
  });

  it('puts every model’s exhaust mount inside its own box, behind the rear bumper and above the road', () => {
    for (const model of MODEL_NAMES) {
      const { length, width } = MODEL_SIZE[model];
      const mount = EXHAUST_MOUNT[model];
      expect(Math.abs(mount.x) + 0.2, `${model} exhaust inside the width`).toBeLessThan(width / 2);
      expect(mount.y, `${model} exhaust above the road`).toBeGreaterThan(0.2);
      expect(mount.y, `${model} exhaust below the roof`).toBeLessThan(MODEL_SIZE[model].height);
      expect(mount.z, `${model} exhaust at the tail`).toBeLessThan(-length / 2 + 0.6);
    }
  });
});
