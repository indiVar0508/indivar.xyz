import { describe, expect, it } from 'vitest';
import { queryCount } from './qa';

describe('queryCount (the ?compileK= and ?pointLights= experiment knobs)', () => {
  it('is null when the parameter is absent or not a number, so the shipped default stands', () => {
    expect(queryCount(null, 0, 8)).toBeNull();
    expect(queryCount('', 0, 8)).toBeNull();
    expect(queryCount('lots', 0, 8)).toBeNull();
    expect(queryCount('Infinity', 0, 8)).toBeNull();
  });

  it('floors a number and keeps it inside the range, so a URL cannot ask for a 64-light shader', () => {
    expect(queryCount('6', 0, 8)).toBe(6);
    expect(queryCount('4.9', 0, 8)).toBe(4);
    expect(queryCount('64', 0, 8)).toBe(8);
    expect(queryCount('-3', 0, 8)).toBe(0);
    expect(queryCount('0', 1, 32)).toBe(1);
  });
});
