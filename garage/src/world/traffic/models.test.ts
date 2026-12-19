import { LinearSRGBColorSpace, Color, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildFarGeometry,
  buildGeometry,
  FAR_LOD,
  FAR_TRIANGLE_LIMIT,
  GLOW,
  LIGHTS,
  lookOf,
  MODEL_SIZE,
  MODELS,
  PALETTE,
  TRIANGLE_LIMIT,
  type ModelName,
} from './models';

const names = Object.keys(MODELS) as ModelName[];

/** The geometry's bounding box: what the collider and the contact shadow are sized from. */
function boxOf(g: BufferGeometry) {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  return { length: max.z - min.z, width: max.x - min.x, height: max.y, floor: min.y, minZ: min.z, maxZ: max.z, minX: min.x, maxX: max.x };
}

const triangles = (g: BufferGeometry) => g.getAttribute('position').count / 3;

/** A vertex's colour as sRGB in 0–255 (the attribute holds the material's linear values). */
function srgb(g: BufferGeometry, i: number): [number, number, number] {
  const c = g.getAttribute('color');
  const hex = new Color().setRGB(c.getX(i), c.getY(i), c.getZ(i), LinearSRGBColorSpace).getHex();
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

/** Every vertex's colour, with its position. */
function vertices(g: BufferGeometry): { x: number; y: number; z: number; rgb: [number, number, number] }[] {
  const p = g.getAttribute('position');
  const out: { x: number; y: number; z: number; rgb: [number, number, number] }[] = [];
  for (let i = 0; i < p.count; i++) out.push({ x: p.getX(i), y: p.getY(i), z: p.getZ(i), rgb: srgb(g, i) });
  return out;
}

const isYellow = ([r, g, b]: number[]) => r > 170 && g > 110 && b < 90;
const isBlack = ([r, g, b]: number[]) => r < 70 && g < 70 && b < 70;
const isRed = ([r, g, b]: number[]) => r > 110 && r > g * 2.5 && r > b * 2 && b < 90;
const isCream = ([r, g, b]: number[]) => r > 190 && g > 180 && b > 140 && b < 230;

describe('the procedural vehicle models', () => {
  it('has a taxi, a single-decker, a double-decker and three private cars', () => {
    expect(names.sort()).toEqual(['bus', 'decker', 'hatchback', 'sedan', 'suv', 'taxi']);
  });

  it.each(names)('%s: spends its triangles on the near model, with finite vertices, normals and colours', (name) => {
    const g = buildGeometry(name);
    const count = triangles(g);
    expect(count).toBeGreaterThan(300);
    expect(count).toBeLessThanOrEqual(TRIANGLE_LIMIT[name]);
    for (const attribute of ['position', 'normal', 'color']) {
      for (const value of g.getAttribute(attribute).array) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it.each(names)('%s: has a far model within %i triangles, on the road', (name) => {
    // The silhouette itself is compared as projected front and side masks in models.shape.test.ts (IoU >= 0.85), which
    // is what a bounding box cannot say: TR1's box test passed while the far models had lost the bus's glazing.
    const far = buildFarGeometry(name);
    expect(triangles(far)).toBeGreaterThan(20);
    expect(triangles(far)).toBeLessThanOrEqual(FAR_TRIANGLE_LIMIT);
    expect(Math.abs(boxOf(far).floor)).toBeLessThan(0.01);
  });

  it('has the proportions of its kind', () => {
    const size = (name: ModelName) => boxOf(buildGeometry(name));
    // A kaali-peeli: a tall boxy hatchback, 3.6-ish metres, no longer than the saloons.
    expect(size('taxi').length).toBeGreaterThan(3.4);
    expect(size('taxi').length).toBeLessThan(3.8);
    expect(size('taxi').height).toBeGreaterThan(1.55);
    expect(size('taxi').width).toBeGreaterThan(1.5);
    expect(size('taxi').width).toBeLessThan(1.8);
    // A BEST single-decker: 11 to 12.5 m of red bus, about 3.1 m tall.
    expect(size('bus').length).toBeGreaterThan(11);
    expect(size('bus').length).toBeLessThan(12.5);
    expect(size('bus').height).toBeGreaterThan(2.9);
    expect(size('bus').height).toBeLessThan(3.4);
    expect(size('bus').width).toBeGreaterThan(2.4);
    expect(size('bus').width).toBeLessThan(2.8);
    // The electric double-decker: about 10 m long and 4.5 to 4.9 m tall (a low bridge is 4.9 m).
    expect(size('decker').length).toBeGreaterThan(9.5);
    expect(size('decker').length).toBeLessThan(10.5);
    expect(size('decker').height).toBeGreaterThan(4.5);
    expect(size('decker').height).toBeLessThan(4.9);
    expect(size('decker').width).toBeGreaterThan(2.4);
    expect(size('decker').width).toBeLessThan(2.7);
    // The private cars: a real car's length and a cabin above the waist.
    for (const name of ['hatchback', 'sedan', 'suv'] as const) {
      expect(size(name).length).toBeGreaterThan(3.9);
      expect(size(name).length).toBeLessThan(4.8);
      expect(size(name).width).toBeGreaterThan(1.7);
      expect(size(name).width).toBeLessThan(2.05);
      expect(size(name).height).toBeGreaterThan(1.3);
      expect(size(name).height).toBeLessThan(1.8);
    }
    expect(size('hatchback').length).toBeLessThan(size('sedan').length);
    expect(size('suv').height).toBeGreaterThan(size('sedan').height);
    for (const name of names) expect(Math.abs(size(name).floor), `${name} floats above the road`).toBeLessThan(0.01);
  });

  it('keeps each model the size its collider and contact shadow use', () => {
    for (const name of names) {
      const size = boxOf(buildGeometry(name));
      const stated = MODEL_SIZE[name];
      expect(Math.abs(size.length - stated.length), `${name} length`).toBeLessThan(0.06);
      expect(Math.abs(size.height - stated.height), `${name} height`).toBeLessThan(0.06);
      // The width is the body's: the wing mirrors may stand proud of it.
      expect(size.width - stated.width, `${name} width`).toBeGreaterThan(-0.02);
      expect(size.width - stated.width, `${name} width`).toBeLessThan(0.15);
    }
  });
});

describe('the kaali-peeli', () => {
  it('is a hatchback, never a Padmini: its tall body and roof run back to the tail, with no boot deck', () => {
    const taxi = buildGeometry('taxi');
    const box = boxOf(taxi);
    const points = vertices(taxi);
    // The rear 0.5 m of the body still stands at a hatchback's tailgate height. A saloon's boot (the Padmini's included)
    // is less than two-thirds of the roof there.
    const rearTop = Math.max(...points.filter((p) => p.z < box.minZ + 0.5).map((p) => p.y));
    expect(rearTop / box.height).toBeGreaterThan(0.8);
    const sedan = buildGeometry('sedan');
    const sedanBox = boxOf(sedan);
    const sedanRearTop = Math.max(...vertices(sedan).filter((p) => p.z < sedanBox.minZ + 0.5).map((p) => p.y));
    expect(sedanRearTop / sedanBox.height).toBeLessThan(0.75);
  });

  it('is black below the waist and yellow above, with a yellow roof and a roof sign', () => {
    const taxi = buildGeometry('taxi');
    const points = vertices(taxi);
    // The flanks between the arches: body, bumpers and door seams are all dark there. (The wheels are not part of the flank:
    // their rims are bright metal now, so the two arches' span is left out.)
    const low = points.filter((p) => Math.abs(p.x) > 0.5 && p.y > 0.45 && p.y < 0.85 && Math.abs(p.z) < 1.6 && Math.abs(p.z - 1.02) > 0.42 && Math.abs(p.z + 1.08) > 0.42);
    expect(low.length).toBeGreaterThan(100);
    expect(low.filter((p) => isBlack(p.rgb)).length).toBe(low.length);
    // The roof, the pillars and the belt line are yellow.
    const high = points.filter((p) => p.y > 1.42 && Math.abs(p.x) > 0.3);
    expect(high.filter((p) => isYellow(p.rgb)).length / high.length).toBeGreaterThan(0.6);
    // The roof sign's pale box stands above the roof.
    expect(boxOf(taxi).height).toBeGreaterThan(1.55);
    expect(points.filter((p) => p.y > 1.52 && !isYellow(p.rgb)).length).toBeGreaterThan(20);
  });
});

describe('the BEST buses', () => {
  it('the single-decker is red with a cream band under its windows', () => {
    const bus = buildGeometry('bus');
    const points = vertices(bus);
    expect(points.filter((p) => isRed(p.rgb)).length).toBeGreaterThan(200);
    expect(points.filter((p) => isCream(p.rgb)).length).toBeGreaterThan(20);
  });

  it('the double-decker is red under a black upper glazing band, with two rows of windows', () => {
    const decker = buildGeometry('decker');
    const points = vertices(decker);
    expect(points.filter((p) => isRed(p.rgb)).length).toBeGreaterThan(100);
    const black = points.filter((p) => isBlack(p.rgb));
    expect(black.length).toBeGreaterThan(100);
    // The upper band is above the lower one and near the roof.
    const box = boxOf(decker);
    expect(black.filter((p) => p.y > box.height * 0.8).length).toBeGreaterThan(30);
    // Two window bands, on both flanks.
    const glass = points.filter((p) => p.rgb[2] > p.rgb[0] && p.rgb[0] < 100 && Math.abs(p.x) > 1.2);
    expect(glass.filter((p) => p.y > 1.3 && p.y < 2.5).length).toBeGreaterThan(20);
    expect(glass.filter((p) => p.y > 2.7 && p.y < 4.3).length).toBeGreaterThan(20);
  });

  it.each(['bus', 'decker'] as const)('%s: has glass darker than its paint, with the sky in it', (name) => {
    const points = vertices(buildGeometry(name));
    const glass = points.filter((p) => p.rgb[2] > p.rgb[0] + 5 && p.rgb[0] < 100);
    expect(glass.length).toBeGreaterThan(30);
    for (const p of glass) expect(p.rgb[0] + p.rgb[1] + p.rgb[2]).toBeLessThan(260);
    // The windscreen is a dark band at the front, over the window heights (the box measured once, not once a vertex).
    const box = boxOf(buildGeometry(name));
    const front = glass.filter((p) => p.z > box.maxZ - 0.2);
    expect(front.length).toBeGreaterThan(0);
  });

  it('has window pillars, lit window bands on both sides and amber destination boards at both ends', () => {
    for (const name of ['bus', 'decker'] as const) {
      const box = boxOf(buildGeometry(name));
      const glow = GLOW[name]!;
      expect(glow.windows.length).toBeGreaterThanOrEqual(2);
      const sides = new Set<number>([Math.sign(glow.windows[0]!.x)]);
      for (const w of glow.windows) {
        sides.add(Math.sign(w.x));
        expect(Math.abs(w.x)).toBeGreaterThan(1.2);
        expect(Math.abs(w.x)).toBeLessThan(box.maxX + 0.05);
        expect(w.z1 - w.z0).toBeGreaterThan(6);
        expect(w.y1).toBeLessThan(box.height);
        expect(w.y0).toBeGreaterThan(1);
      }
      expect(sides.size).toBe(2);
      expect(glow.board.z).toBeGreaterThan(5);
      expect(glow.board.z).toBeLessThan(box.maxZ + 0.1);
      expect(glow.board.y).toBeLessThan(box.height);
      expect(glow.board.w).toBeGreaterThan(0.8);
    }
  });

  it('shows its wheels below the body, near its flanks', () => {
    for (const name of ['bus', 'decker', 'taxi'] as const) {
      const g = buildGeometry(name);
      const p = g.getAttribute('position');
      const half = MODEL_SIZE[name].width / 2;
      let outside = false;
      for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) > half - 0.25 && p.getY(i) < 0.3) outside = true;
      expect(outside, `${name} has no wheel below the body's flank`).toBe(true);
    }
  });
});

describe('the private cars', () => {
  it.each(['hatchback', 'sedan', 'suv'] as const)('%s: is white where the instance paint goes, with dark glass', (name) => {
    const g = buildGeometry(name);
    const points = vertices(g);
    const white = points.filter((p) => p.rgb.every((c) => c > 235));
    expect(white.length).toBeGreaterThan(100);
    const glass = points.filter((p) => p.rgb[2] > p.rgb[0] + 5 && p.rgb[0] < 100);
    expect(glass.length).toBeGreaterThan(20);
    for (const p of glass) expect(p.rgb[0] + p.rgb[1] + p.rgb[2]).toBeLessThan(260);
    // Black-on-white plates at both ends.
    const plates = white.filter((p) => Math.abs(p.z) > boxOf(g).length / 2 - 0.2 && p.y < 0.7);
    expect(plates.length).toBeGreaterThan(0);
  });
});

describe('the lights', () => {
  it('puts every light on the body, front and back, with faces in the light colours', () => {
    for (const name of names) {
      const g = buildGeometry(name);
      const box = boxOf(g);
      const { head, tail, size } = LIGHTS[name];
      for (const [x, y, z] of [head, tail]) {
        expect(Math.abs(x)).toBeLessThan(box.width / 2);
        expect(y).toBeGreaterThan(0.3);
        expect(y).toBeLessThan(box.height);
        expect(Math.abs(z)).toBeLessThanOrEqual(Math.max(box.maxZ, -box.minZ) + 0.05);
      }
      expect(head[2]).toBeGreaterThan(0);
      expect(tail[2]).toBeLessThan(0);
      expect(size[0]).toBeGreaterThan(0.2);
      expect(size[1]).toBeGreaterThan(0.1);
      // Red faces at the tail, pale ones at the nose, painted into the geometry.
      const points = vertices(g);
      const nearTail = points.filter((p) => p.z < box.minZ + 0.12 && isRed(p.rgb));
      expect(nearTail.length, `${name} has no red tail lamp face`).toBeGreaterThan(0);
      const pale = points.filter((p) => p.z > box.maxZ - 0.14 && p.rgb[0] > 200 && p.rgb[1] > 190 && p.rgb[2] > 150);
      expect(pale.length, `${name} has no pale head lamp face`).toBeGreaterThan(0);
    }
  });

  it('draws the far models at the same light positions as the near ones', () => {
    for (const name of names) {
      const near = boxOf(buildGeometry(name));
      const far = boxOf(buildFarGeometry(name));
      const { head, tail } = LIGHTS[name];
      expect(Math.abs(head[2] - near.maxZ)).toBeLessThan(0.2);
      expect(Math.abs(tail[2] - near.minZ)).toBeLessThan(0.2);
      expect(Math.abs(head[2] - far.maxZ)).toBeLessThan(0.2);
      expect(Math.abs(tail[2] - far.minZ)).toBeLessThan(0.2);
    }
    expect(FAR_LOD).toBeGreaterThanOrEqual(50);
  });
});

describe('which model and colour a vehicle gets', () => {
  it('maps taxis and buses to theirs', () => {
    expect(lookOf('taxi', 5, 9).model).toBe('taxi');
    expect(lookOf('bus', 2, 4).model).toBe('bus');
  });
  it('gives one bus in four the double-decker, and every car shape in every paint', () => {
    const models = new Set<ModelName>();
    for (let variant = 0; variant < 10; variant++) models.add(lookOf('bus', variant, 4).model);
    expect(models).toEqual(new Set(['bus', 'decker']));
    expect(lookOf('bus', 3, 4).model).toBe('decker');
    expect(lookOf('bus', 7, 4).model).toBe('decker');
    const pairs = new Set<string>();
    for (let id = 0; id < 3; id++)
      for (let variant = 0; variant < PALETTE.length; variant++) pairs.add(`${lookOf('car', variant, id).model}/${lookOf('car', variant, id).colour}`);
    expect(new Set([...pairs].map((p) => p.split('/')[0]))).toEqual(new Set(['hatchback', 'sedan', 'suv']));
    expect(pairs.size).toBe(3 * PALETTE.length);
    for (const p of pairs) expect(PALETTE).toContain(p.split('/')[1]);
    expect(lookOf('car', 3, 7)).toEqual(lookOf('car', 3, 7));
    expect(lookOf('car', 3, 7).model).toBe(lookOf('car', 3, 1).model);
    // Mumbai's mix: the whites and silvers dominate.
    expect(PALETTE.filter((c) => new Color(c).r + new Color(c).g + new Color(c).b > 1.5).length).toBeGreaterThanOrEqual(4);
  });
});
