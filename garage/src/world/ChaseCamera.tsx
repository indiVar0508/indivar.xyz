// The drive world's camera (spec 2026-11-28 §4): a chase camera behind and above the car, or a bumper camera on its
// nose. Runek's <World> gives the canvas R3F's default camera (at [6, 4, 6], a 60° perspective one) and no controls,
// and nothing else in the drive world moves it, so this moves that camera each frame rather than making one of its own.
// The maths is in chaseRig.ts: this reads the car (its model for the pose, its body for the velocity) and applies it.

import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, type RefObject } from 'react';
import { PerspectiveCamera, Quaternion, Vector3, type Camera } from 'three';
import type { CarHandle } from './Car';
import { bump, bumper, chase, createBumper, createRig, headingOf, placedFor } from './chaseRig';

export type CameraMode = 'chase' | 'bumper';

/** Whether the screen's pointer is coarse (a finger): the one thing that makes a tall canvas a phone rather than a window. */
export const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)').matches : false;

const AT = new Vector3();
const TURN = new Quaternion(); // the car's world turn, written over each frame
const VELOCITY = new Vector3();
/** The car's speed last frame (m/s), for the impact the camera feels this one. */
const SPEED = { last: 0, known: false };

/** The field of view, and the projection with it — only when it has changed, since the chase camera widens it every frame
 *  by a little and a projection matrix built each frame is a matrix thrown away each frame. */
function setFov(camera: Camera, fov: number): void {
  if (!(camera instanceof PerspectiveCamera) || Math.abs(camera.fov - fov) < 1e-4) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

/** Moves the world's camera after `target`'s car (Car's handle) each frame, once the car has stepped and moved. */
export function ChaseCamera({ target, mode }: { target: RefObject<CarHandle | null>; mode: CameraMode }) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  // A phone held upright gets the further, higher chase camera (C1 fix 10); the bumper camera is the same on either shape.
  const place = placedFor(size.width / Math.max(1, size.height), coarse);
  const rig = useMemo(createRig, []);
  const nose = useMemo(createBumper, []);
  useFrame((_, dt) => {
    const car = target.current;
    if (!car) return;
    car.object.getWorldPosition(AT);
    car.object.getWorldQuaternion(TURN);
    if (mode === 'bumper') {
      bumper(nose, { at: AT, turn: TURN });
      camera.position.copy(nose.position);
      camera.quaternion.copy(nose.turn);
      setFov(camera, nose.fov);
    } else {
      const velocity = car.body.linvel();
      const vx = velocity.x;
      const vz = velocity.z;
      const speed = Math.hypot(vx, vz);
      // An impact: the car lost speed between frames. A jump (a reset) is not one, and neither is the first frame.
      if (SPEED.known) bump(rig, SPEED.last - speed);
      SPEED.last = speed;
      SPEED.known = true;
      chase(rig, { at: AT, heading: headingOf(TURN, rig.yaw), velocity: VELOCITY.set(vx, 0, vz) }, dt, place);
      // The rig's pose, then the road's own shake (a few millimetres at speed) in the camera's frame: right and up.
      const yaw = rig.yaw;
      camera.position.set(rig.position.x + rig.shake[0] * Math.cos(yaw), rig.position.y + rig.shake[1], rig.position.z - rig.shake[0] * Math.sin(yaw));
      camera.lookAt(rig.lookAt);
      setFov(camera, rig.fov);
    }
  });
  return null;
}
