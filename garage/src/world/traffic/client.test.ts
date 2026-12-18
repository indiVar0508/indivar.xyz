import { describe, expect, it, vi } from 'vitest';
import { createTrafficClient, type FromWorker, type ToWorker, type WorkerLike } from './client';
import { STEP_MS } from './runner';
import { encode, F, HEADER } from './snapshot';

function fake() {
  const sent: ToWorker[] = [];
  const worker: WorkerLike & {
    terminated: boolean;
    emit(message: FromWorker): void;
  } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage: (message: ToWorker) => void sent.push(message),
    terminate() {
      worker.terminated = true;
    },
    emit(message) {
      worker.onmessage?.({ data: message } as MessageEvent<FromWorker>);
    },
  };
  return { worker, sent };
}
const car = (id: number, x: number) => ({
  id,
  kind: 'car' as const,
  variant: 1,
  x,
  z: 0,
  yaw: 0,
  speed: 5,
  braking: false,
});
const roads = { coords: new Float64Array([1, 2, 3, 4]), starts: new Uint32Array([0, 2]) };
const roadInfo = [0, 1, 1, 2];
/** The baked spawn the world hands the worker: where the car stands when the drive opens. */
const spawnPose = { x: 12, z: -4, heading: 0.1, speed: 0 };

describe('the traffic client', () => {
  it('starts one worker, giving it the roads, how many vehicles to run and the baked spawn to seed around', () => {
    const { worker, sent } = fake();
    const spawn = vi.fn(() => worker);
    const client = createTrafficClient({ spawn, seed: 5 });
    expect(spawn).not.toHaveBeenCalled();
    expect(client.state).toBe('idle');
    client.start(15, roads, roadInfo, spawnPose);
    expect(spawn).toHaveBeenCalledOnce();
    expect(sent[0]).toEqual({ type: 'start', seed: 5, target: 15, roads, roadInfo, player: spawnPose });
    expect(client.state).toBe('loading');
    worker.emit({ type: 'ready' });
    expect(client.state).toBe('running');
  });

  it('passes the target on and the player at most every 50 ms', () => {
    const { worker, sent } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo, spawnPose);
    client.setTarget(40);
    expect(sent.at(-1)).toEqual({ type: 'target', target: 40 });
    const p = { x: 1, z: 2, heading: 0.3, speed: 4 };
    client.setPlayer(p, 1000);
    client.setPlayer({ ...p, x: 2 }, 1020);
    client.setPlayer({ ...p, x: 3 }, 1060);
    expect(sent.filter((m) => m.type === 'player')).toEqual([
      { type: 'player', player: p },
      { type: 'player', player: { ...p, x: 3 } },
    ]);
  });

  it('blends the last two snapshots on sim time, and reports the count', () => {
    const { worker } = fake();
    let t = 1000;
    const client = createTrafficClient({ spawn: () => worker, seed: 1, now: () => t });
    client.start(15, roads, roadInfo, spawnPose);
    worker.emit({ type: 'ready' });
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 10) });
    t += STEP_MS;
    worker.emit({ type: 'snapshot', data: encode([car(1, 10), car(2, 50)], 11) });
    expect(client.arrived(t)).toBe(true);
    expect(client.arrived(t)).toBe(false);
    expect(client.count).toBe(2);
    // The display runs one step behind the newest snapshot: at its arrival it is at the earlier pose, a step later at the later.
    expect(client.blend(t).count).toBe(2);
    expect(client.blend(t).out[HEADER + F.x]).toBeCloseTo(0, 3);
    expect(client.blend(t + STEP_MS / 2).out[HEADER + F.x]).toBeCloseTo(5, 3);
    expect(client.blend(t + STEP_MS * 9).out[HEADER + F.x]).toBeCloseTo(10, 3);
  });

  it('moves evenly when snapshots arrive 30 and 45 ms apart', () => {
    const { worker } = fake();
    let t = 0;
    const client = createTrafficClient({ spawn: () => worker, seed: 1, now: () => t });
    client.start(15, roads, roadInfo, spawnPose);
    worker.emit({ type: 'ready' });
    // Sim steps are 33.3 ms apart; the worker's timer delivers them 30 and 45 ms apart, a vehicle moving 1 m a step.
    // A 15 ms timer runs a step when 33.3 ms are owed, so arrivals are 30 or 45 ms apart.
    const arrivals: [number, number][] = Array.from({ length: 120 }, (_, step) => [15 * Math.ceil((step * STEP_MS) / 15), step]);
    const at = arrivals.at(-1)![0];
    const xs: number[] = [];
    let next = 0;
    for (let frame = 0; frame * 16.67 < at; frame++) {
      t = frame * 16.67;
      while (next < arrivals.length && arrivals[next]![0] <= t) {
        const [when, step] = arrivals[next++]!;
        const keep = t;
        t = when;
        worker.emit({ type: 'snapshot', data: encode([car(1, step)], step) });
        t = keep;
        client.arrived(t);
      }
      if (next > 20) xs.push(client.blend(t).out[HEADER + F.x]!);
    }
    const dx = xs.slice(1).map((x, i) => x - xs[i]!);
    const mean = dx.reduce((a, b) => a + b, 0) / dx.length;
    const sd = Math.sqrt(dx.reduce((a, b) => a + (b - mean) ** 2, 0) / dx.length);
    expect(sd / mean).toBeLessThan(0.15);
    expect(Math.min(...dx)).toBeGreaterThan(0);
  });

  it('terminates its worker when disposed, and ignores what it says after', () => {
    const { worker } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo, spawnPose);
    client.dispose();
    expect(worker.terminated).toBe(true);
    expect(client.state).toBe('stopped');
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)]) });
    expect(client.count).toBe(0);
  });

  it('is failed, with no traffic, if the worker errors', () => {
    const { worker } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo, spawnPose);
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 3) });
    worker.emit({ type: 'error', message: 'boom' });
    expect(client.state).toBe('failed');
    expect(client.error).toBe('boom');
    expect(client.count).toBe(0);
    // Whatever it last said is forgotten: nothing is placed or drawn from a stale snapshot.
    expect(client.blend(1000).count).toBe(0);
  });

  it('tells the worker where a shoved body is, for it to take the vehicle on from there', () => {
    const { worker, sent } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo, spawnPose);
    client.adopt(12, { x: 4, z: 5, heading: 0.2, speed: 3 });
    expect(sent.at(-1)).toEqual({ type: 'adopt', id: 12, body: { x: 4, z: 5, heading: 0.2, speed: 3 } });
  });
});

describe('the traffic client and the baked spawn (C1 fix 3)', () => {
  it('hands the worker the spawn in its start message, so it seeds without a page frame', () => {
    const { worker, sent } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 5 });
    client.start(15, roads, roadInfo, spawnPose);
    expect(sent[0]).toEqual({ type: 'start', seed: 5, target: 15, roads, roadInfo, player: spawnPose });
    client.adopt(3, { x: 1, z: 2, heading: 0, speed: 0 });
    expect(sent.at(-1)).toEqual({ type: 'adopt', id: 3, body: { x: 1, z: 2, heading: 0, speed: 0 } });
  });
});

describe('the traffic client’s clock at the reveal (C1 fix 4, round 2)', () => {
  it('rebases on the first snapshot after the hold is released, so the blend does not run ahead', () => {
    const { worker } = fake();
    let t = 1000;
    const client = createTrafficClient({ spawn: () => worker, seed: 1, now: () => t });
    client.start(15, roads, roadInfo, spawnPose);
    worker.emit({ type: 'ready' });
    // The world is held: the sim seeds and then stands still for two seconds of snapshots, all of step 100 (x = 0).
    client.setHold(true);
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 100) });
    for (let i = 0; i < 60; i++) {
      t += STEP_MS;
      worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 100) });
      client.arrived(t);
    }
    // Released, the sim steps: the very next snapshot is step 101, a vehicle a step's travel (1 m) further on at 30 m/s.
    client.setHold(false);
    t += STEP_MS;
    worker.emit({ type: 'snapshot', data: encode([{ ...car(1, 1), speed: 30 }], 101) });
    // The blend right after the release is at the newest step, not extrapolated seconds ahead of it: a vehicle doing
    // 30 m/s is drawn within a step's travel (1 m) of where the snapshot put it. Past the newest snapshot the blender
    // carries vehicles on along their heading, so a stale clock shows up as a vehicle a dozen metres down the road.
    const just = client.blend(t).out[HEADER + F.z]!;
    const frame = client.blend(t + STEP_MS).out[HEADER + F.z]!;
    expect(Math.abs(just), 'the blend at the release extrapolates at most a step').toBeLessThanOrEqual(1);
    expect(Math.abs(frame), 'and a frame later').toBeLessThanOrEqual(1);
  });

  it('carries the sim’s adoption answers, per vehicle id, from the snapshot that answers', () => {
    const { worker } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1, now: () => 0 });
    client.start(15, roads, roadInfo, spawnPose);
    worker.emit({ type: 'ready' });
    expect(client.step).toBe(0);
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 7) });
    expect(client.step).toBe(7);
    expect(client.answer(1)).toBeUndefined();
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 8, [[1, 1], [2, 0]]) });
    expect(client.step).toBe(8);
    expect(client.answer(1)).toEqual({ step: 8, ok: true });
    // Taking an answer clears it: one request, one answer, so the page cannot re-ask every physics step off it.
    expect(client.answer(1)).toBeUndefined();
    expect(client.answer(2)).toEqual({ step: 8, ok: false });
    // An answer waits for its slot, whatever snapshots come in meanwhile: the worker sends it in a flush, and the regular
    // snapshot can land before the next physics step reads it (C1 fix A, round 3).
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 9, [[3, 0]]) });
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 10) });
    expect(client.answer(3)).toEqual({ step: 9, ok: false });
    expect(client.answer(1)).toBeUndefined();
    // One that no slot takes within a second (its vehicle has gone) is dropped.
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 11, [[4, 1]]) });
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 42) });
    expect(client.answer(4)).toBeUndefined();
  });

  it('shows a flush of the newest step (an adoption) at once, and takes no clock sample from it', () => {
    const t = 1.4 * STEP_MS;
    const run = (flush: boolean) => {
      const { worker } = fake();
      const client = createTrafficClient({ spawn: () => worker, seed: 1, now: () => 0 });
      client.start(15, roads, roadInfo, spawnPose);
      worker.emit({ type: 'ready' });
      worker.emit({ type: 'snapshot', data: encode([car(1, 0)], 7) });
      worker.emit({ type: 'snapshot', data: encode([car(1, 10)], 8) });
      let flushed = NaN;
      if (flush) {
        // The worker's flush after an adoption is of step 8 again, with the adopted vehicle where the body is: it shows
        // at once, so the page's servo stops pulling the body back toward the lane it was shoved off.
        worker.emit({ type: 'snapshot', data: encode([car(1, 12)], 8, [[1, 1]]) });
        flushed = client.blend(t).out[HEADER + F.x]!;
      }
      worker.emit({ type: 'snapshot', data: encode([car(1, 20)], 9) });
      return { flushed, next: client.blend(t + STEP_MS).out[HEADER + F.x]!, answer: client.answer(1) };
    };
    const withFlush = run(true);
    expect(withFlush.flushed).toBe(12);
    expect(withFlush.answer).toEqual({ step: 8, ok: true });
    // The clock is where it would be without the flush: a late duplicate of step 8 is no sample of the sim's clock.
    const without = run(false);
    const offsetOf = (x: number, from: number) => x - from;
    expect(offsetOf(withFlush.next, 12) / 8).toBeCloseTo(offsetOf(without.next, 10) / 10, 6);
  });
});
