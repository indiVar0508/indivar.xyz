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
  it('keeps a load still under way when a new world opens: a mid-prefetch open joins it instead of starting again', async () => {
    // LD1fix, review A4: the p60's prefetch is pending when the drive opens. A retry at that moment used to discard the
    // promise, and the world's own get started a second instantiation. It must be the same promise, one load.
    let calls = 0;
    let release!: (value: number) => void;
    const file = cached(() => {
      calls++;
      return new Promise<number>((resolve) => (release = resolve));
    });
    const prefetch = file.get();
    file.retry(); // the world opens while the prefetch is still in flight
    const opened = file.get();
    expect(opened).toBe(prefetch);
    release(7);
    await expect(prefetch).resolves.toBe(7);
    await expect(opened).resolves.toBe(7);
    expect(calls).toBe(1);
    // A finished load is kept across openings too: no second instantiation on the next drive.
    file.retry();
    await expect(file.get()).resolves.toBe(7);
    expect(calls).toBe(1);
  });
});
