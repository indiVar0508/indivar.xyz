import { expect, test, type Page } from '@playwright/test';

// LD1's two changes to the load itself, checked on the running page rather than on the bake:
//  1. the world's files are served gzipped, and the page inflates them and draws the world;
//  2. the page's p60 engine starts with the area's load — its mark is on the timeline before the first program's, instead
//     of behind the tiles (checkpoint 1's package B, "start p60 with the area").
//
// The marks are the drive's own User Timing marks (src/world/driveMarks.ts): `drive:engine-load` is made by
// startPageEngine (src/world/pageEngine.ts), `drive:compile:start` by the compile scheduler's first batch (loadMarks.ts).

/** Every `drive:` mark on the timeline, in the order they were made. */
const marksOn = (page: Page): Promise<string[]> =>
  page.evaluate(() => performance.getEntriesByType('mark').map((entry) => entry.name).filter((name) => name.startsWith('drive:')));

const gzipped = (body: Buffer): boolean => body.length > 2 && body[0] === 0x1f && body[1] === 0x8b;

test('every world file is served gzipped, and the page inflates them into a drawn world', async ({ page }) => {
  // As served: the bytes a download carries, before any Content-Encoding (this host adds none, which is why the bake
  // writes them gzipped). A tile's GLB, its collision and area.json are all gzip members.
  for (const name of ['area.json', 'tiles/0_0.glb', 'tiles/0_0.col', 'tiles/0_0.tet']) {
    const response = await page.request.get(`./world/mumbai/${name}`);
    expect(response.status(), name).toBe(200);
    expect(gzipped(await response.body()), name).toBe(true);
  }
  // And the page reads them: the world reaches its first frame, which is the whole opening set inflated and parsed.
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  expect(await marksOn(page)).toContain('drive:frame');
});

test('the page’s p60 engine starts with the area, before the first program is submitted', async ({ page }) => {
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  const marks = await marksOn(page);
  const [engine, compile] = [marks.indexOf('drive:engine-load'), marks.indexOf('drive:compile:start')];
  expect(engine).toBeGreaterThanOrEqual(0);
  expect(compile).toBeGreaterThanOrEqual(0);
  // The engine's wasm is asked for while the area loads, not behind the tiles and the compile (the car's rig awaits it).
  expect(engine).toBeLessThan(compile);
  // It is up, too: the car's own mark comes after the area's.
  expect(marks).toContain('drive:engine');
});
