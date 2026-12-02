import { expect, test, type Page } from '@playwright/test';

type WorldQa = { garageWorld: { bodies(): number; carPosition(): [number, number, number] | null } };

async function open(page: Page, query = '?qa&drive&quality=low'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  return errors;
}

const bodies = (page: Page) => page.evaluate(() => (window as unknown as WorldQa).garageWorld.bodies());
const height = (page: Page) => page.evaluate(() => (window as unknown as WorldQa).garageWorld.carPosition()?.[1] ?? null);

test('opens the drive world on its own canvas, with physics stepping', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('canvas')).toHaveCount(1);
  expect(await bodies(page)).toBeGreaterThanOrEqual(1);
  // The spike's box is dropped from above 1 m: it falls, then rests on the ground (its centre half a metre up).
  await expect.poll(() => height(page), { timeout: 2_000 }).toBeLessThan(1);
  await expect.poll(() => height(page), { timeout: 2_000 }).toBeCloseTo(0.5, 1);
  expect(errors).toEqual([]);
});
