// The vehicles read in any light (M3 V1 fix): one contact shadow under every vehicle drawn, from the poses they are
// drawn at and the ground under them; the lamps lit from the GLB's own lamp materials; and a frame budget that holds
// through a short drive, a brake and a despawn. High traffic on the desktop, Medium on the phone (High isn't offered on
// the low tier), sampled every frame so the peak — not a lucky poll — is what the budget is checked against.
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Area } from '../src/world/format';
import { areaFromDisk } from './areaJson';

type V1Qa = {
  garageWorld: {
    render(): { calls: number; triangles: number };
    shadows(): { meshes: number; calls: number; instances: number; draws: number; drawn: number };
    carDrive(): { kmh: number; gear: number } | null;
    carPosition(): [number, number, number] | null;
    carShadow(): { x: number; y: number; z: number; alpha: number } | null;
    lampScreens(behind?: number): { tail: [number, number]; tailBox: [number, number, number, number]; road: [number, number] } | null;
    groundAt(x: number, z: number): number | null;
    placeCar(x: number, z: number, yaw: number): void;
  };
  garageTraffic: {
    count(): number;
    target(): number;
    drawn(): { culled: number; near: number; wheels: number };
    nearest(kind?: string, pick?: number): { distance: number; x: number; z: number; yaw: number; kind: string; id: number } | null;
  };
  __v1: { calls: number; triangles: number; frames: number; least: number; stale: number; invisible: number; empty: number };
};

/**
 * Every frame's draw calls and triangles, kept as the highest seen; the shadow instances actually submitted (drawn) and
 * live (instances), compared with the vehicles drawn each frame; and the frames where a shadow mesh never submitted.
 */
const SAMPLE = () => {
  const stats = { calls: 0, triangles: 0, frames: 0, least: Infinity, stale: 0, invisible: 0, empty: 0 };
  (window as unknown as { __v1: typeof stats }).__v1 = stats;
  let previous = -1;
  const tick = () => {
    const world = (window as unknown as { garageWorld?: V1Qa['garageWorld'] }).garageWorld;
    const traffic = (window as unknown as { garageTraffic?: V1Qa['garageTraffic'] }).garageTraffic;
    if (world && traffic) {
      const drawn = world.render();
      const shadows = world.shadows();
      // Vehicles outside the view take no instance at all (S3: culled before the batches), shadow included.
      const vehicles = traffic.count() - traffic.drawn().culled;
      const expected = vehicles + 1;
      stats.calls = Math.max(stats.calls, drawn.calls);
      stats.triangles = Math.max(stats.triangles, drawn.triangles);
      stats.least = Math.min(stats.least, shadows.drawn);
      // The live instance count is written in the same frame as the vehicles drawn: it must be exact.
      if (shadows.instances !== expected) stats.stale++;
      // What the renderer actually submitted lags the frame by at most one (the test reads after the draw): accept the
      // current or the previous frame's vehicle count, but not a hidden mesh, a stale instance or a missing draw.
      if (shadows.drawn !== expected && shadows.drawn !== previous) stats.stale++;
      if (shadows.draws < 1) stats.invisible++;
      if (!(drawn.calls > 0 && drawn.triangles > 0)) stats.empty++;
      previous = expected;
      stats.frames++;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

async function openDrive(page: Page, query: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  return errors;
}

/** The shadows and vehicles drawn right now, read together (the instances are written in the same frame). */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const world = (window as unknown as V1Qa).garageWorld;
    const traffic = (window as unknown as V1Qa).garageTraffic;
    return { shadows: world.shadows(), vehicles: traffic.count() - traffic.drawn().culled, calls: world.render().calls };
  });

/**
 * The shadows against the vehicles drawn, over `frames` frames. Vehicles outside the view take no instance (S3 culls them
 * before the batches), so the drawn count moves with the camera and a single read cannot pair a frame's instances with what
 * the renderer submitted for the frame before. Each frame the live instances must equal that frame's vehicles + 1; what was
 * submitted must equal this frame's or the previous one's.
 */
const shadowFrames = (page: Page, frames = 40) =>
  page.evaluate(
    (frames) =>
      new Promise<{ frames: number; stale: number; instances: number; vehicles: number; draws: number; calls: number }>((resolve) => {
        const world = (window as unknown as V1Qa).garageWorld;
        const traffic = (window as unknown as V1Qa).garageTraffic;
        let [seen, stale, previous] = [0, 0, -1];
        let last = { instances: 0, vehicles: 0, draws: 0, calls: 0 };
        const tick = () => {
          const shadows = world.shadows();
          const vehicles = traffic.count() - traffic.drawn().culled;
          const expected = vehicles + 1;
          if (shadows.instances !== expected) stale++;
          // The first frame has no frame before it to be submitted from: it is read, not judged.
          if (previous >= 0 && shadows.drawn !== expected && shadows.drawn !== previous) stale++;
          previous = expected;
          last = { instances: shadows.instances, vehicles, draws: shadows.draws, calls: shadows.calls };
          if (++seen < frames) requestAnimationFrame(tick);
          else resolve({ frames: seen, stale, ...last });
        };
        requestAnimationFrame(tick);
      }),
    frames,
  );

const stats = (page: Page) => page.evaluate(() => ({ ...(window as unknown as V1Qa).__v1 }));

type Point = [number, number];

/**
 * The reddest lamp pixel inside the tail-lamp assembly's projected box (its centre is the gap between the two lamps),
 * and the mean colour of a small patch of road just behind the rear bumper. Read from the canvas the world drew.
 */
const pixels = (page: Page, points: { tailBox: [number, number, number, number]; road: Point }) =>
  page.evaluate(({ tailBox, road }) => {
    const source = document.querySelector('canvas') as HTMLCanvasElement;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [source.width, source.height];
    const context = canvas.getContext('2d')!;
    context.drawImage(source, 0, 0);
    const [x0, y0, x1, y1] = tailBox.map((n) => Math.min(Math.max(Math.round(n), 0), 4000)) as [number, number, number, number];
    const box = context.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
    let reddest: [number, number, number] = [0, 0, 0];
    let most = -Infinity;
    for (let i = 0; i < box.length; i += 4) {
      const [r, g, b] = [box[i]!, box[i + 1]!, box[i + 2]!];
      const redness = r - Math.max(g, b);
      if (redness > most) {
        most = redness;
        reddest = [r, g, b];
      }
    }
    const radius = 4;
    const size = radius * 2 + 1;
    const data = context.getImageData(Math.max(0, Math.round(road[0]) - radius), Math.max(0, Math.round(road[1]) - radius), size, size).data;
    let [r, g, b] = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      r += data[i]!;
      g += data[i + 1]!;
      b += data[i + 2]!;
    }
    const n = data.length / 4;
    return { tail: reddest, road: [r / n, g / n, b / n] as [number, number, number] };
  }, points);

const redness = ([r, g, b]: [number, number, number]) => r - Math.max(g, b);

/** The sea face in the area file, its nearest point to the spawn, and 5 m of promenade seaward of it (facing along it). */
const area: Area = areaFromDisk(process.env.GARAGE_AREA ?? resolve(import.meta.dirname, '../public/world/mumbai/area.json'));
const promenade = ((): { x: number; z: number; yaw: number } => {
  const [sx, sz] = [area.spawn.position[0], area.spawn.position[2]];
  let best = { d: Infinity, x: 0, z: 0, dx: 0, dz: 1 };
  for (let i = 0; i + 1 < area.seaface.kerb.length; i++) {
    const [x0, z0] = area.seaface.kerb[i]!;
    const [x1, z1] = area.seaface.kerb[i + 1]!;
    const [dx, dz] = [x1 - x0, z1 - z0];
    const length = Math.hypot(dx, dz);
    for (let t = 0; t <= 1; t += 0.005) {
      const [x, z] = [x0 + dx * t, z0 + dz * t];
      const d = Math.hypot(x - sx, z - sz);
      if (d < best.d) best = { d, x, z, dx: dx / length, dz: dz / length };
    }
  }
  const [seawardX, seawardZ] = [-best.dz, best.dx];
  return { x: best.x + seawardX * 5, z: best.z + seawardZ * 5, yaw: Math.atan2(best.dx, best.dz) };
})();

/** A drivable road point far from `x, z` (the QA placeCar puts the car there, so a vehicle left behind despawns). */
function farRoad(x: number, z: number): { x: number; z: number; yaw: number; distance: number } {
  let best = { x: 0, z: 0, yaw: 0, distance: -Infinity };
  for (const road of area.roads) {
    for (let i = 0; i < road.length; i++) {
      const [px, pz] = road[i]!;
      const distance = Math.hypot(px - x, pz - z);
      if (distance <= best.distance) continue;
      const [qx, qz] = road[Math.min(i + 1, road.length - 1)]!;
      best = { x: px, z: pz, yaw: Math.atan2(qx - px, qz - pz), distance };
    }
  }
  return best;
}

test('one contact shadow per vehicle drawn, two draw calls at most, and the budget held through a drive, a brake and a despawn', async ({ page }, info) => {
  test.setTimeout(420_000);
  const phone = info.project.name === 'phone';
  const target = phone ? 40 : 80;
  // High traffic isn't offered on the phone tier, so the phone drives Medium (as the plan's critique says).
  const errors = await openDrive(page, phone ? '?qa&drive&quality=low&traffic=medium' : '?qa&drive&quality=high&traffic=high');
  // The traffic targets: 80 High on the desktop, 40 Medium on the phone, and the sim reaches them.
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageTraffic.target()), { timeout: 60_000 }).toBe(target);
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageTraffic.count()), { timeout: 120_000 }).toBe(target);
  // The tiles and their shadows settle before the drive: the near set is in, and nothing is still being placed.
  await page.waitForTimeout(2000);

  const atRest = await drawn(page);
  expect(atRest.shadows.calls).toBeLessThanOrEqual(2);
  expect(atRest.shadows.meshes).toBeLessThanOrEqual(2);
  // The car's shadow and every drawn vehicle's: one each, no more; and the renderer really submitted them.
  expect(atRest.shadows.instances).toBe(atRest.vehicles + 1);
  const restFrames = await shadowFrames(page);
  expect(restFrames.stale, 'at rest, every frame has one shadow instance per vehicle drawn, and the renderer submitted them').toBe(0);
  expect(atRest.shadows.draws).toBeGreaterThanOrEqual(1);

  await page.evaluate(SAMPLE);
  // A short drive: rolling, then a few seconds of it, with the traffic around the car.
  await page.keyboard.press('r');
  await page.keyboard.down('w');
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageWorld.carDrive()?.kmh ?? 0), { timeout: 30_000 }).toBeGreaterThan(20);
  // Brake while moving: the brake lights and the spill must not add a stale shadow or a missing draw.
  await page.keyboard.down('s');
  await page.waitForTimeout(700);
  await page.keyboard.up('s');
  const during = await drawn(page);
  expect(during.shadows.calls).toBeLessThanOrEqual(2);
  expect(during.shadows.instances).toBe(during.vehicles + 1);

  // Leave a vehicle far behind: the QA placeCar puts the car on a road more than 600 m away (holding W off the road
  // runs into the sea wall, so this is what makes the despawn deterministic), and the traffic sim drops it.
  const leaving = await page.evaluate(() => (window as unknown as V1Qa).garageTraffic.nearest(undefined, -1));
  expect(leaving).not.toBeNull();
  const id = leaving!.id;
  const away = farRoad(leaving!.x, leaving!.z);
  expect(away.distance).toBeGreaterThan(700);
  await page.keyboard.up('w');
  await page.evaluate(({ x, z, yaw }) => (window as unknown as V1Qa).garageWorld.placeCar(x, z, yaw), away);
  await expect
    .poll(() => page.evaluate((id) => (window as unknown as V1Qa).garageTraffic.nearest(undefined, 1000 + id), id), { timeout: 30_000 })
    .toBeNull();
  await page.waitForTimeout(1000);

  // Once the new road's traffic has settled, every drawn vehicle has exactly one submitted shadow instance.
  await expect
    .poll(async () => {
      const final = await shadowFrames(page, 20);
      return final.stale === 0 && final.draws >= 1;
    }, { timeout: 60_000 })
    .toBe(true);

  const sampled = await stats(page);
  expect(sampled.frames).toBeGreaterThan(30);
  // The budget: no frame over 350 draw calls or 600k triangles, and positive renderer statistics every frame.
  expect(sampled.calls, 'peak draw calls').toBeLessThanOrEqual(350);
  expect(sampled.triangles, 'peak triangles').toBeLessThanOrEqual(600_000);
  expect(sampled.calls, 'draw calls were sampled').toBeGreaterThan(0);
  expect(sampled.triangles, 'triangles were sampled').toBeGreaterThan(0);
  expect(sampled.empty, 'frames with zero renderer statistics').toBe(0);
  expect(sampled.invisible, 'frames where a shadow mesh never submitted').toBe(0);
  expect(sampled.stale, 'frames with the wrong shadow instance count').toBe(0);
  expect(sampled.least).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('draws the contact shadows under the traffic with one call, and under the car with another', async ({ page }, info) => {
  test.setTimeout(300_000);
  const phone = info.project.name === 'phone';
  const target = phone ? 40 : 80;
  // Traffic off: only the car and its shadow, so the two meshes can be told apart. No forced High on a phone.
  const errors = await openDrive(page, phone ? '?qa&drive&quality=low&traffic=off' : '?qa&drive&quality=high&traffic=off');
  await page.waitForTimeout(1000);
  const shadows = await page.evaluate(() => (window as unknown as V1Qa).garageWorld.shadows());
  expect(shadows).toMatchObject({ meshes: 2, calls: 1, instances: 1, draws: 1, drawn: 1 });
  // Back on: the traffic's own mesh joins it, still one call for all of them.
  await page.keyboard.press('Escape');
  await page.getByRole('region', { name: 'Settings' }).getByRole('group', { name: 'Traffic' }).getByRole('button', { name: phone ? 'Medium' : 'High', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageTraffic.target()), { timeout: 60_000 }).toBe(target);
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageTraffic.count()), { timeout: 120_000 }).toBe(target);
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageWorld.shadows().calls), { timeout: 60_000 }).toBe(2);
  const both = await shadowFrames(page);
  expect(both.stale).toBe(0);
  expect(both.draws).toBe(2);
  expect(errors).toEqual([]);
});

test('the tail lamps glow red, and brighter and redder when braking at Night, with the road behind them', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await openDrive(page, '?qa&drive&quality=low&traffic=off');
  await page.keyboard.press('Escape');
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Night', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(2500);

  // The road patch 2.3 m behind the car's centre: past the rear bumper (2.2 m, so on road and not under the car) and on the
  // brake's spill (0.75–4.95 m behind the centre), whose bright body is at 1.9–2.7 m. Two and a half metres was inside the
  // frame only while the car was still fast (INT2fix 4): SF2's sea bias lifts the camera and drops its look-at while the
  // car is slow, and the point slid below the canvas's bottom edge as the car slowed — where the pixel probe read
  // transparent black and the road looked unlit. The brake is tried at road speed, where the driving camera shows it.
  const points = () => page.evaluate(() => (window as unknown as V1Qa).garageWorld.lampScreens(2.3));
  // Rolling at road speed, nothing on the pedals: the tail lamps are lit by the lamps' level alone. The brake is tried at
  // a driving speed (INT2fix 4): at 25 km/h SF2's sea bias still holds the camera in its rest pose — 0.8 m higher with its
  // look-at 0.5 m lower — and the road the sample reads (2.5 m behind the car's centre, the middle of the brake's spill) is
  // 14 px below the bottom edge of the canvas, where the pixel probe read transparent black and the road looked unlit. Above
  // 40 km/h the bias is gone, the camera is the driving camera, and the spill is in frame on every run.
  await page.keyboard.press('r');
  await page.keyboard.down('w');
  await expect.poll(() => page.evaluate(() => (window as unknown as V1Qa).garageWorld.carDrive()?.kmh ?? 0), { timeout: 40_000 }).toBeGreaterThan(60);
  await page.keyboard.up('w');
  await page.waitForTimeout(120);
  const coastPoints = await points();
  expect(coastPoints).not.toBeNull();
  // The sample has to be on the canvas: a point past its bottom edge reads transparent black, not road.
  const canvas = () => page.evaluate(() => { const c = document.querySelector('canvas') as HTMLCanvasElement; return { width: c.width, height: c.height }; });
  const onScreen = async (label: string) => {
    const [size, at] = [await canvas(), (await points())!.road];
    expect(at[0], `${label}: the road sample is on the canvas, x`).toBeGreaterThan(4);
    expect(at[0], `${label}: the road sample is on the canvas, x`).toBeLessThan(size.width - 4);
    expect(at[1], `${label}: the road sample is on the canvas, y`).toBeGreaterThan(4);
    expect(at[1], `${label}: the road sample is on the canvas, y`).toBeLessThan(size.height - 4);
  };
  await onScreen('coasting');
  const coast = await pixels(page, coastPoints!);

  // The brake held while still moving (the automatic box turns the car round only at a standstill). The sample is read
  // 120 ms after the brake goes on, not 320 (INT2fix rerun 4): while the car slows, the chase camera closes on it — the
  // road 2.3 m behind the car slides down the frame at about 0.4 px/ms — so after 320 ms of braking it sat at row 842–888
  // of 855–900 and in 2 of 5 runs went past the bottom edge, where the probe reads transparent black (redness 0). At
  // 120 ms the brake's spill is already at full redness on the road (88–97 against coasting's 25) and the driving camera
  // still holds it in frame (rows 770–803).
  await page.keyboard.down('s');
  await page.waitForTimeout(120);
  const brakePoints = await points();
  expect(brakePoints).not.toBeNull();
  await onScreen('braking');
  const brake = await pixels(page, brakePoints!);
  await page.keyboard.up('s');
  await page.keyboard.up('w');

  // The real lamps: the lamp's own screen position gets redder and brighter, not a bar on the bumper.
  expect(redness(brake.tail), `tail red ${redness(brake.tail)} vs ${redness(coast.tail)}`).toBeGreaterThan(redness(coast.tail) + 8);
  expect(brake.tail[0]).toBeGreaterThan(coast.tail[0] + 8);
  // And the road just behind the car catches the brake's spill, separately from the lamps.
  expect(redness(brake.road), `road red ${redness(brake.road)} vs ${redness(coast.road)}`).toBeGreaterThan(redness(coast.road) + 3);
  expect(errors).toEqual([]);
});

test('the car’s shadow follows the promenade’s raised ground, not y = 0.02', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await openDrive(page, '?qa&drive&quality=low&traffic=off');
  await page.evaluate(({ x, z, yaw }) => (window as unknown as V1Qa).garageWorld.placeCar(x, z, yaw), promenade);
  await expect
    .poll(() => page.evaluate(({ x, z }) => (window as unknown as V1Qa).garageWorld.groundAt(x, z), promenade), { timeout: 60_000 })
    .toBeGreaterThan(0.05);
  await page.waitForTimeout(2000);
  const { shadow, ground, car } = await page.evaluate(
    ({ x, z }) => ({
      shadow: (window as unknown as V1Qa).garageWorld.carShadow(),
      ground: (window as unknown as V1Qa).garageWorld.groundAt(x, z),
      car: (window as unknown as V1Qa).garageWorld.carPosition(),
    }),
    promenade,
  );
  expect(ground).toBeGreaterThan(0.05);
  expect(car![1]).toBeGreaterThan(0.05);
  expect(shadow).not.toBeNull();
  // The decal is on the promenade, a small bias above it: not the fixed 0.02 of the road.
  expect(shadow!.y).toBeGreaterThan(0.05);
  expect(shadow!.y - ground!).toBeGreaterThan(0);
  expect(shadow!.y - ground!).toBeLessThan(0.06);
  expect(shadow!.alpha).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
});
