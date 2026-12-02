import { useFrame } from '@react-three/fiber';
import { resolveWorldTime, sunState, useSun, World } from '@runek/core';
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Object3D, type Group } from 'three';
import { DRIVE_IO, instantiateP60, p60Bytes, type P60Exports } from '../engine/p60';
import { QA } from '../qa';
import type { Quality } from '../state/quality';
import { Area, useArea } from './Area';
import { Car, DrivePhysics, type CarHandle } from './Car';
import { driveIo } from './carPhysics';
import { ChaseCamera } from './ChaseCamera';
import { consumeActions, createKeys, createPad, createTouch, mergeInputs, writeInputs, type PadState, type TouchState } from './input';
import { useWorldQa } from './qa';
import { LightRig } from './runek/LightRig';
import { Ocean } from './runek/Ocean';
import { Sky } from './runek/Sky';
import { Credit } from './ui/Credit';
import { Hud, type Dash } from './ui/Hud';
import { DEFAULT_SETTINGS, Settings, type DriveSettings, type TimeOfDay } from './ui/Settings';
import { TouchControls } from './ui/TouchControls';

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
/** The headlights' brightness and reach (m). Their light doesn't fall off with distance inside the reach, so the road
 *  under the bumper camera isn't a glare and the road ahead isn't dark. */
const HEADLIGHT = { intensity: 10, reach: 70 };

let pageEngine: Promise<P60Exports> | null = null;

/** The page's own p60.wasm, which runs the car while driving (spec §6.3): one instance a page, started afresh by each car. */
function loadPageEngine(): Promise<P60Exports> {
  pageEngine ??= p60Bytes()
    .then(instantiateP60)
    .catch((error: unknown) => {
      pageEngine = null;
      throw error;
    });
  return pageEngine;
}

/** The settings as the driver last left them, so the world opens that way again within a visit. */
let remembered: DriveSettings = DEFAULT_SETTINGS;

/**
 * The drive world: its own full-screen canvas inside runek's `<World>`, with the baked area, the car on its fixed-step
 * physics and the camera after it, and over it the HUD, the settings, the touch controls and OpenStreetMap's credit.
 * `quality` is the garage's tier; `onExit` is the HUD's Garage button.
 */
export function DriveWorld({ quality, onExit }: { quality: Quality; onExit: () => void }) {
  const [settings, setSettings] = useState(remembered);
  useEffect(() => {
    remembered = settings;
  }, [settings]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // One per visit to the world, so no finger held when it closed is still down when it opens again.
  const [touch] = useState(createTouch);
  const [dash] = useState<Dash>(() => ({ kmh: 0, rpm: 0, gear: 0 }));
  const toggleCamera = useCallback(() => setSettings((settings) => ({ ...settings, camera: settings.camera === 'chase' ? 'bumper' : 'chase' })), []);
  const toggleSettings = useCallback(() => setSettingsOpen((open) => !open), []);
  const clock = CLOCKS[settings.time];
  const day = sunState(resolveWorldTime(clock).hours).day;
  return (
    <div className="stage">
      {/* The canvas suspends on its own (Rapier, the area, the car), without hiding the HUD and the credit. */}
      <Suspense fallback={null}>
        <World {...clock} lights={false} fog={{ color: day ? DAY_HAZE : NIGHT_SKY, ...FOG }} dpr={quality === 'high' ? [1, 1.5] : [0.75, 1]} preserveDrawingBuffer={QA}>
          <AroundCamera>
            <Sky />
          </AroundCamera>
          <LightRig shadows={false} />
          <Ocean position={[0, -0.6, 0]} sunPosition={SEA_SUN} />
          <DrivePhysics>
            <Suspense fallback={null}>
              <Area />
              <Driving settings={settings} touch={touch} dash={dash} onCamera={toggleCamera} onSettings={toggleSettings} />
              <WorldReady />
            </Suspense>
          </DrivePhysics>
        </World>
      </Suspense>
      <Hud dash={dash} settingsOpen={settingsOpen} onSettings={toggleSettings} onExit={onExit} />
      {settingsOpen && <Settings settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)} />}
      <TouchControls touch={touch} onCamera={toggleCamera} />
      <Credit />
    </div>
  );
}

/**
 * Keeps its children centred on the camera. Runek's Sky is a 1 km box (its night stars a ball of 130 m) round the
 * origin, and the area reaches 2 km from it: out there the camera would be outside the sky. Its shader draws by the
 * view's direction, so following the camera changes nothing else.
 */
function AroundCamera({ children }: { children: ReactNode }) {
  const group = useRef<Group>(null);
  useFrame(({ camera }) => group.current?.position.copy(camera.position));
  return <group ref={group}>{children}</group>;
}

/** The keyboard, listening on the window while the world is open. */
function useKeys() {
  const keys = useRef<ReturnType<typeof createKeys> | null>(null);
  useEffect(() => {
    const listening = createKeys(window);
    keys.current = listening;
    return () => {
      listening.dispose();
      keys.current = null;
    };
  }, []);
  return keys;
}

const firstPad = () => (typeof navigator.getGamepads === 'function' ? (navigator.getGamepads().find((pad) => pad !== null) ?? null) : null);

type DrivingProps = { settings: DriveSettings; touch: TouchState; dash: Dash; onCamera: () => void; onSettings: () => void };

/**
 * The car at the area's spawn, driven by the keyboard, a gamepad and the touch controls (merged once a physics step),
 * the camera after it, and the keys that aren't driving: C the camera, R back on the road, Esc the settings. Each
 * frame it writes what the HUD shows into `dash`.
 */
function Driving({ settings, touch, dash, onCamera, onSettings }: DrivingProps) {
  const { area } = useArea();
  const wasm = use(loadPageEngine());
  const car = useRef<CarHandle>(null);
  const keys = useKeys();
  const readPad = useMemo(createPad, []);
  const pad = useRef<PadState | null>(null);
  useWorldQa(car);

  // Before the frame's physics steps.
  useFrame(() => {
    pad.current = readPad(firstPad());
    for (const action of keys.current ? consumeActions(keys.current) : []) {
      if (action === 'reset') car.current?.reset(area);
      else if (action === 'camera') onCamera();
      else onSettings();
    }
  }, -3);

  // After them.
  useFrame(() => {
    const sim = car.current?.sim;
    if (!sim) return;
    const io = driveIo(sim);
    dash.kmh = Math.abs(io[DRIVE_IO.speed]!) * 3.6;
    dash.rpm = io[DRIVE_IO.rpm]!;
    dash.gear = io[DRIVE_IO.gear]!;
  }, -1);

  const auto = settings.gearbox === 'automatic' ? 1 : 0;
  const inputs = (io: Float32Array) => {
    if (keys.current) writeInputs(io, mergeInputs(keys.current.state, pad.current, touch));
    io[DRIVE_IO.auto] = auto;
  };

  return (
    <>
      <Car ref={car} wasm={wasm} spawn={area.spawn} inputs={inputs}>
        <Headlights />
      </Car>
      <ChaseCamera target={car} mode={settings.camera} />
    </>
  );
}

/**
 * The car's dipped beam while the sun is down: one spot from the nose onto the road ahead, until M2's streetlights.
 * By day it is dark rather than gone: a light coming or going makes three recompile every material in the world.
 */
function Headlights() {
  const { day } = useSun();
  const [target] = useState(() => new Object3D());
  return (
    <>
      <primitive object={target} position={[0, 0, 18]} />
      <spotLight position={[0, 0.65, 2.2]} target={target} color="#fff2dc" intensity={day ? 0 : HEADLIGHT.intensity} distance={HEADLIGHT.reach} decay={0} angle={0.5} penumbra={0.5} />
    </>
  );
}

/** Mounted with the area and the car, so once both have loaded: tells tests (and later the garage) the world is ready. */
function WorldReady() {
  useEffect(() => {
    document.body.dataset.worldReady = 'true';
    return () => {
      delete document.body.dataset.worldReady;
    };
  }, []);
  return null;
}
