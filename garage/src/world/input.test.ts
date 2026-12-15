// Controls as pure state: no React, no browser. Key events are plain events on an EventTarget, as the page's window is.
import { describe, expect, it } from 'vitest';
import { consumeActions, createKeys, createPad, createTouch, holdToTurn, mergeInputs, rampKeys, restSource, touchDown, touchMove, touchUp, writeInputs } from './input';
import { createRamps, STEER_IN, STEER_OUT, THROTTLE } from './ramps';
import { DRIVE_IO } from '../engine/p60';

const key = (target: EventTarget, type: 'keydown' | 'keyup', k: string, extra: object = {}) =>
  target.dispatchEvent(Object.defineProperties(new Event(type, { cancelable: true }), Object.fromEntries(Object.entries({ key: k, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...extra }).map(([n, value]) => [n, { value }]))));
const setup = () => {
  const target = new EventTarget();
  const keys = createKeys(target);
  return { target, keys, touch: createTouch() };
};
const merged = (s: ReturnType<typeof setup>, pad = null as ReturnType<ReturnType<typeof createPad>> | null) => mergeInputs(s.keys.state, pad, s.touch);

describe('keyboard', () => {
  it('W gives throttle 1, S gives brake 1 (at speed or at rest, reverse is the crate\'s)', () => {
    const s = setup();
    key(s.target, 'keydown', 'w');
    expect(merged(s)).toMatchObject({ throttle: 1, brake: 0 });
    key(s.target, 'keyup', 'w');
    key(s.target, 'keydown', 's');
    expect(merged(s)).toMatchObject({ throttle: 0, brake: 1 });
  });

  it('steers left (+1) on A and right (-1) on D, and the last pressed wins', () => {
    const s = setup();
    key(s.target, 'keydown', 'a');
    expect(merged(s).steer).toBe(1);
    key(s.target, 'keydown', 'ArrowRight');
    expect(merged(s).steer).toBe(-1);
    key(s.target, 'keyup', 'ArrowRight');
    expect(merged(s).steer).toBe(1);
  });

  it('a shift press is one pulse, however long the key is held', () => {
    const s = setup();
    key(s.target, 'keydown', 'e');
    key(s.target, 'keydown', 'e', { repeat: true });
    expect(merged(s).shift).toBe(1);
    expect(merged(s).shift).toBe(0);
    key(s.target, 'keyup', 'e');
    key(s.target, 'keydown', 'q');
    expect(merged(s).shift).toBe(-1);
    expect(merged(s).shift).toBe(0);
  });

  it('Space is the handbrake', () => {
    const s = setup();
    key(s.target, 'keydown', ' ');
    expect(merged(s).handbrake).toBe(1);
    key(s.target, 'keyup', ' ');
    expect(merged(s).handbrake).toBe(0);
  });

  it('ignores keys aimed at an editable element', () => {
    const s = setup();
    const input = { tagName: 'INPUT', isContentEditable: false };
    key(s.target, 'keydown', 'w', { target: input });
    key(s.target, 'keydown', 'c', { target: input });
    expect(merged(s).throttle).toBe(0);
    expect(consumeActions(s.keys)).toEqual([]);
  });

  it('C, R and Esc are edge-triggered actions, not inputs', () => {
    const s = setup();
    key(s.target, 'keydown', 'c');
    key(s.target, 'keydown', 'c', { repeat: true });
    key(s.target, 'keydown', 'r');
    key(s.target, 'keydown', 'Escape');
    expect(consumeActions(s.keys)).toEqual(['camera', 'reset', 'settings']);
    expect(consumeActions(s.keys)).toEqual([]);
  });

  it('lets go of everything when the window blurs', () => {
    const s = setup();
    key(s.target, 'keydown', 'w');
    s.target.dispatchEvent(new Event('blur'));
    expect(merged(s).throttle).toBe(0);
  });
});

describe('gamepad', () => {
  const pad = (buttons: Record<number, number>, axes: number[] = [0]) => ({
    buttons: Array.from({ length: 16 }, (_, i) => ({ value: buttons[i] ?? 0, pressed: (buttons[i] ?? 0) > 0.5 })),
    axes,
  });

  it('right trigger 0.5 gives throttle 0.5; left trigger brakes', () => {
    const read = createPad();
    expect(mergeInputs(createKeys(new EventTarget()).state, read(pad({ 7: 0.5 })), createTouch()).throttle).toBe(0.5);
    expect(mergeInputs(createKeys(new EventTarget()).state, read(pad({ 6: 1 })), createTouch()).brake).toBe(1);
  });

  it('steers by the left stick, inverted, with a dead zone that still reaches 1', () => {
    const read = createPad();
    const k = createKeys(new EventTarget()).state;
    const t = createTouch();
    expect(mergeInputs(k, read(pad({}, [-1])), t).steer).toBe(1);
    expect(mergeInputs(k, read(pad({}, [0.1])), t).steer).toBeCloseTo(0, 9);
    expect(mergeInputs(k, read(pad({}, [1])), t).steer).toBe(-1);
    expect(mergeInputs(k, read(pad({}, [0.56])), t).steer).toBeCloseTo(-0.5, 5);
  });

  it('A is the handbrake and a bumper press is one shift pulse', () => {
    const read = createPad();
    const k = createKeys(new EventTarget()).state;
    const t = createTouch();
    const first = mergeInputs(k, read(pad({ 0: 1, 5: 1 })), t);
    expect(first).toMatchObject({ handbrake: 1, shift: 1 });
    expect(mergeInputs(k, read(pad({ 0: 1, 5: 1 })), t).shift).toBe(0);
    read(pad({}));
    expect(mergeInputs(k, read(pad({ 4: 1 })), t).shift).toBe(-1);
  });

  it('a bumper pressed and let go behind the curtain leaves no shift pulse once it is cleared (C1 fix 5, round 2)', () => {
    const read = createPad();
    const k = createKeys(new EventTarget()).state;
    const t = createTouch();
    // Pressed and released while the world was covered: the pulse is queued in the pad's own state, untaken.
    read(pad({ 5: 1 }));
    read(pad({}));
    // The reveal clears it: the first live step does not change gear.
    read.clear();
    expect(mergeInputs(k, read(pad({})), t).shift).toBe(0);
    // A bumper already held at the reveal is taken as seen, so it must be let go and pressed again to shift.
    const held = createPad();
    held(pad({ 5: 1 }));
    held.clear();
    expect(mergeInputs(k, held(pad({ 5: 1 })), t).shift).toBe(0);
    expect(mergeInputs(k, held(pad({})), t).shift).toBe(0);
    expect(mergeInputs(k, held(pad({ 5: 1 })), t).shift).toBe(1);
  });
});

describe('touch', () => {
  it('two pointers, steering left and throttle, both apply', () => {
    const s = setup();
    touchDown(s.touch, 1, 'steer', 1);
    touchDown(s.touch, 2, 'throttle', 0.75);
    expect(merged(s)).toMatchObject({ steer: 1, throttle: 0.75 });
  });

  it('a pointer leaving the pedal releases it, and lifting returns the steering to centre', () => {
    const s = setup();
    touchDown(s.touch, 1, 'steer', -0.5);
    touchDown(s.touch, 2, 'brake', 1);
    touchMove(s.touch, 2, null);
    expect(merged(s)).toMatchObject({ brake: 0, steer: -0.5 });
    touchUp(s.touch, 1);
    expect(merged(s).steer).toBe(0);
  });

  it('a handbrake pointer holds it until it lifts', () => {
    const s = setup();
    touchDown(s.touch, 5, 'handbrake', 1);
    expect(merged(s).handbrake).toBe(1);
    touchUp(s.touch, 5);
    expect(merged(s).handbrake).toBe(0);
  });
});

describe('merging', () => {
  it('takes the larger throttle and brake, and the steering that moved last', () => {
    const s = setup();
    key(s.target, 'keydown', 'w');
    touchDown(s.touch, 2, 'throttle', 0.4);
    expect(merged(s).throttle).toBe(1);
    key(s.target, 'keydown', 'a');
    touchDown(s.touch, 1, 'steer', -0.3);
    expect(merged(s).steer).toBe(-0.3);
    key(s.target, 'keyup', 'a');
    key(s.target, 'keydown', 'a');
    expect(merged(s).steer).toBe(1);
  });
});

describe('merging, further', () => {
  const stickAt = (x: number) => ({ buttons: Array.from({ length: 16 }, () => ({ value: 0, pressed: false })), axes: [x] });

  it('a released touch slider or stick does not take the steering from a key still held', () => {
    const s = setup();
    key(s.target, 'keydown', 'a');
    touchDown(s.touch, 1, 'steer', -0.6);
    expect(merged(s).steer).toBe(-0.6);
    touchUp(s.touch, 1);
    expect(merged(s).steer).toBe(1);
    const read = createPad();
    expect(mergeInputs(s.keys.state, read(stickAt(1)), s.touch).steer).toBe(-1);
    expect(mergeInputs(s.keys.state, read(stickAt(0)), s.touch).steer).toBe(1);
  });

  it('a stick inside its dead zone does not steal the steering from a key', () => {
    const s = setup();
    const read = createPad();
    key(s.target, 'keydown', 'd');
    expect(mergeInputs(s.keys.state, read(stickAt(0.05)), s.touch).steer).toBe(-1);
  });

  it('a pad that goes away (null) lets go of its inputs', () => {
    const s = setup();
    const read = createPad();
    const trigger = { buttons: Array.from({ length: 16 }, (_, i) => ({ value: i === 7 ? 1 : 0, pressed: i === 7 })), axes: [0] };
    expect(mergeInputs(s.keys.state, read(trigger), s.touch).throttle).toBe(1);
    expect(mergeInputs(s.keys.state, read(null), s.touch).throttle).toBe(0);
  });

  it('one press is one shift however many merges a frame runs', () => {
    const s = setup();
    key(s.target, 'keydown', 'e');
    const steps = Array.from({ length: 8 }, () => merged(s).shift);
    expect(steps).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('a cancelled pointer and then its lost capture release once, without trouble', () => {
    const s = setup();
    touchDown(s.touch, 3, 'steer', 0.5);
    touchDown(s.touch, 4, 'throttle', 1);
    touchUp(s.touch, 3); // pointercancel
    touchUp(s.touch, 3); // lostpointercapture, after it
    touchUp(s.touch, 4);
    expect(merged(s)).toMatchObject({ steer: 0, throttle: 0 });
    expect(s.touch.pointers.size).toBe(0);
  });
});

describe('the keyboard through its ramps', () => {
  const STEP = 1 / 120;
  /** One fixed step of the keyboard's ramps into the source the merge takes, merged with a pad and a touch screen. */
  const stepped = (s: ReturnType<typeof setup>, ramps = createRamps(), into = restSource(), steps = 1, assists = true, pad = null as ReturnType<ReturnType<typeof createPad>> | null) => {
    for (let i = 0; i < steps; i++) rampKeys(s.keys.state, ramps, into, STEP, assists);
    return mergeInputs(into, pad, s.touch);
  };

  it('winds the keyboard’s steering on over its ramp, and the merge sees the ramped value', () => {
    const s = setup();
    const ramps = createRamps();
    const into = restSource();
    key(s.target, 'keydown', 'a');
    // One step of the way in, not all the way.
    expect(stepped(s, ramps, into, 1).steer).toBeCloseTo(STEP / STEER_IN, 5);
    stepped(s, ramps, into, Math.round(STEER_IN / STEP) - 1);
    expect(mergeInputs(into, null, s.touch).steer).toBeCloseTo(1, 6);
    // Released, it comes back over the quicker return, a step at a time.
    key(s.target, 'keyup', 'a');
    stepped(s, ramps, into, Math.round(STEER_OUT / STEP / 2));
    expect(into.steer).toBeLessThan(0.6);
    expect(into.steer).toBeGreaterThan(0.3);
    stepped(s, ramps, into, Math.round(STEER_OUT / STEP));
    expect(into.steer).toBeCloseTo(0, 6);
  });

  it('ramps the throttle, so a key pressed is not full throttle at once', () => {
    const s = setup();
    key(s.target, 'keydown', 'w');
    expect(stepped(s).throttle).toBeCloseTo(STEP / THROTTLE, 5);
    expect(stepped(s, createRamps(), restSource(), Math.round(THROTTLE / STEP)).throttle).toBeCloseTo(1, 6);
  });

  it('with the assists off, the keys go straight through', () => {
    const s = setup();
    key(s.target, 'keydown', 'a');
    key(s.target, 'keydown', 'w');
    expect(stepped(s, createRamps(), restSource(), 1, false)).toMatchObject({ steer: 1, throttle: 1 });
  });

  it('keeps the arbitration: a pad that moved after the key steers, and a new key press takes it back', () => {
    const s = setup();
    const read = createPad();
    const pad = { buttons: Array.from({ length: 16 }, () => ({ value: 0, pressed: false })), axes: [0] };
    const centred = read(pad);
    key(s.target, 'keydown', 'a');
    const ramps = createRamps();
    const into = restSource();
    expect(stepped(s, ramps, into, Math.round(STEER_IN / STEP), true, centred).steer).toBeCloseTo(1, 6);
    // The stick, moved after the key, steers: right, which the stick's positive x gives (input.ts inverts it).
    const pushed = read({ ...pad, axes: [1] });
    expect(mergeInputs(into, pushed, s.touch).steer).toBe(-1);
    // A key pressed after it takes the steering back, through its ramp again.
    key(s.target, 'keyup', 'a');
    key(s.target, 'keydown', 'a');
    expect(stepped(s, ramps, into, Math.round(STEER_IN / STEP), true, read({ ...pad, axes: [1] })).steer).toBeCloseTo(1, 6);
  });

  it('still takes one shift however many steps the ramps run', () => {
    const s = setup();
    key(s.target, 'keydown', 'e');
    const ramps = createRamps();
    const into = restSource();
    expect(Array.from({ length: 4 }, () => stepped(s, ramps, into).shift)).toEqual([1, 0, 0, 0]);
    expect(s.keys.state.shift).toBe(0);
  });
});

describe('writeInputs and dispose', () => {
  it('writes slots 0-4 and leaves auto (5) alone', () => {
    const io = new Float32Array(32).fill(-9);
    io[DRIVE_IO.auto] = 1;
    writeInputs(io, { throttle: 0.5, brake: 0.25, steer: -1, handbrake: 1, shift: -1 });
    expect([...io.slice(0, 6)]).toEqual([0.5, 0.25, -1, 1, -1, 1]);
    expect(io[6]).toBe(-9);
  });

  it('dispose stops the listeners', () => {
    const s = setup();
    s.keys.dispose();
    key(s.target, 'keydown', 'w');
    key(s.target, 'keydown', 'c');
    expect(merged(s).throttle).toBe(0);
    expect(consumeActions(s.keys)).toEqual([]);
  });
});

describe('turning round on a touch screen', () => {
  // The crate turns the car round when its brake (the accelerator, while reversing) is held over halfway at a
  // standstill; a thumb low on a pedal never reaches that, so a pressed pedal does at a standstill.
  const turn = { stopped: 0.5, pedal: 0.5 };
  const low = (control: 'brake' | 'throttle') => {
    const touch = createTouch();
    touchDown(touch, 1, control, 0.1);
    return touch;
  };
  const inputs = (touch: ReturnType<typeof createTouch>) => mergeInputs(createKeys(new EventTarget()).state, null, touch);

  it('holds the brake past the turn at a standstill, going forward, however low the thumb', () => {
    const touch = low('brake');
    expect(holdToTurn(inputs(touch), touch, { speed: 0.2, backward: false }, turn).brake).toBeGreaterThan(turn.pedal);
  });

  it('keeps the thumb’s analogue braking while the car moves', () => {
    const touch = low('brake');
    expect(holdToTurn(inputs(touch), touch, { speed: 3, backward: false }, turn).brake).toBeCloseTo(0.1, 6);
    expect(holdToTurn(inputs(touch), touch, { speed: -3, backward: true }, turn).brake).toBeCloseTo(0.1, 6);
  });

  it('while reversing, the accelerator is the one that turns it back, and the brake drives as the thumb has it', () => {
    const gas = low('throttle');
    expect(holdToTurn(inputs(gas), gas, { speed: 0, backward: true }, turn)).toMatchObject({ brake: 0 });
    expect(holdToTurn(inputs(gas), gas, { speed: 0, backward: true }, turn).throttle).toBeGreaterThan(turn.pedal);
    const brake = low('brake');
    expect(holdToTurn(inputs(brake), brake, { speed: 0, backward: true }, turn).brake).toBeCloseTo(0.1, 6);
  });

  it('leaves the pedals alone with no thumb on them, and the accelerator going forward', () => {
    const none = createTouch();
    expect(holdToTurn(inputs(none), none, { speed: 0, backward: false }, turn)).toMatchObject({ throttle: 0, brake: 0 });
    const gas = low('throttle');
    expect(holdToTurn(inputs(gas), gas, { speed: 0, backward: false }, turn).throttle).toBeCloseTo(0.1, 6);
  });
});

describe('touch actions', () => {
  it('the reset button asks for the same action as R, once', () => {
    const touch = createTouch();
    touch.actions.push('reset');
    expect(consumeActions({ state: touch })).toEqual(['reset']);
    expect(consumeActions({ state: touch })).toEqual([]);
  });
});
