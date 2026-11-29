# Drive out of the garage into Mumbai: design

Date: 2026-11-28. Status: draft for the owner's approval. Builds on the research in
[`docs/research/2026-11-27-openstreetmap-driving.md`](../../research/2026-11-27-openstreetmap-driving.md), which has
the sources for the data, licence and size figures quoted here.

## 1. Intent

The garage shows the M3 GTR and its P60B40 engine standing still on a rolling road. This project lets you take it out:
the roller door goes up, and you drive the car through real streets of South Mumbai, around Marine Drive, built from
OpenStreetMap. The engine you hear and the gearbox you watched in the x-ray are the ones driving the car, and the
tyres behave like tyres: they spin up, slide and lock.

It should feel like a small, real place you can roam, day or night, on a computer or a phone. It doubles as a test
of runek (procedural 3D components), and the Indian street things we build for it go back to runek as components.

## 2. The owner's decisions

Quoted or close to it, from the conversation on 2026-11-28:

| Topic | Decision |
| --- | --- |
| Place | Mumbai: "marine drive is fine but lets have nearby area also covered" |
| Getting there | "out of garage door" |
| Play | "free roaming" |
| Traffic | "configurable default low" |
| Light | "day or night configurable" |
| Phones | "it should work on phone as well" |
| Tyres | "have the tyre's to work": real wheelspin, sliding and locking, not Rapier's ready-made car |
| Scenery | runek, "leverage whereever we can"; contribute Indian road-going things back to runek later |
| Physics | JavaScript Rapier is fine: "if physics is getting complicated we can avoid rust one" |

## 3. Goals, non-goals, anti-goals

**Goals**
- Drive the M3 GTR out of the garage into a baked area of South Mumbai and roam it freely.
- Tyres with slip: power oversteer, wheelspin off the line in 1st, locking under hard braking, a handbrake that
  slides the rear. Driven by the P60's torque through the real gearbox, clutch and final drive.
- The engine sound follows the driving: revs, load, gear changes, the limiter.
- Settings: traffic (Off, Low, Medium, High; default Low) and time of day.
- Works on a phone with touch controls, and on a computer with a keyboard or a gamepad.
- Credit OpenStreetMap properly; keep the garage itself as fast to open as it is today.

**Non-goals (for this project)**
- Anywhere other than the baked area; no "drive anywhere" search.
- Races, missions, police chases, damage, money or upgrades.
- Pedestrians, weather, hills (the area is flat; see §5.1), traffic lights that cars obey (junction rules are simple).
- Multiplayer or any backend. The site stays static on GitHub Pages.

**Anti-goals (would make it a failure even if it works)**
- The garage gets slower to open because of the drive world.
- It feels like a map viewer with a car on it instead of a place: flat grey boxes, no Mumbai.
- Tyres that are either on rails or uncontrollable on a phone.
- A world that loads for a long time with nothing to look at.
- Fetching map data from OpenStreetMap's servers while people drive.

## 4. What you see and do

1. **In the garage.** A new **Drive out** button in the dock. Pressing it starts the engine if it is off and loads the
   world, with progress shown on the button.
2. **The door.** The roller door rises, the car rolls back through it (the door is behind the car), and the picture
   fades to black.
3. **Mumbai.** The world fades in with the car just outside a garage door on a side street off Marine Drive (a real one
   between Churchgate and Marine Drive, picked from the data), engine idling, in neutral. A short hint shows the controls for the device. "© OpenStreetMap contributors" sits in a corner
   the whole time, linked to openstreetmap.org/copyright.
4. **Driving.** Free roaming. A chase camera by default, and a bumper camera. A HUD with speed (km/h), the tachometer
   the garage already has, the gear, and a minimap of the area with the car's position.
5. **Settings** (a small panel): traffic density; time of day (**Night**, Day, or Live Mumbai time); gearbox
   (**Automatic** or manual); camera; quality (the garage's tiers).
6. **Back.** A **Garage** button fades back to the garage, with the car on the rolling road as before, in neutral with
   the engine still running.

Controls:
- **Keyboard**: W or ↑ throttle; S or ↓ brake, then reverse when stopped; A/D or ←/→ steer; Space handbrake; E and Q
  gear up and down in manual; C camera; R puts the car back on its wheels on the nearest road; Esc settings.
- **Gamepad** (standard mapping): right trigger throttle, left trigger brake, left stick steer, A handbrake, bumpers
  for gears.
- **Phone**: steering on the left (drag a slider, with tilt as an option), throttle and brake pedals on the right,
  handbrake, camera and settings buttons. Steering is speed-sensitive and assisted (less lock at speed) so it stays
  drivable with thumbs.

## 5. The world

### 5.1 The area

Marine Drive from Nariman Point to Girgaon Chowpatty, with the streets inland around it: Churchgate, the Oval and
Cross Maidans, Marine Lines, Charni Road, and Chowpatty up to the foot of Malabar Hill.

- **Bounding box (approximate, to be confirmed against the data):** latitude 18.921–18.958 N, longitude
  72.810–72.833 E. That's about 4.1 km north–south by 2.4 km east–west, and a good part of it is the sea of Back Bay.
- **Flat.** The area is close to sea level, and the box stops at the foot of Malabar Hill, so the ground is flat at
  first. Elevation can come later if the area grows.
- **Edges.** A low wall where the map ends, and the Marine Drive sea wall along the water, so the car cannot leave
  the area or drive into the sea.

### 5.2 From OpenStreetMap to files

- **Source.** One OSM extract of the box, downloaded once (Overpass API, a single query) and committed compressed with
  its date, as `garage/world/mumbai/osm/marine-drive-YYYY-MM-DD.osm.gz`. Builds never fetch OSM data.
- **Bake tool.** `garage/tools/bake-world.ts`, run with `npm run bake:world`, like the other build tools:
  - projects longitude and latitude onto flat metres around the area's centre (the research's local tangent plane:
    x east, y up, z = −north);
  - builds roads, junctions, pavements, kerbs and lane markings (§5.3), buildings (§5.4), the coastline and sea wall,
    and the props' positions (§5.5);
  - writes, per 256 m tile: a render GLB (meshopt, merged by material), a collision file (road and pavement surfaces
    as triangles, kerbs, building walls, walls at the edges), and for the whole area a road graph for traffic and the
    minimap. Output goes to `garage/public/world/mumbai/`, committed like the other models.
- **Checks.** `npm test` checks the baked files against a budget (size and triangles per tile), that every road tile
  has collision, and that the projection is accurate to 0.1 m at the edges of the area.
- **Licence.** The baked files are "ODbL 1.0, © OpenStreetMap contributors". The bake tool and the dated extract stay
  in the public repository (the research's "simple, safe stance"). `CREDITS.md` gets an OpenStreetMap line and a
  runek line (MIT).

### 5.3 Roads with Mumbai character

Runek's `Road` is a straight, flat strip with kerbs, so the roads are ours:

- **Shape.** Road ribbons along OSM centrelines, widths from `width`, else `lanes` × 3.0 m, else a default per road
  class. Junctions are filled polygons. First choice: run **osm2streets** at bake time (Rust, Apache-2.0, through its
  `osm2streets-js` package in Node), which makes lane and junction polygons and lane markings properly. Fallback if it
  doesn't run cleanly: our own ribbons with simple junction fills.
- **Surface.** A procedural shader, no image textures: asphalt with patches and wear, tyre-darkened lanes, faded white
  markings, dusty edges, black-and-yellow painted kerbs, zebra crossings near major junctions. Marine Drive itself gets
  its wide, smooth carriageway and the promenade.
- **Pavements** raised 15 cm, so wheels feel the kerb.

### 5.4 Buildings

- Footprints extruded to `height`, else `building:levels` × 3 m, else a default by building type.
- A procedural facade shader: window rows by floor, balconies, plaster colours from a Mumbai palette, lit windows at
  night. Along Marine Drive the façades lean Art Deco: curved corners where the footprint is curved, and horizontal
  bands.
- Flat roofs with water tanks. Building walls are solid to the car.

### 5.5 Scenery and street furniture

From runek, copied into `garage/src/world/runek/` with its CLI and owned from then on:
- `ocean` for the Arabian Sea and Back Bay, `shore` for Chowpatty beach, `palm`, `trees` and `bush` for planting,
  `sky` and `lightrig` for day and night.

New, written to runek's component contract so they can go upstream:
- **Marine Drive streetlights** (the Queen's Necklace), instanced, lit through runek's light pool at night.
- **The sea wall and tetrapods** along the promenade.
- **Kerb paint, speed breakers, road signs, bus stops.**
- **Traffic vehicles** (§7): a black-and-yellow (kaali-peeli) taxi, a red BEST bus, and a few private cars.
  Auto-rickshaws aren't allowed in South Mumbai, so none here (to verify).

These live in `garage/src/world/components/`, each with props and a seed like runek's.

## 6. The car

### 6.1 Physics split

- **Rapier, from JavaScript** (`@react-three/rapier`): the car's body as one rigid body (mass 1,120 kg, the race car's
  minimum from BMW's 2001 release), collisions with walls, buildings, kerbs and traffic, and the ray-casts the wheels
  use to feel the road.
- **Our own wheels and tyres, in the `p60` crate (Rust → WebAssembly)**, next to the engine and gearbox. Rapier's own
  vehicle controller isn't used: its wheels turn only with the car's speed, so it cannot spin up or lock (research §6).
- **Each physics step** (fixed, 120 Hz):
  1. JavaScript ray-casts down from each wheel's mount through Rapier and reads the chassis' motion at each wheel.
  2. It passes those to the crate in one call: contact, compression and the speed of the ground under each tyre.
  3. The crate steps the engine, clutch, gearbox, a viscous limited-slip differential and the four wheels in 1 ms
     sub-steps. It returns each wheel's suspension and tyre force.
  4. JavaScript applies them to the chassis as impulses at the contact points.

### 6.2 Tyres

The research's recommended model: forces from slip, inside a friction circle.
- Longitudinal force grows with the slip ratio (wheel speed against ground speed), lateral force with the slip angle,
  both clipped together to μ × the load on that tyre.
- Below a few m/s it blends to a no-slip model, because slip ratios divide by speed.
- Each wheel has its own spin: the rear wheels from the drivetrain through the differential, the front wheels free
  rolling, all four braked, the rear ones by the handbrake too.
- About ten parameters, tuned for a car that is fun and catchable on a keyboard and on a phone. Assists: speed-
  sensitive steering, and on phones a gentle stability assist that can be turned off.

### 6.3 The engine moves to the page while driving

The worklet reports only about 45 times a second, too slow to drive a car from (research §6). While driving, the
page's own instance of `p60.wasm` steps the engine, drivetrain and tyres, and the AudioWorklet switches to a **follow
mode**: each frame the page sends rpm, load, gear and throttle, and the worklet makes the sound from those. The garage
keeps today's arrangement, so the rolling road and the x-ray views don't change.

### 6.4 The car model

The front wheels have to steer and spin, but today only the rear wheels are separate parts. `prepare-car` gets
`Wheel_FL` and `Wheel_FR` pivots, with the steering axis at each wheel's centre. The garage's rolling road is unchanged.

### 6.5 Gearbox

**Automatic** by default: it changes up near the limiter at full throttle, earlier when cruising, and down when the
revs fall, using the existing sequential gearbox and its clutch. Manual is a setting.

## 7. Traffic

- Off, Low (default), Medium, High: roughly 0, 15, 40 and 80 vehicles in the area, spawned out of view near the car.
- They follow lane centrelines from the road graph, keep to one-way streets, keep their distance from the car ahead,
  slow for junctions and turns, and give way at junctions by a simple rule.
- They are kinematic bodies in Rapier: you can bump into them, and they stop when blocked, but they don't crash
  physically.
- Taxis most of all, then buses on the main roads, then private cars.

## 8. Day and night

- Runek's `<World>` takes a fixed time or a live clock in a timezone. The setting maps to **Night** (21:00, the
  default), **Day** (16:00), or **Live** (`Asia/Kolkata`, so the drive matches Mumbai's time of day right now).
- At night: the streetlights glow and light the road through runek's light pool, windows light up, the sea darkens,
  and bloom picks out the lights.

## 9. Code layout and loading

- **Two canvases.** The garage keeps its canvas. The drive world is its own canvas, inside runek's `<World>` (which
  sets up the canvas, Rapier physics, keyboard input, day and night, batching and the light pool). Driving out
  unmounts the garage canvas, which frees memory on phones; going back remounts it.
- **Lazy.** `garage/src/world/` loads only when you press Drive out. It is a separate chunk with its own budget.
- **Runek's core** (`@runek/core` 0.18.0, pinned) declares `three ^0.184`; the garage uses three 0.186. An npm
  `overrides` entry lets it share our three. If it breaks on 0.186, copy core's source in as well (MIT), which is
  allowed and keeps us in control.
  *Spike (2026-11-28):* it runs on three 0.186 and fiber 9.8 without copying core in, with three small fixes:
  - core lazily imports three's tiled lighting for `WebGPURenderer`, which 0.186 renamed to clustered lighting. A
    Vite alias points both modules at `src/world/noTiledLighting.ts`, which refuses to load. We render with WebGL,
    where core never asks for them.
  - fiber 9.8 copies a `<shaderMaterial uniforms>` prop into records of its own. Runek's `Ocean` writes its time and
    fog into its records, so its waves stood still and the fog never reached it. Our copy builds the material around
    them.
  - one copied file used a TypeScript parameter property, which the garage's `erasableSyntaxOnly` rejects.
  Components come in with `npx @runek/cli add <name> --no-install` (`runek.config.json` points it at
  `garage/src/world/runek/`). Without `--no-install`, the CLI would `npm install three@^0.184` over our three.
- **Size of Rapier.** `@react-three/rapier` uses the build with WebAssembly inlined as text, about 1.65 MB of compressed
  JavaScript. A one-day spike tries to point it at Rapier's normal build instead (a separate `.wasm` file, about
  1.17 MB, which loads and compiles faster). Whichever works goes in the budget.
  *Chosen: the normal build* (spike, 2026-11-28; Rapier 0.19.2, the version `@react-three/rapier` 2.2.0 pins). A Vite
  alias points `@dimforge/rapier3d-compat` at `src/world/rapierShim.ts`, which re-exports `@dimforge/rapier3d`. Vite 8
  instantiates the `.wasm` as the module loads. Measured, gzip:
  - **Compat build:** 847 KB of JavaScript in the world chunk.
  - **Normal build:** about 70 KB of JavaScript fetched when the world opens (the world, runek core,
    `@react-three/rapier` and Rapier's bindings), plus `rapier_wasm3d_bg.wasm` as its own file: 1.57 MB raw, 592 KB
    gzip.
- **Budgets** (`tools/check-bundle.ts` is split in two):
  - the garage: the entry chunk and everything it imports without a dynamic import, **450 KB** as today;
  - the drive world: everything loaded from Drive out, **2.0 MB** of JavaScript at most, fixed once the Rapier spike is
    measured. WebAssembly and model files are reported separately but not capped.
  - *Measured in the spike (normal Rapier build):*
    - **Drive:** 165 KB of 2048. Of that, 92 KB is three's TSL build, which runek imports only under WebGPU, so WebGL
      never fetches it. With the compat build the figure was 944 KB.
    - **Garage:** 443 KB of 450, up from 436 before the world existed and 438 with the compat build. The normal
      build has Rolldown split the garage's shared code (three, React, fiber) into a few chunks (likely because of the
      `.wasm` module's top-level await). Split, they compress a little worse: the minified code grows only 6 KB.
- **World data** per tile is fetched when the world opens. If the whole area is small enough (the bake reports it),
  all tiles load at once. Otherwise the tiles near the car load first and the rest stream in. Collision is added for
  tiles near the car only.
  *Measured (first bake, 2026-11-29):* 105 tiles, **8.0 MB in all**:
  - the GLBs are 3.5 MB (1.7 MB gzip), with 285,217 triangles drawn;
  - the collision files are 4.4 MB (1.1 MB gzip), with 126,808 triangles;
  - `area.json` is 153 KB.

  The largest tile is 0.18 MB and the densest has 7,335 triangles, against a budget of 1.5 MB and 120,000.
  **Decision:** the area is under 15 MB, so in M1 the world loads every tile, with its collision, when it opens.
  Streaming waits until the area grows.

## 10. Phones

- Touch controls as in §4, sized to WCAG 2.5.8 and clear of the HUD.
- Quality tiers from the garage: on phones, no shadows, shorter draw distance with fog, fewer props and traffic capped
  at Low by default, and runek's adaptive resolution.
- Target: a steady 30 fps on a mid-range phone, 60 on a desktop. Measured with the existing frame monitor and the `?qa`
  hooks.

## 11. Milestones

Each one ends with the owner driving it, before the next begins.

| | What you can do at the end | Rough effort |
| --- | --- | --- |
| **M1. Drive out** | Leave the garage, drive the whole area's roads with working tyres, the engine sound following; buildings as plain blocks, sea, sky; day/night setting; keyboard, gamepad and phone controls; OSM credit | 10–15 days |
| **M2. Mumbai** | Road surfaces and markings, façades and lit windows, streetlights, sea wall and tetrapods, Chowpatty beach, palms and trees, minimap | 8–12 days |
| **M3. Traffic** | Taxis, buses and cars on the roads, with the density setting | 6–10 days |
| **M4. Give back** | The Indian components cleaned up and offered to runek; phone performance pass | 3–5 days |

Inside M1, first a spike of a day or two, to settle the risky parts before building on them:
- runek's `<World>` with three 0.186;
- Rapier's normal build behind `@react-three/rapier`;
- osm2streets on the real extract;
- the tyre model's stability at 120 Hz with 1 ms sub-steps.

## 12. Testing

- **Crate (cargo):** the tyre model's force curves; full throttle in 1st spins the rears; hard braking locks without
  ABS; a steady corner holds at the friction limit; the differential splits torque; the automatic gearbox's shift
  points.
- **Bake tool (vitest):** projection accuracy, widths and heights from tags, deterministic output, tile budgets, that
  roads and kerbs have collision.
- **Browser (Playwright, desktop and phone):** the Drive out flow and back; the car moves under keyboard and touch
  input; settings change traffic and time of day; the OSM credit is visible; budgets hold; the garage's existing tests
  still pass.
- **By eye:** screenshots at the owner's usual window (about 1512×789) and on a phone, day and night.

## 13. Risks

- **Runek is young** (0.x, a small project). Pinned version, owned component code, and the fallback of copying core.
- **Rapier's size** on phones: about 1.2–1.65 MB extra to download when driving out, with a loading screen meanwhile.
- **Tyre stability** at the stiff wheel and clutch loop: sub-steps, and the low-speed blend.
- **OSM data quality** in the area: building heights are probably sparse, so defaults carry the look.
- **Phone performance** with a whole area of buildings: tiles, fog, LOD and the quality tiers; measured in M1.
- **The engine's follow mode** may change how idle and overrun sound; compared against today's recordings.

## 14. Calls I made (for the owner to check)

- The car rolls back out of the door (it's behind the car), and Mumbai opens at a side-street garage off Marine Drive.
- Night is the default time of day; Automatic the default gearbox; the chase camera the default view.
- The bounding box in §5.1, and a flat world.
- Two canvases, with the drive world inside runek's `<World>`.
- osm2streets for road geometry at bake time, if it works on the extract.
- Kaali-peeli taxis, BEST buses and private cars for traffic; no auto-rickshaws in South Mumbai.
- Budgets: the garage stays at 450 KB; the drive world gets up to 2.0 MB of JavaScript.

## 15. Left to the builder

Tile size and loading strategy within §9; tyre parameters and assist tuning; the exact HUD layout within the garage's
style; vehicle counts per density level; which junctions get zebra crossings; the minimap's style.
