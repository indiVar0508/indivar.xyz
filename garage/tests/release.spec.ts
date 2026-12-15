import { expect, test } from '@playwright/test';

type W = Window & Record<string, any>;

// The release (plan M3 L3): the garage's canvas is kept, hidden and stopped, when the drive is revealed — not unmounted
// in the frame that draws the world, which is what stalls it (R3F's forceContextLoss on unmount). A rAF observer,
// installed before the click, says the reveal made no frame gap over 150 ms of its own.
test('reveals the drive with no frame gap, leaving the garage canvas hidden and stopped', async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    const w = window as unknown as W;
    const gaps: [number, number][] = [];
    w.__gaps = gaps;
    let last = 0;
    const tick = (now: number) => {
      if (last) gaps.push([now, now - last]);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // The garage's canvas draws and the world's, counted per call (cheap: no map on every draw), and every WebGL context
    // made, kept weakly.
    w.__garageDraws = 0;
    w.__worldDraws = 0;
    w.__draws = () => ({ garage: w.__garageDraws, world: w.__worldDraws });
    const refs: { ref: WeakRef<object> }[] = [];
    w.__contexts = refs;
    const proto = HTMLCanvasElement.prototype as any;
    const getContext = proto.getContext;
    proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      const context = getContext.call(this, type, ...rest);
      if (context && /webgl/.test(type) && !refs.some((r) => r.ref.deref() === context)) refs.push({ ref: new WeakRef(context) });
      return context;
    };
    const gl2 = WebGL2RenderingContext.prototype as any;
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const draw = gl2[name];
      if (!draw) continue;
      gl2[name] = function (this: WebGL2RenderingContext, ...args: unknown[]) {
        if (this.canvas === w.__garage) w.__garageDraws++;
        else w.__worldDraws++;
        return draw.apply(this, args);
      };
    }
  });
  // The production path: `?qa` turns on the synchronous shader diagnostics and the preserved drawing buffer, which cost
  // frames of their own; the marks, the HUD and the canvases this test reads are in production too. Traffic is off, as
  // the world waits for its first snapshot before it is ready (a few seconds of its own).
  await page.goto('./?quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  // The garage's canvas, before the drive is there to add the world's.
  const garage = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    (window as unknown as W).__garage = canvas;
    return true;
  });
  expect(garage).toBe(true);
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('drive:reveal', 'mark').length), { timeout: 60_000 }).toBe(1);
  const reveal = await page.evaluate(() => performance.getEntriesByName('drive:reveal', 'mark')[0]!.startTime);
  const before = await page.evaluate(() => {
    const w = window as unknown as W;
    return { draws: w.__draws(), contexts: w.__contexts.filter((r: { ref: WeakRef<object> }) => r.ref.deref()).length };
  });
  await page.waitForTimeout(2_500);
  const after = await page.evaluate(() => {
    const w = window as unknown as W;
    return {
      draws: w.__draws(),
      gaps: w.__gaps as [number, number][],
      canvases: [...document.querySelectorAll('canvas')].map((canvas) => ({
        garage: canvas === w.__garage,
        visibility: getComputedStyle(canvas.closest('.stage') ?? canvas).visibility,
      })),
      contexts: w.__contexts.filter((r: { ref: WeakRef<object> }) => r.ref.deref()).length,
    };
  });
  // The reveal → +2 s: no gap over 150 ms of its own. A gap that began before the reveal is not the release's: it is the
  // world's first frame (its texture uploads, L2's), which the reveal waits for. What the release must not do is start
  // one, and the frame after the reveal must come within the same 150 ms.
  const startedAfter = after.gaps.filter(([end, ms]) => end - ms >= reveal && end <= reveal + 2_000);
  const nextFrame = Math.min(...after.gaps.filter(([end]) => end >= reveal).map(([end]) => end));
  console.log(
    '[release] worst gap starting after the reveal',
    Math.max(0, ...startedAfter.map(([, ms]) => Math.round(ms))),
    'ms · the next frame after the reveal',
    Math.round(nextFrame - reveal),
    'ms · all',
    JSON.stringify(after.gaps.filter(([end, ms]) => end - ms >= reveal - 500 && end <= reveal + 2_000).map(([end, ms]) => `${Math.round(ms)}@${Math.round(end - ms - reveal)}`)),
  );
  expect(Math.max(0, ...startedAfter.map(([, ms]) => Math.round(ms)))).toBeLessThanOrEqual(150);
  expect(nextFrame - reveal).toBeLessThanOrEqual(150);
  // One visible rendering canvas; the garage's is kept, hidden, and draws nothing in the second and after.
  expect(after.canvases).toHaveLength(2);
  expect(after.canvases.find((canvas) => canvas.garage)!.visibility).toBe('hidden');
  expect(after.canvases.filter((canvas) => !canvas.garage).map((canvas) => canvas.visibility)).toEqual(['visible']);
  expect(after.draws.garage).toBe(before.draws.garage);
  expect(after.draws.world).toBeGreaterThan(before.draws.world);
  // One context for the garage and one for the world: the reveal made none and closed none.
  expect(after.contexts).toBe(2);
});
