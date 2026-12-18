// No pop (M3 G2), recorded on every RENDERED frame (fix 3). The recorder lives in the page (`src/world/hazeWatch.ts`),
// mounted after the cutoffs, so it sees the visibility each frame's cutoffs left behind and measures every change from
// THAT frame's camera — the old sampler polled the page every 100 ms, missed flips between samples, could not tell which
// camera made one, and measured the depth of the sample it had already moved on from (it accepted a reveal from 510 m to
// 341 m). It records additions to the scene and instance-count changes too, which is how a tile that streams in after the
// reveal is judged: its first visible depth must be inside the haze like everything else.
//
// The three cases:
//   1. The reference drive (4 s on the throttle, then 6 s coasting) with the whole city in: nothing may appear or
//      disappear where the haze is under 80% opaque, the drive must have moved the car (a non-vacuous count), and the
//      plan's 350 draw calls / 600k triangles must hold on every frame.
//   2. The reveal itself: recording from before the world is ready, while the rest of the city streams in (no waiting for
//      every tile, which is what hid the opening view's gap). Nothing that arrives in view may appear inside the haze,
//      and the lamp glows coming with their tiles must be seen to grow (the instance counts).
//   3. A preset switch (Day → Night → Golden → Live at dusk, with traffic on): every frame of every transition within the
//      same ceilings, and no frame may jump more than `MAX_JUMP` draw calls — the day's rule must never run on the
//      night's fog and then snap back (fix 1).
import { expect, test, type Page } from '@playwright/test';
import { fogTierFor, readyReach } from '../src/world/haze';
import { fogLimit } from '../src/world/sky/presets';

type HazeFlip = { what: string; was: boolean; now: boolean; depth: number; distance: number; inframe: boolean; near: number; far: number; step: number; slack: number };
type HazeAdded = { what: string; visible: boolean; depth: number; distance: number; inframe: boolean; near: number; far: number; step: number; slack: number };
type HazeReport = {
  frames: number;
  maxCalls: number;
  maxTriangles: number;
  maxJump: number;
  jumps: { frame: number; from: number; to: number }[];
  moved: number;
  near: number;
  far: number;
  flipCount: number;
  addedCount: number;
  instanceCount: number;
  truncated: boolean;
  flips: HazeFlip[];
  added: HazeAdded[];
  instances: { what: string; from: number; to: number; depth: number; distance: number; inframe: boolean; near: number; far: number; step: number; slack: number }[];
};

type HazeQa = {
  garageWorld: { carPosition(): [number, number, number] | null };
  garageArea: { attachedTiles(): number; totalTiles(): number; readyView(): { aspect: number; reach: number } | null };
  garageHaze: { start(): void; stop(): void; read(): HazeReport };
};

/** The distance at which the fog is `share` opaque, from the preset's own inverse smoothstep. */
const opaquesAt = (near: number, far: number, share: number): number => fogLimit({ near, far }, share);

/** The plan's per-frame ceilings. */
const MAX_CALLS = 350;
const MAX_TRIANGLES = 600_000;
/** The largest rise in draw calls one frame may show while a preset turns over (fix 1: no mass reveal). */
const MAX_JUMP = 90;
/** The floating-point hair on top of a frame's own pose change (the recorder measures that part). */
const SLACK = 0.05;
/** How many instances have to come or go at once to be a pop rather than a fade (PE1fix 3). The crowd's blocks used to
 *  switch between 0 and their whole count at 150 m, where golden-hour fog is 2.3% opaque; they now thin out a figure at a
 *  time across 70 m, so a change of this many at once is a switch the haze did not hide. */
const POP = 5;

const report = (page: Page): Promise<HazeReport> => page.evaluate(() => (window as unknown as HazeQa).garageHaze.read());
const startWatch = (page: Page) => page.evaluate(() => (window as unknown as HazeQa).garageHaze.start());
const stopWatch = (page: Page) => page.evaluate(() => (window as unknown as HazeQa).garageHaze.stop());
const carAt = (page: Page) => page.evaluate(() => (window as unknown as HazeQa).garageWorld.carPosition());

/** Opens the drive with its hooks, and waits for the first frame and (unless asked not to) for every tile to have streamed in. */
async function open(page: Page, quality: 'high' | 'low', settle = true, start?: string): Promise<void> {
  await page.goto(`./?qa&drive&quality=${quality}${start ? `&start=${start}` : ''}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  if (!settle) return;
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const area = (window as unknown as HazeQa).garageArea;
          return area.totalTiles() > 0 && area.attachedTiles() === area.totalTiles();
        }),
      { timeout: 150_000 },
    )
    .toBe(true);
  await page.waitForTimeout(2000);
}

/** Every one of a recording's frames within the plan's budget. */
function expectBudget(seen: HazeReport): void {
  expect(seen.frames).toBeGreaterThan(0);
  // The maxima are what every frame reached: nothing above the ceiling was recorded.
  expect(seen.maxCalls, 'draw calls on every frame').toBeLessThanOrEqual(MAX_CALLS);
  expect(seen.maxTriangles, 'triangles on every frame').toBeLessThanOrEqual(MAX_TRIANGLES);
  expect(seen.truncated, 'the recorder dropped changes').toBe(false);
}

/** Picks a time of day from the settings and closes them. */
async function pick(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Escape');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

test('nothing appears or disappears where the haze is under 80% opaque, and the budget holds on every frame of a 10 s drive', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const phone = testInfo.project.name === 'phone';
  // The reference drive is the route the review measured, from M2's southern start (a QA start since S2 moved the
  // default mid-bay, where the same 10 s crosses only 7 boundaries in view): this test is about the cutoffs, not the view.
  await open(page, phone ? 'low' : 'high', true, 'a-today');
  const start = (await carAt(page))!;
  await startWatch(page);
  await page.keyboard.down('w');
  await page.waitForTimeout(4_000);
  await page.keyboard.up('w');
  await page.waitForTimeout(6_000);
  await stopWatch(page);
  const seen = await report(page);
  const end = (await carAt(page))!;
  const travelled = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);

  const inframe = seen.flips.filter((flip) => flip.inframe);
  // A change may only happen at the cutoffs: a reveal at the fog's 80% distance, a hide at 85%. A frame is not an instant —
  // the crossing happened between the two frames' cameras — so a change may land inside its cutoff by at most what the
  // camera's own motion between those frames allows for that box (the recorder measures it: its step, plus the axis it
  // swung times the box's distance), and by no more. `SLACK` is the floating-point hair on top.
  const early = inframe.filter((flip) => flip.depth < opaquesAt(flip.near, flip.far, flip.now ? 0.8 : 0.85) - flip.slack - SLACK);
  // eslint-disable-next-line no-console
  console.log(`[haze] ${phone ? 'phone' : 'desktop'}: ${seen.frames} frames, ${seen.flipCount} changes (${inframe.length} in view), nearest reveal ${Math.round(Math.min(...inframe.filter((flip) => flip.now).map((flip) => flip.depth)))} m, early ${early.length}, worst inside ${Math.round(Math.max(0, ...inframe.map((flip) => opaquesAt(flip.near, flip.far, flip.now ? 0.8 : 0.85) - flip.depth)))} m (allowed ${Math.round(Math.max(0, ...inframe.map((flip) => flip.slack)))} m), moved ${travelled.toFixed(1)} m, ${seen.maxCalls} calls / ${seen.maxTriangles} tris`);
  testInfo.annotations.push({
    type: 'haze',
    description:
      `${phone ? 'phone' : 'desktop'}: ${seen.frames} frames, ${seen.flipCount} visibility changes (${inframe.length} in the frustum), ` +
      `the nearest reveal at ${Math.round(Math.min(...inframe.filter((flip) => flip.now).map((flip) => flip.depth)))} m ` +
      `(cutoff ${Math.round(opaquesAt(seen.near, seen.far, 0.8))} m, worst inside ${Math.max(0, ...inframe.map((flip) => Math.round((opaquesAt(flip.near, flip.far, flip.now ? 0.8 : 0.85) - flip.depth) * 10) / 10))} m for ${Math.max(0, ...inframe.map((flip) => Math.round(flip.slack)))} m allowed); car moved ${travelled.toFixed(1)} m; ` +
      `peak ${seen.maxCalls} calls / ${seen.maxTriangles} triangles`,
  });

  // Not vacuous: the drive moved, the frames were recorded, and the cutoffs changed things in front of the camera.
  expect(seen.frames, 'frames recorded').toBeGreaterThan(60);
  expect(travelled, 'the car moved').toBeGreaterThanOrEqual(40);
  expect(seen.moved, 'the camera followed the car').toBeGreaterThan(40);
  // The count must not be empty: the drive really did carry geometry through the cutoffs in front of the camera. The
  // reference drive crosses 27 mesh boundaries on a desktop (85° of view) and 10 on a portrait phone (31°, and a 307 m
  // cutoff instead of 492): the bar is the review's 20 where the view supports it, and the measurement where it does not.
  expect(inframe.length, 'in-frustum visibility changes').toBeGreaterThanOrEqual(phone ? 8 : 20);
  // Nothing the haze could still show changed visibility, in either direction, on any frame: reveals at 80%, hides at 85%.
  expect(early, `${early.length} of ${inframe.length} changes before the haze hid them: ${JSON.stringify(early.slice(0, 8))}`).toEqual([]);
  // The whole city was in before the drive: nothing was added to the scene mid-measurement.
  expect(seen.addedCount, 'meshes added during the settled drive').toBe(0);
  // An instance count is a pop too (PE1fix 3): a block of figures that switches between 0 and its whole draw at 150 m
  // appears in clear air, and the old spec recorded that change without ever judging it. A fade of a few figures a frame
  // passes; a switch of POP or more where the haze is under 80% does not.
  const counted = seen.instances.filter((change) => change.inframe);
  const pops = counted.filter((change) => Math.abs(change.to - change.from) >= POP && change.what.startsWith('people') && change.depth < opaquesAt(change.near, change.far, 0.8) - change.slack - SLACK);
  // eslint-disable-next-line no-console
  console.log(`[haze] ${phone ? 'phone' : 'desktop'}: ${seen.instanceCount} instance-count changes (${counted.length} in view), the largest ${Math.max(0, ...counted.map((change) => Math.abs(change.to - change.from)))}, ${pops.length} pop(s) of people inside the haze`);
  testInfo.annotations.push({ type: 'instances', description: `${seen.instanceCount} instance-count changes, ${counted.length} in view, largest ${Math.max(0, ...counted.map((change) => Math.abs(change.to - change.from)))}, ${pops.length} people pop(s) inside the haze` });
  expect(pops, `${pops.length} counts of people appeared or vanished inside the haze: ${JSON.stringify(pops.slice(0, 8))}`).toEqual([]);
  expectBudget(seen);
});

test('the reveal loads the opening view: what streams in after it is inside the haze', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const phone = testInfo.project.name === 'phone';
  const tier = fogTierFor(phone ? 'low' : 'high', phone);
  await page.goto(`./?qa&drive&quality=${phone ? 'low' : 'high'}`);
  // Recording from the world's first frames, not after the streaming has settled: this is the case that hid finding 2
  // (a tile of the opening view arriving after the reveal, its buildings in 46% fog).
  await page.waitForFunction(() => Boolean((window as unknown as { garageHaze?: unknown }).garageHaze), null, { timeout: 150_000 });
  await startWatch(page);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  // The streaming goes on for a few seconds after the reveal (one tile a frame, compiled off the main thread first).
  await page.waitForTimeout(5_000);
  await stopWatch(page);
  const seen = await report(page);
  const view = await page.evaluate(() => (window as unknown as HazeQa).garageArea.readyView());
  const reach = view?.reach ?? readyReach(tier);
  expect(reach, 'the ready set reaches the tier’s haze').toBeCloseTo(readyReach(tier), 6);

  // The ready set is the start view's, and it was reached: the fog is the tier's own day fog (golden is the default).
  expect(seen.frames).toBeGreaterThan(30);
  const shown = seen.added.filter((add) => add.visible && add.inframe);
  const inside = shown.filter((add) => add.depth < reach - 1);
  // eslint-disable-next-line no-console
  console.log(`[haze] ${phone ? 'phone' : 'desktop'} reveal: ${seen.frames} frames, ${seen.addedCount} meshes streamed in, ${shown.length} in view, ${inside.length} inside the haze, ${seen.instanceCount} instance changes, reach ${reach.toFixed(1)} m`);
  testInfo.annotations.push({
    type: 'haze',
    description:
      `${phone ? 'phone' : 'desktop'} reveal: ${seen.frames} frames from the first, ${seen.addedCount} meshes streamed in ` +
      `(${shown.length} in view), ${seen.instanceCount} instance-count changes; ready reach ${reach.toFixed(1)} m`,
  });
  // Something did come in after the ready set (else the case proves nothing), and nothing that arrived in view did so
  // inside the haze. On a portrait phone the opening view is entirely in the ready set, so nothing arrives in view at
  // all: that is the rule working, and `addedCount` is what proves the streaming ran.
  expect(seen.addedCount, 'meshes streamed in after the reveal').toBeGreaterThan(0);
  expect(inside, `${inside.length} streamed meshes appeared inside the haze: ${JSON.stringify(inside.slice(0, 8))}`).toEqual([]);
  // The lamps came in with their tiles, and the glows' instance count moved (they fade in; fix 2's other half).
  expect(seen.instanceCount).toBeGreaterThan(0);
  expectBudget(seen);
});

test('turning Day → Night → Golden → Live keeps every frame under the budget, without a spike', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  // Live reads the real sun: pin the clock to dusk in Mumbai, so Live is the case the review measured (1.5 km of fog).
  await page.clock.setFixedTime(new Date('2026-12-14T18:16:00+05:30'));
  const phone = testInfo.project.name === 'phone';
  // Traffic on, at the tier's default: the review's peak draw calls included the cars.
  await open(page, phone ? 'low' : 'high');
  for (const [name, description] of [
    ['Day', 'night’s fog with a day rule'],
    ['Night', 'the night’s own 450 m'],
    ['Golden hour', 'the day fog, from the night’s rule'],
    ['Live Mumbai time', 'dusk, capped at the day’s reach'],
  ] as const) {
    await startWatch(page);
    await pick(page, name);
    // The atmosphere eases over about a second; the whole transition is recorded.
    await page.waitForTimeout(1_800);
    await stopWatch(page);
    const seen = await report(page);
    expect(seen.frames, `${name}: frames`).toBeGreaterThan(20);
    expect(seen.maxJump, `${name} (${description}): the largest one-frame rise in draw calls (${JSON.stringify(seen.jumps)})`).toBeLessThanOrEqual(MAX_JUMP);
    expectBudget(seen);
    // eslint-disable-next-line no-console
    console.log(`[haze] ${name}: ${seen.frames} frames, peak ${seen.maxCalls} calls / ${seen.maxTriangles} triangles, largest jump ${seen.maxJump}, ${seen.flipCount} detail changes, ${seen.flipCount && seen.flips.filter((flip) => flip.inframe).length} in view`);
    testInfo.annotations.push({
      type: 'haze',
      description: `${name}: ${seen.frames} frames, peak ${seen.maxCalls} calls / ${seen.maxTriangles} triangles, largest jump ${seen.maxJump}, ${seen.flipCount} detail changes`,
    });
  }
});
