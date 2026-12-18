# Mumbai drive M2: night on Marine Drive, traffic, faster loading

> **For agentic workers:** executed subagent-driven, with well-specified work delegated to the local pi agent.
> On the owner's ask to save tokens, each task is a brief with acceptance tests, not full code: read the code
> it names before changing it.

**Goal:** The drive world stops looking basic: streetlights along the bay (the Queen's Necklace), lit windows,
a moon and its reflection on the sea, a start with the ocean in view, and taxis, buses and cars on the roads.
The city loads noticeably faster, with a loading screen worth waiting for.

**The owner's asks (2026-12-14):** "improve the outer world its too basic rn, have some lights, moon, a view of
ocean, some other cars maybe"; "think of optimizing city loading … maybe have a better loading screen if you
can't optimize".

**Spec:** `docs/superpowers/specs/2026-11-28-mumbai-drive-design.md`: §5.5 scenery, §7 traffic, §8 day and night,
§9 loading, §10 phones. This plan takes the night look and traffic from its M2 and M3, plus loading work the spec
didn't have.

**Branch:** `garage-mumbai-m2`, stacked on PR #4 (`garage-mumbai-drive`).

## Global Constraints

- The garage's JavaScript stays at most 450 KB gzip (445 KB now): only a few lines of prefetch may go there.
  The drive world stays at most 2048 KB gzip (173 KB now).
- Left-hand traffic, as in India.
- Time of day: Night 21:00 (default), Day 16:00, Live in Asia/Kolkata.
- Traffic: Off, Low (default), Medium, High, about 0, 15, 40 and 80 vehicles; phones cap at Medium.
- Phones: aim for 30 fps; the garage's quality tier sets light budgets, glows and traffic caps. Portrait and
  landscape both work.
- runek first: reuse its components and LightPool. New components follow runek's contract (props and a seed)
  in `garage/src/world/components/`. Local patches to copied runek files are listed in `src/world/runek/LICENSE`.
- No new runtime dependency without a ruling in the ledger.
- Tests: vitest for pure logic, Playwright for desktop and phone; every existing suite keeps passing.
- Never play audio in the owner's browser (headless only). Check a port before using it and stop servers you start.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No push without the owner's ask.

## Review Focus

1. Streaming: the car must never reach a tile whose colliders aren't built (falling through the ground, or driving
   through a wall or the sea wall).
2. A 1 s stall while tiles stream in: no physics blow-up, and per-frame work stays bounded.
3. Leaving mid-stream (Garage, Cancel, a hidden tab): pending fetches are aborted, nothing is attached after
   unmount, and nothing leaks.
4. Night on a phone: lights never add per-lamp real lights or recompile shaders as the car moves; frame time holds.
5. Traffic never drives on the right, through buildings or into another vehicle, and never blocks the start.
   Off removes every vehicle and body.

## Tasks

### L1. Stream the city nearest-first (Claude)

Files: `src/world/Area.tsx`, a new `src/world/streaming.ts`, `DriveWorld.tsx`, the Drive out button (prefetch,
a few lines), and the car/area release code.
- The world is ready once area.json and the tiles near the start (about 3x3, chosen from the measurements) are
  fetched and decoded, their colliders built, shaders compiled and a frame drawn.
- The rest stream in after that, nearest to the car first (re-sorted whenever a fetch slot frees), with at most
  4 fetches at a time, at most one tile attached per frame (scene and colliders), and only while the world is
  live.
- A flat ground collider under the whole area guards against falling through a tile that hasn't loaded.
- Prefetch on intent: pointerenter, focus or pointerdown on Drive out starts the world chunk, area.json and the
  near tiles, sharing promises with the loader. Skip it when `navigator.connection.saveData` is set.
- Leaving aborts pending fetches and attaches nothing afterwards. Decoded data stays cached for the next trip.
- Dispose three's shared DFG LUT texture when a canvas closes, so closed renderers aren't kept (from M1's final
  review).
- The near set's progress drives "Mumbai n%" and the loading screen. Streaming progress is exposed to QA hooks.

Tests: unit tests for the priority order, the near-set choice, the per-frame attach budget and abort. E2e tests:
ready comes before every tile is fetched; every tile is attached in the end; driving fast toward an edge never
falls through; leaving mid-stream causes no errors and no late attach; a second trip loads from cache. Rerun the
load measurement before and after.

### L2. A loading screen worth waiting for (pi, reviewed by Claude)

Files: `src/world/ui/Loading.tsx` and its styles. The controller wires it into `DriveWorld.tsx`.
- A full-screen overlay in the world chunk, shown from when the door is up until ready. It has a night-blue
  ground, a map drawn from area.json's roads (thin lines), and Marine Drive drawn as a string of lights (the
  Queen's Necklace) that light up with progress.
- Text: "Marine Drive" with "Mumbai · 18.94° N 72.82° E"; the time of day; a controls tip for the input in use
  (keyboard, gamepad or touch); progress text in a `role="status"` element; a Cancel button on the existing
  cancel path.
- It respects prefers-reduced-motion and works at 320 px portrait and at 1512x789.

Tests: a unit test for projecting the roads into the SVG viewBox. An e2e test that delays tiles: the screen shows
while loading, hides when ready, and Cancel works.

### N1. Bake: left-hand roads, road metadata, street lamps, a start facing the sea (pi, reviewed by Claude)

Files: `tools/world/roads.ts`, `tools/world/spawn.ts`, a new `tools/world/lamps.ts`, `tools/bake-world.ts`,
`src/world/format.ts`, and the regenerated `public/world/mumbai/*`.
- Driving side: shift every node's longitude by +1° before osm2streets and subtract it after, the approach
  verified in M1 Task 4. Way 1495384684's centre line must then lie within 0.5 m of the OSM way.
- Per-road metadata for traffic: direction (one way or two way), lanes per direction, class, and the name where
  there is one. Keep area.json small: parallel compact arrays, and `roads` unchanged for the R reset.
- Lamps:
  - OSM street_lamp nodes, if any.
  - Generated ones on the pavement, 0.6 m behind the kerb: along Marine Drive's sea-side promenade every 25 m
    (the necklace) and its median every 35 m; primary, secondary and tertiary roads every 35 m, staggered on
    both sides; other roads every 45 m on one side.
  - None inside buildings or on roads, and at least 12 m apart.
  - Output as compact (x, z, yaw toward the road).
- The start moves onto Marine Drive's northbound, sea-side carriageway near its south end, facing north. R snapping
  is unchanged.
- Re-bake and report the file sizes.

Tests: a bake unit test for each rule, a spawn test and an area.json schema test; the existing bake tests pass.

### N2. Night on Marine Drive (Claude)

Files: new `src/world/components/{StreetLights,Moon}.tsx`, a window patch for the building material in
`Area.tsx`, `DriveWorld.tsx` (fog, far plane, moon, ocean), and patches to `src/world/runek/*` recorded in its
LICENSE note.
- Streetlights:
  - Instanced posts in one draw call, with sodium-yellow emissive heads.
  - Glows visible across the bay: distance-scaled and not swallowed by fog.
  - Instanced light pools on the road.
  - Real lights only through runek's light pool for the lamps nearest the camera (about 8 on desktop, 4 on
    phones), with no shader recompiles as the car moves.
- Lit windows on building walls at night: a world-position grid (storeys 3.3 m, bays 2.6 m), about 40% lit, warm
  and cool tints, hashed per window. One material, no new draw calls; at most a subtle grid by day.
- Moon:
  - A disc with a correct phase and a glow.
  - Its position and phase come from the time: real in Live, a pleasant moon over the bay for the Night preset.
  - Moonlight comes from its direction, and the ocean shows a moon path.
- Ocean view: a far plane and fog that let you see the necklace across the bay (about 3 km) at night, and a
  darker sea at night.
- Bloom only if it's cheap and the quality is high.
- The quality tier sets the light budget, the glows and the pools.

Tests: unit tests for the moon's position and phase against published values, and for the window hash's
determinism. E2e: the night scene has its lamps and no console errors. Screenshots for the owner at Night, Day
and Live.

### T1. Traffic core: lanes and drivers (pi, reviewed by Claude)

Files: new `src/world/traffic/{lanes,sim,random}.ts` and their tests.
- Lane graph from the roads and their metadata:
  - Left-hand lanes: on a two-way road, left of centre in the direction of travel; on a one-way road, centred.
  - Junction nodes from road ends within 2 m of each other; connections respect one-way roads.
  - No U-turns except at dead ends.
- Drivers:
  - Intelligent Driver Model following, within a lane and across connections.
  - Desired speed by class: Marine Drive 55 km/h, primary 45, secondary and tertiary 40, residential 25,
    service 15.
  - Slow for curves (lateral acceleration at most 2.5 m/s²).
  - Give way at junctions, first come first served, with a 4 s timeout.
- Population: a target count from the density, spawned 150 to 450 m from the player behind or out of view, and
  removed beyond 600 m. The player is an obstacle ahead.
- Seeded and deterministic; O(N) per step.

Tests: unit tests for every rule above.

### T2. Traffic on the road (Claude)

Files: new `src/world/traffic/{Traffic.tsx,models.ts}`, the Settings panel, `DriveWorld.tsx`.
- Procedural low-poly models, instanced per model with a colour per instance: a kaali-peeli taxi (Premier Padmini
  proportions, black with a yellow roof), a red BEST bus, and three private-car shapes in a muted palette.
- Head- and tail-lights glow at night.
- Pooled kinematic Rapier bodies (cuboids), set each physics step from the sim. You can bump them, and they stop
  when blocked.
- A Traffic setting, Off / Low (default) / Medium / High, that changes live; phones cap at Medium.

Tests: e2e: Low shows about 15 vehicles near the car, Off shows none, no vehicle is within 20 m of the start,
bumping a taxi doesn't blow up the physics, and the phone layout works.

### Final

A whole-milestone review (most capable model), one fix wave, one scoped re-review, then the owner drives it.

## Delegation

- **pi** (DeepSeek through Ollama; it uses no Claude allowance) does N1, T1, L2, the load measurements,
  screenshots and suite runs. It works in its own worktree and leaves changes uncommitted. A Claude reviewer
  checks them, and the controller commits.
- **Claude, sonnet** implements L1, N2 and T2 and does the task reviews: one review per task and at most one fix
  round.
- **Claude, opus** does the final review only.
- Order: L1 alongside N1; then N2 alongside L2 and T1; then T2; then the final review.
