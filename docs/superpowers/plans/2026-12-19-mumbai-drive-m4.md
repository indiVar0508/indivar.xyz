# Mumbai drive M4: quality up, runek-first

> Owner, 2026-12-19, approving this plan: "do all steps then we will talk, i dont want checkpoints you audit and verify everything, test motion bricks have a subagent do it, we contribute only after my permission dont contribute to runek before asking me".
> Research behind it: `/home/indivar/github/indivar0508/games/moolpur-the-saga/research/stack/` (start with `marine-drive-upgrade.md`; contribution list in `runek-contributions.md`).
> Rulings: no checkpoints with the owner; Claude audits every step (code, screenshots, tests, frame budget). Nothing is contributed to runek, and runek's maintainers are not contacted, without the owner's permission. Nothing is pushed or PR'd without the owner's ask. Boats (step 7) are built to a default ([ASSUMPTION]: moored Koli fishing boats and a few small sailboats in Back Bay) and adjusted after the owner's feedback.


## Goal as I understand it
1. **Quality up, judged by look and feel**: people, taxis, buses, palms, roads and handling should stop reading as "basic".
2. **runek wherever possible**: use runek's core and components, build every new piece as a runek-style component (seeded, procedural, instanced, no binary files, tested), and contribute it back later. Where runek can't be used, say why.

## Where we will NOT use runek, and why
- **Engine, gearbox and engine sound (Rust/wasm, `crates/p60`):** runek bans wasm/binary files, and has no audio.
- **Reactive traffic simulation** (the player shoving cars, the worker): runek wants clock-driven motion. Upstream gets a clock-driven version; ours stays in the app.
- **Mumbai data** (the OpenStreetMap bake, the coastline, the lighting tuning), the garage, the loading screen: these are app-specific.
- Everything else is built runek-first.

## Steps (all run without owner checkpoints; Claude audits each)
0. **Upgrade runek 0.18 → 0.19.1.** Re-copy Ocean, Sky and LightRig and re-apply our changes. Record a baseline: screenshots and frame time.
1. **Handling and camera** (small, your first complaint), in our Rust car model:
   - cap the handbrake so the rears don't lock;
   - make grip fade gently past the limit;
   - fix the collision contact;
   - soften the suspension;
   - make the camera react to slides and hits.
2. **People**, a runek-style crowd figure:
   - skinned, about 2k–6k tris, on runek's skeleton;
   - runek's own gait upstream, our CC0 walk, idle, sit and talk clips in the game;
   - animation baked on the GPU so 100–200 walk on the promenade at 60 fps.
3. **Taxis and buses**, a runek-style vehicle generator:
   - about 6k–12k tris near, with a far LOD;
   - real wheels and rims, real bus windows, detail, a cabin, reflections;
   - motion: wheels turn, body roll, bob, brake and indicator lights.
   - Our traffic simulation drives it.
4. **Palms and shrubs:** instanced runek-style Palm with runek's frond shape and wind sway; fix the lime shrubs.
5. **Roads and textures:**
   - a data-driven runek-style street (lanes, markings, kerbs, wear);
   - shader detail and code-drawn textures (runek's way);
   - material-maker maps only through runek's material slots if code alone falls short.
6. **Effects:** a procedural runek-style particle component (sea spray, tyre smoke, exhaust). Effekseer only if that falls short.
7. **Boats**, after your feedback: runek Sailboat now; Ship's hull reworked into Koli boats.
- **Loading:** check at every step that it doesn't stick; fix it where it does.

## How each step runs
- A short design note, then pi implements in its own worktree; I review, Codex critiques, and you see screenshots.
- **Bar:** your look verdict; 60 fps on desktop, never a steady drop below 40; tests green.
- Nothing pushed or PR'd without your ask.

## Contributing back
- Tracked in `research/stack/runek-contributions.md`.
- Open an issue with runek's maintainers before big pieces (vehicles, traffic, particles); PRs once each piece works in the drive.
- Moolpur benefits from the same components (people, palms, particles).

