import { describe, expect, it } from 'vitest';
import { buildGeometry, BUS_GLOW, LIGHTS, lookOf, MODELS, PALETTE, TRIANGLE_LIMIT, type ModelName } from './models';

const names = Object.keys(MODELS) as ModelName[];

describe('the procedural vehicle models', () => {
  it('has a taxi, a bus and three private cars', () => {
    expect(names.sort()).toEqual(['bus', 'hatchback', 'sedan', 'suv', 'taxi']);
  });

  it.each(names)('%s: stays inside its triangle limit, with finite vertices, normals and colours', (name) => {
    const g = buildGeometry(name);
    const triangles = g.getAttribute('position').count / 3;
    expect(triangles).toBeGreaterThan(20);
    expect(triangles).toBeLessThanOrEqual(TRIANGLE_LIMIT[name]);
    for (const attribute of ['position', 'normal', 'color']) {
      for (const value of g.getAttribute(attribute).array) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('has the proportions of its kind: the taxi a Padmini (3.7 m), the bus 11.5 m, the cars 3.8 to 4.6 m', () => {
    const size = (name: ModelName) => {
      const g = buildGeometry(name);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      return {
        length: max.z - min.z,
        width: max.x - min.x,
        height: max.y,
        floor: min.y,
      };
    };
    expect(size('taxi').length).toBeGreaterThan(3.5);
    expect(size('taxi').length).toBeLessThan(3.95);
    expect(size('bus').length).toBeGreaterThan(11);
    expect(size('bus').length).toBeLessThan(12);
    expect(size('bus').height).toBeGreaterThan(2.8);
    for (const name of ['hatchback', 'sedan', 'suv'] as const) {
      expect(size(name).length).toBeGreaterThan(3.8);
      expect(size(name).length).toBeLessThan(4.6);
    }
    for (const name of names) expect(Math.abs(size(name).floor)).toBeLessThan(0.01);
  });

  it('puts every light on the body, front and back', () => {
    for (const name of names) {
      const g = buildGeometry(name);
      g.computeBoundingBox();
      const { max, min } = g.boundingBox!;
      const { head, tail } = LIGHTS[name];
      for (const [x, y, z] of [head, tail]) {
        expect(Math.abs(x)).toBeLessThan(max.x);
        expect(y).toBeGreaterThan(0.2);
        expect(y).toBeLessThan(max.y);
        expect(Math.abs(z)).toBeLessThanOrEqual(Math.max(max.z, -min.z) + 0.05);
      }
      expect(head[2]).toBeGreaterThan(0);
      expect(tail[2]).toBeLessThan(0);
    }
  });
});

describe('the BEST bus', () => {
  it('has window pillars within about 100 more triangles than the plain box (264)', () => {
    const triangles = buildGeometry('bus').getAttribute('position').count / 3;
    expect(triangles).toBeGreaterThanOrEqual(264 + 48);
    expect(triangles).toBeLessThanOrEqual(264 + 100);
  });
  it('has lit window strips on both sides and amber destination boards at the front and rear, on the body', () => {
    const g = buildGeometry('bus');
    g.computeBoundingBox();
    const { max } = g.boundingBox!;
    expect(BUS_GLOW.windowX).toBeGreaterThan(1.2);
    expect(BUS_GLOW.windowX).toBeLessThan(max.x + 0.05);
    expect(BUS_GLOW.window.z1 - BUS_GLOW.window.z0).toBeGreaterThan(8);
    expect(BUS_GLOW.window.y1).toBeLessThan(max.y);
    expect(BUS_GLOW.boardZ).toBeGreaterThan(5.5);
    expect(BUS_GLOW.boardZ).toBeLessThan(max.z + 0.1);
    expect(BUS_GLOW.board.y).toBeLessThan(max.y);
    expect(BUS_GLOW.board.w).toBeGreaterThan(0.8);
  });
  it('shows its wheels: they stand out of the body, on the road', () => {
    const g = buildGeometry('bus');
    // Some vertex outside the body's side (x > 1.3) near the ground.
    const p = g.getAttribute('position');
    let outside = false;
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) > 1.31 && p.getY(i) < 0.3) outside = true;
    expect(outside).toBe(true);
  });
});

describe('which model and colour a vehicle gets', () => {
  it('maps taxis and buses to theirs', () => {
    expect(lookOf('taxi', 5, 9).model).toBe('taxi');
    expect(lookOf('bus', 2, 4).model).toBe('bus');
  });
  it("takes a private car's shape from its id and its paint from its variant, so every pairing occurs", () => {
    const pairs = new Set<string>();
    for (let id = 0; id < 3; id++)
      for (let variant = 0; variant < 8; variant++) pairs.add(`${lookOf('car', variant, id).model}/${lookOf('car', variant, id).colour}`);
    expect(new Set([...pairs].map((p) => p.split('/')[0]))).toEqual(new Set(['hatchback', 'sedan', 'suv']));
    expect(pairs.size).toBe(18);
    for (const p of pairs) expect(PALETTE).toContain(p.split('/')[1]);
    expect(lookOf('car', 3, 7)).toEqual(lookOf('car', 3, 7));
    expect(lookOf('car', 3, 7).model).toBe(lookOf('car', 3, 1).model);
  });
});
