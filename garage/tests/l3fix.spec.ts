// The L3 fix round (Codex 1, 2, 3, 4, 8 and 6's timer): a lost garage context is replaced under the curtain; the drive
// twin does not dispose the garage's car; the opening tile set is recomputed for the screen at the click; input waits
// for the reveal; the hidden garage's camera and the gone loader's interval stop; and the fallback prefetch timer is
// cancellable. Each of these failed before its fix.
import { expect, test, type Page } from '@playwright/test';
import { TILE, tileName, type Area } from '../src/world/format';
import { fogTierFor, readyReach } from '../src/world/haze';
import { CAMERA_NEAR, openingTiles, startCamera } from '../src/world/startView';
import { nearSet } from '../src/world/streaming';
import { areaFromResponse } from './areaJson';

type W = Window & Record<string, any>;

const driveOutButton = (page: Page) => page.getByRole('button', { name: 'Drive out', exact: true });
const garageButton = (page: Page) => page.getByRole('button', { name: 'Garage', exact: true });

async function openGarage(page: Page, setup?: () => Promise<unknown>): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  if (setup) await setup();
  await page.goto('./?qa&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.loader')).toHaveCount(0);
  return errors;
}

async function driveOut(page: Page): Promise<void> {
  await driveOutButton(page).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('.engine-dock')).toHaveCount(0);
}

async function backToGarage(page: Page): Promise<void> {
  await garageButton(page).click();
  await expect(driveOutButton(page)).toBeEnabled({ timeout: 90_000 });
  await expect(page.locator('.drive-dash')).toHaveCount(0);
}

/** Luma variance in the middle of the visible canvas (the car in the showroom): near zero if nothing is drawn there. */
const middleVariance = (page: Page) =>
  page.evaluate(() => {
    const source = [...document.querySelectorAll('canvas')].find((canvas) => getComputedStyle(canvas.closest('.stage') ?? canvas).visibility !== 'hidden')!;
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

/** The garage canvas, hidden behind the drive's: the second `.stage` canvas. */
const loseGarageContext = (page: Page, restore: boolean) =>
  page.evaluate((alsoRestore) => {
    const canvases = [...document.querySelectorAll('canvas[data-engine]')] as HTMLCanvasElement[];
    const garage = canvases.at(-1)!;
    const ext = garage.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    ext.loseContext();
    // Restored a little later, as a GPU reset may be: the latch must survive the restoration.
    if (alsoRestore) setTimeout(() => ext.restoreContext(), 300);
    return canvases.length;
  }, restore);

for (const restore of [false, true] as const) {
  test(`replaces a garage context lost while driving (${restore ? 'and restored' : 'not restored'}), and drives again`, async ({ page }) => {
    test.setTimeout(480_000);
    const errors = await openGarage(page);
    await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
    await driveOut(page);
    expect(await loseGarageContext(page, restore)).toBe(2);
    // Let the loss (and the restoration, if any) happen while the garage is hidden.
    await page.waitForTimeout(800);
    await backToGarage(page);
    // The curtain lifts over a freshly drawn garage, not a black one.
    await expect(page.locator('.curtain')).not.toHaveClass(/is-dark/, { timeout: 30_000 });
    await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
    // Its controls work: a drag over the returned canvas moves the showroom camera.
    const before = await page.evaluate(() => (window as W).garageCamera() as number[]);
    const box = (await page.locator('canvas').first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 180, box.y + box.height / 2 + 60, { steps: 12 });
    await page.mouse.up();
    await expect
      .poll(async () => {
        const after = await page.evaluate(() => (window as W).garageCamera() as number[]);
        return Math.hypot(after[0]! - before[0]!, after[1]! - before[1]!, after[2]! - before[2]!);
      }, { timeout: 10_000 })
      .toBeGreaterThan(0.01);
    // A second Drive out and back works, on the replacement canvas.
    await driveOut(page);
    await backToGarage(page);
    await expect(page.locator('.curtain')).not.toHaveClass(/is-dark/, { timeout: 30_000 });
    await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
    expect(errors.filter((error) => !/context lost|Context Lost|WebGL/.test(error))).toEqual([]);
  });
}

test('the drive twin leaves the garage car’s programs, textures and geometries alone', async ({ page }) => {
  test.setTimeout(480_000);
  await openGarage(page);
  await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
  await driveOut(page);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  // The garage is hidden and stopped now: its last link was its own door shot. From here, closing the world and coming
  // back must not make it link or upload anything.
  await page.waitForTimeout(1_500);
  const before = await page.evaluate(() => {
    const links = (window as W).garageLinks.list().filter((link: { context: string }) => link.context === 'garage');
    return { info: (window as W).garageGl.info(), garageLinks: links.length };
  });
  await backToGarage(page);
  await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
  await page.waitForTimeout(1_500);
  const after = await page.evaluate(() => {
    const links = (window as W).garageLinks.list().filter((link: { context: string }) => link.context === 'garage');
    return { info: (window as W).garageGl.info(), garageLinks: links.length, last: links.slice(-3) };
  });
  console.log('[l3fix] garage renderer across a trip', JSON.stringify({ before, after }));
  expect(after.garageLinks, 'the garage linked no program for the return').toBe(before.garageLinks);
  expect(after.info.programs, 'the garage program count held').toBe(before.info.programs);
  expect(after.info.geometries, 'the garage geometry count held').toBe(before.info.geometries);
  expect(after.info.textures, 'the garage texture count held').toBe(before.info.textures);
});

/** The tile names the world is ready with for an aspect and the low-quality fog tier. */
async function expectedReady(page: Page, width: number, height: number): Promise<string[]> {
  const file: Area = await areaFromResponse(await page.request.get('world/mumbai/area.json'));
  const tier = fogTierFor('low', false);
  const near = nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], 300, TILE).map(({ i, j }) => tileName(i, j));
  const opening = openingTiles(file.tiles, startCamera(file.spawn, width / height, CAMERA_NEAR), readyReach(tier)).map(({ i, j }) => tileName(i, j));
  return [...new Set([...near, ...opening])];
}

test('the opening tile set follows the screen at the click: a prefetch in portrait does not freeze it', async ({ page }) => {
  test.setTimeout(480_000);
  await page.setViewportSize({ width: 412, height: 839 });
  const portrait = await expectedReady(page, 412, 839);
  const landscape = await expectedReady(page, 839, 412);
  expect(landscape.length, 'landscape asks for more than portrait').toBeGreaterThan(portrait.length);
  await openGarage(page);
  // Let the idle prefetch finish the portrait set.
  await expect
    .poll(() => page.evaluate(() => (window as W).garageArea?.loadedTiles?.() ?? 0), { timeout: 60_000 })
    .toBeGreaterThanOrEqual(portrait.length);
  await page.setViewportSize({ width: 839, height: 412 });
  await page.waitForTimeout(500);
  await driveOutButton(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  const world = await page.evaluate(() => {
    const qa = (window as W).garageArea;
    const reveal = performance.getEntriesByName('drive:reveal', 'mark')[0]?.startTime ?? Infinity;
    return {
      view: qa.readyView() as { aspect: number; reach: number } | null,
      near: qa.nearTiles() as string[],
      reveal,
    };
  });
  console.log('[l3fix] rotated ready set', JSON.stringify({ portrait: portrait.length, landscape: landscape.length, world: { aspect: world.view?.aspect, near: world.near.length } }));
  expect(world.view!.aspect).toBeCloseTo(839 / 412, 2);
  expect([...world.near].sort()).toEqual([...landscape].sort());
  // Every tile the opening view needs came in before the reveal: none is left to stream in after it.
  const asked = await page.evaluate(() => (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((entry) => /\/world\/mumbai\/tiles\/[^/]+\.glb(\?|$)/.test(entry.name)).map((entry) => [entry.name.split('/').at(-1)!.replace(/\.glb.*$/, ''), entry.startTime] as const));
  const starts = new Map(asked);
  for (const name of landscape) expect(starts.has(name), `tile ${name} was fetched`).toBe(true);
  const late = landscape.filter((name) => starts.get(name)! > world.reveal);
  expect(late, 'nothing in the opening view started fetching after the reveal').toEqual([]);
});

test('the drive takes no keys until the reveal, and the garage HUD is gone by then', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    const w = window as W;
    w.__samples = [];
    const tick = () => {
      const qa = w.garageWorld as { live(): boolean; keys(): boolean } | undefined;
      if (qa) w.__samples.push({ live: qa.live(), keys: qa.keys(), dock: document.querySelector('.engine-dock') !== null });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await openGarage(page);
  await driveOutButton(page).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  const samples = await page.evaluate(() => (window as W).__samples as { live: boolean; keys: boolean; dock: boolean }[]);
  // Before the reveal the world does not take the keys, and the garage's HUD (Esc, R, arrows) is still the one mounted.
  expect(samples.some((sample) => !sample.live && sample.dock), 'a pre-reveal sample had the garage HUD').toBe(true);
  // No frame had both worlds' controls: live while the garage's HUD was still mounted.
  expect(samples.filter((sample) => sample.live && sample.dock), 'no frame had both sets of controls').toEqual([]);
  // At the reveal the keys are the world's, and the garage's handlers have unmounted.
  const shown = samples.filter((sample) => sample.live);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.every((sample) => !sample.dock && sample.keys)).toBe(true);
  // Keys are never listened for before the reveal either.
  expect(samples.filter((sample) => sample.keys && !sample.live)).toEqual([]);
});

test('the hidden garage camera takes no drag while driving, and the loader stops its fact timer', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    const w = window as W;
    const intervals = new Map<number, { delay: number; cleared: boolean }>();
    const original = window.setInterval;
    const clear = window.clearInterval;
    window.setInterval = function (this: unknown, run: TimerHandler, ms?: number, ...rest: unknown[]) {
      const id = (original as (...args: unknown[]) => number).call(this, run, ms, ...rest);
      if (ms === 4_500) intervals.set(id, { delay: ms, cleared: false });
      return id;
    } as typeof window.setInterval;
    window.clearInterval = function (this: unknown, id?: number) {
      const found = id === undefined ? undefined : intervals.get(id);
      if (found) found.cleared = true;
      return (clear as (id?: number) => void).call(this, id);
    } as typeof window.clearInterval;
    w.__factTimers = () => [...intervals.values()].filter((timer) => timer.delay === 4_500);
  });
  await openGarage(page);
  // The loader is gone, and its 4.5 s interval with it.
  await expect.poll(() => page.evaluate(() => (window as W).__factTimers().filter((timer: { cleared: boolean }) => !timer.cleared).length), { timeout: 10_000 }).toBe(0);
  await driveOut(page);
  // A drag aimed at the hidden garage canvas, with document moves and release: its camera controls are off.
  const before = await page.evaluate(() => {
    const w = window as W;
    return { enabled: w.garageCameraControls.enabled(), starts: w.garageCameraControls.starts() };
  });
  expect(before.enabled).toBe(false);
  await page.evaluate(() => {
    const canvas = [...document.querySelectorAll('canvas')].at(-1)!;
    const at = { clientX: 400, clientY: 400, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, bubbles: true, cancelable: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', at));
    document.dispatchEvent(new PointerEvent('pointermove', { ...at, clientX: 700, clientY: 500 }));
    document.dispatchEvent(new PointerEvent('pointerup', { ...at, clientX: 700, clientY: 500, buttons: 0 }));
  });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as W).garageCameraControls.starts())).toBe(before.starts);
});

test('the compile scheduler leaves no drive program to link after it says it is done', async ({ page }) => {
  test.setTimeout(300_000);
  await openGarage(page);
  // An immediate click: the idle prefetch has not run yet.
  await driveOutButton(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  await page.waitForTimeout(3_000);
  const late = await page.evaluate(() => {
    const gate = (window as W).garagePrograms.gateEndAt() as number | null;
    return (window as W).garageLinks.late(gate).filter((link: { context: string }) => link.context === 'drive');
  });
  console.log('[l3fix] late drive links', JSON.stringify(late));
  // The traffic's and the contact shadow's instanced-colour variants are in the scheduler's inventory now: the first
  // draw links nothing of its own.
  expect(late).toEqual([]);
});
