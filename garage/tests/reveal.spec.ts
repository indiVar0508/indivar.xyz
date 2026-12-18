import { expect, test } from '@playwright/test';

type W = Window & Record<string, any>;

// The garage's canvas is kept at the reveal, hidden and not drawing (L3), while the world draws on. Nothing the world
// draws with may be taken away then: no program linked and no texture uploaded again from the world's ready until 3 s
// after the reveal.
test('keeps the garage canvas hidden and not drawing, and links no program and uploads no texture again, from ready until 3 s after the reveal', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    const stats: Record<string, number> = { links: 0, uploads: 0, longest: 0, last: 0 };
    (window as W).__gl = stats;
    // Each canvas's WebGL contexts, and how many times each canvas has been drawn since: a hidden, stopped canvas is not.
    const refs: { ref: WeakRef<object>; canvas: WeakRef<HTMLCanvasElement> }[] = [];
    (window as W).__contexts = refs;
    const draws = new WeakMap<object, number>();
    (window as W).__draws = () =>
      [...document.querySelectorAll('canvas')].map((canvas) => ({
        hidden: getComputedStyle(canvas.closest('.stage') ?? canvas).visibility === 'hidden',
        draws: draws.get(canvas) ?? 0,
      }));
    const proto = HTMLCanvasElement.prototype as any;
    const getContext = proto.getContext;
    proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      const context = getContext.call(this, type, ...rest);
      if (context && /webgl/.test(type) && !refs.some((r) => r.ref.deref() === context)) refs.push({ ref: new WeakRef(context), canvas: new WeakRef(this) });
      return context;
    };
    const gl2 = WebGL2RenderingContext.prototype as any;
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const draw = gl2[name];
      if (!draw) continue;
      gl2[name] = function (this: WebGL2RenderingContext, ...args: unknown[]) {
        draws.set(this.canvas, (draws.get(this.canvas) ?? 0) + 1);
        return draw.apply(this, args);
      };
    }
    for (const [name, key] of [['linkProgram', 'links'], ['texImage2D', 'uploads'], ['texStorage2D', 'uploads'], ['compressedTexImage2D', 'uploads'], ['bufferData', 'uploads']] as const) {
      const original = (WebGL2RenderingContext.prototype as any)[name];
      (WebGL2RenderingContext.prototype as any)[name] = function (this: unknown, ...args: unknown[]) {
        (stats as any)[key]++;
        stats[name] = (stats[name] ?? 0) + 1;
        return original.apply(this, args);
      };
    }
    const tick = (now: number) => {
      if ((window as W).__watch && stats.last) stats.longest = Math.max(stats.longest, now - stats.last);
      stats.last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto('./?qa&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  const click = await page.evaluate(() => ({ ...(window as W).__gl }));
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  const ready = await page.evaluate(() => {
    (window as W).__watch = true;
    (window as W).__gl.longest = 0;
    return { ...(window as W).__gl };
  });
  // The reveal: one visible rendering canvas, and the garage's kept but hidden (L3). No new context either: the page
  // makes the two it made at the start (the garage's and the world's) and no more.
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll('canvas')].map((canvas) => getComputedStyle(canvas.closest('.stage') ?? canvas).visibility)), { timeout: 60_000 })
    .toEqual(['visible', 'hidden']);
  expect(await page.evaluate(() => (window as W).__contexts.filter((r: { ref: WeakRef<object> }) => r.ref.deref()).length)).toBe(2);
  // A second after the reveal, so that the frame that was in flight is not counted, the garage's canvas draws nothing
  // for 2.5 s: it is kept, and stopped. The world's draws on.
  await page.waitForTimeout(1_000);
  const before = await page.evaluate(() => (window as W).__draws());
  await page.evaluate(() => ((window as W).__gl.longest = 0));
  await page.waitForTimeout(2_500);
  const canvases = await page.evaluate(() => (window as W).__draws());
  expect(canvases[1].hidden).toBe(true);
  expect(canvases[1].draws).toBe(before[1].draws);
  expect(canvases[0].draws).toBeGreaterThan(before[0].draws);
  const after = await page.evaluate(() => ({ ...(window as W).__gl }));
  console.log('[reveal]', JSON.stringify({ click, ready, after }));
  expect(after.links - ready.links).toBe(0);
  // (bufferData is not counted: the streamed tiles and the instanced lamps write theirs all the time.)
  // A texture or two of the world's own can still arrive (the phone shows one); the car's 18 must not.
  for (const name of ['texImage2D', 'texStorage2D', 'compressedTexImage2D']) expect((after[name] ?? 0) - (ready[name] ?? 0), name).toBeLessThan(5);
  // The world uploads its own textures once, and the car's 18 are not uploaded to it a second time because the garage's
  // canvas let go of them (20 were made from the click to here with the car's copies of its own; 38 without).
  expect((after.texStorage2D ?? 0) - (click.texStorage2D ?? 0)).toBeLessThan(30);
});
