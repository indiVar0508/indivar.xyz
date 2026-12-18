import { beforeEach, describe, expect, it } from 'vitest';
import { initialProgress } from '../world/loadProgress';
import { useGarage } from './store';
import { SHOWROOM } from './view';

describe('useGarage', () => {
  beforeEach(() =>
    useGarage.setState({ view: SHOWROOM, quality: 'high', ready: false, soundOn: false, ownTrack: null, trackError: null, inside: false, xray: 'engine', turbo: false, mode: 'garage', radioOpen: false, driveError: null }),
  );

  it('starts the drive’s bar at the reducer’s own beginning', () => {
    // The store keeps a literal copy of it, so the garage's chunk needs no part of the reducer (world/loadProgress.ts).
    expect(useGarage.getState().loadProgress).toEqual(initialProgress(0));
    useGarage.getState().driveOut();
    expect(useGarage.getState().loadProgress).toEqual(initialProgress(0));
  });

  it('routes view actions through the reducer', () => {
    useGarage.getState().dispatch({ type: 'select-car', id: 'hood' });
    expect(useGarage.getState().view).toEqual({ kind: 'bay' });
  });

  it('does not notify when going back from the showroom', () => {
    let calls = 0;
    const unsubscribe = useGarage.subscribe(() => calls++);
    useGarage.getState().dispatch({ type: 'back' });
    unsubscribe();
    expect(calls).toBe(0);
  });

  it('looks inside the engine only with the hood open, and stops when it closes', () => {
    const s = useGarage.getState();
    s.setInside(true);
    expect(useGarage.getState().inside).toBe(false);
    s.dispatch({ type: 'select-car', id: 'hood' });
    s.setInside(true);
    s.dispatch({ type: 'select-part', id: 'crank' });
    expect(useGarage.getState().inside).toBe(true);
    s.dispatch({ type: 'close-hood' });
    expect(useGarage.getState().inside).toBe(false);
  });

  it('looks inside the engine, the gearbox or both, only with the hood open, and remembers which', () => {
    const s = useGarage.getState();
    s.dispatch({ type: 'select-car', id: 'hood' });
    expect(useGarage.getState().xray).toBe('engine');
    s.setLook('gearbox');
    expect(useGarage.getState()).toMatchObject({ inside: true, xray: 'gearbox' });
    s.setLook('both');
    expect(useGarage.getState()).toMatchObject({ inside: true, xray: 'both' });
    s.setLook(null);
    expect(useGarage.getState().inside).toBe(false);
    s.setInside(true);
    expect(useGarage.getState().xray).toBe('both');
    s.dispatch({ type: 'close-hood' });
    s.setLook('gearbox');
    expect(useGarage.getState().inside).toBe(false);
  });

  it('fits the game turbo kit only when asked, and starts every visit without it', () => {
    expect(useGarage.getState().turbo).toBe(false);
    useGarage.getState().setTurbo(true);
    expect(useGarage.getState().turbo).toBe(true);
  });

  it('stores settings', () => {
    const s = useGarage.getState();
    s.setQuality('low');
    s.setSound(true);
    s.setOwnTrack('song.mp3');
    s.setReady();
    expect(useGarage.getState()).toMatchObject({ quality: 'low', soundOn: true, ownTrack: 'song.mp3', ready: true });
  });

  it('drives out from the showroom, with the hood shut and the radio off, and comes back', () => {
    const s = useGarage.getState();
    s.dispatch({ type: 'select-car', id: 'hood' });
    s.setLook('gearbox');
    s.setRadioOpen(true);
    s.backToGarage('Couldn’t load Mumbai.');
    const before = performance.now();
    s.driveOut();
    const out = useGarage.getState();
    // The radio plays on while driving (R42).
    expect(out).toMatchObject({ mode: 'drive', view: SHOWROOM, inside: false, radioOpen: true, driveError: null });
    expect(out.loadProgress.fraction).toBe(0);
    expect(out.leftAt).toBeGreaterThanOrEqual(before);
    expect(out.leftAt).toBeLessThanOrEqual(performance.now());
    // Pressed again on the way out, it changes nothing.
    s.setLoadProgress({ ...useGarage.getState().loadProgress, fraction: 0.4 });
    s.driveOut();
    expect(useGarage.getState()).toMatchObject({ leftAt: out.leftAt });
    expect(useGarage.getState().loadProgress.fraction).toBe(0.4);
    const back = performance.now();
    s.backToGarage();
    expect(useGarage.getState()).toMatchObject({ mode: 'garage', driveError: null });
    // When it came back: the car rolls back onto the rollers from where it had got to.
    expect(useGarage.getState().backAt).toBeGreaterThanOrEqual(back);
    const { backAt } = useGarage.getState();
    s.backToGarage('late');
    expect(useGarage.getState().backAt).toBe(backAt);
  });

  it('comes back from a world that failed to open with why', () => {
    const s = useGarage.getState();
    s.driveOut();
    s.backToGarage('Couldn’t load Mumbai.');
    expect(useGarage.getState()).toMatchObject({ mode: 'garage', driveError: 'Couldn’t load Mumbai.' });
  });
});
