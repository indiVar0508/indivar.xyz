// The drive's loading events (plan M3 L1): one hook, `loadEvent`, that marks the stage on the timeline and moves the
// loading bar (loadProgress.ts). The world reports what it is waiting for as it learns it — the chunk (below), Rapier,
// area.json, each near tile, each compile batch, the first frame — and App shows the result at the click and on the
// loading screen. L2's per-batch and per-texture events come through `loadEvent` too.
//
// This lives in the world chunk beside the world it describes, so the garage's own chunk stays small; the reducer is pure
// and tested on its own.

import { mark } from './driveMarks';
import { initialProgress, reduce, type LoadProgress, type LoadEvent, type StageEvent } from './loadProgress';

/** How many compile batches the world waits for: the sky and sea, the tile the car starts on, and the rest of the scene. */
const COMPILE_BATCHES = 3;

/** This module is part of the drive's chunk: it is loaded. */
mark('chunk');

let trip = 0;
let progress: LoadProgress = initialProgress(0);
let batches = 0;
const listeners = new Set<(progress: LoadProgress) => void>();
/** The files that can arrive before a Drive out — the pointer's prefetch loads them — kept so a trip can say they are in. */
const arrived = new Map<'map' | 'tile', StageEvent>();

/** The mark a stage event makes: `drive:physics`, `drive:area`, `drive:tile:12_-3`, `drive:compile:2`, `drive:frame`. */
function markOf(event: StageEvent): string {
  switch (event.kind) {
    case 'physics':
      return 'physics';
    case 'map':
      return 'area';
    case 'tile':
      return `tile:${event.tile}`;
    case 'compile':
      return event.done === 0 ? 'compile:start' : `compile:${event.done}`;
    case 'frame':
      return 'frame';
  }
}

function tell(): void {
  for (const listener of listeners) listener(progress);
}

/** The one hook: a stage event marks the timeline and moves the bar. */
export function loadEvent(event: StageEvent): void {
  // A file that arrives before the trip still has to count: the prefetch loads the area while the garage's door is shut.
  if (event.kind === 'map' || event.kind === 'tile') arrived.set(event.kind, event);
  mark(markOf(event));
  progress = reduce(progress, { ...event, trip } as LoadEvent);
  tell();
}

/** The compile has begun: the graphics stage knows how many batches it waits for. */
export function compileStarted(total = COMPILE_BATCHES): void {
  loadEvent({ kind: 'compile', done: 0, total });
}

/** One compile batch finished, of the batches this trip expects. */
export function compileBatch(total = COMPILE_BATCHES): void {
  batches += 1;
  loadEvent({ kind: 'compile', done: batches, total });
}

/**
 * A world has opened: a new trip, so a late event from the world before it counts for nothing. What the prefetch brought
 * in before the click is said again, or the bar would wait for tiles it already has.
 */
export function startTrip(): LoadProgress {
  trip += 1;
  batches = 0;
  progress = initialProgress(trip);
  for (const event of arrived.values()) progress = reduce(progress, { ...event, trip } as LoadEvent);
  tell();
  return progress;
}

/** Listens for every stage event; returns the way to stop. */
export function watchProgress(listener: (progress: LoadProgress) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
