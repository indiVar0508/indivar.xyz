// Which lamps get the few real lights: the nearest ones in front of the camera, found through a grid (M2 N2).
import { describe, expect, it } from 'vitest';
import { createLampGrid, headOf, nearestLamps } from './lampGrid';
import { LAMPS } from './format';

/** Lamps along a straight road, one every 20 m from z = 0 to 4000, at x = 5, arms pointing at -x. */
const road = () => {
  const lamps: number[] = [];
  for (let z = 0; z < 4000; z += 20) lamps.push(5, z, Math.PI / 2, 2);
  return lamps;
};
const at = (lamps: number[], index: number) => [lamps[index * LAMPS]!, lamps[index * LAMPS + 1]!] as const;

describe('the lamp grid', () => {
  it('finds the nearest lamps in front of the camera, nearest first', () => {
    const lamps = road();
    const grid = createLampGrid(lamps);
    // At z = 1000 looking toward -z: the lamps ahead are at z = 1000, 980, 960, ...
    const found = nearestLamps(grid, { x: 5, z: 1000, dx: 0, dz: -1 }, 4);
    expect(found).toHaveLength(4);
    const zs = found.map((index) => at(lamps, index)[1]);
    expect(zs).toEqual([1000, 980, 960, 940]);
  });

  it('prefers a lamp ahead to one the same distance behind', () => {
    const lamps = road();
    const grid = createLampGrid(lamps);
    const found = nearestLamps(grid, { x: 5, z: 1010, dx: 0, dz: -1 }, 3);
    const zs = found.map((index) => at(lamps, index)[1]);
    expect(zs).toContain(1000);
    expect(zs).toContain(980);
    expect(zs).toContain(960);
    expect(zs).not.toContain(1020);
  });

  it('is limited by its range, and by the lamps the world has drawn', () => {
    const lamps = road();
    const grid = createLampGrid(lamps);
    expect(nearestLamps(grid, { x: 5, z: 1000, dx: 0, dz: -1 }, 8, { range: 50 }).length).toBeLessThanOrEqual(6);
    expect(nearestLamps(grid, { x: 900, z: 1000, dx: 0, dz: -1 }, 8, { range: 100 })).toEqual([]);
    const only = nearestLamps(grid, { x: 5, z: 1000, dx: 0, dz: -1 }, 3, { include: (index) => at(lamps, index)[1] < 900 });
    expect(only.every((index) => at(lamps, index)[1] < 900)).toBe(true);
    expect(only).toHaveLength(3);
  });

  it('looks at a few cells, never the whole list', () => {
    const lamps = road();
    const grid = createLampGrid(lamps);
    const stats = { visited: 0 };
    nearestLamps(grid, { x: 5, z: 2000, dx: 0, dz: -1 }, 8, { stats });
    expect(stats.visited).toBeLessThan(lamps.length / LAMPS / 5);
  });

  it('puts a lamp head out over the road, along its arm, at its height', () => {
    const lamps = [100, 200, 0, 0, 100, 200, Math.PI / 2, 2];
    const tall = headOf(lamps, 0);
    // Yaw 0 points the arm along -z.
    expect(tall.x).toBeCloseTo(100, 5);
    expect(tall.z).toBeLessThan(200);
    expect(tall.y).toBeGreaterThan(7);
    const short = headOf(lamps, 1);
    expect(short.x).toBeLessThan(100);
    expect(short.y).toBeLessThan(tall.y);
  });
});
