// The indicator the page blinks (S3) is derived, not stored: the turn the chosen route makes at the junction ahead, over
// the last stretch before it. These are the maths of that derivation.
import { describe, expect, it } from 'vitest';
import { INDICATE_AHEAD, indicatorOf } from './sim';

const LEFT = indicatorOf(0, 0.5, 10);
const RIGHT = indicatorOf(0, -0.5, 10);

describe('the route’s indicator', () => {
  it('signals a left turn on the left and a right turn on the right', () => {
    expect(LEFT).toBe(1);
    expect(RIGHT).toBe(2);
  });

  it('says nothing on a straight-on or a gentle curve, and nothing early', () => {
    expect(indicatorOf(0, 0, 5)).toBe(0);
    expect(indicatorOf(0, 0.05, 5)).toBe(0);
    expect(indicatorOf(0, 0.5, INDICATE_AHEAD + 1)).toBe(0);
    expect(indicatorOf(0, 0.5, INDICATE_AHEAD - 1)).toBe(1);
  });

  it('does not signal a connector that doubles back', () => {
    expect(indicatorOf(0, Math.PI * 0.9, 4)).toBe(0);
  });

  it('is a pure function of the two headings and the distance left', () => {
    for (const here of [0, 0.7, -1.9, 3.1]) expect(indicatorOf(here, here + 0.6, 3)).toBe(indicatorOf(here, here + 0.6, 3));
  });
});
