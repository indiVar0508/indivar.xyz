# Credits

## BMW M3 E46 GTR model

This work is based on "BMW M3 E46 GTR" (https://sketchfab.com/3d-models/bmw-m3-e46-gtr-7a0e538dd533481da79a6dcc0fc05213) by Flamestroke (https://sketchfab.com/Flamestroke) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).

Changes made for this project (`npm run prepare:car`): rescaled to 4.49 m, re-centered, regrouped into body and hood, hood hinge pivot and wheel/engine-bay markers added, the rear wheels split out to turn, paint and glass materials replaced at runtime, textures converted to KTX2, and geometry compressed with meshopt.

## Most Wanted radio

The radio plays songs from the *Need for Speed: Most Wanted* (2005) soundtrack by streaming them from YouTube's embedded player. Nothing is downloaded or re-hosted; the songs belong to their artists and labels. The uploads used are listed in `src/music/tracks.ts`.

## Mumbai (Drive out)

The streets, buildings and coastline of the drive world are built from OpenStreetMap data, © OpenStreetMap contributors, available under the Open Database License (ODbL 1.0): https://www.openstreetmap.org/copyright. The baked files in `public/world/mumbai/` are a derived database under the same licence; the dated extract they come from is `world/mumbai/osm/`, and `npm run bake:world` (`tools/bake-world.ts`) makes them.

- The sky, sea and light rig are from runek (https://github.com/nullorder/runek), Copyright (c) 2026 nullorder, MIT licence, copied into `src/world/runek/` with local changes; the licence and the changes are in `src/world/runek/LICENSE`.
- The bay's boats (`src/world/runek/boats/`) adapt the hull, mast and sail of runek's `Sailboat` and the banded hull skin of its `Ship` (same MIT licence); the Koli fishing boat's shape and colours are original to this project.
- osm2streets (https://github.com/a-b-street/osm2streets), Apache-2.0, through its `osm2streets-js` package, is used by the bake tool at build time; none of it ships with the page.

## Everything else

The garage, the P60B40 engine and engine bay (built in Blender by `tools/blender/build_engine.py`, shaped after BMW Museum photos of the engine), its moving parts (`tools/blender/build_internals.py`), the game turbo kit (`tools/blender/build_turbo.py`), the clutch, gearbox, driveline and rolling road (`tools/blender/build_drivetrain.py`), the synthesized garage and engine sound (the engine's in Rust, `crates/p60`), and the interface are original to this project. The engine sound is an impression built from the engine's firing order, not a recording.

*Need for Speed* and *Most Wanted* are trademarks of Electronic Arts. BMW and M3 are trademarks of BMW AG. This unofficial, non-commercial fan project is not affiliated with or endorsed by either.
