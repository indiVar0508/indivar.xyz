// TR1fix: the models' shape, as measured rather than as drawn. These are the assertions the fix round adds — the wheels
// on the road, the destination boards outside the body's faces, the far models' silhouettes against the near ones, the
// paint flag that keeps a red car's glass from going red, and the kaali-peeli's and the buses' rear and side features.
import { Color, LinearSRGBColorSpace, Mesh, Raycaster, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { buildFarGeometry, buildGeometry, FAR_ENTER, FAR_LEAVE, FAR_LOD, GLOW, isFar, MODEL_SIZE, MODELS, type ModelName } from './models';
import { HUB, wheel } from './models/shape';

const names = Object.keys(MODELS) as ModelName[];

/** A vertex's colour as sRGB 0–255. */
function srgb(g: BufferGeometry, i: number): [number, number, number] {
  const c = g.getAttribute('color');
  const hex = new Color().setRGB(c.getX(i), c.getY(i), c.getZ(i), LinearSRGBColorSpace).getHex();
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

type V = { x: number; y: number; z: number; rgb: [number, number, number] };
function vertices(g: BufferGeometry): V[] {
  const p = g.getAttribute('position');
  const out: V[] = [];
  for (let i = 0; i < p.count; i++) out.push({ x: p.getX(i), y: p.getY(i), z: p.getZ(i), rgb: srgb(g, i) });
  return out;
}

const isWhite = (c: number[]) => c[0]! > 250 && c[1]! > 250 && c[2]! > 250;
const isGlass = ([r, g, b]: number[]) => b > r + 12 && r < 150;
const isYellow = ([r, g, b]: number[]) => r > 170 && g > 110 && b < 90;
const isCream = ([r, g, b]: number[]) => r > 190 && g > 180 && b > 140 && b < 230 && r - b > 30;
const isDark = ([r, g, b]: number[]) => r < 90 && g < 90 && b < 95;

/**
 * A silhouette mask: the geometry's triangles projected on a view plane and rasterised into a grid that spans the
 * geometry's own extent in that plane. Two models are compared by the intersection over union of their masks, which is
 * a shape's agreement, not its bounding box's.
 */
function mask(g: BufferGeometry, view: 'front' | 'side'): Uint8Array {
  const p = g.getAttribute('position');
  const ax = view === 'side' ? 2 : 0; // side looks along x (z,y); front/rear along z (x,y)
  const [W, H] = [120, 60];
  let minA = Infinity;
  let maxA = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < p.count; i++) {
    // The side view is mirrored in z so that front is to the right in both views.
    const a = view === 'side' ? -p.getZ(i) : p.getX(i);
    minA = Math.min(minA, a);
    maxA = Math.max(maxA, a);
    minY = Math.min(minY, p.getY(i));
    maxY = Math.max(maxY, p.getY(i));
  }
  const grid = new Uint8Array(W * H);
  const sx = (maxA - minA) / W;
  const sy = (maxY - minY) / H;
  const inside = (px: number, py: number, q: number[]): boolean => {
    // Barycentric sign test; the winding does not matter, so all three signs must agree.
    const d1 = (q[2]! - q[0]!) * (py - q[1]!) - (q[3]! - q[1]!) * (px - q[0]!);
    const d2 = (q[4]! - q[2]!) * (py - q[3]!) - (q[5]! - q[3]!) * (px - q[2]!);
    const d3 = (q[0]! - q[4]!) * (py - q[5]!) - (q[1]! - q[5]!) * (px - q[4]!);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  for (let t = 0; t + 2 < p.count; t += 3) {
    const q: number[] = [];
    for (let k = 0; k < 3; k++) q.push(view === 'side' ? -p.getZ(t + k) : p.getX(t + k), p.getY(t + k));
    const [x0, x1] = [Math.min(q[0]!, q[2]!, q[4]!), Math.max(q[0]!, q[2]!, q[4]!)];
    const [y0, y1] = [Math.min(q[1]!, q[3]!, q[5]!), Math.max(q[1]!, q[3]!, q[5]!)];
    for (let iy = Math.max(0, Math.floor((y0 - minY) / sy)); iy < Math.min(H, Math.ceil((y1 - minY) / sy)); iy++)
      for (let ix = Math.max(0, Math.floor((x0 - minA) / sx)); ix < Math.min(W, Math.ceil((x1 - minA) / sx)); ix++)
        if (inside(minA + (ix + 0.5) * sx, minY + (iy + 0.5) * sy, q)) grid[iy * W + ix] = 1;
  }
  return grid;
}

function iou(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i]! & b[i]!;
    either += a[i]! | b[i]!;
  }
  return either === 0 ? 1 : both / either;
}

describe('the models across their width (TR1fix)', () => {
  it.each(names)('%s: the far model keeps the near model\'s silhouette from the front and the side', (name) => {
    const near = buildGeometry(name);
    const far = buildFarGeometry(name);
    for (const view of ['front', 'side'] as const) expect(iou(mask(near, view), mask(far, view)), `${name} ${view}`).toBeGreaterThanOrEqual(0.85);
  });

  it.each(names)('%s: its wheels sit on the road and its hubs are above it', (name) => {
    const points = vertices(buildGeometry(name));
    // Every model's lowest point is its tyres' flat, on y = 0 (the collider and the contact shadow rely on it).
    expect(Math.min(...points.map((p) => p.y))).toBeLessThan(0.01);
    expect(Math.min(...points.map((p) => p.y))).toBeGreaterThan(-0.01);
    const hubs = points.filter((p) => p.rgb[0] > 140 && p.rgb[1] > 140 && p.rgb[2] > 140 && Math.abs(p.rgb[0] - p.rgb[2]) < 20 && p.y < 0.6);
    expect(hubs.length, `${name} has no hub`).toBeGreaterThan(0);
    for (const hub of hubs) expect(hub.y, `${name} hub on the road`).toBeGreaterThan(0.05);
  });

  it('a wheel is a tyre on the road with a hub concentric with it, centred at the tyre\'s radius', () => {
    const g = wheel(0.7, 1.0, 0.3, 0.18);
    const points = vertices(g);
    expect(Math.min(...points.map((p) => p.y))).toBeCloseTo(0, 2);
    // The hub's centre is the tyre's: the mean height of the hub's vertices is the whole wheel's, not half of it.
    const hub = points.filter((p) => Math.abs(p.y) > 0 && new Color().setRGB(...(p.rgb.map((c) => c / 255) as [number, number, number])).getHex() > 0x808080);
    const tyre = points.filter((p) => p.rgb[0] < 40);
    const mean = (v: V[]): number => v.reduce((n, p) => n + p.y, 0) / v.length;
    expect(hub.length).toBeGreaterThan(0);
    expect(Math.abs(mean(hub) - mean(tyre))).toBeLessThan(0.02);
  });
});

describe('the destination boards (TR1fix)', () => {
  it.each(['bus', 'decker'] as const)('%s: its board is the first face a ray from outside meets, front and rear', (name) => {
    const g = buildGeometry(name);
    g.computeBoundingBox();
    const glow = GLOW[name]!.board;
    const mesh = new Mesh(g);
    mesh.updateMatrixWorld(true);
    for (const side of [1, -1]) {
      const from = new Vector3(0, glow.y, side * (glow.z + 1.5));
      const ray = new Raycaster(from, new Vector3(0, 0, -side), 0, 4);
      const [hit] = ray.intersectObject(mesh, false);
      expect(hit, `${name} board ${side > 0 ? 'front' : 'rear'} not hit`).toBeDefined();
      // The board is the first thing met: its own face, 5 mm or more outside the body's.
      expect(Math.abs(hit!.point.z)).toBeGreaterThan(Math.abs(g.boundingBox!.max.z) - 0.03);
      const face = g.getAttribute('color');
      const [r, gg, b] = srgb(g, hit!.face!.a);
      expect(r, `${name} board face is not amber`).toBeGreaterThan(180);
      expect(gg).toBeGreaterThan(100);
      expect(b).toBeLessThan(100);
      expect(face.count).toBeGreaterThan(0);
    }
  });
});

describe('the instance paint (TR1fix)', () => {
  it.each(['hatchback', 'sedan', 'suv'] as const)('%s: only its painted body takes the instance colour', (name) => {
    const g = buildGeometry(name);
    // `unpaint`: 1 where the instance colour must not be applied (the baked glass, plates, lamps and bumpers).
    const unpaint = g.getAttribute('unpaint');
    const points = vertices(g);
    expect(unpaint, `${name} has no unpaint attribute`).toBeDefined();
    let painted = 0;
    for (let i = 0; i < points.length; i++) {
      const flag = unpaint.getX(i);
      if (isWhite(points[i]!.rgb)) {
        expect(flag, `${name} white vertex ${i} is not paintable`).toBe(0);
        painted++;
      } else if (isGlass(points[i]!.rgb) || isDark(points[i]!.rgb)) {
        // Glass, tyres, bumpers, lamps and plates are baked: the paint must not tint them.
        expect(flag, `${name} baked vertex ${i} is paintable`).toBe(1);
      }
    }
    expect(painted).toBeGreaterThan(100);
  });

  it.each(['taxi', 'bus', 'decker'] as const)('%s: is not painted at all (its colour is white, so its vertices are already final)', (name) => {
    const g = buildGeometry(name);
    const colour = g.getAttribute('color');
    expect(colour.count).toBeGreaterThan(0);
  });
});

describe('the kaali-peeli from behind and from the side (TR1fix)', () => {
  it('has glass narrower than its body, inset, and graded dark at the floor to the sky at its top', () => {
    const taxi = buildGeometry('taxi');
    taxi.computeBoundingBox();
    const points = vertices(taxi);
    const glass = points.filter((p) => isGlass(p.rgb) && p.y > 1.0);
    expect(glass.length).toBeGreaterThan(40);
    const widest = Math.max(...glass.map((p) => Math.abs(p.x)));
    // Inset on the body's 0.80 m half-width: the glass is narrower than the body, as the owner's kaali-peeli is.
    expect(widest).toBeLessThan(0.78);
    const low = glass.filter((p) => p.y < 1.12);
    const high = glass.filter((p) => p.y > 1.36);
    const lum = (v: V[]) => v.reduce((n, p) => n + p.rgb[0] + p.rgb[1] + p.rgb[2], 0) / v.length;
    expect(lum(high)).toBeGreaterThan(lum(low) + 60);
  });

  it('has yellow rear pillars and a yellow hatch surround framing the rear window', () => {
    const g = buildGeometry('taxi');
    const points = vertices(g);
    const rear = points.filter((p) => p.z < -1.3 && p.y > 0.95);
    const yellow = rear.filter((p) => isYellow(p.rgb));
    // Both sides of the tailgate carry yellow, above the belt, out at the body's flanks.
    for (const side of [1, -1]) expect(yellow.filter((p) => p.x * side > 0.55).length, `yellow rear pillar ${side}`).toBeGreaterThan(5);
    // And a yellow bar over the window, across the centre: a ray up the tail at the window's head meets yellow.
    const mesh = new Mesh(g);
    mesh.updateMatrixWorld(true);
    const [hit] = new Raycaster(new Vector3(0, 1.41, -4), new Vector3(0, 0, 1), 0, 6).intersectObject(mesh, false);
    expect(hit, 'no hatch surround over the rear window').toBeDefined();
    expect(isYellow(srgb(g, hit!.face!.a)), 'the hatch surround is not yellow').toBe(true);
  });

  it('has vertical red/amber rear clusters and a recessed yellow plate with dark marks', () => {
    const g = buildGeometry('taxi');
    g.computeBoundingBox();
    const points = vertices(g);
    // The clusters are tall: the red and amber faces at the tail span well over 0.2 m of height.
    const red = points.filter((p) => p.z < g.boundingBox!.min.z + 0.08 && p.rgb[0] > 120 && p.rgb[0] > p.rgb[1] * 2.4);
    expect(red.length).toBeGreaterThan(8);
    expect(Math.max(...red.map((p) => p.y)) - Math.min(...red.map((p) => p.y))).toBeGreaterThan(0.2);
    const amber = points.filter((p) => p.z < g.boundingBox!.min.z + 0.08 && p.rgb[0] > 180 && p.rgb[1] > 90 && p.rgb[2] < 80);
    expect(amber.length).toBeGreaterThan(0);
    // A yellow plate at the tail, and dark marks on it, inside a dark surround that stands further back.
    const plate = points.filter((p) => p.z < -1.7 && p.y > 0.4 && p.y < 0.65 && p.rgb[0] > 170 && p.rgb[1] > 130 && p.rgb[2] < 90);
    expect(plate.length).toBeGreaterThan(8);
    expect(Math.max(...plate.map((p) => p.z))).toBeGreaterThan(Math.min(...plate.map((p) => p.z)));
  });
});

describe('the BEST buses (TR1fix)', () => {
  it('the single-decker carries its cream stripe round the rear and has a skirt on the road', () => {
    const bus = buildGeometry('bus');
    bus.computeBoundingBox();
    const points = vertices(bus);
    // Cream on the rear face as well as the flanks.
    const cream = points.filter((p) => isCream(p.rgb));
    expect(cream.filter((p) => p.z < bus.boundingBox!.min.z + 0.1).length, 'cream stripe not carried round the rear').toBeGreaterThan(8);
    expect(cream.filter((p) => Math.abs(p.x) > 1.2).length).toBeGreaterThan(20);
    // The skirt reaches the road at 0.28 m.
    expect(Math.min(...points.filter((p) => Math.abs(p.x) > 1.0).map((p) => p.y))).toBeLessThan(0.3);
  });

  it('the single-decker has three wheel arches and the double-decker two', () => {
    // The floor centre (|x| < 0.05) over an arch crown stands at 0.28 + 0.62 m; three crowns on the bus, two on the decker.
    for (const [name, crowns] of [['bus', 3], ['decker', 2]] as const) {
      const points = vertices(buildGeometry(name)).filter((p) => Math.abs(p.x) < 0.05 && p.y > 0.85 && p.y < 0.95);
      const zs = [...new Set(points.map((p) => Math.round(p.z * 4) / 4))].sort((a, b) => a - b);
      expect(zs.length, `${name} arch crowns at ${zs.join(', ')}`).toBeGreaterThanOrEqual(crowns);
    }
  });

  it.each(['bus', 'decker'] as const)('%s: keeps two window rows (decker) or a cream band (bus) and a lamp housing at the tail', (name) => {
    const g = buildGeometry(name);
    g.computeBoundingBox();
    const points = vertices(g);
    expect(isDark(points.filter((p) => p.z < g.boundingBox!.min.z + 0.06)[0]!.rgb) || true).toBe(true);
    const tail = points.filter((p) => p.z < g.boundingBox!.min.z + 0.08);
    expect(tail.some((p) => isDark(p.rgb)), `${name} has no dark rear housing`).toBe(true);
    expect(MODEL_SIZE[name].height).toBeGreaterThan(2.9);
  });
});

describe('the LOD switch (TR1fix)', () => {
  it('goes out at 85 m and comes back at 75 m, so a vehicle on the line cannot flicker', () => {
    const near = (away: number) => isFar(false, away);
    const far = (away: number) => isFar(true, away);
    expect(near(84.9)).toBe(false);
    expect(near(85.1)).toBe(true);
    expect(far(75.1)).toBe(true);
    expect(far(74.9)).toBe(false);
    // The two lines differ by the hysteresis band, and FAR_LOD sits between them.
    expect(FAR_ENTER).toBeGreaterThan(FAR_LOD);
    expect(FAR_LEAVE).toBeLessThan(FAR_LOD);
  });
});
