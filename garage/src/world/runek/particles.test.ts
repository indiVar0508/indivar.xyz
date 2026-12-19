// The particle simulation (M4 S6): determinism, ring reuse, bounded counts, life and the sprite. The component's shader
// and wiring are measured in the browser; this file measures the arithmetic the frame depends on.
import { describe, expect, it } from 'vitest';
import { clearField, createField, rngFrom, softSprite, spawnParticle, stepField, type ParticleField, type ParticleSpawn } from './particles';

const spawnOf = (over: Partial<ParticleSpawn> = {}): ParticleSpawn => ({
  x: 0,
  y: 1,
  z: 0,
  vx: 1,
  vy: 2,
  vz: -1,
  life: 1,
  size0: 0.2,
  size1: 1,
  alpha: 0.4,
  drag: 0.5,
  lift: 0.4,
  from: [1, 0.5, 0.25],
  to: [0.2, 0.2, 0.2],
  ...over,
});

/** Steps a field `frames` times at `dt`, returning the live counts. */
function run(field: ParticleField, frames: number, dt = 1 / 60): number[] {
  const counts: number[] = [];
  for (let i = 0; i < frames; i++) counts.push(stepField(field, dt));
  return counts;
}

describe('the particle field', () => {
  it('is deterministic: the same spawns and steps give the same arrays', () => {
    const script = (field: ParticleField) => {
      const random = rngFrom(9);
      for (let i = 0; i < 20; i++) spawnParticle(field, i % 2, spawnOf({ x: random() * 4, vy: random() * 2 }), random());
      run(field, 30);
      return field;
    };
    const a = script(createField([12, 8]));
    const b = script(createField([12, 8]));
    expect(a.live).toBe(b.live);
    expect(a.live).toBeGreaterThan(0);
    for (const key of ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'age', 'drawPos', 'drawSize', 'drawTint', 'drawAlpha', 'drawSeed'] as const) {
      expect(Array.from(a[key]), key).toEqual(Array.from(b[key]));
    }
  });

  it('reuses a full ring oldest-first, and never evicts another emitter', () => {
    const field = createField([4, 2]);
    for (let i = 0; i < 6; i++) spawnParticle(field, 0, spawnOf({ x: i }), i);
    // The first two of the six overwrote slots 0 and 1: four survive, the newest four (x = 4, 5 in the reused slots and
    // 2, 3 still in theirs).
    expect(stepField(field, 1 / 60)).toBe(4);
    const xs = Array.from(field.drawPos).filter((_, i) => i % 3 === 0).slice(0, 4).sort((a, b) => a - b);
    expect(xs.map((x) => Math.round(x))).toEqual([2, 3, 4, 5]);
    // The second emitter keeps its own two slots whatever the first does.
    spawnParticle(field, 1, spawnOf({ x: 40 }), 40);
    spawnParticle(field, 1, spawnOf({ x: 41 }), 41);
    expect(stepField(field, 1 / 60)).toBe(6);
  });

  it('keeps the live count inside the field, however many are spawned', () => {
    const field = createField([3, 5]);
    expect(field.capacity).toBe(8);
    for (let i = 0; i < 10_000; i++) spawnParticle(field, i % 2, spawnOf({ life: 10 }), i);
    const count = stepField(field, 1 / 60);
    expect(count).toBe(8);
    expect(field.live).toBe(8);
    expect(field.drawPos.length).toBe(24);
  });

  it('drops a particle at the end of its life and compacts the rest to the front', () => {
    const field = createField([2]);
    spawnParticle(field, 0, spawnOf({ life: 0.1 }), 1);
    spawnParticle(field, 0, spawnOf({ life: 5, x: 7 }), 2);
    expect(stepField(field, 0.2)).toBe(1);
    expect(field.drawPos[0]).toBeGreaterThan(7);
    // The dead one is gone from the count and from the draw size the mesh would use for it.
    expect(field.drawSize[1]).toBe(0);
  });

  it('grows over its life and fades out, with drag slowing it and lift pulling it up', () => {
    const field = createField([1]);
    spawnParticle(field, 0, spawnOf({ life: 1, size0: 0.2, size1: 1.2, alpha: 0.4, drag: 1, lift: 2, vy: 1 }), 0);
    // First step: it has come in over the fade-in, is still near its birth size, and rises under the lift.
    stepField(field, 0.1);
    const young = field.drawSize[0]!;
    const y0 = field.py[0]!;
    run(field, 30, 1 / 60);
    expect(field.drawSize[0]!).toBeGreaterThan(young);
    expect(field.py[0]!).toBeGreaterThan(y0);
    expect(field.vy[0]!).toBeGreaterThan(1); // lift has added upward speed faster than drag removes it
    expect(field.drawAlpha[0]!).toBeLessThan(0.4);
  });

  it('turns and carries its tile into the draw arrays', () => {
    const field = createField([1]);
    spawnParticle(field, 0, spawnOf({ life: 2, rot: 0.5, spin: 2, tile: 3 }), 0);
    stepField(field, 0.5);
    expect(field.drawTurn[0]).toBeCloseTo(0.5 + 2 * 0.5, 5);
    expect(field.drawTurn[1]).toBe(3);
  });

  it('clears every ring and its head on reset', () => {
    const field = createField([3, 3]);
    spawnParticle(field, 0, spawnOf(), 1);
    spawnParticle(field, 1, spawnOf(), 2);
    stepField(field, 1 / 60);
    clearField(field);
    expect(field.live).toBe(0);
    expect(stepField(field, 1 / 60)).toBe(0);
    expect(field.emitters.map((ring) => ring.head)).toEqual([0, 0]);
  });

  it('rejects a ring of less than one slot', () => {
    expect(() => createField([4, 0])).toThrow();
    expect(() => createField([])).toThrow();
  });
});

describe('the soft sprite', () => {
  it('is deterministic, at most 256 px, and brightest at its centre', () => {
    const a = softSprite(128, 7);
    const b = softSprite(128, 7);
    expect(a.size).toBe(128);
    expect(Array.from(a.pixels)).toEqual(Array.from(b.pixels));
    const alpha = (image: typeof a, x: number, y: number) => image.pixels[(y * image.size + x) * 4 + 3]!;
    // The atlas is 2×2 puffs: the first tile's centre is bright, every tile's corner is clear.
    const centre = alpha(a, 32, 32);
    expect(centre).toBeGreaterThan(150);
    expect(alpha(a, 96, 96)).toBeGreaterThan(150);
    expect(alpha(a, 0, 0)).toBe(0);
    expect(alpha(a, 127, 0)).toBe(0);
    expect(a.tiles).toBe(2);
    // The tiles differ from each other (different lattices), so neighbouring puffs are not the same shape.
    const tileBytes = (image: typeof a, tx: number) => Array.from({ length: 64 }, (_, y) => image.pixels[(y * image.size + tx * 64 + 32) * 4 + 3]!);
    expect(tileBytes(a, 0)).not.toEqual(tileBytes(a, 1));
    // A different seed is a different body: the noise is real, not a painted disc.
    expect(Array.from(softSprite(128, 8).pixels)).not.toEqual(Array.from(a.pixels));
  });

  it('caps the sprite at 256 px a side (runek’s code-drawn texture limit)', () => {
    expect(softSprite(1024, 3).size).toBe(256);
    expect(softSprite(8, 3).size).toBe(32);
  });
});
