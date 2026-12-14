// Streams the city's tiles (plan M2 L1): which tiles make the world ready, and the order the rest come in. Pure logic
// (no three, no React), so it is tested alone; Area.tsx supplies the fetching and attaches what this hands over.
//
// runek's own stream index (`createStreamIndex`, `nearNodes`) was not used: it picks which of a world's nodes to
// *mount* by radius (with hysteresis) from a component registry, and never fetches, queues or retries anything. What
// is needed here is a priority queue of fetches, nearest to the car first, so this is a small module of its own.

/** A tile to stream: its key and where its centre is, in the area's metres. */
export type Spot = { key: string; x: number; z: number };

/** The tiles whose square meets the circle of `radius` metres about `at` ([x, z]); `size` is a tile's side. */
export function nearSet<T extends { i: number; j: number }>(tiles: T[], at: [number, number], radius: number, size: number): T[] {
  return tiles.filter(({ i, j }) => {
    const dx = at[0] - Math.min(Math.max(at[0], i * size), (i + 1) * size);
    const dz = at[1] - Math.min(Math.max(at[1], j * size), (j + 1) * size);
    return dx * dx + dz * dz <= radius * radius;
  });
}

export type StreamState = { queued: string[]; inFlight: string[]; ready: string[]; failed: string[] };

export type Streamer<T> = {
  /** Begins fetching. */
  start(): void;
  /** One decoded tile, the nearest to the car of those waiting, or null. Frees a slot for the next fetch. */
  take(): { key: string; value: T } | null;
  /** Stops fetching and drops anything still to come. */
  abort(): void;
  /** Tells it `active()` may have become true again (the tab shown). */
  resume(): void;
  state(): StreamState;
};

export type StreamerOptions<T> = {
  tiles: Spot[];
  /** Fetches and decodes one tile. */
  load(key: string): Promise<T>;
  /** Where the car is now, [x, z]. */
  at(): [number, number];
  /** False holds new fetches (a hidden tab). */
  active?(): boolean;
  /** Fetches in flight at most. */
  limit?: number;
  /** Decoded tiles waiting to be attached at most, before it stops fetching more. */
  buffer?: number;
  /** Tries again this many times after a failure. */
  retries?: number;
  sleep?(ms: number): Promise<void>;
  onFailed?(key: string, error: unknown): void;
};

const BACKOFF_MS = 400;

export function createStreamer<T>({ tiles, load, at, active = () => true, limit = 4, buffer = 4, retries = 2, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onFailed }: StreamerOptions<T>): Streamer<T> {
  let queue = [...tiles];
  const inFlight = new Set<string>();
  const ready: { spot: Spot; value: T }[] = [];
  const failed: string[] = [];
  let aborted = false;

  const nearest = <S extends { x: number; z: number }>(list: S[]): number => {
    const [cx, cz] = at();
    let best = -1;
    let bestDistance = Infinity;
    list.forEach((spot, index) => {
      const distance = (spot.x - cx) ** 2 + (spot.z - cz) ** 2;
      if (distance < bestDistance) [best, bestDistance] = [index, distance];
    });
    return best;
  };

  function pump(): void {
    // The nearest queued tile is chosen as each slot frees, so the order follows the car.
    while (!aborted && active() && queue.length && inFlight.size < limit && ready.length + inFlight.size < buffer) {
      const [spot] = queue.splice(nearest(queue), 1);
      void run(spot!);
    }
  }

  async function run(spot: Spot): Promise<void> {
    inFlight.add(spot.key);
    for (let attempt = 0; ; attempt++) {
      try {
        const value = await load(spot.key);
        if (!aborted) ready.push({ spot, value });
        break;
      } catch (error) {
        if (aborted) break;
        if (attempt >= retries) {
          failed.push(spot.key);
          onFailed?.(spot.key, error);
          break;
        }
        await sleep(BACKOFF_MS * 4 ** attempt);
        if (aborted) break;
      }
    }
    inFlight.delete(spot.key);
    pump();
  }

  return {
    start: pump,
    resume: pump,
    take() {
      if (aborted || !ready.length) return null;
      const [{ spot, value }] = ready.splice(nearest(ready.map(({ spot }) => spot)), 1) as [{ spot: Spot; value: T }];
      pump();
      return { key: spot.key, value };
    },
    abort() {
      aborted = true;
      queue = [];
      ready.length = 0;
    },
    state: () => ({ queued: queue.map(({ key }) => key), inFlight: [...inFlight], ready: ready.map(({ spot }) => spot.key), failed: [...failed] }),
  };
}

/**
 * Takes a tile from the streamer in a frame, `prepare`s it (compiles its shaders), then `attach`es it: one at a time,
 * so at most one tile joins the scene (and its colliders are built) a frame. `frame` is called each frame.
 */
export function createAttacher<T>(streamer: Streamer<T>, prepare: (value: T, key: string) => Promise<void>, attach: (key: string, value: T) => void) {
  let busy = false;
  let stopped = false;
  return {
    frame(): void {
      if (busy || stopped) return;
      const next = streamer.take();
      if (!next) return;
      busy = true;
      prepare(next.value, next.key)
        .catch(() => undefined)
        .then(() => {
          busy = false;
          if (!stopped) attach(next.key, next.value);
        });
    },
    stop(): void {
      stopped = true;
    },
  };
}
