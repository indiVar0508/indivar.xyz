# Mumbai drive M3: make it feel like Marine Drive

**Status.** Approved by the owner on 2026-12-15 ("go ahead and implement"). Written 2026-12-14; it builds on M2 (branch `garage-mumbai-m2`). Codex reviewed it as builder and critic the same day, and its points are folded in.

## Why

The owner drove M2 and called it "opus 3 model level quality". Their complaints:
- the car drifts and is hard to drive;
- the buildings are very basic;
- loading seemed to hang;
- the car is lost in the dark;
- the taxis don't convince.

Above all, "the value of Marine Drive is the ocean and those stones", and none of that comes across. They asked for realism, a daylight option and moonlight on the ocean, and for the work to be researched and thought through.

**Evidence:**
- `docs/research/2026-12-14-marine-drive-reference.md`: the real place, with numbers and sources.
- `docs/research/2026-12-14-browser-realism-techniques.md`: techniques and their costs in our stack.
- Measurements on the owner's machine (Intel Raptor Lake-P iGPU, Chrome, ANGLE/GL), quoted below.
- Codex's independent critique, including handling experiments on the shipped wasm and geometry sampled from the bake.

## What success looks like

The visitor clicks Drive. The garage answers at once. Within about 4 seconds, with the page never freezing, they're on Marine Drive at golden hour:
- the Arabian Sea on the left, with white water breaking among grey tetrapods below a low sitting wall where people sit;
- the Art Deco row on the right, catching the warm low sun;
- a kaali-peeli coming up alongside;
- the curve of the bay ahead, with the city fading into haze.

The M3 reads clearly and shines. They hold a steering key at 100 km/h and the car turns crisply and settles. It never spins unless provoked.

At night:
- the Queen's Necklace glows warm yellow along the curve;
- the moon lays a path on the bay;
- the car's paint carries moving highlights from the lamps.

## Goals, by pillar, in priority order

### 1. Handling that feels planted (fixes "it drifts a lot")

**Measured today.** The diagnosis and Codex agree.
- **Steering.** Keyboard steering is digital (±1), with only a 0.1 s lag at the wheels. Lock is 15.6° at 60 km/h and 11.5° at 100 km/h, which is 2.3× and 1.7× the tyre's 6.9° peak slip angle.
  - The yaw rate reaches 45–53°/s. Grip allows 47°/s at 60 km/h and 28°/s at 100 km/h.
  - At 100 km/h, β passes 8° at 0.5 s and the car spins.
  - Codex measured a peak β of 28–37° after 0.25–0.5 s of full steer at 50–100 km/h.
- **No stability margin.** The weight split is 45/55, the tyre force curve has a flat plateau, and there are no assists and no downforce. Lifting off at 100 km/h gives β of 22° at 1 s, and it takes 1.9 s to settle.
- **Too much power for the rear tyres.** 1st gear (0–106 km/h) puts 12.3 kN on 8.4 kN of rear grip, and the automatic gearbox shifts mid-corner.
- **A speed-sensitive steering limit alone fixes most of it.** Codex's limit, `min(0.60, atan(2.646·9.81/v²) + 0.014)` rad, cut the peak β to 1.4–3.5°.

**What to build:** assisted driving, on by default.
- A speed-sensitive steering lock near the grip limit.
- Keyboard steering that ramps in over about 0.15–0.25 s and returns faster, with quicker countersteer.
- Keyboard throttle and brake ramps: about 0.3 s and 0.12 s.
- Traction control at a rear slip ratio of about 0.10–0.12.
- ABS at about −0.12 slip, never on the handbrake.
- A stability assist: a torque cut first, then a bounded corrective yaw moment.
- Modest downforce: about 0.65·v² N, split 40/60.
- The gearbox holds its gear in corners.
- A slight understeer bias if the numbers need it.

Around the assists:
- An **"Assists: On / Off"** setting. Off keeps today's raw physics.
- Analogue inputs (gamepad, touch) stay analogue.
- **The chase camera** sits higher (about 2.4–2.6 m) and further back (about 6.2 m), aiming 5–7 m ahead. Above about 10 m/s it blends 25–35% towards the direction of travel. The field of view widens a little with speed.
- **Manoeuvre tests** beside `src/world/carPhysics.test.ts`, on the real wasm: corner entry, slalom, braking and recovery.

**Order of work.**
1. Add the steering limit and measure.
2. Then add traction control, ABS and stability assist, only against the failures that remain.
3. Don't stack input lag on top of corrective torque.

**Acceptance.** On a flat road, with assists on, driven through the real keyboard ramps and gearbox, and measured every physics step.

*Stability:*
- Full keyboard steer held for 1.5 s at 60 km/h and at 100 km/h: β ≤ 6°, no spin. After release, β ≤ 2° within 0.6 s.
- Lift-off mid-corner at 100 km/h: β ≤ 8°, no spin.
- Full throttle out of a 2nd-gear corner, and full throttle with full steer at 60 km/h: no spin.

*Response, so a car that barely turns can't pass:*
- Full keyboard steer at 60 km/h and at 100 km/h holds at least 0.8 g of lateral acceleration.
- Lateral acceleration reaches 63% of its steady value within 0.35 s of the key going down.
- A 3.5 m lane change at 100 km/h takes no more than 2.5 s, with β ≤ 5°. One second after it ends, the heading error is ≤ 2°.

*Also:*
- 0–100 km/h takes ≤ 5.0 s (today 4.2 s).
- With assists off, today's numbers are reproduced.

### 2. Loading that never freezes (fixes "I feel it hanged")

**Measured on the owner's machine** (median, seconds from the click):
- The overlay appears at 2.6 s, after some stalls while the world mounts.
- The bar then sits at 90% for about 3.2 s while `compileAsync` links shaders. The main thread is idle, but no frames are drawn for 2.5–3.9 s because the GPU process is busy, so the whole page freezes.
- A 1.1–1.2 s long task follows: synchronous KTX2 uploads on the first render. The car GLB has eleven 2048² textures with mip chains.
- The reveal adds 0.3–1.1 s, including 516 ms of `forceContextLoss` on the garage canvas.
- Ready at about 7.1 s; first interactive frame at about 7.9 s.
- Traffic, tile attach and wasm startup are not the cause.

**What to build:**
- **Instrument first.** Add `performance.mark` per stage, per compile batch, per texture upload, for mount work and for teardown.
- **Respond at once.** The garage answers the click immediately.
- **Compile in small batches across frames,** and cut the number of distinct programs: shared materials, fixed light counts, one program per material family. Batching can't split one expensive program, so measure each program and simplify the worst.
- **Upload textures before the first render,** one per frame with `renderer.initTexture`. The drive's car-texture copies start from a lower mip level (1024²), because the chase camera never needs 2048².
- **Make the garage canvas's release free of hitches, wherever it happens.** One option: snapshot the garage frame as an image and release the context behind the overlay. Another: keep the garage context alive but stop it rendering, with no contexts piling up across trips. The builder measures both and picks; the leak tests must still pass.
- **Prefetch earlier.** Once the garage is idle, prefetch the world chunk, the manifest and the near tiles, respecting Save-Data and slow connections.
- **Honest staged progress:** physics, waterfront, graphics (n of N), ready. No bar that parks.

**Acceptance.** Production build, no `?qa`, GPU headless on this machine as in the diagnosis, median of 3 runs. Measure two cases: an immediate click, and a click after idle prefetch has finished.
- Click to first interactive frame: ≤ 4.5 s (today 7.9 s).
- No gap between painted frames longer than 150 ms, from the click to 10 s after the reveal, including the garage canvas's release. Today the gap is 2.5–3.9 s.
- No main-thread long task over 200 ms in the same window (today 1.1–1.2 s).
- Phone profile (4× CPU, 12/4 Mbps, 70 ms): ready in ≤ 8 s.

If 4.5 s proves impossible, report the measured floor; don't tune the test to pass.

### 3. Light, sky and the car: golden hour by default

**Measure first.** Record absolute frame times on M2 before adding any effect. The diagnosis saw a 33.3 ms median frame after the reveal on the owner's machine.
- Record the median and p95, per tier, while driving the waterfront once streaming has settled.
- Keep the 350-draw-call and 600k-triangle ceilings.
- Bloom and the sun shadow ship only where measured headroom allows. The frame-rate target is settled at checkpoint 4; see The frame-rate question.

**Presets:** Golden hour (new, default), Day, Night, and Live Mumbai time (the real sun and moon, as now).
- **Golden hour:** a low sun (about 6–8° up) in the west, warm. Hazy Mumbai sky. The necklace lamps just switched on.
- **Day:** a higher sun, shadows, and a desaturated blue-green sea.
- **Night:** an indigo fill and warm yellow lamps. The moon is placed for looks, low over the bay, so that its path lies on water visible from the start and as the road sweeps round. Live stays astronomical.

**Light and colour:**
- **Environment lighting** comes from the sky (PMREM, rebuilt only when the preset changes) for the car and every PBR material.
  - At night, the environment gets a controlled horizon gradient and broad highlights; a starry black sky reflects nothing.
  - Tune the lamp lights so their highlights move across the paint. Judge the car between lamps as well as under one.
- **One colour pipeline:** a single tone mapping (ACES or AgX, chosen by test), with exposure per preset, applied exactly once. Audit the custom shaders that write raw colours.
- **Haze that reveals the bay:** about 100–650 m on desktop and 75–400 m on phones (today 40–180 m), coloured like the horizon sky.
  - Reconcile it with today's 600 m day far plane and the 350 m detail cutoff.
  - Keep the 3.5 km night view, so the necklace is seen whole.
  - Add distant skyline silhouettes beyond the streamed city: the Nariman Point towers and Malabar Hill.

**The car and grounding, in checkpoint 1:**
- A contact shadow under every vehicle, on all tiers.
- M3 running lights, and brake lights that brighten with a soft red spill on the road.
- Headlights at night.

**Later, if headroom allows:**
- One sun shadow map following the car on desktop high, snapped to its texels.
- Bloom on the lights, on desktop high.
- Night lamp pools that are elongated, softer, offset to the road and less additive.
- The real lights near the car stay a constant 4, 6 or 8, by tier.

### 4. The sea face (fixes "the ocean and those stones")

**Today, from the start:**
- road from 0 to 4.75 m;
- pavement to 7.75 m;
- 18.5 m of bare flat ground at height 0;
- a 1 m wall at 26 m;
- water at −0.6 m, invisible from the camera until about 78 m out.

Along the first 750 m, the shoreline sits 20–24 m beyond the kerb. That leaves room for the new cross-section, but the flat land must go.

**Greybox first,** in checkpoint 1, before any shading work:
- Build the cross-section in plain shapes.
- Compare candidate starts, lanes and camera compositions at 1512×789 and in phone portrait.
- Measure visible water, exposed tetrapods and foam separately, and pick the composition.
- The natural driving camera wins over any coverage number. For a straight shoreline, the whole water wedge is about 6.6% of a desktop frame and 1.7% of a portrait one.

**The cross-section,** on the classic sea face from Nariman Point to where the Coastal Road reclamation begins near the Princess Street flyover. In the north, follow the baked shoreline and preserve the reclaimed shore. From the seaward kerb:
1. A paved promenade about 7–9 m wide, raised about 0.15 m, with large pale paving and joints.
2. A rounded sitting wall about 0.6 m above the promenade and about 0.6 m wide, light grey and weathered.
3. A tetrapod revetment about 10–15 m wide, on a sloping rubble bed that runs from wall-top height down below the waterline.

Cut the rendered land back to the wall. Derive all of these from the same shoreline geometry, and update the coast tests:
- the water mask;
- the foam distance field;
- the collision barrier;
- the streaming stand-in ground.

**Tetrapods:**
- An original model: four tapered arms at tetrahedral angles, about 2 m across.
- 3–4 layers, about 9 per metre of shoreline.
- Each one seeded with its own orientation, burial depth, ±15% scale and tint.
- A mix of old dark-grey ones, with a damp band of algae at the waterline, and new pale ones.
- Instanced per tile, with near and far LODs.
- No physics per unit: one continuous barrier behind them.

**The ocean:**
- Directional Gerstner waves with 3–4 components: about a 22 m swell, an 11 m secondary swell and a 5 m chop, with fine ripples in the normals only.
- Analytic normals, anchored to the world.
- A high-resolution patch near the camera, blended into the far sea.
- Colour: murky grey-green to khaki near shore, slate offshore.
- Fresnel reflection of the sky, and glitter paths for the sun and the moon.
- Foam where the waves meet the tetrapods, from the shore distance, the wave phase and noise. Short-lived spray on bigger hits.
- Mid-to-high tide, so white water shows among the outer tetrapods.
- Fix the normal's Z-gradient sign in `runek/Ocean.tsx`.

**People:** sparse, still groups sitting on the wall, as original low-poly figures culled by distance. They give scale and purpose.

**One stretch first.** Finish the 150–250 m around the start convincingly across all pillars (sea face, facades, road, people, opening traffic), then extend along the classic sea face.

**Acceptance:**
- **Bake tests, on the classic sea face:**
  - promenade width 7–9 m;
  - wall height 0.55–0.65 m;
  - a tetrapod band at least 10 m wide, with at least 8 units per metre;
  - no strip of bare flat ground wider than 2 m between the kerb and the wall;
  - the water reaches the outer tetrapods.
- **From the chosen start view:** the tetrapods and white water are visible in the first second. Report the measured water, tetrapod and foam coverage.
- The owner reviews screenshots at each checkpoint.

### 5. Buildings and the street (fixes "very basic")

**Bake per-building attributes into the merged geometry.** Today the shader gets only world position and normals. Bake in:
- a stable building identity;
- facade coordinates;
- storey and roof height.

**Facade shader v2,** on the shared material:
- storeys and the window grid agree (3 m floors);
- horizontal bands and chajjas with their shadow;
- a pastel palette per building: ivory, faded mint, dusty pink, ochre, pale blue;
- weathering: water streaks, and grime at the base;
- recessed windows;
- ground floors with entrances, gates, compound walls and the occasional shopfront;
- roof parapets and instanced rooftop water tanks.

**The Art Deco row facing the sea** (about 35 blocks, mostly 5 storeys):
- rounded corners where the footprint allows;
- curved balconies with real geometry within about 100 m;
- staircase fins and nameplates;
- landmarks: the Air India Building (about 105 m), the Oberoi/Trident towers and Express Towers at Nariman Point, and Marine Plaza.

**Night windows** are grouped by flat, warm and varied, 20–30% lit.

**The road:**
- the surface follows the reference, which says concrete; confirm it from CC-licensed photos;
- joints or aggregate, tyre-polished bands, patches, drains every 25–40 m, worn markings, kerb paint as photographed;
- a planted median.

**The rest of the city** gets facade v2 and the palette, but no bespoke geometry.

### 6. Traffic that looks like Mumbai (fixes "the taxis don't feel great")

**The vehicles:**
- **Kaali-peeli:** a small, boxy, tall hatchback (Wagon R or Santro class), black below and yellow above, with a yellow roof and black-on-yellow plates. Never a Premier Padmini, at any LOD: today's far model is a Padmini, so it gets replaced too.
- **BEST:** red single-deckers; red-and-black electric double-deckers, about 10 m long and 4.7–5 m tall; a few dark blue and orange AC buses.
- **Private cars:** hatchbacks, sedans and SUVs in white, silver, grey, black and red, with black-on-white plates.
- **No auto-rickshaws:** they are barred from South Mumbai.

**How to build them:**
- **Near LOD built in code.** No CC0 kaali-peeli or BEST models exist. About 1,200–1,800 triangles for a taxi, 2,500–3,500 for a bus and 700–1,200 for a car.
- **Far LOD** beyond about 50 m, with the same silhouettes.
- **Detail budget:** spend it on glass, pillars, wheels, plates and light placement before adding more bus variants.
- **Materials:** PBR with environment reflections, reflective glass, working lights, and contact shadows.

**The opening and colliders:**
- **A deterministic opening population,** with a taxi coming up in an adjacent lane at the start and the 20 m clearance kept. Today the nearest taxi starts 81 m ahead and drives away.
- **Colliders match the new models.** The double-decker is about 10 × 2.5 × 4.8 m. Update spacing, pooling and tests to match.
- Keep the worker and the instancing.

### 7. Stretch goals, if time allows

- People walking and jogging on the promenade.
- Surf sound near the wall, synthesised or CC0: quiet, and rising as you approach.

## Non-goals for M3

- Weather and the monsoon.
- Simulated tides.
- SSR, real-time cubemap capture, volumetric clouds, depth of field, motion blur.
- Building interiors.
- Bespoke geometry beyond the Marine Drive corridor.
- New areas or roads.
- Pedestrian AI, horns and city audio.
- A new HUD.

## Anti-goals: failure, even if it "works"

- The page freezes while loading, or hitches at the reveal or the teardown.
- The handling fights the player by default, or the assists visibly yank the car.
- Phones run under 30 fps on their tier, or desktop under a steady 40 fps (see The frame-rate question).
- The garage chunk goes over 450 KB gzip (it's at 447). All new code loads with the drive.
- Copyrighted textures, photos or models, game rips, or recreating any specific game's look.
- Cold white or orange sodium lamps. The necklace is warm yellow LED.

## Constraints

- **Stack:** Vite 8, React 19, R3F 9, three 0.186, drei, @react-three/rapier, and the p60 wasm crate (Rust). If `postprocessing` 6.39 is added, pin three to `~0.186`, because its peer range stops before 0.187.
- **Budgets:**
  - drive JS ≤ 2048 KB gzip;
  - new assets ≤ about 3 MB of extra transfer on desktop and ≤ about 1.5 MB on phones (KTX2 or meshopt);
  - absolute frame budgets per tier, set from the step 3 baseline;
  - 350 draw calls and 600k triangles.
- **Assets:** original or CC0 (ambientCG, Poly Haven), credited on the Credits page.
- **Keep M2's behaviour and tests:** streaming, the traffic worker and bumps, failure recovery, the QA hooks.
- **Program keys are fixed per tier before compiling:** light counts, shadows, tone mapping, fog type. At run time, only uniforms change.

## How it gets built

At the owner's direction:
- **pi implements** in small, testable tasks.
- **Claude** writes the briefs and reviews each task.
- **Codex** critiques the design and reviews screenshots of the visual work.

Four checkpoints where the owner can try it:
1. **Feel and groundwork:**
   - the absolute performance baseline;
   - handling, assists and the camera;
   - loading;
   - golden hour, environment light, haze, tone mapping;
   - the car's readability: contact shadows, running and brake lights;
   - the waterfront greybox and the chosen composition.
2. **The first 250 m, done properly:**
   - land cut-back, promenade, wall, tetrapods;
   - ocean v2 with foam and spray, and the sun and moon paths;
   - seated people;
   - facades and road for that stretch;
   - the opening traffic.

   Then extend the sea face along the classic stretch.
3. **The city:**
   - facade v2 and the Art Deco row along the sea face;
   - landmarks and the skyline;
   - road and median;
   - traffic models at both LODs.
4. **Night and polish:**
   - night paint highlights and lamp pools;
   - bloom and the sun shadow, where headroom allows;
   - stretch goals.

Each checkpoint ends with everything green (unit, tsc, build, budgets, Playwright on desktop and phone, absolute frame times), plus screenshots for the owner.

## Decided by Claude (the owner can override)

- Golden hour is the default. Night stays, and becomes readable.
- Assists are on by default with an Off switch. They're introduced in stages: the steering limit first.
- The Night moon is placed for looks, so its path is on visible water. Live stays astronomical. This replaces M2's R14.
- Bloom on desktop high reverses M2's "no bloom" for that tier, if headroom allows.
- **The opening view.** The natural driving camera wins over a coverage number. The start and composition come from the greybox measurement; the default stays northbound on the sea-side carriageway unless the greybox shows something better.
- **Garage and drive canvases stay separate.** The stalls get fixed; the renderers don't get merged.
- **Colliders follow the new vehicle models,** including the taller, shorter double-decker.
- **Seated people come into scope.** Walkers and joggers stay stretch goals.
- **One convincing stretch before the whole city,** and the checkpoint order above.

## The frame-rate question

The owner approved the design without choosing between a richer look at a steady ~40 fps and 60 fps with fewer effects. Claude's call: nothing before checkpoint 4 depends on it, since bloom and the sun shadow only arrive there. At checkpoint 4 the owner gets measured numbers for both and picks. Until then, the default holds the frame rate: 60 fps where the machine reaches it, never below a steady 40 fps on desktop. Sun shadows and bloom are added only within that.

## Left to the builder

- Wave parameters, colours and exposures, within the stated ranges.
- How to unify materials to cut programs.
- LOD distances.
- The tetrapod and vehicle meshes.
- The facade shader's details.
- How to measure the visibility of water, tetrapods and foam.
- The steering, traction control, stability and ABS constants, within the acceptance numbers.
- The garage canvas release method, within the acceptance numbers.
