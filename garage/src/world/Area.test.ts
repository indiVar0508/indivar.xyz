// The area's colliders as Area.tsx builds them (trimesh), from the baked files in public/world/mumbai, in Rapier's
// normal build: the spawn stands on ground, and the way it faces ends at the sea wall.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as RAPIER from '@dimforge/rapier3d/rapier.js';
import { describe, expect, it } from 'vitest';
import { decodeCollision, forward, tileName, trimesh, type Area } from './format';

const ROOT = resolve(import.meta.dirname, '../../public/world/mumbai');
const area: Area = JSON.parse(readFileSync(resolve(ROOT, 'area.json'), 'utf8'));
/** The promenade's width from the seaward kerb (tools/world/seaface.ts: PROMENADE_WIDTH). The sitting wall's collision
 *  face is its inner edge, this far out from the kerb. */
const PROMENADE_WIDTH = 8;
/** The car's half-width and half-length (src/car/shots.ts: the lower body's plan), for what its footprint leaves. */
const CAR_HALF_WIDTH = 0.93;
const CAR_HALF_LENGTH = 2.25;

/** How far from a point the nearest segment of a polyline runs. */
function distanceToLine([x, z]: [number, number], line: readonly [number, number][]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / (length * length)));
    best = Math.min(best, Math.hypot(x - (a[0] + (b[0] - a[0]) * t), z - (a[1] + (b[1] - a[1]) * t)));
  }
  return best;
}
const collision = (i: number, j: number) => {
  const bytes = readFileSync(resolve(ROOT, `tiles/${tileName(i, j)}.col`));
  return decodeCollision(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

describe('trimesh', () => {
  it('joins flat triangle lists into one mesh, each vertex its own', () => {
    const [vertices, indices] = trimesh(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), new Float32Array(0), new Float32Array([5, 0, 5, 6, 0, 5, 5, 0, 6]))!;
    expect([...vertices]).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 1, 5, 0, 5, 6, 0, 5, 5, 0, 6]);
    expect([...indices]).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('is nothing for no triangles', () => {
    expect(trimesh(new Float32Array(0))).toBeNull();
  });
});

describe('the area in Rapier', () => {
  it('stands the spawn on the ground, on Marine Drive with the sea to its left', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    for (const { i, j } of area.tiles) {
      const tile = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const { ground, kerbs, walls } = collision(i, j);
      for (const mesh of [trimesh(ground, kerbs), trimesh(walls)]) if (mesh) world.createCollider(RAPIER.ColliderDesc.trimesh(...mesh), tile);
    }
    world.step(); // queries see colliders from the first step on
    const [x, , z] = area.spawn.position;
    const down = world.castRay(new RAPIER.Ray({ x, y: 2, z }, { x: 0, y: -1, z: 0 }), 10, true);
    expect(down?.timeOfImpact).toBeCloseTo(2, 3);
    // Ahead is Marine Drive itself, clear of walls for at least 150 m.
    const [fx, fz] = forward(area.spawn.heading);
    const ahead = world.castRay(new RAPIER.Ray({ x, y: 0.5, z }, { x: fx, y: 0, z: fz }), 500, true);
    expect(ahead?.timeOfImpact).toBeGreaterThan(150);
    // To the car's left is Back Bay: the sitting wall, across the promenade. Its collision face is the promenade's width
    // out from the seaward kerb, so the expected distance comes from the baked kerb line, not a fixed metre count. The
    // car's footprint (its half-width and half-length) is what can still stand on the road side of that face.
    const kerb = distanceToLine([x, z], area.seaface.kerb);
    const wallFace = kerb + PROMENADE_WIDTH;
    const left = world.castRay(new RAPIER.Ray({ x, y: 0.5, z }, { x: fz, y: 0, z: -fx }), 60, true);
    expect(left?.timeOfImpact).toBeGreaterThan(wallFace - 0.6);
    expect(left?.timeOfImpact).toBeLessThan(wallFace + 0.6);
    expect(left!.timeOfImpact - Math.hypot(CAR_HALF_WIDTH, CAR_HALF_LENGTH)).toBeGreaterThan(0);
    expect(left?.timeOfImpact).toBeLessThan(60);
  });
});
