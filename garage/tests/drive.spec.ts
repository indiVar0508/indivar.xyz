import { expect, test, type Page } from '@playwright/test';
import { forward, type Area } from '../src/world/format';

type Drive = { kmh: number; gear: number; rpm: number };
type WorldQa = {
  garageWorld: { bodies(): number; carPosition(): [number, number, number] | null; carDrive(): Drive | null; worldTime(): number };
  garageArea: { parts(): number; disposed(): number; held(): number };
  garageDrive: { mount(): void; unmount(): void };
};

async function open(page: Page, query = '?qa&drive&quality=low'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  return errors;
}

const bodies = (page: Page) => page.evaluate(() => (window as unknown as WorldQa).garageWorld.bodies());
const position = async (page: Page) => (await page.evaluate(() => (window as unknown as WorldQa).garageWorld.carPosition()))!;
const drive = async (page: Page) => (await page.evaluate(() => (window as unknown as WorldQa).garageWorld.carDrive()))!;
const worldTime = (page: Page) => page.evaluate(() => (window as unknown as WorldQa).garageWorld.worldTime());
const area = async (page: Page): Promise<Area> => (await page.request.get('world/mumbai/area.json')).json();
/** The area's cached geometries and materials: how many, how many disposed, how many a renderer still holds. */
const cache = (page: Page) =>
  page.evaluate(() => {
    const { parts, disposed, held } = (window as unknown as WorldQa).garageArea;
    return { parts: parts(), disposed: disposed(), held: held() };
  });

/** Holds a key for `ms` milliseconds of the page's own time. */
async function hold(page: Page, key: string, ms: number): Promise<void> {
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  await page.keyboard.up(key);
}

/** How far (x, z) is from the nearest road centreline in the area (m). */
function fromRoads({ roads }: Area, x: number, z: number): number {
  let nearest = Infinity;
  for (const road of roads) {
    for (let k = 1; k < road.length; k++) {
      const [[ax, az], [bx, bz]] = [road[k - 1]!, road[k]!];
      const [dx, dz] = [bx - ax, bz - az];
      const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0), 1);
      nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, z - az - t * dz));
    }
  }
  return nearest;
}

type Box = { name: string; left: number; right: number; top: number; bottom: number };
const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('stands the car at the area spawn, on the ground, among the area colliders', async ({ page }) => {
  const errors = await open(page);
  const { spawn } = await area(page);
  await expect(page.locator('canvas')).toHaveCount(1);
  // The car and one fixed body per tile.
  expect(await bodies(page)).toBeGreaterThan(100);
  await expect.poll(async () => Math.abs((await position(page))[1]), { timeout: 5_000 }).toBeLessThan(0.02);
  const [x, , z] = await position(page);
  expect(Math.hypot(x - spawn.position[0], z - spawn.position[2])).toBeLessThan(0.3);
  expect((await drive(page)).kmh).toBeLessThan(1);
  expect((await drive(page)).gear).toBe(0);
  await expect(page.locator('.drive-dash .gear-now')).toHaveText('N');
  expect(errors).toEqual([]);
});

test('takes the car past 30 km/h with W held for 3 s, and shows it on the HUD', async ({ page }) => {
  const errors = await open(page);
  await page.keyboard.down('w');
  await page.waitForTimeout(3_000);
  const { kmh, gear } = await drive(page);
  const shown = Number(await page.locator('.drive-speed b').textContent());
  await page.keyboard.up('w');
  expect(kmh).toBeGreaterThan(30);
  expect(gear).toBeGreaterThan(0);
  expect(Math.abs(shown - kmh)).toBeLessThan(10);
  await expect(page.locator('.drive-dash .tach-reading')).not.toHaveText(/^0 rpm$/);
  expect(errors).toEqual([]);
});

test('credits OpenStreetMap with a link clear of the HUD and the touch controls', async ({ page }, testInfo) => {
  const errors = await open(page);
  const credit = page.getByRole('link', { name: '© OpenStreetMap contributors' });
  await expect(credit).toBeVisible();
  await expect(credit).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  if (testInfo.project.name === 'phone') await expect(page.locator('.touch')).toBeVisible();
  const boxes: Box[] = await page
    .locator('.drive-credit, .drive-dash, .drive-actions, .drive-hint, .touch > *, footer.credits')
    .evaluateAll((elements) =>
      elements
        .filter((element) => getComputedStyle(element).display !== 'none')
        .map((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          return { name: element.className, left, right, top, bottom };
        }),
    );
  const { width, height } = page.viewportSize()!;
  for (const box of boxes) {
    expect(box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height, `${box.name} on screen`).toBe(true);
    for (const other of boxes) if (other !== box) expect(overlap(box, other), `${box.name} and ${other.name}`).toBe(false);
  }
  expect(errors).toEqual([]);
});

test("switches runek's world to Day from the settings, which start at Night, Automatic and Chase", async ({ page }) => {
  const errors = await open(page);
  expect(await worldTime(page)).toBeCloseTo(21, 2);
  await page.keyboard.press('Escape');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  for (const name of ['Night', 'Automatic', 'Chase']) await expect(settings.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await settings.getByRole('button', { name: 'Day', exact: true }).click();
  await expect.poll(() => worldTime(page)).toBeCloseTo(16, 2);
  await expect(settings.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(settings).toBeVisible();
  expect(errors).toEqual([]);
});

test('keeps the car on the ground inside the area when driven at the sea wall for 10 s', async ({ page }) => {
  const errors = await open(page);
  const { bounds, spawn } = await area(page);
  const [sx, , sz] = await position(page);
  expect(Math.hypot(sx - spawn.position[0], sz - spawn.position[2])).toBeLessThan(0.3);
  // The spawn faces Marine Drive; the sea wall is 83 m ahead, across it and the promenade.
  await hold(page, 'w', 10_000);
  const [x, y, z] = await position(page);
  const [fx, fz] = forward(spawn.heading);
  const along = (x - sx) * fx + (z - sz) * fz;
  expect(along).toBeGreaterThan(60);
  expect(along).toBeLessThan(83);
  expect(x).toBeGreaterThan(bounds.minX);
  expect(x).toBeLessThan(bounds.maxX);
  expect(z).toBeGreaterThan(bounds.minZ);
  expect(z).toBeLessThan(bounds.maxZ);
  // Over the wall there is only sea, with nothing to land on.
  expect(y).toBeGreaterThan(-0.3);
  expect(y).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('rides out a 1 s stall on its wheels', async ({ page }) => {
  const errors = await open(page);
  await page.keyboard.down('w');
  await page.waitForTimeout(1_500);
  await page.evaluate(() => {
    const end = performance.now() + 1_000;
    while (performance.now() < end);
  });
  await page.waitForTimeout(500);
  const [, y] = await position(page);
  const { kmh } = await drive(page);
  await page.keyboard.up('w');
  expect(Math.abs(y)).toBeLessThan(0.1);
  expect(kmh).toBeGreaterThan(5);
  expect(errors).toEqual([]);
});

test('puts the car back on the nearest road with R', async ({ page }) => {
  const errors = await open(page);
  const world = await area(page);
  // Across Marine Drive onto the promenade, against the sea wall.
  await hold(page, 'w', 7_000);
  const [x, , z] = await position(page);
  expect(fromRoads(world, x, z)).toBeGreaterThan(2);
  await page.keyboard.press('r');
  await expect.poll(async () => {
    const [px, , pz] = await position(page);
    return fromRoads(world, px, pz);
  }).toBeLessThan(0.3);
  await expect.poll(async () => Math.abs((await position(page))[1]), { timeout: 5_000 }).toBeLessThan(0.05);
  expect((await drive(page)).kmh).toBeLessThan(2);
  expect(errors).toEqual([]);
});

test('drives with the throttle pedal on a touch screen', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch controls show on touch screens');
  const errors = await open(page);
  const pedal = page.getByRole('button', { name: 'Throttle pedal' });
  await expect(pedal).toBeVisible();
  const box = (await pedal.boundingBox())!;
  // A real touch (pointer capture needs an active pointer), near the head of the pedal: nearly full throttle.
  const cdp = await page.context().newCDPSession(page);
  const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(3_000);
  const { kmh } = await drive(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(kmh).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('lets go of the area when the world closes, and draws it again when it opens', async ({ page }) => {
  const errors = await open(page);
  const { spawn } = await area(page);
  const first = await cache(page);
  expect(first.held).toBeGreaterThan(0);
  expect(first.disposed).toBe(0);
  // Closed, the world's renderer must not be kept by the cached area: every part disposed, none held.
  await page.evaluate(() => (window as unknown as WorldQa).garageDrive.unmount());
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-world-ready', 'true');
  await expect.poll(async () => (await cache(page)).held).toBe(0);
  expect((await cache(page)).disposed).toBe(first.parts);
  // Open again: a new renderer draws the same area, and the car stands at the spawn on it.
  await page.evaluate(() => (window as unknown as WorldQa).garageDrive.mount());
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  await expect(page.locator('canvas')).toHaveCount(1);
  expect(await bodies(page)).toBeGreaterThan(100);
  await expect.poll(async () => Math.abs((await position(page))[1]), { timeout: 5_000 }).toBeLessThan(0.02);
  const [x, , z] = await position(page);
  expect(Math.hypot(x - spawn.position[0], z - spawn.position[2])).toBeLessThan(0.3);
  await expect.poll(async () => (await cache(page)).held).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
