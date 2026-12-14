// The traffic core's only source of randomness: a seeded PRNG, so a seed and a sequence of inputs replay exactly.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from './random';

describe('mulberry32', () => {
  it('is deterministic for a seed', () => {
    const a = mulberry32(1234);
    const b = mulberry32(1234);
    const first = Array.from({ length: 100 }, () => a());
    const second = Array.from({ length: 100 }, () => b());
    expect(second).toEqual(first);
  });

  it('stays in [0, 1) and varies', () => {
    const next = mulberry32(7);
    const values = Array.from({ length: 1000 }, () => next());
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(new Set(values).size).toBeGreaterThan(990);
  });

  it('gives different sequences for different seeds', () => {
    const a = Array.from({ length: 20 }, mulberry32(1));
    const b = Array.from({ length: 20 }, mulberry32(2));
    expect(a).not.toEqual(b);
  });

  it('is the only randomness in the traffic core', () => {
    const dir = resolve(import.meta.dirname);
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))) {
      expect(readFileSync(resolve(dir, file), 'utf8'), file).not.toContain('Math.random');
    }
  });
});
