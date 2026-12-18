// The traffic sim at a fixed 30 Hz behind a clock the worker's timer feeds (M2 T2): no DOM or worker API, so it can be
// tested. `advance` takes the real milliseconds that have passed and returns a snapshot when it stepped.
import { encode } from './snapshot';
import type { LaneGraph } from './lanes';
import { createTraffic, type Player } from './sim';

export const STEP_HZ = 30;
export const STEP_MS = 1000 / STEP_HZ;
/** After a stall (a background tab, a long frame) the sim takes at most this many steps, not all the time that passed. */
const MAX_CATCH_UP = 3;

export function createRunner(graph: LaneGraph, seed: number, target: number) {
  const traffic = createTraffic(graph, { seed, target, seedInView: true });
  let player: Player = { x: 0, z: 0, heading: 0, speed: 0 };
  let owed = 0;
  let steps = 0;
  let held = false;
  /** The sim's answer to each adoption asked since the last snapshot (vehicle id, 1 adopted or 0 refused). */
  const answers = new Map<number, number>();
  return {
    setPlayer(next: Player): void {
      player = next;
    },
    setTarget: (count: number): void => traffic.setTarget(count),
    /** Seats a shoved body at once, and keeps the answer for the next snapshot: the page waits for it (C1 fix 7). */
    adopt: (id: number, body: { x: number; z: number; heading: number; speed: number }): boolean => {
      const ok = traffic.adopt(id, body);
      answers.set(id, ok ? 1 : 0);
      return ok;
    },
    /**
     * The answers owed, in a snapshot of the state as it is now (no step taken): the worker sends it the moment an
     * adoption comes in, so the page's wait for its answer is the message's own latency and not the step timer's.
     */
    flush(): Float32Array | null {
      if (answers.size === 0) return null;
      const reply = [...answers] as [number, number][];
      answers.clear();
      return encode(traffic.vehicles, steps, reply);
    },
    /** While held the sim stands still after its first step (the world is still loading: nothing should drive up to the car before it can be seen). */
    hold(on: boolean): void {
      held = on;
      owed = 0;
    },
    get steps() {
      return steps;
    },
    advance(ms: number): Float32Array | null {
      if (held && steps > 0) return null;
      owed = Math.min(owed + ms, STEP_MS * MAX_CATCH_UP + STEP_MS);
      let stepped = false;
      for (let n = 0; owed >= STEP_MS && n < MAX_CATCH_UP; n++) {
        traffic.step(1 / STEP_HZ, player);
        owed -= STEP_MS;
        steps++;
        stepped = true;
      }
      // An adoption's answer goes out in the snapshot after the ask, whether or not this call stepped: the page asked
      // once and is waiting for it, and a request never costs more than one answer.
      if (!stepped && answers.size === 0) return null;
      const reply = [...answers] as [number, number][];
      answers.clear();
      return encode(traffic.vehicles, steps, reply);
    },
  };
}
