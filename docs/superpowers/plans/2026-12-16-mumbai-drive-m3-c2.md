# Mumbai drive M3, checkpoint 2: make it look like Marine Drive

> For agentic workers: tasks are briefed one by one in the SDD folder
> (`.superpowers/sdd/2026-12-16-mumbai-drive-m3-c2/brief-<task>.md`); the brief is the spec for its task.

**Spec:** `docs/superpowers/specs/2026-12-14-mumbai-drive-m3-design.md`, pillars 4 (the sea face), 5 (buildings and the
street) and 6 (traffic), and "One stretch first".

**Why now, and in this order.** The owner tried checkpoint 1 (2026-12-16): "i didn't see any change yet … driving might
have improved but its not woww, feel is very basic right now lets focus on improving that". Checkpoint 1 changed light
and handling on flat-coloured boxes; checkpoint 2 replaces the boxes. Every task works the opening ~250 m first (the
start at way 1136639105, 201 m along, heading north up the bay), where the owner looks, and is judged by screenshots
from the driving camera at golden hour, day and night, desktop 1512x789 and phone portrait.

## Global constraints
- Assets original or CC0; no game rips; nothing that recreates another game's look.
- Shader programs: say the count at rest before and after (`window.garageWorld.programs()`); a new material reuses an
  existing program where it can (an instanced MeshLambertMaterial with instanceColor, like the traffic's, adds none).
- Frames: no worse than 40 fps steady on this desktop (Intel iGPU); `node tools/perf.ts frames` before and after.
- The garage chunk is at 450 of 450 KB gzip: nothing new in it (world code lives in the lazy drive chunk).
- Tiles are baked (`npm run bake:world`) and committed; each task rebakes; merges rebake from merged sources.

## Wave 1 (parallel worktrees)
- **SF1 — the sea face:** tetrapods on the revetment (original model, instanced, LODs), white water among them, the
  sitting wall and the promenade's paving made to read.
- **FA1 — the buildings:** per-building attributes baked; facade shader v2 (pastel palette, storeys, bands and
  chajjas, recessed windows, weathering, ground floors, parapets); rooftop water tanks.
- **RD1 — the road and the speed:** concrete carriageway (panels, joints, tyre-polished bands, patches, drains, worn
  markings), black-and-yellow kerbs, a planted median; speed felt through the camera (FOV, a little shake).

## Wave 2
- **TR1 — traffic models:** kaali-peeli, BEST single and double deckers, private cars (spec pillar 6), a taxi coming up
  alongside at the start.
- **PE1 — people** sitting on the wall; **SF2 — the ocean** (Gerstner swell, glitter, foam on hits); **GL1 — glow**
  (bloom on lamps and the low sun) within the frame budget.
- Then extend along the classic sea face, the Art Deco row's landmarks, and checkpoint 1's paused loading package.

## Review
Each task: Codex critiques the after-shots against the brief; Claude looks at them; the owner gets screenshots after
each wave.
