import { useFrame, useThree } from '@react-three/fiber';
import { resolveWorldTime, useSun, World } from '@runek/core';
import { Suspense, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ACESFilmicToneMapping, Object3D, type Group } from 'three';
import { audio } from '../audio/controller';
import { engineLive } from '../audio/engineSound';
import { DRIVE_IO, P60_CONSTANT } from '../engine/p60';
import { FastShaders, ReleaseDfgLut } from '../dfgLut';
import { QA, pointLights } from '../qa';
import type { Quality } from '../state/quality';
import { abortLoads, Area, area, resetStreamFailures, setReadyTier, useArea, useAreaFile, useStreamFailures, type Focus } from './Area';
import { unpinWorldView, useWorldView } from './worldView';
import { shiftPulses } from './qa';
import { pageEngine } from './pageEngine';
import { Car, DrivePhysics, type CarHandle } from './Car';
import { WATER_LEVEL } from './format';
import { detailPolicy, OCEAN_SIZE, fogTierFor, setHaze } from './haze';
import { CAMERA_NEAR } from './startView';
import { HazeWatch } from './hazeWatch';
import { CutoffPass } from './Cutoffs';
import { BayBoats } from './BayBoats';
import { Classes, classesAsked } from './composition';
import { LampLights, createLampState, type LampState } from './components/StreetLights';
import { Moon } from './components/Moon';
import { mark } from './driveMarks';
import { loadEvent, startTrip, watchProgress } from './loadMarks';
import type { LoadProgress } from './loadProgress';
import { lampLevel, liveHours, night, nightTier, starLevel, starTarget } from './night';
import { poleSun } from './components/poleShadow';
import { contactDarkness, groundingAt } from './components/contactShadow';
import { DAY_FOG, envKey, presetFor, sunlightOf, type FogTier, type SkyPreset } from './sky/presets';
import { envBaker, bakedEnv, type EnvBaker } from './sky/environment';
import { ProgramInventory } from './programInventory';
import { CompileWorld } from './CompileWorld';
import { createCompileGate, type CompileGate } from './compileGate';
import { windowLevel } from './windows';
import { driveIo, STEP } from './carPhysics';
import { ChaseCamera } from './ChaseCamera';
import { consumeActions, createKeys, createPad, createTouch, holdToTurn, mergeInputs, rampKeys, restSource, writeInputs, type PadState, type TouchState } from './input';
import { createRamps } from './ramps';
import { useWorldQa } from './qa';
import { LightRig } from './runek/LightRig';
import { Ocean } from './runek/Ocean';
import { Particles, type ParticlesHandle } from './runek/Particles';
import { Sky } from './runek/Sky';
import { Credit } from './ui/Credit';
import { Hud, type Dash } from './ui/Hud';
import { DEFAULT_SETTINGS, Settings, type DriveSettings, type TimeOfDay } from './ui/Settings';
import { TouchControls } from './ui/TouchControls';
import { trafficGate } from './traffic/gate';
import { Traffic } from './traffic/Traffic';
import { Effects } from './Effects';
import { trafficFromQuery, trafficTarget } from './traffic/setting';

/** The settings' times of day, as runek's `<World>` takes them: a pinned clock. Live's is worked out from the real sun (`liveHours`). */
const CLOCKS: Record<TimeOfDay, { time?: string }> = {
  // Runek's clock has no place and one sun path, so the pinned presets give it the hour whose light they imitate: golden
  // hour is late afternoon (its own sun direction, not runek's, does the lighting), Day is 16:00, Night is 21:00.
  golden: { time: '17:30' },
  day: { time: '16:00' },
  night: { time: '21:00' },
  live: {},
};

/** A runek clock for hours 0 to 24: "HH:MM". */
function clockOf(hours: number): { time: string } {
  const minutes = Math.min(Math.floor(hours * 60), 24 * 60 - 1);
  return { time: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` };
}

// The fog, its colour and the camera's far plane all come from the time of day's preset (sky/presets.ts): by day the fog
// ends inside the ocean patch (400 m, following the camera), so its edge and the world's are never seen; at night it
// reaches across the bay (3.5 km), so the necklace of lamps shows from afar, and the ocean's far plane, in the same
// colours, goes on to the horizon. The far plane is past the fog either way.
/** The headlights' brightness and reach (m). Their light doesn't fall off with distance inside the reach, so the road
 *  under the bumper camera isn't a glare and the road ahead isn't dark. */
const HEADLIGHT = { intensity: 3, reach: 70 };

/** A world opening tries again what failed to load for the last one. */
function retryLoads() {
  area.retry();
  pageEngine.retry();
  resetStreamFailures();
}

/** How many worlds are mounted: a world that closes aborts what is still loading, unless React is only remounting it (StrictMode). */
let mounted = 0;
function useAbortLoadsOnClose() {
  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      setTimeout(() => mounted === 0 && abortLoads(), 0);
    };
  }, []);
}

/** A small notice when streamed tiles failed for good: the world is still drivable. */
function StreamNotice() {
  return useStreamFailures() > 0 ? (
    <p className="drive-notice" role="status">
      Part of the city didn’t load
    </p>
  ) : null;
}

/** The settings as the driver last left them, so the world opens that way again within a visit. */
let remembered: DriveSettings = { ...DEFAULT_SETTINGS, traffic: (QA && trafficFromQuery(location.search)) || DEFAULT_SETTINGS.traffic };

/** The time of day the drive last opened with: the loading screen names it while the city comes in. */
export const driveTime = (): TimeOfDay => remembered.time;

/** How far the world has come: loading, its shaders compiled (R38), or its first frame drawn. */
type Stage = 'loading' | 'compiled' | 'drawn';

type DriveWorldProps = {
  quality: Quality;
  onExit: () => void;
  /** Loading behind the garage while its door goes up: hidden, and still once it has drawn, until it's driven into. */
  waiting?: boolean;
  /** The curtain has lifted for this world: input and sound are allowed (before that it may paint under black). */
  arrived?: boolean;
  /** Told once the world has drawn its first frame. */
  onReady?: () => void;
  /** Told how far it has loaded, stage by stage, as it loads (loadProgress.ts). */
  onProgress?: (progress: LoadProgress) => void;
};

/**
 * The drive world: its own full-screen canvas inside runek's `<World>`, with the baked area, the car on its fixed-step
 * physics and the camera after it, and over it the HUD, the settings, the touch controls and OpenStreetMap's credit.
 * `quality` is the garage's tier; `onExit` is the HUD's Garage button. The canvas draws nothing until the world's
 * shaders have compiled off the main thread (R38), and the world is live (driven, heard, drawn each frame) from its
 * first frame unless it is `waiting`, and until Garage.
 */
export function DriveWorld({ quality, onExit, waiting = false, arrived = true, onReady, onProgress }: DriveWorldProps) {
  // A world opening tries again what failed for the last one, and chooses its opening view afresh (the drive may open
  // in the other orientation than the drive it follows).
  useState(() => {
    unpinWorldView();
    retryLoads();
    // QA's shift count is this world's: nothing pressed behind the curtain reaches the gearbox (C1 fix 5, round 2).
    shiftPulses.count = 0;
  });
  useAbortLoadsOnClose();
  // Where the car is: streaming goes nearest it first.
  const [focus] = useState<{ current: [number, number, number, number] | null }>(() => ({ current: null }));
  // A failure the world finds outside a render (its WebGL context lost, its shaders not compiling) goes to the error
  // boundary around it, as a failed load does: thrown from here.
  const [failure, setFailure] = useState<unknown>(null);
  const [stage, setStage] = useState<Stage>('loading');
  const [exiting, setExiting] = useState(false);
  // `arrived` is permission to take keys and sound; painting is not gated on it. The world draws from the moment its
  // shaders are compiled — hidden behind the garage, then under the black curtain — so the picture is already there when
  // the curtain lifts (C1 fix 5); only input and audio wait for the reveal.
  const live = stage === 'drawn' && arrived && !exiting;
  const [settings, setSettings] = useState(remembered);
  useEffect(() => {
    remembered = settings;
  }, [settings]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // One per visit to the world, so no finger held when it closed is still down when it opens again.
  const [touch] = useState(createTouch);
  // L2: the world's one compile owner. WorldReady asks it to finish and waits for its first frame.
  const [compileGate] = useState(createCompileGate);
  const [dash] = useState<Dash>(() => ({ kmh: 0, rpm: 0, gear: 0 }));
  // The drive's one particle field (S6): mounted with the world's other effect layers, before the compile gate, so its
  // program and sprite are linked and uploaded before the reveal (its spawn API is handed to <Driving>).
  const particles = useRef<ParticlesHandle>(null);
  const toggleCamera = useCallback(() => setSettings((settings) => ({ ...settings, camera: settings.camera === 'chase' ? 'bumper' : 'chase' })), []);
  const toggleSettings = useCallback(() => setSettingsOpen((open) => !open), []);
  // Live is read afresh each minute: its clock, its sun and moon, and its palette through dusk.
  const tick = useMinute(settings.time === 'live');
  const clock = useMemo(() => (settings.time === 'live' ? clockOf(liveHours(new Date())) : CLOCKS[settings.time]), [settings.time, tick]);
  // Fixed for this world: the night's light count sizes the light pool and the lamps' slots, and the haze's own tier sets its
  // fog, the ocean's patch and every cutoff (G2). The garage's frame monitor can still drop the tier while the world loads
  // behind the door, so this is read once.
  const [device] = useState(() => {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const fog = fogTierFor(quality, coarse);
    // The ready set's distance is this tier's (G2 fix 2), and the area may already be loading: it is told before anything
    // below renders (this runs first, and the area's own tile list is worked out after area.json has arrived).
    setReadyTier(fog);
    return { tier: nightTier(quality, coarse), fog };
  });
  const { tier } = device;
  // Everything light: the sun and moon directions, the colours, the exposure, the fog, the lamps, the windows, the sea.
  const preset = useMemo(() => presetFor(settings.time, new Date(), device.fog), [settings.time, tick, device]);
  // The distances the fog sets for what isn't drawn (a tile's detail, the lamps' blocks), before the first frame draws.
  // From the preset's OWN darkness and fog, never from the eased `night.value` (G2 fix 1): the fog turns over at once, and
  // a day rule left running on the night's fog would draw the whole city for as long as the ease takes.
  const detail = useMemo(() => detailPolicy(preset.dark, preset.fog, DAY_FOG[device.fog]), [preset, device]);
  useLayoutEffect(() => setHaze(detail), [detail]);
  // The light-budget experiment (?pointLights=n): the pooled point lights, never part of the shipped look unless asked.
  const [lightCount] = useState(() => pointLights() ?? tier.lights);
  const [lampState] = useState<LampState>(createLampState);
  const compiled = useCallback(() => setStage((now) => (now === 'loading' ? 'compiled' : now)), []);
  const drawn = useCallback(() => {
    // L1: the first frame is drawn, and the load is at its end.
    loadEvent({ kind: 'frame' });
    setStage('drawn');
    onReady?.();
  }, [onReady]);
  const exit = () => {
    setExiting(true);
    onExit();
  };

  // A lost WebGL context (a phone short of GPU memory, a GPU reset) means nothing more is drawn, and a world still
  // compiling would never be ready. Heard from the stage, capturing, so from the moment the canvas exists. R3F loses the
  // context on purpose as the world closes, after this has stopped listening.
  const stageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const stage = stageRef.current!;
    const lost = () => setFailure(new Error('The drive world lost its WebGL context'));
    stage.addEventListener('webglcontextlost', lost, true);
    return () => stage.removeEventListener('webglcontextlost', lost, true);
  }, []);

  if (failure) throw failure;
  return (
    <div ref={stageRef} className="stage" style={waiting ? { visibility: 'hidden' } : undefined}>
      <LoadProgressReport onProgress={onProgress} />
      {/* The canvas suspends on its own (Rapier, the area, the car), without hiding the HUD and the credit. */}
      <Suspense fallback={null}>
        <World
          {...clock}
          paused={stage === 'loading' || exiting || (stage === 'drawn' && waiting)}
          lights={false}
          fog={preset.fog}
          lightBudget={{ point: lightCount, spot: 0 }}
          dpr={quality === 'high' ? [1, 1.5] : [0.75, 1]}
          preserveDrawingBuffer={QA}
        >
          {/* The one tone mapping for the drive, and the exposure of the preset: both before anything compiles. */}
          <ToneMapping exposure={preset.exposure} />
          {/* Before anything compiles (the environment's first bake included): no synchronous shader checks off QA (G1 fix 9). */}
          <FastShaders />
          {/* S2's composition pass (QA only): with `?classes`, the opening view in flat colours, to be counted. */}
          {classesAsked() && <Classes />}
          {/* The sky's colour behind everything, and the fog's: Sky's own (attached to its wrapper, not the scene) leaves the canvas clear. */}
          <color attach="background" args={[preset.fog.color]} />
          {/* The environment the PBR materials reflect: one PMREM, baked before the first compile and kept. */}
          <SkyEnvironment preset={preset} />
          <AroundCamera>
            <Sky sunPosition={at100(preset.sun.direction)} turbidity={preset.sky.turbidity} rayleigh={preset.sky.rayleigh} mieCoefficient={preset.sky.mieCoefficient} stars={preset.stars} starFade={starLevel} />
          </AroundCamera>
          <LightRig
            shadows={false}
            sunPosition={at100(preset.key.direction)}
            sunColor={preset.key.color}
            sunIntensity={preset.key.intensity}
            ambient={preset.ambient.intensity}
            ambientColor={preset.ambient.color}
            hemisphere={preset.hemisphere.intensity}
            skyColor={preset.hemisphere.sky}
            groundColor={preset.hemisphere.ground}
          />
          <Atmosphere preset={preset} />
          <CameraRange far={preset.far} />
          <Moon moon={preset.moon} />
          <Sea preset={preset} tier={device.fog} />
          <Particles ref={particles} seed={20261219} />
          <LampLights count={tier.lights} state={lampState} />
          <ReleaseDfgLut />
          <ProgramInventory />
          <CompileWorld gate={compileGate} />
          <DrivePhysics>
            <Suspense fallback={null}>
              {/* The camera first, then the city: both subscribe their per-frame work in mount order, and the fog's cutoffs
                  (a tile's detail, the lamps' blocks) must be measured against THIS frame's camera — one frame behind, and a
                  cutoff whose camera whipped round reveals geometry the haze has not yet hidden (G2, haze.ts). */}
              <Driving live={live} focus={focus} settings={settings} traffic={trafficTarget(settings.traffic, quality)} touch={touch} dash={dash} onCamera={toggleCamera} onSettings={toggleSettings} dark={preset.dark} particles={particles} />
              <Area streaming={stage === 'drawn' && !exiting} focus={focus} lights={{ state: lampState, tier }} />
              {/* The cutoffs run in one pass, after the camera has moved; the recorder after that, so it sees this frame's cutoffs (G2 fix 3). */}
              <CutoffPass />
              {/* The bay's boats come after the camera and the cutoffs: they are placed from this frame's camera (BayBoats.tsx). */}
              <BayBoats />
              {QA && <HazeWatch />}
              <WorldReady gate={compileGate} onCompiled={compiled} onDrawn={drawn} onFailed={setFailure} />
            </Suspense>
          </DrivePhysics>
        </World>
      </Suspense>
      {arrived && (
        <>
          <Hud dash={dash} settingsOpen={settingsOpen} onSettings={toggleSettings} onExit={exit} />
          {settingsOpen && <Settings settings={settings} quality={quality} onChange={setSettings} onClose={() => setSettingsOpen(false)} />}
          <TouchControls touch={touch} onCamera={toggleCamera} />
          <Credit />
          <StreamNotice />
        </>
      )}
    </div>
  );
}

/** A number that goes up every minute while `on`: what makes Live's moon and dusk move. */
function useMinute(on: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((now) => now + 1), 60_000);
    return () => clearInterval(timer);
  }, [on]);
  return tick;
}

/**
 * Writes the preset into the uniforms the world's shaders read: how dark it is (`night`), the lamps' brightness
 * (`lampLevel`, from the preset, never from the fog or the daylight factor), the lit windows' share and glow
 * (`windowLevel`) and how far the night's stars have come up (`starLevel`). The first preset is set at once; after that
 * they follow smoothly, so a change of time of day never pops. Uniforms only: no material is rebuilt and no program is
 * linked.
 *
 * The sun's direction goes to the posts' projected shadows (C1 fix 4) as it is: a shadow belongs to the light that
 * casts it, and easing it would drag the shadows across the ground behind the key light. It is written when the preset
 * changes, not every frame (C1 fix C round 2): a render with the same preset did not move the sun.
 *
 * The lamps' own share of their light is `night` itself rather than a second copy of it (C1 fix C round 2): both are
 * written from the same preset, start at the same value and ease the same way, so they could only ever differ by
 * accident.
 */
function Atmosphere({ preset }: { preset: SkyPreset }) {
  const first = useRef(true);
  const aim = (): void => {
    const [x, y, z] = preset.sun.direction;
    [poleSun.x, poleSun.y, poleSun.z] = [x, y, z];
    contactDarkness.value = groundingAt(preset.dark);
  };
  if (first.current) {
    first.current = false;
    night.value = preset.dark;
    lampLevel.value = preset.lamps;
    windowLevel.share.value = preset.windows.share;
    windowLevel.glow.value = preset.windows.glow;
    starLevel.value = starTarget(preset.dark);
    aim();
  }
  // The sun and the grounding belong to the preset: aimed once when it changes, and never per frame.
  useLayoutEffect(aim, [preset]);
  useFrame((_, dt) => {
    const k = Math.min(1, dt * 4);
    const ease = (current: number, target: number): number => {
      const next = current + (target - current) * k;
      return Math.abs(target - next) < 0.002 ? target : next;
    };
    night.value = ease(night.value, preset.dark);
    lampLevel.value = ease(lampLevel.value, preset.lamps);
    windowLevel.share.value = ease(windowLevel.share.value, preset.windows.share);
    windowLevel.glow.value = ease(windowLevel.glow.value, preset.windows.glow);
    starLevel.value = ease(starLevel.value, starTarget(preset.dark));
  });
  return null;
}

/** A direction as the position of a light a hundred metres off: Sky's sun position and a directional light both take one. */
const at100 = (direction: [number, number, number]): [number, number, number] => [direction[0] * 100, direction[1] * 100, direction[2] * 100];

/** The drive's one tone mapping: ACES, chosen against AgX in screenshots (see task G1's report). It is set before any
 *  material compiles; only the exposure follows the preset, and that is a uniform, so nothing is ever linked again. */
function ToneMapping({ exposure }: { exposure: number }) {
  const gl = useThree((state) => state.gl);
  useLayoutEffect(() => {
    gl.toneMapping = ACESFilmicToneMapping;
    gl.toneMappingExposure = exposure;
  }, [gl, exposure]);
  return null;
}

/**
 * The environment map (M3 §3): a PMREM of a small gradient dome, set as `scene.environment`, so the car's paint and glass
 * and every other PBR material reflect a sky rather than a black void. It is baked before the first compile, at a fixed
 * size and format (two 64² cubes into two RGBA half-float PMREMs, written alternately), and kept for every preset: a
 * change of preset only re-bakes its content into the same size and format, so the program keys never move. Live
 * re-bakes at most once a minute, because that is how often its preset is re-read.
 */
function SkyEnvironment({ preset }: { preset: SkyPreset }) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const baker = useRef<EnvBaker | null>(null);
  const baked = useRef<string | null>(null);
  const { env, lightDirection } = preset;
  const key = envKey(preset);
  useLayoutEffect(() => {
    // A layout effect, so the scene has its environment before CompileWorld's first compile starts.
    baker.current ??= envBaker(gl);
    scene.environmentIntensity = preset.environment;
    // The scene's own strength, for the car's paint (C1 fix C round 2): with an explicit `envMap` three no longer applies
    // it, so the paint has to reproduce it and then its own night boost on top.
    bakedEnv.intensity = preset.environment;
    if (baked.current === key) return;
    baked.current = key;
    scene.environment = baker.current.update(env, lightDirection);
    // Published for the car's paint, which binds it explicitly (C1 fix C round 2): three overrides a material's
    // `envMapIntensity` with `scene.environmentIntensity` whenever the material has no `envMap` of its own.
    bakedEnv.texture = scene.environment;
    bakedEnv.version++;
  }, [gl, scene, key, env, lightDirection, preset.environment]);
  useEffect(
    () => () => {
      scene.environment = null;
      baker.current?.dispose();
      baker.current = null;
      baked.current = null;
      // The car's paint held this texture explicitly: drop it with the world that baked it.
      bakedEnv.texture = null;
      bakedEnv.version++;
    },
    [gl, scene],
  );
  return null;
}

/** The camera's near and far planes (the world is 4 km across, and at night seen across the bay). */
function CameraRange({ far }: { far: number }) {
  const camera = useThree((state) => state.camera);
  useLayoutEffect(() => {
    Object.assign(camera, { near: CAMERA_NEAR, far });
    camera.updateProjectionMatrix();
  }, [camera, far]);
  return null;
}

/**
 * The sea, from the preset: its palette and the sky's tint on it, and the glint's colour, tightness and ripple — the warm
 * sun path by day, the cool moon's path on the bay at night (the moon's path is longer and broken up by `glintRipple`).
 * The Ocean writes these into its own uniforms each frame, so a change of preset never rebuilds its material.
 * Its patch is sized from the tier's haze (G2): past the day's fog's end, so its edge is never seen inside the haze, and
 * larger on a desktop, whose fog reaches further.
 */
function Sea({ preset, tier }: { preset: SkyPreset; tier: FogTier }) {
  const { sea } = preset;
  const side = OCEAN_SIZE[tier];
  // How much of the light on the water is the sun's (SF2fix): the silt at the stones and the lift through a crest are
  // sunlight, so the night preset — whose key light is the moon — turns them off (sky/presets.ts's sunlightOf).
  const sunlight = sunlightOf(preset);
  // The foam breaks on the sea face's outer edge (area.json's third line), so the water shader needs that line. The file is
  // read without suspending: before it arrives the water is drawn without foam, and the line is written into the shader's
  // uniforms when it does (Ocean's own effect).
  const file = useAreaFile();
  return (
    <Ocean
      position={[0, WATER_LEVEL, 0]}
      size={[side, side]}
      segments={tier === 'phone' ? 160 : 200}
      colorDeep={sea.deep}
      colorShallow={sea.shallow}
      skyColor={sea.tint}
      sunPosition={preset.lightDirection}
      glintColor={sea.glint}
      glintPower={sea.glintPower}
      glintStrength={sea.glintStrength}
      glintRipple={sea.glintRipple}
      ripple={sea.ripple}
      shore={file?.seaface?.revetment}
      foamColor={sea.foam}
      foamStrength={sea.foamStrength}
      sunlight={sunlight}
    />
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

/**
 * The keyboard, listening on the window while the world is live (not while the garage still has the keys). It is a
 * layout effect, so the listener is attached in the commit that makes the world live: no frame exists in which the
 * world is live but its keys are not yet its own (the reveal is one commit, not two).
 */
function useKeys(live: boolean) {
  const keys = useRef<ReturnType<typeof createKeys> | null>(null);
  useLayoutEffect(() => {
    if (!live) return;
    const listening = createKeys(window);
    keys.current = listening;
    return () => {
      listening.dispose();
      keys.current = null;
    };
  }, [live]);
  return keys;
}

/**
 * The engine's sound while driving (spec §6.3, R40). When the world goes live the page's car takes the engine over at
 * the revs the worklet's own engine last reported, and from then each frame the sound follows the page's: rpm, load,
 * gear, pedal, spark cut and clutch. The sound gets its own engine back (follow null, in neutral) when the world stops
 * being live (Garage, or closing) and when the tab hides. It follows only an engine that is running, so never one
 * that has been stopped.
 */
function useEngineSound(car: RefObject<CarHandle | null>, live: boolean) {
  const following = useRef(false);
  useEffect(() => {
    if (!live) return;
    car.current?.sim.wasm.drive_start(engineLive.status === 'running' ? engineLive.rpm : 0);
    const release = () => {
      if (following.current) audio.follow(null);
      following.current = false;
    };
    const hidden = () => document.hidden && release();
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      release();
    };
  }, [car, live]);

  // After the frame's physics steps.
  useFrame(() => {
    const sim = car.current?.sim;
    if (!live || !sim || document.hidden || engineLive.status !== 'running') return;
    const io = driveIo(sim);
    audio.follow({ rpm: io[DRIVE_IO.rpm]!, load: io[DRIVE_IO.load]!, gear: io[DRIVE_IO.gear]!, throttle: io[DRIVE_IO.pedal]!, cut: io[DRIVE_IO.cut]! > 0, clutch: io[DRIVE_IO.clutch]! });
    following.current = true;
  }, -1);
}

const firstPad = () => (typeof navigator.getGamepads === 'function' ? (navigator.getGamepads().find((pad) => pad !== null) ?? null) : null);

type DrivingProps = { live: boolean; focus: Focus; settings: DriveSettings; traffic: number; touch: TouchState; dash: Dash; onCamera: () => void; onSettings: () => void; dark: number; particles: RefObject<ParticlesHandle | null> };

/**
 * The car at the area's spawn, driven by the keyboard, a gamepad and the touch controls (merged once a physics step),
 * the camera after it, and the keys that aren't driving: C the camera, R back on the road, Esc the settings. Each
 * frame it writes what the HUD shows into `dash`, and while `live` the engine's sound follows it.
 */
function Driving({ live, focus, settings, traffic, touch, dash, onCamera, onSettings, dark, particles }: DrivingProps) {
  const { area } = useArea();
  const wasm = use(pageEngine.get());
  // L1: p60 is up, and with it the car's rig. It gets a mark of its own rather than a stage count: it can only mount
  // once the area's Suspense has resolved, so counting it in the physics stage would hold the waterfront's label (and its
  // tiles) behind the very wait they are about.
  useEffect(() => mark('engine'), []);
  const car = useRef<CarHandle>(null);
  const keys = useKeys(live);
  const readPad = useMemo(createPad, []);
  const pad = useRef<PadState | null>(null);
  // The pad is only read while the world is live: behind the garage's curtain the car is not being driven, and a bumper
  // the player pressed and let go there must not be a shift waiting for the first live step (C1 fix 5, round 2). The
  // clear runs in a layout effect, before the frame that first reads the pad (a passive effect can land after it).
  useLayoutEffect(() => {
    if (!live) return;
    pad.current = null;
    readPad.clear();
  }, [live, readPad]);
  useWorldQa(car, live, keys);
  useEngineSound(car, live);

  // Before the frame's physics steps.
  useFrame(() => {
    pad.current = live ? readPad(firstPad()) : null;
    const touched = consumeActions({ state: touch });
    if (!keys.current) return;
    for (const action of [...consumeActions(keys.current), ...touched]) {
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
    const body = car.current?.body;
    if (body) {
      const [at, speed] = [body.translation(), body.linvel()];
      const here = (focus.current ??= [0, 0, 0, 0]);
      [here[0], here[1], here[2], here[3]] = [at.x, at.z, speed.x, speed.z];
    }
  }, -1);

  const auto = settings.gearbox === 'automatic' ? 1 : 0;
  const assists = settings.assists;
  // The keyboard's ramped source: one fixed step each, and the same object throughout (see input.ts).
  const ramps = useMemo(createRamps, []);
  const keyed = useMemo(restSource, []);
  const turn = useMemo(() => ({ stopped: wasm.p60_constant(P60_CONSTANT.stoppedSpeed), pedal: wasm.p60_constant(P60_CONSTANT.turnPedal) }), [wasm]);
  const inputs = (io: Float32Array) => {
    // The state is the last step's: how fast the car goes, and which way the automatic box has it.
    const car = { speed: io[DRIVE_IO.speed]!, backward: io[DRIVE_IO.backward] === 1 };
    if (keys.current) {
      const keyboard = rampKeys(keys.current.state, ramps, keyed, STEP, assists);
      const inputs = holdToTurn(mergeInputs(keyboard, pad.current, touch), touch, car, turn);
      // QA: a shift pulse the car is given, from any source (seams.spec: none comes from behind the curtain, C1 fix 5).
      if (QA && inputs.shift !== 0) shiftPulses.count++;
      writeInputs(io, inputs);
    }
    io[DRIVE_IO.auto] = auto;
    io[DRIVE_IO.assists] = assists ? 1 : 0;
  };

  return (
    <>
      <Car ref={car} wasm={wasm} spawn={area.spawn} inputs={inputs} dark={dark}>
        <Headlights />
      </Car>
      <Traffic car={car} target={traffic} live={live} />
      <Effects car={car} particles={particles} />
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

/**
 * Reports the drive's loading progress up to App (L1): the stage, how far it has come, and what it waits for. It opens
 * the trip the marks and the bar count from, then hands on every stage event; mounted outside the canvas's Suspense, so
 * it is listening before anything the world waits for has begun. With no `onProgress` (`?qa&drive`) it only marks.
 */
function LoadProgressReport({ onProgress }: { onProgress?: (progress: LoadProgress) => void }) {
  // The view is the world's own, pinned from the canvas R3F has measured (C1 fix 1, round 2). It is null until that
  // canvas has been measured: the bar counts nothing until the world's view exists, rather than naming the window's.
  const view = useWorldView();
  useEffect(() => {
    if (!view) return;
    onProgress?.(startTrip(view));
    return watchProgress((progress) => onProgress?.(progress));
  }, [onProgress, view]);
  return null;
}

/**
 * Mounted with the area and the car, so once both have loaded, while the world is still paused: tells L2's compile owner
 * that every source is mounted, waits for it to drain (one family, then one texture, a frame), then waits for that first
 * frame and tells the garage, and tests (`data-world-ready`), it has drawn.
 */
function WorldReady({ gate, onCompiled, onDrawn, onFailed }: { gate: CompileGate; onCompiled: () => void; onDrawn: () => void; onFailed: (error: unknown) => void }) {
  const first = useRef(true);
  const queued = useRef<number | null>(null);
  useEffect(() => {
    let mounted = true;
    gate.requestComplete();
    gate.done.then(
      () => mounted && onCompiled(),
      (error: unknown) => mounted && onFailed(error),
    );
    return () => {
      mounted = false;
      // The first frame's callback is queued before it runs: a world closed in between must not publish readiness for a
      // canvas that is gone (and must not overwrite the next world's `worldReady`).
      if (queued.current !== null) {
        cancelAnimationFrame(queued.current);
        queued.current = null;
      }
      delete document.body.dataset.worldReady;
    };
  }, [gate, onCompiled, onFailed]);
  useFrame(() => {
    // Not before traffic has its first snapshot (a few seconds at most), so the cars aren't seen to pop in.
    if (!first.current || !trafficGate.ready(performance.now())) return;
    first.current = false;
    // This frame's picture is drawn right after the callbacks: say so on the next.
    queued.current = requestAnimationFrame(() => {
      queued.current = null;
      document.body.dataset.worldReady = 'true';
      onDrawn();
    });
  });
  return null;
}
