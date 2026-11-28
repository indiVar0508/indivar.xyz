# Mumbai drive, M1 (drive out) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drive the M3 GTR out of the garage's roller door into a baked Marine Drive area, with slip-based tyres driven by the P60, on desktop and phone.

**Architecture:** A Node bake tool turns the committed OSM snapshot into 256 m tiles (render GLB + collision binary) and an `area.json`. A lazily loaded second canvas runs runek's `<World>` with `@react-three/rapier`; the car's body is a Rapier rigid body, and its wheels, tyres, engine and gearbox are stepped by the page's own `p60.wasm`. The AudioWorklet follows the page's engine while driving.

**Tech Stack:** TypeScript, React 19, R3F 9, three 0.186, `@runek/core` 0.18.0, `@react-three/rapier` 2.x, Rust (`p60` crate, wasm32), gltf-transform, osm2streets-js (bake only), fast-xml-parser and earcut (bake only), vitest, cargo test, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-28-mumbai-drive-design.md` (with `docs/research/2026-11-27-openstreetmap-driving.md`).

## Global Constraints

- The garage's JavaScript stays at most 450 KB gzip; the drive world's at most 2.0 MB gzip (spec §9).
- Builds never fetch map data; the only source is `garage/world/mumbai/osm/marine-drive-2026-11-28.osm.gz` (spec §5.2).
- Projection: local tangent plane at the area's centre, x east, y up, z = −north, accurate to 0.1 m at the area's edges.
- Bounding box: latitude 18.921–18.958, longitude 72.810–72.833. Tiles are 256 m squares.
- Car mass 1,120 kg; tyre radius from the crate (`TYRE_RADIUS`, 0.322 m); physics fixed at 120 Hz; tyre and drivetrain sub-steps of 1 ms.
- Road width: `width`, else `lanes` × 3.0 m, else a default per class; pavements raised 0.15 m; building height `height`, else `building:levels` × 3 m, else a default per type.
- Time of day: Night "21:00" (default), Day "16:00", Live timezone "Asia/Kolkata". Gearbox: Automatic by default.
- Credit "© OpenStreetMap contributors", linked to https://www.openstreetmap.org/copyright, visible while driving.
- Keys: W/↑ throttle, S/↓ brake then reverse, A/D/←/→ steer, Space handbrake, E/Q gear up/down (manual), C camera, R reset, Esc settings.
- The garage's views, rolling road and its existing tests are unchanged. Copy and tone follow the existing UI text.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A frame that takes 1 s (tab in the background, a slow phone): the physics must not explode or tunnel; the fixed-step accumulator caps catch-up at 4 steps (Task 9).
2. Driving at the area's edge or the sea wall at 250 km/h: the car stays inside (Task 6's walls, Task 11's e2e).
3. The car upside down or stuck on a kerb: R puts it upright on the nearest road (Task 9).
4. Two thumbs on a phone: steering and throttle at once, and a thumb sliding off a pedal (Task 10's input tests).
5. Drive out, back to the garage, drive out again: no doubled engines, sounds or canvases (Task 12's e2e).

---

### Task 1: Two JavaScript budgets

**Files:**
- Modify: `garage/vite.config.ts` (`build.manifest: true`)
- Modify: `garage/tools/check-bundle.ts`
- Create: `garage/build/budget.ts`, `garage/build/budget.test.ts`

**Interfaces:**
- Produces: `splitChunks(manifest: ViteManifest): { garage: string[]; drive: string[] }`. `garage` is the entry's file and every chunk reachable from it through `imports` (static); everything else that is a `.js` file is `drive`. `BUDGETS = { garage: 450, drive: 2048 }` (KB gzip).

- [ ] **Step 1:** Test `splitChunks` on a hand-written manifest: entry `index.html` imports `a.js`; `a.js` has `dynamicImports: ['world.js']`; `world.js` imports `rapier.js`. Expect `garage = ['index.js', 'a.js']`, `drive = ['world.js', 'rapier.js']`.
- [ ] **Step 2:** Run `npx vitest run build/budget.test.ts`; expect FAIL (module missing).
- [ ] **Step 3:** Implement; `check-bundle.ts` reads `dist/.vite/manifest.json`, prints both totals and fails if either is over its budget.
- [ ] **Step 4:** `npm run build && npm run check:bundle`; expect "garage 436 KB of 450", "drive 0 KB of 2048".
- [ ] **Step 5:** Commit "Give the drive world its own JavaScript budget".

### Task 2: Spike — runek's World and Rapier in a lazy canvas

**Files:**
- Modify: `garage/package.json` (dependencies `@runek/core` `0.18.0` exact, `@react-three/rapier`; `overrides` so runek's `three` peer is the garage's 0.186)
- Create: `garage/src/world/DriveWorld.tsx`, `garage/src/world/index.ts` (the lazy entry: `export { DriveWorld }`)
- Create: `garage/src/world/qa.ts` (QA hooks: `window.garageWorld = { bodies: () => number; carPosition: () => [x, y, z] | null }`)
- Create: `garage/tests/drive.spec.ts`
- Modify: `docs/superpowers/specs/2026-11-28-mumbai-drive-design.md` §9 with the measured sizes and the Rapier build chosen

**Interfaces:**
- Produces: `DriveWorld({ time, onExit }: { time: 'night' | 'day' | 'live'; onExit: () => void })`, a full-screen component rendering runek's `<World time | timezone fog dpr={[1, 1.5]}>` with runek's `Ocean` and `Sky` copied in through `npx @runek/cli add ocean sky lightrig` into `garage/src/world/runek/`. For the spike it also drops a 1 m box onto a ground plane.
- Produces: the `?drive` URL parameter (QA only) that mounts `DriveWorld` directly, for tests.

- [ ] **Step 1:** Write the Playwright test `'opens the drive world on its own canvas, with physics stepping'`: open `/?qa&drive&quality=low`, wait for `body[data-world-ready="true"]`, expect one `canvas`, expect `garageWorld.bodies()` ≥ 1, and the box's y falls below 1 within 2 s. Desktop and phone projects.
- [ ] **Step 2:** Run it; expect FAIL.
- [ ] **Step 3:** Install, copy runek components, implement `DriveWorld` and the `?drive` hook in `App.tsx` (lazy `import('./world')`).
- [ ] **Step 4:** Try pointing `@react-three/rapier` at `@dimforge/rapier3d` (normal build, separate `.wasm`) with a Vite alias of `@dimforge/rapier3d-compat` to a shim `garage/src/world/rapierShim.ts` (`export * from '@dimforge/rapier3d'; export const init = async () => {}; export default` the namespace). Keep it if the test passes in both projects; otherwise remove it and use the compat build. Record the drive budget figures from `check:bundle`.
- [ ] **Step 5:** Run the test, `npm test`, `npm run build && npm run check:bundle`; expect all pass, the garage still under 450 KB.
- [ ] **Step 6:** Commit "Open a drive world in its own canvas: runek's World with Rapier", with the measurements in the message and the spec.

### Task 3: Projection and OSM reading

**Files:**
- Create: `garage/tools/world/project.ts`, `garage/tools/world/osm.ts`, and their `.test.ts` beside them (add `tools/**/*.test.ts` to vitest's `include`)
- Create: `garage/tools/world/fixtures/crossing.osm` (two crossing roads, one building, one coastline way)

**Interfaces:**
- Produces: `AREA = { south: 18.921, north: 18.958, west: 72.81, east: 72.833 }`; `projection(area): { toLocal(lat, lon): [x: number, z: number]; toLatLon(x, z): [lat, lon] }` centred on the box.
- Produces: `readOsm(xml: string): Osm` where `Osm = { nodes: Map<number, { lat; lon; tags }>; ways: { id; nodes: number[]; tags: Record<string, string> }[]; relations: { id; members: { type; ref; role }[]; tags }[] }`, using fast-xml-parser.

- [ ] **Step 1:** Tests: the centre maps to [0, 0]; north is −z; the box's corners round-trip to under 1e-7°; distances between the corners agree with the haversine distance to within 0.1 m; `readOsm` on the fixture finds 2 roads, 1 building and 1 coastline with their tags.
- [ ] **Step 2:** `npx vitest run tools/world`; expect FAIL.
- [ ] **Step 3:** Implement (the projection is an equirectangular tangent plane scaled by the WGS84 radii of curvature at the centre).
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit "Read the OSM snapshot and project it onto the area's own metres".

### Task 4: Spike — roads from osm2streets

**Files:**
- Create: `garage/tools/world/roads.ts`, `garage/tools/world/roads.test.ts`
- Modify: `garage/package.json` (devDependency `osm2streets-js`)

**Interfaces:**
- Consumes: Task 3's `readOsm`, `projection`.
- Produces: `buildRoads(xml: string, osm: Osm, proj): Roads` where `Roads = { surfaces: Polygon[]; markings: Polygon[]; kerbs: Polyline[]; graph: { nodes: [x, z][]; edges: { from; to; lanes; oneway: boolean; points: [x, z][] }[] } }`, all in local metres (`Polygon = [x, z][]`, outer ring only, counter-clockwise).

- [ ] **Step 1:** Tests on the fixture: one junction polygon where the roads cross; the road surfaces cover each road's centreline; a road tagged `lanes=2` is 6.0 m wide ± 0.1; every surface polygon is simple and counter-clockwise.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Run osm2streets-js (`new JsStreetNetwork(xml, clip, options)`, then its lane polygons, intersections and markings as GeoJSON), projecting its WGS84 output. If it fails on the real snapshot, implement the fallback instead: centreline ribbons with mitred joins, and junctions filled by intersecting neighbouring ribbon edges sorted by angle (research §5). Skip `tunnel=*` ways; their portals get walls in Task 6.
- [ ] **Step 4:** Run the tests; then a check script on the real snapshot prints the counts and timing. Expect it to finish in under 60 s.
- [ ] **Step 5:** Commit "Build Marine Drive's roads from OSM", noting which path was taken.

### Task 5: Buildings, ground, coast and edges

**Files:**
- Create: `garage/tools/world/buildings.ts`, `garage/tools/world/coast.ts`, and their tests
- Modify: `garage/package.json` (devDependency `earcut`)

**Interfaces:**
- Produces: `buildingHeight(tags): number` (`height`; else `building:levels` × 3; else by type: `house` 7, `apartments` 18, `commercial` 15, `office` 21, `hotel` 24, `college`/`school` 12, `religious`/`church`/`temple` 14, other 12); `extrudeBuildings(osm, proj): Mesh` (walls and flat roofs, triangulated with earcut) and `buildingWalls(osm, proj): Polygon[]` for collision.
- Produces: `landPolygon(osm, proj, area): Polygon[]` from the coastline ways closed along the box; `seaWall(osm, proj): Polyline[]` (the coastline where it meets land along Marine Drive); `edgeWalls(area, proj): Polyline[]` (the box).

- [ ] **Step 1:** Tests: `buildingHeight({ 'building:levels': '6' })` is 18; `{ height: '40 m' }` is 40; `{ building: 'yes' }` is 12; a square footprint extrudes to 4 walls and a 2-triangle roof; the fixture's coastline closes into one land polygon on the correct side.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement. Buildings with `building:part`s use the parts, not the outline (research §5).
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit "Extrude Marine Drive's buildings and close its coastline".

### Task 6: The bake: tiles, collision and the area file

**Files:**
- Create: `garage/tools/bake-world.ts` (script `npm run bake:world`), `garage/src/world/format.ts`, `garage/src/world/format.test.ts`, `garage/src/world/manifest.ts` (asset contract, like `src/drive/manifest.ts`)
- Modify: `garage/tools/check-assets.ts` (check the world's files)
- Create: `garage/public/world/mumbai/area.json`, `garage/public/world/mumbai/tiles/<i>_<j>.glb`, `<i>_<j>.col`

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces: `Area = { version: 1; tile: 256; bounds: { minX; maxX; minZ; maxZ }; tiles: { i: number; j: number; triangles: number; bytes: number }[]; spawn: { position: [x, y, z]; heading: number }; credit: '© OpenStreetMap contributors' }`.
- Produces: `.col` format, read by `decodeCollision(buffer: ArrayBuffer): { ground: Float32Array; kerbs: Float32Array; walls: Float32Array }` (each a flat triangle list, x y z per vertex) and written by `encodeCollision(...)`: header `"COL1"`, then three `u32` triangle counts, then the three float32 lists.
- Render GLB per tile, merged by material, named `road`, `marking`, `pavement`, `ground`, `building`, `roof`, `seawall`; meshopt-compressed with gltf-transform.
- The spawn is the end of a `service` road meeting Marine Drive between Churchgate and the sea; the bake picks the first one north of the Churchgate station node and prints it.

- [ ] **Step 1:** Tests: `decodeCollision(encodeCollision(x))` round-trips; the asset contract rejects a tile over 1.5 MB or 120,000 triangles, a road tile without ground triangles, and a missing `credit`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement the bake: pavements raised 0.15 m with kerb faces; walls at the edges and tunnel portals, 1.2 m high; the sea wall 1.0 m high. Run `npm run bake:world`; it prints tile counts, total MB and triangles.
- [ ] **Step 4:** `npm test` (includes `check-assets`); expect PASS. Record the area's total size in the spec's §9 and decide: under 15 MB, load all tiles at once in M1.
- [ ] **Step 5:** Commit "Bake Marine Drive into tiles and collision".

### Task 7: The car's wheels and tyres in the crate

**Files:**
- Create: `garage/crates/p60/src/car.rs` (with `#[cfg(test)] mod tests`)
- Modify: `garage/crates/p60/src/drivetrain.rs` (road mode), `garage/crates/p60/src/lib.rs` (exports), `garage/src/engine/p60.ts` (bindings)

**Interfaces:**
- Drivetrain gains `Axle { inertia: f32, load: f32 }` and `step_axle(&mut self, rpm, net, running, dt, axle: Axle) -> f32`, which the existing `step` calls with the rollers' axle (`WHEEL_INERTIA`, `road_load()`), so the garage is unchanged. On the road, `inertia` is 3.0 kg·m² (the wheels and driveline) and `load` is the rear tyres' reaction torque. In road mode the wheel speed is signed; a reverse gear `R` (ratio −1st's, illustrative) is selected through `Drivetrain::set_reverse(bool)`, only when stopped.
- `car.rs`: `Car { engine: Engine, drive: Drivetrain, wheels: [Wheel; 4], steer: f32, auto: bool }`, wheel order FL, FR, RL, RR. `Car::prepare(&mut self, dt: f32, inputs: Inputs)` sets the steering angle (max 0.6 rad at rest, falling to 0.12 rad at 200 km/h). `Car::step(&mut self, dt: f32, contacts: &[Contact; 4]) -> [Force; 4]` runs 1 ms sub-steps of engine, clutch, gearbox, a viscous LSD (locking torque 40 N·m per rad/s of speed difference, illustrative) and the four wheels' spin, and returns each wheel's force.
- `tyre_force(slip_ratio: f32, slip_angle: f32, load: f32) -> (f32, f32)`: linear in each slip up to a peak, clipped together to μ × load (μ 1.4), with the low-speed blend below 3 m/s.
- `Contact { hit: bool, compression: f32, compression_speed: f32, forward_speed: f32, side_speed: f32 }`; `Force { suspension: f32, forward: f32, side: f32 }` (newtons along the contact normal and the wheel's forward and side axes). Suspension: rest length 0.30 m, 60 kN/m, 4 kN·s/m bump, 6 kN·s/m rebound per wheel (illustrative).
- `AutoBox`: up at 8,000 rpm at full throttle (6,500 at half), down below 3,500 rpm, never into an over-rev; R when stopped with the brake held for 0.5 s.
- Exports (page instance): `drive_init()`, `drive_io() -> *mut f32` (one shared array; layout table below), `drive_prepare(dt: f32)`, `drive_step(dt: f32)`. The page reads rpm, load, gear, wheel spins and steer from the array.

| `drive_io` slots | Contents |
| --- | --- |
| 0–5 | inputs: throttle, brake, steer (−1…1), handbrake, shift (−1, 0, 1), auto (0/1) |
| 6–25 | contacts ×4: hit, compression, compression_speed, forward_speed, side_speed |
| 26–37 | forces ×4: suspension, forward, side |
| 38–47 | state: steer angle, rpm, load, gear (−1 R, 0 N, 1–6), wheel spin ×4 (rad/s), speed (m/s) |

- [ ] **Step 1:** cargo tests:
  - `full_throttle_in_first_spins_the_rears_from_a_standstill` (rear slip ratio > 0.2 in the first 0.5 s on μ 1.4);
  - `hard_braking_at_100_kmh_locks_the_wheels` (all four spins reach 0 while the ground still moves);
  - `a_steady_corner_holds_up_to_the_friction_limit` (lateral force ≤ 1.4 × load, and saturates);
  - `the_lsd_sends_torque_to_the_slower_rear_wheel`;
  - `stays_stable_at_120_hz_with_1_ms_substeps` (rest on four contacts for 10 s: suspension settles, no forces above 2 × weight);
  - `the_rolling_road_is_unchanged` (the existing drivetrain tests pass untouched);
  - `the_automatic_box_changes_up_at_full_throttle_and_down_as_the_revs_fall`.
- [ ] **Step 2:** `cargo test --release` in `garage/crates/p60`; expect FAIL.
- [ ] **Step 3:** Implement, then `npm run build:wasm` (keep the worklet's code path the same).
- [ ] **Step 4:** cargo tests and `npm test` pass; `p60.test.ts` checks the `drive_io` layout constants match `p60.ts`.
- [ ] **Step 5:** Commit "Give the crate a car: four wheels with slip, a limited-slip differential and an automatic box".

### Task 8: The sound follows the page's engine

**Files:**
- Modify: `garage/crates/p60/src/synth.rs`, `lib.rs` (`synth_follow(rpm: f32, load: f32, gear: i32, throttle: f32)`), `garage/public/wasm/p60-worklet.js` (command `follow`), `garage/src/audio/engineSound.ts` (`follow(state)`), `garage/src/audio/worklet.test.ts`

**Interfaces:**
- Produces: `audio.follow({ rpm, load, gear, throttle })`, sent each frame while driving. In follow mode the worklet stops stepping its own drivetrain and eases the synth's engine to the given rpm and load across each block (no jumps); `audio.follow(null)` returns to the garage's mode.

- [ ] **Step 1:** Worklet test `'follows the page's engine while driving'`: after `follow` at 5,000 rpm, the reported rpm is within 50 of 5,000 after 0.1 s, and the output has no step larger than the existing click threshold.
- [ ] **Step 2–4:** Fail, implement, pass (`npx vitest run src/audio`, `cargo test`).
- [ ] **Step 5:** Commit "Let the engine sound follow the page's engine".

### Task 9: The car in the world

**Files:**
- Modify: `garage/tools/blender/prepare_car.py`, `garage/src/car/manifest.ts` (+ tests): split the front wheels too, as `Steer_FL`/`Steer_FR` (turn about y) holding `Wheel_FL`/`Wheel_FR` (turn about x); rebuild with `npm run prepare:car`
- Create: `garage/src/world/Car.tsx`, `garage/src/world/carPhysics.ts` (+ test), `garage/src/world/ChaseCamera.tsx`

**Interfaces:**
- Consumes: Task 7's `drive_io` layout; the car GLB's `Marker_Wheel_*`.
- Produces: `stepCar(sim: CarSim, world: RapierWorld, body: RigidBody, dt: number): void` in `carPhysics.ts`: ray-cast down from each wheel mount (rest length + radius), fill the contacts, `drive_step`, apply each force as an impulse at the contact point, and update the wheel visuals' steer and spin. A fixed-step accumulator at 1/120 s runs at most 4 steps per frame.
- Produces: `resetCar(body, area): void` (R): upright, on the nearest road graph point, facing along it, speed 0.
- Produces: `ChaseCamera({ target, mode: 'chase' | 'bumper' })`.

- [ ] **Step 1:** Tests: the car manifest requires the four wheel pivots; `carPhysics` with a fake world (a flat ground at y 0) settles the body at rest height within 2 s; a 1 s frame runs exactly 4 sub-steps; `resetCar` from upside down leaves it upright on the nearest road point.
- [ ] **Step 2–4:** Fail, implement, pass.
- [ ] **Step 5:** Commit "Put the M3 GTR in the world on its own wheels".

### Task 10: Controls on keyboard, gamepad and phone

**Files:**
- Create: `garage/src/world/input.ts` (+ test), `garage/src/world/ui/TouchControls.tsx`

**Interfaces:**
- Produces: `mergeInputs(keys: KeyState, pad: PadState | null, touch: TouchState): Inputs` (the larger of each source's throttle and brake; steering from whichever source moved last; speed-sensitive steering stays in the crate). `TouchState` comes from `TouchControls`: a steering slider on the left (pointer capture, returns to centre on release), throttle and brake pedals on the right, handbrake and camera buttons; each pointer is tracked by id.

- [ ] **Step 1:** Tests: W gives throttle 1; S at speed is brake; two pointers (steer left, throttle) both apply; a pointer leaving the pedal releases it; the gamepad's right trigger 0.5 gives throttle 0.5.
- [ ] **Step 2–4:** Fail, implement, pass.
- [ ] **Step 5:** Commit "Drive with keys, a gamepad, or thumbs".

### Task 11: The area in the world

**Files:**
- Create: `garage/src/world/Area.tsx`, `garage/src/world/ui/Hud.tsx`, `garage/src/world/ui/Settings.tsx`, `garage/src/world/ui/Credit.tsx`
- Modify: `garage/src/world/DriveWorld.tsx` (replace the spike's box with the area, the car and the camera)
- Modify: `garage/tests/drive.spec.ts`

**Interfaces:**
- Consumes: Task 6's `Area` and `decodeCollision`; Tasks 9–10.
- Produces: `Area` loads `area.json`, every tile's GLB, and Rapier fixed trimesh colliders from each `.col` (ground and kerbs; walls); the car spawns at `area.spawn`. The HUD shows km/h, the existing tachometer component (fed from `drive_io`), and the gear. Settings hold time of day, gearbox and camera (quality comes from the garage's store). The credit is always visible.

- [ ] **Step 1:** Playwright (desktop and phone): with `?qa&drive`, the car stands at the spawn; holding W for 3 s takes it over 30 km/h; the credit link points at the OSM copyright page; switching to Day changes runek's world time; driving at the sea wall with W held for 10 s leaves the car inside the area (`carPosition` inside `bounds`); a 1 s stall (`page.clock` or a busy loop) leaves the car on the ground.
- [ ] **Step 2–4:** Fail, implement, pass.
- [ ] **Step 5:** Commit "Drive Marine Drive".

### Task 12: Out of the door and back

**Files:**
- Modify: `garage/src/state/store.ts` (`mode: 'garage' | 'drive'`, `driveOut()`, `backToGarage()`), `garage/src/App.tsx` (one canvas at a time, a fade), `garage/src/ui/EngineDock.tsx` (Drive out button), `garage/src/scene/Garage.tsx` (the door rises and the car rolls back)
- Modify: `garage/tests/drive.spec.ts`, `garage/README.md` and the repository `README.md`, `CREDITS.md`

**Interfaces:**
- Produces: `driveOut()` starts the engine if off, starts the world's import, raises the door and rolls the car back 3 m over 2 s, then fades to the drive world once it is ready; the engine hands over (the page's sim starts at the worklet's rpm, then `audio.follow`). `backToGarage()` fades back with the engine running in neutral and the worklet in its own mode again.

- [ ] **Step 1:** Playwright: from the garage, Drive out reaches the world with one canvas and the engine running; Garage returns with one canvas; doing both twice leaves one canvas, one AudioWorklet node and no page errors; the garage's existing suites still pass.
- [ ] **Step 2–4:** Fail, implement, pass; `npm test`, `cargo test`, `npm run build && npm run check:bundle`, `npx playwright test`.
- [ ] **Step 5:** Commit "Drive out of the garage into Mumbai, and back".

After Task 12: screenshots at 1512×789 and on a phone, day and night, for the owner to drive and review M1.
