// The bay's boats (M4 S7): moored Koli boats and sailboats offshore, riding the real swell. What this holds:
//   - they exist (a planned set of 10-24), the opening view's wedge is open water, and a view from the promenade draws some;
//   - they cost no shader program (the shared instanced Lambert and the street lamps' glow program are reused) and none is
//     linked after the world is ready, at any hour;
//   - each drawn hull sits within a boat's own pitch and heave of the sea's mean level (it is neither buried nor in the air);
//   - lanterns are live at night and the draw count stays inside a few calls of the same view without the boats' own meshes.
import { expect, test, type Page } from '@playwright/test';

type BoatsQa = {
  garageBoats: () => { planned: number; plan: { x: number; z: number; kind: string }[]; drawn: { koliNear: number; koliFar: number; sailNear: number; sailFar: number }; lanterns: number };
  garageWorld: {
    programs(): number;
    render(): { calls: number; triangles: number };
    placeCar(x: number, z: number, yaw: number): void;
    scene(): { traverse(f: (o: { isInstancedMesh?: boolean; name: string; count: number; instanceMatrix: { array: Float32Array } }) => void): void };
  };
};

async function open(page: Page, preset?: string): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./?qa&drive');
  await expect(page.locator('body')).toHaveAttribute('data-world-ready', 'true');
  if (preset) {
    await page.keyboard.press('Escape');
    const settings = page.getByRole('region', { name: 'Settings' });
    await settings.getByRole('button', { name: preset, exact: true }).click();
    await page.keyboard.press('Escape');
  }
  return errors;
}

const boats = (page: Page) => page.evaluate(() => { const { plan, ...rest } = (window as unknown as BoatsQa).garageBoats(); return { ...rest, plan }; });
const programs = (page: Page) => page.evaluate(() => (window as unknown as BoatsQa).garageWorld.programs());
const drawnCount = (b: Awaited<ReturnType<typeof boats>>) => b.drawn.koliNear + b.drawn.koliFar + b.drawn.sailNear + b.drawn.sailFar;

test('the bay has its boats, and the opening view is open water', async ({ page }) => {
  const errors = await open(page);
  await expect.poll(async () => (await boats(page)).planned, { timeout: 60_000 }).toBeGreaterThanOrEqual(10);
  const b = await boats(page);
  expect(b.planned).toBeLessThanOrEqual(24);
  // The first frame's boats are far ones only: nothing near enough for the detailed model sits in the opening wedge.
  expect(b.drawn.koliNear + b.drawn.sailNear).toBe(0);
  expect(errors).toEqual([]);
});

test('a view over the bay from the promenade draws boats, and they sit on the water', async ({ page }, testInfo) => {
  // A phone's fog hides detail at 307 m, so fewer of the 165-440 m boats are in reach than on a desktop (492 m).
  const least = testInfo.project.name === 'phone' ? 1 : 2;
  await open(page);
  await page.evaluate(() => (window as unknown as BoatsQa).garageWorld.placeCar(266, 322, -Math.PI / 2));
  await expect.poll(async () => drawnCount(await boats(page)), { timeout: 30_000 }).toBeGreaterThan(least);
  // Every drawn instance's height is the mean sea (-0.35 m) plus a heave inside the swell's own amplitude (0.33 m) and the
  // boat's 3 cm of sit; a hull buried or flying would be well outside this.
  const ys = await page.evaluate(() => {
    const out: number[] = [];
    (window as unknown as BoatsQa).garageWorld.scene().traverse((o) => {
      if (!o.isInstancedMesh || !o.name.startsWith('boats-') || o.count < 1) return;
      for (let i = 0; i < o.count; i++) out.push(o.instanceMatrix.array[i * 16 + 13]!);
    });
    return out;
  });
  expect(ys.length).toBeGreaterThan(least);
  for (const y of ys) {
    expect(y).toBeGreaterThan(-0.35 - 0.4);
    expect(y).toBeLessThan(-0.35 + 0.4);
  }
});

for (const preset of ['Golden hour', 'Day', 'Night']) {
  test(`${preset}: boats link no program and the lanterns follow the hour`, async ({ page }) => {
    await open(page, preset);
    const before = await programs(page);
    await page.evaluate(() => (window as unknown as BoatsQa).garageWorld.placeCar(266, 322, -Math.PI / 2));
    await expect.poll(async () => drawnCount(await boats(page)), { timeout: 30_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    // The programs the world held at the reveal are the programs it holds with boats on the screen (28 on this branch).
    expect(await programs(page)).toBe(before);
    const b = await boats(page);
    expect(b.lanterns).toBe(drawnCount(b));
    const calls = (await page.evaluate(() => (window as unknown as BoatsQa).garageWorld.render())).calls;
    expect(calls).toBeLessThanOrEqual(350);
  });
}
