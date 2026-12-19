// The M3 GTR in the drive world: its rigid body, its model and its wheels, run by carPhysics.ts on a fixed step.

import { useFrame } from '@react-three/fiber';
import { CuboidCollider, Physics, RigidBody, useBeforePhysicsStep, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { Dynamic } from '@runek/core';
import { createContext, use, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type ReactNode, type Ref } from 'react';
import {
  Box3,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  SRGBColorSpace,
  TextureSource,
  Vector3,
  type CompressedTexture,
  type InstancedMesh,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { DRIVE_WHEEL_NODES, STEER_NODES } from '../car/manifest';
import { useCarRig } from '../car/useCarRig';
import type { P60Exports } from '../engine/p60';
import { CHASSIS, chassisMass, createCarSim, driveIo, fixedSteps, resetCar, restartEngine, spawnCar, STEP, stepCar, type CarBody, type CarSim, type WheelPose } from './carPhysics';
import type { Area } from './format';
import { loadEvent } from './loadMarks';
import { CarLights, type LampPose } from './components/CarLights';
import { lightLamps } from './components/carLamps';
import { contactShadowMesh, releaseShadowMesh, trackShadow } from './components/ContactShadows';
import { EXCLUDE_DYNAMIC, sizeOf, writeShadowPose } from './components/contactShadow';
import { bakedEnv } from './sky/environment';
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
  // L1: Rapier is up, which is the whole of the load's physics stage.
  useEffect(() => loadEvent({ kind: 'physics', done: 1, total: 1 }), []);
  // Before anything that follows the bodies this frame (the car's model, then the camera).
  useFrame((_, dt) => {
    for (let n = fixedSteps(clock, dt); n > 0; n--) step(STEP);
  }, -2);
  return null;
}

/**
 * What the world holds of the car: its body, its page engine (`driveIo(sim)` has its state), its model, its contact
 * shadow, and `reset`, which puts it back on its wheels on the area's nearest road (the R key), at rest, its page engine
 * started afresh.
 */
export type CarHandle = { body: RapierRigidBody; sim: CarSim; object: Object3D; bounds: Box3; shadow: InstancedMesh; reset(area: Area): void; /** How many times the body has been put back on its wheels (spawn or R): an effect must clear itself when this changes. */ resets: number };

type WheelNode = { spin: Object3D; steer: Object3D | null; rest: number };

/** Each wheel's pivots, FL, FR, RL, RR: its Wheel_ (about x), and a front wheel's Steer_ (about y), which carries it. */
function wheelNodes(root: Object3D): WheelNode[] {
  return DRIVE_WHEEL_NODES.map((name, i) => {
    const spin = root.getObjectByName(name)!;
    const steer = i < STEER_NODES.length ? root.getObjectByName(STEER_NODES[i]!)! : null;
    return { spin, steer, rest: (steer ?? spin).position.y };
  });
}

/** A geometry of its own over the same attribute objects: no data is copied, and disposing it leaves the original's alone. */
function ownGeometry(source: BufferGeometry): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const name of Object.keys(source.attributes)) geometry.setAttribute(name, source.attributes[name]!);
  geometry.setIndex(source.index);
  for (const { start, count, materialIndex } of source.groups) geometry.addGroup(start, count, materialIndex);
  geometry.drawRange = { ...source.drawRange };
  geometry.boundingSphere = source.boundingSphere?.clone() ?? null;
  geometry.boundingBox = source.boundingBox?.clone() ?? null;
  return geometry;
}

/**
 * A texture of the drive car's own, over the same image data. A KTX2 texture's mip chain starts one level down, but only
 * for a map whose base level is larger than 1024²: the seven smaller maps already fit and keep every level. The copy gets
 * a Source of its own — assigning `image` on a shared Source would rewrite the garage's texture's dimensions while its
 * mip chain stayed 2048² (the L2 bug: the garage's car then uploaded a mismatched texture). Only the mip byte arrays are
 * shared; the garage's source, image and dimensions are never touched.
 */
export function ownTexture(source: Texture): Texture {
  const copy = source.clone();
  const compressed = source as CompressedTexture;
  const mipmaps = compressed.mipmaps;
  const base = mipmaps?.[0];
  if (compressed.isCompressedTexture && mipmaps && mipmaps.length > 1 && base && Math.max(base.width, base.height) > 1024) {
    const sliced = mipmaps.slice(1);
    (copy as CompressedTexture).mipmaps = sliced;
    // A Source of its own, over the same mip bytes: the garage's texture and this one no longer share dimensions.
    copy.source = new TextureSource({ width: sliced[0]!.width, height: sliced[0]!.height });
  }
  // Already uploaded once from its source: this one is uploaded to the world's renderer (one mip down) before the first draw.
  copy.version = Math.max(source.version, 1);
  return copy;
}

/** A material of its own whose textures are its own too, over the same image data (a texture's source is shared). */
function ownMaterial(source: Material, textures: Map<Texture, Texture>): Material {
  const material = source.clone();
  for (const [key, value] of Object.entries(material)) {
    const texture = value as Texture | null;
    if (!texture?.isTexture) continue;
    if (!textures.has(texture)) textures.set(texture, ownTexture(texture));
    (material as unknown as Record<string, Texture>)[key] = textures.get(texture)!;
  }
  return driveMaterial(material);
}

/**
 * The drive car's shader-variant collapse (L2b): the garage's car keeps every material as prepared, but the drive twin
 * gives materials that three would compile separately the same defines, so they share one program. The paint panels
 * (`*-paint`, FrontSide — the hood already was, and its underside is the primer), the coated rims and the wing all get
 * clear-coat, a base map (a white 1×1 fallback where the source had none) and the same sidedness. The untextured trim,
 * the grille, the louvres, the tyres, the brake discs, the calipers and the hood's primer become one mapped Standard
 * program. Each material is still its
 * own object with its own uniforms; only the program they link is shared. The lamps (`blinn17`, `lambert14`, driven by
 * emissiveIntensity) and the transparent parts stay separate, as the plan says.
 */
const PAINT = /-paint$/;
const COATED = new Set(['blinn1', 'lambert7', 'blinn20']);
const TRIM = new Set([
  'lambert6',
  'lambert10',
  'material',
  'tyre',
  'breka',
  'material_22',
  'lambert1',
  'Default_Material',
  'blinn11',
  'blinn21',
  'lambert12',
  'lambert13',
  'lambert15',
  '1_car_paint.005',
  'primer',
]);

/** How much more of the environment's light the paint takes at night (C1 fixes 8 and C round 2): 1 by day, 1.9 at night
 *  (and 1.16 at golden hour, from the squared response). */
const PAINT_ENV_GAIN = 0.9;

/** One white 1×1 base map, shared by every drive material that had no map: it adds USE_MAP, not a second upload. */
let white: DataTexture | null = null;
function whiteMap(): DataTexture {
  if (!white) {
    white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.colorSpace = SRGBColorSpace;
    white.needsUpdate = true;
    white.name = 'drive-white';
  }
  return white;
}

/** A Physical material as a Standard one, for a source that has no clear coat of its own (lambert15's specular). */
function asStandard(physical: MeshPhysicalMaterial): MeshStandardMaterial {
  return new MeshStandardMaterial({
    name: physical.name,
    color: physical.color,
    map: physical.map,
    roughness: physical.roughness,
    metalness: physical.metalness,
    side: physical.side,
    transparent: physical.transparent,
    opacity: physical.opacity,
    envMapIntensity: physical.envMapIntensity,
  });
}

function driveMaterial(material: Material): Material {
  const name = material.name;
  if (PAINT.test(name)) {
    const paint = material as MeshPhysicalMaterial;
    paint.side = FrontSide;
    paint.clearcoat = 1;
    paint.map ??= whiteMap();
    return paint;
  }
  if (COATED.has(name)) {
    const coated = material as MeshPhysicalMaterial;
    coated.side = FrontSide;
    coated.clearcoat = Math.max(1, coated.clearcoat);
    coated.map ??= whiteMap();
    return coated;
  }
  if (TRIM.has(name)) {
    const trim = material instanceof MeshPhysicalMaterial ? asStandard(material) : material;
    if (trim instanceof MeshStandardMaterial) {
      trim.map ??= whiteMap();
      trim.side = DoubleSide; // every source trim material was double-sided
    }
    return trim;
  }
  return material;
}

/**
 * The car model for the drive world: a twin of the garage's prepared model (useCarRig) with nodes of its own, since a
 * node has one parent and the garage's canvas still draws the original while the door goes up and this world loads
 * behind it. It shares the model's vertex data and images (its geometries, materials and textures are copies over them, so each canvas disposes only its own), solid (not the garage's x-ray), the hood shut. Its materials
 * are its own copies (`materials`, one per original): releasing them when the world closes then can't take away the
 * garage's compiled programs, which a world cancelled behind the garage would otherwise make it compile again.
 */
function twin(object: Object3D, materials = new Map<Material, Material>(), textures = new Map<Texture, Texture>()): Object3D {
  const mesh = object as Mesh;
  const own = (material: Material) => materials.get(material) ?? materials.set(material, ownMaterial(material, textures)).get(material)!;
  const copy = mesh.isMesh ? new Mesh(ownGeometry(mesh.geometry), own(mesh.userData.solid ?? mesh.material)) : new Group();
  copy.name = object.name;
  copy.position.copy(object.position);
  copy.quaternion.copy(object.quaternion);
  copy.scale.copy(object.scale);
  copy.visible = object.visible;
  copy.castShadow = mesh.userData.shadow ?? object.castShadow;
  copy.receiveShadow = object.receiveShadow;
  for (const child of object.children) copy.add(twin(child, materials, textures));
  if (copy.name === 'Hood') copy.rotation.x = 0;
  return copy;
}

/**
 * Lets go of what a renderer made of the car (its buffers, programs and textures), as <Area> does for the tiles: three's
 * renderer holds on to each part it uploads until the part is disposed, so a closed world's renderer would otherwise
 * live on through the cached model. The data stays, for the next canvas to upload.
 */
function releaseCar(root: Object3D): void {
  const materials = new Set<Material>();
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    materials.add(mesh.material as Material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if ((value as Texture | null)?.isTexture) (value as Texture).dispose();
    material.dispose();
  }
}

function poseWheels(nodes: WheelNode[], poses: WheelPose[]): void {
  nodes.forEach(({ spin, steer, rest }, i) => {
    const pose = poses[i]!;
    (steer ?? spin).position.y = rest + pose.lift;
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

/**
 * The car on its wheels, starting at the area's spawn (a new `spawn` object puts it there again) and run by `wasm`
 * (the page's p60.wasm instance). It must sit inside <DrivePhysics>. Before each physics step `inputs` writes the
 * driver's inputs into drive_io (slots 0-5). Its model follows the body between steps (interpolated by the time the
 * step owes), with `children` riding along in the model's frame (x its left, y up, z forward), and the handle in `ref`
 * gives the world its body, its page engine and its model, and resets it.
 */
export function Car({ wasm, spawn, inputs, ref, children, dark }: { wasm: P60Exports; spawn: Area['spawn']; inputs?: (io: Float32Array) => void; ref?: Ref<CarHandle>; children?: ReactNode; dark?: number }) {
  const clock = use(Clock);
  if (!clock) throw new Error('<Car> runs on the fixed step: put it inside <DrivePhysics>');
  const { world, rapier } = useRapier();
  // The twin's own parts are released with the world (`releaseCar`); the cached garage model is not ours to dispose.
  const rig = useCarRig(false);
  const sim = useMemo(() => {
    const { wheelFL, wheelFR, wheelRL, wheelRR } = rig.anchors;
    return createCarSim(wasm, [wheelFL, wheelFR, wheelRL, wheelRR]);
  }, [wasm, rig]);
  const mass = useMemo(() => chassisMass(sim), [sim]);
  const model = useMemo(() => twin(rig.root), [rig]);
  // The lamps are made emissive on the drive twin only (its own cloned materials), before the first compile.
  const lamps = useMemo(() => lightLamps(model), [model]);
  const wheels = useMemo(() => wheelNodes(model), [model]);
  // The paint's own reflection (C1 fixes 8 and C round 2): at night the car's lower half had only the dark road to reflect,
  // so it went black. The clear-coated paint picks more of the environment up as the night comes on — a cool sheen along
  // the rear quarters — and keeps its daylight value by day. The environment is bound to the paint EXPLICITLY: with a null
  // `envMap` three throws the material's `envMapIntensity` away and uses `scene.environmentIntensity` instead, which is
  // why round 1's boost did nothing. The bake is followed (a preset switch swaps the texture), and the values are written
  // when the preset changes and when the environment is rebaked — never per frame.
  const paint = useMemo(() => {
    const found: { material: MeshPhysicalMaterial; base: number }[] = [];
    model.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (material instanceof MeshPhysicalMaterial && (PAINT.test(material.name) || COATED.has(material.name))) found.push({ material, base: material.envMapIntensity });
      }
    });
    return found;
  }, [model]);
  // Once, before anything compiles (a layout effect), and again on each preset change and rebake: the paint's own envMap,
  // scaled up at night. `needsUpdate` makes three refresh the material's uniforms against the same program (the key does
  // not change), so this costs a uniform refresh on a switch and nothing at rest.
  const applied = useRef({ version: -1, gain: NaN });
  const applyPaintEnv = (): void => {
    const texture = bakedEnv.texture;
    if (!paint.length || !texture) return;
    const d = Math.min(1, Math.max(0, dark ?? 0));
    // Squared, so golden hour (0.42) keeps almost its daylight reflection and only the night gets the full boost.
    const gain = 1 + PAINT_ENV_GAIN * d * d;
    // With its own `envMap` a material loses `scene.environmentIntensity` (three only applies it to materials that have
    // none), so the paint reproduces it here: the daylight reflection is unchanged, and the night multiplies it.
    const intensity = bakedEnv.intensity * gain;
    applied.current = { version: bakedEnv.version, gain };
    for (const { material, base } of paint) {
      material.envMap = texture;
      material.envMapIntensity = base * intensity;
      material.needsUpdate = true;
    }
  };
  useLayoutEffect(applyPaintEnv, [paint, dark]);
  // A preset's switch or Live's minute may rebake the environment without changing the darkness (a re-bake at the same
  // night): follow that texture too. The check is per frame; the write is not.
  useFrame(() => {
    if (bakedEnv.version !== applied.current.version) applyPaintEnv();
  });
  const body = useRef<RapierRigidBody>(null);
  const view = useRef<Group>(null);
  // Counts the restarts (spawn and R), so the effects can drop their particles when the car is put somewhere else.
  const resets = useRef(0);
  const pose = useMemo<Poses>(() => ({ from: new Vector3(), fromTurn: new Quaternion(), to: new Vector3(), toTurn: new Quaternion() }), []);
  // The car's contact shadow: one instance, written from the pose the car is drawn at (see `writeShadowPose`).
  const shadow = useMemo(() => contactShadowMesh(1), []);
  const size = useMemo(() => sizeOf(rig.bounds), [rig]);
  // The car's drawn pose for its lamps' spill (CarLights reads it after this frame callback).
  const shown = useMemo<LampPose>(() => ({ x: 0, y: 0, z: 0, ground: 0, forwardX: 0, forwardZ: 1 }), []);
  const groundRay = useMemo(() => new rapier.Ray({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }), [rapier]);

  useEffect(() => {
    trackShadow(shadow);
    return () => releaseShadowMesh(shadow);
  }, [shadow]);

  useEffect(() => () => releaseCar(model), [model]);

  /** Puts the body somewhere at rest with the page engine started afresh (R33), and draws it there from the next frame. */
  const restart = (put: (car: CarBody) => void) => {
    const car = body.current;
    if (!car) return;
    restartEngine(sim);
    put(car);
    hold(pose, car);
    resets.current++;
  };

  useEffect(() => {
    // Rapier would take the collider's mass into the body only at its next step, after the car's first push.
    body.current!.recomputeMassPropertiesFromColliders();
    restart((car) => spawnCar(car, spawn));
  }, [spawn, pose]);

  useBeforePhysicsStep((world) => {
    const car = body.current;
    if (!car) return;
    hold(pose, car);
    inputs?.(driveIo(sim));
    stepCar(sim, world, car, STEP);
  });

  useFrame(() => {
    const [car, drawn] = [body.current, view.current];
    if (!car || !drawn) return;
    const alpha = clock.lag / STEP;
    drawn.position.lerpVectors(pose.from, pose.to.copy(car.translation()), alpha);
    drawn.quaternion.slerpQuaternions(pose.fromTurn, pose.toTurn.copy(car.rotation()), alpha);
    poseWheels(wheels, sim.wheels);
    // The shadow is drawn from this pose too, on the ground under it: the world's own query, with the vehicles passed.
    const q = drawn.quaternion;
    const at = drawn.position;
    const forwardX = 2 * (q.x * q.z + q.w * q.y);
    const forwardZ = 1 - 2 * (q.x * q.x + q.y * q.y);
    groundRay.origin.x = at.x;
    groundRay.origin.z = at.z;
    const ground = world.castRayAndGetNormal(groundRay, 50, true, EXCLUDE_DYNAMIC);
    const groundY = ground ? 5 - ground.timeOfImpact : 0;
    const nx = ground ? ground.normal.x : 0;
    const ny = ground ? ground.normal.y : 1;
    const nz = ground ? ground.normal.z : 0;
    // One instance always, even in the air: a faded one keeps the per-vehicle count exact.
    const shadowAlpha = writeShadowPose(shadow.instanceMatrix.array as Float32Array, 0, at.x, at.y, at.z, forwardX, forwardZ, size, groundY, nx, ny, nz);
    shadow.count = 1;
    (shadow.instanceColor!.array as Float32Array)[0] = shadowAlpha;
    shadow.instanceMatrix.needsUpdate = true;
    shadow.instanceColor!.needsUpdate = true;
    shown.x = at.x;
    shown.y = at.y;
    shown.z = at.z;
    shown.ground = groundY;
    shown.forwardX = forwardX;
    shown.forwardZ = forwardZ;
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
      bounds: rig.bounds,
      shadow,
      reset: (area) => restart((car) => resetCar(car, area)),
      get resets() {
        return resets.current;
      },
    }),
    [sim, rig, shadow],
  );

  return (
    <>
      <RigidBody ref={body} colliders={false} ccd canSleep={false}>
        <CuboidCollider args={CHASSIS.half} position={CHASSIS.centre} massProperties={mass} />
      </RigidBody>
      {/* Runek batches meshes that hold still; the car's must stay its own. */}
      <Dynamic>
        {/* The car's own contact shadow, in the world's frame (it stays on the road while the car leaves it). */}
        <primitive object={shadow} />
        {/* The lamps' spill is in the world's frame, from the car's drawn pose (not its pitched body). */}
        <CarLights sim={sim} lamps={lamps} pose={shown} bounds={rig.bounds} />
        <group ref={view}>
          <primitive object={model} />
          {children}
        </group>
      </Dynamic>
    </>
  );
}
