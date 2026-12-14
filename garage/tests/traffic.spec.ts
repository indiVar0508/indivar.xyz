// Traffic on the road (plan M2 T2): the worker's vehicles around the car, the setting, the bump, and leaving and coming back.
import { expect, test, type Page } from '@playwright/test';

type TrafficQa = {
  garageTraffic: {
    count(): number;
    target(): number;
    state(): string;
    workers(): { started: number; terminated: number };
    nearest(): { distance: number } | null;
    distances(): number[];
    ram(): boolean;
    bodies(): { active: number; made: number };
  };
  garageTrafficWorkers(): { started: number; terminated: number };
  garageWorld: { carPosition(): [number, number, number] | null };
  garageDrive: { mount(): void; unmount(): void };
};

async function open(page: Page, query = '?qa&drive'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  return errors;
}

const traffic = <T>(page: Page, read: (t: TrafficQa['garageTraffic']) => T) =>
  page.evaluate((fn) => new Function('t', `return (${fn})(t)`)((window as unknown as TrafficQa).garageTraffic) as T, read.toString());
const count = (page: Page) => traffic(page, (t) => t.count());
const workers = (page: Page) => page.evaluate(() => (window as unknown as TrafficQa).garageTrafficWorkers());
const car = async (page: Page) => (await page.evaluate(() => (window as unknown as TrafficQa).garageWorld.carPosition()))!;

async function choose(page: Page, name: string): Promise<void> {
  const settings = page.getByRole('region', { name: 'Settings' });
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
  await settings.getByRole('group', { name: 'Traffic' }).getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
}

test('shows about 15 vehicles around the car on Low, none within 20 m of the start, with no console errors', async ({ page }) => {
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  const near = await traffic(page, (t) => t.distances());
  expect(near.length).toBeLessThanOrEqual(15);
  expect(Math.min(...near)).toBeGreaterThan(20);
  expect(near.filter((d) => d <= 450).length).toBeGreaterThanOrEqual(10);
  expect(await traffic(page, (t) => t.target())).toBe(15);
  expect(await traffic(page, (t) => t.state())).toBe('running');
  expect(await workers(page)).toEqual({ started: 1, terminated: 0 });
  // Always more than 20 m clear of the car over the first seconds too.
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(500);
    expect(Math.min(...(await traffic(page, (t) => t.distances())))).toBeGreaterThan(20);
  }
  expect(errors).toEqual([]);
});

test('Off shows none and starts no worker', async ({ page }) => {
  const errors = await open(page, '?qa&drive&traffic=off');
  await page.waitForTimeout(2000);
  expect(await count(page)).toBe(0);
  expect(await traffic(page, (t) => t.state())).toBe('off');
  expect(await workers(page)).toEqual({ started: 0, terminated: 0 });
  expect(await traffic(page, (t) => t.bodies())).toEqual({ active: 0, made: 0 });
  expect(errors).toEqual([]);
});

test('changes live: High, then Off, then Low (a phone has no High, and takes Medium)', async ({ page }, testInfo) => {
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  const phone = testInfo.project.name === 'phone';
  await page.keyboard.press('Escape');
  const group = page.getByRole('region', { name: 'Settings' }).getByRole('group', { name: 'Traffic' });
  await expect(group.getByRole('button', { name: 'Low', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(group.getByRole('button', { name: 'High', exact: true })).toHaveCount(phone ? 0 : 1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings' })).toHaveCount(0);
  const top = phone ? 'Medium' : 'High';
  await choose(page, top);
  expect(await traffic(page, (t) => t.target())).toBe(phone ? 40 : 80);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(phone ? 30 : 60);
  expect(await count(page)).toBeLessThanOrEqual(phone ? 40 : 80);
  // A body for each vehicle, no more (read together, since the count changes as the sim fills).
  await expect.poll(() => traffic(page, (t) => t.bodies().active - t.count())).toBe(0);
  await choose(page, 'Off');
  await expect.poll(() => count(page)).toBe(0);
  expect(await traffic(page, (t) => t.state())).toBe('off');
  expect(await workers(page)).toEqual({ started: 1, terminated: 1 });
  const asleep = await traffic(page, (t) => t.bodies());
  expect(asleep.active).toBe(0);
  await choose(page, 'Low');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await count(page)).toBeLessThanOrEqual(15);
  expect(await workers(page)).toEqual({ started: 2, terminated: 1 });
  // The pool is reused, not grown: Low's vehicles took the bodies High had made and Off put to sleep.
  expect((await traffic(page, (t) => t.bodies())).made).toBe(asleep.made);
  expect(errors).toEqual([]);
});

test('steering into a vehicle bumps it without NaN or a launch', async ({ page }) => {
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await page.evaluate(() => (window as unknown as TrafficQa).garageTraffic.ram())).toBe(true);
  let closest = Infinity;
  let fastest = 0;
  let highest = 0;
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(100);
    const [x, y, z] = await car(page);
    expect([x, y, z].every(Number.isFinite)).toBe(true);
    highest = Math.max(highest, y);
    const distance = (await traffic(page, (t) => t.nearest()))?.distance;
    if (distance !== undefined) closest = Math.min(closest, distance);
    const speed = await page.evaluate(() => (window as unknown as { garageWorld: { carDrive(): { kmh: number } } }).garageWorld.carDrive()!.kmh / 3.6);
    fastest = Math.max(fastest, speed);
  }
  // It came right up to a vehicle, and neither the car nor the physics flew off.
  expect(closest).toBeLessThan(6);
  expect(fastest).toBeLessThan(80);
  expect(highest).toBeLessThan(5);
  expect(errors).toEqual([]);
});

test('leaving the world ends the worker, and coming back starts a new one', async ({ page }) => {
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await workers(page)).toEqual({ started: 1, terminated: 0 });
  await page.evaluate(() => (window as unknown as TrafficQa).garageDrive.unmount());
  await expect.poll(() => workers(page)).toEqual({ started: 1, terminated: 1 });
  await page.evaluate(() => (window as unknown as TrafficQa).garageDrive.mount());
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await workers(page)).toEqual({ started: 2, terminated: 1 });
  expect(errors).toEqual([]);
});
