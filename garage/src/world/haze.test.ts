// What the haze hides (M3 G2): the distances the fog sets for what the world stops drawing, the measure they are in, the
// policy the target preset asks for, and the hysteresis that keeps a threshold from chattering.
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  awayAt,
  boundsDistance,
  boundsDepth,
  boundsOf,
  depthAt,
  frameView,
  detailPolicy,
  fogDetail,
  fogTierFor,
  nightDetail,
  NIGHT_DETAIL_RANGE,
  OCEAN_SIZE,
  readyReach,
  sphereDepth,
  type DetailPolicy,
} from './haze';
import { DAY_FOG, fogLimit, fogOpacity, presetFor, type FogTier } from './sky/presets';

/** A camera at (10, 6, 0) looking due north (−z), level, refreshed into the shared view. */
const lookingNorth = () => {
  const camera = new PerspectiveCamera(60, 1, 0.25, 1000);
  camera.position.set(10, 6, 0);
  camera.lookAt(10, 5, -100);
  camera.updateMatrixWorld();
  return frameView(camera);
};

/** A mesh of `size` centred at (x, y, z), its world box taken as the world takes it. */
const boxAt = (x: number, y: number, z: number, size: [number, number, number]) => {
  const mesh = new Mesh(new BoxGeometry(...size), new MeshBasicMaterial());
  mesh.position.set(x, y, z);
  mesh.updateMatrixWorld(true);
  return boundsOf(mesh);
};

/** A box's eight world corners. */
const cornersOf = (bounds: ReturnType<typeof boxAt>): [number, number, number][] =>
  [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) => [-1, 1].map((sz) => [bounds.centre.x + sx * bounds.half.x, bounds.centre.y + sy * bounds.half.y, bounds.centre.z + sz * bounds.half.z] as [number, number, number])));

/** The policy a preset asks for, as DriveWorld asks for it: the preset's own darkness, fog and tier. */
const presetDetail = (time: 'golden' | 'day' | 'night' | 'live', tier: FogTier, now?: Date): DetailPolicy => detailPolicy(presetFor(time, now, tier).dark, presetFor(time, now, tier).fog, DAY_FOG[tier]);

describe('the cutoffs the fog sets (G2)', () => {
  it('shows at the preset’s own 80% distance and hides again only at 85%, in the fog’s own terms', () => {
    for (const fog of [DAY_FOG.desktop, DAY_FOG.phone, { near: 100, far: 650 }]) {
      const policy = fogDetail(fog);
      expect(policy.measure).toBe('depth');
      expect(policy.show).toBeCloseTo(fogLimit(fog, 0.8), 6);
      expect(policy.hide).toBeCloseTo(fogLimit(fog, 0.85), 6);
      expect(fogOpacity(fog, policy.show)).toBeCloseTo(0.8, 6);
      expect(fogOpacity(fog, policy.hide)).toBeCloseTo(0.85, 6);
      expect(policy.hide).toBeGreaterThan(policy.show);
    }
    // Every day preset's own fog gives its own distance, and nothing may be hidden inside it.
    for (const tier of ['desktop', 'phone'] as const) {
      for (const time of ['golden', 'day'] as const) {
        const { fog } = presetFor(time, undefined, tier);
        const policy = fogDetail(fog);
        expect(fogOpacity(fog, policy.show - 0.01), `${time} ${tier}`).toBeLessThan(0.8);
        expect(fogOpacity(fog, policy.show), `${time} ${tier}`).toBeGreaterThanOrEqual(0.8);
      }
    }
  });

  it('gives the night its own 450 m of distance, with a band of its own', () => {
    const night = nightDetail();
    expect(night.measure).toBe('distance');
    expect(night.show).toBe(NIGHT_DETAIL_RANGE);
    expect(night.hide).toBeGreaterThan(night.show);
    expect(night.hide).toBeLessThan(night.show * 1.1);
  });

  it('asks for the target preset’s policy, never a mix of one’s fog and another’s rule (G2 fix 1)', () => {
    // Golden hour and Day are the same fog and the same rule.
    expect(presetDetail('golden', 'desktop')).toEqual(fogDetail(DAY_FOG.desktop));
    expect(presetDetail('day', 'desktop')).toEqual(fogDetail(DAY_FOG.desktop));
    // Night is the plain 450 m of distance, whatever its own fog's 80% is (2,539 m: the fog hides nothing there).
    expect(presetDetail('night', 'desktop')).toEqual(nightDetail());
    expect(nightDetail().show).toBeLessThan(fogLimit({ near: 150, far: 3500 }, 0.8) / 5);
  });

  it('caps Live’s detail range at max(the day’s reach, 450 m), so dusk never draws a day rule over a night fog', () => {
    const start = new Date('2026-12-14T00:00:00+05:30').getTime();
    for (const tier of ['desktop', 'phone'] as const) {
      const day = fogDetail(DAY_FOG[tier]);
      const cap = Math.max(day.show, NIGHT_DETAIL_RANGE);
      let dusk: { dark: number; policy: DetailPolicy } | null = null;
      for (let k = 0; k < 144; k++) {
        const now = new Date(start + k * 10 * 60_000);
        const { dark, fog } = presetFor('live', now, tier);
        const policy = detailPolicy(dark, fog, DAY_FOG[tier]);
        if (dark > 0.5) expect(policy, `${tier} ${k} after dusk`).toEqual(nightDetail());
        else {
          expect(policy.measure, `${tier} ${k}`).toBe('depth');
          expect(policy.show, `${tier} ${k}`).toBeLessThanOrEqual(cap + 1e-6);
          expect(policy.show, `${tier} ${k}`).toBeCloseTo(Math.min(fogLimit(fog, 0.8), cap), 6);
          if (dark > 0.15 && (!dusk || dark > dusk.dark)) dusk = { dark, policy };
        }
      }
      // At the flip the two policies meet, because the cap is the night's own 450 (or the day's reach, where that is
      // further): the step is the day's extra reach and nothing more — 42 m on a desktop, nothing at all on a phone.
      expect(dusk, tier).not.toBeNull();
      const step = Math.abs(dusk!.policy.show - nightDetail().show);
      expect(step, tier).toBeCloseTo(Math.max(day.show - NIGHT_DETAIL_RANGE, 0), 6);
      expect(step / nightDetail().show, tier).toBeLessThan(0.1);
    }
  });

  it('measures depth along the view axis, as three’s fog does, not the distance to the camera', () => {
    const view = lookingNorth();
    const at = (x: number, y: number, z: number) => depthAt(new Vector3(x, y, z), view);
    expect(at(10, 6, -300)).toBeCloseTo(300, 1);
    // Off to the side: the distance to the camera is longer than the depth, which is what the shaders mix with.
    expect(at(100, 6, -300)).toBeCloseTo(300, 1);
    // Behind: negative, so nothing behind the car is ever called far.
    expect(at(10, 6, 40)).toBeLessThan(0);
    expect(at(10, -5, -300)).toBeGreaterThan(at(10, 6, -300));
    expect(sphereDepth(new Vector3(10, 6, -400), 20, view)).toBeCloseTo(380, 1);
  });

  it('takes a box’s nearest depth in one support function, exactly as its eight corners would', () => {
    const view = lookingNorth();
    expect(boundsDepth(boxAt(10, 6, -300, [10, 10, 10]), view)).toBeCloseTo(295, 0);
    // The nearest point of a linear function over a box is one of its corners: the support function must agree with them.
    for (const bounds of [boxAt(10, 6, -300, [10, 10, 10]), boxAt(300, 6, -300, [10, 10, 10]), boxAt(-200, 40, 100, [60, 90, 20])]) {
      const nearest = Math.min(...cornersOf(bounds).map(([x, y, z]) => depthAt(new Vector3(x, y, z), view)));
      expect(boundsDepth(bounds, view)).toBeCloseTo(nearest, 6);
    }
  });

  it('measures the night’s distance to the box’s nearest point, whose face interior the corners miss (G2 fix 4)', () => {
    const view = lookingNorth();
    // A pavement 1 km long and 20 m wide beside the camera: its nearest point is in the middle of its long face, 500 m off,
    // while its nearest corner is 707 m off — the corner method hid it 200 m too early.
    const long = boxAt(0, 0, -510, [1000, 10, 20]);
    expect(boundsDistance(long, view)).toBeCloseTo(500, 1);
    const nearestCorner = Math.min(...cornersOf(long).map(([x, y, z]) => Math.hypot(x - view.at.x, y - view.at.y, z - view.at.z)));
    // Its nearest corner is at (±500, 5, −500), the far end of the long face: 700 m, not 500.
    expect(nearestCorner).toBeCloseTo(Math.hypot(490, 1, 500), 1);
    expect(boundsDistance(long, view)).toBeLessThan(nearestCorner - 200);
    // The two measures on one box: the distance is never the shorter (the depth is a projection of it).
    expect(boundsDistance(long, view)).toBeGreaterThanOrEqual(boundsDepth(long, view));
  });

  it('does not chatter at the threshold: an oscillation of ±2 m changes the state once (G2 fix 5)', () => {
    const policy = fogDetail(DAY_FOG.desktop);
    const { show } = policy;
    let hidden = true;
    let changes = 0;
    for (let k = 0; k < 20; k++) {
      const next = awayAt(show + (k % 2 === 0 ? 2 : -2), hidden, policy);
      if (next !== hidden) changes++;
      hidden = next;
    }
    expect(changes).toBe(1);
    // Without the band (show and hide the same), the same depth would flip nearly every sample.
    let bare = true;
    let flips = 0;
    for (let k = 0; k < 20; k++) {
      const next = show + (k % 2 === 0 ? 2 : -2) > show;
      if (next !== bare) flips++;
      bare = next;
    }
    expect(flips).toBe(19);
  });

  it('reaches as far in readiness as any preset’s start can need, per tier', () => {
    // The day’s own 80% on a desktop is further than the night’s 450; on a phone it is the night’s that is further.
    expect(readyReach('desktop')).toBeCloseTo(fogLimit(DAY_FOG.desktop, 0.8), 6);
    expect(readyReach('phone')).toBe(NIGHT_DETAIL_RANGE);
    expect(readyReach('desktop')).toBeGreaterThan(readyReach('phone'));
  });

  it('reads the frame’s camera once, however many cutoffs ask for it', () => {
    const camera = new PerspectiveCamera(60, 1, 0.25, 1000);
    camera.position.set(1, 2, 3);
    camera.lookAt(1, 2, -10);
    const view = frameView(camera);
    expect(view.at.toArray()).toEqual([1, 2, 3]);
    expect(view.forward.z).toBeCloseTo(-1, 5);
    expect(view.abs.y).toBeCloseTo(0, 5);

    // The same pose is the same frame: the shared view is not even rewritten (the second caller reads it as it is).
    const at = view.at;
    const held = at.toArray();
    expect(frameView(camera)).toBe(view);
    expect(view.at).toBe(at);
    expect(at.toArray()).toEqual(held);
    // A moved camera is a new view, from that camera's own pose, at once.
    camera.position.set(4, 2, 3);
    camera.updateMatrixWorld();
    expect(frameView(camera).at.x).toBe(4);
    expect(view.at.x).toBe(4);
  });

  it('sizes the ocean’s patch past the day fog’s end, on both tiers', () => {
    for (const tier of ['desktop', 'phone'] as const) {
      for (const time of ['golden', 'day'] as const) {
        const { fog } = presetFor(time, undefined, tier);
        expect(OCEAN_SIZE[tier] / 2, `${time} ${tier}`).toBeGreaterThan(fog.far);
      }
      expect(OCEAN_SIZE[tier] / 2).toBeGreaterThan(presetFor('night', undefined, tier).fog.near);
    }
    expect(OCEAN_SIZE.desktop).toBeGreaterThan(OCEAN_SIZE.phone);
  });

  it('gives a phone the short haze when the tier is low or the pointer is coarse', () => {
    expect(fogTierFor('high', false)).toBe('desktop');
    expect(fogTierFor('low', false)).toBe('phone');
    expect(fogTierFor('high', true)).toBe('phone');
  });
});

describe('the frame\'s one cutoff pass', () => {
  it('runs every cutoff against the camera it is given, with the frame\'s dt, in one go', async () => {
    const { registerCutoff, runCutoffs } = await import('./haze');
    const camera = new PerspectiveCamera();
    const seen: [string, PerspectiveCamera, number][] = [];
    const off = [registerCutoff((c, dt) => seen.push(['a', c as PerspectiveCamera, dt])), registerCutoff((c, dt) => seen.push(['b', c as PerspectiveCamera, dt]))];
    runCutoffs(camera, 0.016);
    expect(seen).toEqual([['a', camera, 0.016], ['b', camera, 0.016]]);
    off[0]!();
    runCutoffs(camera, 0.02);
    expect(seen.slice(2)).toEqual([['b', camera, 0.02]]);
    off[1]!();
    runCutoffs(camera, 0.02);
    expect(seen).toHaveLength(3);
  });

  it('measures every cutoff from the pose the camera has when the pass runs, however early it registered', async () => {
    const { registerCutoff, runCutoffs } = await import('./haze');
    const camera = new PerspectiveCamera(60, 1, 0.25, 1000);
    const depths: number[] = [];
    const bounds = boxAt(0, 0, -500, [1, 1, 1]);
    const off = registerCutoff((c) => depths.push(boundsDepth(bounds, frameView(c))));
    camera.position.set(0, 0, 0);
    camera.lookAt(0, 0, -1);
    runCutoffs(camera, 0.016);
    camera.position.set(0, 0, -10);
    runCutoffs(camera, 0.016);
    off();
    expect(depths[0]! - depths[1]!).toBeCloseTo(10, 5);
  });
});
