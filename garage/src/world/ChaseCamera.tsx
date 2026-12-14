// The drive world's camera (spec 2026-11-28 §4): a chase camera behind and above the car, or a bumper camera on its
// nose. Runek's <World> gives the canvas R3F's default camera (at [6, 4, 6], 60° high) and no controls, and nothing
// else in the drive world moves it, so this moves that camera each frame rather than making a camera of its own.

import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, type RefObject } from 'react';
import { Quaternion, Vector3, type Camera, type Object3D } from 'three';

export type CameraMode = 'chase' | 'bumper';

/** The chase camera: how far behind and above the car it sits (m), and where it looks, in the car's heading. */
export const CHASE = { back: 5.6, up: 1.8, look: [0, 1.0, 2.0] as [number, number, number] };
/** The bumper camera, in the car's frame (x its left, y up, z forward): on the nose, just ahead of the bumper. */
export const BUMPER: [number, number, number] = [0, 0.6, 2.3];
/** How long the chase camera takes to swing round after the car's heading (a time constant, s). */
const SWING_SECONDS = 0.3;
/** A car that moved farther than this in a frame (m) was put somewhere, not driven: the camera goes with it. */
const JUMP = 15;

/** What the chase camera carries between frames: the heading it has swung round to, and where the car was. */
export type CameraFollow = { yaw: number; at: Vector3 | null };

const carAt = new Vector3();
const carTurn = new Quaternion();
const ahead = new Vector3();
const target = new Vector3();
const HALF_TURN = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);

/**
 * Places `camera` for a frame of `dt` seconds after the car: in chase, behind it by the heading it is swinging round
 * to (its position followed exactly, its heading smoothly, its roll and pitch not at all); on the bumper, fixed to
 * the nose, turning with the car in every way.
 */
export function followCar(follow: CameraFollow, mode: CameraMode, car: Object3D, dt: number, camera: Camera): void {
  car.getWorldPosition(carAt);
  car.getWorldQuaternion(carTurn);
  if (mode === 'bumper') {
    camera.position.set(...BUMPER).applyQuaternion(carTurn).add(carAt);
    camera.quaternion.copy(carTurn).multiply(HALF_TURN); // a camera looks down its -z
  } else {
    ahead.set(0, 0, 1).applyQuaternion(carTurn);
    const facing = Math.hypot(ahead.x, ahead.z) > 1e-3 ? Math.atan2(ahead.x, ahead.z) : follow.yaw;
    if (!follow.at || follow.at.distanceTo(carAt) > JUMP) follow.yaw = facing;
    else {
      const behind = Math.atan2(Math.sin(facing - follow.yaw), Math.cos(facing - follow.yaw)); // the short way round
      follow.yaw += behind * (1 - Math.exp(-dt / SWING_SECONDS));
    }
    const [sin, cos] = [Math.sin(follow.yaw), Math.cos(follow.yaw)];
    camera.position.set(carAt.x - CHASE.back * sin, carAt.y + CHASE.up, carAt.z - CHASE.back * cos);
    const [x, y, z] = CHASE.look;
    camera.lookAt(target.set(carAt.x + x * cos + z * sin, carAt.y + y, carAt.z - x * sin + z * cos));
  }
  (follow.at ??= new Vector3()).copy(carAt);
}

/** Moves the world's camera after `target`'s car (Car's handle) each frame, once the car has stepped and moved. */
export function ChaseCamera({ target, mode }: { target: RefObject<{ object: Object3D } | null>; mode: CameraMode }) {
  const camera = useThree((state) => state.camera);
  const follow = useMemo<CameraFollow>(() => ({ yaw: 0, at: null }), []);
  useFrame((_, dt) => {
    const car = target.current?.object;
    if (car) followCar(follow, mode, car, dt, camera);
  });
  return null;
}
