import { describe, expect, it } from 'vitest';
import { cached } from './cached';

describe('cached', () => {
  it('loads once, and keeps a failure until told to retry', async () => {
    let calls = 0;
    const file = cached(async () => {
      calls++;
      if (calls === 1) throw new Error('3_4.col: HTTP 404');
      return calls;
    });
    await expect(file.get()).rejects.toThrow('3_4.col');
    // A render retried after the error sees the same failure, rather than a new load.
    await expect(file.get()).rejects.toThrow('3_4.col');
    expect(calls).toBe(1);
    file.retry();
    await expect(file.get()).resolves.toBe(2);
    file.retry();
    await expect(file.get()).resolves.toBe(2);
    expect(calls).toBe(2);
  });
});

describe('cached, unfinished', () => {
  it('forgets a load that hasn’t finished when a new world opens (a stalled one the last world gave up on)', async () => {
    let calls = 0;
    const file = cached(() => (++calls === 1 ? new Promise<number>(() => undefined) : Promise.resolve(calls)));
    void file.get();
    file.retry();
    await expect(file.get()).resolves.toBe(2);
  });
});
