// Handling, from the driving seat (task S1): the two things the owner felt were out of control. A handbrake must turn the
// car and let it go again, and a wall must never throw the car into the air or onto its roof. The numbers come from the
// car's own body (`garageWorld.carState`), sampled each frame; the manoeuvres are driven by the scripted driver the probe
// also uses (`garageWorld.driveTest`), so the same inputs reach the crate at every step whatever the frame rate.
import { expect, test, type Page } from '@playwright/test';

type State = { at: [number, number, number]; turn: [number, number, number, number]; velocity: [number, number, number]; angular: [number, number, number] };
type Qa = {
  garageWorld: {
    carState(): State | null;
    driveTest(inputs: { throttle: number; brake: number; steer: number; handbrake: number } | null): void;
    placeCar(x: number, z: number, yaw: number): void;
    carDrive(): { kmh: number; gear: number; rpm: number } | null;
  };
};

const qa = <T>(page: Page, read: (w: Qa['garageWorld']) => T) =>
  page.evaluate((fn) => new Function('w', `return (${fn})(w)`)((window as unknown as Qa).garageWorld) as T, read.toString());

/** The car's roll and pitch (deg) and how far its origin is above the road, from its own turn. */
function attitude({ turn: [x, y, z, w], at }: State) {
  const left = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
  const up = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  const forward = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  const deg = (rad: number) => (rad * 180) / Math.PI;
  return { roll: deg(Math.atan2(left[1]!, up[1]!)), pitch: deg(Math.atan2(-forward[1]!, up[1]!)), height: at[1], heading: Math.atan2(forward[0]!, forward[2]!) };
}

const speed = (s: State) => Math.hypot(s.velocity[0], s.velocity[2]);

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./?qa&drive&quality=low&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  return errors;
}

/** Holds the scripted pedals for `seconds`, sampling the car from here (not from inside the page: a page that waits on
 *  its own frames is a page the browser may decide to slow down). */
async function run(page: Page, seconds: number, inputs: { throttle: number; brake: number; steer: number; handbrake: number }): Promise<State[]> {
  await page.evaluate((i) => (window as unknown as Qa).garageWorld.driveTest(i as Parameters<Qa['garageWorld']['driveTest']>[0]), inputs);
  const seen: State[] = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const state = await page.evaluate(() => (window as unknown as Qa).garageWorld.carState());
    if (state) seen.push(state);
    await page.waitForTimeout(150);
  }
  return seen;
}

/** The driver after the release: countersteers against the heading's error from the road it set off along (the probe's
 *  catch, SDD/scripts/handling-probe.mjs), half a turn at most, no pedals, sampling every 50 ms. A car whose wheel is
 *  held keeps turning at v/R, so a test that wants the yaw gone must straighten, as a driver does. */
async function catchSlide(page: Page, road: State, seconds: number): Promise<State[]> {
  const yaw = attitude(road).heading;
  const seen: State[] = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const state = await page.evaluate(() => (window as unknown as Qa).garageWorld.carState());
    let steer = 0;
    if (state) {
      seen.push(state);
      const off = attitude(state).heading - yaw;
      steer = Math.max(-0.5, Math.min(0.5, -2.2 * Math.atan2(Math.sin(off), Math.cos(off))));
    }
    await page.evaluate((i) => (window as unknown as Qa).garageWorld.driveTest(i), { throttle: 0, brake: 0, steer, handbrake: 0 });
    await page.waitForTimeout(50);
  }
  return seen;
}

test('a handbrake pull turns the car and lets go of it, and a wall hit at 60 km/h neither flips nor launches', async ({ page }) => {
  const errors = await open(page);

  // Build up to 60 km/h straight, then pull the lever with a little steer for a second, let go and catch it. The steer is
  // to the RIGHT (negative): from the start lane the open carriageway is on that side, and steering left (positive) puts
  // the car over the promenade kerb into a bollard inside a second (S1b's survey: kerb 4.6 m left, 7 m of road right).
  await page.evaluate(() => (window as unknown as Qa).garageWorld.driveTest({ throttle: 1, brake: 0, steer: 0, handbrake: 0 }));
  await expect.poll(async () => (await qa(page, (w) => w.carDrive()?.kmh ?? 0)), { timeout: 30_000 }).toBeGreaterThan(55);
  const start = (await qa(page, (w) => w.carState()))!;
  const during = await run(page, 1, { throttle: 0, brake: 0, steer: -0.25, handbrake: 1 });
  const turning = Math.max(...during.map((s) => Math.abs(s.angular[1])));
  const after = await catchSlide(page, start, 2);
  const release = (await qa(page, (w) => w.carState()))!;
  // Wrapped to (−π, π]: two headings either side of ±π differ by a little, not by nearly a full turn.
  const swing = attitude(release).heading - attitude(start).heading;
  const turned = Math.abs(Math.atan2(Math.sin(swing), Math.cos(swing)));
  // It turns, but it is a handbrake turn and not a spin: some yaw, a slide that is still a slide.
  expect(turning).toBeGreaterThan(0.4);
  expect(turned).toBeLessThan(Math.PI);
  // And it lets go cleanly: two seconds of catching after the release, the yaw has died away and it is still rolling.
  const last = Math.abs(after.at(-1)!.angular[1]);
  expect(last).toBeLessThan(0.2);
  expect(speed(after.at(-1)!)).toBeGreaterThan(3);
  void release;

  // Then a wall: at 60 km/h, into the sea wall, and nothing may go over or into the air.
  await page.evaluate(() => {
    const world = (window as unknown as Qa).garageWorld;
    const state = world.carState()!;
    const [x, y, z, w] = state.turn;
    const fx = 2 * (x * z + w * y);
    const fz = 1 - 2 * (x * x + y * y);
    // Across the road, toward the sea (the sea is on the car's left), from 40 m back for a run-up.
    world.placeCar(state.at[0] - fz * 40, state.at[2] + fx * 40, Math.atan2(fx, fz) + Math.PI / 2);
  });
  await page.evaluate(() => (window as unknown as Qa).garageWorld.driveTest({ throttle: 1, brake: 0, steer: 0, handbrake: 0 }));
  const hit = await run(page, 6, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
  const worst = hit.map(attitude);
  const fastest = Math.max(...hit.map(speed));
  const lost = hit.findIndex((s, i) => i > 0 && speed(hit[i - 1]!) - speed(s) > 5);
  // It reached the wall (or something as solid), it never climbed it, and it never rolled over.
  expect(fastest).toBeGreaterThan(12);
  expect(lost).toBeGreaterThan(0);
  expect(Math.max(...worst.map((a) => Math.abs(a.roll)))).toBeLessThan(45);
  expect(Math.max(...worst.map((a) => a.height))).toBeLessThan(0.6);
  await page.evaluate(() => (window as unknown as Qa).garageWorld.driveTest(null));
  expect(errors).toEqual([]);
});
