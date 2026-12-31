# Vendored Night City scenes

These three scenes are copied from unmerged Night City work so the OSSC page can
show them now:

| Folder | Scene | PR | Branch |
| --- | --- | --- | --- |
| `beach-volleyball/` | Beach Volleyball | [#28](https://github.com/anistark/nightcity/pull/28) | `feat/beach-volleyball` |
| `badminton/` | Badminton | [#22](https://github.com/anistark/nightcity/pull/22) | `feat/badminton` |
| `turf-football/` | Turf Football | none yet | `feat/turf-football` |

Turf Football was copied from the local
`~/github/anistark/nightcity-turf-football` worktree, where it is still untracked.

- `nightcity.js` is the shared Night City Canvas runtime from `main`.
- `beach-volleyball/main.js`, `badminton/main.js` and `turf-football/main.js` are
  the scene scripts; `style.css` is each scene's stylesheet.
- The local `index.html` files are the Night City `embed.njk` layout: canvas
  only, `data-embed`, no overlay or fonts.
- The scene stills live in `images/ossc/`.
- Source: <https://github.com/anistark/nightcity>, MIT licensed. See `LICENSE`.

## When the scenes land

1. In `_data/ossc_scenes.yml`, for each vendored scene:
   - remove `local:`
   - set `scene: beach-volleyball` / `badminton` / `turf-football`
   - set `url:` to `https://anistark.github.io/nightcity/<scene>/`
   - remove `pr:` / `prUrl:` (or keep them as provenance)
2. Delete `ossc/scenes/beach-volleyball/`, `ossc/scenes/badminton/`,
   `ossc/scenes/turf-football/` and the local scene stills if you switch to
   Night City's own cards.
3. Remove the `/ossc/scenes/` skip in `test_site.rb`.
4. Delete this folder and `ossc/scenes/nightcity.js` if no local scenes remain.

The page will then use Night City's `embed.js` again, and the vendored code can
be removed without touching the OSSC layout.
