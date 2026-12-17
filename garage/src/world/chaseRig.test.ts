import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BLEND, BUMPER, BUMPER_FOV, CHASE, CHASE_FOV, CHASE_PORTRAIT, LAG, SHAKE, blendOf, bumper, chase, createBumper, createRig, damp, fovAt, headingOf, lagAt, placedFor, shakeAt, shakeSize, shortest, type CarMotion, type ChaseRig } from './chaseRig';

const FRAME = 1 / 60;
/** A 20° slide: the car's travel, off its nose. */
const SLIP = (20 * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;
const about = (actual: Vector3, expected: [number, number, number]) => expect(actual.toArray().map((v) => +v.toFixed(6))).toEqual(expected);

/** A car at `at`, its nose `heading` radians round from +z, moving at `velocity` (m/s). */
function car(at: [number, number, number], heading: number, velocity: [number, number, number] = [0, 0, 0]): CarMotion {
  return { at: new Vector3(...at), heading, velocity: new Vector3(...velocity) };
}
/** The rig after `seconds` of a car held in one state, at `fps` frames a second: the first frame snaps it into place. */
function settle(motion: CarMotion, seconds = 6, fps = 60): ChaseRig {
  const rig = chase(createRig(), motion, 1 / fps);
  for (let n = Math.round(seconds * fps); n > 1; n--) chase(rig, motion, 1 / fps);
  return rig;
}
/** The camera's yaw as a heading (0 faces +z): the way it looks, which is the way it sits behind the car. */
const yawOf = (rig: ChaseRig) => Math.atan2(rig.lookAt.x - rig.position.x, rig.lookAt.z - rig.position.z);

describe('the chase camera', () => {
  it('sits behind and above the car, looking down past it', () => {
    const rig = chase(createRig(), car([10, 0, 5], Math.PI / 2), FRAME); // facing +x
    about(rig.position, [10 - CHASE.back, CHASE.up, 5]);
    about(rig.lookAt, [10 + CHASE.ahead, CHASE.lift, 5]);
    expect(rig.fov).toBe(CHASE_FOV.base);
    const look = rig.lookAt.clone().sub(rig.position).normalize();
    expect(look.x).toBeGreaterThan(0.9);
    expect(deg(Math.asin(look.y))).toBeLessThan(0);
    expect(deg(Math.asin(look.y))).toBeGreaterThan(-15);
  });

  it('swings round after the car turns rather than with it', () => {
    const rig = settle(car([0, 0, 0], 0), 1); // snaps behind a car facing +z
    chase(rig, car([0, 0, 0], Math.PI / 2), FRAME);
    expect(deg(rig.yaw)).toBeGreaterThan(0);
    expect(deg(rig.yaw)).toBeLessThan(10);
    const settled = settle(car([0, 0, 0], Math.PI / 2), 6);
    expect(deg(settled.yaw)).toBeCloseTo(90, 6);
  });

  it('takes the short way round across ±180°', () => {
    const rig = chase(createRig(), car([0, 0, 0], Math.PI - 0.1), FRAME);
    chase(rig, car([0, 0, 0], -Math.PI + 0.1), 0.05);
    // Still behind a car that faces about -z, having turned a little past the seam, not most of the way round.
    expect(rig.position.z).toBeGreaterThan(CHASE.back - 0.1);
    expect(Math.abs(deg(rig.yaw))).toBeGreaterThan(180 - 6);
  });
});

describe('a portrait screen (C1 fix 10)', () => {
  it('puts the camera further back and a little higher, and nothing else', () => {
    const portrait = placedFor(9 / 16, true);
    expect(portrait).toBe(CHASE_PORTRAIT);
    expect(portrait.back).toBeGreaterThan(CHASE.back + 0.5);
    expect(portrait.back).toBeLessThan(CHASE.back + 0.8);
    expect(portrait.up).toBeGreaterThan(CHASE.up);
    // The point it looks at is the landscape one: the car sits a little lower in the frame, not re-aimed.
    expect(portrait.ahead).toBe(CHASE.ahead);
    expect(portrait.lift).toBe(CHASE.lift);
    expect(placedFor(16 / 9, true)).toBe(CHASE);
    expect(placedFor(1, true)).toBe(CHASE);
    // A tall desktop window is not a phone: the fog spec's 800x4000 probe keeps the landscape camera.
    expect(placedFor(0.2, false)).toBe(CHASE);
    expect(placedFor(9 / 16, false)).toBe(CHASE);
  });

  it('is the placement the chase camera uses: further behind a car facing +z, higher above it', () => {
    const rig = chase(createRig(), car([0, 0, 0], 0), FRAME, CHASE_PORTRAIT);
    about(rig.position, [0, CHASE_PORTRAIT.up, -CHASE_PORTRAIT.back]);
    about(rig.lookAt, [0, CHASE.lift, CHASE.ahead]);
  });

  it('leaves the default placement exactly as it was', () => {
    const rig = chase(createRig(), car([0, 0, 0], 0), FRAME);
    about(rig.position, [0, CHASE.up, -CHASE.back]);
  });
});

describe('the blend toward the direction of travel', () => {
  /** The camera's yaw for a car driving `speed` m/s with its tail out 20°: the travel is 20° off its nose to follow. */
  const sliding = (speed: number) => deg(yawOf(settle(car([0, 0, 0], 0, [speed * Math.sin(SLIP), 0, speed * Math.cos(SLIP)]))));

  it('follows the nose below 8 m/s, and the travel above 8 m/s by `BLEND.yaw` of the way', () => {
    expect(sliding(5)).toBeCloseTo(0, 6);
    expect(blendOf(car([0, 0, 0], 0, [5 * Math.sin(SLIP), 0, 5 * Math.cos(SLIP)]))).toBe(0);
  });

  it('is halfway through the fade at 10 m/s, and all of it at or above 12', () => {
    // Half of BLEND.yaw of a 20° slide, then all of it: 3°, then 6°.
    expect(sliding(10)).toBeCloseTo((BLEND.yaw * 20) / 2, 6);
    expect(sliding(20)).toBeCloseTo(BLEND.yaw * 20, 6);
    expect(blendOf(car([0, 0, 0], 0, [10 * Math.sin(SLIP), 0, 10 * Math.cos(SLIP)]))).toBeCloseTo(BLEND.yaw / 2, 6);
    expect(blendOf(car([0, 0, 0], 0, [20 * Math.sin(SLIP), 0, 20 * Math.cos(SLIP)]))).toBe(BLEND.yaw);
  });

  it('watches a car sliding 20° at 25 m/s between its heading and its travel', () => {
    const rig = settle(car([0, 0, 0], 0, [25 * Math.sin(SLIP), 0, 25 * Math.cos(SLIP)]));
    const yaw = deg(yawOf(rig));
    expect(yaw).toBeGreaterThan(0.5); // toward the travel
    expect(yaw).toBeLessThan(20); // but not all the way: the car is still watched from behind its nose
    expect(yaw).toBeCloseTo(BLEND.yaw * 20, 6); // BLEND.yaw of the 20° slide
    // and it looks ahead along that blended heading, not along the car's own
    const look = rig.lookAt.clone().sub(rig.position).setY(0);
    expect(deg(Math.atan2(look.x, look.z))).toBeCloseTo(yaw, 6);
  });

  it('ignores the velocity when reversing or nearly stopped', () => {
    expect(blendOf(car([0, 0, 0], 0, [0, 0, -8]))).toBe(0); // reversing at 8 m/s
    expect(blendOf(car([0, 0, 0], 0, [0.2, 0, 0.2]))).toBe(0); // crawling, sideways
    // A car reversing keeps its camera behind its nose, where it is going backwards from.
    expect(deg(yawOf(settle(car([0, 0, 0], 0, [0, 0, -8]))))).toBeCloseTo(0, 6);
  });
});

describe('the field of view', () => {
  it('is runek’s 60° at rest, and 68° at 200 km/h', () => {
    expect(fovAt(0)).toBe(CHASE_FOV.base);
    expect(CHASE_FOV.gain).toBe(8);
    expect(fovAt(200 / 3.6)).toBe(CHASE_FOV.base + CHASE_FOV.gain);
    expect(fovAt(80)).toBe(CHASE_FOV.base + CHASE_FOV.gain); // and no wider past it
    expect(settle(car([0, 0, 0], 0, [0, 0, 200 / 3.6])).fov).toBeCloseTo(CHASE_FOV.base + CHASE_FOV.gain, 6);
  });

  it('eases the widening: gentle at a crawl, most of it between 60 and 160 km/h', () => {
    const at = (kmh: number) => fovAt(kmh / 3.6) - CHASE_FOV.base;
    // Smoothstep: a quarter of the speed is 0.15625 of the widening, not a quarter of it (1.25°, not 2°).
    expect(at(50)).toBeCloseTo(CHASE_FOV.gain * 0.15625, 2);
    expect(at(100)).toBeCloseTo(CHASE_FOV.gain / 2, 2);
    expect(at(160)).toBeGreaterThan(CHASE_FOV.gain * 0.8);
    // Truthfully: 160 km/h is 0.8 of the way, smoothstepped to 0.896, so the field of view is 67.17 degrees, not the
    // 66.9 round 1's report claimed.
    expect(at(160)).toBeCloseTo(7.17, 2);
    expect(fovAt(160 / 3.6)).toBeCloseTo(67.17, 2);
    // Steadily wider with speed, never narrower.
    let last = -1;
    for (let kmh = 0; kmh <= 220; kmh += 10) {
      const now = fovAt(kmh / 3.6);
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
    }
  });
});

describe('the camera at speed (RD1)', () => {
  it('hangs back from acceleration along the nose, and not from a steady speed', () => {
    expect(lagAt(0)).toBe(0);
    expect(lagAt(3)).toBeCloseTo(3 * LAG.perAccel, 6);
    expect(lagAt(-3)).toBeCloseTo(-3 * LAG.perAccel, 6); // braking leans the camera in
    expect(lagAt(60)).toBe(LAG.most); // and it is held to a small distance
    expect(lagAt(-60)).toBe(-LAG.most);
  });

  it('drops the lag once the car holds its speed, and keeps none at rest', () => {
    const still = settle(car([0, 0, 0], 0, [0, 0, 0]));
    expect(still.lag).toBe(0);
    const cruising = settle(car([0, 0, 0], 0, [22, 0, 0].map((v, k) => (k === 2 ? 22 : 0)) as [number, number, number]));
    expect(cruising.lag).toBeLessThan(0.001);
    // Accelerating: the camera slides back over a few frames (the first frame after a reset clears the target, RD1 fix 5),
    // and never further than its most.
    const rig = chase(createRig(), car([0, 0, 0], 0, [0, 0, 2]), FRAME);
    for (let n = 1; n <= 8; n++) chase(rig, car([0, 0, n * 0.05], 0, [0, 0, 2 + n]), FRAME);
    expect(rig.lag).toBeGreaterThan(0.03);
    expect(rig.lag).toBeLessThan(LAG.most);
  });

  it('clears the lag the moment the car stops, rather than carrying it on', () => {
    // Rounded up through acceleration: the camera hangs back.
    const rig = settle(car([0, 0, 0], 0, [0, 0, 20]), 2);
    for (let n = 0; n < 20; n++) chase(rig, car([0, 0, n * 0.1], 0, [0, 0, 22 + n * 0.5]), FRAME);
    expect(rig.lag).toBeGreaterThan(0.02);
    // The car stops dead: this frame the lag is gone, and it stays gone (it used to ease out over LAG.seconds, and a
    // brake read as an acceleration the other way while it did).
    chase(rig, car([0, 0, 4], 0, [0, 0, 0]), FRAME);
    expect(rig.lag).toBe(0);
    expect(rig.lagTo).toBe(0);
    for (let n = 0; n < 10; n++) chase(rig, car([0, 0, 4], 0, [0, 0, 0]), FRAME);
    expect(rig.lag).toBe(0);
  });

  it('takes a reset without a lag target of its own', () => {
    // A car put 80 m up the road, standing still: the jump is a reset, and the deceleration it implies is not a brake.
    const rig = settle(car([0, 0, 0], 0, [0, 0, 20]));
    chase(rig, car([0, 0, 80], 0, [0, 0, 0]), FRAME);
    expect([rig.lag, rig.lagTo]).toEqual([0, 0]);
    // And a reset while still moving fast, where the target used to be overwritten with the jump's own acceleration.
    const moving = settle(car([0, 0, 0], 0, [0, 0, 30]));
    chase(moving, car([0, 0, 90], 0, [0, 0, 45]), FRAME);
    expect([moving.lag, moving.lagTo]).toEqual([0, 0]);
  });

  it('grows the shake as a smoothstep from 80 to 200 km/h, not as the square of speed', () => {
    expect(shakeSize(0)).toBe(0);
    expect(shakeSize(79 / 3.6)).toBe(0);
    expect(shakeSize(80 / 3.6)).toBe(0);
    expect(shakeSize(200 / 3.6)).toBeCloseTo(SHAKE.most, 12);
    expect(shakeSize(220 / 3.6)).toBeCloseTo(SHAKE.most, 12);
    // Half the way (140 km/h) is half the amplitude; the square round 1 used gave a quarter.
    expect(shakeSize(140 / 3.6)).toBeCloseTo(SHAKE.most / 2, 12);
    expect(shakeSize(140 / 3.6)).toBeGreaterThan(SHAKE.most * 0.4);
    // Monotone the whole way, so the shake never eases off as the car goes faster.
    let last = -1;
    for (let kmh = 0; kmh <= 220; kmh += 5) {
      const size = shakeSize(kmh / 3.6);
      expect(size).toBeGreaterThanOrEqual(last);
      last = size;
    }
  });

  it('shakes a few millimetres at speed, never at rest, and less the slower it goes', () => {
    expect(shakeAt(0, 3.1)).toEqual([0, 0]);
    expect(shakeAt(80 / 3.6, 3.1)).toEqual([0, 0]); // nothing at the threshold ...
    const fast = shakeAt(200 / 3.6, 3.1);
    for (const offset of fast) {
      expect(Math.abs(offset)).toBeLessThanOrEqual(SHAKE.most);
      expect(Math.abs(offset)).toBeGreaterThan(0.0005);
    }
    const half = shakeAt(140 / 3.6, 3.1);
    for (let k = 0; k < 2; k++) expect(Math.abs(half[k])).toBeLessThanOrEqual(Math.abs(fast[k]) + 1e-12);
    // It moves about: not one offset held.
    const offsets = [0, 0.05, 0.1, 0.15, 0.2, 0.25].map((t) => shakeAt(200 / 3.6, t)[0]);
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeGreaterThan(0.001);
    // And its clock is the rig's own: a second of driving is a second of shake at any frame rate, to within one frame.
    const clock = (fps: number) => {
      const rig = createRig();
      const step = 1 / fps;
      for (let n = 0; n < fps; n++) chase(rig, car([0, 0, 0], 0, [0, 0, 60]), step);
      return rig.time;
    };
    expect(clock(30)).toBeCloseTo(29 / 30, 6); // the first frame snaps the rig, and the clock starts with it
    expect(Math.abs(clock(30) - clock(144))).toBeLessThan(1 / 30);
    // The same clock and speed give the same shake, so nothing depends on the frame rate.
    expect(shakeAt(60, clock(30))).toEqual(shakeAt(60, clock(30)));
  });

  it('leaves the opening view exactly where it was: no lag, no shake, runek’s 60°', () => {
    const rig = chase(createRig(), car([0, 0, 0], 0), FRAME);
    expect([rig.fov, rig.lag]).toEqual([CHASE_FOV.base, 0]);
    about(rig.position, [0, CHASE.up, -CHASE.back]);
  });
});

describe('the frame rate', () => {
  /** A car changing lanes at 25 m/s while its tail steps out: the nose turns with the wheel (a sine) and its travel follows
   *  the path, which is the nose's integral, so the slip between them comes and goes every couple of seconds. */
  const PATH = { speed: 25, lane: 3, rate: 0.7, slip: 0.12, slipRate: 0.9 };
  function laneChange(t: number): CarMotion {
    const { speed, lane, rate, slip, slipRate } = PATH;
    const travel = Math.atan2(lane * rate * Math.cos(rate * t), speed);
    const heading = travel + slip * Math.sin(slipRate * t);
    const velocity = new Vector3(speed * Math.sin(travel), 0, speed * Math.cos(travel));
    return { at: new Vector3(lane * Math.sin(rate * t), 0, speed * t), heading, velocity };
  }
  /** The same trajectory sampled at `fps` frames a second for `seconds`, from a fresh rig, ending at exactly `seconds`. */
  function sample(fps: number, seconds = 6): ChaseRig {
    const dt = 1 / fps;
    const rig = chase(createRig(), laneChange(0), dt);
    for (let n = 1; n <= Math.round(seconds * fps); n++) chase(rig, laneChange(n * dt), dt);
    return rig;
  }

  it('ends a timestamped trajectory at the same pose at 30 and at 144 frames a second', () => {
    const [slow, fast] = [sample(30), sample(144)];
    expect(slow.position.distanceTo(fast.position)).toBeLessThan(0.01);
    expect(Math.abs(deg(shortest(slow.yaw, fast.yaw)))).toBeLessThan(0.2);
    expect(Math.abs(slow.fov - fast.fov)).toBeLessThan(0.2);
    expect(slow.lookAt.distanceTo(fast.lookAt)).toBeLessThan(0.01);
  });

  it('settles a held heading step the same at both rates', () => {
    // Behind the car first, facing +z, and then its heading is held at +90°: the camera swings round on its own time.
    const held = (fps: number, seconds: number) => {
      const rig = chase(createRig(), car([0, 0, 0], 0), 1 / fps);
      const turned = car([0, 0, 0], Math.PI / 2);
      for (let n = Math.round(seconds * fps); n > 0; n--) chase(rig, turned, 1 / fps);
      return rig;
    };
    for (const fps of [30, 144]) {
      const settled = held(fps, 3);
      expect(deg(settled.yaw)).toBeCloseTo(90, 2);
      // Half a second in, it is still on its way round (1 - e^(-0.5/0.3) of 90° is 73°), not there yet: a heading that
      // jumped in one frame is followed at half the rate for that frame, which is a degree at 144 frames a second.
      expect(deg(held(fps, 0.5).yaw)).toBeGreaterThan(60);
      expect(deg(held(fps, 0.5).yaw)).toBeLessThan(85);
    }
    const [slow, fast] = [held(30, 3), held(144, 3)];
    expect(Math.abs(deg(shortest(slow.yaw, fast.yaw)))).toBeLessThan(0.2);
    expect(slow.position.distanceTo(fast.position)).toBeLessThan(0.01);
  });

  it('damps a target that moved over the frame, not one that stood still', () => {
    // A target climbing 1 rad/s: at either rate the lag behind it is SWING seconds of its climb, not a frame's share.
    const run = (fps: number) => {
      let yaw = 0;
      let from = 0;
      for (let n = 1; n <= 3 * fps; n++) {
        const to = n / fps;
        yaw = damp(yaw, from, to, 1 / fps, 0.3);
        from = to;
      }
      return yaw;
    };
    expect(run(30)).toBeCloseTo(2.7, 3);
    expect(run(144)).toBeCloseTo(run(30), 4);
  });
});

describe('a car that was put somewhere new', () => {
  it('takes the camera with it at once, rather than swinging across the world after it', () => {
    const rig = settle(car([0, 0, 0], Math.PI / 2), 1); // facing +x, the camera behind it at -x
    expect(deg(rig.yaw)).toBeCloseTo(90, 6);
    chase(rig, car([100, 0, 40], Math.PI, [0, 0, 0]), FRAME); // a reset: 100 m away, facing -z
    about(rig.position, [100, CHASE.up, 40 + CHASE.back]);
    expect(deg(rig.yaw)).toBeCloseTo(180, 6);
    expect(deg(yawOf(rig))).toBeCloseTo(180, 6);
  });

  it('tells a reset from a fast car: below the jump it swings round instead', () => {
    const rig = settle(car([0, 0, 0], 0), 1);
    chase(rig, car([0, 0, 10], Math.PI / 2), FRAME); // 10 m in one frame: driven, if briskly
    expect(deg(rig.yaw)).toBeLessThan(45);
  });
});

describe('the bumper camera', () => {
  it('rides on the nose, looking ahead and leaning with the car', () => {
    const rig = createBumper();
    const turn = new Quaternion().setFromEuler(new Euler(0, 0.7, 0.2, 'YXZ'));
    const at = new Vector3(3, 0.2, -4);
    bumper(rig, { at, turn });
    expect(rig.position.toArray().map((v) => +v.toFixed(6))).toEqual(new Vector3(...BUMPER).applyQuaternion(turn).add(at).toArray().map((v) => +v.toFixed(6)));
    const ahead = new Vector3(0, 0, 1).applyQuaternion(turn);
    expect(new Vector3(0, 0, -1).applyQuaternion(rig.turn).dot(ahead)).toBeCloseTo(1, 6);
    const up = new Vector3(0, 1, 0);
    expect(up.clone().applyQuaternion(rig.turn).dot(up.clone().applyQuaternion(turn))).toBeCloseTo(1, 6);
    expect(rig.fov).toBe(BUMPER_FOV);
  });
});

describe('the heading of a car', () => {
  it('is its nose’s angle about +y, and the last yaw when it has none', () => {
    const object = new Object3D();
    object.quaternion.setFromEuler(new Euler(0, 1.2, 0, 'YXZ'));
    expect(headingOf(object.quaternion)).toBeCloseTo(1.2, 6);
    // On its side: no nose to point anywhere, so the camera keeps the yaw it had.
    expect(headingOf(new Quaternion().setFromEuler(new Euler(Math.PI / 2, 1.2, 0, 'YXZ')), 0.4)).toBeCloseTo(0.4, 6);
  });

  it('takes the short way from one heading to another', () => {
    expect(shortest(0.1, Math.PI - 0.1)).toBeCloseTo(Math.PI - 0.2, 6);
    expect(shortest(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 6);
  });
});
