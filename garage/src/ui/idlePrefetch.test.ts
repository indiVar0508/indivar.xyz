import { describe, expect, it } from 'vitest';
import { createIdlePrefetch, IDLE_DELAY_MS, slowConnection, type Connection, type IdlePrefetchDeps } from './idlePrefetch';

// A fake clock: timers run when it is advanced, in the order they fall due.
function clock() {
  let now = 0;
  let next = 1;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    setTimeout: (run: () => void, ms: number) => {
      const id = next++;
      due.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout: (id: number) => void due.delete(id),
    advance(ms: number) {
      const to = now + ms;
      for (;;) {
        const soonest = [...due].filter(([, timer]) => timer.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
        if (!soonest) break;
        due.delete(soonest[0]);
        now = soonest[1].at;
        soonest[1].run();
      }
      now = to;
    },
    /** Runs only the next timer due within `ms`, leaving any timer it schedules for later pending. */
    advanceOne(ms: number) {
      const to = now + ms;
      const soonest = [...due].filter(([, timer]) => timer.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!soonest) {
        now = to;
        return;
      }
      due.delete(soonest[0]);
      now = soonest[1].at;
      soonest[1].run();
    },
    pending: () => due.size,
  };
}

// A fake requestIdleCallback: the run waits until the test says the browser is idle.
function idleQueue() {
  let next = 1;
  const waiting = new Map<number, () => void>();
  return {
    requestIdleCallback: (run: () => void) => {
      const id = next++;
      waiting.set(id, run);
      return id;
    },
    cancelIdleCallback: (id: number) => void waiting.delete(id),
    /** Runs every idle callback waiting now; whether the timeout was asked for is the caller's business. */
    flush() {
      const runs = [...waiting.values()];
      waiting.clear();
      for (const run of runs) run();
    },
    pending: () => waiting.size,
  };
}

/** The prefetch and the browser it sees: the clock, the idle queue, a connection, and a count of what ran. */
function rig(options: { connection?: Connection; idle?: boolean } = {}) {
  const time = clock();
  const idle = idleQueue();
  const connection = options.connection;
  let prefetches = 0;
  const deps: IdlePrefetchDeps = {
    connection: () => connection,
    prefetch: () => void prefetches++,
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
    ...(options.idle === false ? {} : { requestIdleCallback: idle.requestIdleCallback, cancelIdleCallback: idle.cancelIdleCallback }),
  };
  const prefetch = createIdlePrefetch(deps);
  return { prefetch, time, idle, connection, prefetches: () => prefetches };
}

describe('the idle prefetch', () => {
  it('waits about 2 s, and an idle slot after that, then prefetches once', () => {
    const r = rig();
    expect(r.prefetch.schedule()).toBe(true);
    // Nothing before the delay, nothing until the browser is idle.
    r.time.advance(IDLE_DELAY_MS - 1);
    expect(r.prefetches()).toBe(0);
    r.time.advance(1);
    expect(r.idle.pending()).toBe(1);
    expect(r.prefetches()).toBe(0);
    r.idle.flush();
    expect(r.prefetches()).toBe(1);
    // Never twice, however often it is asked.
    expect(r.prefetch.schedule()).toBe(false);
    r.time.advance(60_000);
    r.idle.flush();
    expect(r.prefetches()).toBe(1);
  });

  it('falls back to a timer where requestIdleCallback is missing', () => {
    const r = rig({ idle: false });
    r.prefetch.schedule();
    r.time.advance(IDLE_DELAY_MS - 1);
    expect(r.prefetches()).toBe(0);
    // The delay, then a task of its own (the timer the fallback uses, due at once).
    r.time.advance(1);
    expect(r.prefetches()).toBe(1);
  });

  it('can be cancelled before it runs, and scheduled again afterwards', () => {
    const r = rig();
    r.prefetch.schedule();
    r.time.advance(1_000);
    r.prefetch.cancel();
    r.time.advance(60_000);
    r.idle.flush();
    expect(r.prefetches()).toBe(0);
    // Cancelled while it waited for the idle slot, too.
    expect(r.prefetch.schedule()).toBe(true);
    r.time.advance(IDLE_DELAY_MS);
    r.prefetch.cancel();
    r.idle.flush();
    expect(r.prefetches()).toBe(0);
  });

  it('cancels the fallback task between the delay and the prefetch, and schedules again', () => {
    const r = rig({ idle: false });
    r.prefetch.schedule();
    r.time.advanceOne(IDLE_DELAY_MS);
    // The delay is up: the fallback task is pending on the fake clock, not yet run.
    expect(r.time.pending()).toBe(1);
    r.prefetch.cancel();
    expect(r.time.pending()).toBe(0);
    r.time.advance(60_000);
    expect(r.prefetches()).toBe(0);
    expect(r.prefetch.schedule()).toBe(true);
    r.time.advance(IDLE_DELAY_MS);
    expect(r.prefetches()).toBe(1);
  });

  it('leaves a metered or slow connection alone: Data Saver, slow-2g, 2g and 3g', () => {
    for (const connection of [{ saveData: true }, { effectiveType: 'slow-2g' }, { effectiveType: '2g' }, { effectiveType: '3g' }, { saveData: true, effectiveType: '4g' }]) {
      const r = rig({ connection });
      expect(r.prefetch.schedule(), JSON.stringify(connection)).toBe(false);
      r.time.advance(60_000);
      r.idle.flush();
      expect(r.prefetches()).toBe(0);
    }
  });

  it('prefetches on a fast connection, or one the browser does not describe', () => {
    for (const connection of [undefined, { effectiveType: '4g' }, { saveData: false, effectiveType: '4g' }]) {
      const r = rig({ connection });
      expect(r.prefetch.schedule()).toBe(true);
      r.time.advance(IDLE_DELAY_MS);
      r.idle.flush();
      expect(r.prefetches()).toBe(1);
    }
  });

  it('leaves it alone if the connection became slow while it waited', () => {
    const r = rig({ connection: { effectiveType: '4g' } });
    r.prefetch.schedule();
    r.time.advance(IDLE_DELAY_MS);
    // The phone switched to 3G under it.
    r.connection!.effectiveType = '3g';
    r.idle.flush();
    expect(r.prefetches()).toBe(0);
    // And it does not try again later.
    expect(r.prefetch.schedule()).toBe(false);
  });

  it('reads the connection fields it is given, and nothing else', () => {
    expect(slowConnection({ saveData: true })).toBe(true);
    expect(slowConnection({ effectiveType: 'slow-2g' })).toBe(true);
    expect(slowConnection({ effectiveType: '2g' })).toBe(true);
    expect(slowConnection({ effectiveType: '3g' })).toBe(true);
    expect(slowConnection({ effectiveType: '4g' })).toBe(false);
    expect(slowConnection({ effectiveType: '4g', saveData: false })).toBe(false);
    expect(slowConnection(undefined)).toBe(false);
    expect(slowConnection(null)).toBe(false);
  });
});
