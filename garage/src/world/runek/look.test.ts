// The sea's look (M3 SF2fix), item by item, guarded where the code is a shader string and measured where it is arithmetic:
//  - the glitter's lattice is the light's own, so a sparkle cell belongs to a place in the world and not to the eye that
//    looks at it (SF2fix: it used to be built on the pixel-to-eye direction, so the glitter swam as the camera moved);
//  - the sparkles are the moon's (or the sun's) path alone — a narrow cone under the light's azimuth, and no floor under
//    the sparkle term — while the broad reflection stays;
//  - the silt at the stones and the light through a crest are sunlight, so the night preset has neither (its key light is
//    the moon): `sunlightOf` is 1 at golden hour and by day, and 0 at night.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { presetFor, sunlightOf } from '../sky/presets';

const OCEAN = readFileSync(new URL('./Ocean.tsx', import.meta.url), 'utf8');
const DRIVE_WORLD = readFileSync(new URL('../DriveWorld.tsx', import.meta.url), 'utf8');

const deg = (radians: number) => (radians * 180) / Math.PI;

/** The sparkle lattice's coordinate at world `q`, built on the basis `along` — the shader's own two terms (2.2 cells per
 *  metre along the basis, 12 across it), with the clock's drift left out (it is the same at both camera positions). */
const cell = (q: readonly [number, number], along: readonly [number, number]) => {
  const across = [-along[1]!, along[0]!];
  return [2.2 * (q[0] * along[0] + q[1] * along[1]), 12 * (q[0] * across[0] + q[1] * across[1])];
};

const normalise = (v: readonly [number, number]): [number, number] => {
  const length = Math.hypot(v[0], v[1]);
  return [v[0] / length, v[1] / length];
};

describe('the glitter’s lattice does not swim with the camera (SF2fix)', () => {
  // A point of water 15 m from the car at the start, and the camera 10 cm to one side of it.
  const q: [number, number] = [245, 441];
  const CAMERAS: [number, number][] = [
    [258.577, 446.598],
    [258.677, 446.598],
  ];
  // The light's azimuth: the night preset's moon, as the sea's own uSunDir carries it (the xz part).
  const LIGHT = normalise([presetFor('night', undefined, 'desktop').lightDirection[0], presetFor('night', undefined, 'desktop').lightDirection[2]]);

  it('keeps a fixed world point in the same cell when the camera moves 10 cm', () => {
    const [a, b] = CAMERAS.map((camera) => cell(q, LIGHT));
    // Not "under a tenth of a cell": not at all. The coordinate is a function of the place in the world and the light.
    expect(Math.abs(a[0]! - b[0]!)).toBeLessThan(0.01);
    expect(Math.abs(a[1]! - b[1]!)).toBeLessThan(0.01);
    // The shader builds it from the light's azimuth, and the sparkle term does not read the viewer for it.
    expect(OCEAN).toContain('vec2 sptAlong = lightFlat2;');
    expect(OCEAN).toContain('vec2 spt = vec2(dot(vWorldPos.xz, sptAlong) * 2.2, dot(vWorldPos.xz, sptAcross) * 12.0)');
    expect(OCEAN).toContain('vec2 sptAcross = vec2(-lightFlat2.y, lightFlat2.x);');
  });

  it('is what the eye-based basis it replaced could not do: that one moved several cells in 10 cm', () => {
    // The old basis: the pixel-to-eye direction, which the camera's own movement swings. Same point, same two cameras.
    const [a, b] = CAMERAS.map((camera) => cell(q, normalise([camera[0] - q[0], camera[1] - q[1]])));
    const moved = Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
    expect(moved).toBeGreaterThan(1);
    // …and the shader no longer has it: the stretched noise is not projected onto the viewer's direction.
    expect(OCEAN).not.toContain('vec2 spt = vec2(dot(vWorldPos.xz, viewerFlat) * 2.2');
  });
});

describe('the moon’s path, not glitter everywhere (SF2fix)', () => {
  it('narrows the sparkles’ cone under the light’s azimuth from 4 to 32', () => {
    const power = Number(OCEAN.match(/float path = pow\(max\(-dot\(lightFlat2, viewerFlat\), 0\.0\), ([0-9.]+)\);/)?.[1]);
    expect(power).toBe(32);
    expect(power).toBeGreaterThanOrEqual(24);
    expect(power).toBeLessThanOrEqual(40);
    // The cone's own half-width, where the mask is worth half: 12° instead of the 33° a fourth power gave.
    const half = (n: number) => deg(Math.acos(Math.pow(0.5, 1 / n)));
    expect(half(32)).toBeLessThan(15);
    expect(half(4)).toBeGreaterThan(30);
    // The brightness at ±10° of the light's azimuth, which is what the "outside ±10°" measurement reads: 0.61 of the path's
    // own value, against 0.94 before — so the fall the fix is for is a mask that is actually a mask.
    expect(Math.pow(Math.cos((10 * Math.PI) / 180), 32)).toBeLessThan(0.65);
    expect(Math.pow(Math.cos((10 * Math.PI) / 180), 4)).toBeGreaterThan(0.9);
  });

  it('takes the 20 % floor out from under the sparkles and keeps the broad reflection', () => {
    // No floor over the sparkle term: it is the path's own light, or it is not there.
    expect(OCEAN).not.toContain('sheen * (0.2 + 0.8 * path)');
    expect(OCEAN).toContain('sheen * path * sparkle');
    // The broad reflected lobe and the glint itself keep their own floor, so away from the path the water still catches
    // the sky rather than going black.
    expect(OCEAN).toContain('glint * uGlintStrength * (0.4 + 0.8 * path)');
  });
});

describe('the silt at the stones is sunlight (SF2fix)', () => {
  it('is worth all of it at golden hour and by day, and none at night', () => {
    expect(sunlightOf(presetFor('golden', undefined, 'desktop'))).toBe(1);
    expect(sunlightOf(presetFor('day', undefined, 'desktop'))).toBe(1);
    expect(sunlightOf(presetFor('night', undefined, 'desktop'))).toBe(0);
    // Live's dusk fades between: dark 0.6 is still all sun, 0.95 and over is none, and it is monotone down.
    const at = (dark: number) => sunlightOf({ dark });
    expect(at(0)).toBe(1);
    expect(at(0.6)).toBe(1);
    expect(at(0.775)).toBeCloseTo(0.5, 2);
    expect(at(0.95)).toBe(0);
    expect(at(1)).toBe(0);
  });

  it('scales the murk, the crest’s lift and most of the crest’s brightening by it, in the shader the sea is drawn with', () => {
    // The scene gives the sea the sun's share of the light (DriveWorld's Sea), from the preset's own darkness.
    expect(DRIVE_WORLD).toContain('const sunlight = sunlightOf(preset);');
    expect(DRIVE_WORLD).toContain('sunlight={sunlight}');
    // At night the murk is not mixed in at all: the band keeps the water's own dark slate.
    expect(OCEAN).toContain('col = mix(col, uNearShoreColor, murk * uNearShore * uSunlight);');
    // The light through a crest, and most of the crest's brightening, are the sun's too.
    expect(OCEAN).toContain('low * 0.5 * uSunlight)');
    expect(OCEAN).toContain('pow(max(m - 0.6, 0.0), 2.0) * 0.35 * mix(0.3, 1.0, uSunlight)');
  });
});
