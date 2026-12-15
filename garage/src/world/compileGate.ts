// The one compile gate (plan M3 L2, fixed in L2b): CompileWorld owns the scheduler, WorldReady asks it to finish once the
// area and the car are mounted, and waits for its promise before letting the first frame draw. Keeping it in a tiny
// object rather than module state means a second world in the same page never shares a gate with the first.
//
// A failed compile is not a ready world. The gate can be failed by the scheduler's error path, which rejects `done`
// with the error so WorldReady hands it to the world's failure path (a thrown render, the garage's error boundary)
// instead of publishing readiness for a world whose programs never linked.
export type CompileGate = {
  /** Every source has mounted: drain what is left, then finish. */
  requestComplete(): void;
  /** Whether the world has said every source is mounted. */
  isComplete(): boolean;
  /** Resolves once the scheduler has nothing left and the gate is complete; rejects on a failed compile. */
  readonly done: Promise<void>;
  /** Called by the scheduler when it has drained everything; harmless more than once, and after a failure. */
  finish(): void;
  /** Called by the scheduler's error path: the world can never be ready. */
  fail(error: unknown): void;
  /** Whether the gate was failed (its promise will never resolve). */
  readonly failed: boolean;
};

export function createCompileGate(): CompileGate {
  let requested = false;
  let finished = false;
  let failure: { error: unknown } | null = null;
  let resolveDone!: () => void;
  let rejectDone!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  // A rejection nobody has attached to yet (the world is still mounting) must not be reported as an unhandled
  // rejection: WorldReady attaches when it mounts, which is before any compile can fail.
  done.catch(() => undefined);
  return {
    done,
    requestComplete(): void {
      requested = true;
    },
    isComplete: () => requested,
    finish(): void {
      if (finished || failure) return;
      finished = true;
      resolveDone();
    },
    fail(error: unknown): void {
      if (finished || failure) return;
      finished = true;
      failure = { error };
      rejectDone(error);
    },
    get failed(): boolean {
      return failure !== null;
    },
  };
}
