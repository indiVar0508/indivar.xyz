import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import type { Group } from 'three';
import { departing } from '../scene/departure';
import { useGarage } from '../state/store';
import { isHoodOpen } from '../state/view';
import { hoodAngle, stepHood } from './hood';
import { DRIVE_WHEEL_NODES } from './manifest';
import type { CarRig } from './prepareCar';
import { useCarRig } from './useCarRig';

/** Its children back with the car as it rolls out of the door (Drive out): the car, its engine and its markers. */
export function Rolling({ children }: { children: ReactNode }) {
  const group = useRef<Group>(null);
  useFrame(() => {
    group.current!.position.z = -departing().roll;
  });
  return <group ref={group}>{children}</group>;
}

export function Car({ children }: { children?: (rig: CarRig) => ReactNode }) {
  const rig = useCarRig();
  const progress = useRef(0);
  // The front wheels turn as it rolls back; the rear ones are the rolling road's (drive/Drivetrain.tsx).
  const fronts = useMemo(() => DRIVE_WHEEL_NODES.slice(0, 2).map((name) => rig.root.getObjectByName(name)!), [rig]);

  useFrame((_, dt) => {
    const { view, reducedMotion } = useGarage.getState();
    progress.current = stepHood(progress.current, isHoodOpen(view), dt, reducedMotion);
    rig.hood.rotation.x = hoodAngle(progress.current);
    const turn = -departing().roll / rig.anchors.wheelFL[1];
    for (const wheel of fronts) wheel.rotation.x = turn;
  });

  return (
    <>
      <Rolling>
        <primitive object={rig.root} />
      </Rolling>
      {children?.(rig)}
    </>
  );
}
