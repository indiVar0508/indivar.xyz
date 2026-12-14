import { describe, expect, it } from 'vitest';
import { createAttacher, createStreamer, nearSet, type Spot } from './streaming';

const tiles = (n: number): Spot[] => Array.from({ length: n }, (_, k) => ({ key: `t${k}`, x: k * 100, z: 0 }));
const flush = async () => {
  for (let n = 0; n < 20; n++) await Promise.resolve();
};
/** A load the test settles by hand. */
function manual() {
  const waiting = new Map<string, { resolve(value: string): void; reject(error: Error): void }>();
  const started: string[] = [];
  const load = (key: string) =>
    new Promise<string>((resolve, reject) => {
      started.push(key);
      waiting.set(key, { resolve, reject });
    });
  return { load, started, waiting, settle: (key: string) => waiting.get(key)!.resolve(key) };
}

describe('nearSet', () => {
  const grid = Array.from({ length: 36 }, (_, k) => ({ i: (k % 6) - 3, j: Math.floor(k / 6) - 3 }));
  it('takes the tiles whose square meets the circle round the spawn: 3x3 for a spawn at a tile centre and radius 182+', () => {
    const near = nearSet(grid, [128, 128], 190, 256);
    // Spawn is the centre of tile (0, 0); 190 m reaches each neighbour's near corner (181 m).
    expect(near.map(({ i, j }) => `${i},${j}`).sort()).toEqual(['-1,-1', '-1,0', '-1,1', '0,-1', '0,0', '0,1', '1,-1', '1,0', '1,1'].sort());
  });
  it('leaves a corner tile out when the circle misses its corner, and holds only tiles that exist', () => {
    const near = nearSet(grid, [128, 128], 130, 256);
    expect(near.map(({ i, j }) => `${i},${j}`)).not.toContain('1,1');
    expect(nearSet([{ i: 0, j: 0 }], [5000, 5000], 300, 256)).toEqual([]);
  });
  it('includes the tile the spawn is in whatever the radius', () => {
    expect(nearSet(grid, [10, 10], 0, 256)).toEqual([{ i: 0, j: 0 }]);
  });
});

describe('createStreamer', () => {
  it('fetches the tile nearest the car first, and re-sorts as the car moves whenever a slot frees', async () => {
    const m = manual();
    const at: [number, number] = [0, 0];
    const streamer = createStreamer({ tiles: tiles(10), load: m.load, at: () => at, limit: 2, buffer: 100 });
    streamer.start();
    expect(m.started).toEqual(['t0', 't1']);
    at[0] = 900; // the car drives to the far end
    m.settle('t0');
    await flush();
    expect(m.started.at(-1)).toBe('t9');
    at[0] = 450;
    m.settle('t1');
    await flush();
    expect(['t4', 't5']).toContain(m.started.at(-1));
  });

  it('never has more than 4 fetches in flight', async () => {
    const m = manual();
    const streamer = createStreamer({ tiles: tiles(12), load: m.load, at: () => [0, 0], buffer: 100 });
    streamer.start();
    expect(streamer.state().inFlight).toHaveLength(4);
    for (const key of [...m.started]) m.settle(key);
    await flush();
    expect(streamer.state().inFlight.length).toBeLessThanOrEqual(4);
    expect(m.started).toHaveLength(8);
  });

  it('hands over one decoded tile a call, the nearest to the car, and holds fetching while 4 wait to be attached', async () => {
    const m = manual();
    const streamer = createStreamer({ tiles: tiles(12), load: m.load, at: () => [0, 0] });
    streamer.start();
    for (const key of [...m.started]) m.settle(key);
    await flush();
    expect(streamer.state().ready).toHaveLength(4);
    expect(m.started).toHaveLength(4); // nothing more until some are taken
    expect(streamer.take()?.key).toBe('t0');
    expect(m.started).toHaveLength(5);
    expect(streamer.take()?.key).toBe('t1');
  });

  it('stops fetching on abort, and drops results that arrive late', async () => {
    const m = manual();
    const streamer = createStreamer({ tiles: tiles(8), load: m.load, at: () => [0, 0], buffer: 100 });
    streamer.start();
    streamer.abort();
    for (const key of [...m.started]) m.settle(key);
    await flush();
    expect(m.started).toHaveLength(4);
    expect(streamer.take()).toBeNull();
    expect(streamer.state().ready).toEqual([]);
  });

  it('pauses while inactive (a hidden tab) and goes on at resume', async () => {
    const m = manual();
    let active = false;
    const streamer = createStreamer({ tiles: tiles(3), load: m.load, at: () => [0, 0], active: () => active });
    streamer.start();
    expect(m.started).toEqual([]);
    active = true;
    streamer.resume();
    expect(m.started).toHaveLength(3);
  });

  it('retries a failed tile twice, then reports it and goes on', async () => {
    const attempts: Record<string, number> = {};
    const failed: string[] = [];
    const delays: number[] = [];
    const streamer = createStreamer({
      tiles: tiles(3),
      load: async (key) => {
        attempts[key] = (attempts[key] ?? 0) + 1;
        if (key === 't1') throw new Error('t1.col: HTTP 404');
        return key;
      },
      at: () => [0, 0],
      sleep: async (ms) => void delays.push(ms),
      onFailed: (key) => failed.push(key),
    });
    streamer.start();
    await flush();
    expect(attempts).toEqual({ t0: 1, t1: 3, t2: 1 });
    expect(delays).toHaveLength(2);
    expect(delays[1]!).toBeGreaterThan(delays[0]!);
    expect(failed).toEqual(['t1']);
    expect(streamer.state().failed).toEqual(['t1']);
    expect(streamer.state().ready.sort()).toEqual(['t0', 't2']);
  });

  it('a retry that succeeds is not a failure', async () => {
    let calls = 0;
    const streamer = createStreamer({ tiles: tiles(1), load: async (key) => (++calls < 3 ? Promise.reject(new Error('x')) : key), at: () => [0, 0], sleep: async () => undefined });
    streamer.start();
    await flush();
    expect(streamer.state()).toMatchObject({ failed: [], ready: ['t0'] });
  });

  it('reuses what a first trip loaded: a second streamer over cached loads is ready at once, with nothing fetched', async () => {
    const cache = new Map<string, Promise<string>>();
    let fetches = 0;
    const load = (key: string) => cache.get(key) ?? (fetches++, cache.set(key, Promise.resolve(key)), cache.get(key)!);
    for (let trip = 0; trip < 2; trip++) {
      const streamer = createStreamer({ tiles: tiles(3), load, at: () => [0, 0] });
      streamer.start();
      await flush();
      expect(streamer.state().ready).toHaveLength(3);
    }
    expect(fetches).toBe(3);
  });
});

describe('createAttacher', () => {
  it('attaches at most one tile a frame, after preparing it, and nothing once stopped', async () => {
    const m = manual();
    const streamer = createStreamer({ tiles: tiles(3), load: m.load, at: () => [0, 0] });
    streamer.start();
    for (const key of [...m.started]) m.settle(key);
    await flush();
    const attached: string[] = [];
    let release!: () => void;
    const attacher = createAttacher(
      streamer,
      () => new Promise<void>((resolve) => (release = resolve)),
      (key) => attached.push(key),
    );
    attacher.frame();
    attacher.frame(); // still preparing the first: no second tile taken
    expect(streamer.state().ready).toHaveLength(2);
    release();
    await flush();
    expect(attached).toEqual(['t0']);
    attacher.frame();
    release();
    await flush();
    expect(attached).toEqual(['t0', 't1']);
    attacher.frame();
    attacher.stop();
    release();
    await flush();
    expect(attached).toEqual(['t0', 't1']);
  });
});
