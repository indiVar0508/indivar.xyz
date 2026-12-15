// A newly attached tile's lamp glows (M3 G2 fix 2). The glows are additive quads with no fog and a least size on the
// screen, so they read at any distance: a tile that streams in after the reveal put its glows on the screen in one frame,
// wherever it was. They fade up over `GLOW_FADE` instead, with a per-instance alpha the glow shader multiplies in (an
// instanced attribute, written once before anything compiles, so no program is ever linked again).
//
// The clock is the field's own (its frames' dt), not the wall clock: the fade follows the rendered frames, as the rest of
// the world does, and a tab held in the background does not use up the fade before its first drawn frame.

/** How long (s) a newly attached tile's lamp glows take to come up. */
export const GLOW_FADE = 1;

/** The glow's share at `elapsed` seconds since its tile attached: 0 to 1, smoothly (three's smoothstep). */
export function glowFadeAt(elapsed: number): number {
  const t = Math.min(1, Math.max(0, elapsed / GLOW_FADE));
  return t * t * (3 - 2 * t);
}

/** A block of glows coming up together, one entry per glow instance. */
export type GlowFades = {
  /** Starts `index`'s fade now. */
  begin(index: number): void;
  /** Advances every fade by `dt` seconds, calling `write(index, share)` for each that moved. */
  step(dt: number, write: (index: number, share: number) => void): void;
  /** The share of a glow that has just been started, before any frame (0), for tests and the shader's first upload. */
  at(index: number): number;
  /** How many glows are still coming up. */
  pending(): number;
};

export function createGlowFades(): GlowFades {
  const fading = new Map<number, number>();
  return {
    begin(index: number): void {
      fading.set(index, 0);
    },
    step(dt: number, write: (index: number, share: number) => void): void {
      if (!fading.size) return;
      for (const [index, elapsed] of fading) {
        const next = elapsed + dt;
        write(index, glowFadeAt(next));
        if (glowFadeAt(next) >= 1) fading.delete(index);
        else fading.set(index, next);
      }
    },
    at: (index: number): number => glowFadeAt(fading.get(index) ?? GLOW_FADE),
    pending: (): number => fading.size,
  };
}
