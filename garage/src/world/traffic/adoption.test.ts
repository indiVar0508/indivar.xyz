// A slot's adoption bookkeeping (C1 fix 7, round 2): one request outstanding, and a back-off after a refusal. Before
// this the page asked the sim every physics step the body was off its pose — up to 120 requests a second a vehicle, each
// one a scan of the lane graph four times. The brief's test: a refused adoption is not re-sent before the back-off.
import { describe, expect, it } from 'vitest';
import { ADOPT_BACKOFF, ADOPT_LOST, adoptionIdle, askAdoption, resetAdoption } from './adoption';

describe('a slot’s adoption (C1 fix 7, round 2)', () => {
  it('asks once, waits for the sim’s answer, and does not re-send a refusal before the back-off', () => {
    const state = adoptionIdle();
    // Shoved 4 m off its pose, the car there: the body is handed to the sim, and the ask's step recorded.
    expect(askAdoption(state, 100, undefined, 4, 1, true)).toBe(true);
    expect(state.asked).toBe(100);
    // Nothing is asked again while that request is outstanding, however many physics steps run before the answer.
    for (let step = 100; step < 103; step++) expect(askAdoption(state, step, undefined, 4, 1, true)).toBe(false);
    // The next snapshot refuses it: the slot is free again, and cooling off from that snapshot's step.
    expect(askAdoption(state, 103, { step: 103, ok: false }, 4, 1, true)).toBe(false);
    expect(state.asked).toBe(-1);
    expect(state.refusedAt).toBe(103);
    for (let step = 103; step < 103 + ADOPT_BACKOFF; step++) {
      expect(askAdoption(state, step, undefined, 4, 1, true), `no ask at snapshot ${step} within the back-off`).toBe(false);
    }
    // The back-off over, it asks again.
    expect(askAdoption(state, 103 + ADOPT_BACKOFF, undefined, 4, 1, true)).toBe(true);
  });

  it('asks again after an adoption only once a newer snapshot is in: one request a snapshot whatever the physics rate', () => {
    const state = adoptionIdle();
    expect(askAdoption(state, 50, undefined, 9, 3, true)).toBe(true);
    // Adopted, answered in the worker's flush of step 50: the body may still be off the new pose, but that pose is not in
    // any snapshot yet, so every physics step until one arrives asks nothing.
    expect(askAdoption(state, 50, { step: 50, ok: true }, 9, 3, true)).toBe(false);
    expect(askAdoption(state, 50, undefined, 9, 3, true)).toBe(false);
    expect(askAdoption(state, 50, undefined, 9, 3, true)).toBe(false);
    // The next snapshot: still off its pose, so one more request, and then nothing until that one is answered.
    expect(askAdoption(state, 51, undefined, 9, 3, true)).toBe(true);
    expect(state.asked).toBe(51);
    expect(askAdoption(state, 51, undefined, 9, 3, true)).toBe(false);
    // Back on its pose: nothing outstanding, no back-off and no answer left over.
    resetAdoption(state);
    expect(state).toEqual({ asked: -1, refusedAt: -1, answeredAt: -1 });
  });

  it('takes a request nobody answered within a second as lost, and asks again (C1 fix A, round 3)', () => {
    const state = adoptionIdle();
    expect(askAdoption(state, 100, undefined, 9, 3, true)).toBe(true);
    expect(askAdoption(state, 100 + ADOPT_LOST, undefined, 9, 3, true)).toBe(false);
    expect(askAdoption(state, 101 + ADOPT_LOST, undefined, 9, 3, true)).toBe(true);
  });

  it('starts over when the sim’s steps start over: a new worker’s step 3 is not before an old step 400', () => {
    const refused = adoptionIdle();
    expect(askAdoption(refused, 400, undefined, 9, 3, true)).toBe(true);
    expect(askAdoption(refused, 400, { step: 400, ok: false }, 9, 3, true)).toBe(false);
    expect(askAdoption(refused, 3, undefined, 9, 3, true)).toBe(true);
    const asked = adoptionIdle();
    expect(askAdoption(asked, 400, undefined, 9, 3, true)).toBe(true);
    expect(askAdoption(asked, 3, undefined, 9, 3, true)).toBe(true);
  });

  it('asks for nothing while the body is not shoved, or the car is not there', () => {
    const state = adoptionIdle();
    expect(askAdoption(state, 10, undefined, 0.2, 1, true)).toBe(false);
    expect(askAdoption(state, 10, undefined, 5, 1, false)).toBe(false);
    expect(state.asked).toBe(-1);
  });
});
