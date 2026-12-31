# Indivar’s personal site

A portfolio and Markdown notebook using Jekyll and actual [Salt Design System foundations](https://github.com/jpmorganchase/salt-ds). Native HTML and CSS render the site; a small script adds theme switching, filters, and title/description search. Pages and posts remain readable without JavaScript.

## Preview locally

Use Ruby 3.3 and Bundler:

```sh
bundle config set --local path vendor/bundle
bundle install
bundle exec jekyll serve --livereload
```

Visit <http://localhost:4000>. Restart Jekyll after changing `_config.yml`.

## Write a post

Create `_posts/YYYY-MM-DD-your-title.md`. The filename date controls publication; future posts stay unpublished until that date and the next build. Use `published: false` to keep a post unpublished, or put it in `_drafts/` and preview with `bundle exec jekyll serve --drafts`.

```markdown
---
title: "What I learned building a tiny tool"
date: 2026-09-13
category: Python
description: A short summary for the writing index and search previews.
---

Start writing here. The page template adds the title, author, date, and reading time.

## The interesting bit

Regular Markdown supports lists, links, images, tables, and fenced code blocks.
```

Posts automatically appear on the homepage, Writing page, RSS feed, and sitemap. No JSON index to update. Categories become filter buttons automatically. Use lowercase language names such as `python` on code fences for syntax highlighting.

For local images, add the image under `images/posts/` and use Jekyll’s URL filter so links work on repository subpaths:

```markdown
![Describe the image]({{ '/images/posts/example.png' | relative_url }})
```

The original Hello World post is preserved at `/blog/hello-world/`; its old `/#post/hello-world` link redirects there. Existing `#blog`, `#about`, and `#oss` links are also supported.

## Configure your site

| Change | File |
| --- | --- |
| Site title, description, domain, base path | `_config.yml` |
| Intro, profile, roots, social links | `_data/profile.yml` |
| Projects, order, categories, featured selection | `_data/projects.yml` |
| Open source contributions | `_data/contributions.yml` |
| Co-authored papers and book chapters | `_data/publications.yml` |
| About page | `about.md` |
| Colors, layout, light/dark theme | Semantic variables at the top of `css/style.css` |
| Garage app (3D M3 GTR) | `garage/` |
| OSSC scenes | `_data/ossc_scenes.yml` |

Set `featured: true` on projects to show them on the homepage. Projects display as rows with their name, category, description, tags, and repository link; their order follows `_data/projects.yml`.

Your own YouTube channel, X profile, LinkedIn, and GitHub links are configured in `_data/profile.yml`. The Writing page lists only your Markdown posts. Publications are separate from posts and open source contributions.

Salt color, spacing, and typography foundations are vendored in `css/salt-foundations.css`, with the upstream license in `css/SALT-LICENSE.txt`. This site uses Salt tokens with custom native HTML, not Salt’s React components. Fonts load from Google Fonts with system fallbacks. Source versions and public research are in `docs/research.md`.

## Garage

`garage/` is a separate Vite app served at `/garage/`: an unofficial 3D garage for the BMW M3 GTR (E46) from *Need for Speed: Most Wanted*. Jekyll ignores the folder. `scripts/build-site.sh` builds both, copies the garage into `_site/garage/`, and runs the page checks.

```sh
cd garage
npm install
npm run dev        # http://localhost:5173/
npm test           # unit tests
npm run qa         # Playwright smoke tests and screenshots (run `npx playwright install chromium` once)
```

The smoke tests launch the full Chromium build on the real GPU; the headless shell's software renderer is too slow for the scene.

Check the combined site with `scripts/build-site.sh`, or `scripts/build-site.sh /tmp/indivar-preview /preview` for a subpath.

### Re-processing the car model

Unzip the Sketchfab download into `garage/assets-src/model/`, run `garage/tools/install-ktx.sh` once, then `npm run prepare:car`. Blender 5.2 must be on `PATH`. The result, `garage/public/models/m3-gtr.glb`, is committed; `npm test` validates it.

### Rebuilding the engine model

The P60B40 and its engine bay are modelled by a script, not downloaded: `npm run build:engine` runs `garage/tools/blender/build_engine.py` (Blender 5.2 on `PATH`, KTX-Software from `tools/install-ktx.sh`), bakes ambient occlusion, and writes `garage/public/models/p60b40.glb`, which is committed and validated by `npm test`. Pass a folder (`npm run build:engine -- /tmp/engine`) to keep the raw export and the AO bake for inspection. Hotspot positions live in `garage/src/engine/anchors.ts`; the build reads them, and the asset check fails if a hotspot drifts off its part.

### The running engine

"Start engine" runs the P60B40: its sound is synthesized live by the engine's own Rust crate, `garage/crates/p60`, compiled to WebAssembly and played in an AudioWorklet (`garage/public/wasm/p60-worklet.js`). "Look inside" has three views, all x-rays slowed 40×. "Engine" shows the engine's moving parts, which the same crate animates from the real firing order (1-8-3-6-4-5-2-7). "Gearbox" looks close at the clutch and gearbox running live: every gear is labelled with its speed and whether it is driving the wheels or spinning free, and each gear change is replayed a step at a time (the clutch opens, a fork slides a dog ring out of the old gear and into the new, the clutch closes as the revs change), with the steps listed in the panel. "Engine + gearbox" shows both from above. Phones get Engine and Gearbox, with just the gears' names. Timing the crate doesn't know from a source (rod length, valve timing, idle and limiter) is illustrative.

- `npm run build:wasm` builds `garage/public/wasm/p60.wasm` (needs Rust and `rustup target add wasm32-unknown-unknown`) after running `cargo test`. The binary is committed, so the site build needs no Rust; `npm test` fails if it is older than the crate's sources.
- `npm run build:internals` models the moving parts with `garage/tools/blender/build_internals.py` and writes `garage/public/models/p60b40-internals.glb`. The cam lobes are cut from the crate's timing, and `npm test` checks they still meet their valves at peak lift. The x-ray also shows the timing chains, valve springs, the dry-sump pump's rotors and oil jets under the pistons, all illustrative.
- `cargo run --release --example render -- out.wav [--turbo] [--gears]` (in `garage/crates/p60`) renders a test drive to a WAV file and prints each phase's level and spectrum, for listening to and tuning the sound. `--gears` drives through the gears on the rolling road instead.
- With the hood open the engine leans on its mounts with the torque it sends through the gearbox (hardest in 1st, rocking back through a gear change; the crate reports the mounts' torque), the belt drive turns with the revs, and the throttles open. In the x-ray, each injector sprays, each plug sparks, and air, exhaust, fuel, oil and coolant move along their pipes. The engine model carries each pipe's centreline (`Flow_*` nodes) for that.
- "Game turbo" bolts on a twin-turbo kit that exists only in *Most Wanted* (the real engine is naturally aspirated), with spool whistle and blow-off in the sound. `npm run build:turbo` models it with `garage/tools/blender/build_turbo.py`.

### Gears and the rolling road

The car sits with its rear wheels on a rolling road. With the engine running, the dock's shift buttons (or the arrow keys) change gear, and revving drives the rear wheels. The crate models the clutch, the six-speed gearbox, the final drive and the car's 1,120 kg and drag on the rollers, so a higher gear revs more slowly and changing up drops the revs. The "Gearbox and drive" hotspot shows the driveline through an x-ray of the body, slowed 40×, with the drive's path through the gears lit, and a chart of what each gear does. The clutch, the straight-cut six-speed and the limited-slip differential are from BMW's 2001 release; the ratios, layout and tyre size are illustrative.

- `npm run build:drivetrain` models the clutch, gearbox, propshaft, differential and rollers with `garage/tools/blender/build_drivetrain.py` and writes `garage/public/models/drivetrain.glb`. Each disc and plate of the clutch is its own part, so the replay can spread the pack apart, far wider than a real clutch's millimetre. The tooth counts come from `p60.wasm` and the positions from the car and engine models, and `npm test` checks the gears, the axle and the rollers agree with them.
- `npm run prepare:car` splits the rear wheels out of the car model as pivots that turn.

### Driving out into Mumbai

"Drive out" in the engine dock (top right on a phone) starts the engine if it is off, raises the roller door behind the car and rolls it back, and opens a drive world of South Mumbai around Marine Drive, loaded only then from its own chunk. While it loads, the same button (or Esc) cancels. The page's copy of `p60.wasm` takes over the engine at the revs it had, with the tyres, clutch and gearbox, and the engine sound follows it. The Most Wanted radio, if it is on, plays on while you drive. "Garage" goes back, the engine still running in neutral.

- Keyboard: W or ↑ throttle; S or ↓ brake, then reverse once stopped; A/D or ←/→ steer; Space handbrake; E and Q change gear in manual; C camera; R back on the road; Esc settings (time of day, gearbox, camera).
- Gamepad (standard mapping): right trigger throttle, left trigger brake, left stick steer, A handbrake, bumpers for gears. Phones get a steering slider, pedals (held at a standstill, however lightly, the brake reverses and the accelerator turns the car round again), Handbrake, Camera and Reset (R).
- `npm run bake:world` rebuilds the area (`garage/public/world/mumbai/`, committed) from the dated OpenStreetMap extract in `garage/world/mumbai/osm/`, using osm2streets (Apache-2.0) at build time, then checks it. Builds never fetch map data.
- The map data is © OpenStreetMap contributors, under the Open Database License (ODbL 1.0); the baked files are under the same licence. The world shows the credit, linked to https://www.openstreetmap.org/copyright, the whole time, and the garage footer and `garage/CREDITS.md` credit it with runek (MIT), whose sky, sea and light rig the world uses; runek's licence and the local changes to its copied files are in `garage/src/world/runek/LICENSE`.

### Most Wanted radio

The radio streams the game's licensed songs through YouTube's embedded player, starting with "I Am Rock"; nothing is re-hosted. The song list, pinned to official artist, label or Topic uploads, is `garage/src/music/tracks.ts`. YouTube loads only after a visitor opens the radio.

The car model is credited in the garage footer and in `garage/CREDITS.md`: This work is based on "BMW M3 E46 GTR" (https://sketchfab.com/3d-models/bmw-m3-e46-gtr-7a0e538dd533481da79a6dcc0fc05213) by Flamestroke (https://sketchfab.com/Flamestroke) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).

## OSSC

`ossc.html` is the club's after-dark page at `/ossc/`: live generative pixel-art
scenes from [Night City](https://github.com/anistark/nightcity) (MIT), which run
forever and never repeat. It starts with five:

- **Cricket Nets**, **Beach Volleyball** and **Turf Football** by Indivar
- **Half Court** by Kumar Anirudha
- **Badminton** by Indivar

Cricket Nets and Half Court use Night City's `embed.js` and load from the
canonical Night City site. **Beach Volleyball** ([PR
#28](https://github.com/anistark/nightcity/pull/28)), **Badminton** ([PR
#22](https://github.com/anistark/nightcity/pull/22)) and **Turf Football** (from
the local `feat/turf-football` worktree, no PR yet) are not merged yet, so their
scene code is vendored under `ossc/scenes/` and loaded from local iframes. The
shared Night City Canvas runtime and MIT licence are copied alongside them; the
stills are in `images/ossc/`. Turf Football is a full-width card.

When those scenes land, follow [`ossc/scenes/README.md`](ossc/scenes/README.md):
remove the local `local:` field, set `scene:` and the canonical `url:` in
[`_data/ossc_scenes.yml`](_data/ossc_scenes.yml), delete the vendored scene
folders and the `test_site.rb` skip. The page then drops the local iframes and
uses Night City's embed script like the other two.

Each card keeps a still behind the live scene, has a distinct panel, and links
to the full scene. Add another merged scene by appending it to
`_data/ossc_scenes.yml`; the page loops over the file. Credits and the source
link are on the page.

## Deploy to GitHub Pages

1. In the repository’s **Settings → Pages → Build and deployment**, select **GitHub Actions**.
2. For `indivar.xyz`, keep `url: "https://indivar.xyz"`, `baseurl: ""`, and the existing `CNAME`. Ensure the custom domain in Pages settings is `indivar.xyz`.
3. Commit and push to `main`. `.github/workflows/pages.yml` builds, checks internal links, and deploys `_site`. Pull requests build and check without publishing.

For a repository URL instead, remove `CNAME`, set `url: "https://YOUR-USERNAME.github.io"` and `baseurl: "/YOUR-REPOSITORY"`. An account site named `YOUR-USERNAME.github.io` uses an empty `baseurl`. Configure the domain or repository path before pushing.

## Check a build

```sh
bundle exec jekyll build
ruby test_site.rb
```

To verify a repository subpath without changing the production config:

```sh
bundle exec jekyll build --baseurl /preview --destination /tmp/indivar-preview
ruby test_site.rb /tmp/indivar-preview /preview
```

The check validates generated pages, Markdown output, local links and fragments, RSS, and sitemap URLs.
