import { expect, test, type Page } from '@playwright/test';

// LD1's two changes to the load itself, checked on the running page rather than on the bake:
//  1. the tile GLBs are served gzipped — the one type the host leaves raw — and the page inflates them and draws the
//     world; the other world files come compressed by the host itself (area.json, .col, .tet);
//  2. the page's p60 engine starts with the area's load — its mark is on the timeline before the first program's, instead
//     of behind the tiles (checkpoint 1's package B, "start p60 with the area");
//  3. the coast's distance field is fetched with the area, not built on the main thread (review item 1: 1.5–2.2 s of
//     every trip).
//
// The marks are the drive's own User Timing marks (src/world/driveMarks.ts): `drive:engine-load` is made by
// startPageEngine (src/world/pageEngine.ts), `drive:compile:start` by the compile scheduler's first batch (loadMarks.ts).

/** Every `drive:` mark on the timeline, in the order they were made. */
const marksOn = (page: Page): Promise<string[]> =>
  page.evaluate(() => performance.getEntriesByType('mark').map((entry) => entry.name).filter((name) => name.startsWith('drive:')));

const gzipped = (body: Buffer): boolean => body.length > 2 && body[0] === 0x1f && body[1] === 0x8b;

test('the tile GLBs are served gzipped, and the page inflates them into a drawn world', async ({ page }) => {
  // A tile's GLB is the one world file the host serves uncompressed (model/gltf-binary is not in its compress list), so
  // the bake gzips it and the page inflates it: its body is a gzip member even after the HTTP layer. The coast's field
  // (application/octet-stream) is the other, and area.json, .col and .tet are compressed by the host on the wire.
  for (const name of ['tiles/0_0.glb', 'shore.bin']) {
    const response = await page.request.get(`./world/mumbai/${name}`);
    expect(response.status(), name).toBe(200);
    expect(gzipped(await response.body()), name).toBe(true);
  }
  // The rest are plain in the bake and compressed by the host on the wire (its gzip; Playwright decodes it, so the body
  // here is the file itself): area.json parses, the collider and the stone are not gzip members.
  const file = JSON.parse(new TextDecoder().decode(await (await page.request.get('./world/mumbai/area.json')).body())) as { version: number };
  expect(file.version).toBe(7);
  for (const name of ['tiles/0_0.col', 'tiles/0_0.tet']) {
    const response = await page.request.get(`./world/mumbai/${name}`);
    expect(response.status(), name).toBe(200);
    expect(gzipped(await response.body()), `${name} is plain in the bake`).toBe(false);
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

test('the coast’s field is fetched with the area, not baked on the page', async ({ page }) => {
  // The field was 1.5–2.2 s of the main thread on every world opening (review item 1). It is a file next to area.json now
  // (tools/bake-world.ts), asked for in the same round trip; the page only decodes and uploads it.
  const asked: string[] = [];
  page.on('request', (request) => request.url().includes('/world/mumbai/shore.bin') && asked.push(request.url()));
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  expect(asked.length, 'shore.bin was asked for').toBeGreaterThanOrEqual(1);
  // By its version, like every world file: a stale field can never be paired with a newer area.
  expect(asked[0]).toContain('?v=');
});
