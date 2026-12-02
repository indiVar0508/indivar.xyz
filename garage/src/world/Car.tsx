// The M3 GTR in the drive world: its rigid body, its model and its wheels, run by carPhysics.ts on a fixed step.

import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { CuboidCollider, Physics, RigidBody, useBeforePhysicsStep, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { Dynamic } from '@runek/core';
import { createContext, use, useEffect, useImperativeHandle, useMemo, useRef, type ReactNode, type Ref } from 'react';
import { Group, Quaternion, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CAR_URL } from '../car/Car';
import { getKtx2Loader } from '../car/loaders';
import { DRIVE_WHEEL_NODES, STEER_NODES } from '../car/manifest';
import { prepareCar, setCarXray } from '../car/prepareCar';
import type { P60Exports } from '../engine/p60';
import { CHASSIS, chassisMass, createCarSim, fixedSteps, spawnCar, STEP, stepCar, type CarSim, type WheelPose } from './carPhysics';
import type { Area } from './format';

/** The time the fixed step has not yet run (s). */
type StepClock = { lag: number };
const Clock = createContext<StepClock | null>(null);

/**
 * The drive world's physics: a Rapier world of its own, stepped at 120 Hz (STEP), at most eight steps a frame, with
 * the time beyond that dropped. Runek's <World> steps its own Rapier world once a frame by the frame's time (up to
 * 1/30 s), which the car's stiff tyres can't take, so everything physical in the drive world goes inside this and
 * runek's world stays empty. Each step runs @react-three/rapier's before-step callbacks (the car's forces), steps the
 * world, and moves the rigid bodies' objects.
 */
export function DrivePhysics({ children }: { children: ReactNode }) {
  const clock = useMemo<StepClock>(() => ({ lag: 0 }), []);
  return (
    <Physics paused timeStep="vary" colliders={false}>
      <Clock value={clock}>
        <FixedStep clock={clock} />
        {children}
      </Clock>
    </Physics>
  );
}

function FixedStep({ clock }: { clock: StepClock }) {
  const { step } = useRapier();
  // Before anything that follows the bodies this frame (the car's model, then the camera).
  useFrame((_, dt) => {
    for (let n = fixedSteps(clock, dt); n > 0; n--) step(STEP);
  }, -2);
  return null;
}

/** What the world holds of the car: its body, its page engine (write the inputs to `driveIo(sim)`), and its model. */
export type CarHandle = { body: RapierRigidBody; sim: CarSim; object: Object3D };

type WheelNode = { spin: Object3D; steer: Object3D | null; rest: { height: number; spin: Quaternion; steer: Quaternion | null } };

/** Each wheel's pivots, FL, FR, RL, RR: its Wheel_ (about x), and a front wheel's Steer_ (about y), which carries it. */
function wheelNodes(root: Object3D): WheelNode[] {
  return DRIVE_WHEEL_NODES.map((name, i) => {
    const spin = root.getObjectByName(name)!;
    const steer = i < STEER_NODES.length ? root.getObjectByName(STEER_NODES[i]!)! : null;
    return { spin, steer, rest: { height: (steer ?? spin).position.y, spin: spin.quaternion.clone(), steer: steer?.quaternion.clone() ?? null } };
  });
}

function poseWheels(nodes: WheelNode[], poses: WheelPose[]): void {
  nodes.forEach(({ spin, steer, rest }, i) => {
    const pose = poses[i]!;
    (steer ?? spin).position.y = rest.height + pose.lift;
    steer?.rotation.set(0, pose.steer, 0);
    spin.rotation.set(pose.spin, 0, 0);
  });
}

/** The body's pose before the frame's last step (`from`) and after it (`to`), which the model is drawn between. */
type Poses = { from: Vector3; fromTurn: Quaternion; to: Vector3; toTurn: Quaternion };

function hold(poses: Poses, car: RapierRigidBody): void {
  poses.from.copy(car.translation());
  poses.fromTurn.copy(car.rotation());
}

/** Puts the wheels back as the model has them (the source poses the front right one steered), for the garage. */
function restWheels(nodes: WheelNode[]): void {
  for (const { spin, steer, rest } of nodes) {
    (steer ?? spin).position.y = rest.height;
    spin.quaternion.copy(rest.spin);
    if (steer && rest.steer) steer.quaternion.copy(rest.steer);
  }
}

/**
 * The car on its wheels, starting at the area's spawn (a new `spawn` object puts it there again) and run by `wasm`
 * (the page's p60.wasm instance). It must sit inside <DrivePhysics>. Its model follows the body between steps (interpolated by the time the step owes), and
 * the handle in `ref` gives the world its body, its page engine and its model.
 */
export function Car({ wasm, spawn, ref }: { wasm: P60Exports; spawn: Area['spawn']; ref?: Ref<CarHandle> }) {
  const clock = use(Clock);
  if (!clock) throw new Error('<Car> runs on the fixed step: put it inside <DrivePhysics>');
  const gl = useThree((state) => state.gl);
  const gltf = useLoader(GLTFLoader, CAR_URL, (loader) => {
    loader.setKTX2Loader(getKtx2Loader(gl));
    loader.setMeshoptDecoder(MeshoptDecoder);
  });
  const rig = useMemo(() => prepareCar(gltf.scene), [gltf]);
  const sim = useMemo(() => {
    const { wheelFL, wheelFR, wheelRL, wheelRR } = rig.anchors;
    return createCarSim(wasm, [wheelFL, wheelFR, wheelRL, wheelRR]);
  }, [wasm, rig]);
  const mass = useMemo(() => chassisMass(sim), [sim]);
  const wheels = useMemo(() => wheelNodes(rig.root), [rig]);
  const body = useRef<RapierRigidBody>(null);
  const view = useRef<Group>(null);
  const pose = useMemo<Poses>(() => ({ from: new Vector3(), fromTurn: new Quaternion(), to: new Vector3(), toTurn: new Quaternion() }), []);

  useEffect(() => {
    // The garage may have left the hood open or the body see-through; it sets both again when it comes back.
    setCarXray(rig, false);
    rig.hood.rotation.x = 0;
    return () => restWheels(wheels);
  }, [rig, wheels]);

  useEffect(() => {
    const car = body.current!;
    // Rapier would take the collider's mass into the body only at its next step, after the car's first push.
    car.recomputeMassPropertiesFromColliders();
    spawnCar(car, spawn);
    hold(pose, car);
  }, [spawn, pose]);

  useBeforePhysicsStep((world) => {
    const car = body.current;
    if (!car) return;
    hold(pose, car);
    stepCar(sim, world, car, STEP);
  });

  useFrame(() => {
    const [car, model] = [body.current, view.current];
    if (!car || !model) return;
    const alpha = clock.lag / STEP;
    model.position.lerpVectors(pose.from, pose.to.copy(car.translation()), alpha);
    model.quaternion.slerpQuaternions(pose.fromTurn, pose.toTurn.copy(car.rotation()), alpha);
    poseWheels(wheels, sim.wheels);
  }, -1);

  // @react-three/rapier hands out the body only once it has made it, after this runs: read it when asked.
  useImperativeHandle(
    ref,
    () => ({
      get body() {
        return body.current!;
      },
      sim,
      get object() {
        return view.current!;
      },
    }),
    [sim],
  );

  return (
    <>
      <RigidBody ref={body} colliders={false} ccd canSleep={false}>
        <CuboidCollider args={CHASSIS.half} position={CHASSIS.centre} massProperties={mass} />
      </RigidBody>
      {/* Runek batches meshes that hold still; the car's must stay its own. */}
      <Dynamic>
        <group ref={view}>
          <primitive object={rig.root} />
        </group>
      </Dynamic>
    </>
  );
}
