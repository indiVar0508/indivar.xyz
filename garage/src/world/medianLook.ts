// The planted median's look (M3 PE1; RD1 fix 9): the foliage's greens and their shading, the bougainvillea's two colours,
// the trees' bark and fronds, the black-and-yellow kerb paint, and the sizes a cluster, a tree and a flower lobe take. Kept
// apart from the renderer (Median.tsx) so the numbers can be read and tested without a renderer: the bake
// (tools/world/median.ts) decides where the pieces are, this decides what they look like.

import { Color } from 'three';

/** The foliage: three greens and the shading a cluster's own vertices carry, so it is a shrub and not a green blob: darker
 *  where it meets the bed, lighter at the top, and never flat. */
export const FOLIAGE = {
  greens: [0x2f4630, 0x3f5533, 0x4f6437, 0x5a6d3c],
  /** The share of the cluster colour its base and its top carry (the vertex colour is this multiple of the instance's). */
  base: 0.55,
  top: 1.18,
  /** How much a single vertex may stray from that ramp: a shrub is dappled, not a gradient. */
  mottle: 0.1,
  /** A cluster's height, jittered between these (m). */
  height: [0.6, 0.95] as const,
  /** A shrub's (kind 2) is a size up: the same lobes, taller. */
  shrub: 1.42,
  /** The colour's own variation, up or down. */
  vary: 0.07,
  /** A palm's or an ashoka's crown, jittered between these (m): the taller trees in the bed. */
  tree: [4.6, 7.4] as const,
  /** A tree's trunk, as a share of the piece's width (m): the bake's piece is the trunk, the crown is wider. */
  trunk: 0.22,
} as const;

/** The bougainvillea: a green shrub with magenta-pink flower lobes on its top and one side, never a solid pink lump. */
export const BOUGAINVILLEA = {
  greens: [0x33482c, 0x42542f],
  flowers: [0xc2185b, 0xd62a6e, 0xb0165a, 0xe04a86],
  /** How far the flower lobes stand above the green one (in the cluster's local height), and out to its side. */
  rise: 0.42,
  side: 0.34,
  /** One shrub in this many of the bed's clusters is bougainvillea (the bake places them as kind 3). */
  in: 9,
} as const;

/** A tree's bark and its crown's two greens (sRGB); the trunk is the piece's own width, the crown wider. */
export const TREE = {
  bark: [0x5a4a37, 0x4c3f30],
  crown: [0x2c4a2b, 0x3b5c2f, 0x28402a],
} as const;

/** The black-and-yellow kerb blocks' paint (sRGB): the same dusty yellow the pavement kerbs are painted (surfaceMaterial.ts). */
export const KERB_PAINT = { yellow: 0xc7a448, black: 0x222222 } as const;

/** The step between kerb blocks along a strip (m): the bake lays one a metre (tools/world/median.ts's kerb loop). */
export const KERB_STEP = 1;

/**
 * The paint of the kerb block at `station` metres along its median strip (sRGB): one block a metre, dusty yellow then black.
 * The colour is a function of the bake's own longitudinal station and nothing else, which matters twice over: both edges of
 * one station are the same colour (they share the station), and a block the bake drops because a corner would stand on the
 * carriageway cannot shift the parity of every block after it (an index in the drawn array would). RD1's original read the
 * colour off `x + z`, which failed on the first station and wherever the strip curved away from the diagonal.
 */
export function kerbPaint(station: number): number {
  return Math.floor(station / KERB_STEP + 0.5) % 2 === 0 ? KERB_PAINT.yellow : KERB_PAINT.black;
}

/** A number in 0..1 from a seed, the same every frame (and on every machine). */
export function hash(seed: number): number {
  const v = Math.sin(seed * 12.9898) * 43758.5453;
  return v - Math.floor(v);
}

/** A cluster's own green: its shade varies by `FOLIAGE.vary`. The bougainvillea is its own kind now (the bake's kind 3),
 *  so the green bed is all green and the pink is a shrub among it, as the brief asks. */
export function colourOf(piece: { x: number; z: number; kind: number; width: number; length: number }, index: number): Color {
  const seed = piece.x * 0.37 + piece.z * 0.61 + index * 0.017;
  const palette = piece.kind === 3 ? BOUGAINVILLEA.greens : FOLIAGE.greens;
  const green = palette[Math.floor(hash(seed * 1.7) * palette.length) % palette.length]!;
  return new Color(green).multiplyScalar(1 + (hash(seed * 2.3) - 0.5) * 2 * FOLIAGE.vary);
}

/** The flower lobes' magenta (sRGB), one shade a shrub. */
export function flowerColour(piece: { x: number; z: number }, index: number): Color {
  const seed = piece.x * 0.53 + piece.z * 0.29 + index * 0.031;
  return new Color(BOUGAINVILLEA.flowers[Math.floor(hash(seed * 2.1) * BOUGAINVILLEA.flowers.length) % BOUGAINVILLEA.flowers.length]!).multiplyScalar(1 + (hash(seed * 4.7) - 0.5) * 2 * FOLIAGE.vary);
}

/** A tree's bark or its crown's green, from its own place: the trunk takes the darker bark and the crown one of the greens. */
export function treeColours(piece: { x: number; z: number }, index: number): { bark: Color; crown: Color; height: number } {
  const seed = piece.x * 0.41 + piece.z * 0.67 + index * 0.023;
  return {
    bark: new Color(TREE.bark[Math.floor(hash(seed * 1.3) * TREE.bark.length) % TREE.bark.length]!),
    crown: new Color(TREE.crown[Math.floor(hash(seed * 3.7) * TREE.crown.length) % TREE.crown.length]!),
    height: FOLIAGE.tree[0] + (FOLIAGE.tree[1] - FOLIAGE.tree[0]) * hash(seed * 5.1),
  };
}
