// Drive out (spec 2026-11-28 §4.2): the roller door behind the car rises, and the car rolls back toward it, over
// DOOR_SECONDS from the press. The picture fades to the drive world once both are done and the world has drawn.
import { useGarage } from '../state/store';

export const DOOR_SECONDS = 2;
/** How far the car rolls back toward the door (m). */
export const ROLL_BACK = 3;

const ease = (x: number) => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * How far the door has risen (0 shut, 1 open) and the car rolled back (m), `seconds` after Drive out: the door first,
 * the car from 0.6 s on. With reduced motion both are where they end, as the garage's other moves are.
 */
export function departure(seconds: number, reducedMotion: boolean): { door: number; roll: number } {
  if (reducedMotion) return { door: 1, roll: ROLL_BACK };
  return { door: ease(seconds / 1.2), roll: ROLL_BACK * ease((seconds - 0.6) / 1.4) };
}

/** The departure as it stands this frame: the door shut and the car in place unless driving out. */
export function departing(): { door: number; roll: number } {
  const { mode, leftAt, reducedMotion } = useGarage.getState();
  return mode === 'drive' ? departure((performance.now() - leftAt) / 1000, reducedMotion) : { door: 0, roll: 0 };
}
