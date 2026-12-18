// The program inventory (plan M3 L2, fixed in L2b): rows are keyed by three's real program cache key, not by material,
// and a program with two source materials is one row that lists both. The renderer's programs are joined in so a
// released program (a disposed tile's) is still counted.
import { describe, expect, it } from 'vitest';
import type { WebGLRenderer } from 'three';
import { listPrograms, recordLink, resetInventory } from './programInventory';

const renderer = (keys: string[]): WebGLRenderer => ({ info: { programs: keys.map((cacheKey) => ({ cacheKey })) } }) as unknown as WebGLRenderer;

describe('the program inventory', () => {
  it('keys by the real program key and lists every source material', () => {
    resetInventory();
    recordLink({ key: 'paint-key', family: 'MeshPhysicalMaterial:blinn10-paint', material: 'blinn10-paint', type: 'MeshPhysicalMaterial', ms: 400, at: 1000 });
    recordLink({ key: 'paint-key', family: 'MeshPhysicalMaterial:blinn8-paint', material: 'blinn8-paint', type: 'MeshPhysicalMaterial', ms: 650, at: 1200 });
    const rows = listPrograms(renderer(['paint-key']));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'paint-key', linkMs: 650, at: 1000 });
    expect(rows[0]!.materials).toEqual(['blinn10-paint', 'blinn8-paint']);
  });

  it('counts a released program the renderer still holds, and a new world starts empty', () => {
    resetInventory();
    recordLink({ key: 'a', family: 'f', material: 'm', type: 't', ms: 10, at: 1 });
    expect(listPrograms(renderer(['a', 'released-key'])).map((row) => row.key)).toEqual(['a', 'released-key']);
    resetInventory();
    expect(listPrograms(renderer([]))).toEqual([]);
  });
});
