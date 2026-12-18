// Night on Marine Drive (plan M2 N2): the streetlights, their few real lights, and what the night costs. The look itself
// (the moon, the windows, the sea) is in the screenshots the task's report lists.
import { expect, test, type Page } from '@playwright/test';
import { AREA_VERSION } from '../src/world/format';
import { areaFromResponse } from './areaJson';

type NightQa = {
  garageNight: { lampInstances(): number; lights(): { count: number; assigned: number; at: [number, number][] } };
  garageWorld: { programs(): number; carPosition(): [number, number, number] | null; render(): { calls: number; triangles: number }; placeCar(x: number, z: number, yaw: number): void; groundAt(x: number, z: number): number | null; carDrive(): { kmh: number } | null; worldTime(): number };
  garageArea: { attachedTiles(): number; totalTiles(): number };
};

/**
 * Opens the drive, which now defaults to golden hour, and selects Night from the settings: these tests are about the
 * night look and its cost. Returns the console errors seen along the way.
 */
async function open(page: Page, query = '?qa&drive'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  await page.keyboard.press('Escape');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: 'Night', exact: true }).click();
  // Runek's clock is the Night preset's 21:00 once it has taken.
  await expect.poll(() => page.evaluate(() => (window as unknown as NightQa).garageWorld.worldTime())).toBeCloseTo(21, 2);
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  return errors;
}

const night = (page: Page) => page.evaluate(() => ({ lamps: (window as unknown as NightQa).garageNight.lampInstances(), lights: (window as unknown as NightQa).garageNight.lights() }));
const programs = (page: Page) => page.evaluate(() => (window as unknown as NightQa).garageWorld.programs());
const allAttached = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => { const a = (window as unknown as NightQa).garageArea; return a.totalTiles() > 0 && a.attachedTiles() === a.totalTiles(); }), { timeout: 150_000 })
    .toBe(true);

test('starts at night with streetlights up and the real lights on lamps beside the car, and no console errors', async ({ page }, testInfo) => {
  const errors = await open(page);
  // The near tiles' lamps come with them, and the pool's lights are given to the nearest lamps within a few frames.
  await expect.poll(async () => (await night(page)).lamps, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await night(page)).lights.assigned, { timeout: 15_000 }).toBeGreaterThan(0);
  const { lights } = await night(page);
  // 8 on a desktop at high quality, 6 on a touch screen at high, 4 on a phone's low: the number is fixed.
  expect(lights.count).toBe(testInfo.project.name === 'phone' ? 4 : 8);
  expect(lights.assigned).toBe(lights.count);
  const car = (await page.evaluate(() => (window as unknown as NightQa).garageWorld.carPosition()))!;
  for (const [x, z] of lights.at) expect(Math.hypot(x - car[0], z - car[2])).toBeLessThan(150);
  await allAttached(page);
  const file = (await areaFromResponse(await page.request.get(`world/mumbai/area.json?v=${AREA_VERSION}`))) as { lamps: number[] };
  expect((await night(page)).lamps).toBe(file.lamps.length / 4);
  expect(errors).toEqual([]);
});

test('makes no new shader programs while driving for 20 s after the world is ready', async ({ page }) => {
  const errors = await open(page);
  await allAttached(page);
  const before = await programs(page);
  expect(before).toBeGreaterThan(0);
  // Along Marine Drive: lamps come into range and go out of it, tiles stream, the real lights move from lamp to lamp.
  await page.keyboard.down('w');
  const moved = new Set<string>();
  for (let second = 0; second < 20; second++) {
    await page.waitForTimeout(1000);
    for (const [x, z] of (await night(page)).lights.at) moved.add(`${Math.round(x)},${Math.round(z)}`);
  }
  await page.keyboard.up('w');
  expect(await programs(page)).toBe(before);
  // The lights did move to other lamps as the car went on.
  expect(moved.size).toBeGreaterThan(8);
  expect(errors).toEqual([]);
});

const render = (page: Page) => page.evaluate(() => (window as unknown as NightQa).garageWorld.render());

// Deterministic ceilings on what a frame draws at the start: the night's lamps cost 300 draw calls once, unnoticed.
test('draws at most 350 calls and 600k triangles at the night start and at the day start', async ({ page }) => {
  await open(page);
  await allAttached(page);
  await page.waitForTimeout(500);
  const night = await render(page);
  expect(night.calls).toBeLessThanOrEqual(350);
  expect(night.triangles).toBeLessThanOrEqual(600_000);
  await page.keyboard.press('Escape');
  await page.getByText('Day', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings' })).toHaveCount(0);
  await page.waitForTimeout(1500);
  const day = await render(page);
  expect(day.calls).toBeLessThanOrEqual(350);
  expect(day.triangles).toBeLessThanOrEqual(600_000);
  test.info().annotations.push({ type: 'draw', description: `night ${night.calls} calls ${night.triangles} tris; day ${day.calls} calls ${day.triangles} tris` });
});

test('stops at a lamp post: a car driven at one at full throttle does not pass through it, and passes beside it', async ({ page }) => {
  // Traffic off (INT2fix 1). The head-on run stands the car in a live lane, and a traffic car 5–13 m behind it catches the
  // standing car during the 4 s and shoves it sideways — the path drifts up to 1.4 m off the lamp's line and the post is
  // never nearer than 1.3 m, so the car goes *beside* it, not through it. With nothing else moving, a car aimed at the post
  // stops on it on every run (2.36–2.41 m). The subject here is the post's collider, not the traffic.
  await open(page, '?qa&drive&traffic=off');
  await allAttached(page);
  const file = (await areaFromResponse(await page.request.get(`world/mumbai/area.json?v=${AREA_VERSION}`))) as { lamps: number[]; spawn: { position: number[] } };
  /** Puts the car 8 m from (x, z) along the lamp's arm, `side` metres to one side, facing along it, and holds the throttle for 4 s: how far it gets along the line, and how near the post. */
  const run = async (lamp: { x: number; z: number; yaw: number }, side: number) => {
    const [sx, sz] = [Math.sin(lamp.yaw), Math.cos(lamp.yaw)];
    const start = [lamp.x - 8 * sx + side * sz, lamp.z - 8 * sz - side * sx] as const;
    await page.evaluate(([px, pz, y]) => (window as unknown as NightQa).garageWorld.placeCar(px!, pz!, y!), [start[0], start[1], lamp.yaw]);
    let [reached, nearest] = [0, Infinity];
    for (let k = 0; k < 40; k++) {
      await page.waitForTimeout(100);
      const car = (await page.evaluate(() => (window as unknown as NightQa).garageWorld.carPosition()))!;
      nearest = Math.min(nearest, Math.hypot(car[0] - lamp.x, car[2] - lamp.z));
      reached = Math.max(reached, (car[0] - start[0]) * sx + (car[2] - start[1]) * sz);
    }
    return { reached, nearest };
  };
  await page.keyboard.down('w');
  // A post of a road (kind 2) near the start whose line is clear: the car, driven past it to one side, gets by.
  let checked = 0;
  for (let k = 0; k < file.lamps.length && checked < 12; k += 4) {
    const [x, z, yaw, kind] = file.lamps.slice(k, k + 4) as [number, number, number, number];
    if (kind !== 2 || Math.hypot(x - file.spawn.position[0], z - file.spawn.position[2]) > 500) continue;
    checked++;
    const beside = await run({ x, z, yaw }, 1.6);
    if (beside.reached < 9) continue;
    const at = await run({ x, z, yaw }, 0);
    // The car's front meets the post (its centre is about 2.3 m back) and goes no farther.
    expect(at.reached).toBeLessThan(7);
    expect(at.nearest).toBeGreaterThan(1.5);
    await page.keyboard.up('w');
    return;
  }
  await page.keyboard.up('w');
  throw new Error('no clear line to a lamp post near the start');
});
