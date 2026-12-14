// A coast tile that has not come must not let the car out over the sea (final review, focus 1): its stand-in floor covers
// the tile's land only, with low walls along its coast, and goes when the tile attaches.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { decodeLand } from '../src/world/land';
import type { Area } from '../src/world/format';

type W = Window & { garageWorld: { carPosition(): [number, number, number] | null; placeCar(x: number, z: number, yaw: number): void } };

// GARAGE_AREA names another area.json (a build of an older version, whose own file has no land masks, for the red run).
const area: Area = JSON.parse(readFileSync(process.env.GARAGE_AREA ?? resolve(import.meta.dirname, '../public/world/mumbai/area.json'), 'utf8'));

test('a held coast tile keeps the car on its land, and the tile arriving does not drop it', async ({ page }) => {
  test.setTimeout(240_000);
  // Tile 0_2 is the first streamed tile north of the spawn; its west side is the bay. Start on its carriageway at (200.8,
  // 723.5) facing the sea (the review's experiment B) and find, from the tile's own land mask, how far along that line the
  // land goes before water.
  const [x0, z0, yaw] = [200.8, 723.5, -1.85];
  const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)]; // placeCar: yaw 0 faces +z
  const mask = decodeLand(area.tiles.find((t) => t.i === 0 && t.j === 2)!.land);
  const isLand = (x: number, z: number) => x >= 0 && x < 256 && z >= 512 && z < 768 && mask[Math.floor((z - 512) / 8) * 32 + Math.floor(x / 8)] === 1;
  let coast = 0;
  while (isLand(x0 + dx * (coast + 1), z0 + dz * (coast + 1))) coast++;
  console.log(`land runs ${coast} m from the start along the heading, to x ${(x0 + dx * coast).toFixed(1)}`);
  expect(coast).toBeGreaterThan(20);
  expect(coast).toBeLessThan(120);

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/world/mumbai/tiles/0_2.*', async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  await page.goto('./?qa&drive&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  const car = () => page.evaluate(() => (window as unknown as W).garageWorld.carPosition()!);
  await page.evaluate(([x, z, a]) => (window as unknown as W).garageWorld.placeCar(x!, z!, a!), [x0, z0, yaw]);
  await page.waitForTimeout(1000);
  expect((await car())[1]).toBeGreaterThan(-1);

  // Full throttle toward the sea for 6 s.
  let [lowest, farthest] = [Infinity, 0];
  await page.keyboard.down('w');
  for (let k = 0; k < 12; k++) {
    await page.waitForTimeout(500);
    const [x, y, z] = await car();
    [lowest, farthest] = [Math.min(lowest, y), Math.max(farthest, (x - x0) * dx + (z - z0) * dz)];
  }
  await page.keyboard.up('w');
  console.log(`the land ends ${coast} m out: the car went ${farthest.toFixed(1)} m, lowest y ${lowest.toFixed(2)}`);
  expect(lowest).toBeGreaterThan(-1);
  expect(farthest).toBeLessThan(coast + 5);

  // The tile arrives: its floor goes, its own ground is there, and the car is still up.
  const arrived = page.waitForResponse(/tiles\/0_2\.col/);
  release();
  await arrived;
  await page.waitForTimeout(3000);
  expect((await car())[1]).toBeGreaterThan(-1);
});
