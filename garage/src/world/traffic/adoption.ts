// One slot's adoption bookkeeping (C1 fix 7): a vehicle's body the player has shoved is handed to the sim, which answers
// in its next snapshot (adopted or refused). The page keeps one request outstanding a slot, and after a refusal waits a
// back-off of snapshots before asking again, so a body the sim will not take cannot cost a request every physics step.

/** Snapshots a slot waits after a refusal before it asks again: long enough that a body the sim will not seat cannot cost
 *  a request every snapshot, short enough that the body is taken as soon as it is near a lane again (C1 fix 7). */
export const ADOPT_BACKOFF = 6;

/** Snapshots a request may stay unanswered before the slot takes it as lost and may ask again (a second): an answer the
 *  page never read (a tab in the background, a worker that stopped) cannot leave a body unadoptable for good. */
export const ADOPT_LOST = 30;

/** What one slot has outstanding: the sim step it asked at (−1: none), the snapshot step of its last refusal, and the
 *  snapshot step of its last answer (adopted or refused). */
export type Adoption = { asked: number; refusedAt: number; answeredAt: number };

export const adoptionIdle = (): Adoption => ({ asked: -1, refusedAt: -1, answeredAt: -1 });

/** What the newest snapshot said of a vehicle's adoption: which snapshot step it answered, and whether it took it. */
export type AdoptionAnswer = { step: number; ok: boolean };

/**
 * One physics step's decision for a slot: takes the newest snapshot's answer (`answer`, if it is for the request
 * outstanding), and says whether to ask the sim now. It asks only when nothing is outstanding — so whatever the physics
 * rate, at most one request a vehicle goes out a snapshot — and not until the back-off after a refusal has passed.
 * `off` is how far the body is from its sim pose, `threshold` when it counts as shoved, `near` whether the car is there.
 */
export function askAdoption(state: Adoption, snapshot: number, answer: AdoptionAnswer | undefined, off: number, threshold: number, near: boolean): boolean {
  // A sim whose steps went back is a new one (the world was left and entered again): nothing of the old one holds.
  if (snapshot < Math.max(state.asked, state.refusedAt, state.answeredAt)) resetAdoption(state);
  // A request unanswered for a second was lost: ask again rather than wait for good.
  if (state.asked >= 0 && snapshot - state.asked > ADOPT_LOST) state.asked = -1;
  if (answer && state.asked >= 0 && answer.step >= state.asked) {
    state.asked = -1;
    state.answeredAt = answer.step;
    if (!answer.ok) state.refusedAt = answer.step;
  }
  if (state.asked >= 0) return false;
  // The answer rides the worker's flush of the step it was asked in, and the pose it set shows only in a later snapshot:
  // nothing more is asked until one has come in, so even an adopted body still off its pose costs one request a snapshot.
  if (snapshot <= state.answeredAt) return false;
  if (state.refusedAt >= 0 && snapshot - state.refusedAt < ADOPT_BACKOFF) return false;
  if (!(off > threshold && near)) return false;
  state.asked = snapshot;
  return true;
}

/** The body is back on its pose (or the slot is reused): nothing is outstanding and nothing is cooling off. */
export function resetAdoption(state: Adoption): void {
  state.asked = -1;
  state.refusedAt = -1;
  state.answeredAt = -1;
}
