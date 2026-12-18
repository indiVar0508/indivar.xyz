// The drive's loading events (plan M3 L1): one hook, `loadEvent`, that marks the stage on the timeline and moves the
// loading bar (loadProgress.ts). The world reports what it is waiting for as it learns it — the chunk (below), Rapier,
// area.json, each near tile, each compile batch, the first frame — and App shows the result at the click and on the
// loading screen. L2's per-batch and per-texture events come through `loadEvent` too.
//
// This lives in the world chunk beside the world it describes, so the garage's own chunk stays small; the reducer is pure
// and tested on its own.

import { mark } from './driveMarks';
import { initialProgress, reduce, type LoadProgress, type LoadEvent, type StageEvent } from './loadProgress';

/** This module is part of the drive's chunk: it is loaded. */
mark('chunk');

let trip = 0;
let progress: LoadProgress = initialProgress(0);
const listeners = new Set<(progress: LoadProgress) => void>();
/**
 * The files that can arrive before a Drive out — the pointer's or the idle prefetch loads them — kept per view, so a
 * trip can say the view it is loading has them and only that one (C1 fix 4: a portrait prefetch must not complete a
 * landscape drive's waterfront count).
 */
const arrivals = new Map<string, { map?: StageEvent; tile?: StageEvent }>();
/** The view this trip's waterfront counts: named by the world when it mounts (`useArea`'s view event). */
let tripView: string | null = null;

/** The mark a stage event makes: `drive:physics`, `drive:area`, `drive:tile:12_-3`, `drive:compile:start`,
 *  `drive:link:<n>` for a program link, `drive:texture:<n>` for a texture upload, `drive:frame`. LD1fix, review B1: the
 *  links and the uploads used to make indistinguishable `compile:<n>` marks, so a phases file could not say where the
 *  ~5 s between the near tiles and the first frame went. They no longer share a name. */
function markOf(event: StageEvent): string | null {
  switch (event.kind) {
    case 'view':
      return null;
    case 'physics':
      return 'physics';
    case 'map':
      return 'area';
    case 'tile':
      return `tile:${event.tile}`;
    case 'compile':
      if (event.source === 'texture') return `texture:${event.done}`;
      return event.done === 0 ? 'compile:start' : `link:${event.done}`;
    case 'frame':
      return 'frame';
  }
}

function tell(): void {
  for (const listener of listeners) listener(progress);
}

/** The one hook: a stage event marks the timeline and moves the bar. */
export function loadEvent(event: StageEvent): void {
  if (event.kind === 'map' || event.kind === 'tile') {
    // A file that arrives before the trip still has to count: the prefetch loads the area while the garage's door is shut.
    // It is kept for its own view, and it moves the bar only if that view is the one this trip is loading.
    const kept = arrivals.get(event.view) ?? {};
    if (event.kind === 'map') kept.map = event;
    else kept.tile = event;
    arrivals.set(event.view, kept);
    if (event.view !== tripView) return;
  }
  if (event.kind === 'view') {
    if (tripView === event.view) return;
    tripView = event.view;
    progress = reduce(progress, { kind: 'view', view: event.view, trip });
    // What this view already has is said again: a finished prefetch, or files that came in before the world named its
    // view (the map resolves before the world's first render).
    const kept = arrivals.get(event.view);
    for (const file of [kept?.map, kept?.tile]) if (file) progress = reduce(progress, { ...file, trip } as LoadEvent);
    tell();
    return;
  }
  const name = markOf(event);
  if (name) mark(name);
  progress = reduce(progress, { ...event, trip } as LoadEvent);
  tell();
}

/** One program LINKED, of the work the graphics stage expects: "Graphics done of total". It marks `drive:link:<n>`. */
export function compileProgram(done: number, total: number): void {
  loadEvent({ kind: 'compile', done, total, source: 'link' });
}

/** One texture UPLOADED, of the work the graphics stage expects: it moves the same graphics bar, and marks
 *  `drive:texture:<n>` — a different thing from a link, and a different mark (LD1fix, review B1). */
export function textureUploaded(done: number, total: number): void {
  loadEvent({ kind: 'compile', done, total, source: 'texture' });
}

/**
 * A world has opened: a new trip, so a late event from the world before it counts for nothing. `view` is the one the
 * world opened on (chosen from its own canvas and tier): what the prefetch brought in for that view is said again, and
 * what it brought in for another view (a phone turned round before the click) is not (C1 fix 4).
 */
export function startTrip(view: string): LoadProgress {
  trip += 1;
  progress = initialProgress(trip);
  tripView = view;
  progress = reduce(progress, { kind: 'view', view, trip });
  const kept = arrivals.get(view);
  for (const file of [kept?.map, kept?.tile]) if (file) progress = reduce(progress, { ...file, trip } as LoadEvent);
  tell();
  return progress;
}

/** Listens for every stage event; returns the way to stop. */
export function watchProgress(listener: (progress: LoadProgress) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
