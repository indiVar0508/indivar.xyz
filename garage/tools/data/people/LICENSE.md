# Humanoid animation library (skeleton only)

`../../public/world/people-clips.bin` is generated from `humanoid-library.glb`, the skeleton of the Universal Animation
Library and Universal Animation Library 2 (Standard, free editions) by
[Quaternius](https://quaternius.com), `UAL1_Standard_RM.glb` and `UAL2_Standard_RM.glb`.

- **Licence:** [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/), public domain dedication. Credit
  is not required; we give it anyway.
- **Changed from the original:** the mesh is removed and only the skeleton is kept; 37 clips are renamed to snake_case
  library names; scale channels, constant channels and keys within ~0.1° or 0.5 mm of their neighbours are dropped, and
  rotations are stored as normalized 16-bit integers. The source GLB is not committed here (it is 868 KB); the build
  tool reads it from the local motion checkout and commits only the generated `people-clips.bin`.
- **Not included:** the source's `wave` clip is authored by the motion project (MIT OR Apache-2.0), not CC0, so the
  build tool never writes it. This crowd's file holds idle, idle_talking, idle_phone, idle_arms_crossed, walk,
  walk_formal, walk_carry, jog, sit, sit_talking, yes and no.

Rebuild with `npm run build:people`.
