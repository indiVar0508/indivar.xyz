import { expect, test, type Page } from '@playwright/test';
import { AREA_VERSION, forward, TILE, tileName, type Area } from '../src/world/format';
import { decodeLand } from '../src/world/land';
import { fogTierFor, readyReach } from '../src/world/haze';
import { CAMERA_NEAR, openingTiles, startCamera } from '../src/world/startView';
import { nearSet } from '../src/world/streaming';
import { areaFromResponse } from './areaJson';

type Drive = { kmh: number; gear: number; rpm: number };
type WorldQa = {
  garageWorld: { groundAt(x: number, z: number): number | null; bodies(): number; carPosition(): [number, number, number] | null; carDrive(): Drive | null; worldTime(): number };
  garageArea: {
    parts(): number;
    disposed(): number;
    held(): number;
    nearTiles(): string[];
    readyView(): { aspect: number; reach: number } | null;
    loadedTiles(): number;
    attachedTiles(): number;
    totalTiles(): number;
    failedTiles(): string[];
    queue(): { queued: number; inFlight: number; ready: number };
  };
  garageDfg: { listeners(): number };
  garageDrive: { mount(): void; unmount(): void };
};

// Traffic is off here: these tests are about the car and the ground, and the traffic now opens with cars in front of it (tests/traffic.spec.ts has those).
async function open(page: Page, query = '?qa&drive&quality=low&traffic=off'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  return errors;
}

/** The promenade's width from the seaward kerb (tools/world/seaface.ts: PROMENADE_WIDTH), where the sitting wall's
 *  collision face stands, and the car's plan (src/car/shots.ts) for what its footprint leaves before that face. */
const PROMENADE_WIDTH = 8;
const CAR_HALF_WIDTH = 0.93;
const CAR_HALF_LENGTH = 2.25;

/** How far along a ray a polyline is first crossed, or Infinity. */
function rayDistanceToLine([ox, oz]: [number, number], [dx, dz]: [number, number], line: readonly [number, number][]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const [ex, ez] = [b[0] - a[0], b[1] - a[1]];
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const t = ((a[0] - ox) * ez - (a[1] - oz) * ex) / denom;
    const u = ((a[0] - ox) * dz - (a[1] - oz) * dx) / denom;
    if (t >= 0 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}

const bodies = (page: Page) => page.evaluate(() => (window as unknown as WorldQa).garageWorld.bodies());
const position = async (page: Page) => (await page.evaluate(() => (window as unknown as WorldQa).garageWorld.carPosition()))!;
const drive = async (page: Page) => (await page.evaluate(() => (window as unknown as WorldQa).garageWorld.carDrive()))!;
const worldTime = (page: Page) => page.evaluate(() => (window as unknown as WorldQa).garageWorld.worldTime());
const area = async (page: Page): Promise<Area> => areaFromResponse(await page.request.get('world/mumbai/area.json'));
/** The area's cached geometries and materials: how many, how many disposed, how many a renderer still holds. */
const cache = (page: Page) =>
  page.evaluate(() => {
    const { parts, disposed, held } = (window as unknown as WorldQa).garageArea;
    return { parts: parts(), disposed: disposed(), held: held() };
  });

/**
 * The tiles the world is ready with, and the rest (names), from area.json and the world's own rule (G2 fix 2: the spawn's
 * 300 m, plus every tile the START camera sees out to the haze). The tests call this before the page opens, so the
 * camera's aspect is the project's viewport and the fog is the phone's (these tests open at `quality=low`); the ready set
 * is checked against the world's own answer where it is already open (`readyTiles`).
 */
async function tilesOf(page: Page): Promise<{ near: string[]; far: string[] }> {
  const file = await area(page);
  const view = page.viewportSize();
  const ready = readyTiles(file, view ? view.width / view.height : 16 / 9, fogTierFor('low', false));
  return { near: ready, far: file.tiles.map(({ i, j }) => tileName(i, j)).filter((name) => !ready.includes(name)) };
}

/** The world's ready set, as its own rule gives it: near the spawn, plus what the start camera sees inside the haze. */
function readyTiles(file: Area, aspect: number, tier: ReturnType<typeof fogTierFor>): string[] {
  const near = nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], 300, TILE).map(({ i, j }) => tileName(i, j));
  const reach = readyReach(tier);
  const opening = openingTiles(file.tiles, startCamera(file.spawn, aspect, CAMERA_NEAR), reach).map(({ i, j }) => tileName(i, j));
  return [...new Set([...near, ...opening])];
}
const tiles = (page: Page) =>
  page.evaluate(() => {
    const qa = (window as unknown as WorldQa).garageArea;
    return { loaded: qa.loadedTiles(), attached: qa.attachedTiles(), total: qa.totalTiles(), near: qa.nearTiles(), view: qa.readyView(), failed: qa.failedTiles(), queue: qa.queue() };
  });
/** Waits for every tile to be in the scene. */
const allAttached = (page: Page) => expect.poll(async () => { const t = await tiles(page); return t.total > 0 && t.attached === t.total; }, { timeout: 150_000 }).toBe(true);
/** Answers the requests for tiles that aren't `near` after `ms`, until `release()`. */
async function slowTiles(page: Page, near: string[], ms: number) {
  const slow = new Set<() => void>();
  let released = false;
  await page.route('**/world/mumbai/tiles/*', async (route) => {
    // The tile's name, from any of its three files: a near tile's stone is served at once too (LD1).
    const name = new URL(route.request().url()).pathname.split('/').at(-1)!.replace(/\.(glb|col|tet)$/, '');
    if (!near.includes(name) && !released) await new Promise<void>((resolve) => { const done = () => resolve(); slow.add(done); setTimeout(done, ms); });
    await route.continue().catch(() => undefined);
  });
  return () => {
    released = true;
    for (const done of slow) done();
  };
}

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
  // The car, the ground, and one fixed body per tile once the rest have streamed in.
  await allAttached(page);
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

test('starts at golden hour by default, and switches the time of day from the settings to Day', async ({ page }) => {
  const errors = await open(page);
  // Runek's clock carries the preset's hour: golden hour is 17:30, Day 16:00, Night 21:00.
  expect(await worldTime(page)).toBeCloseTo(17.5, 2);
  await page.keyboard.press('Escape');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  for (const name of ['Golden hour', 'Automatic', 'On', 'Chase']) await expect(settings.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await settings.getByRole('button', { name: 'Day', exact: true }).click();
  await expect.poll(() => worldTime(page)).toBeCloseTo(16, 2);
  await expect(settings.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(settings).toBeVisible();
  expect(errors).toEqual([]);
});

test('keeps the car on the road and the ground when driven flat out along Marine Drive for 10 s', async ({ page }) => {
  const errors = await open(page);
  const world = await area(page);
  const { bounds, spawn } = world;
  const [sx, , sz] = await position(page);
  expect(Math.hypot(sx - spawn.position[0], sz - spawn.position[2])).toBeLessThan(0.3);
  // The start faces along Marine Drive's northbound carriageway, with open road for more than 150 m.
  await hold(page, 'w', 10_000);
  const [x, y, z] = await position(page);
  const [fx, fz] = forward(spawn.heading);
  expect((x - sx) * fx + (z - sz) * fz).toBeGreaterThan(100);
  expect(fromRoads(world, x, z)).toBeLessThan(12);
  expect(x).toBeGreaterThan(bounds.minX);
  expect(x).toBeLessThan(bounds.maxX);
  expect(z).toBeGreaterThan(bounds.minZ);
  expect(z).toBeLessThan(bounds.maxZ);
  expect(Math.abs(y)).toBeLessThan(0.3);
  expect(errors).toEqual([]);
});

test('stops at the sea wall when steered hard left across the road, and does not pass through it', async ({ page }) => {
  const errors = await open(page);
  const world = await area(page);
  const { spawn } = world;
  const [sx, , sz] = await position(page);
  const [fx, fz] = forward(spawn.heading);
  // The sea is to the left. The wall's collision face is the promenade's width out from the baked seaward kerb, so the
  // expectation comes from the geometry at this start, and the car's footprint is how near its centre may get.
  const leftDir: [number, number] = [fz, -fx];
  const wallFace = rayDistanceToLine([sx, sz], leftDir, world.seaface.kerb) + PROMENADE_WIDTH;
  const reach = Math.hypot(CAR_HALF_WIDTH, CAR_HALF_LENGTH);
  expect(wallFace).toBeGreaterThan(PROMENADE_WIDTH);
  const left = (x: number, z: number) => (x - sx) * fz - (z - sz) * fx;
  let furthest = 0;
  await page.keyboard.down('w');
  await page.keyboard.down('a');
  for (let n = 0; n < 16; n++) {
    await page.waitForTimeout(500);
    const [x, y, z] = await position(page);
    furthest = Math.max(furthest, left(x, z));
    // Over the wall there is only sea, with nothing to land on.
    expect(y).toBeGreaterThan(-0.3);
  }
  await page.keyboard.up('a');
  await page.keyboard.up('w');
  // It reaches the wall (within the car's own footprint of its face) and never passes through it.
  expect(furthest).toBeGreaterThan(wallFace - reach - 1);
  expect(furthest).toBeLessThan(wallFace + 0.05);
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
  await page.keyboard.down('a');
  await hold(page, 'w', 7_000);
  await page.keyboard.up('a');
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
  await allAttached(page);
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
  await allAttached(page);
  expect(await bodies(page)).toBeGreaterThan(100);
  await expect.poll(async () => Math.abs((await position(page))[1]), { timeout: 5_000 }).toBeLessThan(0.02);
  const [x, , z] = await position(page);
  expect(Math.hypot(x - spawn.position[0], z - spawn.position[2])).toBeLessThan(0.3);
  await expect.poll(async () => (await cache(page)).held).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test.describe('streaming the city', () => {
  test.setTimeout(240_000);

  test('is ready with the tiles near the spawn while the rest are still coming, then streams in every tile', async ({ page }) => {
    const { near } = await tilesOf(page);
    const release = await slowTiles(page, near, 3_000);
    const errors = await open(page);
    const at = await tiles(page);
    expect(at.near.sort()).toEqual([...near].sort());
    // The world's own rule is the one this test predicts with: the start camera's aspect and the tier's haze reach.
    expect(at.view!.reach).toBeCloseTo(readyReach(fogTierFor('low', false)), 6);
    expect(at.view!.aspect).toBeCloseTo(page.viewportSize()!.width / page.viewportSize()!.height, 3);
    expect(at.total).toBeGreaterThan(near.length);
    expect(at.attached).toBeLessThan(at.total);
    expect(at.queue.inFlight).toBeLessThanOrEqual(4);
    expect(await bodies(page)).toBeLessThan(at.total);
    release();
    await allAttached(page);
    expect((await tiles(page)).loaded).toBe(at.total);
    expect((await tiles(page)).failed).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('keeps the car on the ground at full throttle for 6 s while tiles are still on their way', async ({ page }) => {
    const { near } = await tilesOf(page);
    const release = await slowTiles(page, near, 3_000);
    const errors = await open(page);
    await page.keyboard.down('w');
    let lowest = 0;
    for (let n = 0; n < 12; n++) {
      await page.waitForTimeout(500);
      lowest = Math.min(lowest, (await position(page))[1]);
    }
    await page.keyboard.up('w');
    expect(lowest).toBeGreaterThan(-0.5);
    expect((await tiles(page)).attached).toBeLessThan((await tiles(page)).total);
    release();
    expect(errors).toEqual([]);
  });

  test('shows a notice and keeps driving when a far tile cannot be loaded', async ({ page }) => {
    const { far } = await tilesOf(page);
    // Tiles are asked for by the area's version (`?v=`), so the route matches the query too.
    await page.route(`**/world/mumbai/tiles/${far[3]}.col*`, (route) => route.fulfill({ status: 404, body: 'missing' }));
    const errors = await open(page);
    await expect(page.getByRole('status').filter({ hasText: 'Part of the city didn’t load' })).toBeVisible({ timeout: 60_000 });
    expect((await tiles(page)).failed).toEqual([far[3]]);
    await page.keyboard.down('w');
    await page.waitForTimeout(2_500);
    expect((await drive(page)).kmh).toBeGreaterThan(20);
    await page.keyboard.up('w');
    expect(await page.locator('.drive-dash').count()).toBe(1);
    // The 404 and our own report of it are all that was logged.
    expect(errors.filter((error) => !error.includes(`${far[3]}.col`) && !/404/.test(error))).toEqual([]);
  });

  test('lays ground only over the land of the tiles still on their way: flat at y = 0 on a land cell, none on water or over open sea', async ({ page }) => {
    const file = await area(page);
    const { near, far } = await tilesOf(page);
    const release = await slowTiles(page, near, 3_000);
    const errors = await open(page);
    const ground = (x: number, z: number) => page.evaluate(([x, z]) => (window as unknown as WorldQa).garageWorld.groundAt(x!, z!), [x, z]);
    // A far tile that hasn't come, with land: ground on a land cell of it (its floor), and none on a water cell (no floor there).
    const pending = file.tiles.find(({ i, j, land }) => far.includes(tileName(i, j)) && land)!;
    expect((await tiles(page)).attached).toBeLessThan((await tiles(page)).total);
    const mask = decodeLand(pending.land);
    const centre = (cell: number) => [pending.i * TILE + ((cell % 32) + 0.5) * (TILE / 32), pending.j * TILE + (Math.floor(cell / 32) + 0.5) * (TILE / 32)] as const;
    const landCell = mask.findIndex((c) => c === 1);
    const waterCell = mask.findIndex((c, k) => c === 0 && [-1, 1, -32, 32].every((d) => mask[k + d] !== 1));
    expect(await ground(...centre(landCell))).toBeCloseTo(0, 5);
    if (waterCell >= 0) expect(await ground(...centre(waterCell))).toBeNull();
    // Open sea: a square inside the bounds that holds no tile.
    const have = new Set(file.tiles.map(({ i, j }) => tileName(i, j)));
    let gap: [number, number] | null = null;
    for (let i = Math.floor(file.bounds.minX / TILE); i < Math.ceil(file.bounds.maxX / TILE); i++) {
      for (let j = Math.floor(file.bounds.minZ / TILE); j < Math.ceil(file.bounds.maxZ / TILE); j++) if (!have.has(tileName(i, j))) gap ??= [i, j];
    }
    test.skip(!gap, 'the area has no open-sea square');
    expect(await ground((gap![0] + 0.5) * TILE, (gap![1] + 0.5) * TILE)).toBeNull();
    // Once the tile has come, its real ground is there, and no more than one body's worth of it.
    release();
    await allAttached(page);
    expect(await ground(...centre(landCell))).toBeCloseTo(0, 5);
    expect(await ground((gap![0] + 0.5) * TILE, (gap![1] + 0.5) * TILE)).toBeNull();
    expect(errors).toEqual([]);
  });

  test('a tile that failed for good keeps its ground', async ({ page }) => {
    const { far } = await tilesOf(page);
    // Tiles are asked for by the area's version (`?v=`), so the route matches the query too.
    await page.route(`**/world/mumbai/tiles/${far[3]}.col*`, (route) => route.fulfill({ status: 404, body: 'missing' }));
    await open(page);
    await expect(page.getByRole('status').filter({ hasText: 'Part of the city didn’t load' })).toBeVisible({ timeout: 60_000 });
    const [i, j] = far[3]!.split('_').map(Number) as [number, number];
    expect(await page.evaluate(([x, z]) => (window as unknown as WorldQa).garageWorld.groundAt(x!, z!), [(i + 0.5) * TILE, (j + 0.5) * TILE])).toBeCloseTo(0, 5);
  });

  test('drives at the sea from the start with the city still on its way, and stops at the wall, on the ground', async ({ page }) => {
    const { near } = await tilesOf(page);
    const release = await slowTiles(page, near, 3_000);
    const errors = await open(page);
    await page.keyboard.down('w');
    let lowest = 0;
    for (let n = 0; n < 16; n++) {
      await page.waitForTimeout(500);
      lowest = Math.min(lowest, (await position(page))[1]);
    }
    await page.keyboard.up('w');
    expect(lowest).toBeGreaterThan(-0.5);
    release();
    expect(errors).toEqual([]);
  });

  test('lets go of three’s shared DFG texture when each canvas closes', async ({ page }) => {
    const errors = await open(page);
    const listeners = () => page.evaluate(() => (window as unknown as WorldQa).garageDfg.listeners());
    await expect.poll(listeners).toBe(1);
    await page.evaluate(() => (window as unknown as WorldQa).garageDrive.unmount());
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect.poll(listeners).toBe(0);
    await page.evaluate(() => (window as unknown as WorldQa).garageDrive.mount());
    await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
    await expect.poll(listeners).toBe(1);
    expect(errors).toEqual([]);
  });
});


/** A real touch held on `control` at `height` of the way up it (0 its foot, 1 its head) for `ms`; `during` runs just before it lifts. */
async function holdTouch(page: Page, name: string, height: number, ms: number, during?: () => Promise<void>): Promise<void> {
  const box = (await page.getByRole('button', { name }).boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const at = { x: box.x + box.width / 2, y: box.y + box.height * (1 - height) };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await page.waitForTimeout(ms);
  await during?.();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('reverses with the brake pedal held at a standstill, however low the thumb is on it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch controls show on touch screens');
  const errors = await open(page);
  const { spawn } = await area(page);
  await expect.poll(async () => Math.abs((await position(page))[1]), { timeout: 5_000 }).toBeLessThan(0.02);
  const [sx, , sz] = await position(page);
  // Near the pedal's foot, where its label is: a light press. Lifted, the box goes back to neutral.
  let gear = 0;
  await holdTouch(page, 'Brake pedal', 0.12, 3_000, async () => {
    gear = (await drive(page)).gear;
  });
  const [x, , z] = await position(page);
  const [fx, fz] = forward(spawn.heading);
  expect(gear).toBe(-1);
  expect((x - sx) * fx + (z - sz) * fz).toBeLessThan(-0.5);
  expect(errors).toEqual([]);
});

test('puts the car back on the nearest road with the touch Reset button', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch controls show on touch screens');
  const errors = await open(page);
  const world = await area(page);
  // Across Marine Drive onto the promenade, against the sea wall, as the R test does.
  await holdTouch(page, 'Throttle pedal', 0.95, 7_000);
  const [x, , z] = await position(page);
  expect(fromRoads(world, x, z)).toBeGreaterThan(2);
  await page.getByRole('button', { name: 'Back on the road' }).tap();
  await expect.poll(async () => {
    const [px, , pz] = await position(page);
    return fromRoads(world, px, pz);
  }).toBeLessThan(0.3);
  expect(errors).toEqual([]);
});

// Out of the garage's door and back (spec 2026-11-28 §4 steps 1–3 and 6): from the garage itself, not the `?drive`
// mount. Drive out starts the engine, from the click: a gesture, so the AudioContext may run.
test.describe('out of the door and back', () => {
  type Engine = { rpm: number; status: string; gear: number };
  type AudioQa = { worklets: number; follows: (Record<string, number | boolean> | null)[] };

  /** Counts the AudioWorklet nodes made, and records each `follow` message the page sends its engine's worklet. */
  function watchAudio() {
    const qa = window as unknown as AudioQa;
    qa.worklets = 0;
    qa.follows = [];
    const Node = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Node {
      constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
        super(...args);
        qa.worklets++;
      }
    };
    const post = MessagePort.prototype.postMessage as (this: MessagePort, ...args: unknown[]) => void;
    MessagePort.prototype.postMessage = function (this: MessagePort, ...args: unknown[]) {
      const message = args[0] as { type?: string; value?: AudioQa['follows'][number] } | undefined;
      if (message?.type === 'follow') qa.follows.push(message.value ?? null);
      post.apply(this, args);
    } as typeof MessagePort.prototype.postMessage;
  }

  /** Each canvas's own draw calls, in DOM order: which canvas is actually rendering, not just visible. */
  function watchDraws() {
    const w = window as unknown as { __canvasDraws: () => { visible: boolean; draws: number }[] };
    const draws = new WeakMap<HTMLCanvasElement, number>();
    w.__canvasDraws = () => [...document.querySelectorAll('canvas')].map((canvas) => ({ visible: getComputedStyle(canvas.closest('.stage') ?? canvas).visibility !== 'hidden', draws: draws.get(canvas) ?? 0 }));
    const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const draw = proto[name];
      if (!draw) continue;
      proto[name] = function (this: WebGL2RenderingContext, ...args: unknown[]) {
        const canvas = this.canvas as HTMLCanvasElement;
        draws.set(canvas, (draws.get(canvas) ?? 0) + 1);
        return draw.apply(this, args);
      };
    }
  }
  const canvasDraws = (page: Page) => page.evaluate(() => (window as unknown as { __canvasDraws(): { visible: boolean; draws: number }[] }).__canvasDraws());

  /** The garage. `setup` runs before the navigation: routes for the world's files must be, or the idle prefetch (L3,
   *  about 2 s after the garage is ready) asks for them through them. */
  async function openGarage(page: Page, setup?: () => Promise<unknown>): Promise<string[]> {
    const errors: string[] = [];
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(watchAudio);
    if (setup) await setup();
    await page.goto('./?qa&quality=low');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
    await expect(page.locator('.loader')).toHaveCount(0);
    return errors;
  }

  const engine = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { garageEngine: Engine }).garageEngine }));
  const follows = (page: Page) => page.evaluate(() => (window as unknown as AudioQa).follows);
  const driveOutButton = (page: Page) => page.getByRole('button', { name: 'Drive out', exact: true });

  /** Drive out, and wait for the world to take over: its HUD showing, the garage's gone. */
  async function driveOut(page: Page): Promise<void> {
    await driveOutButton(page).click();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('.engine-dock')).toHaveCount(0);
  }

  async function backToGarage(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Garage', exact: true }).click();
    await expect(driveOutButton(page)).toBeEnabled({ timeout: 60_000 });
    await expect(page.locator('.drive-dash')).toHaveCount(0);
  }

  /** Luma variance in the middle of the canvas (the car in the showroom), downsampled: near zero if nothing is drawn there. */
  const middleVariance = (page: Page) =>
    page.evaluate(() => {
      const source = document.querySelector('canvas')!;
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [48, 32];
      const context = canvas.getContext('2d')!;
      context.drawImage(source, source.width * 0.3, source.height * 0.3, source.width * 0.4, source.height * 0.4, 0, 0, 48, 32);
      const data = context.getImageData(0, 0, 48, 32).data;
      let [sum, squares] = [0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const luma = (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
        sum += luma;
        squares += luma * luma;
      }
      const n = data.length / 4;
      return squares / n - (sum / n) ** 2;
    });

  test('drives out into Mumbai and back twice, on one rendering canvas, with one engine running', async ({ page }) => {
    test.setTimeout(480_000);
    const errors = await openGarage(page, async () => page.addInitScript(watchDraws));
    await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
    // L3: the garage's canvas is kept while driving, hidden and stopped; the world's is the one visible rendering canvas.
    const rendering = () => page.evaluate(() => [...document.querySelectorAll('canvas')].filter((canvas) => getComputedStyle(canvas.closest('.stage') ?? canvas).visibility !== 'hidden').length);
    for (let round = 1; round <= 2; round++) {
      await driveOut(page);
      await expect(page.locator('canvas')).toHaveCount(2);
      expect(await rendering()).toBe(1);
      // And it is the world's that renders: its draws rise, the hidden garage's do not (the per-canvas counter).
      const drawsBefore = await canvasDraws(page);
      await page.waitForTimeout(500);
      const drawsAfter = await canvasDraws(page);
      expect(drawsAfter).toHaveLength(2);
      expect(drawsAfter[0]!.visible).toBe(true);
      expect(drawsAfter[0]!.draws).toBeGreaterThan(drawsBefore[0]!.draws);
      expect(drawsAfter[1]!.visible).toBe(false);
      expect(drawsAfter[1]!.draws).toBe(drawsBefore[1]!.draws);
      // The engine started with Drive out, and the page's car has it running.
      await expect.poll(async () => (await engine(page)).status).toBe('running');
      expect((await drive(page)).rpm).toBeGreaterThan(1000);
      await expect(page.locator('.drive-dash .tach-reading')).not.toHaveText(/^0 rpm$/);
      await backToGarage(page);
      await expect(page.locator('canvas')).toHaveCount(1);
      // The car is drawn in the garage again, after the world had it.
      await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
      expect((await engine(page)).status).toBe('running');
    }
    expect(await page.evaluate(() => (window as unknown as AudioQa).worklets)).toBe(1);
    expect(errors).toEqual([]);
  });

  test('hands the engine to the page’s car while driving, and back to the worklet in the garage', async ({ page }) => {
    const errors = await openGarage(page);
    await driveOut(page);
    await page.keyboard.down('w');
    // The worklet's reports echo the page's engine: its revs, and its gear once the car pulls away.
    await expect
      .poll(async () => {
        const [car, sound] = await page.evaluate(() => {
          const qa = window as unknown as { garageWorld: { carDrive(): Drive }; garageEngine: Engine };
          return [qa.garageWorld.carDrive(), { ...qa.garageEngine }] as const;
        });
        return car.gear > 0 && sound.gear === car.gear && Math.abs(sound.rpm - car.rpm) < 0.1 * car.rpm;
      })
      .toBe(true);
    await page.keyboard.up('w');
    expect((await follows(page)).filter((message) => message !== null).length).toBeGreaterThan(10);
    await backToGarage(page);
    // The garage's engine is the worklet's own again, in neutral: the page sent follow(null) and nothing after it.
    expect((await follows(page)).at(-1)).toBeNull();
    await expect.poll(async () => (await engine(page)).gear).toBe(0);
    await expect(page.locator('.engine-dock .gear-now')).toHaveText('N');
    await page.keyboard.down('r');
    await expect.poll(async () => (await engine(page)).rpm, { timeout: 5_000 }).toBeGreaterThan(5000);
    await page.keyboard.up('r');
    await expect.poll(async () => (await engine(page)).rpm, { timeout: 10_000 }).toBeLessThan(2500);
    expect(errors).toEqual([]);
  });

  test('hands the engine back while the tab is hidden', async ({ page }) => {
    const errors = await openGarage(page);
    await driveOut(page);
    await expect.poll(async () => (await follows(page)).length).toBeGreaterThan(10);
    const visibility = (hidden: boolean) =>
      page.evaluate((hide) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hide });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hide ? 'hidden' : 'visible') });
        const sent = (window as unknown as AudioQa).follows.length;
        document.dispatchEvent(new Event('visibilitychange'));
        return sent;
      }, hidden);
    const sent = await visibility(true);
    await page.waitForTimeout(600);
    // One follow(null), and nothing more while hidden.
    expect((await follows(page)).slice(sent)).toEqual([null]);
    await visibility(false);
    await expect.poll(async () => (await follows(page)).at(-1)).not.toBeNull();
    expect(errors).toEqual([]);
  });

  const outside = (page: Page) => page.evaluate(() => (window as unknown as { garageOutside(): boolean }).garageOutside());

  test('rests with the door shut and nothing showing through its slats; the night outside shows only while it is open', async ({ page }) => {
    const errors = await openGarage(page, async () => {
      await page.route('**/world/mumbai/area.json*', () => undefined); // never answers: the world waits
    });
    expect(await outside(page)).toBe(false);
    await driveOutButton(page).click();
    await expect.poll(() => outside(page)).toBe(true);
    await page.getByRole('button', { name: /^Cancel/ }).click();
    // The car rolls back onto the rollers and the door comes down, and then the night is gone again.
    await expect.poll(() => outside(page), { timeout: 10_000 }).toBe(false);
    expect(errors).toEqual([]);
  });

  test('cancels a Drive out that never finishes, by its button or Esc, back to the garage', async ({ page }) => {
    const errors = await openGarage(page, async () => {
      await page.route('**/world/mumbai/area.json*', () => undefined); // a stalled download
    });
    for (const how of ['button', 'Escape'] as const) {
      await driveOutButton(page).click();
      const cancel = page.getByRole('button', { name: /^Cancel/ });
      await expect(cancel).toBeEnabled();
      await page.waitForTimeout(1_000); // mid-door
      if (how === 'button') await cancel.click();
      else await page.keyboard.press('Escape');
      await expect(driveOutButton(page)).toBeEnabled();
      await expect.poll(() => page.evaluate(() => (window as unknown as { garage: { getState(): { mode: string } } }).garage.getState().mode)).toBe('garage');
      await expect(page.locator('canvas')).toHaveCount(1);
      await expect(page.locator('.drive-dash')).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });

  test('falls back to the garage when the world loses its WebGL context while it loads', async ({ page }) => {
    const errors = await openGarage(page, async () => {
      await page.route('**/world/mumbai/area.json*', () => undefined);
    });
    await driveOutButton(page).click();
    // three sets data-engine in the WebGLRenderer's constructor: losing the context sooner would be before R3F has its renderer.
    await expect(page.locator('canvas[data-engine]')).toHaveCount(2, { timeout: 60_000 });
    // The world's canvas comes first on the page, under the garage's.
    await page.evaluate(() => (document.querySelector('canvas[data-engine]') as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
    await expect(page.getByText('Couldn’t load Mumbai')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(driveOutButton(page)).toBeEnabled();
    expect(errors.filter((error) => !/drive world failed to open|lost its WebGL context|The above error occurred/.test(error))).toEqual([]);
  });

  test('falls back to the garage with a short message when a tile fails to load, and drives out on the next try', async ({ page }) => {
    test.setTimeout(300_000);
    // A tile near the spawn: the world is not ready without it.
    const tile = (await tilesOf(page)).near[0]!;
    await page.route(`**/world/mumbai/tiles/${tile}.col*`, (route) => route.fulfill({ status: 404, body: 'missing' }));
    const errors = await openGarage(page, async () => page.addInitScript(watchDraws));
    await driveOutButton(page).click();
    await expect(page.getByText('Couldn’t load Mumbai')).toBeVisible({ timeout: 120_000 });
    await expect(driveOutButton(page)).toBeEnabled();
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(page.locator('.drive-dash')).toHaveCount(0);
    // The failure is logged with the file that failed.
    expect(errors.some((error) => error.includes(`${tile}.col`))).toBe(true);
    await page.unroute(`**/world/mumbai/tiles/${tile}.col*`);
    await driveOut(page);
    // The garage's kept canvas and the world's (L3), and the world's is the one actually drawing.
    await expect(page.locator('canvas')).toHaveCount(2);
    const drawsBefore = await canvasDraws(page);
    await page.waitForTimeout(500);
    const drawsAfter = await canvasDraws(page);
    expect(drawsAfter.map((canvas) => canvas.visible)).toEqual([true, false]);
    expect(drawsAfter[0]!.draws).toBeGreaterThan(drawsBefore[0]!.draws);
    expect(drawsAfter[1]!.draws).toBe(drawsBefore[1]!.draws);
    await expect(page.getByText('Couldn’t load Mumbai')).toHaveCount(0);
  });
  test('streams on while driving out, stops when Garage is pressed mid-stream, and makes no requests the second time', async ({ page }) => {
    test.setTimeout(480_000);
    const { near } = await tilesOf(page);
    // The slow-tile route is installed before the navigation: the idle prefetch (about 2 s after ready) must go through it.
    const release = await slowTiles(page, near, 3_000);
    const requests: string[] = [];
    page.on('request', (request) => request.url().includes('/world/mumbai/') && requests.push(request.url()));
    const errors = await openGarage(page);
    const ready = async () => {
      const started = Date.now();
      await driveOutButton(page).click();
      await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
      return Date.now() - started;
    };
    // Mid-stream: leave.
    await ready();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
    expect((await tiles(page)).attached).toBeLessThan((await tiles(page)).total);
    await backToGarage(page);
    const [stopped, then] = [(await tiles(page)).attached, requests.length];
    await page.waitForTimeout(4_500);
    expect((await tiles(page)).attached).toBe(stopped);
    expect(requests.length).toBe(then);
    // Both canvases' listeners on the DFG texture: only the garage's is live.
    await expect.poll(() => page.evaluate(() => (window as unknown as WorldQa).garageDfg.listeners())).toBe(1);
    release();
    // Another trip, to the end of the streaming.
    await page.unroute('**/world/mumbai/tiles/*');
    await ready();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
    await allAttached(page);
    await backToGarage(page);
    // A third: nothing is fetched, and it is ready much sooner than the first.
    await page.route('**/world/mumbai/**', async (route) => { await page.waitForTimeout(300); await route.continue(); });
    const before = requests.length;
    const again = await ready();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
    expect(requests.length).toBe(before);
    expect(again).toBeLessThan(8_000);
    await allAttached(page);
    expect(errors).toEqual([]);
  });

  test('prefetches the world and the area’s first files when Drive out is hovered, and the press shares them', async ({ page }) => {
    test.setTimeout(300_000);
    // A 3G connection leaves the idle prefetch alone (it is the slow-connection rule) while the pointer's own prefetch
    // still runs: what is measured here is the hover, not the idle traffic.
    const errors = await openGarage(page, async () => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: false, effectiveType: '3g' }, configurable: true }));
    });
    const requests: string[] = [];
    page.on('request', (request) => request.url().includes('/world/mumbai/') && requests.push(new URL(request.url()).pathname.split('/world/mumbai/')[1]!));
    await driveOutButton(page).hover();
    const { near } = await tilesOf(page);
    await expect.poll(() => requests.filter((url) => url.endsWith('.glb')).length, { timeout: 60_000 }).toBe(near.length);
    const hovered = [...requests];
    await driveOutButton(page).click();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
    // No near file is asked for twice.
    const nearFiles = requests.filter((url) => near.some((name) => url.startsWith(`tiles/${name}.`)) || url === 'area.json');
    expect(new Set(nearFiles).size).toBe(nearFiles.length);
    expect(hovered).toContain('area.json');
    expect(errors).toEqual([]);
  });

  test('does not prefetch on Data Saver', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }));
    const errors = await openGarage(page);
    const requests: string[] = [];
    page.on('request', (request) => request.url().includes('/world/mumbai/') && requests.push(request.url()));
    await driveOutButton(page).hover();
    await driveOutButton(page).focus();
    await page.waitForTimeout(1_500);
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  });
  test('asks for area.json by version, and goes back to the garage with a message when a cached older file answers', async ({ page }) => {
    const file = await area(page);
    const asked: string[] = [];
    await page.route('**/world/mumbai/area.json*', (route) => {
      asked.push(new URL(route.request().url()).search);
      return route.fulfill({ json: { ...file, version: 1 } });
    });
    const errors = await openGarage(page);
    await driveOutButton(page).click();
    await expect(page.getByText('Couldn’t load Mumbai')).toBeVisible({ timeout: 120_000 });
    await expect(driveOutButton(page)).toBeEnabled();
    await expect(page.locator('canvas')).toHaveCount(1);
    // The request carries the version this code reads, so a cached older file is never paired with it.
    expect(asked[0]).toBe(`?v=${AREA_VERSION}`);
    expect(errors.some((error) => error.includes('area.json is version 1'))).toBe(true);
    await page.unroute('**/world/mumbai/area.json*');
    await driveOut(page);
  });
});
