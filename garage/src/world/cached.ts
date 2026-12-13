// A load the page does once and keeps (the area, the page's p60.wasm). A failed load is kept too until the next world
// opens: React retries a render that threw, and a retry that started the load again would suspend instead of failing,
// so the error would never reach the world's error boundary and a file that keeps failing would load for ever (R37).

export type Cached<T> = {
  /** The load: started on the first call, then the same promise, settled or not. */
  get(): Promise<T>;
  /** Forgets a failed load, so the next `get` tries again: called as a world opens. */
  retry(): void;
};

export function cached<T>(load: () => Promise<T>): Cached<T> {
  let promise: Promise<T> | null = null;
  let failed = false;
  return {
    get: () =>
      (promise ??= load().catch((error: unknown) => {
        failed = true;
        throw error;
      })),
    retry: () => {
      if (failed) [promise, failed] = [null, false];
    },
  };
}
