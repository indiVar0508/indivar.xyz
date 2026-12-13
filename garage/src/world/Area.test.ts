// The area's colliders as Area.tsx builds them (trimesh), from the baked files in public/world/mumbai, in Rapier's
// normal build: the spawn stands on ground, and the way it faces ends at the sea wall.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as RAPIER from '@dimforge/rapier3d/rapier.js';
import { describe, expect, it } from 'vitest';
import { decodeCollision, forward, tileName, trimesh, type Area } from './format';

const ROOT = resolve(import.meta.dirname, '../../public/world/mumbai');
const area: Area = JSON.parse(readFileSync(resolve(ROOT, 'area.json'), 'utf8'));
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
    // To the car's left is Back Bay: the sea wall, across the promenade, within 60 m.
    const left = world.castRay(new RAPIER.Ray({ x, y: 0.5, z }, { x: fz, y: 0, z: -fx }), 60, true);
    expect(left?.timeOfImpact).toBeGreaterThan(10);
    expect(left?.timeOfImpact).toBeLessThan(60);
  });
});
