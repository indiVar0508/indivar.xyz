// A repeatable performance harness for the drive (plan M3, task P0): how long the drive takes to open and what a
// frame costs. Timings are taken without `?qa`, because `?qa` turns on `preserveDrawingBuffer` and a synchronous
// shader diagnostic, and would change what is measured; the renderer's draw calls and triangles come from one
// separate `?qa` run, where `window.garageWorld` exposes them.
//
// The tier is pinned with the query (`?quality=high` on a desktop, `?quality=low` on the phone profile): otherwise
// the garage's frame monitor drops a desktop to low after 2 s idle (`src/state/quality.ts`, `FrameMonitor.tsx`). The
// pin makes `qualityLocked` true, so no run is measured on a tier it did not ask for, and the drawing buffer's size
// and device pixel ratio are checked against that tier's DPR range every run.
//
//   node tools/perf.ts load --url http://localhost:4211/ --runs 3 [--phone] [--case immediate|idle|both]
//   node tools/perf.ts frames --url http://localhost:4211/ --time night|day [--phone] [--seconds 10]
//
// LOAD NUMBERS MUST COME FROM `tools/serve-pages.ts`, NOT `vite preview` (LD1fix): production is GitHub Pages, which gzips
// every type it serves, and the preview leaves a .glb raw — so a load measured on the preview waits for bytes production
// compresses. `node tools/serve-pages.ts garage/dist 4239` serves a dist the way Pages does. Frame numbers do not depend
// on it (nothing streams during the measured frames), but serve both from the same server anyway.
//
// Every run gets a fresh browser. A run that fails one of the checks in `rejections()` is thrown away and repeated,
// at most twice; what was rejected and why is reported with the numbers. `--phone` is Playwright's Pixel 7 profile;
// for `load` it also throttles the CPU 4x and the network to 12 Mbps down, 4 Mbps up and 70 ms, all through CDP. For
// `frames` it is the device profile alone: the frame cost is what the device pays.
//
// Results go to perf-results/<timestamp>-<cmd>.json (gitignored) and a markdown table goes to stdout.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { chromium, devices, type Browser, type BrowserContext, type CDPSession, type Page, type Request } from 'playwright';

type Tier = 'high' | 'low';
type LoadCase = 'immediate' | 'idle';
type TimeOfDay = 'night' | 'day';

const VIEWPORT = { width: 1512, height: 789 };
const PHONE = devices['Pixel 7'];
// The full Chromium build on the real GPU (the headless shell would use SwiftShader, which is unusable here). The
// page draws into a real OpenGL context, so the frame times mean something.
const GPU_ARGS = ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--mute-audio'];
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;
// What the tier may render at: the DPR range `World` is given (`DriveWorld.tsx`: `[1, 1.5]` high, `[0.75, 1]` low),
// clamped by the device's own pixel ratio. The buffer is CSS size x DPR.
const TIER_DPR: Record<Tier, [number, number]> = { high: [1, 1.5], low: [0.75, 1] };
const PHONE_THROTTLE = { cpuRate: 4, latencyMs: 70, downloadBps: (12 * 1024 * 1024) / 8, uploadBps: (4 * 1024 * 1024) / 8 };
const RESULTS_DIR = resolve(import.meta.dirname, '../perf-results');
// A frame is also a compositor event. The trace is the second opinion on the rAF gaps (plan P0's corrections).
const TRACE_CATEGORIES = 'devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing';
// The fixed reference drive: the start, traffic Low, W for 4 s, then coasting.
const THROTTLE_MS = 4_000;
const COAST_MS = 6_000;
/** How far the reference drive must move the car (m): a car that never moved measures nothing. */
const MIN_DISTANCE_M = 40;
/** How long the drive must have gone without a tile request before frames are measured. */
const SETTLE_QUIET_MS = 3_000;
const MAX_ATTEMPTS = 3;

// What the page records about itself, from before its own scripts run ------------------------------------------------------------------

type Buffer = { width: number; height: number; cssWidth: number; cssHeight: number; dpr: number };

type Phase = { start: number; throttleEnd: number; end: number; released: boolean; ended: boolean };

/** `frames` is every rAF callback's time and the gap since the one before it (ms); `long` is every long task's start and
 *  duration (ms); `speed` is the HUD's speed each frame while the reference drive runs (km/h), and `distance` its integral. */
type PerfLog = {
  clickAt: number | null;
  overlayAt: number | null;
  overlayGoneAt: number | null;
  readyAt: number | null;
  dashAt: number | null;
  revealAt: number | null;
  interactiveAt: number | null;
  armed: boolean;
  armedAt: number | null;
  frames: [number, number][];
  long: [number, number][];
  speed: [number, number][];
  distance: number;
  phase: Phase | null;
  bufferAtReveal: Buffer | null;
};

type Hook = { __perf: PerfLog; __perfArm: () => void };

/**
 * Installed before the page's own code. Watches the Drive click, the loading overlay, the world's `data-world-ready`,
 * the HUD, and records every rAF gap and every long task throughout, plus a performance mark for each boundary (the
 * trace's clock is the page's, and the marks are what lines the two up).
 *
 * `overlay` is the loading *answer*: from L1 the first of it is the small ticker at the foot of the screen, painted a
 * frame after the click (`.load-ticker`, L1's indicator outside the world chunk's boundary), which the full loading
 * screen (`.loading`) then covers once the garage's door is up. Both count, so the number is when the player first sees
 * that the drive is coming.
 *
 * The drive's keyboard listeners mount only once the world is live (`useKeys(live)`, `DriveWorld.tsx`), and `.drive-dash`
 * appears at that same moment: W is dispatched every frame from then, so a key pressed before the listeners exist is
 * sent again rather than lost. `interactive` is the first frame the HUD's speed reads above zero afterwards.
 */
function instrument(options: { armed: boolean; throttleMs: number; coastMs: number }): void {
  const log: PerfLog = {
    clickAt: null,
    overlayAt: null,
    overlayGoneAt: null,
    readyAt: null,
    dashAt: null,
    revealAt: null,
    interactiveAt: null,
    armed: options.armed,
    armedAt: options.armed ? 0 : null,
    frames: [],
    long: [],
    speed: [],
    distance: 0,
    phase: null,
    bufferAtReveal: null,
  };
  const hook = window as unknown as Hook;
  hook.__perf = log;
  hook.__perfArm = () => {
    log.armed = true;
    log.armedAt = performance.now();
    mark('perf-arm');
  };

  const mark = (name: string) => {
    try {
      performance.mark(name);
    } catch {
      // No User Timing API: the trace then runs unaligned.
    }
  };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) log.long.push([entry.startTime, entry.duration]);
    }).observe({ entryTypes: ['longtask'], buffered: true });
  } catch {
    // No long-task support: the list stays empty.
  }

  document.addEventListener(
    'click',
    (event) => {
      if (log.clickAt !== null || !(event.target as Element | null)?.closest?.('button.engine-drive')) return;
      log.clickAt = performance.now();
      mark('perf-click');
    },
    true,
  );

  const bufferOf = (): Buffer | null => {
    const canvas = document.querySelector('canvas');
    if (!canvas || canvas.clientWidth < 2) return null;
    return {
      width: canvas.width,
      height: canvas.height,
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      dpr: Math.round((canvas.width / canvas.clientWidth) * 100) / 100,
    };
  };
  const key = (type: 'keydown' | 'keyup') => window.dispatchEvent(new KeyboardEvent(type, { key: 'w' }));
  const speedOf = (): number => Number.parseFloat(document.querySelector('.drive-speed b')?.textContent ?? '') || 0;

  // The boundaries are watched by a timer, not by the rAF callback: a loading world can stop producing frames for
  // seconds (the shader compile, the first texture upload) while the main thread still runs, so a rAF poll would
  // report each boundary at the end of a stall it did not cause. `interactive` stays a rAF's, as the plan defines it.
  const poll = () => {
    const at = performance.now();
    const loading = document.querySelector('.loading, .load-ticker') !== null;
    const dash = document.querySelector('.drive-dash') !== null;
    if (loading && log.overlayAt === null) {
      log.overlayAt = at;
      mark('perf-overlay');
    }
    if (!loading && log.overlayAt !== null && log.overlayGoneAt === null) log.overlayGoneAt = at;
    if (dash && log.dashAt === null) log.dashAt = at;
    // The reveal: the overlay gone and the HUD up.
    if (dash && !loading && log.revealAt === null) {
      log.revealAt = at;
      log.bufferAtReveal = bufferOf();
      mark('perf-reveal');
    }
    if (document.body?.dataset.worldReady === 'true' && log.readyAt === null) {
      log.readyAt = at;
      mark('perf-ready');
    }
    // W only once the drive is live: the dash appears with the world's own key listeners. Sent every poll (not once)
    // because the listeners mount a commit after the dash, so a key pressed before then would be lost.
    if (log.armed && dash && log.interactiveAt === null) key('keydown');
  };
  setInterval(poll, 16);

  let last = 0;
  const tick = (now: number) => {
    const dt = last ? now - last : 0;
    if (last) log.frames.push([now, now - last]);
    last = now;

    const dash = document.querySelector('.drive-dash') !== null;
    if (log.armed && dash) {
      const phase = log.phase;
      if (log.interactiveAt === null) {
        key('keydown');
        const speed = speedOf();
        if (speed > 0) {
          log.interactiveAt = now;
          mark('perf-interactive');
          const end = now + options.throttleMs + options.coastMs;
          log.phase = { start: now, throttleEnd: now + options.throttleMs, end, released: false, ended: end <= now };
          // A load run only needs the car to answer: W is let go at once, so the window that follows is a drive at rest.
          if (options.throttleMs === 0) key('keyup');
        }
      } else if (phase && !phase.ended) {
        const speed = speedOf();
        const dtS = dt / 1000;
        log.speed.push([now, speed]);
        log.distance += (speed / 3.6) * dtS;
        if (!phase.released && now >= phase.throttleEnd) {
          key('keyup');
          phase.released = true;
        } else if (!phase.released) {
          key('keydown');
        }
        if (now >= phase.end) {
          phase.ended = true;
          mark('perf-end');
        }
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// Arguments ---------------------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (name: string): string | null => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? (argv[at + 1] ?? '') : null;
};
const has = (name: string): boolean => argv.includes(`--${name}`);

function usage(why: string): never {
  console.error(
    `${why}\n\nusage:\n` +
      '  node tools/perf.ts load --url <url> --runs 3 [--phone] [--case immediate|idle|both]\n' +
      '  node tools/perf.ts frames --url <url> --time night|day [--phone] [--seconds 10]',
  );
  process.exit(2);
}

const url = flag('url');
if (command !== 'load' && command !== 'frames') usage('unknown command');
if (!url) usage('--url is required');
const phone = has('phone');
const runs = Math.max(1, Number(flag('runs') ?? 3));
const wantedCase = flag('case') ?? 'both';
// On M2 there is no idle prefetch: the 12 s wait is an idle control, and the case is named for what it is.
const loadCase = wantedCase === 'prefetched' ? 'idle' : wantedCase;
if (command === 'load' && !['immediate', 'idle', 'both'].includes(loadCase)) usage('--case must be immediate, idle or both');
const wantedTime = flag('time') ?? 'night';
if (command === 'frames' && wantedTime !== 'night' && wantedTime !== 'day') usage('--time must be night or day');
const time: TimeOfDay = wantedTime === 'day' ? 'day' : 'night';
const seconds = Math.max(6, Number(flag('seconds') ?? 10));
const coastMs = Math.max(1_000, (seconds - THROTTLE_MS / 1_000) * 1_000);

const tier: Tier = phone ? 'low' : 'high';
const viewport = phone ? PHONE.viewport! : VIEWPORT;

/** The page address with the tier pinned. `?quality` works without `?qa` (`src/qa.ts`, `src/state/store.ts`). */
function pinned(target: string): string {
  const address = new URL(target);
  address.searchParams.set('quality', tier);
  return address.toString();
}

const commit = (): string => {
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8' }).trim();
  } catch {
    return 'n/a';
  }
};

// Browser -----------------------------------------------------------------------------------------------------------

type Opened = { page: Page; context: BrowserContext; cdp: CDPSession; failures: string[]; close: () => Promise<void> };

async function launch(): Promise<Browser> {
  return chromium.launch({ channel: 'chromium', headless: true, args: GPU_ARGS });
}

/** A fresh browser, context and page for one measurement. `throttle` adds the phone's CPU and network emulation. */
async function openPage(browser: Browser, options: { throttle: boolean; script: unknown; arg: unknown }): Promise<Opened> {
  const context = await browser.newContext(phone ? { ...PHONE } : { viewport: VIEWPORT });
  const page = await context.newPage();
  const failures: string[] = [];
  // A request that never came back, or came back a failure: the run isn't one to measure. Teardown aborts are not.
  page.on('requestfailed', (request) => {
    const why = request.failure()?.errorText ?? '';
    if (!/ERR_ABORTED/.test(why)) failures.push(`${request.url()} ${why}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.url()} HTTP ${response.status()}`);
  });
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  const cdp = await context.newCDPSession(page);
  if (options.throttle) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE_THROTTLE.cpuRate });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: PHONE_THROTTLE.latencyMs,
      downloadThroughput: PHONE_THROTTLE.downloadBps,
      uploadThroughput: PHONE_THROTTLE.uploadBps,
    });
  }
  await page.addInitScript(options.script as () => void, options.arg);
  return {
    page,
    context,
    cdp,
    failures,
    close: async () => {
      await context.close().catch(() => undefined);
      await browser.close().catch(() => undefined);
    },
  };
}

/** The GPU Chrome actually renders with, as the diagnosis recorded it. */
async function gpuRenderer(page: Page): Promise<string> {
  return page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
    return extension && gl ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : 'n/a';
  });
}

/** Waits for `check` in the page; false on timeout (a run that never gets there still reports what it has). */
async function reached(page: Page, check: () => unknown, timeout: number): Promise<boolean> {
  try {
    await page.waitForFunction(check, null, { timeout });
    return true;
  } catch {
    return false;
  }
}

// Statistics --------------------------------------------------------------------------------------------------------

type Spread = { median: number; min: number; max: number; n: number };

const round = (value: number): number => Math.round(value * 10) / 10;

function spread(values: number[]): Spread | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return { median: round(sorted[Math.floor(sorted.length / 2)]!), min: round(sorted[0]!), max: round(sorted[sorted.length - 1]!), n: sorted.length };
}

function percentile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!);
}

const show = (value: number | null | undefined, digits = 0): string => (value === null || value === undefined || Number.isNaN(value) ? '—' : value.toFixed(digits));
const span = (s: Spread | null, digits = 0): string => (s ? `${show(s.median, digits)} (${show(s.min, digits)}–${show(s.max, digits)})` : '—');

type Gap = { ms: number; at: number };

/** The worst `count` rAF gaps between `from` and `to` (page clock), each with when it started (ms from `from`). */
function worstGaps(frames: [number, number][], from: number, to: number, count = 3): Gap[] {
  return frames
    .filter(([at, gap]) => at >= from && at <= to && gap > 0)
    .map(([at, gap]) => ({ ms: round(gap), at: round(at - gap - from) }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, count);
}

const gapList = (gaps: Gap[]): string => (gaps.length === 0 ? '—' : gaps.map((gap) => `${show(gap.ms)}@${show(gap.at)}`).join(' '));

// The Chromium trace ------------------------------------------------------------------------------------------------

type TraceEvent = { name: string; ph?: string; ts: number; dur?: number; cat?: string };
type TraceGap = { kind: string; frames: number; gap: number; at: number; aligned: boolean } | null;

type Tracer = { events: TraceEvent[]; stop: () => Promise<TraceEvent[]> };

/** Starts a trace and hands back what it collects; `stop` ends it and returns the events. */
async function trace(cdp: CDPSession): Promise<Tracer> {
  const events: TraceEvent[] = [];
  const collect = (payload: { value?: unknown }) => events.push(...(payload.value as unknown as TraceEvent[]));
  cdp.on('Tracing.dataCollected', collect);
  await cdp.send('Tracing.start', { categories: TRACE_CATEGORIES, transferMode: 'ReportEvents' });
  return {
    events,
    stop: async () => {
      const complete = new Promise<void>((done) => cdp.once('Tracing.tracingComplete', () => done()));
      await cdp.send('Tracing.end');
      await complete;
      cdp.off('Tracing.dataCollected', collect);
      return events;
    },
  };
}

/**
 * The longest gap between the compositor's frame events in a window: from the mark `from` to the mark `to`, plus
 * `tailMs`. rAF callbacks can miss a stalled compositor, which is what this second opinion is for. The trace and the
 * page's clock are lined up by the performance marks the recorder writes, not by wall-clock guesses.
 */
function traceGap(events: TraceEvent[], fromMark: string, toMark: string, tailMs = 0): TraceGap {
  const marks = new Map<string, number>();
  for (const event of events) if (event.cat === 'blink.user_timing' && event.name.startsWith('perf-')) marks.set(event.name, event.ts);
  const opened = marks.get(fromMark);
  const closed = marks.get(toMark);
  const aligned = opened !== undefined && closed !== undefined;
  const from = opened ?? Number.NEGATIVE_INFINITY;
  const to = closed === undefined ? Number.POSITIVE_INFINITY : closed + tailMs * 1000;
  const draws = events.filter((event) => event.name === 'DrawFrame' && typeof event.ts === 'number');
  const commits = events.filter((event) => event.name === 'Commit' && typeof event.ts === 'number' && (event.ph === 'b' || event.ph === 'I'));
  const [kind, list] = draws.length >= 3 ? ['DrawFrame', draws] : commits.length >= 3 ? ['Commit', commits] : ['DrawFrame+Commit', [...draws, ...commits]];
  const stamps = [...new Set(list.map((event) => event.ts))].filter((ts) => ts >= from && ts <= to).sort((a, b) => a - b);
  if (stamps.length < 2) return null;
  let worst = { gap: 0, at: 0 };
  for (let i = 1; i < stamps.length; i++) {
    const gap = round((stamps[i]! - stamps[i - 1]!) / 1000);
    if (gap > worst.gap) worst = { gap, at: Math.max(0, round((stamps[i - 1]! - (opened ?? stamps[0]!)) / 1000)) };
  }
  return { kind, frames: stamps.length, ...worst, aligned };
}

// `load` ------------------------------------------------------------------------------------------------------------

type LoadRun = {
  case: LoadCase;
  attempt: number;
  rejections: string[];
  renderer: string;
  ms: { overlay: number | null; ready: number | null; reveal: number | null; interactive: number | null };
  gaps: Gap[];
  longTasks: { count: number; max: number; durations: number[] };
  distance: number;
  buffer: Buffer | null;
  bufferAtReveal: Buffer | null;
  marks: string[];
  failures: string[];
};

/** What one run must be able to say it was measured on; anything else and the run is thrown away. */
function rejections(parts: {
  renderer: string;
  buffer: Buffer | null;
  bufferAtReveal: Buffer | null;
  ms: LoadRun['ms'];
  distance: number | null;
  failures: string[];
}): string[] {
  const reasons: string[] = [];
  if (SOFTWARE.test(parts.renderer)) reasons.push(`software renderer: ${parts.renderer}`);
  const [minDpr, maxDpr] = TIER_DPR[tier];
  const buffer = parts.bufferAtReveal ?? parts.buffer;
  if (!buffer) reasons.push('no drawing buffer to measure');
  else {
    if (Math.abs(buffer.cssWidth - viewport.width) > 1 || Math.abs(buffer.cssHeight - viewport.height) > 1)
      reasons.push(`canvas is ${buffer.cssWidth}x${buffer.cssHeight} CSS px, not ${viewport.width}x${viewport.height}`);
    if (buffer.dpr < minDpr - 0.01 || buffer.dpr > maxDpr + 0.01) reasons.push(`dpr ${buffer.dpr} is outside the ${tier} tier's ${minDpr}–${maxDpr}`);
    if (Math.abs(buffer.width - buffer.cssWidth * buffer.dpr) > 2 || Math.abs(buffer.height - buffer.cssHeight * buffer.dpr) > 2)
      reasons.push(`drawing buffer ${buffer.width}x${buffer.height} does not match ${buffer.cssWidth}x${buffer.cssHeight} at dpr ${buffer.dpr}`);
  }
  const boundaries: [string, number | null][] = [
    ['overlay', parts.ms.overlay],
    ['ready', parts.ms.ready],
    ['reveal', parts.ms.reveal],
    ['interactive', parts.ms.interactive],
  ];
  for (const [name, at] of boundaries) if (at === null) reasons.push(`no ${name} boundary`);
  if (parts.distance !== null && parts.distance < MIN_DISTANCE_M) reasons.push(`the car moved ${show(parts.distance, 1)} m, under ${MIN_DISTANCE_M} m`);
  if (parts.failures.length > 0) reasons.push(`${parts.failures.length} failed request(s): ${parts.failures.slice(0, 3).join(' · ')}`);
  return reasons;
}

async function loadAttempt(target: string, caseName: LoadCase, wantedTrace: boolean, attempt: number): Promise<{ run: LoadRun; trace: TraceGap }> {
  const browser = await launch();
  const { page, cdp, failures, close } = await openPage(browser, {
    throttle: phone,
    script: instrument,
    arg: { armed: true, throttleMs: 0, coastMs: 0 },
  });
  let gap: TraceGap = null;
  try {
    await page.goto(pinned(target), { waitUntil: 'load', timeout: 180_000 });
    await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 180_000 });
    const renderer = await gpuRenderer(page);
    if (caseName === 'idle') await page.waitForTimeout(12_000);
    const tracer = wantedTrace ? await trace(cdp) : null;
    await page.getByRole('button', { name: 'Drive out', exact: true }).click({ timeout: 120_000 });
    await reached(page, () => (window as unknown as Hook).__perf.revealAt !== null, 240_000);
    // W is sent from the reveal; a car that never answers still gives a run to report and reject.
    await reached(
      page,
      () => {
        const log = (window as unknown as Hook).__perf;
        return log.interactiveAt !== null || performance.now() > (log.revealAt ?? 0) + 20_000;
      },
      120_000,
    );
    // The window: 10 s past the reveal.
    await reached(
      page,
      () => {
        const log = (window as unknown as Hook).__perf;
        return performance.now() > (log.revealAt ?? log.dashAt ?? log.readyAt ?? 0) + 10_500;
      },
      120_000,
    );
    if (tracer) gap = traceGap(await tracer.stop(), 'perf-click', 'perf-reveal', 10_000);

    const raw = await page.evaluate(() => ({
      ...(window as unknown as Hook).__perf,
      marks: performance.getEntriesByType('mark').map((mark) => mark.name),
      end: (() => {
        const canvas = document.querySelector('canvas');
        return canvas && canvas.clientWidth > 1
          ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight, dpr: Math.round((canvas.width / canvas.clientWidth) * 100) / 100 }
          : null;
      })(),
    }));
    const clickAt = raw.clickAt;
    if (clickAt === null) {
      return {
        run: { case: caseName, attempt, rejections: ['no click boundary'], renderer, ms: { overlay: null, ready: null, reveal: null, interactive: null }, gaps: [], longTasks: { count: 0, max: 0, durations: [] }, distance: 0, buffer: raw.end, bufferAtReveal: raw.bufferAtReveal, marks: raw.marks, failures },
        trace: gap,
      };
    }
    const after = (at: number | null) => (at === null ? null : round(at - clickAt));
    const reveal = raw.revealAt ?? raw.dashAt ?? raw.readyAt ?? clickAt;
    const until = reveal + 10_000;
    const durations = raw.long.filter(([start, duration]) => duration > 50 && start >= clickAt && start <= until).map(([, duration]) => round(duration));
    const ms = { overlay: after(raw.overlayAt), ready: after(raw.readyAt), reveal: after(raw.revealAt), interactive: after(raw.interactiveAt) };
    const run: LoadRun = {
      case: caseName,
      attempt,
      // A load run's movement is its `interactive` (the HUD's speed rose): the reference drive's 40 m is the frames' test.
      rejections: rejections({ renderer, buffer: raw.end, bufferAtReveal: raw.bufferAtReveal, ms, distance: null, failures: [...failures] }),
      renderer,
      ms,
      gaps: worstGaps(raw.frames, clickAt, until),
      longTasks: { count: durations.length, max: durations.length > 0 ? Math.max(...durations) : 0, durations },
      distance: round(raw.distance),
      buffer: raw.end,
      bufferAtReveal: raw.bufferAtReveal,
      marks: raw.marks,
      failures: [...failures],
    };
    return { run, trace: gap };
  } finally {
    await close();
  }
}

/** The GPU the browser renders with, read from a blank page (no need to load the garage for it). */
async function readRenderer(): Promise<string> {
  const browser = await launch();
  const page = await browser.newPage({ viewport: VIEWPORT });
  try {
    return await gpuRenderer(page);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

type LoadResults = Record<string, { accepted: LoadRun[]; rejected: LoadRun[]; trace: TraceGap }>;

async function runLoad(target: string): Promise<void> {
  const cases: LoadCase[] = loadCase === 'both' ? ['immediate', 'idle'] : [loadCase as LoadCase];
  const renderer = await readRenderer();
  console.log(`tier ${tier} (?quality=${tier}) · GPU: ${renderer} · ${phone ? 'Pixel 7, 4x CPU, 12/4 Mbps, 70 ms' : 'desktop 1512x789'} · commit ${commit()}`);
  const results: LoadResults = {};
  for (const caseName of cases) {
    const accepted: LoadRun[] = [];
    const rejected: LoadRun[] = [];
    let trace: TraceGap = null;
    while (accepted.length < runs) {
      let kept: LoadRun | null = null;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const result = await loadAttempt(target, caseName, trace === null, attempt);
        if (result.run.rejections.length === 0) {
          if (result.trace) trace = result.trace;
          kept = result.run;
          break;
        }
        console.warn(`  ${caseName}: attempt ${attempt} rejected — ${result.run.rejections.join('; ')}`);
        rejected.push(result.run);
      }
      if (!kept) {
        console.warn(`  ${caseName}: no measurable run after ${MAX_ATTEMPTS} attempts`);
        break;
      }
      accepted.push(kept);
      const m = kept.ms;
      console.log(
        `${caseName} ${accepted.length}/${runs}: overlay ${show(m.overlay)} · ready ${show(m.ready)} · reveal ${show(m.reveal)} · ` +
          `interactive ${show(m.interactive)} · gaps ${gapList(kept.gaps)} · ` +
          `long ${kept.longTasks.count}/${show(kept.longTasks.max)} · ${kept.buffer?.width}x${kept.buffer?.height}@${kept.buffer?.dpr}`,
      );
    }
    results[caseName] = { accepted, rejected, trace };
  }
  const file = save('load', { command, url: pinned(target), tier, phone, viewport, renderer, commit: commit(), runs, cases: results });
  printLoadTable(results);
  console.log(`\nwrote ${file}`);
}

function printLoadTable(results: LoadResults): void {
  console.log('\n### Loading (ms from the Drive click, median (min–max))\n');
  console.log('| case | runs | overlay | ready | reveal | interactive | rAF gaps, worst 3 (ms@ms) | long tasks | long task max |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const [caseName, { accepted }] of Object.entries(results)) {
    const metric = (pick: (run: LoadRun) => number | null) => spread(accepted.map(pick).filter((value): value is number => value !== null));
    const longs = accepted.map((run) => run.longTasks.count);
    const worst = accepted.flatMap((run) => run.gaps).sort((a, b) => b.ms - a.ms).slice(0, 3);
    console.log(
      `| ${caseName} | ${accepted.length} | ${span(metric((run) => run.ms.overlay))} | ${span(metric((run) => run.ms.ready))} | ${span(metric((run) => run.ms.reveal))} | ` +
        `${span(metric((run) => run.ms.interactive))} | ${gapList(worst)} | ${span(spread(longs))} | ${show(Math.max(0, ...accepted.map((run) => run.longTasks.max)))} |`,
    );
  }
  console.log('\n### The same cases on a Chromium trace (frame events from the click to the reveal + 10 s)\n');
  console.log('| case | frame events used | longest gap (ms) | at (ms into the window) |');
  console.log('|---|---|---|---|');
  for (const [caseName, { trace }] of Object.entries(results)) {
    console.log(`| ${caseName} | ${trace ? `${trace.kind}, ${trace.frames}${trace.aligned ? '' : ' (unaligned)'}` : '—'} | ${trace ? show(trace.gap) : '—'} | ${trace ? show(trace.at) : '—'} |`);
  }
  const rejected = Object.entries(results).flatMap(([caseName, { rejected }]) => rejected.map((run) => [caseName, run] as const));
  if (rejected.length > 0) {
    console.log('\n### Rejected runs\n');
    for (const [caseName, run] of rejected) console.log(`- ${caseName} attempt ${run.attempt}: ${run.rejections.join('; ')}`);
  }
}

// `frames` ----------------------------------------------------------------------------------------------------------

type Frames = { median: number; p95: number; max: number; n: number };
type Counts = { calls: number; triangles: number; programs: number; position: number[] | null };

// A tile's URL carries the area's version as a query (`?v=8`), so the query is allowed after the extension. The stone is
// one file a tile that has any (LD1): a `.tet` is as much a file the loading bar waits for as the GLB and the collider.
const TILE_FILE = /\/world\/mumbai\/tiles\/([^/?]+)\.(glb|col|tet)(?:$|\?)/;

/** The tiles in flight and the ones that came in, counted against area.json's own list: the streaming queue is only
 *  readable with `?qa`, and the measured runs have none. */
type TileTraffic = { expected: number; files: Set<string>; failed: string[]; pending: Set<string>; last: number };

function trackTiles(page: Page, expected: number): TileTraffic {
  const traffic: TileTraffic = { expected, files: new Set(), failed: [], pending: new Set(), last: Date.now() };
  const key = (target: string): string | null => {
    const match = TILE_FILE.exec(target);
    return match ? `${match[1]}.${match[2]}` : null;
  };
  page.on('request', (request: Request) => {
    const name = key(request.url());
    if (!name) return;
    traffic.pending.add(request.url());
    traffic.last = Date.now();
  });
  const done = (request: Request, ok: boolean) => {
    const name = key(request.url());
    if (!name) return;
    traffic.pending.delete(request.url());
    traffic.last = Date.now();
    if (ok) traffic.files.add(name);
    else traffic.failed.push(name);
  };
  page.on('requestfinished', (request) => done(request, true));
  page.on('requestfailed', (request) => done(request, false));
  return traffic;
}

/** The files a tile set needs: its GLB and its collider for every tile, and a `.tet` for each tile whose
 *  area.json entry has a positive tetrapod count (LD1: 105 tiles are 210 files, and the ten with stone 220). */
async function tileFiles(target: string): Promise<number> {
  const address = new URL('world/mumbai/area.json', target.endsWith('/') ? target : `${target}/`);
  const response = await fetch(address);
  if (!response.ok) throw new Error(`${address}: HTTP ${response.status}`);
  // The world's files are served gzipped (src/world/packed.ts), area.json included: inflate before parsing.
  const body = new Uint8Array(await response.arrayBuffer());
  const text = body.length > 2 && body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body).toString('utf8') : new TextDecoder().decode(body);
  const area = JSON.parse(text) as { tiles: { tetrapods?: number }[] };
  return area.tiles.length * 2 + area.tiles.filter((tile) => (tile.tetrapods ?? 0) > 0).length;
}

/** Waits until every tile's GLB, .col and .tet has come in and no tile request has been in flight for 3 s. */
async function settle(page: Page, traffic: TileTraffic): Promise<string | null> {
  const start = Date.now();
  const wanted = traffic.expected;
  while (Date.now() - start < 300_000) {
    const quiet = traffic.pending.size === 0 && Date.now() - traffic.last >= SETTLE_QUIET_MS;
    if (traffic.files.size >= wanted && quiet) return null;
    await page.waitForTimeout(100);
  }
  return `${traffic.files.size} of ${wanted} tile files in ${show((Date.now() - start) / 1000, 0)} s${traffic.pending.size > 0 ? `, ${traffic.pending.size} still in flight` : ''}`;
}

/**
 * The last tiles keep coming after the last request: the streamer holds four, and the attacher takes (and compiles) one a
 * frame. This is the "the world is quiet now" signal without `?qa`: a second of frames with no gap over 100 ms and no
 * long task, so the reference drive does not start in the middle of a compile.
 */
async function quiet(page: Page): Promise<boolean> {
  return reached(
    page,
    () => {
      const log = (window as unknown as Hook).__perf;
      const now = performance.now();
      const busy = log.long.some(([start, duration]) => duration > 50 && start + duration > now - 1_500);
      const recent = log.frames.slice(-60);
      const worst = recent.reduce((peak, [, gap]) => Math.max(peak, gap), 0);
      return !busy && recent.length === 60 && worst < 100;
    },
    60_000,
  );
}

/** With `?qa` the area reports its queue: wait for the last tile to attach, so the counts are the finished scene's. */
async function attached(page: Page): Promise<boolean> {
  return reached(
    page,
    () => {
      const area = (window as unknown as { garageArea?: { queue: () => { queued: number; inFlight: number; ready: number }; attachedTiles: () => number; totalTiles: () => number } }).garageArea;
      if (!area) return false;
      const queue = area.queue();
      return queue.queued === 0 && queue.inFlight === 0 && queue.ready === 0 && area.attachedTiles() >= area.totalTiles();
    },
    180_000,
  );
}

/** Opens the Settings panel (Esc) and picks the time of day, checking the rest of the reference drive as it goes. */
async function selectTime(page: Page, timeOfDay: TimeOfDay): Promise<Record<string, string>> {
  const label = timeOfDay === 'night' ? 'Night' : 'Day';
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.keyboard.press('Escape');
    if (await reached(page, () => document.querySelector('.drive-settings') !== null, 3_000)) break;
  }
  await page.waitForSelector('.drive-settings', { timeout: 30_000 });
  await page.getByRole('button', { name: label, exact: true }).click({ timeout: 30_000 });
  await page.waitForFunction(
    (wanted) => {
      const button = [...document.querySelectorAll('.drive-settings button')].find((element) => element.textContent?.trim() === wanted);
      return button?.getAttribute('aria-pressed') === 'true';
    },
    label,
    { timeout: 30_000 },
  );
  // What the drive is set to as it starts: the reference one is automatic, chase, traffic Low (no High on a phone).
  const pressed = await page.evaluate(() => {
    const chosen: Record<string, string> = {};
    for (const fieldset of document.querySelectorAll('.drive-settings fieldset')) {
      const legend = fieldset.querySelector('legend')?.textContent?.trim() ?? '';
      const button = [...fieldset.querySelectorAll('button')].find((element) => element.getAttribute('aria-pressed') === 'true');
      chosen[legend] = button?.textContent?.trim() ?? '—';
    }
    return chosen;
  });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('.drive-settings') === null, null, { timeout: 30_000 });
  // The sky, the sun and the lamps settle on the new time over a moment.
  await page.waitForTimeout(1_500);
  return pressed;
}

/** What the renderer drew and how many programs it holds, from the `?qa` hooks. */
async function rendererCounts(page: Page, samples = 30): Promise<Counts> {
  return page.evaluate(async (count) => {
    const hooks = (window as unknown as { garageWorld: { render: () => { calls: number; triangles: number }; programs: () => number; carPosition: () => [number, number, number] | null } }).garageWorld;
    const drawn: { calls: number; triangles: number }[] = [];
    await new Promise<void>((done) => {
      const tick = () => {
        drawn.push(hooks.render());
        if (drawn.length < count) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    const median = (pick: (sample: { calls: number; triangles: number }) => number) => [...drawn.map(pick)].sort((a, b) => a - b)[Math.floor(drawn.length / 2)]!;
    return { calls: median((sample) => sample.calls), triangles: median((sample) => sample.triangles), programs: hooks.programs(), position: hooks.carPosition() };
  }, samples);
}

type FramesRun = {
  attempt: number;
  rejections: string[];
  renderer: string;
  phases: Record<string, { seconds: number; frames: Frames; gaps: Gap[] }>;
  distance: number;
  speedPeak: number;
  buffer: Buffer | null;
  bufferAtReveal: Buffer | null;
  settings: Record<string, string>;
  settle: string | null;
  failures: string[];
};

/** One measured run of the reference drive: the start, traffic Low, W 4 s, then coasting. */
async function framesAttempt(target: string, wantedTrace: boolean, attempt: number): Promise<{ run: FramesRun; loadingTrace: TraceGap; driveTrace: TraceGap }> {
  const expected = await tileFiles(target);
  const browser = await launch();
  const { page, cdp, failures, close } = await openPage(browser, { throttle: false, script: instrument, arg: { armed: false, throttleMs: THROTTLE_MS, coastMs } });
  // Every file the page asks for, from its first request: the count is against area.json's list.
  const traffic = trackTiles(page, expected);
  let loadingTrace: TraceGap = null;
  let driveTrace: TraceGap = null;
  try {
    await page.goto(pinned(target), { waitUntil: 'load', timeout: 180_000 });
    await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 180_000 });
    const renderer = await gpuRenderer(page);
    const tracer = wantedTrace ? await trace(cdp) : null;
    await page.getByRole('button', { name: 'Drive out', exact: true }).click({ timeout: 120_000 });
    await page.waitForFunction(() => document.querySelector('.drive-dash') !== null && document.querySelector('.loading') === null, null, { timeout: 240_000 });
    // The loading window closes 10 s past the reveal; the trace covers exactly it, then streaming settles.
    await reached(
      page,
      () => {
        const log = (window as unknown as Hook).__perf;
        return performance.now() > (log.revealAt ?? 0) + 10_500;
      },
      180_000,
    );
    if (tracer) loadingTrace = traceGap(await tracer.stop(), 'perf-click', 'perf-reveal', 10_000);
    const settings = await selectTime(page, time);
    const settleNote = await settle(page, traffic);
    if (settleNote) console.warn(`  ${settleNote}`);
    const steady = await quiet(page);
    if (!steady) console.warn('  the world was not quiet before the drive');
    // The drive's own trace: the loads' window above says nothing about the frames the numbers come from.
    const driveTracer = wantedTrace ? await trace(cdp) : null;
    // Armed now: W from the next frame, and the 10 s reference drive from the first frame the car answers.
    await page.evaluate(() => (window as unknown as Hook).__perfArm());
    await reached(
      page,
      () => {
        const log = (window as unknown as Hook).__perf;
        return log.interactiveAt !== null || performance.now() > (log.armedAt ?? 0) + 20_000;
      },
      120_000,
    );
    await reached(page, () => (window as unknown as Hook).__perf.phase?.ended === true, 120_000);
    await page.waitForTimeout(500);
    if (driveTracer) driveTrace = traceGap(await driveTracer.stop(), 'perf-interactive', 'perf-end');
    const raw = await page.evaluate(() => ({
      ...(window as unknown as Hook).__perf,
      end: (() => {
        const canvas = document.querySelector('canvas');
        return canvas && canvas.clientWidth > 1
          ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight, dpr: Math.round((canvas.width / canvas.clientWidth) * 100) / 100 }
          : null;
      })(),
    }));
    const phase = raw.phase;
    const gapsOf = (from: number, to: number) => raw.frames.filter(([at]) => at >= from && at <= to).map(([, gap]) => gap);
    const phaseOf = (from: number, to: number): { seconds: number; frames: Frames; gaps: Gap[] } => {
      const gaps = gapsOf(from, to);
      return {
        seconds: round((to - from) / 1000),
        frames: gaps.length === 0 ? { median: 0, p95: 0, max: 0, n: 0 } : { median: percentile(gaps, 0.5), p95: percentile(gaps, 0.95), max: round(Math.max(...gaps)), n: gaps.length },
        gaps: worstGaps(raw.frames, from, to),
      };
    };
    const phases: Record<string, { seconds: number; frames: Frames; gaps: Gap[] }> = phase
      ? {
          throttle: phaseOf(phase.start, Math.min(phase.throttleEnd, phase.end)),
          coast: phaseOf(Math.min(phase.throttleEnd, phase.end), phase.end),
          drive: phaseOf(phase.start, phase.end),
        }
      : { drive: { seconds: 0, frames: { median: 0, p95: 0, max: 0, n: 0 }, gaps: [] } };
    const speedPeak = raw.speed.reduce((peak, [, speed]) => Math.max(peak, speed), 0);
    const reasons: string[] = [];
    if (SOFTWARE.test(renderer)) reasons.push(`software renderer: ${renderer}`);
    const buffer = raw.end ?? raw.bufferAtReveal;
    const [minDpr, maxDpr] = TIER_DPR[tier];
    if (!buffer) reasons.push('no drawing buffer to measure');
    else {
      if (Math.abs(buffer.cssWidth - viewport.width) > 1 || Math.abs(buffer.cssHeight - viewport.height) > 1) reasons.push(`canvas is ${buffer.cssWidth}x${buffer.cssHeight} CSS px, not ${viewport.width}x${viewport.height}`);
      if (buffer.dpr < minDpr - 0.01 || buffer.dpr > maxDpr + 0.01) reasons.push(`dpr ${buffer.dpr} is outside the ${tier} tier's ${minDpr}–${maxDpr}`);
    }
    if (!phase || !phase.ended) reasons.push('the reference drive did not finish');
    // The reference drive: the start, automatic, chase, traffic Low, and the preset asked for.
    if (settings.Traffic !== 'Low' || settings.Gearbox !== 'Automatic' || settings.Camera !== 'Chase' || settings['Time of day'] !== (time === 'night' ? 'Night' : 'Day'))
      reasons.push(`not the reference drive: ${JSON.stringify(settings)}`);
    if (raw.interactiveAt === null) reasons.push('the car never answered W');
    if (raw.distance < MIN_DISTANCE_M) reasons.push(`the car moved ${show(raw.distance, 1)} m, under ${MIN_DISTANCE_M} m`);
    if (traffic.failed.length > 0) reasons.push(`${traffic.failed.length} tile file(s) failed: ${traffic.failed.slice(0, 3).join(' · ')}`);
    if (failures.length > 0) reasons.push(`${failures.length} failed request(s): ${failures.slice(0, 3).join(' · ')}`);
    if (traffic.files.size < expected) reasons.push(`only ${traffic.files.size} of ${expected} tile files arrived`);
    if (!steady) reasons.push('the world was not quiet before the drive (a compile was still running)');
    if (settleNote) reasons.push(`streaming did not settle: ${settleNote}`);
    const run: FramesRun = {
      attempt,
      rejections: reasons,
      renderer,
      phases,
      distance: round(raw.distance),
      speedPeak: round(speedPeak),
      buffer,
      bufferAtReveal: raw.bufferAtReveal,
      settings,
      settle: settleNote,
      failures: [...failures],
    };
    return { run, loadingTrace, driveTrace };
  } finally {
    await close();
  }
}

/** The `?qa` run at the same place and drive: draw calls, triangles, programs, and the car's own distance. */
async function framesQaOnce(target: string): Promise<{ counts: { spawn: Counts; end: Counts }; distance: number | null; settle: string | null; renderer: string; failures: string[] }> {
  const expected = await tileFiles(target);
  const browser = await launch();
  const { page, failures, close } = await openPage(browser, { throttle: false, script: instrument, arg: { armed: false, throttleMs: THROTTLE_MS, coastMs } });
  const traffic = trackTiles(page, expected);
  try {
    const address = new URL(pinned(target));
    address.searchParams.set('qa', '');
    await page.goto(address.toString(), { waitUntil: 'load', timeout: 180_000 });
    await page.waitForFunction(() => document.body.dataset.ready === 'true', null, { timeout: 180_000 });
    const renderer = await gpuRenderer(page);
    await page.getByRole('button', { name: 'Drive out', exact: true }).click({ timeout: 120_000 });
    await page.waitForFunction(() => document.querySelector('.drive-dash') !== null && document.querySelector('.loading') === null, null, { timeout: 240_000 });
    await page.waitForFunction(() => (window as unknown as { garageWorld?: unknown }).garageWorld !== undefined, null, { timeout: 60_000 });
    await selectTime(page, time);
    const settleNote = await settle(page, traffic);
    if (settleNote) console.warn(`  (qa) ${settleNote}`);
    // The counts are the finished scene's: every tile attached and compiled, not the ones the attacher was mid-way through.
    if (!(await attached(page))) console.warn('  (qa) not every tile attached');
    await quiet(page);
    // Where the frame measurement starts: the car at rest, after the city has come in.
    const spawn = await rendererCounts(page);
    await page.evaluate(() => (window as unknown as Hook).__perfArm());
    await reached(page, () => (window as unknown as Hook).__perf.phase?.ended === true, 150_000);
    await quiet(page);
    const end = await rendererCounts(page);
    // The car's own distance over the drive: the HUD's integration has the second opinion.
    const distance =
      spawn.position && end.position ? Math.hypot(end.position[0] - spawn.position[0], end.position[2] - spawn.position[2]) : null;
    return { counts: { spawn, end }, distance: distance === null ? null : round(distance), settle: settleNote, renderer, failures: [...failures] };
  } finally {
    await close();
  }
}

async function runFrames(target: string): Promise<void> {
  console.log(`tier ${tier} (?quality=${tier}) · time ${time} · ${phone ? 'Pixel 7' : 'desktop 1512x789'} · W 4 s then coast ${seconds - 4} s · commit ${commit()}`);
  const accepted: FramesRun[] = [];
  const rejected: FramesRun[] = [];
  let traces: { loading: TraceGap; drive: TraceGap } = { loading: null, drive: null };
  while (accepted.length < Math.max(1, Number(flag('runs') ?? 1)) && rejected.length < MAX_ATTEMPTS) {
    const attempt = accepted.length + rejected.length + 1;
    const { run, loadingTrace, driveTrace } = await framesAttempt(target, traces.loading === null, attempt);
    if (run.rejections.length === 0) {
      if (loadingTrace) traces = { loading: loadingTrace, drive: driveTrace };
      accepted.push(run);
      console.log(`run ${attempt}: moved ${show(run.distance, 1)} m (peak ${show(run.speedPeak)} km/h) · drive median ${show(run.phases.drive?.frames.median, 1)} ms · gaps ${gapList(run.phases.drive?.gaps ?? [])}`);
    } else {
      console.warn(`run ${attempt} rejected — ${run.rejections.join('; ')}`);
      rejected.push(run);
    }
  }
  const counts = accepted.length > 0 ? await framesQaOnce(target) : null;
  const renderer = accepted[0]?.renderer ?? counts?.renderer ?? 'n/a';
  const file = save('frames', {
    command,
    url: pinned(target),
    tier,
    phone,
    viewport,
    time,
    seconds,
    renderer,
    commit: commit(),
    accepted,
    rejected,
    traces,
    counts,
  });
  printFramesTable(accepted, rejected, traces, counts);
  console.log(`\nwrote ${file}`);
}

function printFramesTable(accepted: FramesRun[], rejected: FramesRun[], traces: { loading: TraceGap; drive: TraceGap }, counts: Awaited<ReturnType<typeof framesQaOnce>> | null): void {
  const heading = `| tier | time | phase | seconds | frames | median | p95 | max | worst gaps (ms@ms) |`;
  console.log('\n### Frame times (ms), rAF gaps\n');
  console.log(heading);
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const run of accepted) {
    for (const [name, phase] of Object.entries(run.phases)) {
      console.log(`| ${tier} | ${time} | ${name} | ${phase.seconds} | ${phase.frames.n} | ${show(phase.frames.median, 1)} | ${show(phase.frames.p95, 1)} | ${show(phase.frames.max, 1)} | ${gapList(phase.gaps)} |`);
    }
  }
  console.log('\n### Chromium traces (frame events, the longest gap between them)\n');
  console.log('| tier | time | window | frame events used | longest gap (ms) | at (ms into the window) |');
  console.log('|---|---|---|---|---|---|');
  const row = (window: string, gap: TraceGap) =>
    `| ${tier} | ${time} | ${window} | ${gap ? `${gap.kind}, ${gap.frames}${gap.aligned ? '' : ' (unaligned)'}` : '—'} | ${gap ? show(gap.gap) : '—'} | ${gap ? show(gap.at) : '—'} |`;
  console.log(row('click → reveal + 10 s', traces.loading));
  console.log(row('interactive → end of the drive', traces.drive));
  if (counts) {
    const at = (place: string, sample: Counts) => `| ${tier} | ${time} | ${place} | ${sample.calls} | ${sample.triangles.toLocaleString('en-US')} | ${sample.programs} |`;
    console.log('\n### What the renderer drew (one `?qa` run, same start and drive)\n');
    console.log('| tier | time | place | draw calls | triangles | programs |');
    console.log('|---|---|---|---|---|---|');
    console.log(at('at rest, after streaming', counts.counts.spawn));
    console.log(at('after the drive', counts.counts.end));
    console.log(`\nthe car's own distance over the drive (\`?qa\` positions): ${counts.distance === null ? '—' : `${show(counts.distance, 1)} m`}`);
  }
  const buffer = accepted[0]?.buffer;
  if (buffer) console.log(`canvas ${buffer.width}x${buffer.height} (${buffer.cssWidth}x${buffer.cssHeight} CSS px, dpr ${buffer.dpr})`);
  if (accepted[0]) console.log(`HUD-integrated distance ${show(accepted[0].distance, 1)} m, peak ${show(accepted[0].speedPeak)} km/h · settings ${JSON.stringify(accepted[0].settings)}`);
  if (rejected.length > 0) {
    console.log('\n### Rejected runs\n');
    for (const run of rejected) console.log(`- attempt ${run.attempt}: ${run.rejections.join('; ')}`);
  }
  if (counts?.failures.length) console.log(`(${counts.failures.length} failed requests in the \`?qa\` run)`);
}

// Output ------------------------------------------------------------------------------------------------------------

function save(name: string, payload: unknown): string {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = resolve(RESULTS_DIR, `${stamp}-${name}.json`);
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  return file;
}

if (command === 'load') await runLoad(url);
else await runFrames(url);
