// A load the page does once and keeps (the area, the page's p60.wasm). A failed load is kept too until the next world
// opens: React retries a render that threw, and a retry that started the load again would suspend instead of failing,
// so the error would never reach the world's error boundary and a file that keeps failing would load for ever (R37).
// A load still UNDER WAY is kept across a world opening too (LD1fix, review A4): the prefetch starts the p60's
// instantiation while the garage's door is shut, and a Drive out that opens during it must join that promise, not start
// a second instantiation. Only a real failure is forgotten — and a stalled download is aborted as the world closes
// (Area.tsx's abortLoads), so it rejects before the next opening retries it.

export type Cached<T> = {
  /** The load: started on the first call, then the same promise, settled or not. */
  get(): Promise<T>;
  /** Forgets a load that FAILED, so the next `get` starts afresh; a pending or a finished one is kept. Called as a world opens. */
  retry(): void;
};

export function cached<T>(load: () => Promise<T>): Cached<T> {
  let promise: Promise<T> | null = null;
  let settled: 'done' | 'failed' | null = null;
  return {
    get: () => {
      if (promise) return promise;
      settled = null;
      const started = load().then(
        (value) => {
          if (promise === started) settled = 'done';
          return value;
        },
        (error: unknown) => {
          if (promise === started) settled = 'failed';
          throw error;
        },
      );
      promise = started;
      return started;
    },
    retry: () => {
      if (settled === 'failed') {
        promise = null;
        settled = null;
      }
    },
  };
}
