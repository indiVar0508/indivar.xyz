import { CuboidCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import { resolveWorldTime, sunState, World } from '@runek/core';
import { useEffect, useRef } from 'react';
import { QA } from '../qa';
import { DrivePhysics } from './Car';
import { useWorldQa } from './qa';
import { LightRig } from './runek/LightRig';
import { Ocean } from './runek/Ocean';
import { Sky } from './runek/Sky';

export type TimeOfDay = 'night' | 'day' | 'live';

/** The settings' times of day, as runek's `<World>` takes them: a pinned clock, or Mumbai's live one. */
const CLOCKS: Record<TimeOfDay, { time?: string; timezone?: string }> = {
  night: { time: '21:00' },
  day: { time: '16:00' },
  live: { timezone: 'Asia/Kolkata' },
};

// The fog ends inside the ocean patch (400 m, following the camera), so its edge is never seen.
const FOG = { near: 40, far: 180 };
const NIGHT_SKY = '#04060e'; // Sky's own night colour
const DAY_HAZE = '#b8c4cf';
// Ocean rebuilds its material when this array changes; its default is a new one every render.
const SEA_SUN: [number, number, number] = [80, 30, 40];

/** The drive world: its own full-screen canvas inside runek's `<World>`, with Rapier physics. */
export function DriveWorld({ time }: { time: TimeOfDay; onExit: () => void }) {
  const clock = CLOCKS[time];
  const day = sunState(resolveWorldTime(clock).hours).day;
  return (
    <div className="stage">
      <World {...clock} lights={false} fog={{ color: day ? DAY_HAZE : NIGHT_SKY, ...FOG }} dpr={[1, 1.5]} preserveDrawingBuffer={QA}>
        <Sky />
        <LightRig />
        <Ocean position={[0, -0.6, 0]} sunPosition={SEA_SUN} />
        <DrivePhysics>
          <Spike />
          <WorldReady />
        </DrivePhysics>
      </World>
    </div>
  );
}

/** Mounted inside the physics, so once Rapier has loaded: tells tests (and later the garage) the world is ready. */
function WorldReady() {
  useEffect(() => {
    document.body.dataset.worldReady = 'true';
    return () => {
      delete document.body.dataset.worldReady;
    };
  }, []);
  return null;
}

/** For the spike: a 1 m box dropped onto a patch of ground. */
function Spike() {
  const box = useRef<RapierRigidBody>(null);
  useWorldQa(box);
  return (
    <>
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[20, 0.5, 20]} position={[0, -0.5, 0]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[40, 40]} />
          <meshStandardMaterial color="#3a3c40" />
        </mesh>
      </RigidBody>
      <RigidBody ref={box} position={[0, 4, 0]} colliders="cuboid">
        <mesh castShadow>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#3d7bff" />
        </mesh>
      </RigidBody>
    </>
  );
}
