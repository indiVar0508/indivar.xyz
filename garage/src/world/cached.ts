// A load the page does once and keeps (the area, the page's p60.wasm). A failed load is kept too until the next world
// opens: React retries a render that threw, and a retry that started the load again would suspend instead of failing,
// so the error would never reach the world's error boundary and a file that keeps failing would load for ever (R37).
// One still under way when the next world opens is dropped too, so a download that stalled (and was cancelled) doesn't
// stall the next try.

export type Cached<T> = {
  /** The load: started on the first call, then the same promise, settled or not. */
  get(): Promise<T>;
  /** Forgets a load that failed or hasn't finished, so the next `get` starts afresh: called as a world opens. */
  retry(): void;
};

export function cached<T>(load: () => Promise<T>): Cached<T> {
  let promise: Promise<T> | null = null;
  let loaded = false;
  return {
    get: () => {
      if (promise) return promise;
      const started = load().then((value) => {
        if (promise === started) loaded = true;
        return value;
      });
      promise = started;
      return started;
    },
    retry: () => {
      if (!loaded) promise = null;
    },
  };
}
