// What traffic costs a desktop frame (plan M2 T2): the mean frame over 5 s with Traffic Off against High, in the frame-time
// project (alone, once the others are done: anything beside it slows the frame).
import { expect, test, type Page } from '@playwright/test';

const meanFrame = (page: Page) =>
  page.evaluate(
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

async function choose(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible();
  await page.getByRole('region', { name: 'Settings' }).getByRole('group', { name: 'Traffic' }).getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
}

test('High traffic costs a frame at most 1 ms over Off', async ({ page }, testInfo) => {
  await page.goto('./?qa&drive&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  await page.waitForTimeout(3000);
  // Off, High, Off, High: the machine's load drifts, so each setting is measured three times, interleaved.
  const offs: number[] = [];
  const highs: number[] = [];
  for (let round = 0; round < 3; round++) {
    if (round > 0) await choose(page, 'Off');
    await page.waitForTimeout(1000);
    offs.push(await meanFrame(page));
    await choose(page, 'High');
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { garageTraffic: { count(): number } }).garageTraffic.count()), { timeout: 60_000 })
      .toBeGreaterThanOrEqual(60);
    await page.waitForTimeout(2000);
    highs.push(await meanFrame(page));
  }
  const [off, high] = [offs, highs].map((list) => list.reduce((a, b) => a + b, 0) / list.length) as [number, number];
  testInfo.annotations.push({ type: 'frame time', description: `Off ${off.toFixed(2)} ms, High ${high.toFixed(2)} ms` });
  console.log(`FRAME Off ${off.toFixed(2)} ms, High ${high.toFixed(2)} ms`);
  expect(high - off).toBeLessThan(1);
});
