// The page's end of the traffic worker (M2 T2): starts it, tells it the target and where the player is, keeps the last two
// snapshots it sent and blends them at the display's rate. With no `start` there is no worker at all.
import { STEP_MS } from './runner';
import type { PackedRoads } from './roads';
import { createBlender, answersOf, stepOf } from './snapshot';
import type { Player } from './sim';

export type ToWorker =
  /** `player` is the baked spawn: with it the worker seeds at once, without waiting for the page's first frame (C1 fix 3). */
  | { type: 'start'; seed: number; target: number; roads: PackedRoads; roadInfo: number[]; player: Player }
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
/** How long an adoption's answer waits for its slot (sim steps, a second): one nobody takes was for a vehicle that has gone. */
const ANSWER_KEEP_STEPS = 30;

export function createTrafficClient({ spawn, seed, now: clock = () => performance.now() }: { spawn: () => WorkerLike; seed: number; now?: () => number }) {
  let worker: WorkerLike | null = null;
  let state: ClientState = 'idle';
  let error = '';
  let count = 0;
  /** The sim step of the newest snapshot (0 before one has arrived). */
  let step = 0;
  /** Where the worker's sim clock is on the page's, in ms (sim step x STEP_MS minus the page's time), smoothed over the arrivals. */
  let offset: number | null = null;
  /** The hold has just been released: the next snapshot rebases the offset on it instead of smoothing toward it. */
  let rebase = false;
  /** The newest step a snapshot has been blended and timed at (−1 before the first). */
  let newest = -1;
  /** Adoption answers not yet taken, by vehicle id (the snapshot step that answered, and whether it took it). They are kept
   *  across snapshots: the answer comes in a flush, and the next regular snapshot can land before a physics step reads it. */
  const answers = new Map<number, { step: number; ok: boolean }>();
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
    /** The sim step the newest snapshot is of (0 before the first). */
    get step() {
      return step;
    },
    /**
     * Takes the answer to an adoption asked for this vehicle, if one has come in: the snapshot step it came in, and
     * whether the sim took the body. Taking it clears it, so a request is answered once and the page asks again only
     * after that — otherwise a single answer would satisfy every later step of the same snapshot, and the page would go
     * back to asking every physics step (C1 fix 7).
     */
    answer(id: number): { step: number; ok: boolean } | undefined {
      const reply = answers.get(id);
      if (reply) answers.delete(id);
      return reply;
    },
    start(target: number, roads: PackedRoads, roadInfo: number[], player: Player): void {
      if (worker) return;
      worker = spawn();
      workerStats.started++;
      state = 'loading';
      worker.onmessage = ({ data }) => {
        if (state === 'stopped' || state === 'failed') return;
        if (data.type === 'ready') state = 'running';
        else if (data.type === 'snapshot') {
          const at = stepOf(data.data);
          if (at > newest) {
            newest = at;
            blender.push(data.data);
            const sample = clock() - at * STEP_MS;
            // The first snapshot after the hold is released is the one the clock is rebased on: the traffic seeds seconds
            // before the reveal, so every arrival up to then was of a standing sim, and smoothing toward them would leave
            // the blend extrapolating up to half a second ahead of the vehicles as the world goes live (C1 fix 4).
            if (rebase) {
              offset = sample;
              rebase = false;
            } else offset = offset === null ? sample : offset + (sample - offset) * OFFSET_SMOOTHING;
          } else if (at === newest) {
            // The worker's flush after an adoption, of the step it already sent: it is shown at once (the blend holds the
            // newest poses until the next step, so the adopted vehicle is where its body is and the servo stops pulling it
            // back), but it is no new sample of the sim's clock.
            blender.push(data.data);
          }
          step = at;
          for (const reply of answersOf(data.data)) answers.set(reply.id, { step: at, ok: reply.ok });
          for (const [id, reply] of answers) if (at - reply.step > ANSWER_KEEP_STEPS) answers.delete(id);
          count = data.data[0]!;
          pending = true;
        } else fail(data.message);
      };
      worker.onerror = (event) => fail(event.message || 'The traffic worker failed');
      post({ type: 'start', seed, target, roads, roadInfo, player });
    },
    /** While held the worker's sim stands still after its first step: the world isn't live yet. */
    setHold(hold: boolean): void {
      // Released: the next snapshot is the first of a moving sim, and the clock is rebased on it.
      if (!hold) rebase = true;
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
      step = 0;
      newest = -1;
      answers.clear();
    },
  };
}
