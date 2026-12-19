// A bus's side quads (S3b): the first S3 pass had the width and the normal swapped, which stood every bay's glow edge-on.
import { describe, expect, it } from 'vitest';
import { busGlow } from './glow';
import { GLOW, LIGHTS } from './models';
import { yawBasis } from './motion';

describe('the bus interior glow', () => {
  it('lays each side quad flat against the flank: wide along the bus, facing out of the side, and none by day', () => {
    const glow = GLOW.bus!;
    const m = new Float32Array(16 * 64);
    const c = new Float32Array(4 * 64);
    const basis = yawBasis(1, 0); // facing +z, so left is +x
    const next = busGlow(m, c, 0, 0, 0, 0, basis, 1, glow, true);
    expect(next).toBeGreaterThan(0);
    let sides = 0;
    for (let i = 0; i < next; i++) {
      const [ax, ay, az] = [m[i * 16]!, m[i * 16 + 1]!, m[i * 16 + 2]!]; // the quad's width axis
      const [nx, ny, nz] = [m[i * 16 + 8]!, m[i * 16 + 9]!, m[i * 16 + 10]!]; // its normal
      const len = Math.hypot(ax, ay, az);
      if (len < 1e-6) continue;
      // The destination boards face along the bus (normal along z, wide across it); every other quad is a side bay.
      if (Math.abs(nz) > 0.9 * Math.hypot(nx, ny, nz)) {
        expect(Math.abs(ax) / len).toBeGreaterThan(0.99);
        continue;
      }
      // A side bay's width is along z (forward); its normal is along ±x (out of the side), never along the bus.
      sides++;
      expect(Math.abs(az) / len).toBeGreaterThan(0.99);
      expect(Math.abs(nx)).toBeGreaterThan(Math.hypot(ny, nz) * 0.99);
    }
    expect(sides).toBeGreaterThan(10);
    // By day the cabin lights are off: the bay quads are the same size but dark, never brighter than the night's.
    const day = new Float32Array(4 * 64);
    busGlow(m, day, 0, 0, 0, 0, basis, 0, glow, true);
    expect(Math.max(...day)).toBeLessThan(Math.max(...c));
  });

  it('puts every lamp quad on its design lens face, ahead of the nose and behind the tail', () => {
    for (const [name, l] of Object.entries(LIGHTS)) {
      expect(l!.head[2], name).toBeGreaterThan(0);
      expect(l!.tail[2], name).toBeLessThan(0);
    }
  });
});
