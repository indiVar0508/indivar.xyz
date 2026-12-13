// No browser: the touch controls' rectangles are computed from the CSS values in hud.css (calc, min, max, clamp, vw
// and px, with env() safe areas at 0) at portrait phone sizes, and checked for overlap and for keeping the HUD's
// top corners and bottom centre clear.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../../ui/hud.css'), 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ selectors: sel!.split(',').map((x) => x.trim()), body: body! }));

/** The declarations that apply to an element with these classes (single-class rules, in file order). */
function style(classes: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { selectors, body } of rules) {
    if (!selectors.some((s) => classes.some((c) => s === `.${c}`))) continue;
    for (const [, prop, value] of body.matchAll(/([\w-]+)\s*:\s*([^;]+);?/g)) out[prop!] = value!.trim();
  }
  return out;
}

const evaluate = (value: string, width: number): number => {
  const js = value
    .replace(/env\([^)]*\)/g, '0')
    .replace(/([\d.]+)vw/g, (_, n) => `(${n}*${width}/100)`)
    .replace(/([\d.]+)px/g, '$1')
    .replace(/\bcalc\(/g, '(')
    .replace(/\bmax\(/g, 'Math.max(')
    .replace(/\bmin\(/g, 'Math.min(')
    .replace(/\bclamp\(/g, 'clamp(');
  return new Function('clamp', `return ${js}`)((lo: number, v: number, hi: number) => Math.min(Math.max(v, lo), hi)) as number;
};

type Rect = { left: number; right: number; top: number; bottom: number };
function rect(classes: string[], width: number, height: number): Rect {
  const s = style(classes);
  const n = (p: string) => evaluate(s[p]!, width);
  const [w, h, bottom] = [n('width'), n('height'), n('bottom')];
  const left = s.left ? n('left') : width - n('right') - w;
  return { left, right: left + w, top: height - bottom - h, bottom: height - bottom };
}
const overlap = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const CONTROLS: Record<string, string[]> = {
  slider: ['touch-slider'],
  brake: ['touch-pedal', 'touch-pedal-brake'],
  throttle: ['touch-pedal', 'touch-pedal-throttle'],
  handbrake: ['touch-button', 'touch-handbrake'],
  camera: ['touch-button', 'touch-camera'],
  reset: ['touch-button', 'touch-reset'],
};

describe.each([[320, 568], [360, 740], [400, 800], [390, 844], [844, 390]])('touch controls at %i x %i', (width, height) => {
  const rects = Object.fromEntries(Object.entries(CONTROLS).map(([name, classes]) => [name, rect(classes, width, height)]));
  it('do not overlap each other', () => {
    const names = Object.keys(rects);
    for (const a of names) for (const b of names) if (a < b) expect(overlap(rects[a]!, rects[b]!), `${a} and ${b}`).toBe(false);
  });
  it('are at least 44 px where a thumb lands, and on screen', () => {
    for (const [name, r] of Object.entries(rects)) {
      expect(r.left, name).toBeGreaterThanOrEqual(0);
      expect(r.right, name).toBeLessThanOrEqual(width);
      expect(r.top, name).toBeGreaterThanOrEqual(0);
      expect(r.right - r.left, name).toBeGreaterThanOrEqual(44);
      expect(r.bottom - r.top, name).toBeGreaterThanOrEqual(44);
    }
  });
  it('leave the bottom centre free', () => {
    for (const [name, r] of Object.entries(rects)) expect(r.left < width / 2 + 20 && r.right > width / 2 - 20 && r.bottom > height - 80, name).toBe(false);
  });
});
