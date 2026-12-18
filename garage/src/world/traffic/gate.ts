// Holds the drive world's "ready" until traffic has its first snapshot (so cars aren't seen to pop in as the world opens), for
// at most `cap` ms, so a slow worker never blocks the drive (M2 T2 fix round).
export function createGate(cap: number) {
  let since: number | null = null;
  /** Whether the cap, not a release, was what let the world open (QA reads it: no test should take this path). */
  let capped = false;
  return {
    /** Traffic is on and waiting for its first snapshot. */
    begin(now: number): void {
      // Only the first begin of a wait starts it; but a wait that has ended and starts again begins uncapped, or the
      // timed-out flag of an earlier trip would be read as this one's (C1 fix 7).
      if (since !== null) return;
      since = now;
      capped = false;
    },
    /** The first snapshot came, or traffic went away. */
    release(): void {
      since = null;
    },
    ready: (now: number): boolean => {
      if (since === null) return true;
      if (now - since < cap) return false;
      capped = true;
      return true;
    },
    /** Whether the cap let the world open: traffic had no snapshot in time (3 s), so cars may pop in. */
    timedOut: (): boolean => capped,
  };
}

export const trafficGate = createGate(3000);
