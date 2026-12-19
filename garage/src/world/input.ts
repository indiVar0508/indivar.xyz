// Drive controls as plain state (spec 2026-11-28 §4): a keyboard, a gamepad and a touch screen each fill a state of
// their own, and mergeInputs folds the three into the one `Inputs` the car takes each physics step (writeInputs puts
// it in the page engine's drive_io). Nothing here needs React or a browser's globals, so the tests run on an
// EventTarget and plain objects.
//
// The keyboard is the digital one, so its steer, throttle and brake go through ramps.ts first (rampKeys, once a fixed
// step, before the merge): a key is a switch, a hand is not. The pad and the touch screen are analogue and pass
// straight through, and with the assists off there are no ramps at all.
//
// Conventions (the crate's, crates/p60/src/car.rs): steer +1 yaws the car left, so A and the left arrow give +1; the
// crate scales steering by speed, so nothing here does. Reverse is the crate's too (its automatic box engages R when
// the brake is held at a standstill), so S is simply the brake. A gear shift is a pulse: +1 or -1 for one step.

import { DRIVE_IO } from '../engine/p60';
import type { Ramps } from './ramps';

/** What the car takes each step (drive_io slots 0-4; `auto`, slot 5, is the settings' gearbox choice, and `assists`,
 *  slot 6, which the drive world writes each step too). */
export type Inputs = { throttle: number; brake: number; steer: number; handbrake: number; shift: -1 | 0 | 1 };

/** Things the player asks for that are not driving: the UI acts on them once each. */
export type Action = 'camera' | 'reset' | 'settings';

/** Orders the sources' steering by when each last moved (a counter, so equal clock ticks never tie). */
let ticks = 0;
const stamp = () => ++ticks;

/** What a source holds: pedals 0-1, steering -1..1 (+1 left), handbrake, the shift pulse not yet taken, and when the
 *  steering last changed. */
type Source = { throttle: number; brake: number; steer: number; handbrake: number; shift: -1 | 0 | 1; steerAt: number };
const empty = (): Source => ({ throttle: 0, brake: 0, steer: 0, handbrake: 0, shift: 0, steerAt: 0 });

// Keyboard ------------------------------------------------------------------------------------------------------

export type KeyState = Source & { held: Set<string>; lastSteer: 1 | -1; actions: Action[] };

const THROTTLE = ['w', 'arrowup'];
const BRAKE = ['s', 'arrowdown'];
const LEFT = ['a', 'arrowleft'];
const RIGHT = ['d', 'arrowright'];
const ACTIONS: Record<string, Action> = { c: 'camera', r: 'reset', escape: 'settings' };
const DRIVING = new Set([...THROTTLE, ...BRAKE, ...LEFT, ...RIGHT, ' ', 'e', 'q']);

/** The garage dock's test: a key aimed at a field is the field's, not the car's. */
const typing = (target: unknown) => {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  return !!el && (el.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ''));
};

const any = (held: Set<string>, keys: string[]) => keys.some((k) => held.has(k));

/**
 * Listens on `target` (the window) and keeps `state` current; `dispose` removes the listeners. Runek's `<World>`
 * reads keys through drei's KeyboardControls, which only listens (it never stops a key), and the drive world has no
 * Player to move, so the two do not fight. Arrows and Space are kept from scrolling the page.
 */
export function createKeys(target: EventTarget): { state: KeyState; dispose(): void } {
  const state: KeyState = { ...empty(), held: new Set(), lastSteer: 1, actions: [] };
  const derive = () => {
    const { held } = state;
    state.throttle = any(held, THROTTLE) ? 1 : 0;
    state.brake = any(held, BRAKE) ? 1 : 0;
    state.handbrake = held.has(' ') ? 1 : 0;
    const [left, right] = [any(held, LEFT), any(held, RIGHT)];
    const steer = left && right ? state.lastSteer : left ? 1 : right ? -1 : 0;
    if (steer !== state.steer) state.steerAt = stamp();
    state.steer = steer;
  };
  const down = (e: Event) => {
    const event = e as KeyboardEvent;
    if (event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
    const key = event.key.toLowerCase();
    if (!DRIVING.has(key) && !(key in ACTIONS)) return;
    event.preventDefault();
    if (event.repeat) return;
    if (key in ACTIONS) return void state.actions.push(ACTIONS[key]!);
    if (key === 'e') state.shift = 1;
    else if (key === 'q') state.shift = -1;
    if (LEFT.includes(key)) state.lastSteer = 1;
    if (RIGHT.includes(key)) state.lastSteer = -1;
    state.held.add(key);
    derive();
  };
  const up = (e: Event) => {
    state.held.delete((e as KeyboardEvent).key.toLowerCase());
    derive();
  };
  const release = () => {
    state.held.clear();
    derive();
  };
  target.addEventListener('keydown', down);
  target.addEventListener('keyup', up);
  target.addEventListener('blur', release);
  return {
    state,
    dispose() {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
      target.removeEventListener('blur', release);
    },
  };
}

/** The actions asked for since the last call, in order: the keyboard's (`keys`), or the touch controls' (`{ state: touch }`). */
export function consumeActions({ state }: { state: { actions: Action[] } }): Action[] {
  return state.actions.splice(0);
}

/**
 * The keyboard's state as one physics step's source: its steer, throttle and brake through `ramps` (which move toward
 * what the keys ask at the rates in ramps.ts, or pass them straight through with the assists off), and everything else
 * as the keys have it. It runs once per fixed step, before mergeInputs, so the pad and the touch screen keep their
 * own quickness and the merge still picks whichever source steered last. The shift pulse moves onto `into`, which the
 * merge takes, so each press still reaches exactly one step.
 */
export function rampKeys(keys: KeyState, ramps: Ramps, into: Source, dt: number, assists = true): Source {
  const ramped = ramps.step(dt, keys, assists);
  into.throttle = ramped.throttle;
  into.brake = ramped.brake;
  into.steer = ramped.steer;
  into.handbrake = ramped.handbrake;
  into.steerAt = keys.steerAt;
  into.shift = keys.shift;
  keys.shift = 0;
  return into;
}

/** A source for `rampKeys` to fill: all at rest. */
export const restSource = (): Source => empty();

// Gamepad -------------------------------------------------------------------------------------------------------

export type PadState = Source;
type PadLike = { buttons: ArrayLike<{ value: number; pressed: boolean }>; axes: ArrayLike<number> };

export const DEAD_ZONE = 0.12;
const RIGHT_TRIGGER = 7;
const LEFT_TRIGGER = 6;
const A = 0;
const LEFT_BUMPER = 4;
const RIGHT_BUMPER = 5;

/** The stick with its dead zone cut out and the rest stretched, so full deflection still gives 1. */
const stick = (x: number) => (Math.abs(x) < DEAD_ZONE ? 0 : Math.sign(x) * Math.min((Math.abs(x) - DEAD_ZONE) / (1 - DEAD_ZONE), 1));

/** Reads one gamepad each frame; `clear` drops a shift pulse it has queued (see createPad). */
export type PadReader = ((pad: PadLike | null) => PadState | null) & { clear(): void };

/**
 * A reader for one gamepad (standard mapping): call it each frame with the pad, or null when there is none. It keeps
 * its state, so a bumper press is seen once, and a pulse stays until mergeInputs takes it. `clear` throws a pulse away:
 * the world goes live and anything pressed behind the curtain must not shift the gearbox on the first live step.
 */
export function createPad(): PadReader {
  const state: PadState = empty();
  const bumpers = { down: false, up: false };
  const read = ((pad) => {
    if (!pad) return null;
    const value = (i: number) => pad.buttons[i]?.value ?? 0;
    const pressed = (i: number) => pad.buttons[i]?.pressed ?? false;
    state.throttle = value(RIGHT_TRIGGER);
    state.brake = value(LEFT_TRIGGER);
    state.handbrake = pressed(A) ? 1 : 0;
    const steer = -stick(pad.axes[0] ?? 0) || 0;
    if (steer !== state.steer) state.steerAt = stamp();
    state.steer = steer;
    const [down, up] = [pressed(LEFT_BUMPER), pressed(RIGHT_BUMPER)];
    if (up && !bumpers.up) state.shift = 1;
    else if (down && !bumpers.down) state.shift = -1;
    [bumpers.down, bumpers.up] = [down, up];
    return state;
  }) as PadReader;
  read.clear = () => {
    state.shift = 0;
    // A bumper already down is taken as seen: it has to be let go and pressed again to shift.
    [bumpers.down, bumpers.up] = [true, true];
  };
  return read;
}

// Touch ---------------------------------------------------------------------------------------------------------

export type TouchControl = 'steer' | 'throttle' | 'brake' | 'handbrake';

/** The touch screen: every finger down is tracked by its pointer id, so steering and a pedal work together. Its buttons
 *  that aren't driving (Reset) ask for actions, as the keyboard's keys do. */
export type TouchState = Source & { pointers: Map<number, { control: TouchControl; value: number }>; actions: Action[] };

export const createTouch = (): TouchState => ({ ...empty(), pointers: new Map(), actions: [] });

function settle(touch: TouchState): void {
  const best = (control: TouchControl) => Math.max(0, ...[...touch.pointers.values()].filter((p) => p.control === control).map((p) => p.value));
  touch.throttle = best('throttle');
  touch.brake = best('brake');
  touch.handbrake = best('handbrake') > 0 ? 1 : 0;
}

/** A pointer lands on a control, at `value`: a pedal's 0-1 by how far up it the thumb is, a slider's -1..1 (+1 left). */
export function touchDown(touch: TouchState, id: number, control: TouchControl, value: number): void {
  touch.pointers.set(id, { control, value });
  touchMove(touch, id, value);
}

/** The pointer moves to `value`, or null when it has left its control, which lets the control go. */
export function touchMove(touch: TouchState, id: number, value: number | null): void {
  const pointer = touch.pointers.get(id);
  if (!pointer) return;
  if (value === null) return touchUp(touch, id);
  pointer.value = value;
  if (pointer.control === 'steer') {
    touch.steer = value;
    touch.steerAt = stamp();
  } else settle(touch);
}

/** The pointer lifts, is cancelled, or loses its capture. */
export function touchUp(touch: TouchState, id: number): void {
  const pointer = touch.pointers.get(id);
  if (!pointer) return;
  touch.pointers.delete(id);
  if (pointer.control === 'steer') {
    touch.steer = 0;
    touch.steerAt = stamp();
  } else settle(touch);
}

// Merging -------------------------------------------------------------------------------------------------------

/**
 * One step's inputs: the larger of each source's throttle and brake, the steering of whichever source moved last (a source at centre has let go and takes it only when all are), the
 * handbrake if any holds it. A shift pulse is taken here (and cleared), so each press reaches exactly one step: call
 * this once per physics step. `keys` is the keyboard's source as `rampKeys` leaves it: the ramps' values, not the keys'.
 */
export function mergeInputs(keys: Source, pad: PadState | null, touch: TouchState): Inputs {
  const sources: Source[] = pad ? [keys, pad, touch] : [keys, touch];
  const shift = sources.reduce((s, source) => s || source.shift, 0 as -1 | 0 | 1);
  for (const source of sources) source.shift = 0;
  return {
    throttle: Math.max(...sources.map((s) => s.throttle)),
    brake: Math.max(...sources.map((s) => s.brake)),
    // A source at centre has let go, which is not a move: it takes the steering only when every source is at centre.
    steer: sources.filter((s) => s.steer !== 0).reduce((last, s) => (s.steerAt > last.steerAt ? s : last), { steer: 0, steerAt: -1 }).steer,
    handbrake: Math.max(...sources.map((s) => s.handbrake)),
    shift,
  };
}

/**
 * A pedal pressed on the touch screen at a standstill is held past the turn (`turn.pedal`, the crate's), so a thumb
 * low on it still turns the car round: the brake going forward, the accelerator while the automatic box reverses
 * (`car.backward`). Below `turn.stopped` (m/s) braking harder changes nothing, and moving, the pedals stay analogue.
 */
export function holdToTurn(inputs: Inputs, touch: TouchState, car: { speed: number; backward: boolean }, turn: { stopped: number; pedal: number }): Inputs {
  if (Math.abs(car.speed) >= turn.stopped) return inputs;
  const stop = car.backward ? 'throttle' : 'brake';
  return touch[stop] > 0 ? { ...inputs, [stop]: Math.max(inputs[stop], 1) } : inputs;
}

/** Puts the inputs where the page engine reads them (`driveIo(sim)`): slots 0-4. `auto` and `assists` are the drive
 *  world's own, and it writes them itself. */
export function writeInputs(io: Float32Array, inputs: Inputs): void {
  io[DRIVE_IO.throttle] = inputs.throttle;
  io[DRIVE_IO.brake] = inputs.brake;
  io[DRIVE_IO.steer] = inputs.steer;
  io[DRIVE_IO.handbrake] = inputs.handbrake;
  io[DRIVE_IO.shift] = inputs.shift;
}
