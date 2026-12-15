// The opening view's composition (M3 S2): with `?qa&classes` the drive draws its start in flat opaque colours — the water,
// the revetment, a foam band at the waterline, the promenade and its sitting wall, the sky, and everything else — and the
// page reports the exact pixels of each class, measured from a non-multisampled target so an antialiased edge cannot
// masquerade as foam (src/world/composition.tsx).
//
// This tests the BAKED default (no `start=`), with the quality pinned per project, in the first visible second after
// ready. The desktop is measured at 1512×789; the phone at its installed Pixel 7 profile's own viewport. The floors are
// S2's measured exact counts less 25%: water and revetment on both shapes, and foam where its exact count is positive
// (checkpoint 2 still owns the foam's look).
import { expect, test } from '@playwright/test';
import type { FrameComposition } from '../src/world/composition';

/** The screen shape the composition is measured at (the brief's desktop shape). */
const SCREEN = { width: 1512, height: 789 };

type Shape = 'desktop' | 'phone';

/**
 * S2 stage 2's exact counts at the baked start (shot S2b-201-<shape>.png, S2b-measurements.json): desktop 44 816 water,
 * 130 revetment, 89 foam; phone 2 397 water, 133 revetment, 101 foam. The floors are 75% of those.
 */
const MEASURED: Record<Shape, { water: number; revetment: number; foam: number }> = {
  desktop: { water: 44_816, revetment: 130, foam: 89 },
  phone: { water: 2_397, revetment: 133, foam: 101 },
};
const FLOOR = Object.fromEntries(
  Object.entries(MEASURED).map(([shape, counts]) => [shape, { water: Math.floor(counts.water * 0.75), revetment: Math.floor(counts.revetment * 0.75), foam: Math.floor(counts.foam * 0.75) }]),
) as Record<Shape, { water: number; revetment: number; foam: number }>;

type Window = { garageClasses: { measure(): FrameComposition }; garageStart?: unknown };

test('the baked opening view is made of the sea, the sky and the road', async ({ page }, testInfo) => {
  const shape: Shape = testInfo.project.name === 'desktop' ? 'desktop' : 'phone';
  // The desktop shape is the brief's 1512×789; the phone keeps its project profile's own viewport (never a made-up 915).
  if (shape === 'desktop') await page.setViewportSize(SCREEN);
  const view = page.viewportSize()!;
  const quality = shape === 'desktop' ? 'high' : 'low';
  // No `start=`: this is the start the bake chose.
  await page.goto(`./?qa&drive&quality=${quality}&classes`);
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  // The first visible second: the world is revealed in the frame that was just drawn, so its composition is measured now.
  const composition = await page.evaluate(() => (window as unknown as Window).garageClasses.measure());
  expect(await page.evaluate(() => (window as unknown as Window).garageStart)).toBeUndefined();

  // The screen shape the numbers are held to: the canvas is the window, whatever the device's pixel ratio.
  expect([composition.width, composition.height]).toEqual([view.width, view.height]);
  expect(composition.pixels).toBe(view.width * view.height);
  // The classes cover the frame between them, and the exact pass leaves nothing unclassified.
  const shares = Object.values(composition.shares);
  expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 6);
  expect(composition.counts.unclassified).toBe(0);

  const floor = FLOOR[shape];
  expect(composition.counts.water, `${shape} water pixels`).toBeGreaterThanOrEqual(floor.water);
  expect(composition.counts.revetment, `${shape} revetment pixels`).toBeGreaterThanOrEqual(floor.revetment);
  expect(composition.counts.foam, `${shape} foam pixels`).toBeGreaterThanOrEqual(floor.foam);
});
