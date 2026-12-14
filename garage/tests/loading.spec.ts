import { expect, test, type Page } from '@playwright/test';

// The loading screen (L2) out of the garage's door: a map of Marine Drive while the city comes in behind the open door,
// gone once the world has drawn. The radio is opened too, since the overlay must leave its dock uncovered; YouTube's
// IFrame API is stood in for, as radio.spec.ts does, so no player is fetched and nothing plays.
const FAKE_IFRAME_API = `
window.YT = { Player: function (element, options) {
  const frame = document.createElement('iframe');
  frame.title = 'YouTube video player';
  frame.dataset.videoId = options.videoId;
  element.replaceWith(frame);
  const later = (fn) => setTimeout(fn, 20);
  const api = {
    playVideo() { later(() => options.events.onStateChange({ data: 1 })); },
    pauseVideo() { options.events.onStateChange({ data: 2 }); },
    loadVideoById(id) { frame.dataset.videoId = id; later(() => options.events.onStateChange({ data: 1 })); },
    destroy() { frame.remove(); },
  };
  window.fakePlayers = (window.fakePlayers || []).concat([{ api, options }]);
  later(() => options.events.onReady({ target: api }));
} };
window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
`;

async function openGarage(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_IFRAME_API }));
  await page.goto('./?qa&quality=low');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.loader')).toHaveCount(0);
  return errors;
}

/** Answers every tile request `ms` late, then lets it through: the city comes in while the door is up. */
async function slowTiles(page: Page, ms: number): Promise<void> {
  await page.route('**/world/mumbai/tiles/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => undefined);
  });
}

const driveOutButton = (page: Page) => page.getByRole('button', { name: 'Drive out', exact: true });
const overlay = (page: Page) => page.locator('.loading');
/** The Queen's Necklace's kind 0 lamps in the area: one dot each. */
const NECKLACE = 130;

test('shows Marine Drive loading while the city comes in behind the open door, and hides once the world has drawn', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await openGarage(page);
  await slowTiles(page, 4_000);
  await driveOutButton(page).click();
  // The door is up (2 s) and the world is still fetching tiles, so the overlay is up.
  await expect(overlay(page)).toBeVisible({ timeout: 30_000 });
  await expect(overlay(page)).toContainText('Marine Drive');
  await expect(overlay(page).locator('[role="status"]')).toHaveCount(1);
  await expect(overlay(page).locator('.loading-dot')).toHaveCount(NECKLACE);
  // Drawn: the world takes the picture, and the overlay goes.
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.locator('.drive-dash')).toBeVisible();
  expect(errors).toEqual([]);
});

test('cancels from the overlay, by its button and by Esc, back to the garage', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await openGarage(page);
  await slowTiles(page, 4_000);
  for (const how of ['button', 'Escape'] as const) {
    await driveOutButton(page).click();
    await expect(overlay(page)).toBeVisible({ timeout: 30_000 });
    if (how === 'button') await overlay(page).getByRole('button', { name: 'Cancel' }).click();
    else await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
    // Back in the garage: its canvas only, and Drive out there to press again.
    await expect(page.locator('canvas')).toHaveCount(1);
    await expect(driveOutButton(page)).toBeEnabled({ timeout: 60_000 });
    await expect(page.locator('.drive-dash')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('keeps the radio dock uncovered while the overlay shows', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await openGarage(page);
  await page.getByRole('button', { name: 'Most Wanted radio' }).click();
  await expect(page.locator('.radio')).toBeVisible();
  await slowTiles(page, 4_000);
  await driveOutButton(page).click();
  await expect(overlay(page)).toBeVisible({ timeout: 30_000 });
  // Nothing of the overlay is over the dock: the middle of the radio is the radio (its player's iframe, or its head).
  expect(
    await page.locator('.radio').evaluate((radio) => {
      const box = radio.getBoundingClientRect();
      const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return at !== null && radio.contains(at);
    }),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('keeps the overlay up, under the curtain, until the drive is black: no flash of the garage', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await openGarage(page);
  // One observer, before Drive out: records arrive in mutation order, so walking them in order says whether the curtain
  // was black at the record that took the overlay away.
  await page.evaluate(() => {
    const state = { dark: !!document.querySelector('.curtain')?.classList.contains('is-dark'), atRemoval: null as boolean | null };
    (window as unknown as { curtainAtOverlayRemoval: typeof state }).curtainAtOverlayRemoval = state;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') state.dark = (record.target as Element).classList.contains('is-dark');
        else {
          for (const node of record.removedNodes) {
            if (node instanceof Element && (node.matches('.loading') || node.querySelector('.loading') !== null)) state.atRemoval = state.dark;
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await slowTiles(page, 4_000);
  await driveOutButton(page).click();
  await expect(overlay(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
  await expect(overlay(page)).toHaveCount(0);
  const atRemoval = await page.evaluate(() => (window as unknown as { curtainAtOverlayRemoval: { atRemoval: boolean | null } }).curtainAtOverlayRemoval.atRemoval);
  expect(atRemoval).toBe(true);
  expect(errors).toEqual([]);
});
