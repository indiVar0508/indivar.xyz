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

test('a handbrake pull turns the car and lets go of it, and a wall hit at 60 km/h neither flips nor launches', async ({ page }) => {
  const errors = await open(page);

  // Build up to 60 km/h straight, then pull the lever with a little steer for a second, let go and catch it. The steer is
  // to the RIGHT (negative): from the start lane the open carriageway is on that side, and steering left (positive) puts
  // the car over the promenade kerb into a bollard inside a second (S1b's survey: kerb 4.6 m left, 7 m of road right).
  //
  // The pull and the catch are driven in the page, on its own frames (S1c). A `page.evaluate` round trip costs a few
  // hundred milliseconds on a loaded machine, so a driver sampled from outside waits 0.6 s before countersteering — not
  // the manoeuvre this test is about, and long enough to turn any car right round. The law is the probe's (see
  // `catchSlide`): countersteer against the heading's error from the road, half a turn at most, and sample every frame.
  const pull = await page.evaluate(async (pullSeconds) => {
    const world = (window as unknown as Qa).garageWorld;
    const heading = (s: State) => {
      const [x, y, z, w] = s.turn;
      return Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
    };
    const speed = (s: State) => Math.hypot(s.velocity[0], s.velocity[2]);
    const wait = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
    world.driveTest({ throttle: 1, brake: 0, steer: 0, handbrake: 0 });
    for (let i = 0; i < 4000 && (world.carDrive()?.kmh ?? 0) <= 55; i++) await wait();
    const start = world.carState()!;
    world.driveTest({ throttle: 0, brake: 0, steer: -0.25, handbrake: 1 });
    const turning = { yaw: 0 };
    const until = performance.now() + pullSeconds * 1000;
    while (performance.now() < until) {
      const state = world.carState();
      if (state) turning.yaw = Math.max(turning.yaw, Math.abs(state.angular[1]));
      await wait();
    }
    const release = world.carState()!;
    world.driveTest({ throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    const caught: { yaw: number; speed: number }[] = [];
    const end = performance.now() + 2500;
    while (performance.now() < end) {
      const state = world.carState()!;
      const off = heading(state) - heading(start);
      const steer = Math.max(-0.5, Math.min(0.5, -2.2 * Math.atan2(Math.sin(off), Math.cos(off))));
      world.driveTest({ throttle: 0, brake: 0, steer, handbrake: 0 });
      caught.push({ yaw: state.angular[1], speed: speed(state) });
      await wait();
    }
    const swing = heading(release) - heading(start);
    return {
      turning: turning.yaw,
      turned: Math.abs(Math.atan2(Math.sin(swing), Math.cos(swing))),
      last: caught.at(-1)!,
      start,
    };
  }, 1);
  // It turns, but it is a handbrake turn and not a spin: a real yaw, and less than half a turn round by the release.
  expect(pull.turning).toBeGreaterThan(0.4);
  expect(pull.turned).toBeLessThan(Math.PI);
  // And it lets go cleanly: two and a half seconds of catching after the release, the yaw has died away and it is still
  // rolling.
  expect(Math.abs(pull.last.yaw)).toBeLessThan(0.2);
  expect(pull.last.speed).toBeGreaterThan(3);

  // Then a wall: at about 60 km/h, into the sea wall (the sea is on the car's left), and nothing may go over or into the
  // air. The run-up is along the road, so the car arrives with the speed the manoeuvre means rather than turning across a
  // 12 m strip from a standstill.
  await page.evaluate((state) => {
    const world = (window as unknown as Qa).garageWorld;
    const [x, y, z, w] = state.turn;
    const fx = 2 * (x * z + w * y);
    const fz = 1 - 2 * (x * x + y * y);
    // From the pose the handbrake run started in, 20 m back along the road, facing along it.
    world.placeCar(state.at[0] - fx * 20, state.at[2] - fz * 20, Math.atan2(fx, fz));
  }, pull.start);
  const runUp = await run(page, 3, { throttle: 1, brake: 0, steer: 0, handbrake: 0 });
  const hit = runUp.concat(await run(page, 3, { throttle: 1, brake: 0, steer: 1, handbrake: 0 }));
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
