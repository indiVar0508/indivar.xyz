// The page's end of the traffic worker (M2 T2): starts it, tells it the target and where the player is, keeps the last two
// snapshots it sent and blends them at the display's rate. With no `start` there is no worker at all.
import { STEP_MS } from './runner';
import type { PackedRoads } from './roads';
import { createBlender } from './snapshot';
import type { Player } from './sim';

export type ToWorker =
  | { type: 'start'; seed: number; target: number; roads: PackedRoads; roadInfo: number[] }
  | { type: 'target'; target: number }
  | { type: 'player'; player: Player };
export type FromWorker = { type: 'ready' } | { type: 'snapshot'; data: Float32Array } | { type: 'error'; message: string };

/** The parts of a Worker the client uses (so a test can stand in). */
export type WorkerLike = {
  postMessage(message: ToWorker): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

export type ClientState = 'idle' | 'loading' | 'running' | 'failed' | 'stopped';

/** How many workers the page has started and ended (for tests). */
export const workerStats = { started: 0, terminated: 0 };

/** The player's pose goes to the worker at most this often (ms). */
const PLAYER_EVERY_MS = 50;

export function createTrafficClient({ spawn, seed }: { spawn: () => WorkerLike; seed: number }) {
  let worker: WorkerLike | null = null;
  let state: ClientState = 'idle';
  let error = '';
  let count = 0;
  let arrivedAt = 0;
  let pending = false;
  let lastPlayer = -Infinity;
  const blender = createBlender();

  const post = (message: ToWorker) => worker?.postMessage(message);
  const fail = (message: string) => {
    if (state === 'stopped') return;
    state = 'failed';
    error = message;
    count = 0;
  };

  return {
    get state() {
      return state;
    },
    get error() {
      return error;
    },
    /** Vehicles in the latest snapshot. */
    get count() {
      return count;
    },
    start(target: number, roads: PackedRoads, roadInfo: number[]): void {
      if (worker) return;
      worker = spawn();
      workerStats.started++;
      state = 'loading';
      worker.onmessage = ({ data }) => {
        if (state === 'stopped' || state === 'failed') return;
        if (data.type === 'ready') state = 'running';
        else if (data.type === 'snapshot') {
          blender.push(data.data);
          count = data.data[0]!;
          pending = true;
        } else fail(data.message);
      };
      worker.onerror = (event) => fail(event.message || 'The traffic worker failed');
      post({ type: 'start', seed, target, roads, roadInfo });
    },
    setTarget(target: number): void {
      post({ type: 'target', target });
    },
    setPlayer(player: Player, now: number): void {
      if (now - lastPlayer < PLAYER_EVERY_MS) return;
      lastPlayer = now;
      post({ type: 'player', player });
    },
    /** Called each frame with the time: stamps a snapshot that has come in since the last call as arrived now, and says whether there was one. */
    arrived(now: number): boolean {
      if (!pending) return false;
      pending = false;
      arrivedAt = now;
      return true;
    },
    /** The poses at `now`: from the earlier snapshot to the later over the step that follows the later one's arrival, then held. */
    blend(now: number) {
      return blender.blend(Math.min(1, Math.max(0, (now - arrivedAt) / STEP_MS)));
    },
    dispose(): void {
      if (!worker) return;
      worker.onmessage = worker.onerror = null;
      worker.terminate();
      workerStats.terminated++;
      worker = null;
      state = 'stopped';
      count = 0;
    },
  };
}
