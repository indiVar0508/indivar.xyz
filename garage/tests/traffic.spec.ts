// Traffic on the road (plan M2 T2): the worker's vehicles around the car, the setting, the bump, and leaving and coming back.
import { expect, test, type Page } from '@playwright/test';
import { forward } from '../src/world/format';

type TrafficQa = {
  garageTraffic: {
    count(): number;
    target(): number;
    state(): string;
    workers(): { started: number; terminated: number };
    nearest(kind?: string, pick?: number): { distance: number; x: number; z: number; yaw: number; kind: string; id: number; speed: number } | null;
    distances(): number[];
    ahead(range?: number): number;
    carSpeed(): number;
    shoved(): number;
    ram(kind?: string, gap?: number, speed?: number, pick?: number, steps?: number): boolean;
    recording(): { id: number; done: boolean; rows: { speed: number; gap: number; off: number; touching: string[]; bodiless: number[]; carTouching: string[]; body: string }[] };
    resets(): { all: number; inView: number; adopts: number };
    displace(metres: number): number;
    shoves(): number[][];
    bodies(): { active: number; made: number; strays: number };
  };
  garageTrafficWorkers(): { started: number; terminated: number };
  garageWorld: { carPosition(): [number, number, number] | null };
  garageDrive: { mount(): void; unmount(): void };
};

async function open(page: Page, query = '?qa&drive'): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  return errors;
}

/**
 * Every animation frame from the page's first: whether the world was ready, and how near the nearest vehicle was (INT2fix
 * 2). The opening kaali-peeli is seeded 55 m behind the car and closes at about 14 m/s, so the start's 20 m clearance is
 * true from the ready mark for about two and a half seconds and false after that. A read made by the runner after `open`,
 * a count poll and two half-second waits is not pinned to any of those moments: it measured 14.9 m once in a full run.
 * Recording in the page pins the measurement to the frame the world became ready.
 */
const NEAR = () => {
  const rows: { at: number; ready: boolean; nearest: number }[] = [];
  (window as unknown as { __near: typeof rows }).__near = rows;
  const tick = () => {
    // The traffic's handle is not there for the first frames of the world, and a frame between two of its snapshots can
    // throw: neither may end the record, so every frame is guarded and every frame schedules the next.
    try {
      const traffic = (window as unknown as { garageTraffic?: { distances(): number[] } }).garageTraffic;
      if (traffic && document.body) {
        const distances = traffic.distances();
        rows.push({ at: performance.now(), ready: document.body.dataset.worldReady === 'true', nearest: distances.length ? Math.min(...distances) : Infinity });
      }
    } catch {
      // not this frame
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/**
 * The nearest vehicle at the ready mark and over the second after it, from the page's own record: the first sixty frames
 * after the ready frame, which is the first second of the world's own time. (A wall-clock second is not: the reveal stalls
 * one frame for about 1.2 s right after the ready mark — measured here — and the traffic's clock is the frames'.)
 */
const atStart = (page: Page) =>
  page.evaluate(() => {
    const rows = (window as unknown as { __near?: { at: number; ready: boolean; nearest: number }[] }).__near ?? [];
    const first = rows.findIndex((row) => row.ready);
    if (first < 0) return null;
    // The clearance the reveal promises: from the ready frame to a second after it. The reveal's own last frame comes
    // about 1.2 s after the ready one (one long frame), so this window is the ready frame itself and whatever follows it
    // inside the second; the design's margins are 35 m for a seeded vehicle (oncoming traffic closes 10 m a second) and
    // 55 m for the opening taxi (14 m/s), so both leave 20 m untouched here. Measured, the opening taxi is 26 m away at
    // two seconds — past this window — which is exactly why the window cannot be longer and the read cannot be later.
    const start = rows[first]!.at;
    const after = rows.filter((row) => row.at >= start && row.at <= start + 1000).map((row) => row.nearest);
    return { frames: after.length, ready: rows[first]!.nearest, least: Math.min(...after) };
  });

const traffic = <T>(page: Page, read: (t: TrafficQa['garageTraffic']) => T) =>
  page.evaluate((fn) => new Function('t', `return (${fn})(t)`)((window as unknown as TrafficQa).garageTraffic) as T, read.toString());
const count = (page: Page) => traffic(page, (t) => t.count());
const workers = (page: Page) => page.evaluate(() => (window as unknown as TrafficQa).garageTrafficWorkers());
const car = async (page: Page) => (await page.evaluate(() => (window as unknown as TrafficQa).garageWorld.carPosition()))!;

/** The id of the nearest taxi ahead of the car along the baked spawn's heading: the one a bump test drives into. */
async function aheadTaxi(page: Page): Promise<number> {
  const { spawn } = (await (await page.request.get('world/mumbai/area.json')).json()) as { spawn: { heading: number } };
  const [fx, fz] = forward(spawn.heading);
  return page.evaluate(
    ({ fx, fz }) => {
      const car = (window as unknown as TrafficQa).garageWorld.carPosition();
      if (!car) return -1;
      for (let i = 0; i < 80; i++) {
        const taxi = (window as unknown as TrafficQa).garageTraffic.nearest('taxi', i);
        if (!taxi) break;
        const [dx, dz] = [taxi.x - car[0], taxi.z - car[2]];
        const d = Math.hypot(dx, dz);
        if (d > 1e-6 && (dx * fx + dz * fz) / d > 0.2) return taxi.id;
      }
      return -1;
    },
    { fx, fz },
  );
}

async function choose(page: Page, name: string): Promise<void> {
  const settings = page.getByRole('region', { name: 'Settings' });
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
  await settings.getByRole('group', { name: 'Traffic' }).getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
}

test('shows about 15 vehicles around the car on Low, none within 20 m of the start, with no console errors', async ({ page }) => {
  await page.addInitScript(NEAR);
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  const near = await traffic(page, (t) => t.distances());
  expect(near.length).toBeLessThanOrEqual(15);
  expect(near.filter((d) => d <= 450).length).toBeGreaterThanOrEqual(10);
  expect(await traffic(page, (t) => t.target())).toBe(15);
  expect(await traffic(page, (t) => t.state())).toBe('running');
  expect(await workers(page)).toEqual({ started: 1, terminated: 0 });
  // Nothing was within 20 m of the start pose at the ready mark, nor over the second after it: the clearance the reveal
  // promises, measured where it holds (see NEAR: the opening taxi closes 14 m a second from 55 m back). The reveal stalls
  // one frame for about a second after the ready mark, so the record is read once it holds the frames that follow it.
  await expect
    .poll(() => page.evaluate(() => {
      const rows = (window as unknown as { __near?: { ready: boolean }[] }).__near ?? [];
      const first = rows.findIndex((row) => row.ready);
      return first < 0 ? 0 : rows.length - first;
    }), { timeout: 60_000 })
    .toBeGreaterThan(30);
  const start = await atStart(page);
  expect(start, 'the page recorded the frame the world was ready').not.toBeNull();
  expect(start!.frames, 'frames in the first second after the ready mark').toBeGreaterThanOrEqual(1);
  expect(start!.ready, 'the nearest vehicle at the ready mark').toBeGreaterThan(20);
  expect(start!.least, 'the nearest vehicle over the second after it').toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('Off shows none and starts no worker', async ({ page }) => {
  const errors = await open(page, '?qa&drive&traffic=off');
  await page.waitForTimeout(2000);
  expect(await count(page)).toBe(0);
  expect(await traffic(page, (t) => t.state())).toBe('off');
  expect(await workers(page)).toEqual({ started: 0, terminated: 0 });
  expect(await traffic(page, (t) => t.bodies())).toEqual({ active: 0, made: 0, strays: 0 });
  expect(errors).toEqual([]);
});

test('changes live: High, then Off, then Low (a phone has no High, and takes Medium)', async ({ page }, testInfo) => {
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  const phone = testInfo.project.name === 'phone';
  await page.keyboard.press('Escape');
  const group = page.getByRole('region', { name: 'Settings' }).getByRole('group', { name: 'Traffic' });
  await expect(group.getByRole('button', { name: 'Low', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(group.getByRole('button', { name: 'High', exact: true })).toHaveCount(phone ? 0 : 1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Settings' })).toHaveCount(0);
  const top = phone ? 'Medium' : 'High';
  await choose(page, top);
  expect(await traffic(page, (t) => t.target())).toBe(phone ? 40 : 80);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(phone ? 30 : 60);
  expect(await count(page)).toBeLessThanOrEqual(phone ? 40 : 80);
  // A body for each vehicle, no more (read together, since the count changes as the sim fills).
  await expect.poll(() => traffic(page, (t) => t.bodies().active - t.count())).toBe(0);
  await choose(page, 'Off');
  await expect.poll(() => count(page)).toBe(0);
  expect(await traffic(page, (t) => t.state())).toBe('off');
  expect(await workers(page)).toEqual({ started: 1, terminated: 1 });
  const asleep = await traffic(page, (t) => t.bodies());
  expect(asleep.active).toBe(0);
  await choose(page, 'Low');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await count(page)).toBeLessThanOrEqual(15);
  expect(await workers(page)).toEqual({ started: 2, terminated: 1 });
  // The pool is reused, not grown: Low's vehicles took the bodies High had made and Off put to sleep.
  expect((await traffic(page, (t) => t.bodies())).made).toBe(asleep.made);
  expect(errors).toEqual([]);
});

test('the world opens with traffic in view: at High, 3 or more vehicles within 200 m ahead at once', async ({ page }) => {
  const errors = await open(page, '?qa&drive&traffic=high');
  // Ready waited for the first snapshot, so they are there from the first frame.
  expect(await traffic(page, (t) => t.ahead(200))).toBeGreaterThanOrEqual(3);
  expect(Math.min(...(await traffic(page, (t) => t.distances())))).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('driving into a taxi at 50 km/h shoves it and slows the car, which keeps rolling: a bump, not a wall', async ({ page }) => {
  type Row = { speed: number; gap: number; off: number; touching: string[]; bodiless: number[]; body: string };
  const errors = await open(page, '?qa&drive&traffic=high&trafficSeed=7');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(40);
  // The whole city is in first: the taxi may be on a tile still pending, whose stand-in floor has walls along its coast.
  await expect
    .poll(() => page.evaluate(() => { const a = (window as unknown as { garageArea: { attachedTiles(): number; totalTiles(): number } }).garageArea; return a.attachedTiles() === a.totalTiles(); }), { timeout: 120_000 })
    .toBe(true);
  const target = await aheadTaxi(page);
  expect(target, 'a taxi ahead of the start').toBeGreaterThanOrEqual(0);
  expect(await page.evaluate((id) => (window as unknown as TrafficQa).garageTraffic.ram('taxi', 12, 13.9, 1000 + id, 420), target)).toBe(true);
  // The recorder reads the car and the taxi after every physics step (not the page's frames, which a loaded machine drops).
  await expect.poll(() => traffic(page, (t) => t.recording().done), { timeout: 60_000 }).toBe(true);
  const { rows, id } = await traffic(page, (t) => t.recording());
  const hit = rows.findIndex((row: Row) => row.touching.includes('car'));
  expect(hit).toBeGreaterThan(0);
  const before = rows[hit - 1]!.speed;
  const after = rows[hit + 15]!.speed;
  const worst = Math.max(...rows.map((row: Row) => row.off));
  const touched = [...new Set(rows.flatMap((row: Row) => row.touching))].join(',');
  const resets = await traffic(page, (t) => t.resets());
  console.log(`BUMP taxi ${id}: ${(before * 3.6).toFixed(1)} km/h, 0.25 s after first contact ${(after * 3.6).toFixed(1)} km/h, taxi at most ${worst.toFixed(2)} m off its pose, touched ${touched}, resets ${resets.all} (${resets.inView} in view)`);
  // A bump: a quarter of a second after the first touch the car still has at least 40% of the speed it came with.
  expect(after).toBeGreaterThanOrEqual(before * 0.4);
  expect(before).toBeGreaterThan(10);
  // The taxi is shoved and comes back: it never goes more than 6 m from its lane.
  expect(worst).toBeLessThanOrEqual(6);
  expect(Math.max(...rows.map((row: Row) => row.speed))).toBeLessThan(25);
  expect(resets.inView).toBe(0);
  expect(errors).toEqual([]);
});

test('a stopped taxi is bumped and the car keeps rolling for seconds after, with no stop against a body that is not there', async ({ page }) => {
  type Row = { speed: number; touching: string[]; carTouching: string[] };
  const errors = await open(page, '?qa&drive&traffic=high&trafficSeed=7');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(40);
  await expect
    .poll(() => page.evaluate(() => { const a = (window as unknown as { garageArea: { attachedTiles(): number; totalTiles(): number } }).garageArea; return a.attachedTiles() === a.totalTiles(); }), { timeout: 120_000 })
    .toBe(true);
  // A taxi ahead of the start, one standing in the road (or at a dead end): a square hit at 50 km/h. An ahead taxi is
  // chosen because the old slowest-of-six pick could be one on another carriageway from S2's mid-bay start.
  const target = await aheadTaxi(page);
  expect(target, 'a taxi ahead of the start').toBeGreaterThanOrEqual(0);
  expect(await page.evaluate((id) => (window as unknown as TrafficQa).garageTraffic.ram('taxi', 12, 13.9, 1000 + id, 600), target)).toBe(true);
  await expect.poll(() => traffic(page, (t) => t.recording().done), { timeout: 90_000 }).toBe(true);
  const { rows } = await traffic(page, (t) => t.recording());
  const hit = rows.findIndex((row: Row) => row.touching.includes('car'));
  expect(hit).toBeGreaterThan(0);
  const before = rows[hit - 1]!.speed;
  // The car drives on, with nobody at the throttle, for ten seconds: a wall, a lamp post or a slow vehicle ahead are stops, and fair ones.
  // What may not happen is a stop in a tenth of a second against something that is not there: it loses half its speed within 6 steps.
  // A stop against a real body is fair: a wall, a lamp post, or a traffic vehicle with a placed body (a shoved one may sit
  // metres off its pose until the runner resets it at 20 m). What may not happen is a stop against something that is not
  // there: a stale traffic body (its vehicle has no placed body), or any other collider. Placed traffic contacts read
  // `traffic:<id>(off x,v y)`; stale ones read `traffic:<id>(stale)`.
  const fair = (what: string) => what === 'static' || what === 'lamp' || (what.startsWith('traffic:') && what.includes('(off '));
  const stops = rows.filter((row: Row, i: number) => i > hit + 15 && row.speed < rows[i - 6]!.speed * 0.5 && row.carTouching.some((t) => !fair(t)));
  console.log(`ROLL ${(before * 3.6).toFixed(1)} km/h before, dead stops ${JSON.stringify(stops.slice(0, 2).map((row: Row) => row.carTouching))}`);
  expect(stops).toEqual([]);
  expect((await traffic(page, (t) => t.bodies())).strays).toBe(0);
  expect(errors).toEqual([]);
});

test('a vehicle the car is not near that finds itself 8 m off its pose is back on it within half a second', async ({ page }) => {
  const errors = await open(page, '?qa&drive&traffic=high&trafficSeed=7');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(40);
  // Someone has to come within 25 m and so have a body: the car drives along until one has.
  await page.keyboard.down('w');
  let id = -1;
  await expect
    .poll(async () => (id = await page.evaluate(() => (window as unknown as TrafficQa).garageTraffic.displace(8))), { timeout: 60_000 })
    .toBeGreaterThan(0);
  await page.keyboard.up('w');
  await page.waitForTimeout(500);
  const rows = await traffic(page, (t) => t.shoves());
  const mine = rows.find((row: number[]) => row[0] === id)!;
  console.log(`DISPLACED vehicle ${id}: ${mine[1]} m off its pose after 0.5 s`);
  expect(mine[1]!).toBeLessThanOrEqual(3.5);
  expect(errors).toEqual([]);
});

test('leaving the world ends the worker, and coming back starts a new one', async ({ page }) => {
  const errors = await open(page);
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await workers(page)).toEqual({ started: 1, terminated: 0 });
  await page.evaluate(() => (window as unknown as TrafficQa).garageDrive.unmount());
  await expect.poll(() => workers(page)).toEqual({ started: 1, terminated: 1 });
  await page.evaluate(() => (window as unknown as TrafficQa).garageDrive.mount());
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(12);
  expect(await workers(page)).toEqual({ started: 2, terminated: 1 });
  expect(errors).toEqual([]);
});

test('keeps traffic on the carriageway and its bodies on their poses while the car drives along Marine Drive', async ({ page }) => {
  test.setTimeout(300_000);
  type Pavement = { vehicles: number; over: number; at: [number, string, number, number][] };
  const errors = await open(page, '?qa&drive&quality=low&traffic=medium');
  await expect.poll(() => count(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(20);
  const apartAt = new Map<number, number>(); // the last time each vehicle was within reach of the car, ms
  const violated = new Map<number, string>();
  let [vehicles, over, lag, off] = [0, 0, 0, 0];
  const seen: [number, string, number, number][] = [];
  const t0 = Date.now();
  await page.keyboard.down('w');
  for (let k = 0; k < 40; k++) {
    await page.waitForTimeout(500);
    const now = Date.now() - t0;
    const sample = await page.evaluate(() => {
      const t = (window as unknown as TrafficQa).garageTraffic as unknown as { pavement(range: number): Pavement; shoves(): number[][]; lag(): number };
      return { pavement: t.pavement(150), shoves: t.shoves(), lag: t.lag() };
    });
    lag = Math.max(lag, sample.lag);
    off = Math.max(off, ...(sample.shoves as number[][]).map((row) => row[1]!));
    vehicles += sample.pavement.vehicles;
    over += sample.pavement.over;
    seen.push(...sample.pavement.at);
    for (const [id, off, bodySpeed, simSpeed, apart] of sample.shoves as [number, number, number, number, number][]) {
      if (apart! <= 8) apartAt.set(id!, now);
      if (off! > 5 && now - (apartAt.get(id!) ?? -Infinity) > 2_000 && !violated.has(id!)) violated.set(id!, `off ${off} m (body ${bodySpeed} m/s, sim ${simSpeed} m/s) at ${(now / 1000).toFixed(1)} s, car ${apart} m, physics clock ${sample.lag.toFixed(0)} ms behind`);
    }
  }
  await page.keyboard.up('w');
  const share = over / Math.max(1, vehicles);
  console.log(`vehicles within 150 m over pavement: ${over} of ${vehicles} samples (${(100 * share).toFixed(2)}%); bodies more than 5 m off their pose: ${[...violated].join('; ') || 'none'}; most off ${off} m, physics clock up to ${lag.toFixed(0)} ms behind; first over: ${JSON.stringify(seen.slice(0, 5))}`);
  expect(vehicles).toBeGreaterThan(200);
  // Lanes on the pavement put 3.35% of samples there; on the carriageway, junction corners alone reach up to ~1%.
  expect(share).toBeLessThanOrEqual(0.02);
  expect([...violated]).toEqual([]);
  expect(errors).toEqual([]);
});
