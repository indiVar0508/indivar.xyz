// The planted median's look (M3 PE1, after RD1 fix 9): a bed of foliage clusters — not box hedges with pale rocks on top —
// whose own vertices shade them from a dark base to a light top, a bougainvillea that is a green shrub with magenta flower
// lobes (the bake's own kind, not a pink rock), the trees' bark and crowns, and the black-and-yellow kerb paint. The numbers
// the renderer draws with, read without a renderer.
import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { BOUGAINVILLEA, FOLIAGE, KERB_PAINT, KERB_STEP, TREE, colourOf, flowerColour, hash, kerbPaint, treeColours } from './medianLook';

const hex = (colour: number | Color): string => `#${(typeof colour === 'number' ? new Color(colour) : colour).getHexString()}`;
// The palette is read from the look itself (and the planting builders share it), so this test holds its properties, not
// four literals: S4 replaced the old sunlit `#91ac48` with natural greens and must not lock them to one lime again.
const NAMES = FOLIAGE.greens.map((green) => hex(green));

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

  // PE1fix look 1: the bed lost its hierarchy — four greens within a few percent of each other read as one flat dark green.
  // S4's fix: the hierarchy stays (a hedge's shade to a sunlit top, a vertex ramp wider than 1.5×), but the brightest green
  // is a leaf green, not the old `#91ac48` lime that a 1.45 crown and a warm cast turned neon under golden-hour light.
  it('spreads its greens from the hedge’s shade to a sunlit leaf, with a group’s rhythm', () => {
    const luma = (hex: number): number => {
      const colour = new Color(hex);
      return 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;
    };
    const values = FOLIAGE.greens.map(luma).sort((a, b) => a - b);
    console.log(`foliage luminance: ${values.map((v) => v.toFixed(3)).join(', ')} (brightest/darkest ${(values[values.length - 1]! / values[0]!).toFixed(1)}×)`);
    expect(values[values.length - 1]! / values[0]!, 'the brightest green against the darkest').toBeGreaterThan(1.9);
    // The vertex ramp the lobes carry: under the leaves to an exposed top. Bounded on both ends, so no later "brighter
    // crown" can bring the lime back through the multiplier.
    expect(FOLIAGE.base).toBeGreaterThan(0.5);
    expect(FOLIAGE.base).toBeLessThan(0.7);
    expect(FOLIAGE.top).toBeGreaterThan(1.05);
    expect(FOLIAGE.top).toBeLessThanOrEqual(1.25);
    // A leaf green is green: green leads red, and the yellow-green band (hue 62-88° at this saturation) is where lime lives.
    for (const [k, green] of FOLIAGE.greens.entries()) {
      const colour = new Color(green);
      expect(colour.g, `green ${k}`).toBeGreaterThan(colour.r);
      expect(colour.g, `green ${k}`).toBeGreaterThan(colour.b * 1.15);
      // The brightest leaf's crown, ramp and warm cast included, stays under a bleached leaf's luminance — and far under
      // the old lime's lit crown (0.91 sRGB, a linear 0.57 with the 1.45 multiplier and the warm cast).
      const crowned = luma(green) * FOLIAGE.top * FOLIAGE.warm[0];
      expect(crowned, `green ${k}'s lit crown`).toBeLessThan(0.24);
    }
    // The warm cast is a tint now, not a yellow wash: at most 10% over the green channel and no more than 10% off blue.
    expect(FOLIAGE.warm[0]).toBeLessThanOrEqual(1.08);
    expect(FOLIAGE.warm[2]).toBeGreaterThanOrEqual(0.9);
    // A strip of clusters 1.2 m apart: the runs of one green along it are the planting groups, 3-6 m long.
    const names: string[] = [];
    for (let k = 0; k < 160; k++) names.push(baseOf(NAMES, colourOf({ x: 240, z: -k * 1.2, kind: 1, width: 1.6, length: 1.2 }, k))!);
    const runs: number[] = [];
    for (let i = 0; i < names.length; i++) {
      if (i === 0 || names[i] !== names[i - 1]) runs.push(0);
      runs[runs.length - 1]!++;
    }
    const lengths = runs.slice(1, -1).map((n) => n * 1.2).sort((a, b) => a - b);
    const middle = lengths[Math.floor(lengths.length / 2)]!;
    console.log(`planting groups: ${runs.length} runs over ${(160 * 1.2).toFixed(0)} m, median ${middle.toFixed(1)} m, longest ${lengths[lengths.length - 1]!.toFixed(1)} m`);
    expect(middle, 'a group lasts a few metres').toBeGreaterThan(2.5);
    expect(middle).toBeLessThan(7);
    expect(new Set(names).size, 'and the bed is not one green').toBeGreaterThan(1);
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
    console.log(`bougainvillea: flowers ${hex(BOUGAINVILLEA.flowers[0])}, tip ${hex(BOUGAINVILLEA.tip)}`);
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

  // Review item 7 of the checkpoint-2 merge: the paint was read off `x + z`, so the first station's two edges disagreed and
  // its first three blocks along one edge were all black. The colour now comes from the bake's own longitudinal station.
  it('alternates black and yellow block by block along the strip, from the bake’s station', () => {
    expect(KERB_STEP).toBe(1);
    const blocks = Array.from({ length: 24 }, (_, n) => n * KERB_STEP);
    const paints = blocks.map(kerbPaint);
    for (const paint of paints) expect([KERB_PAINT.yellow, KERB_PAINT.black]).toContain(paint);
    // Every block differs from the one before it: a metre black, a metre dusty yellow, the whole way.
    for (let n = 1; n < paints.length; n++) expect(paints[n], `block ${n}`).not.toBe(paints[n - 1]);
    // The station is the whole input: both edges of one station are one colour, and a block the bake drops (a corner on the
    // carriageway) leaves every later block's paint where it was — the parity is the station's, not the drawn index's.
    expect(kerbPaint(12.0)).toBe(kerbPaint(12.0));
    const filtered = blocks.filter((station) => station !== 6 && station !== 7);
    for (const station of filtered) expect(kerbPaint(station)).toBe(paints[station / KERB_STEP]);
    // It is not one value held: both paints turn up over a short run, alternating.
    expect(new Set(paints).size).toBe(2);
  });
});
