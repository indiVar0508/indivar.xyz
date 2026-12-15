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

/**
 * Anything a test needs in place before the page's own code runs: a route that holds a download, a recorder. The tile
 * routes have to be installed before the navigation, not after it, or the prefetch on the pointer starts them through.
 */
async function openGarage(page: Page, setup?: () => Promise<unknown>): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_IFRAME_API }));
  if (setup) await setup();
  await page.goto('./?qa&quality=low');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.loader')).toHaveCount(0);
  return errors;
}

/**
 * Answers every tile request `ms` late, then lets it through: the city comes in while the door is up. Installed from
 * `openGarage`'s setup, before the navigation: the idle prefetch (L3) asks for the near tiles about 2 s after the
 * garage is ready, so a route installed after `goto` would miss them.
 */
async function slowTiles(page: Page, ms: number): Promise<void> {
  await page.route('**/world/mumbai/tiles/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => undefined);
  });
}

/**
 * Records the drive's loading, in the page and before its own code: the store's stage label at each change (L1's
 * reducer says what is waited for, the loading screen and the small indicator both read it), and when the click and the
 * small indicator happened. `?qa` exposes the store as `window.garage` (main.tsx).
 */
function recordLoading(): void {
  const w = window as unknown as Record<string, any>;
  const said: string[] = [];
  const at: { click: number | null; ticker: number | null } = { click: null, ticker: null };
  Object.assign(w, { __loadSaid: said, __loadAt: at });
  document.addEventListener(
    'click',
    (event) => {
      if (at.click === null && (event.target as Element | null)?.closest?.('button.engine-drive')) at.click = performance.now();
    },
    true,
  );
  const watch = () => {
    if (at.ticker === null && document.querySelector('.load-ticker')) at.ticker = performance.now();
    const garage = w.garage;
    if (garage && !w.__watching) {
      w.__watching = true;
      const push = (state: { loadProgress: { label: string } }) => {
        const label = state.loadProgress.label;
        if (said[said.length - 1] !== label) said.push(label);
      };
      push(garage.getState());
      garage.subscribe(push);
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
}

const driveOutButton = (page: Page) => page.getByRole('button', { name: 'Drive out', exact: true });
const overlay = (page: Page) => page.locator('.loading');
/** The drive world's own chunk: the built JS under /assets/ whose name starts with `world-`. */
const WORLD_CHUNK = /\/assets\/world-[^/]*\.js(\?[^/]*)?$/;
/** The Queen's Necklace's kind 0 lamps in the area: one dot each. */
const NECKLACE = 130;

test('shows Marine Drive loading while the city comes in behind the open door, and hides once the world has drawn', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await openGarage(page, () => slowTiles(page, 4_000));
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
  const errors = await openGarage(page, () => slowTiles(page, 4_000));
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
  const errors = await openGarage(page, () => slowTiles(page, 4_000));
  await page.getByRole('button', { name: 'Most Wanted radio' }).click();
  await expect(page.locator('.radio')).toBeVisible();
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

test('goes back to the garage, not the page, when the world chunk fails after the door is up, and drives out on the next try', async ({ page }) => {
  test.setTimeout(300_000);
  // Held back until the door is up (2 s) and the loading screen is waiting on the same chunk: the idle prefetch (or a
  // hover over Drive out) asks for it first, so the request is already in flight. Installed before the navigation so
  // that the idle prefetch cannot get past it.
  let blocked = true;
  const errors = await openGarage(page, async () => {
    await page.route(WORLD_CHUNK, async (route) => {
      if (!blocked) return route.continue();
      await page.waitForTimeout(4_000);
      await route.abort('failed').catch(() => undefined);
    });
  });
  await page.getByRole('button', { name: 'Most Wanted radio' }).click();
  await expect(page.locator('.radio')).toBeVisible();
  await driveOutButton(page).click();
  // The world's own failure: the garage, its canvas and the radio, and not the page's error instead of them.
  await expect(page.getByText('Couldn’t load Mumbai')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Couldn’t load the garage')).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(1);
  await expect(page.locator('.radio')).toBeVisible();
  await expect(page.locator('.drive-dash')).toHaveCount(0);
  await expect(driveOutButton(page)).toBeEnabled({ timeout: 60_000 });
  expect(errors.filter((error) => !/drive world failed to open|The above error occurred|dynamically imported module|ERR_FAILED/.test(error))).toEqual([]);
  // The lazy imports are new, so the next Drive out gets the chunk.
  blocked = false;
  await page.unroute(WORLD_CHUNK);
  await driveOutButton(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
  await expect(page.locator('.drive-dash')).toBeVisible();
  expect(errors.filter((error) => !/drive world failed to open|The above error occurred|dynamically imported module|ERR_FAILED/.test(error))).toEqual([]);
});

test('keeps the overlay up, under the curtain, until the drive is black: no flash of the garage', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await openGarage(page, () => slowTiles(page, 4_000));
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
  await driveOutButton(page).click();
  await expect(overlay(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
  await expect(overlay(page)).toHaveCount(0);
  const atRemoval = await page.evaluate(() => (window as unknown as { curtainAtOverlayRemoval: { atRemoval: boolean | null } }).curtainAtOverlayRemoval.atRemoval);
  expect(atRemoval).toBe(true);
  expect(errors).toEqual([]);
});

test('answers at the click, then says what it waits for, stage by stage, moving on when the held tiles are let through', async ({ page }) => {
  test.setTimeout(300_000);
  // The near tiles are held from before the page loads until this test lets them through, so the waterfront is what the
  // drive waits for and the label can be seen to move when it is released.
  let held = true;
  const errors = await openGarage(page, async () => {
    await page.addInitScript(recordLoading);
    await page.route('**/world/mumbai/tiles/**', async (route) => {
      while (held) await page.waitForTimeout(50);
      await route.continue().catch(() => undefined);
    });
  });
  await driveOutButton(page).click();
  // The answer inside the click's own beat: the small indicator, outside the world chunk's boundary, is on screen while
  // the door is still going up — this is the 100 ms the plan asks for, with the door starting and the button pressed.
  await expect(page.locator('.load-ticker')).toBeVisible({ timeout: 5_000 });
  await expect(page.locator('.load-ticker')).toContainText('Physics');
  const at = await page.evaluate(() => (window as unknown as { __loadAt: { click: number | null; ticker: number | null } }).__loadAt);
  expect(at.click).not.toBeNull();
  expect(at.ticker).not.toBeNull();
  expect(at.ticker! - at.click!).toBeLessThan(1_000);

  const said = () => page.evaluate(() => (window as unknown as { __loadSaid: string[] }).__loadSaid);
  // The door is up (2 s) and the tiles are held: the loading screen is up, and names the tiles it is waiting for.
  await expect(overlay(page).locator('.loading-progress')).toContainText(/Waterfront 0 of \d+ tiles/, { timeout: 60_000 });
  const before = await said();
  // The tiles it waits for: the 7 near the start, plus every tile the start camera sees inside the haze (G2's ready set:
  // 17 on a desktop, 14 on a phone). The label carries the app's own count; the steps below follow that count.
  const waiting = before.map((label) => /^Waterfront 0 of (\d+) tiles$/.exec(label)).find((match) => match !== null);
  expect(waiting).toBeTruthy();
  const total = Number(waiting![1]);
  expect(total).toBeGreaterThanOrEqual(7);
  // Nothing past the waterfront while the network is what it waits for: the compile has started (it does, early), but
  // the bar stays where the wait is.
  expect(before.some((label) => label.startsWith('Graphics'))).toBe(false);

  held = false;
  // Let through, the label moves with the tiles, one at a time, and then hands over to the compile that has been waiting
  // on them (it started early, so it is the stage the moment the last tile is in: "N of N" is not said on its own).
  const stepped = (label: string): boolean => {
    const match = /^Waterfront (\d+) of (\d+) tiles$/.exec(label);
    return match !== null && Number(match[2]) === total && Number(match[1]) >= 1 && Number(match[1]) <= total;
  };
  await expect.poll(async () => (await said()).some(stepped), { timeout: 120_000 }).toBe(true);
  await expect.poll(async () => (await said()).some((label) => label.startsWith('Graphics')), { timeout: 120_000 }).toBe(true);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 120_000 });
  const after = await said();
  expect(after).toContain('Ready');
  // The stages in order, and none skipped: physics, the waterfront, graphics, ready. (The shader compile freezes the
  // page until L2 lands, so nothing here is timed: only what the reducer said, which is recorded as it happens.)
  const stage = (label: string): number => (label.startsWith('Physics') ? 0 : label.startsWith('Waterfront') ? 1 : label.startsWith('Graphics') ? 2 : label === 'Ready' ? 3 : -1);
  const stages = after.map(stage).filter((rank) => rank >= 0);
  expect(stages).toEqual([...stages].sort((a, b) => a - b));
  expect(new Set(stages)).toEqual(new Set([0, 1, 2, 3]));
  // The reveal: the indicator goes with the loading screen, and the world's HUD is up.
  await expect(page.locator('.load-ticker')).toHaveCount(0);
  await expect(page.locator('.drive-dash')).toBeVisible();
  expect(errors).toEqual([]);
});
