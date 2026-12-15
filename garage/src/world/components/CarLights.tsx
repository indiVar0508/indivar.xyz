// The car's own lamps (M3 V1 fix): the GLB's own tail-lamp assembly and headlamp reflectors, made emissive by Car.tsx's
// twin setup (`carLamps.ts`), lit from the car's engine (`DRIVE_IO`) and the live lamp level. Only their emissiveIntensity
// changes each frame, so the world's programs never change. This file also draws the soft red the brakes throw on the road
// behind the car: one decal in world space, from the pose the car is drawn at, on the ground under it.
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { AdditiveBlending, CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Texture } from 'three';
import type { Box3 } from 'three';
import { DRIVE_IO } from '../../engine/p60';
import { driveIo, type CarSim } from '../carPhysics';
import type { CarLampMaterials } from './carLamps';
import { carLights } from '../lights';
import { lampLevel } from '../night';

/** The brake's spill on the road, behind the car: how big it is (m) and how far behind its rear bumper it is centred. */
const SPILL = { width: 2.8, length: 4.2, behind: 0.5 } as const;

/** The pose the car is drawn at this frame, and the ground under it (`Car.tsx` fills it before this frame callback). */
export type LampPose = { x: number; y: number; z: number; ground: number; forwardX: number; forwardZ: number };

/** A soft red ellipse, painted once: bright under the bumper, gone a few metres back. */
function spillTexture(): Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  const middle = size / 2;
  const paint = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
  paint.addColorStop(0, 'rgba(255,255,255,0.9)');
  paint.addColorStop(0.45, 'rgba(255,255,255,0.4)');
  paint.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = paint;
  context.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/**
 * The car's lamps and their brake spill. Mount it in the world's frame (not in the car's group: the spill is placed in
 * world space from the drawn pose), with the car's engine for its pedals, its lamp materials, its drawn pose and its
 * model's bounds for where the rear bumper is.
 */
export function CarLights({ sim, lamps, pose, bounds }: { sim: CarSim; lamps: CarLampMaterials; pose: LampPose; bounds: Box3 }) {
  const parts = useMemo(() => {
    const spillMaterial = new MeshBasicMaterial({
      color: 0xff2a10,
      map: spillTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const spill = new Mesh(new PlaneGeometry(SPILL.width, SPILL.length).rotateX(-Math.PI / 2), spillMaterial);
    spill.frustumCulled = false;
    spill.visible = false;
    return { spill, spillMaterial };
  }, []);

  useEffect(
    () => () => {
      parts.spill.geometry.dispose();
      parts.spillMaterial.map?.dispose();
      parts.spillMaterial.dispose();
    },
    [parts],
  );

  useFrame(() => {
    const io = driveIo(sim);
    const state = carLights(
      {
        throttle: io[DRIVE_IO.throttle]!,
        brake: io[DRIVE_IO.brake]!,
        backward: io[DRIVE_IO.backward] === 1,
        automatic: io[DRIVE_IO.auto] === 1,
      },
      lampLevel.value,
    );
    // Only the brightness changes: the emissive map and colour were set once, before the first compile.
    if (lamps.head) lamps.head.emissiveIntensity = state.running;
    if (lamps.tail) lamps.tail.emissiveIntensity = Math.max(state.tail, state.brakeLight);
    // The spill is centred just behind the rear bumper, on the ground under the car (never on the car's pitched body).
    const behind = bounds.min.z - SPILL.behind;
    parts.spill.position.set(pose.x + pose.forwardX * behind, pose.ground + 0.02, pose.z + pose.forwardZ * behind);
    parts.spill.rotation.y = Math.atan2(pose.forwardX, pose.forwardZ);
    const clearance = Math.max(0, pose.y - pose.ground);
    parts.spillMaterial.opacity = state.spill * Math.min(1, Math.max(0, 1 - clearance / 1.2));
    parts.spill.visible = parts.spillMaterial.opacity > 0.01;
  });

  return <primitive object={parts.spill} />;
}
