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

describe('the traffic client', () => {
  it('starts one worker, giving it the roads and how many vehicles to run', () => {
    const { worker, sent } = fake();
    const spawn = vi.fn(() => worker);
    const client = createTrafficClient({ spawn, seed: 5 });
    expect(spawn).not.toHaveBeenCalled();
    expect(client.state).toBe('idle');
    client.start(15, roads, roadInfo);
    expect(spawn).toHaveBeenCalledOnce();
    expect(sent[0]).toEqual({ type: 'start', seed: 5, target: 15, roads, roadInfo });
    expect(client.state).toBe('loading');
    worker.emit({ type: 'ready' });
    expect(client.state).toBe('running');
  });

  it('passes the target on and the player at most every 50 ms', () => {
    const { worker, sent } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo);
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
    client.start(15, roads, roadInfo);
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
    client.start(15, roads, roadInfo);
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
    client.start(15, roads, roadInfo);
    client.dispose();
    expect(worker.terminated).toBe(true);
    expect(client.state).toBe('stopped');
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)]) });
    expect(client.count).toBe(0);
  });

  it('is failed, with no traffic, if the worker errors', () => {
    const { worker } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo);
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
    client.start(15, roads, roadInfo);
    client.adopt(12, { x: 4, z: 5, heading: 0.2, speed: 3 });
    expect(sent.at(-1)).toEqual({ type: 'adopt', id: 12, body: { x: 4, z: 5, heading: 0.2, speed: 3 } });
  });
});
