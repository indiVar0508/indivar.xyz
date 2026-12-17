// The planted median's look (M3 PE1, after RD1 fix 9): a bed of foliage clusters — not box hedges with pale rocks on top —
// whose own vertices shade them from a dark base to a light top, a bougainvillea that is a green shrub with magenta flower
// lobes (the bake's own kind, not a pink rock), the trees' bark and crowns, and the black-and-yellow kerb paint. The numbers
// the renderer draws with, read without a renderer.
import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { BOUGAINVILLEA, FOLIAGE, KERB_PAINT, TREE, colourOf, flowerColour, hash, treeColours } from './medianLook';

const hex = (colour: number | Color): string => `#${(typeof colour === 'number' ? new Color(colour) : colour).getHexString()}`;
const NAMES = ['#2f4630', '#3f5533', '#4f6437', '#5a6d3c'];

/** How much a colour was scaled from `base` (its channels' median ratio), or null if its channels disagree (not `base`). */
function scale(base: Color, colour: Color): number | null {
  const ratios = [base.r, base.g, base.b].map((c, k) => [colour.r, colour.g, colour.b][k]! / Math.max(c, 1e-6));
  const median = [...ratios].sort((a, b) => a - b)[1]!;
  return ratios.every((r) => Math.abs(r - median) < 0.02) ? median : null;
}

/** One of `names` that `colour` was drawn from, or undefined. */
const baseOf = (names: readonly string[], colour: Color): string | undefined => names.find((name) => scale(new Color(name), colour) !== null);

describe('the median’s foliage', () => {
  it('carries four greens, and every cluster is one of them', () => {
    expect(FOLIAGE.greens.map(hex)).toEqual(NAMES);
    const counts = new Map<string, number>();
    for (let n = 0; n < 1200; n++) {
      const name = baseOf(NAMES, colourOf({ x: n * 3.1, z: n * 1.7, kind: 1, width: 1, length: 1 }, n));
      expect(name, `cluster ${n} is one of the four greens`).toBeTruthy();
      counts.set(name!, (counts.get(name!) ?? 0) + 1);
    }
    console.log(`foliage over 1200 clusters: ${[...counts].map(([name, n]) => `${name} ${n}`).join(', ')}`);
    // Every green carries its share: the bed is not one flat colour.
    for (const green of NAMES) expect(counts.get(green) ?? 0).toBeGreaterThan(150);
  });

  it('darkens a cluster’s base and lightens its top (the ramp the lobes’ own vertices carry)', () => {
    // A cluster is one instance colour times a vertex ramp: dark under the leaves, light on the crown, never the same.
    expect(FOLIAGE.base).toBeLessThan(0.7);
    expect(FOLIAGE.top).toBeGreaterThan(1.05);
    expect(FOLIAGE.mottle).toBeGreaterThan(0);
    expect(FOLIAGE.mottle).toBeLessThan(0.2);
  });

  it('varies a piece’s colour by no more than its own 7%', () => {
    for (let n = 0; n < 300; n++) {
      const colour = colourOf({ x: n * 2.3, z: n * 0.7, kind: 1, width: 1, length: 1 }, n);
      const name = baseOf(NAMES, colour);
      expect(name, `cluster ${n} is one of the four greens`).toBeTruthy();
      const ratio = scale(new Color(name!), colour)!;
      expect(ratio).toBeGreaterThanOrEqual(1 - FOLIAGE.vary - 0.02);
      expect(ratio).toBeLessThanOrEqual(1 + FOLIAGE.vary + 0.02);
    }
  });

  it('takes a cluster height of 0.6-0.95 m, a shrub 1.42× that, and a tree 4.6-7.4 m', () => {
    expect(FOLIAGE.height[0]).toBeCloseTo(0.6, 6);
    expect(FOLIAGE.height[1]).toBeCloseTo(0.95, 6);
    expect(FOLIAGE.shrub).toBeGreaterThan(1.3);
    expect(FOLIAGE.tree[0]).toBeGreaterThanOrEqual(4);
    expect(FOLIAGE.tree[1]).toBeLessThanOrEqual(8);
  });
});

describe('the median’s bougainvillea', () => {
  it('is a green shrub with magenta-pink flowers, not one pink lump', () => {
    // The green mass and the flower lobes are drawn as two instances of one kind: a green under a magenta.
    for (const green of BOUGAINVILLEA.greens) {
      const colour = new Color(green);
      expect(colour.g).toBeGreaterThan(colour.r);
      expect(colour.g).toBeGreaterThan(colour.b);
    }
    for (let n = 0; n < 60; n++) {
      const flower = flowerColour({ x: n * 1.3, z: n * 2.1 }, n);
      // Magenta-pink: red leads, blue close behind, green well below both.
      expect(flower.r).toBeGreaterThan(flower.g * 1.6);
      expect(flower.b).toBeGreaterThan(flower.g * 1.2);
    }
    // The flowers sit above the green mass and out over one side, not all over it.
    expect(BOUGAINVILLEA.rise).toBeGreaterThan(0.2);
    expect(BOUGAINVILLEA.side).toBeGreaterThan(0.2);
    expect(BOUGAINVILLEA.in).toBeGreaterThanOrEqual(6);
    expect(BOUGAINVILLEA.in).toBeLessThanOrEqual(14);
    console.log(`bougainvillea: 1 in ${BOUGAINVILLEA.in} of the bed’s clusters, flowers ${hex(BOUGAINVILLEA.flowers[0])}`);
  });
});

describe('the median’s trees', () => {
  it('gives every tree a bark and a crown from its own place, and a height in the brief’s band', () => {
    const barks = new Set<string>();
    const crowns = new Set<string>();
    for (let n = 0; n < 60; n++) {
      const tree = treeColours({ x: n * 4.7, z: n * 2.9 }, n);
      barks.add(hex(tree.bark));
      crowns.add(hex(tree.crown));
      expect(tree.height).toBeGreaterThanOrEqual(FOLIAGE.tree[0]);
      expect(tree.height).toBeLessThanOrEqual(FOLIAGE.tree[1]);
      // The crown is green; the bark is brown (red over green over blue).
      expect(tree.crown.g).toBeGreaterThan(tree.crown.r);
      expect(tree.bark.r).toBeGreaterThan(tree.bark.b);
    }
    expect(barks.size).toBe(TREE.bark.length);
    expect(crowns.size).toBe(TREE.crown.length);
  });
});

describe('the median’s kerb and its numbers', () => {
  it('keeps the black-and-yellow paint, and the hash in 0..1 and not held', () => {
    expect(hex(KERB_PAINT.yellow)).toBe('#c7a448');
    expect(hex(KERB_PAINT.black)).toBe('#222222');
    const values = Array.from({ length: 50 }, (_, n) => hash(n));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.8);
  });
});
