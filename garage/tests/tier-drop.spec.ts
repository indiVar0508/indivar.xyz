import { expect, test } from '@playwright/test';

type W = Window & Record<string, any>;

// The garage's FrameMonitor judges frames until the world appears, and those frames are slow because the world is
// loading behind the door: the tier can drop while the world is open. It must not crash the world.
test('a quality drop while the world loads behind the door does not break the drive', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  await page.goto('./?qa&quality=high');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  // The door is up and the lights are being mounted: the world is open but not ready.
  await expect.poll(() => page.evaluate(() => (window as W).garageNight?.lights().count ?? 0), { timeout: 60_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.body.dataset.worldReady ?? null)).not.toBe('true');
  await page.evaluate(() => (window as W).garage.getState().setQuality('low'));
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
  await page.waitForTimeout(2_000);
  expect(await page.locator('body').innerText()).not.toContain('Couldn’t load Mumbai');
  expect(await page.evaluate(() => (window as W).garage.getState().driveError)).toBeNull();
  expect(errors).toEqual([]);
});
