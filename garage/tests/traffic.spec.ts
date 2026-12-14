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
    ahead(range?: number): number;
    carSpeed(): number;
    shoved(): number;
    ram(kind?: string, gap?: number, speed?: number): boolean;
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
  // And over the first second.
  for (let i = 0; i < 2; i++) {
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

test('the world opens with traffic in view: at High, 3 or more vehicles within 200 m ahead at once', async ({ page }) => {
  const errors = await open(page, '?qa&drive&traffic=high');
  // Ready waited for the first snapshot, so they are there from the first frame.
  expect(await traffic(page, (t) => t.ahead(200))).toBeGreaterThanOrEqual(3);
  expect(Math.min(...(await traffic(page, (t) => t.distances())))).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('driving into a taxi at 50 km/h shoves it and slows the car, which keeps rolling: a bump, not a wall', async ({ page }) => {
  const errors = await open(page, '?qa&drive&traffic=high');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(40);
  // The whole city is in first: the taxi may be on a tile still pending, whose stand-in floor has walls along its coast.
  await expect
    .poll(() => page.evaluate(() => { const a = (window as unknown as { garageArea: { attachedTiles(): number; totalTiles(): number } }).garageArea; return a.attachedTiles() === a.totalTiles(); }), { timeout: 120_000 })
    .toBe(true);
  expect(await page.evaluate(() => (window as unknown as TrafficQa).garageTraffic.ram('taxi', 12, 13.9))).toBe(true);
  const speeds: number[] = [];
  const gaps: number[] = [];
  let highest = 0;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(50);
    const [x, y, z] = await car(page);
    expect([x, y, z].every(Number.isFinite)).toBe(true);
    highest = Math.max(highest, y);
    speeds.push(await traffic(page, (t) => t.carSpeed()));
    gaps.push((await traffic(page, (t) => t.nearest()))?.distance ?? Infinity);
  }
  // It came right up to the taxi: contact is the first sample within 6.5 m of its centre (it is 4.5 m long and the car about as wide as long).
  const hit = gaps.findIndex((gap) => gap < 6.5);
  expect(hit).toBeGreaterThanOrEqual(0);
  const before = Math.max(...speeds.slice(0, Math.max(hit + 1, 2)));
  const after = Math.min(...speeds.slice(hit, hit + 8));
  const shoved = await traffic(page, (t) => t.shoved());
  console.log(`BUMP before ${(before * 3.6).toFixed(1)} km/h, after ${(after * 3.6).toFixed(1)} km/h, taxi shoved ${shoved.toFixed(2)} m`);
  // Contact happened: the car lost at least 5% of its speed or the taxi was moved 0.3 m off its lane pose.
  expect(after < before * 0.95 || shoved >= 0.3).toBe(true);
  // And it was a bump: the car kept at least a quarter of its speed. A kinematic wall left it 9%; a square hit keeps
  // about 60%, and a glancing one, or a taxi braking for a junction, as little as about 32% (seen 1 run in 4).
  expect(after).toBeGreaterThanOrEqual(before * 0.25);
  expect(Math.max(...speeds)).toBeLessThan(80);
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

test('keeps traffic on the carriageway and its bodies on their poses while the car drives along Marine Drive', async ({ page }) => {
  test.setTimeout(300_000);
  type Pavement = { vehicles: number; over: number; at: [number, string, number, number][] };
  const errors = await open(page, '?qa&drive&quality=low&traffic=medium');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(20);
  const apartAt = new Map<number, number>(); // the last time each vehicle was within reach of the car, ms
  const violated = new Map<number, string>();
  let [vehicles, over] = [0, 0];
  const seen: [number, string, number, number][] = [];
  const t0 = Date.now();
  await page.keyboard.down('w');
  for (let k = 0; k < 40; k++) {
    await page.waitForTimeout(500);
    const now = Date.now() - t0;
    const sample = await page.evaluate(() => {
      const t = (window as unknown as TrafficQa).garageTraffic as unknown as { pavement(range: number): Pavement; shoves(): number[][] };
      return { pavement: t.pavement(150), shoves: t.shoves() };
    });
    vehicles += sample.pavement.vehicles;
    over += sample.pavement.over;
    seen.push(...sample.pavement.at);
    for (const [id, off, , , apart] of sample.shoves as [number, number, number, number, number][]) {
      if (apart! <= 8) apartAt.set(id!, now);
      if (off! > 5 && now - (apartAt.get(id!) ?? -Infinity) > 2_000 && !violated.has(id!)) violated.set(id!, `off ${off} m at ${(now / 1000).toFixed(1)} s, car ${apart} m`);
    }
  }
  await page.keyboard.up('w');
  const share = over / Math.max(1, vehicles);
  console.log(`vehicles within 150 m over pavement: ${over} of ${vehicles} samples (${(100 * share).toFixed(2)}%); bodies more than 5 m off their pose: ${[...violated].join('; ') || 'none'}; first over: ${JSON.stringify(seen.slice(0, 5))}`);
  expect(vehicles).toBeGreaterThan(200);
  // Lanes on the pavement put 3.35% of samples there; on the carriageway, junction corners alone reach up to ~1%.
  expect(share).toBeLessThanOrEqual(0.02);
  expect([...violated]).toEqual([]);
  expect(errors).toEqual([]);
});
