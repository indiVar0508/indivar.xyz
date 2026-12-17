import { expect, test, type Page } from '@playwright/test';
import { TILE, tileName, type Area } from '../src/world/format';
import { fogTierFor, readyReach } from '../src/world/haze';
import { CAMERA_NEAR, openingTiles, startCamera } from '../src/world/startView';
import { nearSet } from '../src/world/streaming';
import { areaFromResponse } from './areaJson';

// The idle prefetch (plan M3 L3): with the garage ready and nothing touched, the drive's own files start loading about
// 2 s later — the world's chunk, area.json, the near tiles — so a quick click no longer waits for the network. On Data
// Saver and on 2G/3G it stays quiet. The resources are read from the page's own Resource Timing, so "when" is the
// page's clock and the garage's ready mark, not the test's.

type Timing = { ready: number; chunk: number | null; area: number | null; tiles: number[]; starts: Record<string, number>; world: string[] };

/** Records when the garage became ready: the flag ReadySignal sets (`document.body.dataset.ready`), watched until it is. */
const watchReady = () => {
  const w = window as unknown as { __readyAt?: number };
  const check = () => {
    if (w.__readyAt === undefined && document.body?.dataset.ready === 'true') w.__readyAt = performance.now();
    if (w.__readyAt === undefined) requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
};

/** What the world's files did since the garage became ready, in ms from it (negative: before it). */
const timing = (page: Page): Promise<Timing> =>
  page.evaluate(() => {
    const ready = (window as unknown as { __readyAt?: number }).__readyAt ?? 0;
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const first = (test: (url: string) => boolean) => {
      const found = entries.filter((entry) => test(entry.name)).sort((a, b) => a.startTime - b.startTime)[0];
      return found ? Math.round(found.startTime - ready) : null;
    };
    // Tiles are asked for by the area's version (`?v=`), so the test reads the path, not the whole URL.
    const glb = entries.filter((entry) => /\/world\/mumbai\/tiles\/[^/]+\.glb(\?|$)/.test(entry.name));
    return {
      ready,
      chunk: first((url) => /\/assets\/world-[^/]*\.js(\?|$)/.test(url)),
      area: first((url) => url.includes('/world/mumbai/area.json')),
      tiles: glb.map((entry) => Math.round(entry.startTime - ready)),
      starts: Object.fromEntries(glb.map((entry) => [entry.name.split('/').at(-1)!.replace(/\.glb.*$/, ''), Math.round(entry.startTime - ready)])),
      world: entries.filter((entry) => entry.name.includes('/world/') || entry.name.includes('/models/') || /\/assets\/world-/.test(entry.name)).map((entry) => entry.name),
    };
  });

/** Records every rAF gap with the time it ended, and when the garage became ready, for the frames the prefetch runs in. */
const watchFrames = () => {
  const w = window as unknown as { __readyAt?: number; __gaps?: [number, number][] };
  w.__gaps = [];
  let last = 0;
  const tick = (now: number) => {
    if (last) w.__gaps!.push([now, now - last]);
    last = now;
    if (w.__readyAt === undefined && document.body?.dataset.ready === 'true') w.__readyAt = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const driveOutButton = (page: Page) => page.getByRole('button', { name: 'Drive out', exact: true });
const nearTileRequests = (page: Page) => {
  const asked: string[] = [];
  page.on('request', (request) => /\/world\/mumbai\/tiles\/[^/]+\.(glb|col|tet)(\?|$)/.test(request.url()) && asked.push(new URL(request.url()).pathname));
  return asked;
};

/** The garage, with the ready mark recorded and any routes installed before the page's own code. */
async function openGarage(page: Page, setup?: () => Promise<unknown>): Promise<void> {
  await page.addInitScript(watchReady);
  if (setup) await setup();
  await page.goto('./?qa&quality=low');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await expect(page.locator('.loader')).toHaveCount(0);
}

/** Every tile the world is ready with at this viewport (quality low is the phone fog tier, as the world sets it). */
async function expectedReady(page: Page): Promise<string[]> {
  const file: Area = await areaFromResponse(await page.request.get('world/mumbai/area.json'));
  const view = page.viewportSize() ?? { width: 1440, height: 900 };
  const tier = fogTierFor('low', false);
  const near = nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], 300, TILE).map(({ i, j }) => tileName(i, j));
  const opening = openingTiles(file.tiles, startCamera(file.spawn, view.width / view.height, CAMERA_NEAR), readyReach(tier)).map(({ i, j }) => tileName(i, j));
  return [...new Set([...near, ...opening])];
}

test.describe('the idle prefetch', () => {
  test('asks for the world chunk, area.json and every tile the ready set needs about 2 s after the garage is ready', async ({ page }) => {
    test.setTimeout(180_000);
    const expected = await expectedReady(page);
    const asked = nearTileRequests(page);
    await openGarage(page);
    // Every tile the ready set needs, both its render GLB and its collider, not a fixed seven.
    await expect
      .poll(async () => {
        const t = await timing(page);
        return t.chunk !== null && t.area !== null && expected.every((name) => t.starts[name] !== undefined);
      }, { timeout: 20_000 })
      .toBe(true);
    const t = await timing(page);
    // eslint-disable-next-line no-console
    console.log('[prefetch] since ready', JSON.stringify({ chunk: t.chunk, area: t.area, count: t.tiles.length, expected: expected.length, tiles: expected.map((name) => [name, t.starts[name]]) }));
    expect(t.chunk).not.toBeNull();
    expect(t.area).not.toBeNull();
    expect(t.chunk!).toBeGreaterThanOrEqual(1_500);
    expect(t.chunk!).toBeLessThanOrEqual(4_500);
    expect(t.area!).toBeLessThanOrEqual(4_500);
    // Every file the ready set waits for: the GLB and the collider, for each tile.
    for (const name of expected) {
      expect(asked, `${name}.glb was asked for`).toContain(`/world/mumbai/tiles/${name}.glb`);
      expect(asked, `${name}.col was asked for`).toContain(`/world/mumbai/tiles/${name}.col`);
    }
    // Each tile starts after the idle delay and inside the same window as the chunk and the map.
    for (const name of expected) {
      expect(t.starts[name]!, `${name} started after the idle delay`).toBeGreaterThanOrEqual(1_500);
      expect(t.starts[name]!, `${name} started with the prefetch`).toBeLessThanOrEqual(4_500);
    }
    // One request per file, and nothing of the world's twice (the prefetch is one path, and it runs once).
    expect(new Set(asked).size).toBe(asked.length);
  });

  test('stays quiet on Data Saver for longer than the idle delay', async ({ page }) => {
    test.setTimeout(180_000);
    await openGarage(page, async () => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' }, configurable: true }));
    });
    await page.waitForTimeout(6_000);
    const t = await timing(page);
    expect(t.chunk).toBeNull();
    expect(t.area).toBeNull();
    expect(t.tiles).toEqual([]);
  });

  for (const effectiveType of ['3g', '2g'] as const) {
    test(`stays quiet on a ${effectiveType} connection for longer than the idle delay`, async ({ page }) => {
      test.setTimeout(180_000);
      await openGarage(page, async () => {
        await page.addInitScript(
          (type) => Object.defineProperty(navigator, 'connection', { value: { saveData: false, effectiveType: type }, configurable: true }),
          effectiveType,
        );
      });
      await page.waitForTimeout(6_000);
      const t = await timing(page);
      expect(t.chunk).toBeNull();
      expect(t.area).toBeNull();
      expect(t.tiles).toEqual([]);
    });
  }

  test('the garage does not stall while the idle prefetch runs', async ({ page }) => {
    test.setTimeout(180_000);
    await openGarage(page, async () => {
      await page.addInitScript(watchFrames);
    });
    // From the garage being ready to 2 s after the last near tile was asked for: the whole of the idle prefetch, including
    // the tiles' decode on the main thread.
    const expected = await expectedReady(page);
    await expect.poll(async () => {
      const t = await timing(page);
      return expected.every((name) => t.starts[name] !== undefined);
    }, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(2_000);
    const frames = await page.evaluate(() => {
      const w = window as unknown as { __readyAt?: number; __gaps: [number, number][] };
      return { ready: w.__readyAt ?? 0, gaps: w.__gaps };
    });
    // The window that is the prefetch's: from just before its 2 s idle delay to the click. The garage's own first-draw
    // compile lands at about 0.75 s after ready, before the prefetch is ever scheduled (it is the garage's load, not
    // this), and is reported for information.
    const gaps = (from: number) => frames.gaps.filter(([end, ms]) => end >= frames.ready + from && ms > 0);
    const worst = (list: [number, number][]) => Math.max(0, ...list.map(([, ms]) => Math.round(ms)));
    const all = gaps(0);
    const mine = gaps(1_500);
    const top = mine.sort((a, b) => b[1] - a[1]).slice(0, 4);
    console.log(
      '[prefetch] worst gap while the prefetch runs',
      worst(mine),
      'ms (from ready + 1.5 s) · the garage\'s own, from ready:',
      worst(all),
      'ms · the prefetch window\'s worst:',
      JSON.stringify(top.map(([end, ms]) => `${Math.round(ms)}@${Math.round(end - frames.ready)}`)),
    );
    expect(worst(mine)).toBeLessThanOrEqual(150);
  });

  test('a click after the prefetch is interactive with nothing downloaded twice', async ({ page }) => {
    test.setTimeout(240_000);
    const responses: string[] = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.pathname.includes('/world/mumbai/')) responses.push(url.pathname + url.search);
      else if (/\/assets\/world-[^/]*\.js$/.test(url.pathname)) responses.push(url.pathname);
    });
    await openGarage(page);
    // Wait until the idle prefetch has the near tiles in (the last one asked, then answered).
    const expected = await expectedReady(page);
    await expect
      .poll(async () => {
        const t = await timing(page);
        return expected.every((name) => t.starts[name] !== undefined);
      }, { timeout: 20_000 })
      .toBe(true);
    // Nothing is touched; the tiles come in quietly.
    await page.waitForTimeout(2_000);
    const before = [...responses];
    await driveOutButton(page).click();
    await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
    // Interactive: the car answers the throttle.
    await page.keyboard.down('w');
    await expect
      .poll(async () => page.evaluate(() => (window as unknown as { garageWorld: { carDrive(): { kmh: number } | null } }).garageWorld.carDrive()?.kmh ?? 0), { timeout: 30_000 })
      .toBeGreaterThan(1);
    await page.keyboard.up('w');
    // Not one of the world's files was asked for a second time, the near tiles least of all.
    const counts = new Map<string, number>();
    for (const url of responses) counts.set(url, (counts.get(url) ?? 0) + 1);
    const twice = [...counts].filter(([, count]) => count > 1);
    expect(twice).toEqual([]);
    // And the prefetch had them all before the click.
    // Two files a tile, and a .tet for each ready tile that has stone (LD1).
    const file = await areaFromResponse(await page.request.get('world/mumbai/area.json'));
    const wants = file.tiles.filter((tile) => (tile.tetrapods ?? 0) > 0 && expected.includes(tileName(tile.i, tile.j))).length;
    expect(before.filter((url) => url.includes('/world/mumbai/tiles/')).length).toBeGreaterThanOrEqual(expected.length * 2 + wants);
  });
});
