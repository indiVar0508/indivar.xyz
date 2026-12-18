// The opening view's composition (M3 S2): with `?qa&classes` the drive draws its start in flat opaque colours — the water,
// the white water on it, the revetment, the tetrapods on it, the promenade and its sitting wall, the sky, and everything
// else — and the page reports the exact pixels of each class, measured from a non-multisampled target so an antialiased
// edge cannot masquerade as foam (src/world/composition.tsx).
//
// This tests the BAKED default (no `start=`), with the quality pinned per project, in the first visible second after
// ready. The desktop is measured at 1512×789; the phone at its installed Pixel 7 profile's own viewport. The floors are
// the measured exact counts less 25%: water, foam, revetment and tetrapods on both shapes.
//
// Re-measured for C1 fix C, with this spec's own counting: the phone's chase camera is further back and higher in
// portrait (C1 fix 10), which changes how much of the waterline the opening view holds, so its floors were taken again
// on three runs of the same measurement (water 2 769–2 770, revetment 135–136, foam 66–69) and set at 75% of the LOWEST
// of each; the raw output is SDD/C1fixC2-composition-measure.txt.
//
// Round 2 restored the DESKTOP floors to S2 stage 2's measurement (water 44 816, revetment 130, foam 89). M3 S2 (task
// SF1) changed what the frame is made of, so all four classes were re-measured with this spec's own counting, three runs
// each, on the committed start: the stone now covers the revetment (130 -> 32 px of bare bed on the desktop, 135 -> 39 on
// the phone), the stone itself is a class of its own (14 331 / 1 599 px), the old counting's foam band was replaced by the
// real white water in the sea shader (89 -> 2 379–2 621 / 66 -> 74–91 px), and the water those two cover went from 44 816
// to 28 032 (2 769 to 1 552). The floors below are 75% of the LOWEST of those three runs. The revetment's floor is lower
// because the picture changed, not to pass: what used to be bare slope is stone now, and the stone is held to its own
// floor.
//
// M3 SF2 re-measured everything again, three runs a shape, with this spec's own counting (SDD/SF2-measure-after.txt): the
// opening camera now sits 0.8 m higher, 8° seaward and 0.5 m lower in what it looks at, so the sea takes 42 100 px of the
// desktop frame (3.53%, from 23 612 = 1.98%) and 4 412 of the phone's (1.28%, from 1 186 = 0.34%); the stone the lifted eye
// now sees over covers more of the frame (26 390 against 16 644) and the white water's burst on the crests adds 5 642
// against 1 610. Each number is the LOWEST of the three runs and each floor is 75% of it.
//
// The brief's own target — water ≥4.5% of the desktop start frame — is NOT met, and the measurement says it cannot be by
// the camera bias the same brief fixes. 14° of yaw instead of 8 (SDD/SF2-measure-yaw14.txt) reaches 3.91% and puts
// the car's near-bottom corner outside the frame (NDC y −1.014, where the brief requires it fully in frame); the water's
// share grows with the camera's HEIGHT (1.98% at 0 m, 3.53% at 0.8 m), because the band between the horizon and the shore
// line is what the eye's height sets. 4.5% needs about a metre and a half of lift. The floor here is the measured count,
// not the target: a bar set above what the picture holds would fail every run, and a bar lowered to pass is not a bar.
import { expect, test } from '@playwright/test';
import type { FrameComposition } from '../src/world/composition';

/** The screen shape the composition is measured at (the brief's desktop shape). */
const SCREEN = { width: 1512, height: 789 };

type Shape = 'desktop' | 'phone';

/**
 * The exact counts at the baked start, M3 S2's three final runs' lowest (desktop 1512×789, phone Pixel 7 portrait): water
 * 28 226 / 1 566, foam 2 685 / 83, revetment 70 / 121, tetrapods 13 917 / 1 466. The floors are 75% of these: desktop
 * 21 169 / 2 013 / 52 / 10 437, phone 1 174 / 62 / 90 / 1 099.
 */
const MEASURED: Record<Shape, { water: number; foam: number; revetment: number; tetrapod: number }> = {
  // SF1fix, re-measured (the picture changed): the foam is now concentrated in the 2–4 m at the outer stone instead of
  // smeared 10–19 m out, so its counted AREA is smaller while the foam at the stone is stronger and whiter — the class counts
  // pixels the frame draws as white, not the foam's strength. The stone itself covers more of the frame than round 1
  // (16 644 against 13 917 px: less burial, lifted tips) and the water it hides is 23 612 against 28 226.
  // SF2fix re-measured all four with this spec's own counting, three runs a shape (SDD/SF2fix-measure-after.txt): the
  // opening turn is 5° instead of 8 (item 10: the parked car read as crooked), which costs the sea a fifth of a percent of
  // the desktop frame and nearly a third of the phone's, and the white water's persistent core is thinner (item 11), so the
  // foam's counted area is smaller while its bursts are stronger. Every number is the LOWEST of the three runs.
  desktop: { water: 39_806, foam: 5_291, revetment: 102, tetrapod: 25_179 },
  phone: { water: 3_356, foam: 673, revetment: 180, tetrapod: 3_504 },
};
const FLOOR = Object.fromEntries(
  Object.entries(MEASURED).map(([shape, counts]) => [shape, { water: Math.floor(counts.water * 0.75), foam: Math.floor(counts.foam * 0.75), revetment: Math.floor(counts.revetment * 0.75), tetrapod: Math.floor(counts.tetrapod * 0.75) }]),
) as Record<Shape, { water: number; foam: number; revetment: number; tetrapod: number }>;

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
  // The stone is a class of its own now: it covers the revetment and breaks the wall's line from the car.
  expect(composition.counts.tetrapod, `${shape} tetrapod pixels`).toBeGreaterThanOrEqual(floor.tetrapod);
});
