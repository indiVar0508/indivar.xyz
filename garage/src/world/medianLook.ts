// The planted median's look (RD1 fix 9): the foliage's three greens, its bougainvillea, the height a cluster takes, and the
// black-and-yellow kerb paint. Kept apart from the renderer (Median.tsx) so the numbers can be read and tested without a
// renderer: the bake (tools/world/median.ts) decides where the pieces are, this decides what they look like.

import { Color } from 'three';

/** The foliage: three greens, one bougainvillea, and the heights a cluster may take (m). */
export const FOLIAGE = {
  greens: [0x30452b, 0x455b32, 0x596b3b],
  bougainvillea: 0xa8506e,
  /** One cluster in this many is bougainvillea. */
  bougainvilleaIn: 12,
  /** A cluster's height, jittered between these (m). */
  height: [0.55, 0.95] as const,
  /** A shrub's (kind 2) is a size up: the same blob, taller. */
  shrub: 1.35,
  /** The colour's own variation, up or down. */
  vary: 0.06,
} as const;

/** The black-and-yellow kerb blocks' paint (sRGB): the same dusty yellow the pavement kerbs are painted (surfaceMaterial.ts). */
export const KERB_PAINT = { yellow: 0xc7a448, black: 0x222222 } as const;

/** A number in 0..1 from a seed, the same every frame (and on every machine). */
export function hash(seed: number): number {
  const v = Math.sin(seed * 12.9898) * 43758.5453;
  return v - Math.floor(v);
}

/** A piece's own shade: its greens vary by `FOLIAGE.vary`, and one cluster in twelve is the bougainvillea. */
export function colourOf(piece: { x: number; z: number; kind: number; width: number; length: number }, index: number): Color {
  const seed = piece.x * 0.37 + piece.z * 0.61 + index * 0.017;
  if (hash(seed * 3.1) * FOLIAGE.bougainvilleaIn < 1) return new Color(FOLIAGE.bougainvillea).multiplyScalar(1 + (hash(seed) - 0.5) * 2 * FOLIAGE.vary);
  const green = FOLIAGE.greens[Math.floor(hash(seed * 1.7) * FOLIAGE.greens.length) % FOLIAGE.greens.length]!;
  return new Color(green).multiplyScalar(1 + (hash(seed * 2.3) - 0.5) * 2 * FOLIAGE.vary);
}

