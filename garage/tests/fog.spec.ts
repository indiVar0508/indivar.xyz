// The sea's fog meets the sky's background (G1 fix 1): three mixes fog AFTER tone mapping and the output colour-space
// encode, with the fog colour uploaded in the renderer's OUTPUT space. The old ocean mixed a linear fog colour before
// both chunks, so the far sea was a tone-mapped fog: golden hour ≈ #ccb195 against the background's #d0a888, night
// #02040b against #0a0f1a. This aims the camera out to sea where the fog is fully opaque and reads the canvas.
// The page is opened at high quality, so its fog is the desktop tier's (M3 G2: 100–650 m by day); the phone tier's fog ends
// at 400 m, which would put the row this spec reads inside the sky box's near face (500 m) rather than on the water.
import { expect, test, type Page } from '@playwright/test';
import type { Camera } from 'three';
import { WATER_LEVEL } from '../src/world/format';
import { presetFor } from '../src/world/sky/presets';

type SeaQa = {
  garageWorld: { placeCar(x: number, z: number, yaw: number): void; carPosition(): [number, number, number] | null; camera(): Camera };
};

const SPAWN: [number, number] = [42.536, 1068.562];
/** Facing west, out over the sea from the start: the chase camera looks over the water with the car below the centre. */
const SEAWARD = -Math.PI / 2;
/** The water's own surface at a distance: WaterLevel, both on the near patch (OCEAN_SIZE in haze.ts, following the camera)
 *  and on the far plane past it. The far plane used to sit half a metre under the swells (-1.4), which is where this spec's own
 *  constant came from; SF2fix moved it up to the near water's mean height so the sea would not step down a metre at the
 *  patch's rim, and the row for a distant sample moved with it (one row at night, where the fogged band is three rows tall). */
const surfaceAt = (_distance: number): number => WATER_LEVEL;
/**
 * The canvas row of the water `distance` metres out to sea along the camera's own horizontal forward direction (INT2fix 3).
 *
 * The row used to be computed from the chase rig's constants — 2.5 m up, looking 6 m ahead and 1.5 m lower. SF2's sea bias
 * moves the camera while the car is slow (0.8 m higher, its look-at 0.5 m lower and 5° toward the sea): at the start it
 * really sits 3.3 m up and pitches 12.9°, so the row the old arithmetic called "700 m out" is water 34 m from the camera,
 * and the far sea it was meant to read (fully fogged, rows 1223–1227 of 4000) was never sampled. The camera is asked to
 * project the point itself, so no chase-placement constant can go stale again.
 */
const rowOf = (page: Page, distance: number, surface: number): Promise<number> =>
  page.evaluate(
    ({ distance, surface }) => {
      const camera = (window as unknown as SeaQa).garageWorld.camera();
      const e = camera.matrixWorld.elements;
      // The camera looks down its own -z: the world's horizontal forward from that column.
      const [fx, fz] = [-e[8]!, -e[10]!];
      const length = Math.hypot(fx, fz) || 1;
      const point = camera.position.clone().set(
        camera.position.x + (fx / length) * distance,
        surface,
        camera.position.z + (fz / length) * distance,
      );
      point.project(camera);
      const canvas = document.querySelector('canvas') as HTMLCanvasElement;
      // NDC y is +1 at the top of the canvas.
      return Math.round((0.5 - point.y * 0.5) * canvas.height);
    },
    { distance, surface },
  );
const PRESETS = [
  ['Golden hour', 'golden'],
  ['Day', 'day'],
  ['Night', 'night'],
] as const;

/** The canvas's width and height in device pixels. */
const canvasSize = (page: Page) => page.evaluate(() => {
  const canvas = document.querySelector('canvas') as HTMLCanvasElement;
  return { width: canvas.width, height: canvas.height };
});

/** Reads one row of pixels across the canvas at `fraction` of its width. */
const rowAt = (page: Page, y: number, fractions: number[]) =>
  page.evaluate(
    ({ y, fractions }) => {
      const source = document.querySelector('canvas') as HTMLCanvasElement;
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [source.width, source.height];
      const context = canvas.getContext('2d')!;
      context.drawImage(source, 0, 0);
      return fractions.map((fraction) => {
        const x = Math.floor(canvas.width * fraction);
        const [r, g, b] = context.getImageData(x, y, 1, 1).data;
        return [r!, g!, b!] as [number, number, number];
      });
    },
    { y, fractions },
  );

test('the far sea’s fog is the preset’s own colour, not a tone-mapped one', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the pixel probe is calibrated for the desktop viewport');
  test.setTimeout(300_000);
  // Tall, so the night's fully-fogged band (between the fog's far plane and the camera's) is more than a pixel.
  await page.setViewportSize({ width: 800, height: 4000 });
  await page.goto('./?qa&drive&quality=high&traffic=off');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true', { timeout: 150_000 });
  await page.waitForTimeout(2500);
  await page.evaluate(({ x, z, yaw }) => (window as unknown as SeaQa).garageWorld.placeCar(x, z, yaw), { x: SPAWN[0], z: SPAWN[1], yaw: SEAWARD });
  await page.waitForTimeout(1500);
  const { height } = await canvasSize(page);

  for (const [name, time] of PRESETS) {
    await page.keyboard.press('Escape');
    const settings = page.getByRole('region', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await settings.getByRole('button', { name, exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
    await page.waitForTimeout(2000);
    const preset = presetFor(time);
    // A distance halfway between the fog's end and the camera's far plane: the sea there is fully fogged by the preset,
    // and the row is two or more pixels into the water (never the sky).
    const distance = (preset.fog.far + preset.far) / 2;
    // The row of the sea at that distance, on the surface it lands on (the patch's or the far plane's), projected by the
    // camera that is drawing it.
    const y = await rowOf(page, distance, surfaceAt(distance));
    expect(y, `${name}: the row is on the canvas`).toBeGreaterThan(0);
    expect(y, `${name}: the row is on the canvas`).toBeLessThan(height);
    const fog = [1, 3, 5].map((i) => parseInt(preset.fog.color.slice(i, i + 2), 16));
    for (const [r, g, b] of await rowAt(page, y, [0.08, 0.2, 0.8, 0.92])) {
      expect(Math.abs(r - fog[0]!), `${name} at row ${y}: red ${r} vs ${fog[0]}`).toBeLessThanOrEqual(3);
      expect(Math.abs(g - fog[1]!), `${name} at row ${y}: green ${g} vs ${fog[1]}`).toBeLessThanOrEqual(3);
      expect(Math.abs(b - fog[2]!), `${name} at row ${y}: blue ${b} vs ${fog[2]}`).toBeLessThanOrEqual(3);
    }
  }
});
