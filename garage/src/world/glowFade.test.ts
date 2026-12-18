// A newly attached tile's glows (M3 G2 fix 2): they rise from nothing over a second instead of turning on in the frame
// their tile arrived. The ramp is what the glow shader multiplies its colour by (an instanced attribute), so it is tested
// on its own, without a GPU.
import { describe, expect, it } from 'vitest';
import { createGlowFades, GLOW_FADE, glowFadeAt } from './glowFade';

describe('the glow fade', () => {
  it('comes up from nothing over a second and stays up', () => {
    expect(GLOW_FADE).toBe(1);
    expect(glowFadeAt(-1)).toBe(0);
    expect(glowFadeAt(0)).toBe(0);
    expect(glowFadeAt(0.5)).toBeCloseTo(0.5, 6);
    expect(glowFadeAt(0.25)).toBeLessThan(0.25);
    expect(glowFadeAt(0.75)).toBeGreaterThan(0.75);
    expect(glowFadeAt(1)).toBe(1);
    expect(glowFadeAt(5)).toBe(1);
    // Monotone: a glow never dims on its way up.
    let last = -1;
    for (let t = 0; t <= 1.2; t += 0.05) {
      expect(glowFadeAt(t)).toBeGreaterThanOrEqual(last);
      last = glowFadeAt(t);
    }
  });

  it('starts a block of glows together and finishes them all within the second', () => {
    const fades = createGlowFades();
    for (const index of [0, 1, 2]) fades.begin(index);
    expect(fades.pending()).toBe(3);
    expect(fades.at(0)).toBe(0);
    const written = new Map<number, number>();
    fades.step(0.5, (index, share) => written.set(index, share));
    expect([...written.values()].every((share) => Math.abs(share - 0.5) < 1e-6)).toBe(true);
    expect(fades.pending()).toBe(3);
    fades.step(0.6, (index, share) => written.set(index, share));
    expect([...written.values()].every((share) => share === 1)).toBe(true);
    expect(fades.pending()).toBe(0);
    // Nothing left to write, and a glow that finished reads as up.
    let later = 0;
    fades.step(0.5, () => later++);
    expect(later).toBe(0);
    expect(fades.at(0)).toBe(1);
  });

  it('keeps two tiles’ glows independent', () => {
    const fades = createGlowFades();
    fades.begin(0);
    fades.step(1, () => undefined);
    fades.begin(1);
    expect(fades.at(0)).toBe(1);
    expect(fades.at(1)).toBe(0);
    expect(fades.pending()).toBe(1);
  });
});
