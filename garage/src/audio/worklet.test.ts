import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PUBLIC = resolve(import.meta.dirname, '../../public/wasm');

type Port = { onmessage: ((event: { data: unknown }) => void) | null; posted: unknown[]; postMessage(data: unknown): void };
type Processor = { port: Port; process(inputs: unknown[], outputs: Float32Array[][]): boolean };

/** Runs p60-worklet.js the way an AudioWorkletGlobalScope would, and returns its processor. */
function loadProcessor(): Processor {
  let Registered: (new (options: unknown) => Processor) | undefined;
  class AudioWorkletProcessor {
    port: Port = { onmessage: null, posted: [], postMessage(data) { this.posted.push(data); } };
  }
  const register = (name: string, processor: typeof Registered) => {
    expect(name).toBe('p60-engine');
    Registered = processor;
  };
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', readFileSync(`${PUBLIC}/p60-worklet.js`, 'utf8'))(AudioWorkletProcessor, register, 48_000);
  const bytes = readFileSync(`${PUBLIC}/p60.wasm`);
  return new Registered!({ processorOptions: { bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), seed: 9 } });
}

function render(processor: Processor, seconds: number): { peak: number; outputs: Float32Array[] } {
  const outputs = [new Float32Array(128), new Float32Array(128)];
  let peak = 0;
  for (let block = 0; block < (seconds * 48_000) / 128; block++) {
    expect(processor.process([], [outputs])).toBe(true);
    for (const v of outputs[0]!) peak = Math.max(peak, Math.abs(v));
  }
  return { peak, outputs };
}

/**
 * Renders the processor in 128-frame blocks. Each call renders `seconds` more, calling `everyFrame` about every 1/60 s
 * (as the page would), and returns the left channel and `step`: the largest change from one sample to the next on
 * either channel, counting from the last sample of the call before.
 */
function recorder(processor: Processor) {
  const outputs = [new Float32Array(128), new Float32Array(128)];
  let previous: number[] | null = null;
  return (seconds: number, everyFrame?: () => void) => {
    const blocks = Math.round((seconds * 48_000) / 128);
    const left = new Float32Array(blocks * 128);
    let step = 0;
    for (let block = 0; block < blocks; block++) {
      if (block % 6 === 0) everyFrame?.();
      expect(processor.process([], [outputs])).toBe(true);
      left.set(outputs[0]!, block * 128);
      for (let n = 0; n < 128; n++) {
        const now = [outputs[0]![n]!, outputs[1]![n]!];
        if (previous) step = Math.max(step, Math.abs(now[0]! - previous[0]!), Math.abs(now[1]! - previous[1]!));
        previous = now;
      }
    }
    return { left, step };
  };
}

/** Power at one frequency (Goertzel), at 48 kHz. */
function power(x: Float32Array, freq: number): number {
  const c = 2 * Math.cos((2 * Math.PI * freq) / 48_000);
  let [s1, s2] = [0, 0];
  for (const v of x) [s1, s2] = [v + c * s1 - s2, s1];
  return (s1 * s1 + s2 * s2 - c * s1 * s2) / x.length;
}

describe('p60-worklet.js', () => {
  it('is silent and quiet on the port until started', () => {
    const processor = loadProcessor();
    expect(render(processor, 0.2).peak).toBe(0);
    expect(processor.port.posted).toEqual([]);
  });

  it('starts, runs and reports engine speed, then revs on the throttle', () => {
    const processor = loadProcessor();
    processor.port.onmessage!({ data: { type: 'start' } });
    const { peak } = render(processor, 3);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThan(1);
    const last = () => processor.port.posted.at(-1) as { rpm: number; status: number };
    expect(processor.port.posted).toContainEqual(expect.objectContaining({ status: 1 }));
    expect(last().status).toBe(2);
    expect(last().rpm).toBeGreaterThan(1200);
    processor.port.onmessage!({ data: { type: 'throttle', value: 1 } });
    render(processor, 0.8);
    expect(last().rpm).toBeGreaterThan(7000);
  });

  it('fits the game turbo kit on command and reports boost and load', () => {
    const processor = loadProcessor();
    processor.port.onmessage!({ data: { type: 'turbo', value: true } });
    processor.port.onmessage!({ data: { type: 'start' } });
    render(processor, 3);
    processor.port.onmessage!({ data: { type: 'throttle', value: 1 } });
    render(processor, 2);
    const last = processor.port.posted.at(-1) as { load: number; boost: number };
    expect(last.load).toBeCloseTo(1, 1);
    expect(last.boost).toBeGreaterThan(0.6);
  });

  it('changes gear on command, reports the gear, the wheels turning and the mounts loading, and says when it refuses a change', () => {
    type Report = { rpm: number; status: number; gear: number; wheel: number; clutch: number; mount: number; refused?: boolean };
    const processor = loadProcessor();
    const last = () => processor.port.posted.at(-1) as Report;
    processor.port.onmessage!({ data: { type: 'start' } });
    render(processor, 3);
    processor.port.onmessage!({ data: { type: 'shift', value: false } });
    expect(last()).toMatchObject({ refused: true, gear: 0 });
    processor.port.onmessage!({ data: { type: 'shift', value: true } });
    processor.port.onmessage!({ data: { type: 'throttle', value: 1 } });
    render(processor, 2);
    expect(last().gear).toBe(1);
    expect(last().wheel).toBeGreaterThan(20);
    expect(last().clutch).toBeGreaterThan(0);
    // 1st multiplies the clutch's torque on its way out, so the mounts carry more than passes the clutch.
    expect(last().mount).toBeGreaterThan(1.5 * last().clutch);
    processor.port.onmessage!({ data: { type: 'stop' } });
    render(processor, 4);
    const reports = processor.port.posted as Report[];
    // The reports carry on while the rollers brake to a stop after the engine, and end with them still.
    expect(reports.some((report) => report.status === 0 && report.wheel > 0)).toBe(true);
    expect(last()).toMatchObject({ status: 0, wheel: 0 });
  });

  it('follows the page’s engine while driving', () => {
    type Report = { rpm: number; load: number; status: number; gear: number; wheel: number; clutch: number };
    const processor = loadProcessor();
    const send = (type: string, value?: unknown) => processor.port.onmessage!({ data: { type, value } });
    const last = () => processor.port.posted.at(-1) as Report;
    const record = recorder(processor);
    send('start');
    record(3);
    // A little throttle brings the garage's own engine up toward 5,000 rpm in neutral, slowly near the top.
    send('throttle', 0.22);
    let before = 0;
    for (let k = 0; k < 100 && last().rpm < 4900; k++) before = record(0.1).step;
    expect(last().rpm).toBeGreaterThan(4900);
    expect(last().rpm).toBeLessThan(5000);
    // The page sends its engine every frame: in 3rd, at the same revs, load and pedal, with nothing through the clutch.
    const page = { rpm: 5000, load: 0.22, gear: 3, throttle: 0.22, cut: false, clutch: 0 };
    const after = record(0.1, () => send('follow', page)).step;
    expect(Math.abs(last().rpm - 5000)).toBeLessThan(50);
    expect(last()).toMatchObject({ gear: 3, status: 2, wheel: 0 });
    expect(last().load).toBeCloseTo(0.22, 3);
    // R3: taking over makes no click. The largest step from one sample to the next stays within twice what it was.
    expect(before).toBeGreaterThan(0);
    expect(after).toBeLessThanOrEqual(2 * before);
    // The sound turns with the page's engine: down to 3,000 rpm, it fires at 200 Hz (four times a turn).
    const tone = record(1, () => send('follow', { ...page, rpm: 3000 })).left;
    expect(last().rpm).toBeCloseTo(3000, 0);
    expect(power(tone, 200)).toBeGreaterThan(10 * power(tone, 212.5));
    // The page's spark cut silences the firing: its tone falls under a quarter (to about 6%; the pops keep it loud).
    const pulling = { ...page, load: 0.5, throttle: 0.5 };
    record(0.1, () => send('follow', pulling));
    const firing = power(record(0.3, () => send('follow', pulling)).left, 4 * (5000 / 60));
    const cut = power(record(0.3, () => send('follow', { ...pulling, cut: true })).left, 4 * (5000 / 60));
    expect(cut).toBeLessThan(0.25 * firing);
    // The clutch's torque reaches the sound (and the report), and reverse reads −1, as the page's gear does.
    record(0.05, () => send('follow', { ...page, gear: -1, clutch: 300 }));
    expect(last()).toMatchObject({ gear: -1, clutch: 300 });
  });

  it('hands the engine back where the page left it: running, in neutral, without a jump', () => {
    type Report = { rpm: number; status: number; gear: number };
    const processor = loadProcessor();
    const send = (type: string, value?: unknown) => processor.port.onmessage!({ data: { type, value } });
    const last = () => processor.port.posted.at(-1) as Report;
    const record = recorder(processor);
    send('start');
    record(3);
    const page = { rpm: 6000, load: 0.3, gear: 4, throttle: 0.3, cut: false, clutch: 250 };
    record(0.5, () => send('follow', page));
    const before = record(0.1, () => send('follow', page)).step;
    send('follow', null);
    const after = record(0.1).step;
    // The change to neutral is reported at once, at the revs the page left.
    const reports = processor.port.posted as Report[];
    const handed = reports.find((report, k) => k > 0 && report.gear === 0 && reports[k - 1]!.gear === 4);
    expect(handed).toMatchObject({ status: 2 });
    expect(Math.abs(handed!.rpm - 6000)).toBeLessThan(50);
    expect(after).toBeLessThanOrEqual(2 * before);
    // Its own engine again, with the foot off: it falls back to idle without stalling.
    record(4);
    expect(last()).toMatchObject({ status: 2, gear: 0 });
    expect(Math.abs(last().rpm - 1500)).toBeLessThan(100);
  });

  it('rides out a gap in the page’s frames, and stops when told even while following', () => {
    type Report = { rpm: number; status: number; gear: number };
    const processor = loadProcessor();
    const send = (type: string, value?: unknown) => processor.port.onmessage!({ data: { type, value } });
    const last = () => processor.port.posted.at(-1) as Report;
    const record = recorder(processor);
    send('start');
    record(3);
    // Cruising at 3,000 rpm in 4th, then the page stalls for 0.3 s: past a quarter of a second the engine drops back
    // toward idle on its own, in neutral.
    const page = { rpm: 3000, load: 0.3, gear: 4, throttle: 0.3, cut: false, clutch: 150 };
    record(0.5, () => send('follow', page));
    record(0.2);
    const before = record(0.1).step;
    expect(last().gear).toBe(0);
    expect(last().rpm).toBeLessThan(3000);
    // Frames resume and the revs glide back up without a click (R3).
    const after = record(0.1, () => send('follow', page)).step;
    expect(after).toBeLessThanOrEqual(2 * before);
    expect(last()).toMatchObject({ rpm: 3000, gear: 4, status: 2 });
    // A stop while following hands the engine back and spins it down to silence, as a garage stop does.
    send('stop');
    const { left } = record(3);
    expect(last()).toMatchObject({ status: 0, gear: 0 });
    expect(left.slice(-4800).every((v) => v === 0)).toBe(true);
  });

  it('renders a render quantum larger than the crate block in pieces', () => {
    const processor = loadProcessor();
    processor.port.onmessage!({ data: { type: 'start' } });
    const outputs = [new Float32Array(2048), new Float32Array(2048)];
    for (let i = 0; i < 60; i++) processor.process([], [outputs]);
    expect(outputs[1]!.slice(1024).some((v) => v !== 0)).toBe(true);
  });
});
