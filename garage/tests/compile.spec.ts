// L2's compile gate (plan M3 C1, tightened in L2b): once the world is ready, streamed tiles attach with the materials
// CompileWorld already compiled, so a tile's first draw links no program and uploads no texture. The test counts real
// `linkProgram` and texture-upload calls on the world's context (the same hook reveal.spec.ts uses), not the renderer's
// program total, and watches three tiles actually attach while the car is driving: it must have moved at least 40 m.
// It also pins the two failure paths of the round: a world closed mid-compile or just before ready must not publish
// readiness for the world that opened next, and the garage's car must still draw after a drive (the twin textures'
// bug corrupted the garage's texture sources).
import { expect, test, type Page } from '@playwright/test';

type W = Window & Record<string, any>;

const HOOK = () => {
  const stats: { links: number; uploads: number; last: number; longest: number; frames: number } = { links: 0, uploads: 0, last: 0, longest: 0, frames: 0 };
  (window as W).__gl = stats;
  const prototype = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const uploads = ['texImage2D', 'compressedTexImage2D', 'texStorage2D', 'texStorage3D'] as const;
  for (const name of uploads) {
    const original = prototype[name]!;
    prototype[name] = function (this: unknown, ...args: unknown[]) {
      stats.uploads++;
      return original.apply(this, args);
    };
  }
  const original = prototype.linkProgram!;
  prototype.linkProgram = function (this: unknown, ...args: unknown[]) {
    stats.links++;
    return original.apply(this, args);
  };
  const tick = (now: number) => {
    stats.frames++;
    if (stats.last) stats.longest = Math.max(stats.longest, now - stats.last);
    stats.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const links = (page: Page) => page.evaluate(() => (window as W).__gl.links as number);
const uploads = (page: Page) => page.evaluate(() => (window as W).__gl.uploads as number);

/** Waits `frames` real animation frames in the page. */
const frames = (page: Page, count: number) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    count,
  );

/** The garage's car is drawn in the middle of the canvas: luma variance there, near zero if nothing is drawn. */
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

test('attaching streamed tiles while driving links nothing, uploads nothing, and leaves the car moving', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(HOOK);
  await page.goto('./?qa&drive&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  // The first frame is drawn. Ten more frames are its production first use: no program may link and no texture may
  // upload after the gate. This is the "zero links across the first real draw" assertion.
  const atReady = { links: await links(page), uploads: await uploads(page) };
  await frames(page, 10);
  const afterFirstUse = { links: await links(page), uploads: await uploads(page) };
  expect(afterFirstUse.links, 'the first ten frames linked no program').toBe(atReady.links);
  expect(afterFirstUse.uploads, 'the first ten frames uploaded no texture').toBe(atReady.uploads);
  const before = await page.evaluate(() => ({
    links: (window as W).__gl.links,
    programs: (window as W).garageWorld.programs(),
    attached: (window as W).garageArea.attachedTiles(),
    calls: (window as W).garageWorld.render().calls,
    uploads: (window as W).__gl.uploads,
    start: (window as W).garageWorld.carPosition() as [number, number, number],
  }));
  expect(before.programs).toBeGreaterThan(0);
  expect(before.calls).toBeGreaterThan(0);
  await page.evaluate((need) => ((window as W).__need = need), before.attached + 3);
  // Drive along Marine Drive: tiles come in as the car goes, each first draw using a program already made.
  await page.keyboard.down('w');
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const w = window as W;
          const at = w.garageWorld.carPosition() as [number, number, number];
          const from = w.__start ?? (w.__start = at);
          const state = {
            moved: Math.hypot(at[0] - from[0], at[2] - from[2]),
            attached: w.garageArea.attachedTiles(),
            calls: w.garageWorld.render().calls,
            triangles: w.garageWorld.render().triangles,
          };
          return state.moved >= 40 && state.attached >= (window as W).__need && state.calls > 0 && state.triangles > 0;
        }),
      { timeout: 120_000, message: 'the car drives at least 40 m while three tiles attach (and they are drawn)' },
    )
    .toBe(true);
  await page.keyboard.up('w');
  // Five more seconds of driving: the streamed tiles are drawn by then, and nothing new may link or upload.
  await page.waitForTimeout(5_000);
  const after = await page.evaluate(() => ({
    links: (window as W).__gl.links,
    uploads: (window as W).__gl.uploads,
    programs: (window as W).garageWorld.programs(),
    longest: (window as W).__gl.longest,
  }));
  console.log('[compile]', JSON.stringify({ before, after }));
  expect(after.links, 'three tile attaches linked nothing').toBe(before.links);
  expect(after.uploads, 'three tile attaches uploaded no texture').toBe(before.uploads);
  expect(after.programs, 'the program count held').toBe(before.programs);
});

/** Opens the garage (production path, `?qa` for the hooks), drives out and waits for the world. */
async function driveOut(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./?qa&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  return errors;
}

// Esc cancels the load (loading.spec.ts covers the button); it works while the garage's curtain is still over it.
const cancelLoading = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape');
  await expect(page.locator('.loading')).toHaveCount(0, { timeout: 60_000 });
};

/** Arms a page-side watcher that closes the drive in the one-frame window after the gate drains, before readiness. */
const ARM_JUST_BEFORE = () => {
  const w = window as W;
  w.__armJustBefore = () => (w.__armedJustBefore = true);
  const watch = () => {
    const qa = w.garagePrograms;
    if (w.__armedJustBefore && !w.__justBefore && qa && qa.gateEndAt() !== null && document.body.dataset.worldReady !== 'true') {
      w.__justBefore = true;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
};

test('closing the drive mid-compile and just before ready, then reopening, gives one ready world', async ({ page }) => {
  test.setTimeout(480_000);
  await page.addInitScript(ARM_JUST_BEFORE);
  const errors = await driveOut(page);
  // Mid-compile: the graphics stage has started (the scheduler has link work) and the gate has not drained.
  await expect(page.locator('.loading')).toBeVisible({ timeout: 120_000 });
  await page.waitForFunction(() => (window as W).garagePrograms?.links().length > 0, null, { timeout: 120_000 });
  await cancelLoading(page);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await expect(page.getByRole('button', { name: 'Drive out', exact: true })).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('.drive-dash')).toHaveCount(0);

  // A cold load again, and this time closed in the window between the gate draining and the first frame drawing: exactly
  // the queued first-frame callback that used to survive unmount. The watcher fires inside that window, not after it.
  await page.goto('./?qa&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  await page.evaluate(() => (window as W).__armJustBefore());
  await page.waitForFunction(() => (window as W).__justBefore === true, null, { timeout: 150_000 });
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 120_000 });
  await expect(page.locator('.drive-dash')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Drive out', exact: true })).toBeEnabled({ timeout: 60_000 });

  // Reopen: one world, one readiness, and the world actually draws.
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  expect(await page.evaluate(() => (window as W).garageWorld.programs())).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => (window as W).garageArea.attachedTiles()), { timeout: 30_000 }).toBeGreaterThan(0);
  // A stale callback would have set `worldReady` for the closed world; there is one stage drawing: the world's. (The
  // garage's canvas is kept, hidden and stopped, L3.) Both stages must be there, the world's first and visible, the
  // garage's second and hidden: a missing garage (or only the garage) is not this world.
  const stages = await page.evaluate(() =>
    [...document.querySelectorAll('canvas')].map((canvas) => ({ stage: canvas.closest('.stage') !== null, visible: getComputedStyle(canvas.closest('.stage') ?? canvas).visibility !== 'hidden' })),
  );
  expect(stages).toHaveLength(2);
  expect(stages.every((stage) => stage.stage)).toBe(true);
  expect(stages.map((stage) => stage.visible)).toEqual([true, false]);
  expect(errors).toEqual([]);
});

test("after a drive and back, the garage's car still renders: the twin textures did not touch its own", async ({ page }) => {
  test.setTimeout(480_000);
  const errors = await driveOut(page);
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  // The drive car has mounted and uploaded its own textures: go back and look at the garage's car.
  await page.getByRole('button', { name: 'Garage', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Drive out', exact: true })).toBeEnabled({ timeout: 120_000 });
  await expect(page.locator('.drive-dash')).toHaveCount(0);
  await expect.poll(() => middleVariance(page), { timeout: 30_000 }).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});
