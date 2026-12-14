import { describe, expect, it } from 'vitest';
import { AREA_VERSION, checkAreaVersion, decodeCollision, encodeCollision, forward, lampAt, LAMPS, ROAD_CLASSES, roadInfoOf, ROAD_INFO, tileName } from './format';

// Two triangles of ground, one of kerb, none of wall; x y z per vertex.
const ground = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, -1, 10.5, 0, 3.25, 11, 0, 3, 10, 0, 2.75]);
const kerbs = new Float32Array([-128.125, 0.15, 64, -127, 0.15, 64, -127.5, 0, 64]);
const walls = new Float32Array([]);

describe('collision files', () => {
  it('round-trip through encode and decode', () => {
    const decoded = decodeCollision(encodeCollision({ ground, kerbs, walls }));
    expect(decoded.ground).toEqual(ground);
    expect(decoded.kerbs).toEqual(kerbs);
    expect(decoded.walls).toEqual(walls);
  });

  it('decode as views on the file’s own bytes, not copies', () => {
    const buffer = encodeCollision({ ground, kerbs, walls });
    const decoded = decodeCollision(buffer);
    expect(decoded.ground.buffer).toBe(buffer);
    expect(decoded.kerbs.buffer).toBe(buffer);
  });

  it('start with COL1 and the three triangle counts, then the float32 lists', () => {
    const buffer = encodeCollision({ ground, kerbs, walls });
    const view = new DataView(buffer);
    expect(new TextDecoder().decode(new Uint8Array(buffer, 0, 4))).toBe('COL1');
    expect([view.getUint32(4, true), view.getUint32(8, true), view.getUint32(12, true)]).toEqual([2, 1, 0]);
    expect(buffer.byteLength).toBe(16 + 4 * 9 * 3);
    expect(view.getFloat32(16 + 4 * 9, true)).toBe(10.5);
    expect(view.getFloat32(16 + 4 * 18, true)).toBe(-128.125);
  });

  it('refuse a file that is not one, or is cut short', () => {
    const buffer = encodeCollision({ ground, kerbs, walls });
    const wrong = buffer.slice(0);
    new Uint8Array(wrong)[3] = 0x32; // COL2
    expect(() => decodeCollision(wrong)).toThrow(/COL1/);
    expect(() => decodeCollision(buffer.slice(0, buffer.byteLength - 4))).toThrow(/3 triangles/);
    expect(() => decodeCollision(buffer.slice(0, 10))).toThrow(/COL1/);
  });

  it('name the file they refuse, so a failed load says which tile', () => {
    const buffer = encodeCollision({ ground, kerbs, walls });
    expect(() => decodeCollision(new ArrayBuffer(8), '3_4.col')).toThrow(/^3_4\.col: .*COL1/);
    expect(() => decodeCollision(buffer.slice(0, buffer.byteLength - 4), '3_4.col')).toThrow(/^3_4\.col: .*3 triangles/);
  });

  it('refuse a list that is not whole triangles', () => {
    expect(() => encodeCollision({ ground: new Float32Array(8), kerbs, walls })).toThrow(/ground/);
  });
});

describe('tiles and headings', () => {
  it('name a tile by its column and row', () => {
    expect(tileName(3, -2)).toBe('3_-2');
  });

  it('face north at heading 0 and west at a quarter turn', () => {
    const [x0, z0] = forward(0);
    expect([x0, z0 + 1].map((v) => Math.abs(v) < 1e-12)).toEqual([true, true]);
    const [x1, z1] = forward(Math.PI / 2);
    expect([x1 + 1, z1].map((v) => Math.abs(v) < 1e-12)).toEqual([true, true]);
  });
});

describe('road info and lamps', () => {
  const file = { roadInfo: [1, 3, 0, 1, 41, 0, 2, 1, 3, 25], lamps: [1.5, -2.25, 0.75, 0, 10, 20, -1, 2] };

  it('reads one road of the parallel road info', () => {
    expect(roadInfoOf(file, 0)).toEqual({ dir: 1, lanesForward: 3, lanesBackward: 0, cls: 1, halfWidth: 41 });
    expect(roadInfoOf(file, 1)).toEqual({ dir: 0, lanesForward: 2, lanesBackward: 1, cls: 3, halfWidth: 25 });
    expect(ROAD_INFO).toBe(5);
  });

  it('reads one lamp', () => {
    expect(lampAt(file, 0)).toEqual({ x: 1.5, z: -2.25, yaw: 0.75, kind: 0 });
    expect(lampAt(file, 1)).toEqual({ x: 10, z: 20, yaw: -1, kind: 2 });
    expect(LAMPS).toBe(4);
  });

  it('names the road classes in index order', () => {
    expect(ROAD_CLASSES).toEqual(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'living_street', 'unclassified', 'link']);
  });
});

describe('the area file’s version', () => {
  it('is asked for by version, so a browser’s cached older file is never paired with this code', () => {
    expect(AREA_VERSION).toBe(3);
  });

  it('is checked: another version is an error that says what to do', () => {
    expect(() => checkAreaVersion({ version: 3 })).not.toThrow();
    expect(() => checkAreaVersion({ version: 1 })).toThrow(/area\.json.*version 1.*3/);
    expect(() => checkAreaVersion({})).toThrow(/area\.json/);
  });
});
