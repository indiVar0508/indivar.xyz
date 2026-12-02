import { useFrame } from '@react-three/fiber';
import { useRef, type ReactNode } from 'react';
import { useGarage } from '../state/store';
import { isHoodOpen } from '../state/view';
import { hoodAngle, stepHood } from './hood';
import type { CarRig } from './prepareCar';
import { useCarRig } from './useCarRig';

export function Car({ children }: { children?: (rig: CarRig) => ReactNode }) {
  const rig = useCarRig();
  const progress = useRef(0);

  useFrame((_, dt) => {
    const { view, reducedMotion } = useGarage.getState();
    progress.current = stepHood(progress.current, isHoodOpen(view), dt, reducedMotion);
    rig.hood.rotation.x = hoodAngle(progress.current);
  });

  return (
    <>
      <primitive object={rig.root} />
      {children?.(rig)}
    </>
  );
}
