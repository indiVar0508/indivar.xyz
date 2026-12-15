// The idle prefetch (plan M3 L3): about 2 s after the garage is ready and the player has done nothing, the drive's
// chunk, area.json and the near tiles start loading by themselves, through the same prefetch a hover over Drive out
// starts (`prefetch.ts`, `Area.prefetchArea`). A quick click then no longer waits for the network.
//
// Metered and slow connections are left alone: Data Saver, and an `effectiveType` of slow-2g, 2g or 3g. The pointer's
// own prefetch keeps its Data Saver rule (prefetch.ts); this one adds the slow connection.
//
// Everything the browser provides is injected, so the rule and the wait can be tested on a fake clock, a fake
// requestIdleCallback and a fake `navigator.connection`. It runs at most once a page.

/** The connection fields the rule reads: `navigator.connection`, where the browser has it. */
export type Connection = { saveData?: boolean; effectiveType?: string };

/** The `effectiveType`s on which nothing is prefetched: 2G and 3G. */
const SLOW: readonly string[] = ['slow-2g', '2g', '3g'];

/** About how long after the garage is ready the prefetch waits (ms). */
export const IDLE_DELAY_MS = 2_000;

/** How long the idle slot may be put off before the prefetch goes anyway (ms): a garage that never idles still prefetches. */
export const IDLE_TIMEOUT_MS = 1_000;

/** Whether the connection is one to leave alone: Data Saver on, or 2G/3G. */
export function slowConnection(connection: Connection | undefined | null): boolean {
  if (!connection) return false;
  return connection.saveData === true || (connection.effectiveType !== undefined && SLOW.includes(connection.effectiveType));
}

/** What the prefetch needs: the connection to read, the prefetch to run, and the browser's timers. */
export type IdlePrefetchDeps = {
  /** Read when it is scheduled and again when it runs: a connection can change under it. */
  connection?: () => Connection | undefined | null;
  prefetch: () => void;
  setTimeout: (run: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  requestIdleCallback?: (run: () => void, options: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
  delayMs?: number;
  idleTimeoutMs?: number;
};

/** Schedules the idle prefetch; `schedule` is a no-op once it has been scheduled or run, and after a skip. */
export type IdlePrefetch = {
  /** Waits the delay, then an idle slot, then prefetches. False if it was not started (already done, or a slow connection). */
  schedule: () => boolean;
  /** Stops a scheduled prefetch that has not run (leaving the garage, say). A prefetch that already ran is not undone. */
  cancel: () => void;
};

export function createIdlePrefetch(deps: IdlePrefetchDeps): IdlePrefetch {
  const delay = deps.delayMs ?? IDLE_DELAY_MS;
  const timeout = deps.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  let timer: number | null = null;
  let idle: number | null = null;
  // 'idle' before anything, 'waiting' while the delay or the idle slot is pending, 'done' once it ran or was skipped.
  let state: 'idle' | 'waiting' | 'done' = 'idle';

  const fire = () => {
    idle = null;
    timer = null;
    if (state !== 'waiting') return;
    // The connection may have changed while it waited: a phone that switched to 3G is left alone too.
    if (slowConnection(deps.connection?.())) {
      state = 'done';
      return;
    }
    state = 'done';
    deps.prefetch();
  };

  const afterDelay = () => {
    timer = null;
    if (state !== 'waiting') return;
    if (deps.requestIdleCallback) idle = deps.requestIdleCallback(fire, { timeout });
    // No requestIdleCallback (Safari until 18): the delay is the wait, and a task of its own is close enough to idle.
    // Its id is kept too, so `cancel` can stop it before it runs.
    else timer = deps.setTimeout(fire, 0);
  };

  return {
    schedule: () => {
      if (state !== 'idle') return false;
      if (slowConnection(deps.connection?.())) {
        state = 'done';
        return false;
      }
      state = 'waiting';
      timer = deps.setTimeout(afterDelay, delay);
      return true;
    },
    cancel: () => {
      if (timer !== null) deps.clearTimeout(timer);
      if (idle !== null) deps.cancelIdleCallback?.(idle);
      timer = null;
      idle = null;
      if (state === 'waiting') state = 'idle';
    },
  };
}

/** The connection the page has (`navigator.connection`, where it is): read fresh each time, never held. */
function pageConnection(): Connection | undefined {
  return (navigator as Navigator & { connection?: Connection }).connection;
}

/** The one idle prefetch of the page, made on first use so that importing this module needs no browser. */
let singleton: IdlePrefetch | null = null;
function pageIdlePrefetch(): IdlePrefetch {
  singleton ??= createIdlePrefetch({
    connection: pageConnection,
    prefetch: () => {
      // The world chunk and the area through the garage's own prefetch: one path, and it never runs twice anyway.
      void import('./prefetch').then((prefetch) => prefetch.prefetchWorld());
    },
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (id) => window.clearTimeout(id),
    requestIdleCallback: typeof window.requestIdleCallback === 'function' ? (run, options) => window.requestIdleCallback(run, options) : undefined,
    cancelIdleCallback: typeof window.cancelIdleCallback === 'function' ? (id) => window.cancelIdleCallback(id) : undefined,
  });
  return singleton;
}

/** Starts the idle prefetch: call once the garage is ready, in the garage. */
export const scheduleIdlePrefetch = (): boolean => pageIdlePrefetch().schedule();

/** Stops it, if it has not run yet (the player left the garage). */
export const cancelIdlePrefetch = (): void => pageIdlePrefetch().cancel();
