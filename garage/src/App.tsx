import { Canvas, useFrame } from '@react-three/fiber';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CAMERA_FOV } from './car/shots';
import { DRIVE, QA } from './qa';
import { DOOR_SECONDS } from './scene/departure';
import { Scene } from './scene/Scene';
import type { Quality } from './state/quality';
import { useGarage } from './state/store';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { FastShaders, ReleaseDfgLut } from './dfgLut';
import { Hud } from './ui/Hud';
import { Loader } from './ui/Loader';
import { RadioDock } from './ui/RadioDock';

// The drive world and its physics load only from here, in their own chunk. React keeps a failed load's error, so after
// one the next Drive out starts a new one.
const loadWorld = () => import('./world').then((world) => ({ default: world.DriveWorld }));
let DriveWorld = lazy(loadWorld);
// The loading screen over the open door: the world chunk's, loaded the same way, so the garage's stays small.
const loadLoading = () => import('./world').then((world) => ({ default: world.WorldLoading }));
const WorldLoading = lazy(loadLoading);

/** How long the picture takes to fade to black, and back (ms): as `.curtain` in hud.css. */
const FADE_MS = 400;

/** `?qa&drive`'s Garage button: the page again, without `drive`. */
function leaveQaWorld() {
  const url = new URL(location.href);
  url.searchParams.delete('drive');
  location.assign(url);
}

/** `?qa&drive`: the drive world on its own, which tests can take away and bring back (`window.garageDrive`). */
function QaDriveWorld({ quality }: { quality: Quality }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    Object.assign(window, { garageDrive: { mount: () => setShown(true), unmount: () => setShown(false) } });
  }, []);
  return shown ? <DriveWorld quality={quality} onExit={leaveQaWorld} /> : null;
}

/** Calls `onDrawn` once the canvas has drawn its first frame. */
function Drawn({ onDrawn }: { onDrawn: () => void }) {
  const first = useRef(true);
  useFrame(() => {
    if (!first.current) return;
    first.current = false;
    requestAnimationFrame(onDrawn);
  });
  return null;
}

function worldFailed(error: unknown) {
  DriveWorld = lazy(loadWorld);
  console.error('The drive world failed to open:', error);
  useGarage.getState().backToGarage('Couldn’t load Mumbai. Check your connection and try again.');
}

/**
 * The garage, and Drive out (spec 2026-11-28 §4): one canvas at a time, and the radio playing on across both. Drive out raises the door while the world
 * loads, hidden, behind the garage; once the door is up and the world has drawn, the picture fades to black, the
 * garage's canvas and HUD go, and the world fades in. Garage fades back the same way. A world that fails to open
 * leaves the garage as it was, with a short message in the dock.
 */
export function App() {
  const quality = useGarage((state) => state.quality);
  const mode = useGarage((state) => state.mode);
  const leftAt = useGarage((state) => state.leftAt);
  const reducedMotion = useGarage((state) => state.reducedMotion);
  const worldProgress = useGarage((state) => state.worldProgress);
  const coveredTop = useGarage((state) => state.coveredTop);
  // Each the Drive out (its leftAt) it happened for: the door is up; the world has drawn.
  const [doorUp, setDoorUp] = useState(-1);
  const [drawn, setDrawn] = useState(-1);
  const [arrived, setArrived] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    if (mode !== 'drive') return;
    const timer = setTimeout(() => setDoorUp(leftAt), reducedMotion ? 0 : leftAt + DOOR_SECONDS * 1000 - performance.now());
    return () => clearTimeout(timer);
  }, [mode, leftAt, reducedMotion]);

  const out = mode === 'drive' && !arrived && doorUp === leftAt && drawn === leftAt;
  // The door is up and the world has not drawn yet: the city is still coming in behind it.
  const loading = mode === 'drive' && doorUp === leftAt && drawn !== leftAt;
  useEffect(() => {
    if (!out) return;
    setDark(true);
    const timer = setTimeout(() => setArrived(true), FADE_MS);
    // Arrived (or failed on the way): the curtain lifts.
    return () => {
      clearTimeout(timer);
      setDark(false);
    };
  }, [out]);

  const back = mode === 'garage' && arrived;
  useEffect(() => {
    if (!back) return;
    setDark(true);
    // The garage comes back under the curtain, which lifts once it has drawn.
    const timer = setTimeout(() => setArrived(false), FADE_MS);
    return () => clearTimeout(timer);
  }, [back]);

  // The radio is mounted here once, outside both canvases' trees, so it plays on through Drive out and back: its
  // YouTube iframe is never moved in the page (that would reload it), only placed by CSS for the garage or the world.
  if (DRIVE) {
    return (
      <>
        <Suspense fallback={null}>
          <QaDriveWorld quality={quality} />
        </Suspense>
        <RadioDock />
      </>
    );
  }
  const { backToGarage, setWorldProgress } = useGarage.getState();
  return (
    <>
      {(mode === 'drive' || arrived) && (
        <ErrorBoundary onError={worldFailed}>
          <Suspense fallback={null}>
            <DriveWorld quality={quality} waiting={!arrived} onReady={() => setDrawn(leftAt)} onProgress={setWorldProgress} onExit={backToGarage} />
          </Suspense>
        </ErrorBoundary>
      )}
      {!arrived && (
        <>
          <div className="stage">
            <Canvas
              flat
              shadows
              dpr={quality === 'high' ? [1, 2] : [1, 1.5]}
              gl={{ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: QA }}
              camera={{ position: [5.4, 1.55, 5.2], fov: CAMERA_FOV, near: 0.05, far: 60 }}
            >
              <FastShaders />
              <Suspense fallback={null}>
                <Scene />
                <Drawn onDrawn={() => setDark(false)} />
                <ReleaseDfgLut />
              </Suspense>
            </Canvas>
          </div>
          <Hud />
        </>
      )}
      <Loader />
      {loading && (
        <Suspense fallback={null}>
          <WorldLoading progress={worldProgress} coveredTop={coveredTop} onCancel={() => backToGarage()} />
        </Suspense>
      )}
      <RadioDock />
      <div className={dark ? 'curtain is-dark' : 'curtain'} aria-hidden="true" />
    </>
  );
}
