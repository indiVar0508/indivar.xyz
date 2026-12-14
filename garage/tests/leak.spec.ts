import { expect, test } from '@playwright/test';

type W = Window & Record<string, any>;

// Closed renderers must go. Chromium runs with --expose-gc here; an init script wraps getContext and keeps only
// WeakRefs to the contexts, tagged by whether their canvas was the world's (first in the DOM) or the garage's.
test.use({ launchOptions: { args: ['--use-angle=gl', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'] } });

test('no closed world keeps its WebGL context after three trips', async ({ page }) => {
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
  let live = { world: 99, garage: 99, total: 0 };
  for (let round = 0; round < 8 && live.world > 0; round++) {
    await page.waitForTimeout(1_000);
    live = await page.evaluate(async () => {
      for (let k = 0; k < 3; k++) {
        (window as W).gc();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const refs = (window as W).__contexts as { ref: WeakRef<object>; world?: boolean }[];
      const alive = refs.filter((r) => r.ref.deref());
      return { world: alive.filter((r) => r.world).length, garage: alive.filter((r) => !r.world).length, total: refs.length };
    });
  }
  console.log('[leak] live contexts after 3 trips + gc', JSON.stringify(live));
  // The world's context of the trip still open would count, but all three are closed: none may be alive.
  expect(live.world).toBe(0);
});
