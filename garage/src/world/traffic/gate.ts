// Holds the drive world's "ready" until traffic has its first snapshot (so cars aren't seen to pop in as the world opens), for
// at most `cap` ms, so a slow worker never blocks the drive (M2 T2 fix round).
export function createGate(cap: number) {
  let since: number | null = null;
  return {
    /** Traffic is on and waiting for its first snapshot. */
    begin(now: number): void {
      since ??= now;
    },
    /** The first snapshot came, or traffic went away. */
    release(): void {
      since = null;
    },
    ready: (now: number): boolean => since === null || now - since >= cap,
  };
}

export const trafficGate = createGate(3000);
