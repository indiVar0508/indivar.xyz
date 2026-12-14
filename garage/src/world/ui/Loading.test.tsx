// The loading screen (L2), rendered to static markup: no DOM and no jsdom, so this runs in the suite's node
// environment. It reads what a player would see and hear, and checks the overlay stacks under the radio dock.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { initialProgress, type LoadProgress } from '../loadProgress';
import { Loading, type LoadingProps } from './Loading';
import { MILESTONES } from './loadingMap';

const BOUNDS = { minX: -1211.43, maxX: 1211.43, minZ: -2047.83, maxZ: 2047.79 };
const ROADS: [number, number][][] = [
  [[-1000, -2000], [-900, -1800], [-800, -1600]],
  [[-1000, 1000], [-980, 1200]],
];
const NECKLACE: [number, number][] = [[0, 0], [10, 10], [20, 20], [30, 30], [40, 40]];
/** The real area's spawn (area.json), which the start ring marks. */
const START: [number, number] = [42.536, 1068.562];

const props = (over: Partial<LoadingProps> = {}): LoadingProps => ({
  roads: ROADS,
  necklace: NECKLACE,
  bounds: BOUNDS,
  start: START,
  progress: load(0.62),
  time: '21:00 · Night',
  input: 'keyboard',
  onCancel: () => {},
  ...over,
});

/** A load at `fraction`, as L1's reducer reports it: the label names what is waited for, stage by stage. */
const load = (fraction: number, label = 'Waterfront 3 of 7 tiles'): LoadProgress => ({ ...initialProgress(1), stage: 'waterfront', done: 3, total: 7, fraction, label });

const html = (over: Partial<LoadingProps> = {}) => renderToStaticMarkup(<Loading {...props(over)} />);

const lit = (fraction: number) => (html({ progress: load(fraction) }).match(/class="loading-dot is-lit"/g) ?? []).length;

describe('Loading', () => {
  it('names the stage and steps the percent it shows every point, out of the accessibility tree', () => {
    expect(html({ progress: load(0.62) })).toMatch(/<p class="loading-progress" aria-hidden="true">Waterfront 3 of 7 tiles · 62%<\/p>/);
    expect(html({ progress: load(0.62, 'Graphics 2 of 3') })).toMatch(/<p class="loading-progress" aria-hidden="true">Graphics 2 of 3 · 62%<\/p>/);
  });

  it('tells a screen reader the stage and the share at the milestones only, so it is not read out a hundred times', () => {
    for (const fraction of [0, 0.1, 0.24, 0.25, 0.62, 0.99, 1]) {
      const said = html({ progress: load(fraction) }).match(/<p class="loading-said"[^>]*>Waterfront 3 of 7 tiles · (\d+)%<\/p>/);
      expect(said, `fraction ${fraction}`).not.toBeNull();
      expect(MILESTONES).toContain(Number(said![1]));
    }
    // Four steps at most as it loads, and the ends are exact.
    expect(html({ progress: load(0.62) })).toContain('Waterfront 3 of 7 tiles · 50%');
    expect(html({ progress: load(0) })).toContain('Waterfront 3 of 7 tiles · 0%');
    expect(html({ progress: load(1) })).toContain('Waterfront 3 of 7 tiles · 100%');
  });

  it('reads the bar off the fraction, and the words off the stage', () => {
    // The dots light by the same fraction the percent shows: the bar never runs ahead of the stage's own count.
    expect(lit(0)).toBe(0);
    expect(lit(0.4)).toBe(2);
    expect(lit(1)).toBe(NECKLACE.length);
    // The label is the reducer's, untranslated: one source of truth for what is waited for.
    expect(html({ progress: load(1, 'Ready') })).toContain('Ready · 100%');
  });

  it('keeps the live status a status, polite, and hidden', () => {
    expect(html()).toMatch(/<p class="loading-said" role="status" aria-live="polite">/);
    const css = readFileSync(resolve(import.meta.dirname, 'loading.css'), 'utf8');
    expect(css).toMatch(/\.loading-said\s*\{[^}]*clip-path:\s*inset\(50%\)/);
  });

  it('has a Cancel button on the HUD’s button style', () => {
    expect(html()).toMatch(/<button type="button" class="hud-button loading-cancel">Cancel<\/button>/);
  });

  it('names the place, where it is and the time', () => {
    const markup = html();
    expect(markup).toContain('Marine Drive');
    expect(markup).toContain('Mumbai · 18.94° N, 72.82° E');
    expect(markup).toContain('21:00 · Night');
  });

  it('draws one dot per necklace lamp', () => {
    expect((html().match(/class="loading-dot/g) ?? []).length).toBe(NECKLACE.length);
    expect((html({ necklace: [] }).match(/class="loading-dot/g) ?? []).length).toBe(0);
  });

  it('lights the first litCount of them as the city loads', () => {
    expect(lit(0)).toBe(0);
    expect(lit(0.5)).toBe(2);
    expect(lit(1)).toBe(NECKLACE.length);
  });

  it('draws the roads as one path, and none when there are none', () => {
    expect((html().match(/<path /g) ?? []).length).toBe(1);
    expect(html({ roads: [] })).toContain('d=""');
  });

  it('marks the spawn with one ring, out of the accessibility tree', () => {
    const rings = html().match(/<circle class="loading-start"[^>]*>/g) ?? [];
    expect(rings.length).toBe(1);
    expect(rings[0]).toMatch(/ aria-hidden="true"/);
    // The ring is on the map, in the map's own user units: inside the viewBox and nowhere near a corner.
    const cx = Number(/ cx="(-?[\d.]+)"/.exec(rings[0]!)?.[1]);
    const cy = Number(/ cy="(-?[\d.]+)"/.exec(rings[0]!)?.[1]);
    const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(html())!;
    expect(cx).toBeGreaterThan(0);
    expect(cx).toBeLessThan(Number(box[1]));
    expect(cy).toBeGreaterThan(0);
    expect(cy).toBeLessThan(Number(box[2]));
  });

  it('pulses the start ring, and leaves it still when motion is reduced', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'loading.css'), 'utf8');
    expect(css).toMatch(/\.loading-start\s*\{[^}]*animation:\s*loading-start-pulse/);
    expect(css).toMatch(/prefers-reduced-motion[^{]*\{[^}]*\.loading-start,?\s*[^{]*\{[^}]*animation:\s*none/);
  });

  it('gives each input its own controls tip', () => {
    const tip = (input: LoadingProps['input']) => html({ input }).match(/class="loading-tip">([\s\S]*?)<\/p>/)![1]!;
    const tips = [tip('keyboard'), tip('touch'), tip('gamepad')];
    for (const text of tips) expect(text.length).toBeGreaterThan(0);
    expect(new Set(tips).size).toBe(3);
    // Every binding is a span of its own, so no key is split from what it does.
    const bindings = (text: string) => text.match(/<span class="loading-binding">[^<]+<\/span>/g) ?? [];
    expect(bindings(tips[0]!)).toEqual([
      '<span class="loading-binding">W S drive</span>',
      '<span class="loading-binding">A D steer</span>',
      '<span class="loading-binding">Space handbrake</span>',
      '<span class="loading-binding">C camera</span>',
    ]);
    // The separators are outside the spans: a line may break between bindings.
    expect(tips[0]).toContain('</span> · <span');
  });

  it('keeps each binding on one line', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'loading.css'), 'utf8');
    expect(css).toMatch(/\.loading-binding\s*\{\s*white-space:\s*nowrap/);
  });

  it('reserves the phone dock’s strip above the map, from the same coveredTop the engine dock uses', () => {
    expect(html({ coveredTop: 272 })).toContain('--loading-top:272px');
    expect(html()).toContain('--loading-top:0px');
    const css = readFileSync(resolve(import.meta.dirname, 'loading.css'), 'utf8');
    expect(css).toMatch(/grid-template-rows:\s*var\(--loading-top,\s*0px\)/);
  });

  it('stacks under the radio dock, whose player must never be covered', () => {
    const loading = readFileSync(resolve(import.meta.dirname, 'loading.css'), 'utf8');
    const hud = readFileSync(resolve(import.meta.dirname, '../../ui/hud.css'), 'utf8');
    const zIndex = (css: string, className: string) => Number(new RegExp(`\\.${className}\\s*\\{[^}]*?z-index:\\s*(-?\\d+)`).exec(css)?.[1] ?? NaN);
    expect(zIndex(hud, 'radio')).toBeGreaterThan(zIndex(loading, 'loading'));
  });
});
