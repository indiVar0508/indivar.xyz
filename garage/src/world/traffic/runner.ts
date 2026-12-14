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
  return {
    setPlayer(next: Player): void {
      player = next;
    },
    setTarget: (count: number): void => traffic.setTarget(count),
    adopt: (id: number, body: { x: number; z: number; heading: number; speed: number }): boolean => traffic.adopt(id, body),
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
      return stepped ? encode(traffic.vehicles, steps) : null;
    },
  };
}
