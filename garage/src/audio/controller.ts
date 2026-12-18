import { Ambience } from './ambience';
import { EngineSound, engineLive, type EngineStatus, type FollowedEngine } from './engineSound';
import { hoodClunk, uiTick } from './sfx';

/** Owns the AudioContext. Created lazily, because browsers only allow audio after a user gesture. */
class AudioController {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambience: Ambience | null = null;
  private track: HTMLAudioElement | null = null;
  private trackUrl: string | null = null;
  private radioPlaying = false;
  private engine: Promise<EngineSound> | null = null;
  private turbo = false;
  /** The sound is wanted on: a room tone still to be built is dropped if it goes off first. */
  private wanted = false;
  /** Told whenever the engine's status changes on the audio thread. */
  onEngineStatus: (status: EngineStatus) => void = () => undefined;
  /** Told whenever the gearbox changes gear. */
  onGear: (gear: number) => void = () => undefined;
  /** Told when the gearbox refuses a change, with its direction. */
  onShiftRefused: (up: boolean) => void = () => undefined;
  private lastShiftUp = true;

  async setEnabled(on: boolean): Promise<void> {
    this.wanted = on;
    if (!on) {
      this.resetEngine();
      this.ambience?.stop();
      this.ambience = null;
      this.track?.pause();
      await this.ctx?.suspend();
      return;
    }
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = new GainNode(this.ctx, { gain: 0.8 });
      this.master.connect(new DynamicsCompressorNode(this.ctx)).connect(this.ctx.destination);
    }
    await this.ctx.resume();
    // The room tone is four seconds of noise and a filter graph, synthesized on this thread — a task of its own, so that
    // the Drive out click that starts the engine (plan M3 L1) paints its door and its loading ticker first. The context,
    // and its resume, stay in the click: that is the gesture the browser wants.
    if (!this.ambience) setTimeout(() => this.startAmbience(), 0);
    if (this.track) await this.track.play().catch(() => undefined);
    this.duck();
  }

  /** The garage's room tone, built a task after the sound is turned on (see `setEnabled`), unless it has been turned off. */
  private startAmbience(): void {
    if (!this.wanted || !this.ctx || !this.master || this.ambience) return;
    this.ambience = new Ambience(this.ctx, this.master);
    this.ambience.start();
    this.duck();
  }

  /** The Most Wanted radio plays in YouTube's player, outside this context, so it only reports in to duck the room. */
  setRadioPlaying(playing: boolean): void {
    this.radioPlaying = playing;
    this.duck();
  }

  private duck(): void {
    this.ambience?.setDuck(this.radioPlaying || engineLive.status !== 'off' || (this.track !== null && !this.track.paused));
  }

  /** Starts the P60B40. Turns the audio on first if it isn't; rejects if the engine sound can't load here. */
  async startEngine(): Promise<void> {
    await this.setEnabled(true);
    this.engine ??= EngineSound.create(this.ctx!, this.master!, {
      status: (status) => {
        this.duck();
        this.onEngineStatus(status);
      },
      gear: (gear) => this.onGear(gear),
      refused: () => this.onShiftRefused(this.lastShiftUp),
    }).catch((error: unknown) => {
      this.engine = null;
      throw error;
    });
    const engine = await this.engine;
    engine.turbo(this.turbo);
    engine.start();
  }

  stopEngine(): void {
    void this.engine?.then((engine) => engine.stop());
  }

  /** Fits or removes the game turbo kit; remembered for an engine that hasn't loaded yet. */
  setTurbo(fitted: boolean): void {
    this.turbo = fitted;
    void this.engine?.then((engine) => engine.turbo(fitted));
  }

  /** Changes up or down a gear, if the engine has loaded. */
  shift(up: boolean): void {
    this.lastShiftUp = up;
    void this.engine?.then((engine) => engine.shift(up));
  }

  /** The accelerator, 0 to 1. */
  setThrottle(pedal: number): void {
    void this.engine?.then((engine) => engine.throttle(pedal));
  }

  /**
   * While driving, the page's engine, every frame, for the sound to follow (if the engine sound has loaded); null
   * hands the sound back to its own engine, running in neutral.
   */
  follow(page: FollowedEngine | null): void {
    void this.engine?.then((engine) => engine.follow(page));
  }

  private resetEngine(): void {
    void this.engine?.then((engine) => engine.reset());
  }

  sfx(kind: 'hood' | 'tick'): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    (kind === 'hood' ? hoodClunk : uiTick)(this.ctx, this.master);
  }

  /** Plays a file the visitor picked, from memory. Nothing is uploaded or stored. Rejects if it can't play. */
  async playOwnTrack(file: File): Promise<void> {
    this.clearOwnTrack();
    const url = URL.createObjectURL(file);
    const track = new Audio(url);
    track.loop = true;
    try {
      await track.play();
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
    this.track = track;
    this.trackUrl = url;
    this.duck();
  }

  clearOwnTrack(): void {
    this.track?.pause();
    if (this.trackUrl) URL.revokeObjectURL(this.trackUrl);
    this.track = null;
    this.trackUrl = null;
    this.duck();
  }
}

export const audio = new AudioController();
