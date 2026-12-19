// The bay's boats, drawn (M4 S7): the runek `Boats` component with the drive's own placement (boatPlan.ts, from area.json's
// revetment), the world's haze (a boat is drawn where the fog's 80% is, as the stone and the road are) and the night's lanterns.
//
// The lanterns are the street lamps' own glow program — the same additive billboard, the same `lampLevel` and night uniforms,
// a warm colour of its own — so a boat's lantern comes up with the lamps and no shader is added. Each boat's lantern is a
// glow instance whose position and fade the component writes every frame (its `lanterns` and `fades`), so it swings with the
// boat and goes out with it at the haze.
//
// It mounts before the world is ready, with no boats until the area file arrives: the meshes and the one material are
// there for the compile gate, so nothing links or uploads after the reveal; the boats themselves are only instance data.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AdditiveBlending, Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, type Matrix4 } from 'three';
import { Boats, type BoatsHandle } from './runek/boats/Boats';
import { TIDE } from './runek/Ocean';
import { useAreaFile } from './Area';
import { planBoats, waterFrom, type OpeningView } from './boatPlan';
import { WATER_LEVEL } from './format';
import { haze } from './haze';
import { startCamera } from './startView';
import { makeGlowMaterial } from './components/StreetLights';
import { lampLevel, night } from './night';
import { QA } from '../qa';

/** The lantern's colour: a paraffin lamp, warmer and redder than the street's sodium. */
const LANTERN = '#ff9a3a';
/** A lantern's glow: its size in metres, and its least size on the screen in pixels. */
const LANTERN_SIZE: [number, number] = [0.9, 4];
/** The most boats the plan can hold (the component's instance buffers). */
const CAPACITY = 32;

const QUAD = new PlaneGeometry(1, 1);

/** The opening view's wedge, from the chase camera at the spawn on a 16:9 screen (a narrower screen sees less of it). */
function openingView(spawn: { position: [number, number, number]; heading: number }): OpeningView {
  const camera = startCamera(spawn, 16 / 9, 0.25);
  return { x: camera.position[0], z: camera.position[2], yaw: Math.atan2(camera.lookAt[0] - camera.position[0], camera.lookAt[2] - camera.position[2]) };
}

export function BayBoats() {
  const file = useAreaFile();
  const boats = useMemo(() => {
    if (!file?.seaface?.revetment) return [];
    return planBoats(file.seaface.revetment, { view: openingView(file.spawn), isWater: waterFrom(file) });
  }, [file]);

  // The haze's reach for a boat: where the fog's 80% is (haze.show), in the policy's own measure. The component hides a boat
  // past it and shows it again 5% nearer. The policy changes with the preset, not every frame, so it is held as state.
  const [reach, setReach] = useState<{ range: number; measure: 'distance' | 'depth' }>({ range: haze.show, measure: haze.measure });
  const handle = useRef<BoatsHandle>(null);

  const glow = useMemo(() => {
    const geometry = new InstancedBufferGeometry();
    geometry.index = QUAD.index;
    geometry.setAttribute('position', QUAD.getAttribute('position'));
    const heads = new InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
    const sizes = new InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
    const fades = new InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
    for (let i = 0; i < CAPACITY; i++) sizes.setXY(i, LANTERN_SIZE[0], LANTERN_SIZE[1]);
    geometry.setAttribute('aHead', heads);
    geometry.setAttribute('aSize', sizes);
    geometry.setAttribute('aFade', fades);
    geometry.instanceCount = 0;
    // The street lamps' glow program with a colour of its own: same source, so the same program.
    const material = makeGlowMaterial();
    material.uniforms.uColor = { value: new Color(LANTERN) };
    material.blending = AdditiveBlending;
    const mesh = new Mesh(geometry, material);
    mesh.name = 'boat-lanterns';
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    return { mesh, geometry, material, heads, fades };
  }, []);
  useEffect(
    () => () => {
      glow.geometry.dispose();
      glow.material.dispose();
    },
    [glow],
  );

  const size = useThree((state) => state.size);
  useFrame(({ camera }) => {
    if (haze.show !== reach.range || haze.measure !== reach.measure) setReach({ range: haze.show, measure: haze.measure });
    const boatsNow = handle.current;
    if (!boatsNow) return;
    // The component has just written this frame's lanterns (its useFrame subscribed first): copy them into the glow's own
    // buffers, so the glow is a plain attribute upload.
    const count = boatsNow.count;
    (glow.heads.array as Float32Array).set(boatsNow.lanterns.subarray(0, count * 3));
    (glow.fades.array as Float32Array).set(boatsNow.fades.subarray(0, count));
    glow.heads.needsUpdate = glow.fades.needsUpdate = true;
    glow.geometry.instanceCount = count;
    glow.material.uniforms.uPixel!.value = 2 / ((camera as { projectionMatrix: Matrix4 }).projectionMatrix.elements[5]! * size.height);
    // Lanterns are for the dark: below the street lamps' own threshold nothing is submitted. Visibility follows the lamps
    // alone (not whether a boat is in view), so it flips only when the hour does.
    glow.mesh.visible = lampLevel.value > 0.01;
  });

  useEffect(() => {
    if (!QA) return;
    Object.assign(window, { garageBoats: () => ({ planned: boats.length, plan: boats, drawn: handle.current?.drawn ?? null, lanterns: handle.current?.count ?? 0, night: night.value }) });
    return () => {
      delete (window as { garageBoats?: unknown }).garageBoats;
    };
  }, [boats]);

  return (
    <>
      <Boats ref={handle} boats={boats} level={WATER_LEVEL + TIDE} range={reach.range} measure={reach.measure} capacity={CAPACITY} seed={7} />
      <primitive object={glow.mesh} />
    </>
  );
}
