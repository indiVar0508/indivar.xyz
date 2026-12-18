// The loading bar's arithmetic (L1): the stages in order, a fraction that never goes backwards, and a label that names
// what is waited for. Pure functions, plain numbers, no DOM.
import { describe, expect, it } from 'vitest';
import { fractionOf, initialProgress, reduce, STAGES, WEIGHTS, type LoadEvent, type LoadProgress } from './loadProgress';

const TRIP = 7;

type Stage = Omit<LoadEvent, 'trip'>;

/** A run of events on one trip, from its start, with the world having named its view first (as it does on mounting). */
function run(events: readonly Stage[], trip = TRIP, name = VIEW): LoadProgress {
  const start = reduce(initialProgress(trip), { ...view(name), trip } as LoadEvent);
  return events.reduce((state, event) => reduce(state, { ...event, trip } as LoadEvent), start);
}

/** The label after each event, the last of them repeated: a load told as the screen says it. */
const said = (events: readonly Stage[]): string[] => events.map((_, index) => run(events.slice(0, index + 1)).label);

/** The view every event below is for: the loading bar counts the files of the view the world opened on. */
const VIEW = 'desktop:1.6000';
const view = (name = VIEW) => ({ kind: 'view', view: name }) as const;
const physics = (done: number) => ({ kind: 'physics', done, total: 1 }) as const;
const map = (tiles: number, forView = VIEW) => ({ kind: 'map', tiles, view: forView }) as const;
const tile = (done: number, total = 7, forView = VIEW) => ({ kind: 'tile', done, total, tile: `${done}_0`, view: forView }) as const;
const compile = (done: number, total = 3) => ({ kind: 'compile', done, total }) as const;
const frame = { kind: 'frame' } as const;

const rank = (state: LoadProgress) => STAGES.indexOf(state.stage);

describe('the weights', () => {
  it('add to one, so the whole bar is accounted for', () => {
    expect(STAGES.reduce((sum, stage) => sum + WEIGHTS[stage], 0)).toBeCloseTo(1, 10);
  });

  it('start at nothing and end at the whole bar', () => {
    expect(initialProgress(TRIP).fraction).toBe(0);
    expect(run([physics(1), map(7), tile(7), compile(3), frame]).fraction).toBe(1);
  });
});

describe('the stages', () => {
  it('starts on physics, waiting for the drive itself', () => {
    const start = initialProgress(TRIP);
    expect(start).toMatchObject({ stage: 'physics', done: 0, total: 1, fraction: 0 });
    expect(start.label).toBe('Physics · loading the drive');
  });

  it('goes physics, the waterfront, graphics, ready, saying what it waits for', () => {
    expect(said([physics(1), map(7), tile(3), tile(7), compile(2), compile(3), frame])).toEqual([
      'Physics 1 of 1',
      'Waterfront 0 of 7 tiles',
      'Waterfront 3 of 7 tiles',
      'Waterfront 7 of 7 tiles',
      'Graphics 2 of 3',
      'Graphics 3 of 3',
      'Ready',
    ]);
  });

  it('stays on each stage until the ones before it are in', () => {
    const steps = [physics(1), map(7), tile(4), tile(7), compile(1), compile(3), frame];
    expect(steps.map((_, index) => run(steps.slice(0, index + 1)).stage)).toEqual([
      'physics',
      'waterfront',
      'waterfront',
      'waterfront',
      'graphics',
      'graphics',
      'ready',
    ]);
  });

  it('names the tiles it is waiting for, one at a time', () => {
    const state = run([physics(1), map(7), tile(1)]);
    expect(state).toMatchObject({ stage: 'waterfront', done: 1, total: 7 });
    expect(state.label).toBe('Waterfront 1 of 7 tiles');
  });

  it('names the map as one tile when the start has no near tiles at all', () => {
    expect(run([physics(1), view(), map(0)])).toMatchObject({ stage: 'waterfront', done: 1, total: 1 });
  });

  it('does not skip the waterfront when the compile starts early, as it does: it runs while the tiles come in', () => {
    const state = run([physics(1), map(7), tile(2), compile(0), compile(3)]);
    expect(state.stage).toBe('waterfront');
    expect(state.label).toBe('Waterfront 2 of 7 tiles');
    // The compile's own count is kept, though: the bar has it, so the tiles finishing hand over to graphics at once.
    const done = run([physics(1), map(7), tile(2), compile(3), tile(7)]);
    expect(done.stage).toBe('graphics');
    expect(done.label).toBe('Graphics 3 of 3');
    expect(done.fraction).toBeCloseTo(1 - WEIGHTS.ready, 10);
    expect(done.fraction).toBeGreaterThan(state.fraction);
  });
});

describe('the bar never moves backwards', () => {
  it('rises with every event of a well-ordered load', () => {
    const events = [view(), physics(1), physics(1), map(7), tile(1), tile(2), tile(5), tile(7), compile(0), compile(1), compile(2), compile(3), frame];
    // The world names its view first (as it does when it mounts): without it every map and tile event is another view's,
    // and the waterfront's own progress is never exercised (C1 fix 8).
    let state = initialProgress(TRIP);
    for (const event of events) {
      const before = state;
      state = reduce(state, { ...event, trip: TRIP } as LoadEvent);
      expect(state.fraction, state.label).toBeGreaterThanOrEqual(before.fraction);
      expect(rank(state)).toBeGreaterThanOrEqual(rank(before));
    }
    expect(state.fraction).toBe(1);
  });

  it('is not moved by a repeated event from the stage before', () => {
    const there = run([physics(1), map(7), tile(7), compile(3)]);
    const repeat = reduce(there, { ...tile(1), trip: TRIP } as LoadEvent);
    expect(repeat).toMatchObject({ stage: 'graphics', done: 3, total: 3, fraction: there.fraction });
    expect(repeat.label).toBe('Graphics 3 of 3');
  });

  it('ignores a batch that reports out of order, and keeps the highest count', () => {
    const state = run([physics(1), map(7), tile(7), compile(3), compile(1)]);
    expect(state).toMatchObject({ stage: 'graphics', done: 3, total: 3 });
  });

  it('takes the first frame as the end of everything still counted', () => {
    // A compile that never reports, and a tile that came in without one: the frame proves both are done.
    const state = run([physics(1), map(7), tile(4), frame]);
    expect(state).toMatchObject({ stage: 'ready', done: 1, total: 1, fraction: 1 });
    expect(state.label).toBe('Ready');
    expect(state.counts.waterfront).toEqual({ done: 7, total: 7 });
  });
});

describe('trips', () => {
  it('starts the bar again for a new trip', () => {
    const finished = run([physics(1), map(7), tile(7), compile(3), frame]);
    expect(finished.fraction).toBe(1);
    const next = reduce(finished, { ...physics(1), trip: TRIP + 1 } as LoadEvent);
    expect(next.trip).toBe(TRIP + 1);
    expect(next.stage).toBe('physics');
    expect(next.fraction).toBeCloseTo(WEIGHTS.physics, 10);
    expect(next.label).toBe('Physics 1 of 1');
  });

  it('ignores an older trip’s late event', () => {
    const state = run([physics(1), map(7), tile(3)]);
    const late = reduce(state, { ...tile(7), trip: TRIP - 1 } as LoadEvent);
    expect(late).toBe(state);
    expect(late.label).toBe('Waterfront 3 of 7 tiles');
  });
});

describe('the fraction', () => {
  it('weights each stage by its share', () => {
    const counts = {
      physics: { done: 1, total: 1 },
      waterfront: { done: 7, total: 7 },
      graphics: { done: 0, total: 3 },
      ready: { done: 0, total: 0 },
    };
    expect(fractionOf(counts)).toBeCloseTo(WEIGHTS.physics + WEIGHTS.waterfront, 10);
  });

  it('is 0 with nothing reported and 1 with everything in', () => {
    expect(fractionOf({ physics: { done: 0, total: 1 }, waterfront: { done: 0, total: 0 }, graphics: { done: 0, total: 0 }, ready: { done: 0, total: 0 } })).toBe(0);
    expect(fractionOf({ physics: { done: 1, total: 1 }, waterfront: { done: 7, total: 7 }, graphics: { done: 3, total: 3 }, ready: { done: 1, total: 1 } })).toBe(1);
  });

  it('never leaves 0 to 1, whatever a stage reports', () => {
    const counts = { physics: { done: 9, total: 1 }, waterfront: { done: -3, total: 7 }, graphics: { done: 0, total: 0 }, ready: { done: 4, total: 1 } };
    expect(fractionOf(counts)).toBeGreaterThanOrEqual(0);
    expect(fractionOf(counts)).toBeLessThanOrEqual(1);
  });
});

describe('the waterfront counts one view’s files (C1 fix 4)', () => {
  const PORTRAIT = 'desktop:0.5000';
  const LANDSCAPE = 'desktop:1.6000';
  const at = (events: readonly Stage[], trip = TRIP): LoadProgress => events.reduce((state, event) => reduce(state, { ...event, trip } as LoadEvent), initialProgress(trip));

  it('ignores another view’s map and tiles: a portrait prefetch cannot complete a landscape drive’s count', () => {
    // The prefetch ran in portrait (12 tiles) and finished; the world has now opened in landscape (17).
    const prefetched = at([physics(1), view(PORTRAIT), map(12, PORTRAIT), tile(12, 12, PORTRAIT)]);
    expect(prefetched.label).toBe('Waterfront 12 of 12 tiles');
    const landscape = at([physics(1), view(PORTRAIT), map(12, PORTRAIT), tile(12, 12, PORTRAIT), view(LANDSCAPE)]);
    expect(landscape.view).toBe(LANDSCAPE);
    // The new view starts from nothing: no file of the old one is in its count.
    expect(landscape.counts.waterfront).toEqual({ done: 0, total: 0 });
    const first = reduce(landscape, { ...map(17, LANDSCAPE), trip: TRIP } as LoadEvent);
    expect(first.label).toBe('Waterfront 0 of 17 tiles');
    // Its own tiles, one at a time, and never the old view's 12 of 12 again.
    const stepped = reduce(reduce(first, { ...tile(1, 17, LANDSCAPE), trip: TRIP } as LoadEvent), { ...tile(12, 17, PORTRAIT), trip: TRIP } as LoadEvent);
    expect(stepped.counts.waterfront).toEqual({ done: 1, total: 17 });
    // A late tile of the other view changes nothing at all.
    const later = reduce(stepped, { ...tile(12, 12, PORTRAIT), trip: TRIP } as LoadEvent);
    expect(later).toBe(stepped);
  });

  it('takes the view again when the world opens on the other one in the next trip', () => {
    const first = at([physics(1), view(LANDSCAPE), map(17, LANDSCAPE), tile(17, 17, LANDSCAPE)]);
    const second = reduce(first, { ...view(PORTRAIT), trip: TRIP + 1 } as LoadEvent);
    // The new trip's counts are its own: the previous trip's 17 of 17 is not carried over.
    expect(second.counts.waterfront).toEqual({ done: 0, total: 0 });
    expect(second.label).toBe('Physics · loading the drive');
  });
});
