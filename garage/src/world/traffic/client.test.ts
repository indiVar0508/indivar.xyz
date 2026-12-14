import { describe, expect, it, vi } from 'vitest';
import { createTrafficClient, type FromWorker, type ToWorker, type WorkerLike } from './client';
import { STEP_MS } from './runner';
import { encode } from './snapshot';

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

  it('blends the last two snapshots as the next one is due, and reports the count', () => {
    const { worker } = fake();
    const client = createTrafficClient({ spawn: () => worker, seed: 1 });
    client.start(15, roads, roadInfo);
    worker.emit({ type: 'ready' });
    worker.emit({ type: 'snapshot', data: encode([car(1, 0)]) });
    client.arrived(1000);
    worker.emit({ type: 'snapshot', data: encode([car(1, 10), car(2, 50)]) });
    client.arrived(1000 + STEP_MS);
    expect(client.count).toBe(2);
    const half = client.blend(1000 + STEP_MS * 1.5);
    expect(half.count).toBe(2);
    expect(half.out[1 + 3]).toBeCloseTo(5, 4);
    const held = client.blend(1000 + STEP_MS * 9);
    expect(held.out[1 + 3]).toBeCloseTo(10, 4);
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
    worker.emit({ type: 'error', message: 'boom' });
    expect(client.state).toBe('failed');
    expect(client.error).toBe('boom');
    expect(client.count).toBe(0);
  });
});
