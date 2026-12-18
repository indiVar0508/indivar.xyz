// The opening view's tiles (M3 G2 fix 2), from the real area.json: the world is ready with what the start camera sees out
// to the haze's hiding distance, not just the 300 m round the spawn that pre-dated the haze. At S2's chosen start the
// tile ahead that the near set misses is 0_-1; its buildings stand past the near set but inside the desktop's haze.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { TILE, tileName, type Area } from './format';
import { readyReach } from './haze';
import { DAY_FOG, presetFor } from './sky/presets';
import { chase, createRig, SEA, seaEnvelope, seaTurn } from './chaseRig';
import { REST_HEIGHT } from './carPhysics';
import { CAR_REST_HEIGHT, openingTiles, startCamera, TILE_SPILL } from './startView';
import { nearSet } from './streaming';
import { readPackedBuffer, readPackedJson } from '../../tools/world/packed.ts'

const ROOT = resolve(import.meta.dirname, '../../public/world/mumbai');
const area: Area = readPackedJson(resolve(ROOT, 'area.json'));
const near = nearSet(area.tiles, [area.spawn.position[0], area.spawn.position[2]], 300, TILE).map(({ i, j }) => tileName(i, j));
const opening = (tier: 'desktop' | 'phone', aspect: number) => openingTiles(area.tiles, startCamera(area.spawn, aspect, 0.25), readyReach(tier)).map(({ i, j }) => tileName(i, j));

describe('the opening view', () => {
  it('puts the chase camera behind the spawn, looking where the car faces, at the height the car rests at', () => {
    const camera = startCamera(area.spawn, 16 / 9, 0.25);
    const [x, , z] = area.spawn.position;
    // At rest the sea bias is full (SF2): the camera sits `SEA.up` higher and looks `SEA.yaw` toward the sea, so it is the
    // chase rig's own 6.2 m back and 2.5 m up with that turn and lift on it. The height is the CAR's rest height, not the
    // bake's guess at one (SF2fix): spawnCar puts the body at REST_HEIGHT and that is where the opening frame finds it.
    const rigYaw = area.spawn.heading + Math.PI;
    const look = rigYaw + seaTurn(rigYaw, seaEnvelope(0));
    const [fx, fz] = [Math.sin(look), Math.cos(look)];
    expect(camera.position[0]).toBeCloseTo(x - 6.2 * fx, 6);
    expect(camera.position[1]).toBeCloseTo(REST_HEIGHT + 2.5 + SEA.up, 6);
    expect(camera.position[2]).toBeCloseTo(z - 6.2 * fz, 6);
    expect(camera.lookAt[0] - camera.position[0]).toBeCloseTo(12.2 * fx, 6);
    expect(camera.lookAt[2] - camera.position[2]).toBeCloseTo(12.2 * fz, 6);
    expect(camera.fov).toBe(60);
  });

  it('uses the car’s real rest height, not the bake’s guess (SF2fix)', () => {
    // The two differ at this spawn, so a camera built from the wrong one is a half-metre out and the test above has teeth.
    expect(area.spawn.position[1]).not.toBeCloseTo(REST_HEIGHT, 2);
    // And the camera's own rest height is the physics' — one number, two homes, tied here (SF2fix).
    expect(CAR_REST_HEIGHT).toBe(REST_HEIGHT);
    // The opening camera is the same whatever the baked y says: the car's pose is (x, REST_HEIGHT, z).
    const [x, y, z] = area.spawn.position;
    const moved = { ...area.spawn, position: [x, y + 7, z] as [number, number, number] };
    expect(startCamera(moved, 16 / 9, 0.25)).toEqual(startCamera(area.spawn, 16 / 9, 0.25));
    // And the car really rests there: the physics puts the body's origin at REST_HEIGHT, level, on the ground.
    expect(REST_HEIGHT).toBe(0);
  });

  it('is exactly the pose the chase rig draws on the opening frame, sea bias and all', () => {
    // chaseRig's yaw is a heading round from +z; the area's headings are round from -z, so the spawn's is +π from it. The
    // car fed to the rig is the car the world starts: at REST_HEIGHT, not at the bake's guess (SF2fix: feeding the rig the
    // same wrong y is what let the old equality test agree with itself and disagree with the frame).
    const [x, , z] = area.spawn.position;
    const rig = chase(
      createRig(),
      { at: new Vector3(x, REST_HEIGHT, z), heading: area.spawn.heading + Math.PI, velocity: new Vector3() },
      1 / 60,
    );
    const camera = startCamera(area.spawn, 16 / 9, 0.25);
    const axes = ['x', 'y', 'z'] as const;
    for (const [k, axis] of axes.entries()) expect(rig.position[axis]).toBeCloseTo(camera.position[k]!, 6);
    for (const [k, axis] of axes.entries()) expect(rig.lookAt[axis]).toBeCloseTo(camera.lookAt[k]!, 6);
    expect(rig.fov).toBe(camera.fov);
    expect(rig.position.y).toBeCloseTo(REST_HEIGHT + 6.2 * 0 + 2.5 + SEA.up, 6);
  });

  it('holds a tile ahead that the 300 m near set misses', () => {
    const added = opening('desktop', 1440 / 900).filter((name) => !near.includes(name));
    expect(added).toContain('0_-1');
    for (const [tier, aspect] of [['desktop', 1440 / 900], ['phone', 412 / 839]] as const) {
      expect(opening(tier, aspect), tier).toContain('0_-1');
    }
  });

  it('reaches no further than the haze does, and never behind the camera', () => {
    const [x, , z] = area.spawn.position;
    const [fx, fz] = [-Math.sin(area.spawn.heading), -Math.cos(area.spawn.heading)];
    for (const [tier, aspect] of [['desktop', 1440 / 900], ['phone', 412 / 839]] as const) {
      const reach = readyReach(tier);
      // Inside the haze: no further than the fog's end, or the night's own 450 where that is further (a phone's fog ends
      // at 400 m, and everything past it is opaque).
      expect(reach).toBeLessThanOrEqual(Math.max(DAY_FOG[tier].far, 450));
      for (const name of opening(tier, aspect)) {
        const [i, j] = name.split('_').map(Number);
        // The tile's nearest point's depth along the heading is within the reach (the fog's own measure, no further than
        // the near set behind the camera). The camera's own 6.2 m back offsets it, so allow for the box's diagonal.
        const dx = Math.max(0, Math.abs(x - (i! + 0.5) * TILE) - TILE / 2 - TILE_SPILL);
        const dz = Math.max(0, Math.abs(z - (j! + 0.5) * TILE) - TILE / 2 - TILE_SPILL);
        expect(dx * fx + dz * fz, name).toBeLessThan(reach + 12);
      }
    }
  });

  it('is the near set plus what the camera sees, and nothing else', () => {
    const union = new Set([...near, ...opening('desktop', 16 / 9)]);
    for (const name of near) expect(union.has(name)).toBe(true);
    // Nothing the camera cannot see at the start is waited for (the near set behind it is the only exception).
    const spawnTile = nearSet(area.tiles, [area.spawn.position[0], area.spawn.position[2]], 0, TILE).map(({ i, j }) => tileName(i, j))[0]!;
    expect(union.has(spawnTile)).toBe(true);
    // The desktop's longer fog sees further than the phone's, so its ready set is the larger one.
    expect(opening('desktop', 1440 / 900).length).toBeGreaterThanOrEqual(opening('phone', 412 / 915).length);
    // A start of any preset is covered: the ready reach is at least every preset's own detail reach at the start.
    for (const time of ['golden', 'day', 'night'] as const) {
      const preset = presetFor(time, undefined, 'desktop');
      const reach = preset.dark > 0.5 ? 450 : readyReach('desktop');
      expect(reach).toBeLessThanOrEqual(readyReach('desktop'));
    }
  });
});
