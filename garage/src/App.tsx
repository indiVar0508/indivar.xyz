import { Canvas } from '@react-three/fiber';
import { lazy, Suspense, useEffect, useState } from 'react';
import { CAMERA_FOV } from './car/shots';
import { DRIVE, QA } from './qa';
import { Scene } from './scene/Scene';
import type { Quality } from './state/quality';
import { useGarage } from './state/store';
import { Hud } from './ui/Hud';
import { Loader } from './ui/Loader';

// The drive world and its physics load only from here, in their own chunk.
const DriveWorld = lazy(() => import('./world').then((world) => ({ default: world.DriveWorld })));

function backToGarage() {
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
  return shown ? <DriveWorld quality={quality} onExit={backToGarage} /> : null;
}

export function App() {
  const quality = useGarage((state) => state.quality);
  if (DRIVE) {
    return (
      <Suspense fallback={null}>
        <QaDriveWorld quality={quality} />
      </Suspense>
    );
  }
  return (
    <>
      <div className="stage">
        <Canvas
          flat
          shadows
          dpr={quality === 'high' ? [1, 2] : [1, 1.5]}
          gl={{ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: QA }}
          camera={{ position: [5.4, 1.55, 5.2], fov: CAMERA_FOV, near: 0.05, far: 60 }}
        >
          <Suspense fallback={null}>
            <Scene />
          </Suspense>
        </Canvas>
      </div>
      <Hud />
      <Loader />
    </>
  );
}
