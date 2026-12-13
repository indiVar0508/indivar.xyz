import { create } from 'zustand';
import type { EngineStatus } from '../audio/engineSound';
import type { Change, ReplayStep } from '../drive/shiftReplay';
import type { RadioState } from '../music/radio';
import { FORCED_QUALITY } from '../qa';
import { initialQuality, readDeviceHints, type Quality } from './quality';
import { isHoodOpen, reduceView, SHOWROOM, type View, type ViewAction, type XrayView } from './view';

export type GarageStore = {
  view: View;
  quality: Quality;
  /** True when `?quality=` pinned the tier, so the frame monitor must leave it alone. */
  qualityLocked: boolean;
  reducedMotion: boolean;
  ready: boolean;
  soundOn: boolean;
  ownTrack: string | null;
  trackError: string | null;
  /** The Most Wanted radio dock is open; its YouTube player exists only while it is. */
  radioOpen: boolean;
  radio: RadioState;
  /** Pixels at the bottom of the canvas hidden by the phone bottom sheet and its buttons; the camera frames above them. */
  coveredBottom: number;
  /** Pixels at the top of the canvas hidden by the phone's radio dock. */
  coveredTop: number;
  engine: EngineStatus;
  engineError: string | null;
  /** The engine is shown as an x-ray with its moving parts inside. Only while the hood is open. */
  inside: boolean;
  /** Which x-ray looking inside shows; kept while outside, so looking in again returns to it. */
  xray: XrayView;
  /** The game turbo kit is fitted. The real P60B40 is naturally aspirated; this is not remembered between visits. */
  turbo: boolean;
  /** The gear the gearbox last reported: 0 is neutral, 1 to 6 the gears. */
  gear: number;
  /** Why the gearbox refused the last change, until the next one. */
  driveNote: string | null;
  /** The last gear change the x-ray replayed, and the step it is on (null once it has played), while the x-ray shows. */
  replay: { change: Change; step: ReplayStep | null } | null;
  /** In the garage, or out driving: from Drive out (the door rising while the world loads) until Garage. */
  mode: 'garage' | 'drive';
  /** When Drive out was last pressed (performance.now(), ms): the door and the car move from then. */
  leftAt: number;
  /** When the garage last came back from driving out (Garage, Cancel or a failure): the car rolls home from then. */
  backAt: number;
  /** How much of the drive world has loaded, 0 to 1, shown on the Drive out button. */
  worldProgress: number;
  /** Why the drive world didn't open, until the next Drive out. */
  driveError: string | null;
  dispatch: (action: ViewAction) => void;
  setQuality: (quality: Quality) => void;
  setReady: () => void;
  setSound: (on: boolean) => void;
  setOwnTrack: (name: string | null) => void;
  setTrackError: (message: string | null) => void;
  setRadioOpen: (open: boolean) => void;
  setRadio: (radio: RadioState) => void;
  setCoveredBottom: (pixels: number) => void;
  setCoveredTop: (pixels: number) => void;
  setEngine: (status: EngineStatus) => void;
  setEngineError: (message: string | null) => void;
  setInside: (inside: boolean) => void;
  /** Looks inside at `look`, or back outside (null). Only with the hood open. */
  setLook: (look: XrayView | null) => void;
  setTurbo: (fitted: boolean) => void;
  setGear: (gear: number) => void;
  setReplay: (replay: GarageStore['replay']) => void;
  setDriveNote: (note: string | null) => void;
  /** Out of the door: from the showroom, with the hood shut. The radio plays on (R42). */
  driveOut: () => void;
  /** Back to the garage (Garage, or Cancel while the world loads), with why if the world failed to open. */
  backToGarage: (error?: string) => void;
  setWorldProgress: (progress: number) => void;
};

const inBrowser = typeof window !== 'undefined';
const forced: Quality | null = FORCED_QUALITY === 'high' || FORCED_QUALITY === 'low' ? FORCED_QUALITY : null;

export const useGarage = create<GarageStore>()((set) => ({
  view: SHOWROOM,
  quality: forced ?? (inBrowser ? initialQuality(readDeviceHints()) : 'high'),
  qualityLocked: forced !== null,
  reducedMotion: inBrowser && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  ready: false,
  soundOn: false,
  ownTrack: null,
  trackError: null,
  radioOpen: false,
  radio: { track: 0, status: 'loading' },
  coveredBottom: 0,
  coveredTop: 0,
  engine: 'off',
  engineError: null,
  inside: false,
  xray: 'engine',
  turbo: false,
  gear: 0,
  driveNote: null,
  replay: null,
  mode: 'garage',
  leftAt: 0,
  backAt: 0,
  worldProgress: 0,
  driveError: null,
  dispatch: (action) =>
    set((state) => {
      const view = reduceView(state.view, action);
      if (view === state.view) return state;
      return isHoodOpen(view) ? { view } : { view, inside: false };
    }),
  setQuality: (quality) => set({ quality }),
  setReady: () => set({ ready: true }),
  setSound: (soundOn) => set({ soundOn }),
  setOwnTrack: (ownTrack) => set({ ownTrack }),
  setTrackError: (trackError) => set({ trackError }),
  setRadioOpen: (radioOpen) => set({ radioOpen }),
  setRadio: (radio) => set({ radio }),
  setCoveredBottom: (coveredBottom) => set({ coveredBottom }),
  setCoveredTop: (coveredTop) => set({ coveredTop }),
  setEngine: (engine) => set({ engine }),
  setEngineError: (engineError) => set({ engineError }),
  setInside: (inside) => set((state) => ({ inside: inside && isHoodOpen(state.view) })),
  setLook: (look) => set((state) => (look === null ? { inside: false } : isHoodOpen(state.view) ? { inside: true, xray: look } : {})),
  setTurbo: (turbo) => set({ turbo }),
  setGear: (gear) => set({ gear, driveNote: null }),
  setDriveNote: (driveNote) => set({ driveNote }),
  setReplay: (replay) => set({ replay }),
  driveOut: () =>
    set((state) => (state.mode === 'drive' ? state : { mode: 'drive', leftAt: performance.now(), view: SHOWROOM, inside: false, worldProgress: 0, driveError: null })),
  backToGarage: (error) => set((state) => (state.mode === 'garage' ? {} : { mode: 'garage', backAt: performance.now(), driveError: error ?? null })),
  setWorldProgress: (worldProgress) => set({ worldProgress }),
}));
