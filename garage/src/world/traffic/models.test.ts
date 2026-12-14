import { describe, expect, it } from 'vitest';
import { buildGeometry, LIGHTS, lookOf, MODELS, PALETTE, TRIANGLE_LIMIT, type ModelName } from './models';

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

describe('which model and colour a vehicle gets', () => {
  it('maps taxis and buses to theirs', () => {
    expect(lookOf('taxi', 5).model).toBe('taxi');
    expect(lookOf('bus', 2).model).toBe('bus');
  });
  it('picks a car shape and a muted colour from the variant, using all three shapes and several colours', () => {
    const looks = Array.from({ length: 8 }, (_, variant) => lookOf('car', variant));
    expect(new Set(looks.map((l) => l.model))).toEqual(new Set(['hatchback', 'sedan', 'suv']));
    expect(new Set(looks.map((l) => l.colour)).size).toBeGreaterThanOrEqual(5);
    for (const l of looks) expect(PALETTE).toContain(l.colour);
    expect(lookOf('car', 3)).toEqual(lookOf('car', 3));
  });
});
