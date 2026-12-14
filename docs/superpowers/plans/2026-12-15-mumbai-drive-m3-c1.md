# Mumbai drive M3, checkpoint 1: feel and groundwork

> **For agentic workers:** executed subagent-driven. pi implements each task, Claude reviews, and Codex critiques.
> As in M2, and at the owner's ask to save tokens, each task is a brief with acceptance tests, not full code. Read the
> code a task names before changing it.

**Goal:** After this checkpoint:
- the car feels planted;
- the drive loads without freezing;
- golden hour is the default, with sky light and haze;
- the car reads in any light;
- the sea face has its new cross-section in plain shapes, seen from a chosen opening view.

**Spec:** `docs/superpowers/specs/2026-12-14-mumbai-drive-m3-design.md`. This plan covers checkpoint 1:
- §1 handling;
- §2 loading;
- §3 light (without bloom and the sun shadow);
- the greybox from §4.

Checkpoints 2–4 get their own plans, written once this one is done.

**Branch:** `garage-mumbai-m3`, stacked on `garage-mumbai-m2`, which is stacked on PR #4. Nothing is pushed.

## Global Constraints

**Budgets**
- The garage's JavaScript stays at most 450 KB gzip (it is at 447 KB). Only a few lines of idle prefetch may go there; everything else loads with the drive.
- The drive's JavaScript stays at most 2048 KB gzip (it is at 203 KB).
- No frame exceeds 350 draw calls or 600k triangles.

**Rendering**
- Stay on three 0.186. If `postprocessing` is touched, pin three to `~0.186`.
- Program keys are fixed per tier before compiling: light counts, shadows, tone mapping and fog type. At run time only uniforms change. Switching a setting while driving never recompiles a shader.

**Assets and behaviour**
- Assets are original or CC0, and credited on the Credits page.
- M2's behaviour and tests stay:
  - streaming;
  - the traffic worker and bumps;
  - failure recovery;
  - the QA hooks (`window.garageWorld`, `garageTraffic` and `garageArea` with `?qa`).
- The radio dock is never covered (`.radio` z-index 30, loading overlay 18, curtain 45). The YouTube player stays visible at 200×200 or larger.

**Machine rules**
- Never play audio or start the engine in the owner's own Chrome. Use headless Playwright only.
- Before using a port, check it is free. Never use 4173 (the owner's preview) or 4176 (Playwright's default, which may be another project's). Stop any server you start, by its pid.
- Run Playwright with `GARAGE_URL=http://localhost:<your port>/` against a `vite preview` you start yourself.

**Tests**
- Use vitest for logic. Physics uses the real `p60.wasm` and real Rapier, as `src/world/carPhysics.test.ts` does.
- Use Playwright for the desktop and phone projects.
- Every existing suite keeps passing.

**Commits**
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commits pi drafted also say: "Drafted with the pi agent (deepseek-v4.1-flash via Ollama), reviewed by Claude."
- Nothing is pushed without the owner's ask.

## Review Focus

1. **Assists that yank.** If a torque cut or corrective yaw moment switches on or off within a single physics step, the player feels it. Every assist ramps in and out over at least 0.1 s. The car goes where the wheels point.
2. **Analogue input through the ramps.** Gamepad and touch steering stay as quick as today. The keyboard ramps apply only to digital sources. Mixing a keyboard and a pad still follows whichever moved last.
3. **Changing a setting mid-drive.** Switching the time preset or Assists while driving does not change the program count, does not reset physics, and causes no frame gap over 150 ms.
4. **Leaving mid-load and coming back.** Going Garage, then Drive again, with the staged loader and the garage canvas release:
   - no contexts pile up (the leak tests still pass);
   - progress never sticks;
   - nothing is compiled twice.
5. **Phones with the new haze and sky light.**
   - The Pixel 7 profile holds at least 30 fps on its tier.
   - Nothing pops at the fog edge.
   - The start view still shows the sea.

## Order and tracks

Most tasks touch `DriveWorld.tsx`, `Settings.tsx` or the Ocean, so tasks run in waves of two that share as little as possible. Each task keeps its logic in its own module and wires it into `DriveWorld.tsx` in as few lines as it can. Claude rebases each finished task onto the current branch, resolves conflicts and reruns the affected checks before fast-forwarding.

1. **P0, alone.** The baseline is measured on M2, on a quiet machine.
2. **H1 and S1.** The crate and inputs; the bake.
3. **H2 and L1.** The crate; the loading path in `App.tsx` and the loading UI.
4. **H3 and G1.** The camera; the sky, the presets and the lamps.
5. **G2 and V1.** Fog and draw distance; vehicle shadows and lights.
6. **L2 and S2.** Compiling after G1 and V1 have settled the materials; choosing the view once H3, S1, G1, G2 and V1 are in.
7. **L3, alone at the end,** with the final timing gates.

Measurements, the frame-time project and every timing gate run with nothing else running.

## Tasks

### P0. A repeatable perf harness and the M2 baseline

**Files:** a new `garage/tools/perf.ts` (Node with Playwright), an npm script `perf`, and the results in `docs/research/2026-12-15-m3-baseline.md`.

**The browser setup.** Start from the diagnosis script (the brief gives its path). Use:
- the `chromium` channel, with `--use-angle=gl --ignore-gpu-blocklist --enable-gpu-rasterization`;
- a viewport of 1512×789;
- a production `vite preview` build, without `?qa`, because `?qa` turns on `preserveDrawingBuffer`.

**`npm run perf -- load --url <u> --runs 3`.** Each run uses a fresh browser. Record the following, in milliseconds from the Drive click:
- `overlay`: when the loading overlay is first visible;
- `ready`: when the world reports ready;
- `interactive`: the first painted frame after ready in which the car responds to a held W key (its speed rises);
- `maxGap`: the longest interval between `requestAnimationFrame` callbacks from the click until 10 s after the reveal, with its start time;
- every long task over 50 ms in that window, and the longest;
- the user-timing marks present (none today; L1 adds them).

Run two cases:
- `immediate`: click as soon as the garage is ready;
- `prefetched`: wait 12 s idle in the garage, then click.

The `--phone` option applies a Pixel 7 profile with 4× CPU throttling and network at 12 Mbps down, 4 Mbps up and 70 ms latency, all through CDP, and records `ready`.

Report the median and spread of each.

**`npm run perf -- frames --url <u> --time <preset>`.**
1. Load the drive.
2. Wait until streaming has settled: no tile pending for 3 s.
3. Hold W for 4 s, then coast for 6 s, recording `requestAnimationFrame` deltas.
4. Report the median, p95 and max frame times.

Take draw calls, triangles and the program count from one separate run with `?qa`, which exposes the renderer. These counts don't depend on `preserveDrawingBuffer`.

Run it:
- for each tier: desktop at 1512×789 with the tier the garage picks there, and the Pixel 7 profile (find whether a tier can be forced by query; `tests/tier-drop.spec.ts` is a lead);
- for each preset: Night and Day.

**Output.** JSON to `garage/perf-results/` (gitignored), and a markdown table the harness can append to a doc.

**Acceptance:**
- Both subcommands run end to end on M2.
- `docs/research/2026-12-15-m3-baseline.md` has M2's numbers:
  - loading, in both cases, plus the phone;
  - frame median, p95 and max per tier and preset;
  - draw calls, triangles and programs.
- No product code changes in this task.

### H1. Handling tests, the speed-sensitive steering limit and the keyboard ramps

**Files:**
- `garage/crates/p60/src/car.rs`: `steering_lock` and an `assists` flag in `Inputs`;
- `garage/src/engine/p60.ts`: a `DRIVE_IO` slot, passed the way `auto` is;
- `garage/src/world/carPhysics.ts`;
- the rig in `carPhysics.test.ts`, moved into a new `garage/src/world/testRig.ts`;
- a new `garage/src/world/handling.test.ts`;
- a new `garage/src/world/ramps.ts`, with a test;
- `src/world/input.ts`: sources say whether they are digital;
- `src/world/ui/Settings.tsx`: "Assists: On / Off", default On;
- `DriveWorld.tsx`;
- `public/wasm/p60.wasm`, rebuilt with `npm run build:wasm`.

**The rig and its measurements.** The rig is the vitest one, with real Rapier and the real wasm. Give it a 2 km square flat floor. Each 1/120 s physics step, a scripted driver presses keys. The keys go through the real `ramps.ts`, then `DRIVE_IO`, with the automatic gearbox. Measure:
- speed;
- β: the body's sideslip at the centre of mass, `atan2(lateral velocity, forward velocity)` in the body frame;
- yaw rate and heading;
- lateral acceleration: the change in linvel along the body's side axis over 5 steps, averaged.

To reach a test speed, the driver holds W until the speed is reached. It then keeps the speed bang-bang with W, still through the ramps.

**The tests.** All run with assists on, except tests 9 and 10. "No spin" means |β| ≤ 10° throughout.

1. **Full steer at 60 km/h and at 100 km/h.** Full left held for 1.5 s, then released: max |β| ≤ 6°. Within 0.6 s of the release, |β| ≤ 2°. Repeat to the right.
2. **Lateral grip.** In test 1, the mean lateral acceleration over 0.5–1.5 s is at least 0.8 g, at both speeds.
3. **Response.** The lateral acceleration reaches 63% of its mean over 1.0–1.5 s within 0.35 s of the key going down.
4. **Lane change at 100 km/h.** A keys-only driver changes lanes by 3.5 m:
   - Its law: a fixed proportional-derivative law on lateral offset and heading, with a dead band, turned into left, right or nothing. Pick the gains once and don't tune them per case.
   - Pass: within 2.5 s of the first key press, the car is within 0.3 m of the target line with a heading error of 2° or less, and both still hold 1 s later.
   - |β| ≤ 5° throughout.
5. **Lift-off mid-corner at 100 km/h.** Full steer with W held for 1 s, then W released, steering held, for 1 s: max |β| ≤ 8°.
6. **Throttle out of a slow corner.** At 40 km/h in 2nd gear, full steer for 1 s, then full throttle for 2 s: no spin.
7. **Throttle while turning at 60 km/h.** Full throttle with full steer for 2 s: no spin.
8. **Acceleration.** 0–100 km/h takes 5.0 s or less, from rest, through the throttle ramp.
9. **Assists off reproduce today.** Full steer at 100 km/h gives β ≥ 8° within 0.6 s, and 0–100 km/h takes 4.2 ± 0.3 s.
10. **A Rust unit test:** `steering_lock` with assists off equals today's `LOCK / (1 + LOCK_FALL·|v|)`.

**Build.**
- **The steering limit, with assists on.** Start from `min(LOCK, atan(2.646·9.81/v²) + 0.014)` rad. Tune it within the tests.
- **The keyboard ramps,** in `ramps.ts:`
  - steering ramps in over 0.15–0.25 s and returns to centre in about 0.1 s;
  - a reversal passes through centre at the return rate;
  - throttle ramps over about 0.3 s, and brake over about 0.12 s;
  - analogue sources (pad, touch) pass straight through.
- **No stacked lag.** With assists on, the crate's own `STEER_SECONDS` lag may shrink.
- **The setting.** Assists reach the crate through `DRIVE_IO`. Changing the setting mid-drive takes effect on the next step, with no reset.

**What H1 must pass.** Tests 1–4 and 8–10 pass after H1. If any of 5–7 still fail, mark them `it.skip`, with the measured value in a comment, and list them in the report; H2 takes them.

**Also must pass:** the existing `carPhysics.test.ts`, `input.test.ts`, `cargo test` in `crates/p60`, and Playwright `drive.spec.ts` on desktop and phone.

### H2. Assists for what remains

**Files:** `crates/p60/src/car.rs`, and `drivetrain.rs` if needed; `carPhysics.ts`, if downforce becomes a body force; the tests from H1; the rebuilt wasm.

**Build only what H1's failing tests and the spec call for:**
- **Traction control:** limit the rear slip ratio to about 0.10–0.12 by cutting drive torque smoothly.
- **ABS:** at about −0.12 slip. It never acts on the handbrake.
- **A stability assist:**
  - a torque cut first;
  - then a bounded corrective yaw moment, preferably by braking one wheel, as a real stability control does;
  - ramped in and out over at least 0.1 s.
- **Downforce:** 0.65·v² N, split 40% front and 60% rear. It acts through the suspension: either a body force at the axles that the springs carry, or the crate's load. It is not an extra grip factor.
- **Gear hold:** the automatic gearbox doesn't upshift in a corner, meaning lateral acceleration above about 0.3 g or steering above about 30% of the lock. Kickdown still works.
- **A slight understeer bias,** only if the numbers need it.

All of the above apply only with assists on.

**Acceptance:**
- All ten H1 tests pass, with none skipped.
- Assists off is unchanged: test 9.
- `cargo test` and the unit suite pass.
- `drive.spec.ts` passes on both projects.
- The report gives each test's measured numbers, before H2 and after.

### H3. The chase camera

**Files:** `src/world/ChaseCamera.tsx`; its logic moved into a pure `src/world/chaseRig.ts`, with tests in `ChaseCamera.test.ts` or `chaseRig.test.ts`.

**Build:**
- **Placement:** height 2.4–2.6 m, 6.2 m behind the car, aimed at a point 5–7 m ahead of the car about 1 m up.
- **Following a slide:** above about 10 m/s, the camera's yaw blends 25–35% toward the direction of travel. The blend fades in between 8 and 12 m/s, so in a slide the camera looks where the car is going.
- **Field of view:** it widens a little with speed. Check today's value; about +6° by 200 km/h.
- **Damping:** exponential in dt, so it doesn't depend on the frame rate. The bumper camera is unchanged.

**Acceptance (unit tests):**
- the pose for a given car pose, velocity and speed;
- the blend at 5, 10 and 20 m/s;
- one motion sampled at 30 fps and at 144 fps ends within 1 cm and 0.2° of the same pose;
- `drive.spec.ts` passes.

### L1. Loading: instrument it, answer at once, show honest progress

**Files:**
- `DriveWorld.tsx`;
- `ui/Loading.tsx`, `ui/WorldLoading.tsx` and `loadingTime.ts`;
- the garage's Drive button and the transition code (find `.engine-drive`);
- `streaming.ts`;
- `tests/loading.spec.ts` and `Loading.test.tsx`.

**Build:**
- **Marks.** Add `performance.mark` at each stage, named `drive:<stage>`:
  - the click;
  - the drive chunk loaded;
  - physics ready (Rapier and p60);
  - area.json;
  - each near tile;
  - the start of compiling, and each compile batch;
  - each texture upload;
  - the first frame;
  - the reveal;
  - the start and end of the garage teardown.

  Add `performance.measure` for the spans. Marks cost nothing, so they stay in production.
- **Answer at once.** Within 100 ms of the click there is a visible response: the button's pressed state, and the overlay or curtain starting. The overlay appears at 2.6 s today. Find what blocks it (main-thread mount work, Rapier initialisation, the chunk import) and paint the overlay first.
- **Staged progress.** The stages are Physics, Waterfront ("n of N tiles"), Graphics ("n of N") and Ready:
  - the bar moves by stage weights, and within a stage by n of N;
  - the text or the bar changes at least every second, except while waiting on the network, when it names what it waits for.
- **Keep M2's look:** the loading map, with the radio dock uncovered.

**Acceptance:**
- **The perf harness:** the overlay appears within 150 ms of the click (median of 3), and every mark shows up in production.
- **`Loading.test.tsx`:** the stage arithmetic, including the bar never moving backwards.
- **`loading.spec.ts`:** the stages appear in order on desktop and phone.
- **Leak and reveal:** `leak.spec.ts` and `reveal.spec.ts` pass.

### L2. Compile without freezing: fewer programs, small batches, one texture per frame

**Files:**
- `DriveWorld.tsx` (`EarlyCompile`, `WorldReady`);
- `Area.tsx` (`shareMaterials`);
- the materials in components such as `StreetLights`, `Moon`, `runek/Ocean`, `runek/Sky`, the traffic models and the car;
- `tools/prepare-car.ts` and `src/world/Car.tsx`.

**Build:**
- **Inventory.** List every distinct program with its material and link time, measured one at a time in a `?qa` mode. Put the list in the report.
- **Cut the count.**
  - one shared material per family;
  - fixed light counts;
  - the same defines across a family.

  Then simplify the most expensive program.
- **Compile across frames.** Compile one family at a time:
  - with `KHR_parallel_shader_compile`, wait for completion before the next family;
  - without it, compile one program per frame.

  Painted frames continue in between, because the overlay needs the GPU process too.
- **Textures before the first render,** one per frame with `renderer.initTexture`, since KTX2 uploads are synchronous.
- **The drive's car textures are at most 1024².** They are separate copies (commit e9838ce), so make them smaller at the source; don't load 2048² and drop a level.

**Acceptance (perf harness, production build, GPU headless, median of 3):**
- No painted-frame gap over 150 ms from the click to the reveal. The garage canvas release is L3's.
- No long task over 200 ms.
- The inventory, with the program count before and after.
- `night.spec`, `coast.spec`, `reveal.spec` and `leak.spec` pass.

### L3. Release the garage canvas without a hitch, prefetch earlier, meet the time targets

**Files:**
- the garage canvas teardown (find `forceContextLoss`);
- the garage-to-drive transition;
- M2's prefetch on intent;
- `tests/leak.spec.ts` and `tests/reveal.spec.ts`.

**Build:**
- **Measure two ways of releasing the garage canvas:**
  - (a) snapshot the garage frame to an image shown in its place, then release the context behind the overlay in an idle slot;
  - (b) keep the garage context alive with rendering stopped, with no contexts piling up across trips.

  Pick one by the measurements. The leak tests must pass.
- **Idle prefetch.** About 2 s after the garage is ready and idle (`requestIdleCallback`), prefetch the world chunk, area.json, the manifest and the near tiles. Skip it under `navigator.connection.saveData` or a 2G/3G `effectiveType`.

**Acceptance (perf harness, median of 3, in both cases, immediate click and prefetched):**
- Click to interactive: 4.5 s or less.
- No painted-frame gap over 150 ms from the click to 10 s after the reveal, including the release.
- No long task over 200 ms.
- The phone profile is ready in 8 s or less.

If a target can't be met, report the floor with its breakdown. Don't tune the test.

### G1. Golden hour by default, light from the sky, one tone mapping

**Files:**
- `night.ts`, with tests;
- `ui/Settings.tsx`: time is `golden | day | night | live`, default `golden`;
- `DriveWorld.tsx` (CLOCKS, the fog colour, the night factor);
- `runek/Sky.tsx`, `runek/nodes/sky.ts` and `runek/LightRig.tsx`;
- `sky/moonSky.ts` and `components/Moon.tsx`;
- `StreetLights.tsx` and `windows.ts`;
- the renderer's tone-mapping setup.

**Presets:**
- **Golden hour:**
  - a sun 6–8° up at an azimuth of about 250°, over the sea, ahead and to the left of the northbound start;
  - warm sunlight at about 2500–3500 K, and a hazy sky;
  - the necklace lamps just switched on: lamps at about 40%, a few windows lit.
- **Day:** a sun 35–45° up in the south-west, neutral light.
- **Night:** as in M2, but the moon is placed for looks: low over the bay at an azimuth of 240–270° and an elevation of about 10–20°, so its path lies on water seen from the start.
- **Live:** stays astronomical.

**Environment:**
- A PMREM environment made from the sky becomes `scene.environment`. Rebuild it only when the preset changes; Live rebuilds it at most once a minute.
- At night, the environment is a controlled gradient: a dark zenith, an indigo-to-warm city glow at the horizon, and broad soft highlights for the paint.
- `MeshLambertMaterial` ignores `scene.environment`. List which materials are Lambert, and convert the vehicles' and the car's.

**Colour:**
- One tone mapping. Compare ACES and AgX in screenshots, and give the choice and the reason in the report.
- Exposure per preset.
- Audit the custom shaders that write colour (Sky, Ocean, the glows, the windows) so tone mapping is applied exactly once.

**Acceptance:**
- Unit tests: each preset gives the sun and moon direction, colour and exposure.
- e2e: switching through all four presets mid-drive leaves `renderer.info.programs.length` unchanged and causes no frame gap over 150 ms.
- Screenshots of each preset at the start, on desktop and phone, in the report.
- Frame times (perf harness) within the P0 baseline plus 10% per tier.

### G2. Haze that reveals the bay

**Files:** `DriveWorld.tsx` (`FOG_*`, `CAMERA_FAR`), the 350 m detail cutoff (find it in `Area.tsx` or `streaming.ts`), `runek/Ocean.tsx` (its far patch and fog), and the horizon colour in `Sky`.

**Build:**
- **Fog distances:**
  - day presets: about 100–650 m on desktop and 75–400 m on phones, coloured like the preset's horizon;
  - Night keeps 150–3500 m.
- **Far plane and detail cutoff:**
  - the far plane sits a margin past the fog's far distance;
  - nothing pops: anything not drawn past the detail cutoff must be fully fogged there, so move or fade the cutoff to match;
  - measure the streaming and draw-call cost.
- **One fog type per tier,** fixed at compile time.

**Acceptance:**
- Screenshots: the bay's curve fades into haze on desktop and phone.
- No pop: in a 10 s drive captured every 0.5 s, nothing appears closer than the distance where the fog is 80% opaque.
- Frame times within budget.
- `coast.spec` and `night.spec` pass.

### V1. The car reads in any light

**Files:** `Car.tsx`; `traffic/Traffic.tsx` and `traffic/models.ts`; a new `components/ContactShadows.tsx`; and wherever the brake input reaches the car's visuals.

**Build:**
- **Contact shadows.** A soft elliptical dark decal under every vehicle, the car and all traffic, on all tiers:
  - instanced, at most two draw calls in all;
  - depthWrite off, with polygonOffset;
  - it follows the body's yaw and fades as the body rises.
- **Running lights.** The M3's running lights are always on, and the tail lights are on at golden hour and at night.
- **Brake lights.** Above 5% brake they brighten about three times and cast a small soft red spill on the road behind.
- **Headlights at night,** within the fixed light counts. The SpotLight is always in the scene, at zero intensity by day, so programs don't change.

**Acceptance:**
- A unit test: the light states from the inputs and the preset.
- e2e: draw calls stay at 350 or under with traffic on High.
- Screenshots in the report: the car from the chase camera at golden hour and at night, braking and not braking.

### S1. The sea face's cross-section in plain shapes, in the bake

**Files:**
- `tools/world/coast.ts`, `walls.ts`, `pavements.ts`, `surface.ts` and `bake-world.ts`;
- a new `tools/world/seaface.ts`, with a test;
- `coast.test.ts` and `bake.test.ts`;
- `src/world/format.ts` and `land.ts`, if the format changes;
- `runek/Ocean.tsx`;
- `tests/coast.spec.ts`;
- the rebaked `public/world/mumbai`.

**Scope.** The classic sea face, from Nariman Point to where the Coastal Road reclamation begins near the Princess Street flyover. Find it along the sea-side carriageway's OSM ways and state the range in `seaface.ts`. Further north, keep the baked shoreline and the reclaimed shore.

**Build, from the seaward kerb out:**
1. **The promenade:** 7–9 m wide, its top at +0.15 m like the pavements, drawn as pale paving.
2. **The sitting wall:** 0.6 m above the promenade and 0.6 m wide. Its top is rounded where drawn and a box where it collides. It is light grey.
3. **The revetment bed:** 10–15 m wide, sloping from wall-top height down to below the water at its outer edge. It is drawn in plain grey, with no collision except the barrier. Tetrapods come in checkpoint 2.

**Around it:**
- **The land ends at the wall.** Cut the drawn land back so no strip of bare flat ground wider than 2 m lies between the kerb and the wall.
- **Collision:** the wall stops the car, and the promenade climbs like a pavement.
- **One shoreline for everything.** From the same shoreline, derive the land masks (the streaming stand-in), the collision barrier, and the sea-face lines written into area.json: kerb, wall and revetment edge. Checkpoint 2's tetrapods and foam read those lines, so bump the area.json version if needed.
- **The water level:** mid-to-high tide, so the water reaches the revetment's outer part.
- **The ocean's normal.** Fix the sign of the Z-gradient in `runek/Ocean.tsx`, with a test of the normal's direction.

**Acceptance:**
- **Bake tests,** on cross-sections every 25 m of the classic stretch:
  - promenade width 7–9 m;
  - wall height 0.55–0.65 m;
  - band width 10 m or more;
  - no bare flat ground wider than 2 m between the kerb and the wall;
  - the revetment's outer edge below the water level.
- **`coast.spec`:** the car can't get past the wall, and the stand-in agrees with the tiles.
- **Size:** the tiles' total size grows by 10% or less.
- **Screenshots** from the start on desktop and phone.

### S2. Choose the opening view

**Files:** `tools/world/spawn.ts` (the start way, the distance along it and the lane), a QA-only coverage measurement (a new `tests/composition.spec.ts`), and `tools/shot.ts` if useful.

**Build:**
- **Candidates:**
  - today's start;
  - two or three others on the classic stretch, northbound on the sea-side carriageway, in the inner and outer lanes;
  - a spot with the bay's curve ahead.

  View all of them at golden hour.
- **Coverage.** For each candidate, at 1512×789 and in Pixel 7 portrait, take a screenshot and measure the share of the frame covered by water, the revetment, the promenade and wall, and sky. Use a `?qa` pass that draws each class in a flat colour.
- **The choice.** Codex critiques the candidates' screenshots, and Claude picks. The natural driving camera wins over any coverage number.

**Acceptance:**
- The chosen start is in `spawn.ts`, with its test.
- The report has the coverage numbers and screenshots.
- `composition.spec` checks the chosen start view in its first second at 1512×789: water and revetment at least the measured values less a margin.
- The 20 m traffic clearance still holds.

### Checkpoint 1 close

- **The full suite:** unit, tsc, build, check:bundle, and Playwright desktop, phone and frame, plus the perf harness against the baseline and the targets.
- **Codex** critiques the screenshots (golden hour, Day, Night, phone) against the spec's success picture, and reviews the branch's code. There is one fix round.
- **The owner** gets a preview to try, and the screenshots.

## Corrections from Codex's critique (2026-12-15)

Codex checked the plan against the code. Where these notes and a task above disagree, the notes win. File references are under `garage/`.

**P0**
- Pin `?quality=high` (desktop) or `?quality=low` (phone): it works without `?qa` (`src/qa.ts`). Otherwise the garage drops its tier after 2 s idle (`src/state/quality.ts`, `FrameMonitor.tsx`).
- Record the drawing-buffer size (runek adapts DPR) and the GPU renderer string. Reject a run on software rendering, the wrong tier or size, a failed request, a missing boundary or a car that doesn't move.
- Keyboard listeners mount only once the drive is live (`DriveWorld.tsx`), so a key held earlier is lost. Press W when `.drive-dash` appears, and time `interactive` from the first positive `.drive-speed b` after it. Record ready, reveal and response separately.
- Without `?qa` there is no streaming queue to read. Count the tile responses (`.glb`, `.col`) against area.json, then require 3 s without a request.
- On M2 the 12 s wait is only an idle control; M2 has no idle prefetch. Name it so.
- rAF gaps can miss compositor stalls. Install observers before the click, keep every run's worst gaps, and once per case confirm with a Chromium trace (`Tracing` via CDP, frame events). Take no screenshots while measuring.
- Frames: a fixed reference drive (the M2 start, traffic Low, W 4 s then coast 6 s), asserting that the car moved at least 40 m. Golden hour is compared with Day's baseline, Live with Night's.

**H1**
- The wasm ABI is in `crates/p60/src/lib.rs` (the input layout, its initialisation, decoding and publishing). An extra input slot must be added through all of them, and the `AUTO` fixture in `car.rs`'s tests updated.
- `npm run build:wasm` also writes `crates/p60/wasm-source.sha256`, which `src/engine/p60.test.ts` checks. Commit both.
- `input.ts` merges sources per axis: the pedals take the maximum, steering the source that moved last, and shifts are consumed once. Ramp the keyboard source itself, once per fixed step, before merging; keep that arbitration. With assists off, every new behaviour is bypassed, ramps included.
- Lateral acceleration: the change in WORLD velocity over 5 steps, projected on the body's side axis, divided by 5·STEP, with the turn's sign normalised. Require a non-zero steady value before computing the 63%.
- Write the tests first and record their numbers on the unchanged crate with the same driver: that is test 9's baseline. Bound every speed-reaching loop and assert the entry speed.
- Test 6 can't hold 2nd gear on the automatic box at 40 km/h (it kicks down). Use the manual gearbox in 2nd, assert the gear, keep full steer through the throttle phase, and test kickdown separately.
- Add from the spec: a slalom (cones 20 m apart at 60 km/h, keys-only driver, |β| ≤ 6°), straight-line braking from 100 km/h (stops; |β| ≤ 3°), and recovery (a handbrake-provoked slide at 60 km/h settles to |β| ≤ 3° within 1.5 s of release).

**H2**
- H1's manoeuvres don't brake, so H2 adds tests that each fail before its assist exists: ABS (slip stays above about −0.2 under full brake from 100 km/h; the handbrake still locks the rears), traction control (rear slip at most about 0.15 at full throttle from 20 km/h), no upshift mid-corner, kickdown still works, the stability assist (a provoked oversteer settles faster with it than without), smooth intervention (no assist's torque changes by more than 1/12 of its range per step), and switching assists while one is acting.
- Apply each control in the real wheel and axle torque path, on the substep time. Keep the handbrake's torque separate.

**H3**
- Exponential damping and shortest-angle wrapping already exist in `ChaseCamera.tsx`. Read the velocity from `CarHandle.body` (`Car.tsx`). Runek's field of view is 60°. Keep teleport and reverse behaviour, and restore the bumper camera's field of view.
- Frame-rate independence: one timestamped trajectory, the same initial state and the same end time, sampled at 30 and 144 fps. Test a held heading step separately from a moving target.

**L1**
- The overlay waits on the 2 s door animation, the lazy world import and area.json (`src/App.tsx`, `src/scene/departure.ts`, `ui/WorldLoading.tsx`). The visible answer within 100 ms is the door starting, with the button pressed. The door then runs with no frame gap over 100 ms, and the staged progress shows from the door's end, or earlier if a small indicator fits.
- Render that indicator outside the lazy world boundary, keep the engine-start gesture, and ignore callbacks from a previous trip.
- Progress is a pure reducer with unit tests (stage order, never backwards). The e2e holds the tile downloads with route interception to see each stage.
- L1 defines the progress events; L2 and L3 emit their detailed ones.
- There is no separate world manifest, and `Area.tsx` already fetches the whole near set on intent. Reuse that cache.

**L2**
- The drive's car shares the garage's images: one cached GLB (`src/car/useCarRig.ts`, `Car.tsx`), and the raw assets and KTX tools aren't in a fresh worktree. So make the drive's GPU copies from the KTX2 mip chain starting one level down (`mipmaps.slice(1)`, 1024²). This replaces the plan's "at the source".
- `?qa` turns on synchronous shader diagnostics (`src/dfgLut.ts`). Take the inventory there; time production separately.
- Without `KHR_parallel_shader_compile`, three reports programs ready at once. Check for first-use stalls.
- Use the browser's rAF while the World is paused. Don't let the early and the full compiles overlap. Compile representative meshes against the final scene.
- L2's timing window ends before the garage teardown.

**L3**
- `forceContextLoss` is R3F's, triggered by unmounting at `src/App.tsx`. Schedule the unmount itself.
- If the garage stays mounted, `reveal.spec` and `drive.spec` (one canvas) must change to "one visible rendering canvas and a bounded context count". `leak.spec` must count the garage's contexts too.
- A snapshot must be taken in the frame it renders, since production doesn't preserve the drawing buffer.
- Idle prefetch can beat the failure and slow-network routes the tests install after opening the garage. Install them before navigation. Cover Data Saver beyond the idle delay, and 2G/3G.

**G1**
- In three r186, Lambert does take diffuse light from the environment, but no reflections. Traffic is Lambert; the car's paint and glass are already physical (`src/car/paint.ts`). Convert traffic only if the screenshots justify it.
- Runek's clock can't place the sun anywhere (its sun state fixes one axis). Give Sky, LightRig and the Ocean one shared, explicit sun direction and moon direction.
- **The start faces 029° (north-north-east).** A golden-hour sun at 245–295° is to the left or behind-left. Then it front-lights the Art Deco row on the right and Malabar Hill ahead, as the spec's picture says, while the sea on the left is lit from beside. Pick the azimuth within 245–295° from screenshots.
- **Night's moon stays ahead and to the left, over the bay** (M2 placed it at 357° for this reason; `sky/moonSky.ts`), low enough for its path to lie on the bay seen from the start. The spec's 240–270° was for the open sea, not this view.
- An environment map changes program keys, so make one of a fixed format and size before compiling, and keep it for every preset. Keep the sky and stars mounted.
- Count real `linkProgram` calls per world context (the hook in `reveal.spec.ts`), not program totals. Switch presets after streaming has settled, check the car keeps moving, time the switches without `?qa`, and pin Live's date.
- Update `drive.spec.ts`' settings checks, select Night explicitly in `night.spec.ts`, and update `sky/moonSky.test.ts` and `ui/loadingTime.ts`.
- Also from the spec: the necklace becomes warm yellow LED (about 2200–2700 K), not sodium (`components/StreetLights.tsx`); Day's sea is a desaturated blue-green. Lamp brightness depends on the preset, not on the fog or the daylight factor.

**G2**
- The detail cutoff is 350 m by day and 450 m at night (`Area.tsx`), lamp blocks stop at 600 m by day (`StreetLights.tsx`), and the ocean's near patch reaches only 200 m from the camera along each axis (`runek/Ocean.tsx`). Reconcile each with the new fog on its own; don't extend all night geometry to the horizon.
- three's fog uses view-space depth, the Ocean radial distance. Make them agree.
- No pop: log each mesh's visibility changes with the fog's opacity at the nearest visible geometry, rather than sampling screenshots.

**V1**
- The headlight already exists, at zero by day (`DriveWorld.tsx`), and traffic already has instanced running and brake lights (`traffic/Traffic.tsx`). Reuse both.
- Draw the shadows from the final drawn poses, including bumped and distant vehicles. The brake lights follow the effective brake, after the reverse pedal swap.
- High traffic isn't offered on low quality: assert High on desktop and Medium on the phone. Sample the peak draw calls and triangles through a drive, and assert the shadows' instance count and their two-call limit.

**S1**
- New material classes must be added to `src/world/manifest.ts` and `tools/world/tiles.ts`, or the tile GLB silently drops them. The land masks come from `tools/world/measure.ts`, which hard-codes the area version.
- Replace the existing shore, pavement and wall on the stretch. Render and collision come from one continuous boundary. Check the emitted GLB and col files.
- A version bump touches `carPhysics.test.ts`, `format.test.ts`, `areaFile.test.ts`, `manifest.test.ts` and `drive.spec.ts`.
- Rewrite `coast.spec`: pick a non-near tile at run time, prove the car approaches and is stopped by the real wall, then check the tile attached. Masks are 8 m cells, so allow a tolerance of one cell.

**S2**
- `spawn.ts` walks the centreline and has no lane choice; add one. `tools/world/lamps.ts` lists the sea-side ways. `tools/shot.ts` hangs on `?qa&drive`.
- Coverage: a `?qa` pass with depth-tested, opaque flat colours, without fog or tone mapping, with occluders kept and the waves frozen, measured in the first visible second. Separate bands for water, the revetment (the tetrapods' stand-in) and a foam band at the waterline. Each has a positive floor on both screen shapes.
- Apply each candidate before the near set is chosen and traffic is seeded. Keep traffic on when checking the clearance. Update `spawn.test.ts`, `bake.test.ts`, `Area.test.ts` and `drive.spec.ts`.

**Close**
- `frametime.spec.ts` skips without `GARAGE_FRAME_BASELINE_MS`: supply it from P0. Run the frame projects with `--workers=1 --no-deps` after desktop and phone.
- Frame-time gates are absolute: desktop high holds a steady 40 fps or better; the phone tier holds 30 fps or better (spec, anti-goals). If M2 already misses them, say so.
- Transfer budget: new assets add at most about 3 MB on desktop and 1.5 MB on phones.
- The curtain (z-index 45) covers the radio dock (30) while it fades. Check the dock during the fade, especially if L1 uses the curtain.

## Delegation

- **pi** implements every task:
  - in its own worktree, `.worktrees/m3-<id>`, branch `garage-mumbai-m3-<id>`, with `garage/node_modules` symlinked to the main checkout's;
  - with its own preview port: P0 4211, H1 4212, H2 4213, H3 4214, L1 4215, L2 4216, L3 4217, G1 4218, G2 4219, V1 4220, S1 4221, S2 4222;
  - leaving its changes uncommitted, with a report in the plan's SDD folder.
- **Claude** reviews each task by reading the diff and rerunning the named tests. Codex also reviews H2, L2, L3 and S1, and every screenshot set. One fix round, by pi, with the combined findings. Claude then commits and fast-forwards `garage-mumbai-m3`.
- **If pi can't get a task through its fix round,** a Claude sonnet agent finishes it, as in M2.
- **The final whole-M3 review** (opus) comes after checkpoint 4.
