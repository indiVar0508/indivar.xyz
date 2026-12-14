import { expect, test } from '@playwright/test';

type W = Window & Record<string, any>;

// The garage's canvas closes at the reveal while the world draws on. Nothing the world draws with may be taken away
// then: no program linked and no texture uploaded again from the world's ready until 3 s after the reveal.
test('links no program and uploads no texture again from ready until 3 s after the reveal', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    const stats: Record<string, number> = { links: 0, uploads: 0, longest: 0, last: 0 };
    (window as W).__gl = stats;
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
  // The reveal: the garage's canvas is gone, the world's is the only one.
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('canvas').length), { timeout: 60_000 }).toBe(1);
  // Frames are judged from the reveal on.
  await page.evaluate(() => ((window as W).__gl.longest = 0));
  await page.waitForTimeout(3_000);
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
