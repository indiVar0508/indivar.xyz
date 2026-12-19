// The drive's effects, wired to the signals that already exist (M4 S6): tyre smoke from the car's own contact patches,
// sea spray from the revetment where the ocean's white water breaks, and an exhaust puff from a vehicle's tailpipe as it
// pulls away. The rendering and the simulation are the runek-style <Particles> component; this file only reads signals
// and calls its handle. No signal here changes handling: everything is read after the frame's physics step, and the car
// model's per-wheel slip, load and contact are read as `carPhysics.ts` writes them.

import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { DRIVE_IO } from '../engine/p60';
import { QA } from '../qa';
import { useAreaFile } from './Area';
import type { CarHandle } from './Car';
import { driveIo } from './carPhysics';
import type { Vec3 } from '../math';
import { WATER_LEVEL } from './format';
import { particlePause, particleStats, type ParticlesHandle } from './runek/Particles';
import { TIDE } from './runek/Ocean';
import { seaClock } from './runek/seaClock';
import { SPRAY_RANGE, breaking, crestAt, seaSamples, unevenAt, type SpraySample } from './runek/spray';
import { EXHAUST_MOUNT } from './traffic/sizes';
import { EXHAUST_RANGE, exhaustRead } from './traffic/Traffic';

/** A wheel smokes only with real load on it (N): an airborne or unloaded wheel has nothing to scrub. */
const SMOKE_LOAD = 700;
/** The car must be moving (m/s) for a slide to make smoke: smoke at a standstill is not a manoeuvre. */
const SMOKE_SPEED = 2;
/** The slip a rear tyre smokes at with the handbrake down, and with the throttle. S1 calibrated the lever to hold the
 *  rears near −0.18 and no further than about −0.45, so the handbrake's own threshold is set below the lever's target:
 *  a slide at the lever's full hold (the probe measures −0.18) still smokes. The throttle's wheelspin has to pass the
 *  tyre's peak on its own, so it keeps the higher line (and ABS braking, with no handbrake, never reaches it). */
const SMOKE_REAR_HANDBRAKE = 0.11;
const SMOKE_REAR = 0.34;
/** The slip a front tyre must reach to show anything: past the ABS's own working range (S1 measures it to about −0.5 at
 *  its worst), so ordinary ABS braking leaves no smoke. Without the assists a locked front reaches −0.6 and more. */
const SMOKE_FRONT = 0.6;
/** The sea's surface, as the Ocean draws it (WATER_LEVEL + its tide): the spray leaves from just above it. */
const SEA_SURFACE = WATER_LEVEL + TIDE;
/** How far seaward of the revetment line the spray is thrown (m): out over the outer stone, not onto the promenade. */
const SPRAY_OFFSET = 3.2;

/** v turned by the unit quaternion q = [x, y, z, w], as the car's body is read from Rapier. */
function turn(q: { x: number; y: number; z: number; w: number }, [x, y, z]: Vec3): Vec3 {
  const [tx, ty, tz] = [2 * (q.y * z - q.z * y), 2 * (q.z * x - q.x * z), 2 * (q.x * y - q.y * x)];
  return [x + q.w * tx + q.y * tz - q.z * ty, y + q.w * ty + q.z * tx - q.x * tz, z + q.w * tz + q.x * ty - q.y * tx];
}

/**
 * Mounted beside the car and the traffic (inside the fixed-step physics, after both): every frame it reads the car's
 * per-wheel contact, the ocean's own clock at the revetment samples near the camera, and the near vehicles' filtered
 * acceleration, and spawns into the one particle field. The field is bounded by the component's rings, so a long slide
 * or a busy queue costs the same as a short one.
 */
export function Effects({ car, particles }: { car: RefObject<CarHandle | null>; particles: RefObject<ParticlesHandle | null> }) {
  const camera = useThree((state) => state.camera);
  const file = useAreaFile();
  const samples = useMemoSamples(file?.seaface?.revetment);
  // The crest share each sample last showed: a spray burst is an upward crossing, not every frame a crest is high. NaN on
  // the first look, so the first frame records the phase instead of firing every sample at once.
  const lastCrest = useMemo(() => new Float32Array(samples.length).fill(Number.NaN), [samples]);
  // Spawn debts: how much of a particle each emitter owes, so a rate is a rate whatever the frame time. Fixed arrays.
  const smokeDebt = useRef(new Float32Array(4)).current;
  const exhaustDebt = useRef(new Float32Array(24)).current;
  const exhaustSeen = useRef(new Int32Array(24).fill(-1)).current;
  const resets = useRef(-1);

  useFrame((_, delta) => {
    const particlesNow = particles.current;
    if (!particlesNow) return;
    const dt = Math.min(0.1, delta);
    const handle = car.current;
    const body = handle?.body;
    if (handle && body) {
      // A reset (spawn, R) puts the car somewhere else: its old smoke must not follow it.
      if (handle.resets !== resets.current) {
        resets.current = handle.resets;
        particlesNow.clear();
        smokeDebt.fill(0);
      }
      const sim = handle.sim;
      const io = driveIo(sim);
      const at = body.translation();
      const q = body.rotation();
      const up = turn(q, [0, 1, 0]);
      const speed = Math.abs(io[DRIVE_IO.speed]!);
      const handbrake = io[DRIVE_IO.handbrake]!;
      const velocity = body.linvel();
      for (let wheel = 0; wheel < 4; wheel++) {
        const hit = io[DRIVE_IO.hit(wheel)]! > 0.5;
        const load = io[DRIVE_IO.suspension(wheel)]!;
        const slip = io[DRIVE_IO.slip(wheel)]!;
        const compression = io[DRIVE_IO.compression(wheel)]!;
        // No smoke airborne, unloaded or at a standstill; and a front wheel only past the ABS's working slip.
        const threshold = wheel < 2 ? SMOKE_FRONT : handbrake > 0.25 ? SMOKE_REAR_HANDBRAKE : SMOKE_REAR;
        if (!hit || load < SMOKE_LOAD || speed < SMOKE_SPEED || Math.abs(slip) < threshold) {
          smokeDebt[wheel] = 0;
          continue;
        }
        const strength = Math.min(1, (Math.abs(slip) - threshold) / (wheel < 2 ? 0.3 : 0.2));
        smokeDebt[wheel] = Math.min(3, smokeDebt[wheel]! + dt * (12 + 20 * strength));
        // The contact patch: the mount in the body's frame, out to the wheel's reach, less what the suspension has taken up.
        const mount = turn(q, sim.mounts[wheel]!);
        const drop = Math.max(0, sim.reach - compression);
        const [x, y, z] = [at.x + mount[0] - up[0] * drop, at.y + mount[1] - up[1] * drop + 0.12, at.z + mount[2] - up[2] * drop];
        // The smoke leaves with the wheel: most of the car's own speed, so it trails the car rather than being left behind.
        // Two puffs a frame at most, however fast the slider is: the ring bounds the rest.
        for (let n = 0; n < 2 && smokeDebt[wheel]! >= 1; n++) {
          particlesNow.smoke(wheel, x, y, z, velocity.x * 0.22, velocity.y * 0.1, velocity.z * 0.22, strength);
          smokeDebt[wheel]! -= 1;
        }
      }
    }

    // Sea spray: the ocean's own clock, evaluated at the revetment samples near the camera. A sample fires once per crest
    // that arrives at it (an upward crossing), so the spray and the white water break on the same crest. A far sample's
    // crest is still recorded, so a camera that arrives at it does not find a crest already high and fire late.
    if (samples.length && lastCrest.length === samples.length) {
      const t = seaClock.time;
      const [cx, cz] = [camera.position.x, camera.position.z];
      let rank = 0;
      for (let i = 0; i < samples.length; i++) {
        const sample = samples[i]!;
        const crest = crestAt(sample.x, sample.z, t);
        const away = Math.hypot(sample.x - cx, sample.z - cz);
        if (away > SPRAY_RANGE) {
          lastCrest[i] = crest;
          continue;
        }
        const uneven = unevenAt(sample.x, sample.z, t, sample.ax, sample.az);
        const before = lastCrest[i]!;
        lastCrest[i] = crest;
        if (Number.isNaN(before) || !breaking(crest, before, uneven)) continue;
        rank++;
        // One burst of two droplets a crest, thrown seaward and up. The emitter is the sample's rank among the near
        // samples, so neighbouring samples do not overwrite each other's ring within a frame.
        const strength = Math.min(1, 0.35 + 0.65 * uneven);
        const x = sample.x + sample.nx * SPRAY_OFFSET;
        const z = sample.z + sample.nz * SPRAY_OFFSET;
        // Above the stone, not behind it: the water breaks over the outer tetrapods, which stand about half a metre over the
        // tide, so the droplets start over them and are thrown up from there.
        // A burst is a score of droplets from one emitter, each with its own throw, so it opens into a plume.
        const droplets = 16 + Math.round(6 * strength);
        for (let n = 0; n < droplets; n++) particlesNow.spray(rank, x, SEA_SURFACE + 0.9, z, sample.nx, sample.nz, strength);
      }
    }

    // Exhaust: the near vehicles the traffic handed over this frame, from the tailpipe's mount, on the filtered
    // acceleration it already keeps for its own lean. Pulling away (a positive acceleration while still slow) is what
    // makes a puff; braking and coasting make none. Buses smoke most, taxis and cars faintly.
    const sources = exhaustRead.count;
    for (let i = 0; i < sources; i++) {
      const source = exhaustRead.sources[i]!;
      const slot = i % exhaustDebt.length;
      if (exhaustSeen[slot] !== source.id) {
        exhaustSeen[slot] = source.id;
        exhaustDebt[slot] = 0;
      }
      const bus = source.model === 'bus' || source.model === 'decker';
      // A bus leaves a stop at the sim's own 0.8 m/s² and a car at 1.2: the puff starts below both, and its weight is
      // scaled so a bus at full pull is the strongest smoke on the road.
      const floor = bus ? 0.3 : 0.5;
      const pulling = !source.braking && source.accel > floor && source.speed < 22;
      const strength = Math.min(1, Math.max(0, (source.accel - floor) / (bus ? 0.8 : 0.9))) * (bus ? 1 : 0.5);
      if (!pulling || strength <= 0 || Math.hypot(source.x - camera.position.x, source.z - camera.position.z) > EXHAUST_RANGE) {
        exhaustDebt[slot] = 0;
        continue;
      }
      exhaustDebt[slot] = Math.min(3, exhaustDebt[slot]! + dt * ((bus ? 6 : 3) + (bus ? 10 : 5) * strength));
      const mount = EXHAUST_MOUNT[source.model];
      // The mount in the drawn body's own frame (c, s are its yaw's cosine and sine): the tailpipe rides the body.
      const x = source.x + source.c * mount.x + source.s * mount.z;
      const z = source.z - source.s * mount.x + source.c * mount.z;
      const y = source.y + mount.y;
      // Backward is the model's −z: −(s, c) in the world.
      const [bx, bz] = [-source.s, -source.c];
      for (let n = 0; n < 2 && exhaustDebt[slot]! >= 1; n++) {
        particlesNow.exhaust(i, x, y, z, bx, bz, strength, bus ? 1 : 0.3);
        exhaustDebt[slot]! -= 1;
      }
    }
  });

  // QA's view of the effects: live instances, what was spawned and the samples/vehicles they were offered.
  useEffect(() => {
    if (!QA) return;
    const hooks = {
      live: () => particleStats.live,
      kinds: () => particles.current?.counts() ?? ([0, 0, 0] as [number, number, number]),
      spots: () => particles.current?.spots() ?? [],
      pause: (on: boolean) => {
        particlePause.on = on;
      },
      clear: () => particles.current?.clear(),
      spawned: () => particleStats.spawned,
      draws: () => particleStats.drawn,
      samples: () => samples.length,
      exhaust: () => exhaustRead.count,
      clock: () => seaClock.time,
      sources: () =>
        Array.from({ length: exhaustRead.count }, (_, i) => {
          const source = exhaustRead.sources[i]!;
          return { id: source.id, model: source.model, accel: source.accel, speed: source.speed, braking: source.braking };
        }),
    };
    Object.assign(window, { garageEffects: hooks });
    return () => {
      delete (window as { garageEffects?: typeof hooks }).garageEffects;
    };
  }, [samples]);

  return null;
}

/** The revetment samples, made once per area file: the sea face's own line, every eight metres. */
function useMemoSamples(revetment: readonly (readonly [number, number])[] | undefined): SpraySample[] {
  const made = useRef<{ line: unknown; samples: SpraySample[] }>({ line: null, samples: [] });
  if (made.current.line === revetment) return made.current.samples;
  const samples = revetment ? seaSamples(revetment, 8) : [];
  made.current = { line: revetment, samples };
  return samples;
}
