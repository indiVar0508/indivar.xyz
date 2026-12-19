import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { HASH_FILE, wasmSourceHash } from '../../tools/wasm-source';
import { cylinderLayout, P60 } from './geometry';
import { BELT_FULL_RPM } from './motion';
import { DRIVE_IO, FRAME, instantiateP60, Kinematics, P60_CONSTANT, type P60Exports } from './p60';

const WASM = resolve(import.meta.dirname, '../../public/wasm/p60.wasm');
let wasm: P60Exports;
let kinematics: Kinematics;

beforeAll(async () => {
  wasm = await instantiateP60(readFileSync(WASM));
  kinematics = new Kinematics(wasm);
});

describe('p60.wasm', () => {
  it('is built from the crate as it stands (run npm run build:wasm after changing crates/p60)', () => {
    expect(readFileSync(HASH_FILE, 'utf8').trim()).toBe(wasmSourceHash());
  });

  it("slows the belt drive to the crate's limiter", () => {
    expect(BELT_FULL_RPM).toBe(wasm.p60_constant(P60_CONSTANT.limitRpm));
  });

  it('fires in the verified order, one cylinder every 90°', () => {
    const order = [...P60.firingOrder].sort((a, b) => wasm.p60_fire_angle(a) - wasm.p60_fire_angle(b));
    expect(order).toEqual([...P60.firingOrder]);
    expect(P60.firingOrder.map((cyl) => wasm.p60_fire_angle(cyl))).toEqual([0, 90, 180, 270, 360, 450, 540, 630]);
  });

  it('agrees with the engine model on banks and stroke', () => {
    for (const cylinder of cylinderLayout()) {
      const angle = (wasm.p60_bank_angle(cylinder.number) * Math.PI) / 180;
      expect(Math.sin(angle)).toBeCloseTo(cylinder.axis[0], 6);
      expect(Math.cos(angle)).toBeCloseTo(cylinder.axis[1], 6);
    }
    expect(wasm.p60_constant(P60_CONSTANT.crankRadius) * 2000).toBeCloseTo(P60.strokeMm, 4);
  });

  it('puts each piston at the top as it fires, and lights only that cylinder', () => {
    const top = wasm.p60_constant(P60_CONSTANT.crankRadius) + wasm.p60_constant(P60_CONSTANT.rodLength);
    kinematics.fireAngles.forEach((angle, i) => {
      const frame = kinematics.frame(angle);
      expect(frame[FRAME.piston(i)]).toBeCloseTo(top, 5);
      expect(frame[FRAME.glow(i)]).toBeCloseTo(1, 5);
      expect(frame[FRAME.intakeLift(i)]).toBe(0);
      expect(frame[FRAME.exhaustLift(i)]).toBe(0);
      expect(kinematics.firing(angle + 10)).toBe(i + 1);
    });
  });

  it('turns the crank backwards about +z (clockwise from the front) and the cams at half speed', () => {
    const frame = kinematics.frame(90);
    expect(frame[FRAME.crank]).toBeCloseTo(-Math.PI / 2, 6);
    expect(frame[FRAME.cam]).toBeCloseTo(-Math.PI / 4, 6);
  });

  it('sparks before each cylinder fires, sprays fuel before its intake opens, and sends exhaust down its header', () => {
    kinematics.fireAngles.forEach((angle, i) => {
      expect(kinematics.frame(angle - 8, 0, 1500)[FRAME.spark(i)]).toBeGreaterThan(0); // 12° advance at idle, a 10° flash
      expect(kinematics.frame(angle + 10, 0, 1500)[FRAME.spark(i)]).toBe(0);
      const intakeOpens = wasm.p60_valve_centre(i + 1, 0) - wasm.p60_constant(P60_CONSTANT.valveDuration) / 2;
      expect(kinematics.frame(intakeOpens - 20, 0.5, 3000)[FRAME.injection(i)]).toBeGreaterThan(0);
      expect(kinematics.frame(angle + 60, 1, 3000)[FRAME.injection(i)]).toBe(0);
      expect(kinematics.frame(angle, 0, 0)[FRAME.exhaustPulse(i)]).toBe(-1);
      expect(kinematics.frame(angle + 200, 0, 0)[FRAME.exhaustPulse(i)]).toBeGreaterThan(0);
    });
  });

  it("lays out the car's shared array as DRIVE_IO says", () => {
    expect(wasm.drive_io_len()).toBe(DRIVE_IO.length);
    expect(wasm.p60_constant(P60_CONSTANT.suspensionRest)).toBeCloseTo(0.3, 6);
    expect(wasm.p60_constant(P60_CONSTANT.mass)).toBe(1120);
    wasm.drive_init();
    const io = () => new Float32Array(wasm.memory.buffer, wasm.drive_io(), DRIVE_IO.length);
    const step = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds * 120); i++) {
        wasm.drive_prepare(1 / 120);
        wasm.drive_step(1 / 120);
      }
    };
    expect(io()[DRIVE_IO.auto]).toBe(1);
    expect(io()[DRIVE_IO.rpm]).toBe(wasm.p60_constant(P60_CONSTANT.idleRpm));
    expect(io()[DRIVE_IO.gear]).toBe(0);
    // The garage hands its engine over at its revs (Drive out), kept between idle and the limiter.
    wasm.drive_start(4321);
    expect([io()[DRIVE_IO.rpm], io()[DRIVE_IO.gear]]).toEqual([4321, 0]);
    wasm.drive_start(0);
    expect(io()[DRIVE_IO.rpm]).toBe(wasm.p60_constant(P60_CONSTANT.idleRpm));
    // The automatic box turns the car round with the brake held over halfway at a standstill, and says it is reversing.
    expect([wasm.p60_constant(P60_CONSTANT.stoppedSpeed), wasm.p60_constant(P60_CONSTANT.turnPedal)]).toEqual([0.5, 0.5]);
    expect(io()[DRIVE_IO.backward]).toBe(0);
    io()[DRIVE_IO.brake] = 1;
    step(0.6);
    expect([io()[DRIVE_IO.backward], io()[DRIVE_IO.gear]]).toEqual([1, -1]);
    io()[DRIVE_IO.brake] = 0;
    wasm.drive_init();

    // Full lock at rest is 0.6 rad; meanwhile the idle control holds the throttle open a little.
    io()[DRIVE_IO.steer] = 1;
    step(1);
    expect(io()[DRIVE_IO.steerAngle]).toBeCloseTo(0.6, 3);
    expect(io()[DRIVE_IO.load]).toBeGreaterThan(0);
    io()[DRIVE_IO.steer] = 0;

    // Each wheel's contact and force slots are its own: only the wheel that touches pushes, its spring 42 kN/m × 0.05 m
    // plus what an anti-roll bar moves onto it when its partner is at rest (6 kN/m front, 4 kN/m rear), and its tyre drags
    // it up to the ground's speed while pushing back against the slide.
    const radius = wasm.p60_constant(P60_CONSTANT.tyreRadius);
    for (let wheel = 0; wheel < 4; wheel++) {
      wasm.drive_init();
      const view = io();
      view[DRIVE_IO.hit(wheel)] = 1;
      view[DRIVE_IO.compression(wheel)] = 0.05;
      view[DRIVE_IO.forwardSpeed(wheel)] = 5;
      view[DRIVE_IO.sideSpeed(wheel)] = 0.5;
      wasm.drive_step(1 / 120);
      for (let w = 0; w < 4; w++) {
        const touching = w === wheel;
        expect(view[DRIVE_IO.suspension(w)]).toBeCloseTo(touching ? (wheel < 2 ? 2400 : 2300) : 0, 1);
        expect(Math.sign(view[DRIVE_IO.forward(w)])).toBe(touching ? -1 : 0);
        expect(Math.sign(view[DRIVE_IO.side(w)])).toBe(touching ? -1 : 0);
      }
      step(0.5);
      expect(view[DRIVE_IO.spin(wheel)]).toBeCloseTo(5 / radius, 0);
      expect(view[DRIVE_IO.speed]).toBeCloseTo(wheel >= 2 ? 2.5 : 0, 5);
    }

    // Standing on its tyres, the gear lever by hand: into 1st, back to neutral, and below that reverse (which waits
    // for the wheels to stop); then the accelerator reaches the engine.
    wasm.drive_init();
    const view = io();
    for (let wheel = 0; wheel < 4; wheel++) {
      view[DRIVE_IO.hit(wheel)] = 1;
      view[DRIVE_IO.compression(wheel)] = 0.05;
    }
    view[DRIVE_IO.auto] = 0;
    const lever = (shift: number) => {
      view[DRIVE_IO.shift] = shift;
      step(0.25);
      view[DRIVE_IO.shift] = 0;
      step(0.25);
      return view[DRIVE_IO.gear];
    };
    expect([lever(1), lever(-1), lever(-1)]).toEqual([1, 0, -1]);
    view[DRIVE_IO.throttle] = 1;
    step(1 / 120);
    // The pedal as the engine takes it, before its throttle body follows (which would still be about 0.2 open).
    expect(view[DRIVE_IO.pedal]).toBe(1);
    step(0.5);
    expect(view[DRIVE_IO.rpm]).toBeGreaterThan(wasm.p60_constant(P60_CONSTANT.idleRpm) + 200);
    // Driving the tyres backwards against the ground (the car can't move here), the clutch carries torque.
    expect(view[DRIVE_IO.clutch]).toBeGreaterThan(100);

    // Flat out in neutral the limiter cuts the spark on and off; changing up into 1st cuts it too.
    expect(lever(1)).toBe(0);
    view[DRIVE_IO.throttle] = 1;
    const cuts = new Set<number>();
    for (let i = 0; i < 120; i++) {
      step(1 / 120);
      cuts.add(view[DRIVE_IO.cut]!);
    }
    expect([...cuts].sort()).toEqual([0, 1]);
    expect(view[DRIVE_IO.clutch]).toBe(0);
    view[DRIVE_IO.shift] = 1;
    step(1 / 120);
    expect(view[DRIVE_IO.gear]).toBe(1);
    expect(view[DRIVE_IO.cut]).toBe(1);
  });

  it('answers out-of-range cylinders with NaN instead of trapping', () => {
    expect(wasm.p60_fire_angle(0)).toBeNaN();
    expect(wasm.p60_fire_angle(9)).toBeNaN();
  });
});
