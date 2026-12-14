import { describe, expect, it } from 'vitest';
import { packRoads, unpackRoads } from './roads';

describe('roads packed for the worker', () => {
  it('round-trips roads exactly, in two typed arrays the page can hand over without a slow structured clone', () => {
    const roads: [number, number][][] = [
      [
        [1.5, -2.25],
        [100.125, 7.0001],
        [3, 4],
      ],
      [
        [-1998.7, 1999.9],
        [0, 0],
      ],
      [],
      [
        [5, 5],
        [6, 6],
        [7, 7],
        [8, 8],
      ],
    ];
    const packed = packRoads(roads);
    expect(packed.coords).toBeInstanceOf(Float64Array);
    expect(packed.starts).toBeInstanceOf(Uint32Array);
    expect(unpackRoads(packed)).toEqual(roads);
  });

  it('handles no roads', () => {
    expect(unpackRoads(packRoads([]))).toEqual([]);
  });
});
