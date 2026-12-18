// The drive's loading progress (plan M3 L1): the bar's arithmetic, kept out of every component so it can be tested on
// plain numbers. The world's files and compiles report stage events into it (loadMarks.ts); App shows the result —
// a small indicator from the click, and the loading screen once the door is up. Nothing here touches the DOM or React.
//
// The stages are what the player waits through: physics (Rapier, then p60 and the car's rig), the waterfront (area.json
// and the tiles near the start), graphics (the world's shader compile) and ready (the first frame drawn). The compile
// overlaps the tiles — it starts as soon as the canvas exists — so each stage keeps its own count and the bar only
// names the last stage whose predecessors are all in: progress never runs ahead of what is actually waited for, and
// never goes backwards.

/** The stages of a drive's load, in the order the player waits through them. */
export type LoadStage = 'physics' | 'waterfront' | 'graphics' | 'ready';

/** The stages in order: the bar only ever moves along this list. */
export const STAGES: readonly LoadStage[] = ['physics', 'waterfront', 'graphics', 'ready'];

/**
 * The share of the bar each stage owns; they add to 1. Physics is the two engines, the waterfront the map and its
 * tiles (the longest wait, and the one on the network), graphics the shader compile, and ready the first frame.
 */
export const WEIGHTS: Record<LoadStage, number> = { physics: 0.15, waterfront: 0.55, graphics: 0.25, ready: 0.05 };

/** What a stage waits for: `done` of `total`. */
export type StageCount = { done: number; total: number };

/** The stages' counts, per trip. */
export type StageCounts = Record<LoadStage, StageCount>;

/**
 * A stage event. `trip` is the world's own id — one per Drive out — so a late event from a world that has closed (a tile
 * that arrived after Garage, say) can't move the bar of the world that opened next.
 */
export type LoadEvent = { trip: number } & StageEvent;

/**
 * The event without its trip: what a call site says (`loadMarks.ts` stamps the trip it is on). The waterfront's files
 * carry the view they are for — the tier and canvas aspect the ready set was chosen for — so one view's prefetch can
 * never move another view's count (C1 fix 4), and `view` selects the one the drive is loading.
 */
export type StageEvent =
  | { kind: 'view'; view: string }
  | { kind: 'physics'; done: number; total: number }
  | { kind: 'map'; tiles: number; view: string }
  | { kind: 'tile'; done: number; total: number; tile: string; view: string }
  | { kind: 'compile'; done: number; total: number; source?: 'link' | 'texture' }
  | { kind: 'frame' };

/** What the loading screen and the early indicator draw. */
export type LoadProgress = {
  trip: number;
  /** The view whose files this trip's waterfront counts (`tier:aspect`), once the world has named it. */
  view: string | null;
  /** The stage the player is in: the last one reached whose predecessors are all in. */
  stage: LoadStage;
  /** What that stage waits for: tiles in, compile batches done. */
  done: number;
  total: number;
  /** 0 to 1 over the whole load; never goes backwards within a trip. */
  fraction: number;
  /** What to say: "Waterfront 3 of 7 tiles". */
  label: string;
  /** Every stage's own count, kept so a stage that starts early can't skip the one before it. */
  counts: StageCounts;
};

/** The label for what a stage waits for. */
function labelOf(stage: LoadStage, { done, total }: StageCount): string {
  switch (stage) {
    case 'physics':
      return done > 0 ? `Physics ${done} of ${total}` : 'Physics · loading the drive';
    case 'waterfront':
      return total > 0 ? `Waterfront ${done} of ${total} tiles` : 'Waterfront · the map';
    case 'graphics':
      return total > 0 ? `Graphics ${done} of ${total}` : 'Graphics · compiling';
    case 'ready':
      return 'Ready';
  }
}

/**
 * Which stage the player is in: the furthest one that has reported (a stage with nothing to wait for yet counts as
 * reported by the stage after it) whose predecessors are each complete, or never reported at all — a second trip in a
 * page reuses the cached area and never sees its events.
 */
function stageOf(counts: StageCounts): LoadStage {
  for (let i = STAGES.length - 1; i > 0; i--) {
    if (counts[STAGES[i]!].total === 0) continue;
    const clear = STAGES.slice(0, i).every((before) => counts[before].total === 0 || counts[before].done >= counts[before].total);
    if (clear) return STAGES[i]!;
  }
  return 'physics';
}

/** How far along the bar the counts are, 0 to 1. Each count only rises, so this only rises. */
export function fractionOf(counts: StageCounts): number {
  let sum = 0;
  for (const stage of STAGES) {
    const { done, total } = counts[stage];
    if (total > 0) sum += WEIGHTS[stage] * Math.min(Math.max(done / total, 0), 1);
  }
  return Math.min(Math.max(sum, 0), 1);
}

/** The state before anything has reported: the chunk is coming in, and Rapier is what it waits for. */
export function initialProgress(trip: number): LoadProgress {
  const counts: StageCounts = {
    physics: { done: 0, total: 1 },
    waterfront: { done: 0, total: 0 },
    graphics: { done: 0, total: 0 },
    ready: { done: 0, total: 0 },
  };
  return { trip, view: null, stage: 'physics', done: 0, total: 1, fraction: 0, label: labelOf('physics', counts.physics), counts };
}

/** The state for a set of counts: what the stage, the bar and the label are read off. */
function viewOf(trip: number, view: string | null, counts: StageCounts, was: LoadProgress): LoadProgress {
  const stage = stageOf(counts);
  const count = counts[stage];
  return {
    trip,
    view,
    stage,
    done: Math.min(count.done, count.total),
    total: count.total,
    // Rounded to nothing: the counts only rise, so this only rises. `was` guards a float that does not.
    fraction: Math.max(was.fraction, fractionOf(counts)),
    label: labelOf(stage, count),
    counts,
  };
}

/**
 * The reducer: one event in, the next state out. A trip's events are folded in order; the first event of a later trip
 * starts the bar again, and an earlier trip's are ignored.
 */
export function reduce(state: LoadProgress, event: LoadEvent): LoadProgress {
  // An earlier trip's event (a tile that came in after its world closed) counts for nothing.
  if (event.trip < state.trip) return state;
  // A later trip starts the bar again, and then takes its own event.
  if (event.trip > state.trip) state = initialProgress(event.trip);
  // A view's files count only for that view: an older aspect's prefetch (or a leftover tile of one) cannot complete the
  // count of the view this drive is loading (C1 fix 4).
  if ((event.kind === 'map' || event.kind === 'tile') && state.view !== event.view) return state;
  // A fresh copy, and every count replaced rather than written into: the previous state is left alone.
  const counts: StageCounts = { ...state.counts };
  let view = state.view;
  const merge = (stage: LoadStage, done: number, total: number) => {
    const before = counts[stage];
    const all = Math.max(before.total, total);
    // Within a stage the count only rises: a repeated event, or a batch finishing out of order, leaves it where it was.
    counts[stage] = { total: all, done: Math.min(Math.max(before.done, done), all) };
  };
  switch (event.kind) {
    case 'view':
      // The world has named the view it opened on: the waterfront starts again from that view's own files.
      view = event.view;
      counts.waterfront = { done: 0, total: 0 };
      break;
    case 'physics':
      merge('physics', event.done, event.total);
      break;
    case 'map':
      // area.json is in: the waterfront now waits for its tiles, counted from zero.
      if (event.tiles > 0) merge('waterfront', 0, event.tiles);
      else merge('waterfront', 1, 1);
      break;
    case 'tile':
      merge('waterfront', event.done, event.total);
      break;
    case 'compile':
      merge('graphics', event.done, event.total);
      break;
    case 'frame':
      // The first frame is the evidence that nothing is waited for any more: whatever a stage still counted (a compile
      // that failed to report, a tile that came in without one) is done, and a stage that never reported is done too.
      for (const stage of STAGES) counts[stage] = { done: Math.max(counts[stage].total, 1), total: Math.max(counts[stage].total, 1) };
      break;
  }
  return viewOf(state.trip, view, counts, state);
}
