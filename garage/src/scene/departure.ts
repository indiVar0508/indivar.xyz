// Drive out (spec 2026-11-28 §4.2): the roller door behind the car rises, and the car rolls back toward it, over
// DOOR_SECONDS from the press. The picture fades to the drive world once both are done and the world has drawn. Back
// in the garage (Garage, Cancel, or a world that failed to open), the car rolls onto the rollers and the door comes
// down again from wherever they had got to.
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

/** How long the way back takes (s). */
export const RETURN_SECONDS = 2;

/**
 * The way back, `seconds` after it began, from where the departure had got to (`from`): the car rolls forward onto the
 * rollers, then the door comes down. With reduced motion both are home at once.
 */
export function homecoming(seconds: number, from: { door: number; roll: number }, reducedMotion: boolean): { door: number; roll: number } {
  if (reducedMotion) return { door: 0, roll: 0 };
  return { door: from.door * (1 - ease((seconds - 0.6) / 1.4)), roll: from.roll * (1 - ease(seconds / 1.4)) };
}

/** The door and the car this frame: on the way out while driving out, on the way back after, else home. */
export function departing(): { door: number; roll: number } {
  const { mode, leftAt, backAt, reducedMotion } = useGarage.getState();
  const now = performance.now();
  if (mode === 'drive') return departure((now - leftAt) / 1000, reducedMotion);
  if (backAt <= leftAt) return { door: 0, roll: 0 };
  return homecoming((now - backAt) / 1000, departure((backAt - leftAt) / 1000, reducedMotion), reducedMotion);
}
