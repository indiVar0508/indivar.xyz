import { expect, test, type Page } from '@playwright/test';

// LD1's loading changes, checked on the running page rather than on the bake, and LD1fix's corrections:
//  1. every world file is baked plain and the host gzips it on the wire (LD1fix: Pages gzips every type; LD1's
//     gzipped-on-disk GLB only looked smaller on a preview host that left that type raw);
//  2. the page's p60 engine starts with the area's load — its mark is on the timeline before the first program's, instead
//     of behind the tiles (checkpoint 1's package B, "start p60 with the area");
//  3. the coast's distance field is fetched with the area, and LD1fix awaits it (validated, retried) before the reveal
//     rather than letting it land frames later;
//  4. the facade's layout and trim varyings are flat in both stages of the compiled GLSL3 source (LD1fix, review A3).
//
// The marks are the drive's own User Timing marks (src/world/driveMarks.ts): `drive:engine-load` is made by
// startPageEngine (src/world/pageEngine.ts), `drive:compile:start` by the compile scheduler's first batch (loadMarks.ts).

/** Every `drive:` mark on the timeline, in the order they were made. */
const marksOn = (page: Page): Promise<string[]> =>
  page.evaluate(() => performance.getEntriesByType('mark').map((entry) => entry.name).filter((name) => name.startsWith('drive:')));

const gzipped = (body: Buffer): boolean => body.length > 2 && body[0] === 0x1f && body[1] === 0x8b;

test('every world file is baked plain, and the host gzips it on the wire', async ({ page }) => {
  // LD1fix: GitHub Pages gzips EVERY type it serves (model/gltf-binary, application/octet-stream, JSON, wasm, …), so the
  // bake writes every file plain and lets the host compress it. (LD1 gzipped the GLB and the field because the preview
  // host left those types raw; production never did.) The test runs against the Pages-like server (tools/serve-pages.ts),
  // so `Content-Encoding` is what production sends; Playwright decodes it, so the body is the plain file.
  for (const name of ['tiles/0_0.glb', 'shore.bin', 'area.json', 'tiles/0_0.col', 'tiles/0_0.tet']) {
    const response = await page.request.get(`./world/mumbai/${name}`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(response.status(), name).toBe(200);
    const body = await response.body();
    expect(gzipped(body), `${name} is plain in the bake`).toBe(false);
    // Over 512 bytes the host compresses it, whatever its type: this is the server the numbers are measured on.
    if (body.length >= 512) expect(response.headers()['content-encoding'], `${name} on the wire`).toBe('gzip');
  }
  const file = JSON.parse(new TextDecoder().decode(await (await page.request.get('./world/mumbai/area.json')).body())) as { version: number };
  expect(file.version).toBe(7);
  // And the page reads the plain files: the world reaches its first frame.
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

test('the coast’s field is awaited before the reveal, even when its download is slow', async ({ page }) => {
  // LD1fix, review A1: the field used to be fetched but not awaited, so foam and the near-shore tint were missing for
  // visible frames after the reveal. A delayed route proves it is now awaited with the near tiles.
  let asked = 0;
  await page.route('**/world/mumbai/shore.bin*', async (route) => {
    asked++;
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    await route.continue();
  });
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  expect(asked).toBe(1);
  // The shaders have the field at the moment the world is ready: not a frame later.
  expect(await page.evaluate(() => (window as unknown as { garageArea: { shoreFieldReady: () => number } }).garageArea.shoreFieldReady())).toBe(1);
});

test('the facade’s layout and trim varyings are flat in the compiled GLSL3 program', async ({ page }) => {
  // LD1fix, review A3: vLayout and vTrim are constant across a building's triangle, so they must not be interpolated
  // (low-bit rounding before mod/floor could change the layout). Checked on the source the driver actually compiles.
  await page.addInitScript(() => {
    const w = window as unknown as { __shaderSources?: string[] };
    w.__shaderSources = [];
    const proto = WebGL2RenderingContext.prototype;
    const original = proto.shaderSource;
    proto.shaderSource = function (this: WebGL2RenderingContext, shader: WebGLShader, source: string) {
      w.__shaderSources!.push(String(source));
      return original.call(this, shader, source);
    };
  });
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  const sources = await page.evaluate(() => (window as unknown as { __shaderSources: string[] }).__shaderSources);
  const vertex = sources.find((source) => source.includes('flat out float vLayout'));
  const fragment = sources.find((source) => source.includes('flat in float vLayout'));
  expect(vertex, 'a compiled vertex shader declares flat out vLayout').toBeTruthy();
  expect(fragment, 'a compiled fragment shader declares flat in vLayout').toBeTruthy();
  expect(vertex).toContain('flat out float vTrim');
  expect(fragment).toContain('flat in float vTrim');
});
