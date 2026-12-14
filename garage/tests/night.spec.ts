// Night on Marine Drive (plan M2 N2): the streetlights, their few real lights, and what the night costs. The look itself
// (the moon, the windows, the sea) is in the screenshots the task's report lists.
import { expect, test, type Page } from '@playwright/test';

type NightQa = {
  garageNight: { lampInstances(): number; lights(): { count: number; assigned: number; at: [number, number][] } };
  garageWorld: { programs(): number; carPosition(): [number, number, number] | null };
  garageArea: { attachedTiles(): number; totalTiles(): number };
};

async function open(page: Page, query = '?qa&drive'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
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
  expect((await night(page)).lamps).toBe(4573);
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
