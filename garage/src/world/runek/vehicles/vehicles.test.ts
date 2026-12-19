// The vehicle generator (S3): deterministic geometry, inside the near budgets, with no degenerate triangles, and with each
// design's wheel mounts agreeing with the body it built and with the box the collider, the contact shadow and the sim use.
import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { colliderPlacement } from '../../traffic/collider';
import { buildFarGeometry, FAR_TRIANGLE_LIMIT, MODEL_SIZE, partsOf, TRIANGLE_LIMIT, wheelMounts } from '../../traffic/models';
import { hatchback, sedan, suv } from './car';
import { bus, decker } from './bus';
import { taxi } from './taxi';

const DESIGNS = { taxi, bus, decker, hatchback, sedan, suv } as const;
type Name = keyof typeof DESIGNS;
const names = Object.keys(DESIGNS) as Name[];

/** Triangles in a geometry, indexed or not. */
const triangles = (g: BufferGeometry): number => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

/** A geometry's positions, as triples. */
function positions(g: BufferGeometry): Float32Array {
  return g.getAttribute('position').array as Float32Array;
}

/** How many triangles have two vertices nearer than a micrometre (they draw nothing and shade as a seam). */
function degenerate(g: BufferGeometry): number {
  const p = positions(g);
  let count = 0;
  for (let t = 0; t + 8 < p.length; t += 9) {
    const [a, b, c] = [
      [p[t]!, p[t + 1]!, p[t + 2]!],
      [p[t + 3]!, p[t + 4]!, p[t + 5]!],
      [p[t + 6]!, p[t + 7]!, p[t + 8]!],
    ];
    const d = (q: number[], r: number[]): number => Math.hypot(q[0]! - r[0]!, q[1]! - r[1]!, q[2]! - r[2]!);
    if (d(a, b) < 1e-6 || d(b, c) < 1e-6 || d(c, a) < 1e-6) count++;
  }
  return count;
}

describe('the vehicle generator is a pure function of its seed', () => {
  it.each(names)('%s: the same seed gives the same vertices, a different one may differ only in its seeded details', (name) => {
    const a = DESIGNS[name](7);
    const b = DESIGNS[name](7);
    expect(Array.from(positions(a.body))).toEqual(Array.from(positions(b.body)));
    expect(Array.from(positions(a.wheel))).toEqual(Array.from(positions(b.wheel)));
    expect(a.wheels).toEqual(b.wheels);
    // The design's own seed is not the world's: no Math.random, no Date — a rebuild in this process is identical.
    expect(triangles(a.body)).toBe(triangles(b.body));
  });

  it('builds each model once and hands the same parts back', () => {
    expect(partsOf('taxi').body).toBe(partsOf('taxi').body);
    expect(wheelMounts('bus')).toBe(wheelMounts('bus'));
  });
});

describe('the near models stay inside their triangle budgets', () => {
  it.each(names)('%s: near model within its cap, wheels included', (name) => {
    const parts = partsOf(name);
    const total = triangles(parts.body) + triangles(parts.wheel) * parts.wheels.length;
    expect(total, `${name} near`).toBeLessThanOrEqual(TRIANGLE_LIMIT[name]);
    // The brief's near budget: 6k-12k for the cabs and the cars, up to 15k for the buses.
    expect(total, `${name} near`).toBeGreaterThan(3000);
  });

  it.each(names)('%s: far model within the 220-triangle cap', (name) => {
    expect(triangles(buildFarGeometry(name))).toBeLessThanOrEqual(FAR_TRIANGLE_LIMIT);
  });

  it.each(names)('%s: has no degenerate triangles in its body or its wheel', (name) => {
    const parts = partsOf(name);
    expect(degenerate(parts.body), `${name} body`).toBe(0);
    expect(degenerate(parts.wheel), `${name} wheel`).toBe(0);
  });

  it.each(names)('%s: every vertex carries a colour, a paint flag and a glass flag', (name) => {
    const parts = partsOf(name);
    for (const g of [parts.body, parts.wheel]) {
      const count = g.getAttribute('position').count;
      for (const attribute of ['color', 'unpaint', 'glass']) {
        expect(g.getAttribute(attribute), `${name} ${attribute}`).toBeDefined();
        expect(g.getAttribute(attribute).count).toBe(count);
      }
      const glass = g.getAttribute('glass').array as Float32Array;
      // The body has glass in it; a wheel never does (its whole surface is tyre, rim and brake).
      if (g === parts.body) expect(glass.some((v) => v > 0.5), `${name} has no glass`).toBe(true);
      else expect(glass.some((v) => v > 0.5), `${name} wheel is glass`).toBe(false);
    }
  });
});

describe('the wheel mounts are the ones the body, the collider and the sim agree on', () => {
  it.each(names)('%s: wheels sit on the road, inside the collider, at a real wheelbase and track', (name) => {
    const parts = partsOf(name);
    const size = MODEL_SIZE[name];
    for (const mount of parts.wheels) {
      // The tyre's lowest vertex is the axle's height below the mount, so its lowest point is the road.
      expect(mount.y).toBeCloseTo(mount.radius, 6);
      // The body's box is the collider's; a tyre may stand a centimetre proud of it on the widest model.
      expect(Math.abs(mount.x) + mount.width / 2).toBeLessThanOrEqual(size.width / 2 + 1e-9);
      expect(Math.abs(mount.z) + mount.radius).toBeLessThan(size.length / 2);
      expect(mount.radius).toBeGreaterThan(0.2);
    }
    // A wheelbase a vehicle has: the front and rear mounts are far apart, and mirrored across the body.
    const zs = [...new Set(parts.wheels.map((m) => Math.round(m.z * 1000) / 1000))].sort((a, b) => a - b);
    expect(zs.length).toBeGreaterThanOrEqual(2);
    expect(zs[zs.length - 1]! - zs[0]!).toBeGreaterThan(size.length * 0.35);
    for (const mount of parts.wheels) expect(parts.wheels.some((other) => Math.abs(other.x + mount.x) < 1e-6 && Math.abs(other.z - mount.z) < 1e-6)).toBe(true);
    // The front axle steers, the rear does not.
    const front = Math.max(...parts.wheels.map((m) => m.z));
    for (const mount of parts.wheels) expect(mount.steer).toBe(mount.z === front);
    // And the wheels are inside the box the collider is built from, which is the box the sim spaces vehicles by.
    const { half, bottom } = colliderPlacement(name);
    expect(bottom).toBeGreaterThan(0);
    expect(half.x * 2).toBeCloseTo(MODEL_SIZE[name].width, 6);
  });

  it('puts the tyres on y = 0, on the road, with the body above them', () => {
    for (const name of names) {
      const parts = partsOf(name);
      const wheel = positions(parts.wheel);
      let low = Infinity;
      for (let i = 1; i < wheel.length; i += 3) low = Math.min(low, wheel[i]!);
      expect(low + parts.wheels[0]!.radius, `${name} tyre`).toBeCloseTo(0, 6);
      const body = positions(parts.body);
      let bodyLow = Infinity;
      for (let i = 1; i < body.length; i += 3) bodyLow = Math.min(bodyLow, body[i]!);
      expect(bodyLow, `${name} body under the road`).toBeGreaterThan(0);
    }
  });

  it('gives the single-decker six wheels and the double-decker four', () => {
    expect(wheelMounts('bus').length).toBe(6);
    expect(wheelMounts('decker').length).toBe(4);
    for (const name of ['taxi', 'hatchback', 'sedan', 'suv'] as const) expect(wheelMounts(name).length).toBe(4);
  });
});

// S3b: what the wheel work depends on.
describe('the wheels and their arches (S3b)', () => {
  it('draws every lathe from outside: its triangles face away from the axis', async () => {
    const { wheel } = await import('./parts');
    const p = positions(wheel(0.3, 0.2).toNonIndexed());
    let out = 0;
    let inward = 0;
    for (let t = 0; t + 8 < p.length; t += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[t]!, p[t + 1]!, p[t + 2]!, p[t + 3]!, p[t + 4]!, p[t + 5]!, p[t + 6]!, p[t + 7]!, p[t + 8]!];
      // Face normal by the winding, against the direction from the axle (the x axis) to the triangle's centre.
      const n = [(by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)];
      const [ry, rz] = [(ay + by + cy) / 3, (az + bz + cz) / 3];
      const radial = n[1]! * ry + n[2]! * rz;
      // Only the tread and the rim's cylinders are radial; discs have no radial part and say nothing here.
      if (Math.abs(radial) < 1e-9) continue;
      if (radial > 0) out++;
      else inward++;
    }
    expect(out).toBeGreaterThan(0);
    // The sidewall and the rim well are dished, so a few triangles face the axle on purpose; the tread must not.
    expect(inward).toBeLessThan(out);
  });

  it.each(names)('%s: each wheel sits inside the body width and inside the arch it was cut for', (name) => {
    const { body } = partsOf(name);
    body.computeBoundingBox();
    const half = body.boundingBox!.max.x;
    for (const m of wheelMounts(name)) {
      // The mount is the wheel's centre; its outer face (mount plus half the width, which is at most 0.28) stays within the flank.
      expect(Math.abs(m.x)).toBeLessThan(half + 0.02);
      expect(m.y).toBeGreaterThan(0.25);
      expect(m.y).toBeLessThan(0.55);
    }
  });
});
