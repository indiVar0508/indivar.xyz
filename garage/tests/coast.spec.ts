// The sea face (M3 S1): a coast tile that has not come must not let the car out over the sea, and the stand-in must agree
// with the sea face's own wall: the land mask ends at the wall to within one 8 m cell. Once that tile has attached, the
// car that was resting on the stand-in must still be where it was, above the water, and the tile's own collision must
// stand where the wall is drawn: a ray at the wall's height stops at its face, and the ground ends there. Then the car
// drives on from where it stands into the real wall and is stopped at it, not before and not through it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { LAMPS, lampAt, TILE, tileName, type Area } from '../src/world/format';
import { decodeLand } from '../src/world/land';
import { nearSet } from '../src/world/streaming';

type W = Window & {
  garageWorld: {
    carPosition(): [number, number, number] | null;
    placeCar(x: number, z: number, yaw: number): void;
    groundAt(x: number, z: number): number | null;
    ray(o: [number, number, number], d: [number, number, number], max: number): number | null;
  };
  garageArea: { attachedTiles(): number };
};

// GARAGE_AREA names another area.json (a build of an older version, whose own file has no sea face, for the red run).
const area: Area = JSON.parse(readFileSync(process.env.GARAGE_AREA ?? resolve(import.meta.dirname, '../public/world/mumbai/area.json'), 'utf8'));
// The promenade's inner kerb is the sea face's line; the wall's collision face stands 8.0 m out from it (its seaward
// face, where the land ends, is at 8.6 m), and the car's body rests about 5.75 m out with its nose against it.
const WALL_FROM_KERB = 8.6;
const WALL_FACE = 8;
const CAR_AT_THE_WALL = 5.75;

/** A point `s` metres along a line, and the line's direction there. */
function along(line: [number, number][], s: number): { point: [number, number]; dir: [number, number] } {
  let walked = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= walked + length || i === line.length - 2) {
      const t = Math.min(1, (s - walked) / length);
      return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] };
    }
    walked += length;
  }
  throw new Error(`no point ${s} m along the sea face`);
}

const stretch = area.seaface.kerb.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - area.seaface.kerb[i][0], b[1] - area.seaface.kerb[i][1]), 0);
// The tiles the world loads at once are those within 300 m of the spawn (Area.tsx's NEAR_RADIUS): pick a station on one of
// the others, so the sea face's tile has to stream in.
const near = new Set(nearSet(area.tiles, [area.spawn.position[0], area.spawn.position[2]], 300, TILE).map(({ i, j }) => tileName(i, j)));
// Every 25 m, a section clear of the two ends, where the land closes round the revetment's end edge.
const sections = Array.from({ length: Math.floor((stretch - 50) / 25) + 1 }, (_, k) => 25 + k * 25).map((s) => {
  const { point, dir } = along(area.seaface.kerb, s);
  const seaward: [number, number] = [-dir[1], dir[0]];
  const at = (d: number): [number, number] => [point[0] + seaward[0] * d, point[1] + seaward[1] * d];
  const wallPoint = at(WALL_FROM_KERB);
  return {
    s,
    point,
    seaward,
    at,
    wallPoint,
    tile: tileName(Math.floor(wallPoint[0] / TILE), Math.floor(wallPoint[1] / TILE)),
    // The tile the seaward side is in too: the ground's end there is this tile's own collider, not a neighbour's stand-in.
    seaTile: tileName(Math.floor(at(12)[0] / TILE), Math.floor(at(12)[1] / TILE)),
  };
});

test('the stand-in coast ends the land at the wall, within one cell, and the streamed tile keeps the original car on it', async ({ page }) => {
  test.setTimeout(300_000);

  // The land masks agree with the sea face: from the kerb seaward, the last land cell is at the wall to within one 8 m cell.
  const masks = new Map(area.tiles.map(({ i, j, land }) => [tileName(i, j), decodeLand(land)]));
  const landAt = (x: number, z: number) => {
    const [i, j] = [Math.floor(x / TILE), Math.floor(z / TILE)];
    const mask = masks.get(tileName(i, j));
    if (!mask) return false;
    return mask[Math.floor((z - j * TILE) / 8) * 32 + Math.floor((x - i * TILE) / 8)] === 1;
  };
  let checked = 0;
  for (const { s, at } of sections) {
    let last = 0;
    for (let d = 0; d <= 30; d += 0.5) {
      const [x, z] = at(d);
      if (landAt(x, z)) last = d;
    }
    expect(last, `land at ${s} m along the sea face`).toBeGreaterThanOrEqual(WALL_FROM_KERB - 8);
    expect(last, `land at ${s} m along the sea face`).toBeLessThanOrEqual(WALL_FROM_KERB + 8);
    checked++;
  }
  expect(checked).toBeGreaterThan(50);

  // A non-near tile the sea face runs through, between two necklace lamps: a lamp post on the promenade would stop the car
  // before it reached the wall.
  const necklace = Array.from({ length: area.lamps.length / LAMPS }, (_, k) => lampAt(area, k)).filter((lamp) => lamp.kind === 0);
  const alongKerb = ({ point, seaward }: { point: [number, number]; seaward: [number, number] }) =>
    Math.min(...necklace.map((lamp) => Math.abs((lamp.x - point[0]) * seaward[1] - (lamp.z - point[1]) * seaward[0])));
  const chosen = sections
    .filter(({ tile, seaTile }) => tile === seaTile && !near.has(tile) && area.tiles.some(({ i, j }) => tileName(i, j) === tile))
    .find((section) => alongKerb(section) > 4);
  expect(chosen, 'a sea-face tile outside the near set').toBeTruthy();
  const { s, point, seaward, at, tile } = chosen!;
  const [dx, dz] = seaward;
  const onRoad: [number, number] = [point[0] - dx * 4.5, point[1] - dz * 4.5]; // the carriageway's middle, 4.5 m inland
  const out = (x: number, z: number) => (x - point[0]) * dx + (z - point[1]) * dz;
  const yaw = Math.atan2(dx, dz); // placeCar: yaw 0 faces +z

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/world/mumbai/tiles/${tile}.*`, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  await page.goto('./?qa&drive&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  const car = () => page.evaluate(() => (window as unknown as W).garageWorld.carPosition()!);
  const place = () => page.evaluate(([x, z, a]) => (window as unknown as W).garageWorld.placeCar(x!, z!, a!), [onRoad[0], onRoad[1], yaw] as const);
  // Full throttle at the sea for six seconds, from wherever the car is: what it reaches, how low it goes and whether it
  // has come to rest.
  const drive = async (seconds = 6): Promise<{ furthest: number; lowest: number; resting: boolean }> => {
    let [furthest, lowest] = [-Infinity, Infinity];
    let previous: [number, number, number] | null = null;
    let gap = Infinity;
    await page.keyboard.down('w');
    for (let k = 0; k < seconds * 2; k++) {
      await page.waitForTimeout(500);
      const [x, y, z] = await car();
      if (previous) gap = Math.hypot(x - previous[0], z - previous[2]);
      previous = [x, y, z];
      furthest = Math.max(furthest, out(x, z));
      lowest = Math.min(lowest, y);
    }
    await page.keyboard.up('w');
    return { furthest, lowest, resting: gap < 0.3 };
  };

  // Full throttle at the sea, on the stand-in: it must be stopped at the wall, not carried out over the water.
  await place();
  await page.waitForTimeout(1000);
  const before = await drive();
  console.log(`sea face at ${s.toFixed(0)} m (tile ${tile}): on the stand-in the car reached ${before.furthest.toFixed(1)} m out from the kerb, lowest y ${before.lowest.toFixed(2)}`);
  expect(before.lowest).toBeGreaterThan(-0.5);
  expect(before.furthest).toBeGreaterThan(0.5); // it crossed the kerb onto the promenade
  expect(before.furthest).toBeLessThan(WALL_FROM_KERB + 8); // and the stand-in stopped it within a cell of the wall
  expect(before.resting).toBe(true);

  // The tile arrives, and the car is not moved: it must still be where it was, still above the water. This is the
  // handoff regression, with the very car that was resting on the stand-in.
  const resting = await car();
  const attached = (await page.evaluate(() => (window as unknown as W).garageArea.attachedTiles())) + 1;
  const arrived = page.waitForResponse(new RegExp(`tiles/${tile}\\.col`));
  release();
  await arrived;
  await expect.poll(() => page.evaluate(() => (window as unknown as W).garageArea.attachedTiles()), { timeout: 60_000 }).toBeGreaterThanOrEqual(attached);
  await page.waitForTimeout(2000);
  const afterHandoff = await car();
  console.log(`after the tile came: the car at ${afterHandoff.map((v) => v.toFixed(2)).join(', ')}, y ${afterHandoff[1].toFixed(2)}`);
  expect(Math.hypot(afterHandoff[0] - resting[0], afterHandoff[2] - resting[2])).toBeLessThan(0.5);
  expect(afterHandoff[1]).toBeGreaterThan(-0.5);

  // And the real colliders are there: the promenade's floor is under the car, a ray at the wall's height stops at its
  // face, and the ground ends at the wall (the revetment beyond has none).
  const probe = at(WALL_FACE - 4);
  const hit = await page.evaluate(([x, z, d]) => (window as unknown as W).garageWorld.ray([x!, 0.4, z!], [d![0], 0, d![1]], 20), [probe[0], probe[1], seaward] as const);
  const floor = await page.evaluate(([x, z]) => (window as unknown as W).garageWorld.groundAt(x!, z!), at(6) as [number, number]);
  const beyond = await page.evaluate(([x, z]) => (window as unknown as W).garageWorld.groundAt(x!, z!), at(12) as [number, number]);
  console.log(`from ${WALL_FACE - 4} m out the wall's face is ${hit?.toFixed(2)} m away; the promenade's floor at 6 m is ${floor}, the ground at 12 m is ${beyond}`);
  expect(hit).not.toBeNull();
  expect(Math.abs(hit! - 4)).toBeLessThan(1); // the wall's collision face is WALL_FACE out, 4 m from here
  expect(floor).toBeCloseTo(0.15, 1);
  expect(beyond).toBeNull();

  // Drive on from where the car stands: the real wall stops it at the wall's own distance, not before and not through it.
  const after = await drive();
  console.log(`driving on after the handoff: ${after.furthest.toFixed(1)} m out from the kerb, lowest y ${after.lowest.toFixed(2)}`);
  expect(after.lowest).toBeGreaterThan(-0.5);
  expect(after.resting).toBe(true);
  expect(after.furthest).toBeGreaterThan(CAR_AT_THE_WALL - 1);
  expect(after.furthest).toBeLessThan(CAR_AT_THE_WALL + 1);
  await page.unroute(`**/world/mumbai/tiles/${tile}.*`);
});
