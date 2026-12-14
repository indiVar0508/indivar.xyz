// What the night costs a desktop frame (plan M2 N2). Its own Playwright project, run after the others have finished:
// anything running beside it slows the frame down whatever the world costs.
import { expect, test } from '@playwright/test';

// A frame's time is a property of the machine and its load as much as of the world, so the budget is against a baseline
// measured on the same machine in the same conditions: the mean frame (ms) the start took before N2, from
// `GARAGE_FRAME_BASELINE_MS=<ms> npx playwright test` (measure it by running this against the build of the commit before).
// Without it the test is skipped.
test('costs no more than 15% on a desktop frame over the 5 s from the start', async ({ page }, testInfo) => {
  test.skip(!process.env.GARAGE_FRAME_BASELINE_MS, 'set GARAGE_FRAME_BASELINE_MS to the frame time (ms) of the build before N2, measured here');
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  await page.waitForTimeout(3000);
  const mean = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const times: number[] = [];
        let last = performance.now();
        const end = last + 5000;
        const frame = (now: number) => {
          times.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(frame);
          else resolve(times.slice(1).reduce((a, b) => a + b, 0) / (times.length - 1));
        };
        requestAnimationFrame(frame);
      }),
  );
  const before = Number(process.env.GARAGE_FRAME_BASELINE_MS);
  testInfo.annotations.push({ type: 'frame time', description: `${mean.toFixed(1)} ms (was ${before} ms)` });
  expect(mean).toBeLessThan(before * 1.15);
});
