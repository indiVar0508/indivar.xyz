// The contact shadows' footprint, ground, fade and matrix (M3 V1, fix 4).
import { describe, expect, it } from 'vitest';
import { Box3, PlaneGeometry, Vector3 } from 'three';
import { CONTACT_SHADOW, contactShadow, sizeOf, writeShadow, writeShadowPose, type Shadow } from './contactShadow';

const size = { length: 4.4, width: 1.9 };
const onRoad = { x: 12, y: 0, z: -30, forward: [0, 1] as [number, number] };
const flat = (y: number) => ({ y, normal: [0, 1, 0] as [number, number, number] });

describe('the contact shadow', () => {
  it('sits under the vehicle, a little bigger than its footprint, on the ground', () => {
    const shadow = contactShadow(onRoad, size, flat(0));
    expect([shadow.x, shadow.y, shadow.z]).toEqual([12, CONTACT_SHADOW.lift, -30]);
    expect(shadow.sx).toBeCloseTo(size.width * CONTACT_SHADOW.spread);
    expect(shadow.sz).toBeCloseTo(size.length * CONTACT_SHADOW.spread);
    expect(shadow.alpha).toBeCloseTo(CONTACT_SHADOW.alpha);
  });

  it('turns with the vehicle: its long axis lies along the way the vehicle faces', () => {
    expect(contactShadow(onRoad, size, flat(0)).yaw).toBeCloseTo(0);
    expect(contactShadow({ ...onRoad, forward: [1, 0] }, size, flat(0)).yaw).toBeCloseTo(Math.PI / 2);
    const back = contactShadow({ ...onRoad, forward: [-1, 0] }, size, flat(0)).yaw;
    expect(Math.abs(back)).toBeCloseTo(Math.PI / 2);
  });

  it('follows a raised step: the decal goes where the ground query says, not to a fixed y', () => {
    const step = contactShadow({ ...onRoad, y: 0.13 }, size, flat(0.13));
    expect(step.y).toBeCloseTo(0.13 + CONTACT_SHADOW.lift);
    // The same body at the same height over a lower ground has clearance, and fades: the height is relative.
    const off = contactShadow({ ...onRoad, y: 0.13 }, size, flat(0));
    expect(off.y).toBeCloseTo(CONTACT_SHADOW.lift);
    expect(off.alpha).toBeLessThan(step.alpha);
    expect(step.alpha).toBeCloseTo(CONTACT_SHADOW.alpha);
  });

  it('tilts to the ground normal the query gives', () => {
    const slope = contactShadow({ ...onRoad, y: 0.5 }, size, { y: 0.5, normal: [0.6, 0.8, 0] });
    expect(slope.up[0]).toBeCloseTo(0.6);
    expect(slope.up[1]).toBeCloseTo(0.8);
    // Its forward still runs along its own heading, in the sloped ground plane.
    const m = new Float32Array(16);
    writeShadow(m, 0, slope);
    expect(m[4]).toBeCloseTo(0.6);
    expect(m[5]).toBeCloseTo(0.8);
    // The long axis and normal are perpendicular.
    expect(m[8] * m[4] + m[9] * m[5] + m[10] * m[6]).toBeCloseTo(0);
  });

  it('fades as the body rises over its ground, and keeps an instance with alpha 0 when it has left it', () => {
    const alphas = [0, 0.3, 0.6, 1.0].map((y) => contactShadow({ ...onRoad, y }, size, flat(0)).alpha);
    for (let k = 1; k < alphas.length; k++) expect(alphas[k]!).toBeLessThan(alphas[k - 1]!);
    expect(alphas[0]).toBeCloseTo(CONTACT_SHADOW.alpha);
    // The instance is never dropped: its alpha goes to zero instead.
    expect(contactShadow({ ...onRoad, y: 2 }, size, flat(0)).alpha).toBe(0);
    expect(contactShadow({ ...onRoad, y: CONTACT_SHADOW.fade + 0.1 }, size, flat(0)).alpha).toBe(0);
  });

  it('shrinks as it fades, so a lifted car’s shadow never stays a hard ellipse', () => {
    const low = contactShadow({ ...onRoad, y: 0 }, size, flat(0));
    const high = contactShadow({ ...onRoad, y: 0.9 }, size, flat(0));
    expect(high.sz).toBeLessThan(low.sz);
    expect(high.sx).toBeLessThan(low.sx);
  });

  it('reads a model’s footprint from its bounds, with a floor for a degenerate one', () => {
    const bounds = new Box3(new Vector3(-0.95, 0, -2.2), new Vector3(0.95, 1.3, 2.2));
    expect(sizeOf(bounds)).toEqual({ width: 1.9, length: 4.4 });
    expect(sizeOf(new Box3(new Vector3(0, 0, 0), new Vector3(0.1, 0, 0.1)))).toEqual({ width: 0.5, length: 0.5 });
  });
});

describe('the shadow’s instance matrix', () => {
  /** A point in the decal's own frame, as the matrix sends it into the world. */
  const apply = (m: Float32Array, [x, y, z]: [number, number, number]): [number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];

  it('places, turns and scales the decal on the ground', () => {
    const shadow: Shadow = { x: 3, y: 0.02, z: 4, yaw: Math.PI / 2, up: [0, 1, 0], sx: 2, sz: 4, alpha: 0.5 };
    const m = new Float32Array(32);
    writeShadow(m, 1, shadow);
    const at = (p: [number, number, number]) => apply(m.subarray(16, 32), p);
    const centre = at([0, 0, 0]);
    expect(centre[0]).toBeCloseTo(3);
    expect(centre[1]).toBeCloseTo(0.02);
    expect(centre[2]).toBeCloseTo(4);
    // The long axis (local +z, scaled by 4) lies along +x, the way the vehicle faces.
    const nose = at([0, 0, 1]);
    expect(nose[0]).toBeCloseTo(3 + 4);
    expect(nose[2]).toBeCloseTo(4);
    // The width (local +x, scaled by 2) lies along z.
    const side = at([1, 0, 0]);
    expect(side[0]).toBeCloseTo(3);
    expect(Math.abs(side[2] - 4)).toBeCloseTo(2);
  });

  it('writes the hot-path instance straight from a forward vector, with the same basis', () => {
    const m = new Float32Array(16);
    const alpha = writeShadowPose(m, 0, 3, 0, 4, 1, 0, { width: 2, length: 4 }, 0);
    expect(alpha).toBeCloseTo(CONTACT_SHADOW.alpha);
    // Forward (1, 0) lies along +x; the long axis follows it.
    expect(m[8]).toBeCloseTo(4 * CONTACT_SHADOW.spread);
    expect(m[10]).toBeCloseTo(0);
    expect(m[12]).toBe(3);
    expect(m[13]).toBeCloseTo(CONTACT_SHADOW.lift);
    expect(m[14]).toBe(4);
  });

  it('writes the instance the index asks for, and leaves the others alone', () => {
    const m = new Float32Array(32).fill(9);
    writeShadow(m, 0, { x: 1, y: 2, z: 3, yaw: 0, up: [0, 1, 0], sx: 1, sz: 1, alpha: 1 });
    expect([...m.subarray(16)]).toEqual(new Array(16).fill(9));
    expect(m[13]).toBe(2);
  });

  it('writes the decal flat on the ground, facing up, as the plane geometry is built', () => {
    const geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const normal = geometry.attributes.normal!;
    expect(normal.getX(0)).toBeCloseTo(0);
    expect(normal.getY(0)).toBeCloseTo(1);
    expect(normal.getZ(0)).toBeCloseTo(0);
    geometry.dispose();
  });
});
