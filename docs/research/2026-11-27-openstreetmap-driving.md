# Driving the M3 GTR on real OpenStreetMap roads

Research for `garage/`, 27 November 2026. Nothing has been built. Each claim links to its source, and anything I could
not confirm is marked **unverified**. Where I measured something myself (download sizes, HTTP behaviour, tag counts),
the text says so. Those measurements were taken on 27 November 2026, around 16:00 UTC.

## Summary and recommendation

**Recommendation: bake one real neighbourhood at build time, and drive it with a small raycast car written in Rust,
next to the engine and drivetrain that already exist.**

- **Data.** Start from a pinned OpenStreetMap extract (Geofabrik or BBBike) and one elevation (DEM) tile, for an area
  about 1.5–2 km across. A new native Rust tool in `garage/crates/` turns them into two outputs:
  - meshopt GLB tiles for rendering;
  - a compact collision file holding a height grid, road-surface triangles and building footprints.

  GitHub Pages serves both as ordinary static files, and the page fetches each one whole. There is no backend and no
  third-party service at runtime.
- **Why not fetch at runtime.**
  - The OSM tile servers serve only images, and their policy forbids prefetching and offline use.
  - The public Overpass API caps use, and asks regular users to stay 100 times below its limits. When I tried it today
    it returned "at capacity".
  - Vector tiles (OpenFreeMap) are allowed, but they drop lane counts and widths. MapLibre on its own measures about
    460 KB gzip, which is more than the garage's whole JavaScript budget.
- **Physics.** The car needs four wheel raycasts, a rigid chassis, a tyre model and a push-back from building walls.
  That fits in the `p60` crate, where the engine torque, clutch and gears already live, and it keeps wheelspin
  possible.
  - Rapier's vehicle controller is a port of Bullet's `btRaycastVehicle`. Its wheels turn only from the chassis'
    speed, so there is no wheelspin.
  - Its npm build is 1.17 MB of gzip WASM.
  - Keep Rapier as the fallback if collisions eat the schedule. A one-day spike in phase A can measure how big
    Rapier is when compiled inside the crate.
- **One architectural change.** Today the engine and drivetrain are stepped inside the AudioWorklet. For driving, the
  page's own instance of `p60.wasm` should own the engine, drivetrain and car, and the worklet should follow its rpm
  and load to make the sound. The alternatives don't work:
  - The worklet reports only about 45 times a second, too slow to couple the engine to the car across threads.
  - Shared memory needs COOP/COEP headers, which GitHub Pages cannot send.
- **Licence.**
  - Show "© OpenStreetMap contributors", linked to openstreetmap.org/copyright, while driving.
  - Credit the DEM with its own notice.
  - Treat the baked files as ODbL data. The public bake tool serves as the "method of making the alterations".
- **Budget.** `tools/check-bundle.ts` adds up every `.js` file in `dist/assets`, so lazy-loading a chunk does not keep it
  out of the 450 KB. Give drive mode its own budget, and keep the heavy work in WASM, which the check does not count.

Phases (rough effort for one person):

| Phase | Scope | Effort |
| --- | --- | --- |
| A | One baked area, drivable roads, simple car | 10–15 focused days |
| B | Buildings you can hit, terrain, bridges, a slip-based tyre model | 10–15 days |
| C | Streaming tiles and more areas | 15–25 days |

The owner's decisions are listed under [Open questions](#11-open-questions-for-the-owner).

## 1. What the garage already has, and what that constrains

- **Hosting.** The site is static. `indivar.xyz` answers through Cloudflare, sitting in front of GitHub Pages: my
  requests came back with `server: cloudflare` and `via: 1.1 varnish`. Byte-range requests work on the site's own
  files, which returned `206` for `m3-gtr.glb` and `p60.wasm`.
- **The crate.** `p60` is built for `wasm32-unknown-unknown` with plain C exports. The same binary runs in the
  AudioWorklet, for the sound, and on the page, for the moving parts
  ([`crates/p60/src/lib.rs`](../../garage/crates/p60/src/lib.rs)).
  - The worklet steps the engine once per sample at the audio rate.
  - It reports rpm, gear, wheel speed and clutch torque about 45 times a second: every 8 blocks of 128 frames
    ([`public/wasm/p60-worklet.js`](../../garage/public/wasm/p60-worklet.js)).
- **The drivetrain** ([`crates/p60/src/drivetrain.rs`](../../garage/crates/p60/src/drivetrain.rs)):
  - Ratios come from tooth counts, through an automatic clutch.
  - It lumps the 1,120 kg car onto the wheels at the 0.322 m tyre radius (`WHEEL_INERTIA`).
  - The rollers apply 165 N of rolling resistance and 0.48 N/(m/s)² of drag.

  Driving keeps all of this except the rollers' road load. That becomes the tyres' forces on a real chassis.
- **Budget.** The drivetrain spec records JavaScript at 449 of 450 KB gzip
  ([spec §5](../superpowers/specs/2026-10-26-drivetrain-design.md)). `check-bundle.ts` sums every `.js` in
  `dist/assets`, so lazy chunks count too, and `.wasm` and `.glb` files do not
  ([`tools/check-bundle.ts`](../../garage/tools/check-bundle.ts)).
- **The plan so far.** The phase 1 spec reserved "Phase 3: Rapier physics"
  ([phase 1 design](../superpowers/specs/2026-10-10-nfs-garage-design.md)).

## 2. Data sources and their usage policies

| Source | What you get | Policy, in short | Fit |
| --- | --- | --- | --- |
| **tile.openstreetmap.org** | Raster PNG map tiles | Normal viewing only. Forbids bulk downloads and prefetching, and "Offline use is not permitted". Requires visible attribution, no SLA, access can be withdrawn ([tile policy](https://operations.osmfoundation.org/policies/tiles/)). | No: images, not geometry |
| **Overpass API** (overpass-api.de) | Raw OSM objects by query | About 10,000 queries and 1 GB a day; "If you use the API regularly, divide those numbers by 100". No parallel scripts. Commercial use should self-host. The page says the server "is overloaded" ([OSM wiki](https://wiki.openstreetmap.org/wiki/Overpass_API), [Overpass docs](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)). | Build time only, a few manual queries |
| **Geofabrik** | Daily `.osm.pbf` extracts by region | Free; ODbL 1.0; "normally updated every day" ([downloads](https://download.geofabrik.de/)). Monaco is 705 KB (measured). | Yes, at build time |
| **BBBike extract** | Custom bounding box; PBF, GeoJSON, PMTiles and more | Free for end users; up to 24 million km²; "usually takes 2–7 minutes"; fair use ([BBBike](https://extract.bbbike.org/extract.html)) | Yes, at build time |
| **Protomaps basemaps** | PMTiles vector tiles; planet about 120 GB at z0–15 | Published as an ODbL "Produced Work (OpenStreetMap attribution required)". Hotlinking the builds is discouraged; copy them to your own storage ([downloads](https://docs.protomaps.com/basemaps/downloads)). | Build time: extract, then self-host |
| **OpenFreeMap** | OpenMapTiles vector tiles, z0–14 | "no limits on the number of map views or requests"; no API key; commercial use allowed; no SLA ([openfreemap.org](https://openfreemap.org/)). Max zoom 14 ([TileJSON](https://tiles.openfreemap.org/planet)). | Runtime is possible |
| **MapTiler Cloud Free** | Vector tiles, terrain | 5k map sessions and 100k requests a month; "personal, or non-commercial use"; logo required; the service "will pause" when exceeded ([pricing](https://www.maptiler.com/cloud/pricing/)) | Runtime is possible, but needs a key in the client |
| **Stadia Maps Free** | Tiles and APIs | 200,000 credits a month; "Commercial use not allowed" ([pricing](https://stadiamaps.com/pricing/)). How the key works on a static site is **unverified**. | Runtime is possible |
| **Overture Maps** | GeoParquet, released monthly. Road segments and connectors with `width_rules`, `level_rules`, `speed_limits` and `road_flags`; buildings. | Transportation and buildings are ODbL and need "© OpenStreetMap contributors"; transportation also needs "Data from TomTom" ([attribution](https://docs.overturemaps.org/attribution/), [transportation](https://docs.overturemaps.org/guides/transportation/), [segment schema](https://docs.overturemaps.org/schema/reference/transportation/segment/)) | Build time; heavier tooling (DuckDB) |
| **AWS Terrain Tiles** | Terrarium PNG elevation, Web Mercator, max zoom 15 | Open data. Attribution depends on the sources in each area ([registry](https://registry.opendata.aws/terrain-tiles/), [attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). CORS `*`; z16 is 404; tiles last modified 2017 (measured). | Build time or runtime |
| **Copernicus DEM GLO-30** | 30 m Cloud Optimized GeoTIFFs | Free licence with a set notice and a liability disclaimer ([AWS registry](https://registry.opendata.aws/copernicus-dem/), [licence PDF](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)). The bucket sends no CORS header (measured). | Build time only |

Notes:

- **Overpass at runtime is not viable for a public page.**
  - Every visitor's query would be "regular use", which is capped at about 100 queries a day.
  - At about 16:05 UTC today, overpass-api.de answered a 1 km² query with "This Overpass API server is currently at
    capacity".
  - A second public instance (private.coffee) timed out after 110 s, and at 16:14 UTC the main instance's status
    endpoint took 25 s to answer.
- **Nominatim (place search) is also restricted.** If a "pick any city" box is ever wanted, the policy allows at most
  1 request per second and forbids client-side autocomplete ([Nominatim policy](https://operations.osmfoundation.org/policies/nominatim/)).

### GitHub Pages and PMTiles range requests

PMTiles readers fetch only the bytes they need through HTTP range requests
([PMTiles docs](https://docs.protomaps.com/pmtiles/)). GitHub Pages does honour ranges, but with a catch that I
measured on a public `.pmtiles` file and on this site:

- **The catch.** When a request accepts gzip, GitHub Pages compresses `application/octet-stream` and `model/gltf-binary`
  responses and applies the range to the compressed bytes.
  - With `Accept-Encoding: gzip`, `bytes=0-126` of `simonw.github.io/hmb-map/hmb.pmtiles` came back starting with the
    gzip magic `1f 8b`, out of a 2,038,113-byte total.
  - With `identity`, the same range started with `PMTiles`, out of 2,047,986 bytes.
  - `m3-gtr.glb` on this site does the same (2,497,217 compressed against 2,980,644 bytes).
- **Browsers that follow the Fetch standard avoid it.** The standard tells browsers to send `Accept-Encoding: identity`
  whenever a `Range` header is present. It notes that this "avoids a failure when handling content codings with a part
  of an encoded response" ([Fetch, HTTP-network-or-cache fetch](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch)).
- **Firefox was the exception in 2025.** It sent gzip with ranges, and PMTiles on GitHub Pages broke there. The suggested
  workaround was renaming the file to `.pmtiles.gz` ([PMTiles #584](https://github.com/protomaps/PMTiles/issues/584)).
  The issue was closed in March 2026 as fixed, but the server behaviour above is still there today. Whether current
  Firefox is affected is **unverified**.
- **Other limits.** Published sites are capped at 1 GB, with a soft limit of 100 GB of bandwidth a month
  ([GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)).

Takeaway: whole-file fetches of small tiles avoid the problem completely, and GitHub Pages' gzip then becomes free
transport compression. Use PMTiles only if one big archive is really needed, and test it in Firefox.

## 3. Licensing: ODbL and the DEM licences

**OSM data is under the ODbL** ([copyright page](https://www.openstreetmap.org/copyright)).

**Attribution.**
- Credit "OpenStreetMap"; "© OpenStreetMap contributors" is acceptable.
- Make it a link to `openstreetmap.org/copyright`, or put the link somewhere easy to find.
- For games, the guidelines accept a splash screen, in-game text, credits or menus, as long as the text is "easily
  legible and visible".
- The credit may collapse after interaction or five seconds, if the user can still find it, for example behind an "(i)"
  button ([attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)).
- Suggested: "© OpenStreetMap contributors" in a corner of the drive view, plus a line in `CREDITS.md`.

**Produced Work or Derivative Database.**
- **The ODbL's definitions.** A Produced Work is "a work (such as an image, audiovisual material, text, or sounds)"
  made from the data. Making one does not by itself create a Derivative Database (§4.5). If you publicly use a
  Derivative Database, you must offer the data itself, or "the method of making the alterations… (such as an
  algorithm)" (§4.6) ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)).
- **The OSMF test.** If the result "is intended for the extraction of the original data, then it is a database".
  Images are "USUALLY Produced Works"; database dumps usually are not. The guideline gives no examples for 3D models or
  games ([Produced Work guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline)).
- **Applied here.** The render GLB is most likely a Produced Work. The collision file and any road graph carrying
  `oneway` and `maxspeed` are closer to a database.
- **Trivial transformations.** Format changes made "without use of any external sources of data" need not be shared.
  The guideline lists "Faster access for a game", reprojection, bounding-box filters and simplification as examples,
  but you must still tell users where the equivalent OSM data comes from. This guideline is marked as being "at the
  proposal stage" ([Trivial Transformations](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Trivial_Transformations_-_Guideline)).
- **Size of the bake.** A city neighbourhood is "substantial": the insubstantial threshold is under 100 features, or the
  features for an area of up to 1,000 inhabitants ([Substantial guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline)).
- **Elevation is a separate feature type.** Share-alike does not reach it when all of it is non-OSM data
  ([Horizontal Map Layers](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Horizontal_Map_Layers_-_Guideline)).
  Draping OSM roads onto a DEM mixes the two in one file. I found no guideline covering that, so it is **unverified**.

**The simple, safe stance.**
- Label the baked area files "ODbL 1.0, © OpenStreetMap contributors".
- Keep the bake tool and the name and date of the pinned extract in the public repo. That satisfies §4.6(b) whichever
  way the files are classed.
- The garage's code, the CC BY car model and the music are not affected. Share-alike applies to the database, not to
  the works made with it (ODbL §4.5).
- This reads the licence and the OSMF guidelines; it is not legal advice.

**DEM licences.**
- **Copernicus GLO-30.** Show "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space
  GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved". Also pass on the
  disclaimer: "The organisations in charge of the Copernicus programme by law or by delegation do not incur any
  liability for any use of the Copernicus WorldDEM-30" ([licence PDF](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)).
- **AWS Terrain Tiles.** Credit the source used in the area, for example "SRTM data courtesy of the U.S. Geological
  Survey" or "produced using Copernicus data… EU-DEM" in Europe
  ([attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Each tile lists its sources in an
  `X-Imagery-Sources` header ([data sources](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md)), and
  S3 exposes that header to CORS (measured).

## 4. Fetch at runtime, or bake at build time

| | Bake an area at build time | Runtime vector tiles (OpenFreeMap) | Runtime raw OSM (Overpass) |
| --- | --- | --- | --- |
| **Places** | Only the baked ones | Anywhere | Anywhere |
| **Download** | One area, a few MB (estimate below) | About 165 KB per z14 tile in a dense city (measured over Monaco); the view needs several | Raw XML or JSON; I could not measure it, since both instances failed |
| **First-load latency** | One or two static fetches | Tiles, then building the geometry in the browser | Seconds to minutes, or failure |
| **Policy risk** | None at runtime | Low; no SLA | High: caps and "overloaded" |
| **Offline, deterministic** | Yes; the same world every visit, testable in CI | No; data changes weekly | No |
| **Detail** | Every OSM tag you choose to keep | No `lanes`, `width` or `maxspeed`; z14 geometry clipped per tile ([schema](https://openmaptiles.org/schema/), [TileJSON](https://tiles.openfreemap.org/planet)) | Full tags |
| **Bake once, ship once** | Render and collision come from one tool, so they always agree | Geometry is rebuilt on every visit, on the visitor's phone | Same |

**One real data point: Monaco.** Geofabrik's Monaco extract is 705 KB of `.osm.pbf`. I counted it with a throwaway
Rust program using the `osmpbf` crate:

- **Size.** 1,231 drivable ways (8,851 node references) and 1,650 building outlines and parts (15,242 node references).
- **Road tags.** Of the drivable ways, 43% have `lanes`, 0% `width`, 54% `oneway`, 29% `maxspeed`, 13% `layer`,
  11% `tunnel` and 2% `bridge`.
- **Building tags.** 4% have `height`, 31% `building:levels` and 4% `roof:shape`.
- **Estimate.** Roughly 40k triangles of buildings with flat roofs, 45k of roads and kerbs, and 35–80k of terrain. That
  totals 100–150k triangles, about the car's 116k, or perhaps 1–3 MB of meshopt GLB plus under 1 MB of collision data.
  The triangle and MB figures are my estimates, not measurements.

Monaco is one small sample, and an unusually tunnel-heavy one; tag coverage elsewhere will differ.

## 5. Turning OSM into drivable 3D

**Roads (ribbons).**
- **Width.** Take `width` in metres if present (it is "the actual width", [Key:width](https://wiki.openstreetmap.org/wiki/Key:width)).
  Otherwise use `lanes` × lane width; otherwise a default per `highway` class.
- **Lane counts.** Treat `lanes` as a minimum: the wiki says data consumers "can mostly treat the lanes tag as a minimum
  rather than an exact number" ([Key:lanes](https://wiki.openstreetmap.org/wiki/Key:lanes)).
- **Lane widths.** osm2streets uses 3.0 m for a typical driving lane and 2.0 m for service roads and alleys
  ([osm2lanes `typical_lane_widths`](https://github.com/a-b-street/osm2streets/blob/main/osm2lanes/src/lib.rs)).
- **Making the ribbon.** Offset the centreline by half the width on each side, with mitred joins, and add a pavement
  strip where `sidewalk` is tagged or inferred.

**Intersections.** At a node shared by three or more roads:
1. Sort the incoming ribbons by angle.
2. Intersect neighbouring ribbon edges.
3. Fill the polygon they enclose.

This is the hard part of road geometry. osm2streets exists to do it well: it builds "Polygon areas, with each road
polygon intersecting at a perpendicular angle", and merges dual carriageways and short "dog-leg" junctions
([osm2streets README](https://github.com/a-b-street/osm2streets)).

**One-ways and speed limits.**
- `oneway=yes` or `-1` (`-1` means against the way's drawn direction). Roundabouts and motorways are one-way by
  definition ([Key:oneway](https://wiki.openstreetmap.org/wiki/Key:oneway)).
- For free driving these only drive lane arrows and an optional "wrong way" hint.
- `maxspeed` is in km/h by default, and some countries use codes such as `RO:urban`
  ([Key:maxspeed](https://wiki.openstreetmap.org/wiki/Key:maxspeed)).

**Bridges, tunnels and `layer`.** The trouble is that `layer` gives stacking order only. The wiki says it "provides
absolutely no information about relative or absolute height difference" ([Key:layer](https://wiki.openstreetmap.org/wiki/Key:layer)).
So the heights have to be made up:
- **Bridges.** Lift the deck clear of whatever it crosses and blend it back to terrain height at the ends.
- **Tunnels.** Sink the road, and cut a hole in the terrain mesh at the portals.
- **Which surface the car is on.** A 2.5D height grid cannot hold two surfaces at one point. Road decks therefore go in
  the collision file as triangles, and a wheel's ray takes the first surface below it.
- **Phase A shortcut.** Skip tunnels, wall off their portals, and choose an area with few of them.
- osm2streets keeps `layer` on each road ([`road.rs`](https://github.com/a-b-street/osm2streets/blob/main/osm2streets/src/road.rs)),
  but its output is 2D.

**Kerbs.** Model a 10–15 cm step at the road edge. The suspension rays ride over it, so it needs no collider of its own.
osm2streets has an `inferred_kerbs` option
([osm2streets-js](https://github.com/a-b-street/osm2streets/blob/main/osm2streets-js/src/lib.rs)).

**Buildings.**
- Extrude each footprint (`building` or `building:part`) to `height` in metres.
- Without `height`, use `building:levels` × 3 m. The wiki calls 3 m a floor "probably a good approximation"
  ([Key:building:levels](https://wiki.openstreetmap.org/wiki/Key:building:levels)).
- Without either, use a default per building type.
- `min_height` and `roof:shape` follow Simple 3D Buildings. When a building has parts, its outline is not used for 3D
  ([Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings)).
- Flat roofs triangulated with earcut are enough at first (`earcutr`, ISC).

**Terrain.**
- **Terrarium decode.** Elevation is `(red * 256 + green + blue / 256) - 32768` metres, in Web Mercator, with zoom 15
  at most ([joerd formats](https://github.com/tilezen/joerd/blob/master/docs/formats.md)). At z15 a pixel is 4.8 m at
  the equator and 3.4 m at 45° ([data sources](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md)).
- **Copernicus is a surface model.** Copernicus GLO-30 is a "Digital Surface Model (DSM) that represents the surface of
  the Earth including buildings, infrastructure and vegetation"
  ([Copernicus](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)).
  In a city, unfiltered, the buildings turn into bumps on the road.
- **What to do about it.**
  1. Low-pass filter the grid.
  2. Set each road's height to a smoothed profile along its centreline.
  3. Pull the terrain vertices under roads and buildings down to those heights.

**Tools and libraries.** I checked each one's repository, licence, recent activity and size. Sizes are gzip -9 of the
published npm files, not tree-shaken.

| Tool | Language | Licence | Activity | What it gives | Fit |
| --- | --- | --- | --- | --- | --- |
| [osm2streets](https://github.com/a-b-street/osm2streets) | **Rust** | Apache-2.0 | Last commit Oct 2025; git dependencies, not on crates.io; npm `osm2streets-js` 0.1.4 last published 2023 | Lane and intersection polygons, lane markings as GeoJSON (2D); `layer` and speed limits on roads | **Good at build time** (native, as a git dependency) or as a reference to port. As browser WASM it is 704 KB gzip plus 5 KB JS (measured), too heavy for runtime |
| [OSM2World](https://github.com/tordanik/OSM2World) | Java | MIT; textures CC0 ([style](https://github.com/tordanik/OSM2World-default-style)) | Active (Nov 2026) | Full 3D models exported "as glTF/glb, OBJ"; 3D Tiles; also a web JS module | Good for build-time visuals. Still needs a separate collision bake; output geometry not designed for physics |
| [BlenderGIS](https://github.com/domlysz/BlenderGIS) | Python (Blender) | GPL-3.0 | Dec 2025 | OSM import and DEM import inside Blender | A quick visual prototype within the existing Blender pipeline. GPL applies to the add-on, not to exported models |
| [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) | TS | BSD-3-Clause | Very active | Vector-tile map, terrain, three.js via custom layers ([example](https://github.com/maplibre/maplibre-gl-js/blob/main/test/examples/add-3d-tiles-3d-objects-and-models-using-threejs.html)) | v6.20.0 is 302 KB main plus 159 KB worker (measured). Owns the camera and GL context. Poor fit |
| [threebox](https://github.com/jscastro76/threebox) | JS | MIT | Only dependency bumps; npm last release 2022 | three.js plugin "for Mapbox GL JS" | No |
| [deck.gl](https://github.com/visgl/deck.gl) | TS | MIT | Very active | Data-visualisation layers | Full bundle 580 KB (measured). No |
| [OSM Buildings](https://github.com/OSMBuildings/OSMBuildings) | JS | BSD-2-Clause | Last commit 2020 | Building extrusion viewer | No |
| [three-geo](https://github.com/w3reality/three-geo) | JS | MIT | Feb 2025 | Terrain from Mapbox; README: a Mapbox token "must be provided" | 61 KB. No: needs a Mapbox key |
| [geo-three](https://github.com/tentone/geo-three) | TS | MIT | Apr 2026 | Raster map tiles and height on planes; providers need API keys | 15 KB. Imagery only, no drivable roads |
| [Streets GL](https://github.com/StrandedKitty/streets-gl) | TS | MIT | Aug 2025 | Beautiful OSM 3D renderer; recommends "a modern discrete GPU" | Reference only |
| [@mapbox/vector-tile](https://github.com/mapbox/vector-tile-js) + [pbf](https://github.com/mapbox/pbf) | JS | BSD-3-Clause | Active | Decodes MVT | About 5–7 KB together. Only if runtime vector tiles are chosen |
| [pmtiles](https://github.com/protomaps/PMTiles) (JS), [pmtiles](https://crates.io/crates/pmtiles) (Rust) | JS / **Rust** | BSD-3 / MIT or Apache-2.0 | Active | Range-read archives | 8 KB JS. See the GitHub Pages caveat in §2 |
| [osmpbf](https://crates.io/crates/osmpbf), [geo](https://crates.io/crates/geo), [earcutr](https://crates.io/crates/earcutr) | **Rust** | MIT or Apache-2.0, ISC | Active | Reading PBF, geometry, triangulation | **Core of a native bake tool** |
| [osmium-tool](https://github.com/osmcode/osmium-tool) | C++ | GPL-3.0 | Active | `extract` by bounding box | Optional CLI at build time |

## 6. Driving physics on that geometry

### Where the simulation runs

- **Not in the audio thread.** It needs a steady 60–240 Hz, and a slow physics step there would glitch the sound.
- **Not split across threads.** The worklet only reports about 45 times a second, so pairing an engine in the worklet
  with a car on the page would wrap a stiff clutch loop around 20–40 ms of lag.
- **No shared memory.** `SharedArrayBuffer` needs cross-origin isolation through COOP and COEP headers
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer)).
  GitHub Pages does not let sites set response headers
  ([community request #13309](https://github.com/orgs/community/discussions/13309); there is no official statement, so
  this is **unverified** as policy). Cloudflare in front of the site might be able to add them, if the owner controls
  that zone (**unverified**).
- **Recommended.** The page's own instance of the crate runs engine, clutch, gearbox, wheels and chassis together,
  in fixed sub-steps from the render loop. One car costs well under a millisecond (estimate). The worklet gets a new
  "follow" mode that is sent rpm, load, gear and boost each frame and interpolates them across its blocks.
  - This is the one real refactor, and it may change how the overrun and idle sound. Test it against today's renders.
  - A cargo feature can keep the worklet binary at about 87 KB while the page binary carries the driving code.

### Physics options

| | Custom raycast car in `p60` (Rust) | Rapier, compiled into a separate Rust WASM | Rapier from npm (`@dimforge/rapier3d`) | `@react-three/rapier` |
| --- | --- | --- | --- | --- |
| **Size** | Tens of KB of WASM (estimate) | **Unverified.** rapier3d can drop `std` and its profiler is optional ([features](https://github.com/dimforge/rapier/blob/master/crates/rapier3d/Cargo.toml)); needs a build to measure | 1,169 KB gzip WASM plus about 34 KB JS glue (measured, 0.21.0) | 15 KB plus `rapier3d-compat` 0.19.2, which inlines the WASM as base64 inside JS. The 0.21.0 compat build is 1.65 MB gzip of `.js`, which would count against the JS budget (measured) |
| **Vehicle** | Your own: wheels with real spin and slip | `DynamicRayCastVehicleController`: "ported and modified from Bullet's `btRaycastVehicle`" ([source](https://github.com/dimforge/rapier/blob/master/src/control/ray_cast_vehicle_controller.rs)); the chassis is one rigid body and the wheels are only ray-casts ([guide](https://rapier.rs/docs/user_guides/javascript/vehicle_controller/)) | Same controller (`world.createVehicleController`, [example](https://github.com/dimforge/rapier/blob/master/website/docs-examples/3d/javascript/src/snippets/vehicle_controller.ts)) | Same, through React |
| **Wheelspin** | Yes | No. Wheel rotation is computed from the chassis' velocity at the contact (`delta_rotation = proj2 * dt / radius`), and `engine_force` is a force, not a torque | No | No |
| **Collisions** | You write them: box against building footprints and walls | Robust: heightfield, triangle mesh, convex shapes, CCD ([colliders](https://github.com/dimforge/rapier/blob/master/website/docs/user_guides/templates/colliders.mdx)) | Same | Same |
| **Maintenance** | Yours | Rust 0.36.1, Oct 2026, Apache-2.0 ([crates.io](https://crates.io/crates/rapier3d)); an f64 build exists (`rapier3d-f64`) | The JS bindings moved into the main repository; `rapier.js` is archived ([README](https://github.com/dimforge/rapier.js)) | MIT, active ([repo](https://github.com/pmndrs/react-three-rapier)) |

The tuning knobs Rapier's wheels expose are suspension stiffness, compression and relaxation damping, `friction_slip`
and `side_friction_stiffness` ([`Wheel` docs](https://docs.rs/rapier3d/latest/rapier3d/control/struct.Wheel.html)).

A good middle path if collisions get hard is to use Rapier only for the chassis body and collisions, and to keep your
own wheel and tyre forces, applied through Rapier's ray queries.

### Coupling the engine to the wheels

Today `Drivetrain::step` drives one wheel inertia that includes the whole car. For driving it changes as follows:
- **Wheels.** Give the rear axle its own small inertia. The existing `+ 3.0` kg·m² term is the wheels and driveline.
- **Each sub-step:**
  1. The torque through the clutch, times the overall ratio and the 0.9 efficiency, drives the wheels.
  2. The tyre turns wheel spin against ground speed into a force on the chassis, and the same force pushes back on the
     wheels.
  3. Rolling resistance and drag move onto the chassis.
- **Smaller time steps.** The wheels become much lighter (a few kg·m² against about 119 kg·m² today), so the clutch, wheel
  and tyre loop gets stiff. Run sub-steps of about 1 ms; for one car this is cheap.
- **Phase A shortcut.** Assume no longitudinal slip: wheel speed equals ground speed divided by the tyre radius. The
  current clutch code then works unchanged with the car's mass, which is exactly what Rapier's controller assumes too.

### Tyre model, at the right level for a browser demo

1. **Arcade.** Cap the sideways grip impulse at μ·N, as Bullet and Rapier do (`friction_slip` × suspension force).
   Stable and fun, but no slides you can steer.
2. **Recommended for phase B.** Linear slip with a friction circle: longitudinal force ∝ slip ratio, lateral force ∝
   slip angle, both clipped so they stay inside μ·N together. Blend to the no-slip model below a few m/s, because
   slip ratios divide by speed and blow up near a standstill. This gives power oversteer, the Most Wanted feel, from
   about ten parameters.
3. **Pacejka Magic Formula.** Realistic, but heavy to tune. Not worth it here.

### Colliders per tile, and streaming

- **Collision file per tile.** Each tile holds:
  - a small `u16` height grid, for example at 2–4 m;
  - road-deck triangles, for bridges and smoothed roads;
  - building footprints as 2D polygons with heights;
  - optional walls and barriers.
- **Wheel rays** test road triangles first, then the grid.
- **The chassis** collides with buildings as an oriented box against vertical prisms, which is a 2D problem plus a
  height check.
- **Streaming.** Keep the 3×3 tiles around the car loaded. At 300 km/h (83 m/s) a 256 m tile takes about 3 s to
  cross, so start fetching the next ring 500 m ahead (my arithmetic).
- **Rapier equivalent.** Insert and remove one heightfield and one triangle-mesh collider per tile.

## 7. Coordinates and scale

- **Avoid Web Mercator for physics.**
  - A z/x/y tile spans `C · cos(latitude) / 2^zoom` metres ([OSM wiki: Zoom levels](https://wiki.openstreetmap.org/wiki/Zoom_levels)),
    so Mercator metres are inflated by 1/cos(latitude): 1.41× at 45° and 2× at 60°.
  - Driving in raw Mercator units would make speeds and distances wrong by that factor.
- **Use a local tangent plane (ENU) per area.** Pick the area's centre as the origin, then convert each point by
  east = Δlon · cos(lat₀) · R and north = Δlat · R, or by an exact local projection.
  - Over ±1 km, the error from cos varying with latitude is about 1×10⁻⁴: roughly 0.1 m at the edges (my arithmetic).
  - Map ENU to three.js as x = east, y = up, z = −north.
- **Float32 is fine inside one area.**
  - Between 1,024 and 2,048 m from the origin, float32 steps are 2⁻¹³ m (0.12 mm). Between 16 and 33 km they are about
    2 mm.
  - In raw Mercator metres (up to 2×10⁷) they are 2 m: jitter you would see.
  - A baked area of ±1.5 km needs no floating origin.
- **Floating origin for streaming (phase C).** Keep world positions in f64 in Rust, and re-base the render and physics
  origin whenever the car moves more than about 1 km from it.
- **Tile size.** Use a local 256 m or 512 m grid in ENU metres rather than Mercator tiles: the bake picks the grid,
  and square metric tiles keep physics and level of detail simple. For scale, a z16 Mercator tile is 432 m at 45°.

## 8. Performance and budget

**JavaScript.**
- The drive mode's own code is a loader, input (keyboard, touch, gamepad), a HUD, and three.js glue: perhaps 10–20 KB
  gzip (estimate). That alone overflows the 1 KB of headroom.
- Change `check-bundle.ts` to two budgets:
  1. the entry chunk and what it imports statically: today's garage, 450 KB;
  2. a separate budget for the lazy drive chunk, for example 60 KB.
- Put geometry decoding and physics in WASM, which the budget doesn't count but visitors still download.

**Measured package sizes** (gzip -9 of npm files, 27 Nov 2026):

| Package | Version | JS | WASM |
| --- | --- | --- | --- |
| maplibre-gl | 6.20.0 | 302 KB, plus a 159 KB worker | |
| deck.gl (full bundle) | 9.4.2 | 580 KB | |
| @dimforge/rapier3d | 0.21.0 | about 34 KB glue, plus class wrappers | 1,169 KB |
| @dimforge/rapier3d-compat | 0.21.0 | 1,653 KB (WASM inlined) | |
| @react-three/rapier | 2.2.0 | 15 KB, plus rapier3d-compat 0.19.2 | |
| osm2streets-js | 0.1.4 | 5 KB | 704 KB |
| three-geo | 1.4.5 | 61 KB | |
| geo-three | 0.1.15 | 15 KB | |
| pmtiles | 4.5.0 | 8 KB | |
| @mapbox/vector-tile and pbf | 3.0.0, 5.2.1 | about 2 KB plus 3–5 KB | |

**Draw calls.**
- **Merge by material.** Merge each tile's geometry by material: road, markings, kerb and pavement, building walls,
  roofs and terrain. That is about 6 draw calls per tile, or under 60 for 3×3 tiles.
- **BatchedMesh and InstancedMesh.** three.js' `BatchedMesh` renders "a large number of objects with the same material
  but with different geometries" in fewer draw calls
  ([r186 source](https://github.com/mrdoob/three.js/blob/r186/src/objects/BatchedMesh.js)). Use it if buildings need
  separate colours or culling. Use `InstancedMesh` for repeated props such as lamps or trees.

**Level of detail and phones.**
- Far tiles get coarse terrain and plain building boxes.
- Fog hides the edge of the loaded ring.
- The existing quality tiers (`state/quality.ts`) shorten the view distance and drop bloom and shadows on phones.
- Use the garage's procedural, tiling textures instead of unique ones.
- Real phone frame rates are **unverified** until a prototype runs on one.

**Downloads.** A Monaco-sized area should come to about the size of the car GLB (2.98 MB) or less, by the estimate in
§4.

## 9. Architecture options

| | 1. Bake areas at build time (**recommended**) | 2. Runtime vector tiles, geometry in WASM | 3. MapLibre with a three.js custom layer | 4. "Drive anywhere": Overpass and osm2streets in the browser |
| --- | --- | --- | --- | --- |
| **How** | Rust bake tool: PBF and DEM become GLB and collision tiles, deployed with the site | OpenFreeMap or a self-hosted PMTiles extract, decoded and built into meshes and colliders in a Worker | MapLibre draws the roads, buildings and terrain; the car renders in a custom layer; physics queries the rendered features | Query Overpass for the bounding box, run osm2streets-js, then mesh it |
| **For** | No runtime dependencies; fast load; every tag available; render and collision match; testable in CI | Many places; small JS | Quickest to "a car on a map"; terrain and labels for free | Any place |
| **Against** | Only the places you bake; a new build tool | No lanes or width; tile-seam clipping; depends on a no-SLA host; more browser code | +460 KB gzip; MapLibre owns the camera and GL context, which fights R3F and the post effects; looks like a map, not a game; still needs its own physics geometry | Overpass policy and reliability; +704 KB WASM; tens of seconds to load |
| **Rough effort** | A 10–15 days, B 10–15, C 15–25 | 15–25 days to match option 1's phase A | 10–15 days to a demo; a lot more to make it look right | 15–20 days, plus ongoing breakage |

Physics is a separate choice that works with any of these (§6): a custom car in the crate (recommended), or Rapier.

## 10. Recommendation and phased plan

**Option 1, with the custom car in Rust.**

### Phase A: one baked neighbourhood, drivable roads

**Data tool.** Write `garage/crates/osm-bake`, a native binary built with cargo:
1. Read a pinned `.osm.pbf` with `osmpbf`.
2. Clip it to the bounding box.
3. Project it to ENU.
4. Build road ribbons, simple intersection fills and pavements. Start with your own code; adopt osm2streets if the
   junctions look broken.
5. Write one GLB plus one collision `.bin`, then run them through the existing glTF-Transform meshopt step.

**Ground.** Flat ground for now. Elevation is optional, from one Terrarium tile.

**Car.**
- A `vehicle` module in `p60`: chassis rigid body, four suspension rays, an arcade grip cap.
- Longitudinal no-slip coupling through the existing clutch and gearbox.
- Steering, brake and handbrake.

**Sound.** The worklet's follow mode.

**Interface.**
- A "Drive" entry from the garage.
- Keyboard and touch controls.
- A chase camera.
- OSM attribution in the corner.
- A drive-mode JS budget.

**Tests.**
- Bake determinism: a golden hash of the output.
- Crate unit tests: a car on flat ground reaches the speeds the rolling road measures today, minus the tyre losses.
- The Playwright smoke test drives a lap.

**Spike (1 day).** Compile rapier3d into a test WASM and measure it, to settle §6.

### Phase B: buildings, terrain, bridges, better tyres

- **Bake.** Extrude buildings from `height` and `building:levels`. Add a Copernicus or Terrarium height grid, smoothed,
  with roads graded into it and bridge decks lifted.
- **Car.**
  - Box-against-footprint collisions with a bounce and scrape response.
  - The slip-based tyre model with a friction circle, for power oversteer.
  - Real wheel inertia on 1 ms sub-steps.
- **Extras (optional).** Speed-limit signs from `maxspeed`, and lane arrows from `oneway`.

### Phase C: streaming and more places

- 256 m or 512 m tiles with a 3×3 physics ring and a larger render ring; f64 world positions and re-basing.
- A second and third baked area, picked from a menu; total size kept well under GitHub Pages' 1 GB.
- Optional: tunnels with terrain holes.

## 11. Open questions for the owner

1. **Which place first?**
   - **Size.** Ideally 1.5–2 km across, with a fun loop of roads.
   - **Terrain.** Few tunnels and multi-level junctions for phase A.
   - **Data.** Well mapped (check `lanes` and `building:levels` coverage).
   - Hilly or flat?
2. **What do visitors do?** Free roam only, or a goal: time-trial checkpoints, or a Most Wanted–style pursuit?
3. **Real-world rules.** Should speed limits, one-ways or traffic lights matter, or show as information only? I
   suggest no AI traffic or pedestrians until phase C at the earliest.
4. **Feel.** Arcade (forgiving grip) or semi-sim (power oversteer and wheelspin)? This decides whether the custom tyre
   model is needed.
5. **Where it lives.** A route inside the garage (drive out of the roller door), or a separate page such as
   `/garage/drive/`?
6. **Budget.** May the JS check become two budgets (garage and drive), or should the 450 KB total be raised?
7. **Sound.** Is it acceptable to move engine dynamics out of the worklet, which may slightly change today's sound?
8. **Look.** The Most Wanted amber grade, or a neutral daytime look?
9. **Licensing.** Fine to label the baked data files ODbL and add the OSM and DEM credits to `CREDITS.md` and the drive
   view?
10. **Terrain source.** Copernicus at 30 m (a surface model, needing more smoothing in cities) or AWS Terrarium (mixed
    sources, credited per area)?

## 12. Risks and unknowns

- **Thin tags.** In Monaco, no drivable way had `width` and only 4% of buildings had `height`, so much of the world will
  be defaults and could look generic. Tagging elsewhere may be worse.
- **Junction geometry** is where OSM-to-3D projects struggle. osm2streets is the best open reference, but it is
  maintained less now (last commit Oct 2025, and `osm2lanes` is archived).
- **Bridges, tunnels and multi-level junctions** break the 2.5D assumptions; each needs special cases.
- **Surface-model terrain** puts bumps under city roads unless it is filtered (§5).
- **Physics feel can eat time.** Edge cases include wall scrapes, kerb strikes, rollovers and tunnelling through thin
  walls at speed. Keeping Rapier as a fallback limits this risk.
- **Sound refactor.** Moving engine stepping to the page could change the character of today's sound.
- **The JS budget is full.** Even a small drive chunk needs the budget changed.
- **ODbL interpretation.** The Produced Work and Trivial Transformation guidelines are interpretations, the latter only
  a proposal, and none addresses 3D game assets directly. Publishing the bake method covers either reading.
- **GitHub Pages compresses range responses** when gzip is accepted. This only matters if PMTiles or range reads are
  adopted.
- **Third-party services fail.** Overpass was at capacity during this research, and OpenFreeMap has no SLA. Option 1
  avoids both at runtime.
- **Phones.** GPU memory for GLB decoding, touch steering, and the thermal throttling of a continuous 3D scene are
  untested.

**Could not verify:**
- the size of Rapier compiled inside the owner's crate, and whether it builds without wasm-bindgen imports;
- whether current Firefox still sends gzip with `Range`;
- sizes after tree-shaking;
- how Stadia's key works from a static site;
- whether the owner's Cloudflare zone could add COOP and COEP headers;
- that GitHub officially offers no custom headers (only a community thread);
- the triangle and MB estimates for a baked area;
- frame rates on phones.

## Sources

**Repository**
- [`garage/crates/p60/src/lib.rs`](../../garage/crates/p60/src/lib.rs),
  [`drivetrain.rs`](../../garage/crates/p60/src/drivetrain.rs),
  [`public/wasm/p60-worklet.js`](../../garage/public/wasm/p60-worklet.js),
  [`tools/check-bundle.ts`](../../garage/tools/check-bundle.ts)
- [Phase 1 design](../superpowers/specs/2026-10-10-nfs-garage-design.md),
  [drivetrain design](../superpowers/specs/2026-10-26-drivetrain-design.md)

**Policies and licences**
- OSMF: [tile usage policy](https://operations.osmfoundation.org/policies/tiles/),
  [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/),
  [attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines),
  [Produced Work](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline),
  [Trivial Transformations](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Trivial_Transformations_-_Guideline),
  [Horizontal Map Layers](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Horizontal_Map_Layers_-_Guideline),
  [Substantial](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Substantial_-_Guideline)
- [OpenStreetMap copyright](https://www.openstreetmap.org/copyright);
  [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)
- Overpass: [OSM wiki](https://wiki.openstreetmap.org/wiki/Overpass_API),
  [Overpass documentation](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)
- [Geofabrik downloads](https://download.geofabrik.de/) and
  [Monaco extract](https://download.geofabrik.de/europe/monaco-latest.osm.pbf);
  [BBBike extract](https://extract.bbbike.org/extract.html)
- Protomaps: [PMTiles docs](https://docs.protomaps.com/pmtiles/),
  [basemap downloads](https://docs.protomaps.com/basemaps/downloads),
  [PMTiles #584](https://github.com/protomaps/PMTiles/issues/584),
  [PMTiles JS reader](https://github.com/protomaps/PMTiles/blob/main/js/src/index.ts)
- OpenFreeMap: [openfreemap.org](https://openfreemap.org/), [TileJSON](https://tiles.openfreemap.org/planet);
  [OpenMapTiles schema](https://openmaptiles.org/schema/)
- [MapTiler pricing](https://www.maptiler.com/cloud/pricing/); [Stadia Maps pricing](https://stadiamaps.com/pricing/)
- Overture: [attribution](https://docs.overturemaps.org/attribution/),
  [transportation](https://docs.overturemaps.org/guides/transportation/),
  [segment schema](https://docs.overturemaps.org/schema/reference/transportation/segment/),
  [buildings](https://docs.overturemaps.org/guides/buildings/)
- AWS Terrain Tiles: [registry](https://registry.opendata.aws/terrain-tiles/),
  [formats](https://github.com/tilezen/joerd/blob/master/docs/formats.md),
  [attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md),
  [data sources](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md)
- Copernicus DEM: [AWS registry](https://registry.opendata.aws/copernicus-dem/),
  [licence PDF](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf),
  [description](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)
- GitHub Pages: [limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
  [COOP/COEP request #13309](https://github.com/orgs/community/discussions/13309)
- Web platform: [Fetch Standard](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch),
  [MDN SharedArrayBuffer](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer)

**OSM tagging (wiki)**
- [Key:layer](https://wiki.openstreetmap.org/wiki/Key:layer), [Key:width](https://wiki.openstreetmap.org/wiki/Key:width),
  [Key:lanes](https://wiki.openstreetmap.org/wiki/Key:lanes), [Key:oneway](https://wiki.openstreetmap.org/wiki/Key:oneway),
  [Key:maxspeed](https://wiki.openstreetmap.org/wiki/Key:maxspeed)
- [Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings),
  [Key:building:levels](https://wiki.openstreetmap.org/wiki/Key:building:levels),
  [Zoom levels](https://wiki.openstreetmap.org/wiki/Zoom_levels)

**Libraries and tools**
- osm2streets: [repository](https://github.com/a-b-street/osm2streets),
  [osm2lanes widths](https://github.com/a-b-street/osm2streets/blob/main/osm2lanes/src/lib.rs),
  [road.rs](https://github.com/a-b-street/osm2streets/blob/main/osm2streets/src/road.rs),
  [osm2streets-js](https://github.com/a-b-street/osm2streets/blob/main/osm2streets-js/src/lib.rs)
- OSM2World: [repository](https://github.com/tordanik/OSM2World),
  [default style](https://github.com/tordanik/OSM2World-default-style)
- [BlenderGIS](https://github.com/domlysz/BlenderGIS), [osmium-tool](https://github.com/osmcode/osmium-tool)
- MapLibre: [GL JS](https://github.com/maplibre/maplibre-gl-js),
  [three.js example](https://github.com/maplibre/maplibre-gl-js/blob/main/test/examples/add-3d-tiles-3d-objects-and-models-using-threejs.html)
- [threebox](https://github.com/jscastro76/threebox), [deck.gl](https://github.com/visgl/deck.gl),
  [OSM Buildings](https://github.com/OSMBuildings/OSMBuildings), [three-geo](https://github.com/w3reality/three-geo),
  [geo-three](https://github.com/tentone/geo-three), [Streets GL](https://github.com/StrandedKitty/streets-gl)
- [vector-tile-js](https://github.com/mapbox/vector-tile-js), [pbf](https://github.com/mapbox/pbf)
- Rust crates: [osmpbf](https://crates.io/crates/osmpbf), [geo](https://crates.io/crates/geo),
  [earcutr](https://crates.io/crates/earcutr), [pmtiles](https://crates.io/crates/pmtiles)
- Rapier:
  - [vehicle controller source](https://github.com/dimforge/rapier/blob/master/src/control/ray_cast_vehicle_controller.rs),
    [vehicle guide](https://rapier.rs/docs/user_guides/javascript/vehicle_controller/),
    [JS example](https://github.com/dimforge/rapier/blob/master/website/docs-examples/3d/javascript/src/snippets/vehicle_controller.ts)
  - [collider guide](https://github.com/dimforge/rapier/blob/master/website/docs/user_guides/templates/colliders.mdx),
    [rapier3d features](https://github.com/dimforge/rapier/blob/master/crates/rapier3d/Cargo.toml),
    [`Wheel` docs](https://docs.rs/rapier3d/latest/rapier3d/control/struct.Wheel.html)
  - [crates.io](https://crates.io/crates/rapier3d), [rapier.js (archived)](https://github.com/dimforge/rapier.js),
    [react-three-rapier](https://github.com/pmndrs/react-three-rapier)
- [three.js BatchedMesh (r186)](https://github.com/mrdoob/three.js/blob/r186/src/objects/BatchedMesh.js)
