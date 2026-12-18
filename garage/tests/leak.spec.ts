import { expect, test } from '@playwright/test';

type W = Window & Record<string, any>;

// Closed renderers must go, and the open one must not pile up. Chromium runs with --expose-gc here; an init script
// wraps getContext and keeps only WeakRefs to the contexts, tagged by whether their canvas was the world's (first in
// the DOM while driving) or the garage's. L3 keeps the garage's canvas alive across a drive and stops it; one, not one
// a trip.
test.use({ launchOptions: { args: ['--use-angle=gl', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'] } });

test('no closed world keeps its WebGL context after three trips, and the garage keeps one, not one a trip', async ({ page }) => {
  test.setTimeout(420_000);
  await page.addInitScript(() => {
    const refs: { ref: WeakRef<object>; canvas: WeakRef<HTMLCanvasElement> }[] = [];
    (window as W).__contexts = refs;
    const wrap = (proto: any) => {
      const original = proto.getContext;
      proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        const context = original.call(this, type, ...rest);
        if (context && /webgl/.test(type) && !refs.some((r) => r.ref.deref() === context)) refs.push({ ref: new WeakRef(context), canvas: new WeakRef(this) });
        return context;
      };
    };
    wrap(HTMLCanvasElement.prototype);
  });
  await page.goto('./?qa&quality=low');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  // The garage's canvas, which L3 keeps: it must be the same element after three trips.
  const garageCanvas = await page.evaluateHandle(() => document.querySelector('canvas'));
  // Which context belongs to the world is known while it is open: its canvas comes first in the DOM.
  const worldIds = new Set<number>();
  for (let trip = 1; trip <= 3; trip++) {
    await page.getByRole('button', { name: 'Drive out', exact: true }).click();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 150_000 });
    await page.evaluate(() => {
      const first = document.querySelector('canvas');
      const refs = (window as W).__contexts as { ref: WeakRef<object>; canvas: WeakRef<HTMLCanvasElement> }[];
      refs.forEach((r) => {
        if (r.canvas.deref() === first) (r as any).world = true;
      });
    });
    await page.waitForTimeout(2_000);
    await page.getByRole('button', { name: 'Garage', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Drive out', exact: true })).toBeEnabled({ timeout: 90_000 });
    await expect(page.locator('.drive-dash')).toHaveCount(0);
  }
  void worldIds;
  // Let the collector see them: a few rounds, as WebGL contexts are freed late.
  let live = { world: 99, garage: 99, alive: 0, made: 0 };
  for (let round = 0; round < 8 && live.world > 0; round++) {
    await page.waitForTimeout(1_000);
    live = await page.evaluate(async () => {
      for (let k = 0; k < 3; k++) {
        (window as W).gc();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const refs = (window as W).__contexts as { ref: WeakRef<object>; world?: boolean }[];
      const alive = refs.filter((r) => r.ref.deref());
      // One WebGL context the page makes at start and lets go (three's capability probe) is not a renderer.
      const garage = alive.filter((r) => !r.world).length;
      return { world: alive.filter((r) => r.world).length, garage, alive: alive.length, made: refs.length };
    });
  }
  console.log('[leak] live contexts after 3 trips + gc', JSON.stringify(live));
  // The world's context of the trip still open would count, but all three are closed: none may be alive.
  expect(live.world).toBe(0);
  // The garage's canvas is kept across a drive (L3) and reused on the way back: one live context for it, and the page
  // holds no more than the garage's and the open world's.
  expect(live.garage).toBe(1);
  expect(live.alive).toBeLessThanOrEqual(2);
  // The same canvas element, not one a trip.
  expect(await garageCanvas.evaluate((canvas: HTMLCanvasElement) => canvas.isConnected)).toBe(true);
});
