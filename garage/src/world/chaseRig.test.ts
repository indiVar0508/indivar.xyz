import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Euler, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BLEND, BUMPER, BUMPER_FOV, CHASE, CHASE_FOV, CHASE_PORTRAIT, KICK, LAG, SEA, SHAKE, blendOf, bump, bumper, chase, createBumper, createRig, damp, fovAt, headingOf, lagAt, placedFor, seaEnvelope, seaTurn, seaWeight, shakeAt, shakeSize, shortest, type CarMotion, type ChaseRig } from './chaseRig';

const FRAME = 1 / 60;
/** A 20° slide: the car's travel, off its nose. */
const SLIP = (20 * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;
// Six decimals on both sides: the expected values are sines and cosines (the sea bias's turn), so they are rounded the
// same way the rig's own answer is before the two are compared.
const about = (actual: Vector3, expected: [number, number, number]) => expect(actual.toArray().map((v) => +v.toFixed(6))).toEqual(expected.map((v) => +v.toFixed(6)));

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
    // At rest the sea bias is full (SF2): `SEA.up` higher and turned `SEA.yaw` toward the sea, so the rest pose is the
    // placement with that turn applied.
    const yaw = Math.PI / 2 + seaTurn(Math.PI / 2, 1);
    about(rig.position, [10 - CHASE.back * Math.sin(yaw), CHASE.up + SEA.up, 5 - CHASE.back * Math.cos(yaw)]);
    about(rig.lookAt, [10 + CHASE.ahead * Math.sin(yaw), CHASE.lift - SEA.drop, 5 + CHASE.ahead * Math.cos(yaw)]);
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
    // Facing +z at rest: the sea bias turns it toward the sea (which is to the right of a car facing +z, so the turn is
    // negative) and lifts it `SEA.up`.
    const yaw = seaTurn(0, 1);
    about(rig.position, [-CHASE_PORTRAIT.back * Math.sin(yaw), CHASE_PORTRAIT.up + SEA.up, -CHASE_PORTRAIT.back * Math.cos(yaw)]);
    about(rig.lookAt, [CHASE.ahead * Math.sin(yaw), CHASE.lift - SEA.drop, CHASE.ahead * Math.cos(yaw)]);
  });

  it('leaves the placement itself as it was: the bias is the camera’s, not the placement’s', () => {
    expect(CHASE).toEqual({ back: 6.2, up: 2.5, ahead: 6.0, lift: 1.0 });
    expect(CHASE_PORTRAIT).toEqual({ ...CHASE, back: 6.9, up: 2.85 });
  });
});

describe('the blend toward the direction of travel', () => {
  /** The camera's yaw for a car driving `speed` m/s with its tail out 20°: the travel is 20° off its nose to follow. The
   *  sea bias (SF2) is taken back out, so this measures the blend alone: the bias is its own test below. */
  const sliding = (speed: number) => {
    const rig = settle(car([0, 0, 0], 0, [speed * Math.sin(SLIP), 0, speed * Math.cos(SLIP)]));
    return deg(yawOf(rig) - seaTurn(rig.yaw, rig.bias));
  };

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

  it('writes the shake into the rig’s own tuple: a frame of driving allocates no array (C2fix item 4)', () => {
    const rig = settle(car([0, 0, 0], 0, [0, 0, 40]));
    const own = rig.shake;
    // One tuple, from the first frame on: `chase` writes the shake into it instead of making a new one a frame.
    for (let n = 0; n < 60; n++) {
      chase(rig, car([0, 0, n * 0.7], 0, [0, 0, 40]), FRAME);
      expect(rig.shake).toBe(own);
    }
    // And the values really do move frame to frame (it is the same tuple, not a frozen one).
    const seen = new Set<string>();
    for (let n = 0; n < 10; n++) {
      chase(rig, car([0, 0, n], 0, [0, 0, 40]), FRAME);
      seen.add(`${rig.shake[0]},${rig.shake[1]}`);
    }
    expect(seen.size).toBeGreaterThan(1);
    // shakeAt writes into a tuple it is given, and its default keeps a caller with none of its own able to read one.
    const out: [number, number] = [9, 9];
    expect(shakeAt(0, 1.5, out)).toBe(out);
    expect(out).toEqual([0, 0]);
    const fast = shakeAt(200 / 3.6, 1.5);
    expect(fast).toHaveLength(2);
    expect(fast).not.toBe(shakeAt(200 / 3.6, 1.5));
  });

  it('leaves the opening view’s lens and lag as they were: no lag, no shake, runek’s 60°', () => {
    const rig = chase(createRig(), car([0, 0, 0], 0), FRAME);
    expect([rig.fov, rig.lag]).toEqual([CHASE_FOV.base, 0]);
    // The pose is the placement lifted and turned by the sea bias, and nothing else.
    const yaw = seaTurn(0, 1);
    about(rig.position, [-CHASE.back * Math.sin(yaw), CHASE.up + SEA.up, -CHASE.back * Math.cos(yaw)]);
    expect(rig.shake).toEqual([0, 0]);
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
    const yaw = Math.PI + seaTurn(Math.PI, 1);
    about(rig.position, [100 - CHASE.back * Math.sin(yaw), CHASE.up + SEA.up, 40 - CHASE.back * Math.cos(yaw)]);
    expect(deg(rig.yaw)).toBeCloseTo(180, 6);
    // The look itself carries the sea bias (SF2): from a camera facing -z the sea is 6° further to its left, which reads as
    // -174° round from +z rather than 180.
    const biased = 180 + deg(seaTurn(Math.PI, 1));
    expect(deg(shortest(0, yawOf(rig)))).toBeCloseTo(((biased + 180) % 360) - 180, 6);
  });

  it('tells a reset from a fast car: below the jump it swings round instead', () => {
    const rig = settle(car([0, 0, 0], 0), 1);
    chase(rig, car([0, 0, 10], Math.PI / 2), FRAME); // 10 m in one frame: driven, if briskly
    expect(deg(rig.yaw)).toBeLessThan(45);
  });
});

describe('the sea bias on the opening view (SF2)', () => {
  const KMH = (kmh: number) => kmh / 3.6;

  it('follows the speed envelope: all of it at rest, half at 20 km/h, none at 40', () => {
    expect(seaEnvelope(0)).toBe(1);
    expect(seaEnvelope(KMH(10))).toBeGreaterThan(0.75);
    // 40 km/h is where it ends, and it ends smoothly: a third of the way up it has already given up two thirds.
    expect(seaEnvelope(SEA.full)).toBe(0);
    expect(seaEnvelope(SEA.full * 0.5)).toBeCloseTo(0.5, 6);
    expect(seaEnvelope(SEA.full * 2)).toBe(0);
    // Monotone down the whole way, and never outside 0..1.
    let last = 1.0001;
    for (let kmh = 0; kmh <= 80; kmh += 1) {
      const share = seaEnvelope(KMH(kmh));
      expect(share).toBeLessThanOrEqual(last);
      expect(share).toBeGreaterThanOrEqual(0);
      last = share;
    }
    // The share the rig eases toward is 1 unless the car is reversing — that is the rig's own state, and the reverse
    // test below measures it from the pose.
  });

  it('is 0 at 40 km/h however fast the car got there (SF2fix)', () => {
    // ONE continuous rig at 60 Hz: 0 → 40 km/h in two seconds, every frame of it, on the road.
    const dt = 1 / 60;
    const rig = createRig();
    const at = new Vector3();
    const speeds: number[] = [];
    const biases: number[] = [];
    for (let n = 0; n <= 120; n++) {
      const t = n * dt;
      const speed = (SEA.full * Math.min(t, 2)) / 2;
      chase(rig, { at, heading: 0, velocity: new Vector3(0, 0, speed) }, dt);
      speeds.push(speed);
      biases.push(rig.bias);
      at.z += speed * dt;
    }
    // At 40 km/h: no yaw bias and no lift, to a hundredth of a degree and a centimetre.
    expect(speeds.at(-1)).toBeCloseTo(SEA.full, 12);
    expect(Math.abs(deg(seaTurn(rig.yaw, rig.bias)))).toBeLessThanOrEqual(0.05);
    expect(Math.abs(rig.position.y - CHASE.up)).toBeLessThanOrEqual(0.01);
    expect(rig.bias).toBe(0);
    // The old order (the envelope inside the damped target) left 2.3° and 23 cm here.
    expect(Math.min(...biases)).toBe(0);

    // Then back down to a standstill: the bias comes back, and crossing 40 either way never turns the view more than a
    // fifth of a degree in one frame.
    let lastYaw = deg(yawOf(rig));
    for (let n = 0; n <= 120; n++) {
      const t = n * dt;
      const speed = SEA.full * (1 - Math.min(t, 2) / 2);
      chase(rig, { at, heading: 0, velocity: new Vector3(0, 0, speed) }, dt);
      const now = deg(yawOf(rig));
      expect(Math.abs(now - lastYaw)).toBeLessThanOrEqual(0.2);
      lastYaw = now;
      at.z += speed * dt;
    }
    // At rest again the whole view is back: 5° of turn (item 10) and the lift.
    expect(deg(yawOf(rig)) - deg(rig.yaw)).toBeCloseTo(deg(seaTurn(rig.yaw, 1)), 6);
    expect(rig.position.y - CHASE.up).toBeCloseTo(SEA.up, 6);
  });

  it('takes the bias out at once when the car reverses, monotonically and inside 0.3 s (SF2fix)', () => {
    // The same rig at rest, the view at its full bias, then R: −2 m/s from the first frame after.
    const dt = 1 / 60;
    const rig = settle(car([0, 0, 0], 0), 1);
    expect(rig.bias).toBeCloseTo(1, 9);
    let last = rig.bias;
    let atRest = false;
    let seconds = 0;
    let biggestStep = 0;
    for (let n = 1; n <= 27; n++) {
      chase(rig, car([0, 0, -2 * n * dt], 0, [0, 0, -2]), dt);
      seconds = n * dt;
      // Monotone: it never comes back while the car keeps reversing.
      expect(rig.bias).toBeLessThanOrEqual(last + 1e-12);
      biggestStep = Math.max(biggestStep, deg(seaTurn(rig.yaw, last - 0)) - deg(seaTurn(rig.yaw, rig.bias)));
      last = rig.bias;
      if (!atRest && rig.bias <= 1e-9) atRest = true;
      if (atRest) break;
    }
    // Gone — not 99 % of it on the first frame (which is what the old reverse target did) and not a step: it ramps.
    expect(rig.bias).toBeLessThanOrEqual(1e-9);
    expect(seconds).toBeLessThanOrEqual(0.3);
    expect(seconds).toBeGreaterThan(0.1);
    expect(biggestStep).toBeLessThan(1);
    // And the pose is the plain chase camera again: no lift, no turn, no drop (the lag it hangs back by during a reverse
    // is the driving camera's own, not the bias's).
    expect(rig.position.y).toBeCloseTo(CHASE.up, 6);
    expect(rig.lookAt.y).toBeCloseTo(CHASE.lift, 6);
    expect(yawOf(rig)).toBeCloseTo(rig.yaw, 9);
    // Kept reversing: it stays out.
    for (let n = 0; n < 30; n++) chase(rig, car([0, 0, -1 - 2 * n * dt], 0, [0, 0, -2]), dt);
    expect(rig.bias).toBe(0);
  });

  it('does not snap the view when the car is pointed straight inland (SF2fix)', () => {
    // The bearing opposite the sea is where the clamped turn used to flip sign: 2 × SEA.yaw in one frame. Sweep the whole
    // compass in 1° steps at rest, the camera's own turn at each heading, and nothing jumps.
    const dt = 1 / 60;
    const STEP = (1 * Math.PI) / 180;
    let [worstTurn, worstFar, worstLook] = [0, 0, 0];
    let worstAt = 0;
    let lastLook = null as number | null;
    for (let deg0 = -180; deg0 <= 180; deg0 += 1) {
      const heading = (deg0 * Math.PI) / 180;
      const rig = chase(createRig(), car([0, 0, 0], heading), dt);
      const turn = seaTurn(heading, 1);
      const look = Math.atan2(rig.lookAt.x - rig.position.x, rig.lookAt.z - rig.position.z);
      // The bias's own change a step: at the sea's own bearing it tracks the heading one-for-one (that is the view aiming
      // at the sea), everywhere else it is a clamped, faded constant. The 16° flip was a step in *this*.
      const turnStep = Math.abs(deg(turn - seaTurn(heading - STEP, 1)));
      const far = Math.abs(deg(shortest(heading, SEA.bearing))) >= 30;
      if (turnStep > worstTurn) [worstTurn, worstAt] = [turnStep, deg0];
      if (far) worstFar = Math.max(worstFar, turnStep);
      if (lastLook !== null) worstLook = Math.max(worstLook, Math.abs(deg(shortest(lastLook, look))));
      lastLook = look;
    }
    expect(worstFar, `worst step at ${worstAt}°`).toBeLessThan(0.5);
    expect(worstTurn).toBeLessThanOrEqual(1.01); // the tracking window aims at the sea, one degree for one
    expect(worstLook).toBeLessThanOrEqual(2.01); // and the look never turns more than two degrees in a 1° step of the car
    // The weight is full along the shore, half way round to inland, and gone at the bearing opposite the sea.
    expect(seaWeight(SEA.bearing)).toBe(1);
    expect(seaWeight(SEA.bearing + Math.PI / 2)).toBe(1);
    expect(seaWeight(SEA.bearing + Math.PI)).toBe(0);
    expect(seaWeight(SEA.bearing - Math.PI)).toBe(0);
    // Continuous there too: a degree either side of the opposite bearing is a degree of the same small change.
    const inland = SEA.bearing + Math.PI;
    expect(Math.abs(seaTurn(inland + 0.02, 1) - seaTurn(inland - 0.02, 1))).toBeLessThan(0.01);
  });

  it('lifts the camera and turns it toward the sea, by the shares SEA says', () => {
    const rig = chase(createRig(), car([0, 0, 0], 0), FRAME);
    expect(rig.bias).toBe(1);
    expect(rig.position.y).toBeCloseTo(CHASE.up + SEA.up, 6);
    expect(SEA.up).toBeGreaterThanOrEqual(0.5);
    expect(SEA.up).toBeLessThanOrEqual(0.8);
    // Item 10: 5° of turn, not 8° — the parked car read as crooked, its tail left of centre while the road vanished right.
    expect(deg(SEA.yaw)).toBe(5);
    // A car facing +z has the sea on its right here (the bearing is about −96°), so the look swings that way by SEA.yaw.
    const look = rig.lookAt.clone().sub(rig.position);
    expect(Math.atan2(look.x, look.z)).toBeCloseTo(seaTurn(0, 1), 6);
    expect(seaTurn(0, 1)).toBeCloseTo(-SEA.yaw, 6);
    // And it looks over the wall rather than at the car's roof: the look target drops with the same bias, so the car's
    // tail stays clear of the frame's bottom edge once the camera has climbed.
    expect(rig.lookAt.y).toBeCloseTo(CHASE.lift - SEA.drop, 6);
    expect(SEA.drop).toBeGreaterThan(0);
    expect(SEA.drop).toBeLessThanOrEqual(0.5);
  });

  it('turns toward the sea the sea face itself names: area.json’s revetment line, near the spawn', () => {
    // The seaward normal of the coast, from the sea face's own line: the segment of the revetment nearest the spawn, its
    // normal taken away from the land. Nothing here is a hand-picked constant — the bake's line gives the direction.
    const area: { spawn: { position: [number, number, number]; heading: number }; seaface: { revetment: [number, number][] } } = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../../public/world/mumbai/area.json'), 'utf8'),
    );
    const [sx, , sz] = area.spawn.position;
    const line = area.seaface.revetment;
    let best = { d: Infinity, nx: 0, nz: 0 };
    for (let k = 0; k + 1 < line.length; k++) {
      const [ax, az] = line[k]!;
      const [bx, bz] = line[k + 1]!;
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const d = Math.hypot(mx - sx, mz - sz);
      if (d >= best.d) continue;
      const length = Math.hypot(bx - ax, bz - az);
      if (!(length > 1e-6)) continue;
      let [nx, nz] = [-(bz - az) / length, (bx - ax) / length];
      // Point it away from the spawn: that is seaward.
      if (nx * (mx - sx) + nz * (mz - sz) < 0) [nx, nz] = [-nx, -nz];
      best = { d, nx, nz };
    }
    // The bay faces roughly west-south-west here, as the brief says: the seaward normal is about (-1, 0).
    expect(best.d).toBeLessThan(60);
    expect(best.nx).toBeLessThan(-0.8);
    expect(Math.abs(best.nz)).toBeLessThan(0.4);
    // SEA.bearing is that normal, as the rig's yaw (a heading round from +z), and the bias turns toward it — by SEA.yaw
    // when the nose is square to the coast, as the spawn's is.
    expect(Math.cos(SEA.bearing)).toBeCloseTo(best.nz, 2);
    expect(Math.sin(SEA.bearing)).toBeCloseTo(best.nx, 2);
    const spawnYaw = area.spawn.heading + Math.PI;
    const forwardOf = (yaw: number) => new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const seaward = new Vector3(best.nx, 0, best.nz);
    const plain = forwardOf(spawnYaw).dot(seaward);
    const biased = forwardOf(spawnYaw + seaTurn(spawnYaw, 1)).dot(seaward);
    expect(biased).toBeGreaterThan(plain);
    expect(Math.asin(Math.min(1, biased)) - Math.asin(Math.min(1, plain))).toBeCloseTo(SEA.yaw, 3);
    // Northbound the sea is on the left, so the turn is positive here; southbound it would be the other way.
    expect(seaTurn(spawnYaw, 1)).toBeCloseTo(SEA.yaw, 6);
    expect(seaTurn(spawnYaw + Math.PI, 1)).toBeCloseTo(-SEA.yaw, 6);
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

  it('kicks the camera on an impact, by the impulse, and eases it back over KICK.seconds', () => {
    const rig = createRig();
    const car = { at: new Vector3(0, 0, 0), heading: 0, velocity: new Vector3(0, 0, 10) };
    chase(rig, car, 1 / 60);
    const settled = rig.position.z;
    // Braking is not an impact: a speed loss under KICK.least changes nothing.
    bump(rig, KICK.least - 1);
    chase(rig, car, 1 / 60);
    expect(rig.position.z).toBeCloseTo(settled, 6);
    // A 12 m/s loss in one frame: a real hit. The camera is shoved toward the car, by the impulse's own share.
    bump(rig, 12);
    expect(rig.kickTo).toBeGreaterThan(0);
    chase(rig, car, 1 / 60);
    const shoved = rig.position.z;
    expect(shoved).toBeGreaterThan(settled + 0.5 * KICK.most * 0.5);
    // It never moves more than KICK.most, however hard the hit.
    bump(rig, 500);
    chase(rig, car, 1 / 60);
    expect(rig.kick).toBeLessThanOrEqual(KICK.most);
    // And it is gone within a second or so, without a step: the shove only ever shrinks after the hit.
    let last = rig.kick;
    for (let n = 0; n < 90; n++) {
      chase(rig, car, 1 / 60);
      expect(rig.kick).toBeLessThanOrEqual(last + 1e-9);
      last = rig.kick;
    }
    expect(rig.kick).toBeLessThan(0.02);
  });
});
