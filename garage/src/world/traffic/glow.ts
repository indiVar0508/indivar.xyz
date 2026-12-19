// The traffic's glow quads that are not lamps: a bus's interior light and its destination boards (S3, moved out of Traffic.tsx
// in S3b so the vehicle lab draws exactly what the drive draws).
import { apply, writeQuad, type Mat3 } from './motion';
import type { BusGlow } from './models';

/**
 * A bus's glowing parts as quads in the glow mesh, after the lamps: the interior light in each window bay down both sides
 * (warm at night, none by day, when the glass is reflecting the sky) and an amber destination board front and rear. Near the
 * camera (`near`) the light is drawn a bay at a time, in the bay's own opening, so the mullions and the frames between them
 * stay dark and the interior reads as a row of windows; far away it is the old lit band down each side. The quads ride the
 * sprung body: their axes and their centre go through the body's own basis. Returns the next free index.
 *
 * A side quad's width runs along the bus (the body's forward axis) and its normal points out of the side (the body's left
 * axis); the first S3 pass had these two swapped, which stood every bay's light edge-on and invisible.
 */
export function busGlow(m: Float32Array, colours: Float32Array, i: number, x: number, y: number, z: number, basis: Mat3, dark: number, glow: BusGlow, near = true): number {
  const [lx, ly, lz] = [basis[0]!, basis[1]!, basis[2]!];
  const [ux, uy, uz] = [basis[3]!, basis[4]!, basis[5]!];
  const [fx, fy, fz] = [basis[6]!, basis[7]!, basis[8]!];
  // The cabin lights come on with the dusk and are off by day: a dark quad over the glass would hide its reflection.
  const on = Math.max(0, Math.min(1, (dark - 0.3) / 0.7));
  const lit = [0.08 + 0.46 * on, 0.06 + 0.33 * on, 0.03 + 0.16 * on];
  const seats = [lit[0]! * 0.42, lit[1]! * 0.36, lit[2]! * 0.3];
  const amber = [0.35 + 0.65 * dark, (0.35 + 0.65 * dark) * 0.52, 0.03];
  const write = (local: [number, number, number], ax: [number, number, number], ay: [number, number, number], az: [number, number, number], colour: number[]): void => {
    const at = apply(basis, local);
    writeQuad(m, i, [x + at[0], y + at[1], z + at[2]], ax, ay, az);
    colours[i * 3] = colour[0]!;
    colours[i * 3 + 1] = colour[1]!;
    colours[i * 3 + 2] = colour[2]!;
    i++;
  };
  if (on > 0) {
    if (near && glow.rows) {
      for (const row of glow.rows) {
        const side = Math.sign(row.x);
        for (const [za, zb] of row.bays) {
          const [z0, z1] = [Math.min(za, zb) + 0.03, Math.max(za, zb) - 0.03];
          const [length, height] = [z1 - z0, row.y1 - row.y0 - 0.04];
          // Two tones a bay: the lit upper part, and below it the seat backs a shade dimmer, so the opening reads as a cabin.
          const upper = height * 0.58;
          const lower = height - upper - 0.03;
          const centre = (row.y0 + row.y1) / 2;
          const [ax, ay, az] = [-fx * length * side, -fy * length * side, -fz * length * side];
          write([row.x, centre + height / 2 - upper / 2, (z0 + z1) / 2], [ax, ay, az], [ux * upper, uy * upper, uz * upper], [lx * side, ly * side, lz * side], lit);
          write([row.x, centre - height / 2 + lower / 2, (z0 + z1) / 2], [ax, ay, az], [ux * lower, uy * lower, uz * lower], [lx * side, ly * side, lz * side], seats);
        }
      }
    } else {
      for (const w of glow.windows) {
        const [length, height, side] = [w.z1 - w.z0, w.y1 - w.y0, Math.sign(w.x)];
        write([w.x, (w.y0 + w.y1) / 2, (w.z0 + w.z1) / 2], [-fx * length * side, -fy * length * side, -fz * length * side], [ux * height, uy * height, uz * height], [lx * side, ly * side, lz * side], lit);
      }
    }
  }
  const { board } = glow;
  // The destination board's face, front and rear, a little outboard of the body.
  const [bw, bh] = [board.w, board.h];
  write([0, board.y, board.z], [lx * bw, ly * bw, lz * bw], [ux * bh, uy * bh, uz * bh], [fx, fy, fz], amber);
  write([0, board.y, -board.z], [-lx * bw, -ly * bw, -lz * bw], [ux * bh, uy * bh, uz * bh], [-fx, -fy, -fz], amber);
  return i;
}
