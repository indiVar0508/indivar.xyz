import { Euler, Object3D, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BUMPER, CHASE, followCar, type CameraFollow } from './ChaseCamera';

// The component's hooks aren't under test here, and fiber's Node build loads three's deprecated CommonJS one.
vi.mock('@react-three/fiber', () => ({ useFrame: vi.fn(), useThree: vi.fn() }));

const FRAME = 1 / 60;
const fresh = (): CameraFollow => ({ yaw: 0, at: null });
/** A car at `position`, turned by `yaw` about +y (0 faces +z) and rolled by `roll` about its length. */
function car(position: [number, number, number], yaw: number, roll = 0): Object3D {
  const object = new Object3D();
  object.position.set(...position);
  object.quaternion.setFromEuler(new Euler(0, yaw, roll, 'YXZ'));
  return object;
}
const heading = (camera: PerspectiveCamera) => {
  const look = camera.getWorldDirection(new Vector3());
  return Math.atan2(look.x, look.z);
};

describe('the chase camera', () => {
  it('sits behind and above the car, looking down past it', () => {
    const camera = new PerspectiveCamera();
    followCar(fresh(), 'chase', car([10, 0, 5], Math.PI / 2), FRAME, camera); // facing +x
    expect(camera.position.x).toBeCloseTo(10 - CHASE.back, 6);
    expect(camera.position.y).toBeCloseTo(CHASE.up, 6);
    expect(camera.position.z).toBeCloseTo(5, 6);
    const look = camera.getWorldDirection(new Vector3());
    expect(look.x).toBeGreaterThan(0.9);
    expect(look.y).toBeLessThan(0);
    expect(look.y).toBeGreaterThan(-0.2);
  });

  it('swings round after the car turns rather than with it', () => {
    const camera = new PerspectiveCamera();
    const follow = fresh();
    followCar(follow, 'chase', car([0, 0, 0], 0), FRAME, camera);
    const turned = car([0, 0, 0], Math.PI / 2);
    followCar(follow, 'chase', turned, FRAME, camera);
    expect(heading(camera)).toBeGreaterThan(0);
    expect(heading(camera)).toBeLessThan((10 * Math.PI) / 180);
    for (let t = 0; t < 3; t += FRAME) followCar(follow, 'chase', turned, FRAME, camera);
    expect(heading(camera)).toBeCloseTo(Math.PI / 2, 2);
    expect(camera.position.x).toBeCloseTo(-CHASE.back, 2);
  });

  it('takes the short way round across ±180°', () => {
    const camera = new PerspectiveCamera();
    const follow = fresh();
    followCar(follow, 'chase', car([0, 0, 0], Math.PI - 0.1), FRAME, camera);
    followCar(follow, 'chase', car([0, 0, 0], -Math.PI + 0.1), 0.05, camera);
    // Still behind a car that faces about -z, having turned a little past the seam, not most of the way round.
    expect(camera.position.z).toBeGreaterThan(CHASE.back - 0.1);
    expect(Math.abs(heading(camera))).toBeGreaterThan(Math.PI - 0.1);
  });

  it('jumps with a car that was put somewhere new', () => {
    const camera = new PerspectiveCamera();
    const follow = fresh();
    followCar(follow, 'chase', car([0, 0, 0], 0), FRAME, camera);
    followCar(follow, 'chase', car([100, 0, 40], Math.PI), FRAME, camera); // facing -z
    expect(camera.position.x).toBeCloseTo(100, 6);
    expect(camera.position.z).toBeCloseTo(40 + CHASE.back, 6);
  });
});

describe('the bumper camera', () => {
  it('rides on the nose, looking ahead and leaning with the car', () => {
    const camera = new PerspectiveCamera();
    const body = car([3, 0.2, -4], 0.7, 0.2);
    followCar(fresh(), 'bumper', body, FRAME, camera);
    expect(camera.position.toArray().map((v) => +v.toFixed(6))).toEqual(body.localToWorld(new Vector3(...BUMPER)).toArray().map((v) => +v.toFixed(6)));
    const ahead = new Vector3(0, 0, 1).applyQuaternion(body.quaternion);
    expect(camera.getWorldDirection(new Vector3()).dot(ahead)).toBeCloseTo(1, 6);
    const up = new Vector3(0, 1, 0);
    expect(up.clone().applyQuaternion(camera.quaternion).dot(up.clone().applyQuaternion(body.quaternion))).toBeCloseTo(1, 6);
  });
});
