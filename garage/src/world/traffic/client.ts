// The page's end of the traffic worker (M2 T2): starts it, tells it the target and where the player is, keeps the last two
// snapshots it sent and blends them at the display's rate. With no `start` there is no worker at all.
import { STEP_MS } from './runner';
import type { PackedRoads } from './roads';
import { createBlender, stepOf } from './snapshot';
import type { Player } from './sim';

export type ToWorker =
  | { type: 'start'; seed: number; target: number; roads: PackedRoads; roadInfo: number[] }
  | { type: 'target'; target: number }
  | { type: 'player'; player: Player }
  | { type: 'hold'; hold: boolean }
  | { type: 'adopt'; id: number; body: { x: number; z: number; heading: number; speed: number } };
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
/** How far each arrival moves the clock estimate toward what it saw. */
const OFFSET_SMOOTHING = 0.1;

export function createTrafficClient({ spawn, seed, now: clock = () => performance.now() }: { spawn: () => WorkerLike; seed: number; now?: () => number }) {
  let worker: WorkerLike | null = null;
  let state: ClientState = 'idle';
  let error = '';
  let count = 0;
  /** Where the worker's sim clock is on the page's, in ms (sim step x STEP_MS minus the page's time), smoothed over the arrivals. */
  let offset: number | null = null;
  let pending = false;
  let lastPlayer = -Infinity;
  const blender = createBlender();

  const post = (message: ToWorker) => worker?.postMessage(message);
  const fail = (message: string) => {
    if (state === 'stopped') return;
    state = 'failed';
    error = message;
    count = 0;
    blender.reset();
    console.warn(`Traffic stopped: ${message}`);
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
          const sample = clock() - stepOf(data.data) * STEP_MS;
          offset = offset === null ? sample : offset + (sample - offset) * OFFSET_SMOOTHING;
          count = data.data[0]!;
          pending = true;
        } else fail(data.message);
      };
      worker.onerror = (event) => fail(event.message || 'The traffic worker failed');
      post({ type: 'start', seed, target, roads, roadInfo });
    },
    /** While held the worker's sim stands still after its first step: the world isn't live yet. */
    setHold(hold: boolean): void {
      post({ type: 'hold', hold });
    },
    setTarget(target: number): void {
      post({ type: 'target', target });
    },
    /** A vehicle's body has been shoved off its lane by the player: the sim re-seats the vehicle there (see `Traffic.adopt`). */
    adopt(id: number, body: { x: number; z: number; heading: number; speed: number }): void {
      post({ type: 'adopt', id, body });
    },
    setPlayer(player: Player, now: number): void {
      if (now - lastPlayer < PLAYER_EVERY_MS) return;
      lastPlayer = now;
      post({ type: 'player', player });
    },
    /** Whether a snapshot has come in since the last call (the page then re-binds bodies). */
    arrived(_now?: number): boolean {
      const was = pending;
      pending = false;
      return was;
    },
    /** The poses at `now`: the sim's own clock, a step behind its newest snapshot, so arrivals 30 or 45 ms apart move evenly. */
    blend(now: number) {
      return blender.blendAt(offset === null ? 0 : (now - offset) / STEP_MS - 1);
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
