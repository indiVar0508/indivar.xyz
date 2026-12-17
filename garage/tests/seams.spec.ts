// The checkpoint-1 close, fix package A (SDD review-C1-codex.md PART 3): the seams between the tasks. A rotation must
// not rebuild the world; a garage context lost during the return fade must be recovered; traffic must seed before the
// compile has let a frame through; the loading bar counts the view the world opened on; the world paints under the
// curtain while input waits for the reveal; and the traffic casts no ground ray for a vehicle that has no body.
// Each failed before its fix (SDD task-C1fixA-report.md says which run showed it).
import { expect, test, type Page } from '@playwright/test';
import { TILE, tileName, type Area } from '../src/world/format';
import { fogTierFor, readyReach } from '../src/world/haze';
import { CAMERA_NEAR, openingTiles, startCamera } from '../src/world/startView';
import { nearSet } from '../src/world/streaming';

type W = Window & Record<string, any>;

const driveOutButton = (page: Page) => page.getByRole('button', { name: 'Drive out', exact: true });
const garageButton = (page: Page) => page.getByRole('button', { name: 'Garage', exact: true });

async function qaDrive(page: Page, query: string): Promise<void> {
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 180_000 });
}

/** The garage, ready to press Drive out. */
async function openGarage(page: Page, setup?: () => Promise<unknown>): Promise<void> {
  if (setup) await setup();
  await page.goto('./?qa&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.loader')).toHaveCount(0);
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

/** The area's and the world's own counts, in one read: attached tiles, decoded tiles, colliders, bodies, lamp posts. */
const cityCounts = (page: Page) =>
  page.evaluate(() => {
    const w = window as W;
    return {
      attached: w.garageArea.attachedTiles() as number,
      total: w.garageArea.totalTiles() as number,
      decoded: w.garageArea.loadedTiles() as number,
      colliders: w.garageWorld.colliders() as number,
      bodies: w.garageWorld.bodies() as number,
      lamps: w.garageNight.lampInstances() as number,
    };
  });

/** The tiles the world is ready with at this viewport and quality (the world's own arithmetic, from the area file). */
async function readySet(page: Page, width: number, height: number): Promise<string[]> {
  const file: Area = await (await page.request.get('world/mumbai/area.json')).json();
  const tier = fogTierFor('low', false);
  const near = nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], 300, TILE).map(({ i, j }) => tileName(i, j));
  const opening = openingTiles(file.tiles, startCamera(file.spawn, width / height, CAMERA_NEAR), readyReach(tier)).map(({ i, j }) => tileName(i, j));
  return [...new Set([...near, ...opening])];
}

test('a rotation after the city has streamed in adds no collider, no body and no lamp (C1 fix 1)', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await qaDrive(page, '?qa&drive&quality=low&traffic=off');
  // The whole city is in: every tile attached, not just the opening set.
  await expect
    .poll(async () => {
      const counts = await cityCounts(page);
      return counts.total > 0 && counts.attached === counts.total;
    }, { timeout: 180_000 })
    .toBe(true);
  const before = await cityCounts(page);
  // The world has opened and its opening set is pinned: turn the screen now.
  const landscape = (await page.viewportSize())!;
  await page.setViewportSize({ width: landscape.height, height: landscape.width });
  await page.waitForTimeout(2_500);
  const after = await cityCounts(page);
  console.log('[c1fixA] rotation', JSON.stringify({ before, after }));
  // The same tiles are attached: no second set of colliders (a lamp post is a collider without a body), no tile twice.
  expect(after).toEqual(before);
  expect(after.attached, 'no tile attached twice').toBe(after.total);
  expect(after.colliders, 'no duplicate colliders').toBe(before.colliders);
  expect(after.lamps, 'no duplicate lamp posts').toBe(before.lamps);
  expect(errors).toEqual([]);
});

test('a garage context lost during the return fade is replaced under the curtain (C1 fix 2)', async ({ page }) => {
  test.setTimeout(480_000);
  await openGarage(page);
  await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
  await driveOutButton(page).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  // Garage: the way back has begun, and the garage's hidden canvas loses its context at once. The fade is 400 ms, so the
  // loss lands after the trip's return started and before the curtain lifts — the moment the old code read the latch
  // once and could not see it.
  await garageButton(page).click();
  const canvases = await page.evaluate(() => {
    const found = [...document.querySelectorAll('canvas[data-engine]')] as HTMLCanvasElement[];
    found.at(-1)!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    return found.length;
  });
  expect(canvases, 'the drive and the garage both had a canvas when the loss happened').toBe(2);
  // The curtain lifts over a drawn garage, not a black one: the canvas was replaced with a fresh context under it.
  await expect(page.locator('.curtain')).not.toHaveClass(/is-dark/, { timeout: 30_000 });
  await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
  // And another trip works on the replacement.
  await driveOutButton(page).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await garageButton(page).click();
  await expect(page.locator('.curtain')).not.toHaveClass(/is-dark/, { timeout: 30_000 });
  await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
});

test('with the compile slowed, traffic is seeded at the reveal and the gate never times out (C1 fix 3)', async ({ page }) => {
  test.setTimeout(300_000);
  await qaDrive(page, '?qa&drive&quality=low&traffic=medium&compileK=1');
  // Ready, and the traffic is there whole on the first drawn frame: the worker seeded around the baked spawn without a
  // page frame ever having run (the compile held them all).
  const at = await page.evaluate(() => {
    const w = window as W;
    return {
      count: w.garageTraffic.count() as number,
      target: w.garageTraffic.target() as number,
      state: w.garageTraffic.state() as string,
      timedOut: w.garageTraffic.timedOut() as boolean,
      drew: document.body.dataset.worldReady === 'true',
    };
  });
  console.log('[c1fixA] seeded at the reveal', JSON.stringify(at));
  expect(at.drew).toBe(true);
  expect(at.timedOut, 'the 3 s cap did not let the world open').toBe(false);
  expect(at.state).toBe('running');
  // The whole population, in the very first snapshot: the seeder never stops a car short (C1 fix 8).
  expect(at.target).toBe(40);
  expect(at.count).toBe(at.target);
});

test('the loading bar counts the view the world opened on, not an earlier prefetch (C1 fix 4)', async ({ page }) => {
  test.setTimeout(480_000);
  const portrait = await readySet(page, 412, 839);
  const landscape = await readySet(page, 839, 412);
  expect(landscape.length, 'landscape asks for more tiles than portrait').toBeGreaterThan(portrait.length);
  // Every label the bar says from the waterfront on, with how many of the landscape tiles had finished downloading when
  // it said it.
  await page.addInitScript((names: string[]) => {
    const w = window as W;
    const wanted = new Set(names);
    w.__said = [] as { label: string; fetched: number }[];
    const start = () => {
      const garage = w.garage;
      if (!garage) return requestAnimationFrame(start);
      const fetched = () =>
        (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((entry) => /\/world\/mumbai\/tiles\/[^/]+\.glb(\?|$)/.test(entry.name) && wanted.has(entry.name.split('/').at(-1)!.replace(/\.glb.*$/, '')) && entry.responseEnd > 0).length;
      garage.subscribe((state: { loadProgress: { label: string } }) => {
        const label = state.loadProgress.label;
        const last = w.__said.at(-1);
        if ((last || label.startsWith('Waterfront')) && last?.label !== label) w.__said.push({ label, fetched: fetched() });
      });
    };
    requestAnimationFrame(start);
  }, landscape);
  // Portrait: the idle prefetch finishes the portrait set, then the screen is turned before the click.
  await page.setViewportSize({ width: 412, height: 839 });
  await openGarage(page);
  await expect.poll(() => page.evaluate(() => (window as W).garageArea?.loadedTiles?.() ?? 0), { timeout: 90_000 }).toBeGreaterThanOrEqual(portrait.length);
  await page.setViewportSize({ width: 839, height: 412 });
  await page.waitForTimeout(500);
  // Pressed without moving the pointer over it: the pointer's own prefetch (on hover) would start the landscape load
  // before the trip and hide the very race this test is about. Only the portrait prefetch has run when the world opens.
  await page.getByRole('button', { name: 'Drive out', exact: true }).evaluate((button) => (button as HTMLButtonElement).click());
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 180_000 });
  // The world is paused behind the garage's curtain until the covered frames (C1 fix 5, round 2), so the last of the
  // opening set can attach after readiness: wait until the bar has stopped saying new waterfront counts.
  await page.waitForTimeout(3_000);
  const all = await page.evaluate(() => (window as W).__said as { label: string; fetched: number }[]);
  console.log('[c1fixA] labels across the turn', JSON.stringify({ portrait: portrait.length, landscape: landscape.length, said: all }));
  const said = all.filter(({ label }) => label.startsWith('Waterfront'));
  expect(said.length, 'the bar named the waterfront').toBeGreaterThan(0);
  const parsed = said.map(({ label, fetched }) => {
    const match = /^Waterfront (\d+) of (\d+) tiles$/.exec(label);
    expect(match, `"${label}" is a waterfront count`).not.toBeNull();
    return { done: Number(match![1]), total: Number(match![2]), fetched, label };
  });
  // Every waterfront count is the landscape set's: never the portrait prefetch's own total (12 of 12), which the old
  // global replay said.
  for (const step of parsed) expect(step.total, `"${step.label}" counted the landscape set`).toBe(landscape.length);
  // And it never says "N of N" before those N tiles are in (the pointer's own prefetch may have them all by then).
  expect(parsed.filter((step) => step.done >= step.total && step.done > step.fetched), 'none of "N of N" came before its tiles did').toEqual([]);
  // The count only rises, and ends at every one of them: "N of N", or the bar moves on to the next stage (it skips
  // "N of N" when compiling has already reported) only once all N are in.
  const counts = parsed.map((step) => step.done);
  expect(counts, 'the count never went backwards').toEqual([...counts].sort((a, b) => a - b));
  const after = all[all.lastIndexOf(said.at(-1)!) + 1];
  if (parsed.at(-1)!.done < landscape.length) {
    expect(after, `the bar moved on from "${said.at(-1)!.label}"`).toBeDefined();
    expect(after!.fetched, `"${after!.label}" came once every landscape tile was in`).toBe(landscape.length);
  }
});

test('the world paints under the curtain while the keys wait for the reveal (C1 fix 5)', async ({ page }) => {
  test.setTimeout(300_000);
  // Per-canvas draw calls, the curtain's own class, and whether the drive's stage is visible, sampled every frame.
  await page.addInitScript(() => {
    const w = window as W;
    const draws = new WeakMap<HTMLCanvasElement, number>();
    const prototype = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const original = prototype[name];
      if (!original) continue;
      prototype[name] = function (this: { canvas: HTMLCanvasElement }, ...args: unknown[]) {
        draws.set(this.canvas, (draws.get(this.canvas) ?? 0) + 1);
        return original.apply(this, args);
      };
    }
    w.__frames = [] as { at: number; draws: number[]; visible: boolean; dark: boolean; kmh: number | null }[];
    const tick = () => {
      const canvases = [...document.querySelectorAll('canvas')] as HTMLCanvasElement[];
      const stage = document.querySelector('.stage');
      const curtain = document.querySelector('.curtain');
      const drive = (window as W).garageWorld as { carDrive?: () => { kmh: number } | null } | undefined;
      w.__frames.push({
        at: performance.now(),
        draws: canvases.map((canvas) => draws.get(canvas) ?? 0),
        visible: stage !== null && getComputedStyle(stage).visibility !== 'hidden',
        dark: curtain !== null && curtain.classList.contains('is-dark'),
        kmh: drive?.carDrive?.()?.kmh ?? null,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await openGarage(page);
  await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
  await driveOutButton(page).click();
  // A key pressed before the reveal does nothing.
  await page.keyboard.down('w');
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await page.keyboard.up('w');
  const frames = await page.evaluate(() => (window as W).__frames as { at: number; draws: number[]; visible: boolean; dark: boolean; kmh: number | null }[]);
  // The reveal: the first sample after the curtain's last dark one, and the drive's own canvas (the first, while the
  // garage's is still in the page behind it).
  const darkAt = frames.map((frame) => frame.dark);
  const liftedAt = frames.findIndex((frame, i) => i > 0 && !frame.dark && frames.slice(0, i).some((earlier) => earlier.dark));
  expect(liftedAt, 'the curtain lifted').toBeGreaterThan(0);
  const window_ = frames.slice(0, liftedAt);
  const shown = window_.map((frame, i) => ({ ...frame, rose: i > 0 && (frame.draws[0] ?? 0) > (window_[i - 1]!.draws[0] ?? 0) })).filter((frame) => frame.visible && frame.dark && frame.draws.length > 0);
  const covered = shown.filter((frame) => frame.rose);
  console.log('[c1fixA] draws under the curtain', JSON.stringify({ liftedAt, samples: frames.length, covered: covered.length, visibleAndDark: shown.length, sample: covered.slice(0, 3), darkRun: darkAt.indexOf(true) }));
  // The world really drew while it was visible under the black curtain — on nearly every frame of it, not on the one or
  // two a stopped frame loop has left in flight when it is paused.
  expect(covered.length, 'the drive drew under the black curtain, before the lift').toBeGreaterThan(0);
  expect(covered.length / Math.max(1, shown.length), 'the drive kept drawing under the curtain').toBeGreaterThan(0.5);
  // The keys pressed before the reveal moved nothing: the car had not begun to roll before the curtain lifted.
  const moved = frames.slice(0, liftedAt).filter((frame) => (frame.kmh ?? 0) > 0.5);
  console.log('[c1fixA] pre-reveal speeds', JSON.stringify(frames.slice(Math.max(0, liftedAt - 6), liftedAt + 4).map((frame) => frame.kmh)));
  expect(moved.map((frame) => frame.kmh), 'no pre-reveal frame had the car moving').toEqual([]);
});

test('the traffic casts one ground ray per placed vehicle, and none for the rest (C1 fix 8)', async ({ page }) => {
  test.setTimeout(300_000);
  // Low quality caps the traffic at Medium's 40: enough for far vehicles to be drawn without a body.
  await qaDrive(page, '?qa&drive&quality=low&traffic=medium');
  await expect.poll(() => page.evaluate(() => (window as W).garageTraffic.count()), { timeout: 60_000 }).toBeGreaterThanOrEqual(35);
  // Drive until some vehicles are near enough to have a body.
  await page.keyboard.down('w');
  await expect.poll(() => page.evaluate(() => (window as W).garageTraffic.rays().placed as number), { timeout: 90_000 }).toBeGreaterThan(0);
  await page.keyboard.up('w');
  // Only the vehicles near the car have a body; the rest are drawn on the ground at y = 0 and need no ray at all.
  const samples = await page.evaluate(async () => {
    const w = window as W;
    const read = () => ({ ...(w.garageTraffic.rays() as { cast: number; placed: number }), count: w.garageTraffic.count() as number });
    const found: { cast: number; placed: number; count: number }[] = [];
    for (let i = 0; i < 6; i++) {
      found.push(read());
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    }
    return found;
  });
  console.log('[c1fixA] ground rays', JSON.stringify(samples));
  for (const sample of samples) {
    expect(sample.cast, 'one ray a placed vehicle, no more').toBe(sample.placed);
    expect(sample.cast, 'unplaced vehicles cost no ray').toBeLessThan(sample.count);
  }
  expect(Math.max(...samples.map((sample) => sample.cast))).toBeGreaterThan(0);
  // Off: no traffic drawn and no ray cast, so the counters of the last drawn frame are zero, not the trip before's (C1 fix 7).
  const settings = page.getByRole('region', { name: 'Settings' });
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
  await settings.getByRole('group', { name: 'Traffic' }).getByRole('button', { name: 'Off', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as W).garageTraffic.state()), { timeout: 30_000 }).toBe('off');
  await expect.poll(() => page.evaluate(() => (window as W).garageTraffic.count()), { timeout: 30_000 }).toBe(0);
  await expect.poll(() => page.evaluate(() => (window as W).garageTraffic.rays() as { cast: number; placed: number }), { timeout: 30_000 }).toEqual({ cast: 0, placed: 0 });
});

test('a garage context lost after the drive canvas is gone, before the garage has drawn, is replaced (C1 fix 2, round 2)', async ({ page }) => {
  test.setTimeout(480_000);
  await openGarage(page);
  await expect.poll(() => middleVariance(page)).toBeGreaterThan(100);
  await driveOutButton(page).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  await garageButton(page).click();
  // The way back: the curtain comes down, and after the fade the drive's canvas goes and `arrived` is false, so the
  // garage's canvas is the only one in the page. Lose its context in that same frame — after the drive's canvas is gone
  // and before the garage has drawn again — which is the window the old latch (read only while `back`) never covered.
  const lost = await page.evaluate(
    () =>
      new Promise<{ canvases: number; dark: boolean }>((resolve) => {
        const check = () => {
          const canvases = [...document.querySelectorAll('canvas[data-engine]')] as HTMLCanvasElement[];
          if (canvases.length === 1) {
            const dark = document.querySelector('.curtain')?.classList.contains('is-dark') ?? false;
            canvases[0]!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
            resolve({ canvases: canvases.length, dark });
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
  );
  console.log('[c1fixA2] context lost on the way back', JSON.stringify(lost));
  expect(lost.canvases, 'the drive canvas was gone: the garage’s was alone').toBe(1);
  // The curtain lifts over a drawn garage, not a black one: the canvas was replaced with a fresh context under it.
  await expect(page.locator('.curtain')).not.toHaveClass(/is-dark/, { timeout: 30_000 });
  await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
  // And another trip works on the replacement.
  await driveOutButton(page).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await garageButton(page).click();
  await expect(page.locator('.curtain')).not.toHaveClass(/is-dark/, { timeout: 30_000 });
  await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
});

test('a pad bumper pressed behind the curtain shifts nothing at the reveal (C1 fix 5, round 2)', async ({ page }) => {
  test.setTimeout(300_000);
  // A gamepad in the page, its right bumper under the test's control.
  await page.addInitScript(() => {
    const w = window as W;
    w.__bumper = false;
    const buttons = Array.from({ length: 16 }, (_, i) => ({
      get value() {
        return 0;
      },
      get pressed() {
        return i === 5 ? w.__bumper === true : false;
      },
    }));
    const pad = { axes: [0, 0, 0, 0], buttons, connected: true, id: 'qa pad', index: 0, mapping: 'standard', timestamp: 0 };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  });
  await openGarage(page);
  // Pressed before the click and held: every frame the world runs behind the garage's curtain sees the bumper down, which
  // is what would queue a shift pulse for the first live step.
  await page.evaluate(() => ((window as W).__bumper = true));
  const shift = () => page.evaluate(() => (window as W).garageWorld.shifts() as number);
  await driveOutButton(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  // Released after the reveal, and the world drives a moment: the gearbox was never given a pulse.
  await page.evaluate(() => ((window as W).__bumper = false));
  await page.waitForTimeout(500);
  expect(await shift(), 'nothing pressed behind the curtain shifted the gearbox').toBe(0);
  // The pad really does reach the gearbox once the world is live: one press, one pulse.
  await page.evaluate(() => ((window as W).__bumper = true));
  await page.waitForTimeout(200);
  await page.evaluate(() => ((window as W).__bumper = false));
  await expect.poll(shift, { timeout: 10_000 }).toBe(1);
});
