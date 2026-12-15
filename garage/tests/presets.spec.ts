// The time of day's presets, mid-drive (M3 G1): switching Golden hour → Day → Night → Live → Golden hour changes uniforms
// and the environment map's content only. This spec counts the real `linkProgram` calls per WebGL context — not the
// renderer's program total — and times the switches on the production build, where `?qa`'s synchronous shader diagnostics
// are off. The car must keep moving throughout, and no frame may be missing for longer than 150 ms.
import { expect, test, type Page } from '@playwright/test';
import { DAY_FOG, presetFor, type FogTier } from '../src/world/sky/presets';

type PresetQa = {
  garageWorld: {
    carDrive(): { kmh: number } | null;
    worldTime(): number;
    /** The drawn scene: its fog is the one runek attached from the preset (G2 fix 7: this, not a constant, is the fog's type). */
    scene(): { fog: { isFog?: boolean; isFogExp2?: boolean; near: number; far: number; color: { getHexString(): string } } | null };
  };
  garageArea: { attachedTiles(): number; totalTiles(): number; queue(): { queued: number; inFlight: number; ready: number } };
};

/** The preset a button name switches to, and the pinned clock Live reads (18:16 IST, the dusk the review measured). */
const PRESET_OF: Record<string, { time: 'day' | 'night' | 'golden' | 'live'; now?: Date }> = {
  Day: { time: 'day' },
  Night: { time: 'night' },
  'Golden hour': { time: 'golden' },
  'Live Mumbai time': { time: 'live', now: new Date('2026-12-14T18:16:00+05:30') },
};
/** The fog tier a quality level opens with: `low` is the phone's fog on either project, `high` the desktop's. */
const tierFor = (quality: 'low' | 'high'): FogTier => (quality === 'high' ? 'desktop' : 'phone');

/** The four presets, in the order the settings show them, starting from the default. */
const PRESETS = ['Day', 'Night', 'Live Mumbai time', 'Golden hour'] as const;

/**
 * Counts `linkProgram` calls on each WebGL context (the world's own, and the garage's while it is still there), keeps a
 * running maximum of the rAF gaps since the last reset (`__gl.longest`), and can pin the clock Live reads.
 */
const HOOK = () => {
  const stats: { contexts: WebGL2RenderingContext[]; links: number; longest: number; last: number; watch: boolean; frames: number } = {
    contexts: [],
    links: 0,
    longest: 0,
    last: 0,
    watch: false,
    frames: 0,
  };
  (window as unknown as { __gl: typeof stats }).__gl = stats;
  const prototype = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const original = prototype.linkProgram!;
  prototype.linkProgram = function (this: WebGL2RenderingContext, ...args: unknown[]) {
    const counted = this as WebGL2RenderingContext & { __links?: number };
    if (counted.__links === undefined) {
      counted.__links = 0;
      stats.contexts.push(this);
    }
    counted.__links++;
    stats.links++;
    return original.apply(this, args);
  };
  const tick = (now: number) => {
    if (stats.watch) {
      // Every frame in a preset's window is counted: a gap maximum of 0 with no frames sampled proves nothing.
      stats.frames++;
      if (stats.last) stats.longest = Math.max(stats.longest, now - stats.last);
    }
    stats.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/** Opens the drive's own URL (`?qa&drive`), waits for the world, and for every tile to have streamed in. */
async function openDrive(page: Page, quality: 'low' | 'high' = 'low'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./?qa&drive&quality=${quality}&traffic=off`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const area = (window as unknown as PresetQa).garageArea;
          return area.totalTiles() > 0 && area.attachedTiles() === area.totalTiles();
        }),
      { timeout: 150_000 },
    )
    .toBe(true);
  // Streaming has settled: the last tiles' textures reach the GPU over the next frames, and that is not the switch's cost.
  await page.waitForTimeout(2000);
  return errors;
}

/** The links each context has made, as the numbers a test can compare: one entry per context, in the order they linked. */
const links = (page: Page) =>
  page.evaluate(() => (window as unknown as { __gl: { contexts: (WebGL2RenderingContext & { __links?: number })[] } }).__gl.contexts.map((context) => context.__links ?? 0));

/** The longest rAF gap since the last reset (ms), and how many frames were sampled in the window. */
const longestGap = (page: Page) => page.evaluate(() => (window as unknown as { __gl: { longest: number } }).__gl.longest);
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __gl: { frames: number } }).__gl.frames);
const resetGap = (page: Page) =>
  page.evaluate(() => {
    const stats = (window as unknown as { __gl: { longest: number; frames: number } }).__gl;
    stats.longest = 0;
    stats.frames = 0;
  });

type SamplerWindow = { garageWorld?: { carPosition(): [number, number, number] | null } };

/** Starts sampling the car's position every 100 ms (`?qa`): a reset shows as a jump of more than 5 m between samples. */
const startCarSampler = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as SamplerWindow & { __car?: { last: [number, number, number] | null; max: number; timer?: number } };
    const state = (w.__car ??= { last: null, max: 0 });
    state.last = null;
    state.max = 0;
    if (state.timer) clearInterval(state.timer);
    state.timer = window.setInterval(() => {
      const at = w.garageWorld?.carPosition();
      if (!at) return;
      if (state.last) state.max = Math.max(state.max, Math.hypot(at[0] - state.last[0], at[1] - state.last[1], at[2] - state.last[2]));
      state.last = at;
    }, 100);
  });
const carJump = (page: Page) => page.evaluate(() => (window as unknown as { __car: { max: number } }).__car.max);

/** Starts sampling the HUD's speed every 100 ms (production): a reset shows as 0 km/h while W is held. */
const startSpeedSampler = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __speed?: { zero: number; timer?: number } };
    const state = (w.__speed ??= { zero: 0 });
    state.zero = 0;
    if (state.timer) clearInterval(state.timer);
    state.timer = window.setInterval(() => {
      const dash = document.querySelector('.drive-speed b');
      if (!dash?.textContent) return;
      if (Number(dash.textContent) === 0) state.zero++;
    }, 100);
  });
const speedZeros = (page: Page) => page.evaluate(() => (window as unknown as { __speed: { zero: number } }).__speed.zero);

/**
 * Picks a time of day from the settings and closes them; returns once the button is pressed and the panel is gone.
 * `hooks` says whether the world's test hooks (`?qa`) are there to read its clock from. The frame gaps are measured
 * around the CLICK, not around the panel: the panel's own first paint (a blurred backdrop over the canvas) is the same
 * cost whatever the preset, and is not what the switch costs. The click's frames are timed by the caller.
 */
async function pick(page: Page, name: string, hooks = true, tier: FogTier = 'phone'): Promise<void> {
  await page.keyboard.press('Escape');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  const button = settings.getByRole('button', { name, exact: true });
  // The panel is open and painted: the switch's own frames are timed from here.
  await resetGap(page);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  // The scene's own fog, from the renderer that drew it: three's LINEAR fog (not the exponential one, which is another
  // program key), carrying the preset's colour and distances. This is the check the old FOG_TYPE constant never made.
  if (hooks) {
    const fog = await page.evaluate(() => {
      const drawn = (window as unknown as PresetQa).garageWorld.scene().fog!;
      return { linear: drawn.isFog === true, exponential: drawn.isFogExp2 === true, near: drawn.near, far: drawn.far, color: drawn.color.getHexString() };
    });
    const { time, now } = PRESET_OF[name]!;
    const preset = presetFor(time, now, tier);
    expect(fog.exponential, `${name}: not the exponential fog`).toBe(false);
    expect(fog.linear, `${name}: three’s linear fog`).toBe(true);
    expect([fog.near, fog.far], `${name}: the preset’s distances`).toEqual([preset.fog.near, preset.fog.far]);
    expect(fog.color, `${name}: the preset’s colour`).toBe(preset.fog.color.replace('#', ''));
  }
  // Live reports no pinned hour, so only the pinned presets can be checked by runek's clock (with `?qa`'s hooks).
  if (hooks) {
    const hours = name === 'Night' ? 21 : name === 'Day' ? 16 : name === 'Golden hour' ? 17.5 : null;
    if (hours !== null) await expect.poll(() => page.evaluate(() => (window as unknown as PresetQa).garageWorld.worldTime())).toBeCloseTo(hours, 2);
  }
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

const kmh = async (page: Page): Promise<number> => (await page.evaluate(() => (window as unknown as PresetQa).garageWorld.carDrive()))!.kmh;

/** Opens and closes the settings once, before anything is timed: the panel's own first paint is not a preset's cost. */
async function warmUpPanel(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings' })).toHaveCount(0);
  await page.waitForTimeout(400);
}

/**
 * The four-preset switch on the `?qa` path, at `quality`: every switch re-bakes the environment and changes uniforms,
 * and links nothing. The desktop's high tier is the same sequence with the desktop fog expectations (C1 fix C round 2).
 */
async function switchesWithHooks(page: Page, quality: 'low' | 'high'): Promise<void> {
  const tier = tierFor(quality);
  const errors = await openDrive(page, quality);
  // From here on, every rAF gap is watched.
  await page.evaluate(() => ((window as unknown as { __gl: { watch: boolean } }).__gl.watch = true));
  // The program count is fixed before the switches start: nothing they do may link another.
  const before = await links(page);
  expect(before.length).toBeGreaterThan(0);
  // L2: one shared material per tile family and one compile owner before the first frame, so a first visit to Night
  // (which draws farther than the day presets) links nothing: every tile's program was already made against the final
  // scene. `warmUpPanel` warms only the settings panel's own first paint.
  await warmUpPanel(page);

  for (const name of PRESETS) {
    // Each switch is measured while the car is being driven: reset onto the road, get rolling, then switch with W held.
    await page.keyboard.press('r');
    await page.keyboard.down('w');
    await expect.poll(() => kmh(page), { timeout: 20_000 }).toBeGreaterThan(15);
    const at = await links(page);
    // From the click, and for a second of frames with the car still driving: no reset may move it more than 5 m.
    await startCarSampler(page);
    await pick(page, name, true, tier);
    // The environment is re-baked at the switch: let a second of frames go by with the car still driving.
    await page.waitForTimeout(1200);
    expect(await links(page), `${name}: no program linked`).toEqual(at);
    expect(await frames(page), `${name}: at least 30 frames sampled`).toBeGreaterThanOrEqual(30);
    expect(await longestGap(page), `${name}: no frame gap over 150 ms`).toBeLessThan(150);
    expect(await carJump(page), `${name}: no reset while switching`).toBeLessThanOrEqual(5);
    // The car is still being driven, on the same physics: the switch did not pause, reset or stop it.
    expect(await kmh(page), `${name}: still moving`).toBeGreaterThan(8);
    await page.keyboard.up('w');
  }
  expect(errors).toEqual([]);
}

test('switches through all four presets mid-drive without linking a program, and the car keeps moving', async ({ page }) => {
  test.setTimeout(300_000);
  // Live reads its sun and moon from the clock: pin it so Live is the dusk case (18:16 IST), on every run.
  await page.clock.setFixedTime(new Date('2026-12-14T18:16:00+05:30'));
  await page.addInitScript(HOOK);
  await switchesWithHooks(page, 'low');
});

test('switches through all four presets mid-drive on desktop high, with the desktop fog, without linking a program', async ({ page }) => {
  test.setTimeout(400_000);
  test.skip(test.info().project.name !== 'desktop', 'high quality is the desktop tier');
  await page.clock.setFixedTime(new Date('2026-12-14T18:16:00+05:30'));
  await page.addInitScript(HOOK);
  await switchesWithHooks(page, 'high');
});

/** The same switch sequence on the production path, with no `?qa` hooks: the frame-gap budget is the whole check there. */
async function switchesProduction(page: Page, quality: 'low' | 'high'): Promise<void> {
  const tier = tierFor(quality);
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  // The production path: the garage first, then Drive out, with no `?qa`.
  await page.goto(`./?quality=${quality}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await page.waitForFunction(() => document.body.dataset.worldReady === 'true', null, { timeout: 150_000 });
  // As with the hooks' run: let the streaming and the texture uploads settle before the switches are timed.
  await page.waitForTimeout(2000);
  await page.evaluate(() => ((window as unknown as { __gl: { watch: boolean } }).__gl.watch = true));
  const before = await links(page);
  expect(before.length).toBeGreaterThan(0);
  // L2: one shared material per tile family and one compile owner before the first frame, so a first visit to Night
  // (which draws farther than the day presets) links nothing: every tile's program was already made against the final
  // scene. `warmUpPanel` warms only the settings panel's own first paint.
  await warmUpPanel(page);
  const speed = () => page.locator('.drive-speed b').innerText().then((text) => Number(text));
  for (const name of PRESETS) {
    // As with the hooks' run: reset onto the road, get rolling, then switch with W held.
    await page.keyboard.press('r');
    await page.keyboard.down('w');
    await expect.poll(speed, { timeout: 20_000 }).toBeGreaterThan(15);
    // The program count just before this switch: nothing the switch does may link another.
    const at = await links(page);
    // Production has no car-position hook: the dash must never read 0 while W is held (a reset or a pause).
    await startSpeedSampler(page);
    await pick(page, name, false, tier);
    await page.waitForTimeout(1200);
    expect(await links(page), `${name}: no program linked`).toEqual(at);
    expect(await frames(page), `${name}: at least 30 frames sampled`).toBeGreaterThanOrEqual(30);
    expect(await longestGap(page), `${name}: no frame gap over 150 ms`).toBeLessThan(150);
    expect(await speedZeros(page), `${name}: never 0 km/h with W held`).toBe(0);
    expect(await speed(), `${name}: still moving`).toBeGreaterThan(8);
    await page.keyboard.up('w');
  }
  expect(errors).toEqual([]);
}

test('switches through all four presets on the production build without a frame gap over 150 ms', async ({ page }) => {
  test.setTimeout(300_000);
  // Pin the clock, so Live's real sun and moon are the same on every run: 18:16 IST on 14 December 2026 (dusk).
  await page.clock.setFixedTime(new Date('2026-12-14T18:16:00+05:30'));
  await page.addInitScript(HOOK);
  await switchesProduction(page, 'low');
});

test('switches through all four presets on desktop high on the production build without a frame gap over 150 ms', async ({ page }) => {
  test.setTimeout(400_000);
  test.skip(test.info().project.name !== 'desktop', 'high quality is the desktop tier');
  await page.clock.setFixedTime(new Date('2026-12-14T18:16:00+05:30'));
  await page.addInitScript(HOOK);
  await switchesProduction(page, 'high');
});

test('a first visit to Night on desktop high links nothing, with streaming settled first', async ({ page }) => {
  test.setTimeout(400_000);
  test.skip(test.info().project.name !== 'desktop', 'the desktop high run is the tier phones do not get');
  await page.clock.setFixedTime(new Date('2026-12-14T18:16:00+05:30'));
  await page.addInitScript(HOOK);
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  // `?qa` here is for the streaming/link hooks, and the tier is pinned high: this is the desktop path, not the phone's.
  await page.goto('./?qa&quality=high&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 150_000 });
  await page.getByRole('button', { name: 'Drive out', exact: true }).click();
  await expect(page.locator('.drive-dash')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  // Deterministically wait for streaming to finish: every tile attached and nothing queued, in flight or decoded.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const area = (window as unknown as PresetQa).garageArea;
          const queue = area.queue();
          return area.totalTiles() > 0 && area.attachedTiles() === area.totalTiles() && queue.queued === 0 && queue.inFlight === 0 && queue.ready === 0;
        }),
      { timeout: 150_000 },
    )
    .toBe(true);
  // The tiles' own first draws have uploaded their buffers: two frames is enough, no fixed streaming timeout.
  await page.waitForTimeout(500);
  const speed = () => page.evaluate(() => (window as unknown as PresetQa).garageWorld.carDrive()!.kmh);
  await page.keyboard.press('r');
  await page.keyboard.down('w');
  await expect.poll(speed, { timeout: 20_000 }).toBeGreaterThan(15);
  // The panel's own first paint is not the preset's cost; the default preset is Golden hour, so this is Night's first visit.
  await warmUpPanel(page);
  const at = await links(page);
  await page.evaluate(() => ((window as unknown as { __gl: { watch: boolean } }).__gl.watch = true));
  await pick(page, 'Night');
  await page.waitForTimeout(1_500);
  expect(await links(page), 'the first Night on high linked nothing').toEqual(at);
  expect(await frames(page), 'at least 30 frames sampled').toBeGreaterThanOrEqual(30);
  expect(await longestGap(page), 'no frame gap over 150 ms').toBeLessThan(150);
  expect(await speed(), 'still moving').toBeGreaterThan(8);
  await page.keyboard.up('w');
  expect(errors).toEqual([]);
});

/**
 * The clock shifted by `offset` ms for every script in the page (C1 fix 8, G1's deferred note: Live's minute rollover).
 * Real timers keep running, so the world loads and draws exactly as it does; only what `new Date()` and `Date.now()`
 * answer moves, which is what Live reads its sun and moon from.
 */
const CLOCK_SHIFT = () => {
  const RealDate = Date;
  const state = window as unknown as { __clockShift?: number };
  const offset = () => state.__clockShift ?? 0;
  class ShiftedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset());
      else super(...(args as [number]));
    }
    static now(): number {
      return RealDate.now() + offset();
    }
  }
  Object.setPrototypeOf(ShiftedDate, RealDate);
  (window as unknown as { Date: unknown }).Date = ShiftedDate;
  // The test sets the shift once the world is up: it needs to know when Live is chosen, which is after the load.
  state.__clockShift = 0;
};

/**
 * Picks Live from the settings without `pick`'s pinned-clock assertion: this test moves the page's own clock, so Live is
 * at the minute the shifted clock says, not at `PRESET_OF`'s 18:16.
 */
async function pickLive(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  const settings = page.getByRole('region', { name: 'Settings' });
  await expect(settings).toBeVisible();
  const button = settings.getByRole('button', { name: 'Live Mumbai time', exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

/**
 * The drawn fog, as the renderer has it: three's linear fog's distances and colour (`pick` reads them the same way).
 */
const drawnFog = (page: Page) =>
  page.evaluate(() => {
    const drawn = (window as unknown as PresetQa).garageWorld.scene().fog!;
    return { linear: drawn.isFog === true, near: drawn.near, far: drawn.far, color: drawn.color.getHexString() };
  });

/**
 * Live's minute rollover, across the sunset the world's own model has, at `quality`: the fog goes from the day's to the
 * night's, and nothing is linked. The desktop high tier runs it too, with the desktop fog expectations (C1 fix C round 2).
 */
async function rollover(page: Page, quality: 'low' | 'high'): Promise<void> {
  const tier = tierFor(quality);
  // Live is read once a minute, from the moment it is chosen (`useMinute` in DriveWorld). The page's clock is shifted by
  // an init script so that Live is chosen on the last daylight minute this world's model has (its sun crosses the horizon
  // at about 18:03:30 IST on 14 December 2026, `nightFactor('live')` still 0 at 18:03:00) and its first minute ends on
  // the first one after it — where the preset really changes. The shift is set once the world is up, because that is when
  // this test knows when Live will be picked.
  const LAST_DAYLIGHT = new Date('2026-12-14T18:03:00+05:30').getTime();
  await page.addInitScript(CLOCK_SHIFT);
  await page.addInitScript(HOOK);
  const errors = await openDrive(page, quality);
  await page.evaluate(() => (window as unknown as { __gl: { watch: boolean } }).__gl.watch = true);
  await warmUpPanel(page);
  // At the last daylight minute: the minute that starts now ends after the sun has set.
  await page.evaluate((shift) => ((window as unknown as { __clockShift: number }).__clockShift = shift), LAST_DAYLIGHT - Date.now());
  // Live, chosen from the settings: the minute's clock starts here.
  await pickLive(page);
  const before = await links(page);
  const day = await drawnFog(page);
  // Before the sun is down Live is exactly the Day preset's fog, and runek's clock is still in its daylight half.
  expect(day.linear).toBe(true);
  expect([day.near, day.far]).toEqual([DAY_FOG[tier].near, DAY_FOG[tier].far]);
  const hoursBefore = await page.evaluate(() => (window as unknown as PresetQa).garageWorld.worldTime());
  expect(hoursBefore).toBeLessThan(18);
  expect(hoursBefore).toBeGreaterThan(17.9);

  // The rollover: a real minute of frames, counted, is more than the world needs to re-read its preset.
  await resetGap(page);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as PresetQa).garageWorld.worldTime()), { timeout: 120_000 })
    .toBeGreaterThanOrEqual(18);
  const night = await drawnFog(page);
  const now = await page.evaluate(() => Date.now());
  // The night half of runek's clock, and the fog reaching for the night's own: the sun has set and the world has read it.
  const hoursAfter = await page.evaluate(() => (window as unknown as PresetQa).garageWorld.worldTime());
  expect(hoursAfter).toBeGreaterThanOrEqual(18);
  expect(hoursAfter).toBeLessThan(19);
  expect(night.far).toBeGreaterThan(day.far);
  expect(night.near).toBeGreaterThan(day.near);
  // What the preset for that very moment says, in the same tier: the rollover read the real clock, not a stale one.
  const expected = presetFor('live', new Date(now), tier).fog;
  expect(Math.abs(night.far - expected.far)).toBeLessThan(2);
  expect(Math.abs(night.near - expected.near)).toBeLessThan(2);
  // A minute of Live crosses dusk: it re-bakes the environment map, and links nothing.
  expect(await links(page), 'the rollover linked no program').toEqual(before);
  expect(await frames(page), 'at least 30 frames sampled').toBeGreaterThanOrEqual(30);
  expect(await longestGap(page), 'no frame gap over 150 ms').toBeLessThan(150);
  expect(errors).toEqual([]);
}

test('Live rolls over on the minute, across its sunset, without linking a program', async ({ page }) => {
  test.setTimeout(300_000);
  await rollover(page, 'low');
});

test('Live rolls over on the minute on desktop high, with the desktop fog, without linking a program', async ({ page }) => {
  test.setTimeout(400_000);
  test.skip(test.info().project.name !== 'desktop', 'high quality is the desktop tier');
  await rollover(page, 'high');
});
