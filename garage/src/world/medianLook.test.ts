// The planted median's look (RD1 fix 9): a bed of foliage clusters, not box hedges with pale rocks on top. The numbers the
// renderer draws with: three greens and a muted bougainvillea about one cluster in twelve, heights 0.55-0.95 m, and a
// black-and-yellow kerb.
import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { FOLIAGE, KERB_PAINT, colourOf, hash } from './medianLook';

const hex = (colour: number | Color): string => `#${(typeof colour === 'number' ? new Color(colour) : colour).getHexString()}`;
const NAMES = ['#30452b', '#455b32', '#596b3b', '#a8506e'];

/** How much a colour was scaled from `base` (its channels' median ratio), or null if its channels disagree (not `base`). */
function scale(base: Color, colour: Color): number | null {
  const ratios = [base.r, base.g, base.b].map((c, k) => [colour.r, colour.g, colour.b][k]! / Math.max(c, 1e-6));
  const median = [...ratios].sort((a, b) => a - b)[1]!;
  return ratios.every((r) => Math.abs(r - median) < 0.02) ? median : null;
}

/** The named colour a piece was drawn from. */
const baseOf = (colour: Color): string | undefined => NAMES.find((name) => scale(new Color(name), colour) !== null);

describe('the median’s foliage', () => {
  it('carries the brief’s colours, and one cluster in twelve a muted bougainvillea', () => {
    expect(FOLIAGE.greens.map(hex)).toEqual(NAMES.slice(0, 3));
    expect(hex(FOLIAGE.bougainvillea)).toBe('#a8506e');
    expect(FOLIAGE.bougainvilleaIn).toBe(12);
    // Over twelve hundred pieces: about a twelfth are bougainvillea, and the rest are spread over the three greens.
    const counts = new Map<string, number>();
    for (let n = 0; n < 1200; n++) {
      const name = baseOf(colourOf({ x: n * 3.1, z: n * 1.7, kind: 1, width: 1, length: 1 }, n));
      expect(name, `piece ${n} is one of the four colours`).toBeTruthy();
      counts.set(name!, (counts.get(name!) ?? 0) + 1);
    }
    console.log(`foliage over 1200 clusters: ${[...counts].map(([name, n]) => `${name} ${n}`).join(', ')}`);
    const pink = counts.get('#a8506e') ?? 0;
    expect(pink / 1200).toBeGreaterThan(0.05);
    expect(pink / 1200).toBeLessThan(0.14);
    for (const green of NAMES.slice(0, 3)) expect(counts.get(green) ?? 0).toBeGreaterThan(200);
  });

  it('varies a piece’s colour by no more than 6%', () => {
    for (let n = 0; n < 300; n++) {
      const colour = colourOf({ x: n * 2.3, z: n * 0.7, kind: 1, width: 1, length: 1 }, n);
      const name = baseOf(colour);
      expect(name, `piece ${n} is one of the four colours`).toBeTruthy();
      const ratio = scale(new Color(name!), colour)!;
      expect(ratio).toBeGreaterThanOrEqual(1 - FOLIAGE.vary - 0.02);
      expect(ratio).toBeLessThanOrEqual(1 + FOLIAGE.vary + 0.02);
    }
  });

  it('takes a height between 0.55 and 0.95 m, and the kerb stays black and yellow', () => {
    expect(FOLIAGE.height[0]).toBeCloseTo(0.55, 6);
    expect(FOLIAGE.height[1]).toBeCloseTo(0.95, 6);
    expect(hex(KERB_PAINT.yellow)).toBe('#c7a448');
    expect(hex(KERB_PAINT.black)).toBe('#222222');
    // The jitter is a plain hash: in 0..1, and not one value held.
    const values = Array.from({ length: 50 }, (_, n) => hash(n));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.8);
  });
});
