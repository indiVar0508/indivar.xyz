import { expect, test, type Page } from '@playwright/test';
import { forward, tileName, type Area } from '../src/world/format';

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

  async function openGarage(page: Page): Promise<string[]> {
    const errors: string[] = [];
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(watchAudio);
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

  test('drives out into Mumbai and back twice, on one canvas, with one engine running', async ({ page }) => {
    test.setTimeout(480_000);
    const errors = await openGarage(page);
    await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
    for (let round = 1; round <= 2; round++) {
      await driveOut(page);
      await expect(page.locator('canvas')).toHaveCount(1);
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
    const errors = await openGarage(page);
    expect(await outside(page)).toBe(false);
    await page.route('**/world/mumbai/area.json', () => undefined); // never answers: the world waits
    await driveOutButton(page).click();
    await expect.poll(() => outside(page)).toBe(true);
    await page.getByRole('button', { name: /^Cancel/ }).click();
    // The car rolls back onto the rollers and the door comes down, and then the night is gone again.
    await expect.poll(() => outside(page), { timeout: 10_000 }).toBe(false);
    expect(errors).toEqual([]);
  });

  test('cancels a Drive out that never finishes, by its button or Esc, back to the garage', async ({ page }) => {
    const errors = await openGarage(page);
    await page.route('**/world/mumbai/area.json', () => undefined); // a stalled download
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
    const errors = await openGarage(page);
    await page.route('**/world/mumbai/area.json', () => undefined);
    await driveOutButton(page).click();
    await expect(page.locator('canvas')).toHaveCount(2, { timeout: 60_000 });
    // The world's canvas comes first on the page, under the garage's.
    await page.evaluate(() => document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
    await expect(page.getByText('Couldn’t load Mumbai')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(driveOutButton(page)).toBeEnabled();
    expect(errors.filter((error) => !/drive world failed to open|lost its WebGL context|The above error occurred/.test(error))).toEqual([]);
  });

  test('falls back to the garage with a short message when a tile fails to load, and drives out on the next try', async ({ page }) => {
    test.setTimeout(300_000);
    const { tiles } = await area(page);
    const tile = tileName(tiles[0]!.i, tiles[0]!.j);
    await page.route(`**/world/mumbai/tiles/${tile}.col`, (route) => route.fulfill({ status: 404, body: 'missing' }));
    const errors = await openGarage(page);
    await driveOutButton(page).click();
    await expect(page.getByText('Couldn’t load Mumbai')).toBeVisible({ timeout: 120_000 });
    await expect(driveOutButton(page)).toBeEnabled();
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(page.locator('.drive-dash')).toHaveCount(0);
    // The failure is logged with the file that failed.
    expect(errors.some((error) => error.includes(`${tile}.col`))).toBe(true);
    await page.unroute(`**/world/mumbai/tiles/${tile}.col`);
    await driveOut(page);
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(page.getByText('Couldn’t load Mumbai')).toHaveCount(0);
  });
});
