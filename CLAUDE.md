# Spritez

A small 3D game maker for Windows, built for one person who is new to game development. They ask Claude for
features; keep the editor simple, explain changes in plain words, and prefer sensible defaults over options.

Plain JavaScript modules, no framework. Electron + three.js + Rapier (physics) + Monaco (code) + xterm/node-pty (terminal).

- `npm start`: run it. It rebuilds `dist/` by itself when `engine/` or `editor/` changed. Close every Spritez window and start it again to see changes to `app/` or `editor/`.
- `npm test`: checks moving platforms (`test/ride.mjs`, physics only), then drives the real app in throwaway folders (under 30 seconds, windows will flash up). `node test/smoke.mjs play` runs matching parts, `REPEAT=5` repeats them. Screenshots land in `test/shots/`; look at them after UI changes.

## Layout

- `engine/` runs in games, and everything that draws (`nodes.js`, `assets.js`, `schema.js`, `particles.js`, `shapes.js`, the outdoors and the light below) also runs in the editor's scene view, so both look the same.
  - `schema.js`: every setting an object can have, as data. It drives the inspector, defaults and engine. **Most new features start here.**
  - `nodes.js` scene JSON to three.js · `runtime.js` game loop, objects, script API · `physics.js` · `input.js` · `audio.js` · `ui.js`
  - `shapes.js` rounded edges and pictures with a real size · `lamps.js` lights that come and go · `marks.js` burns and splats on walls · `limbs.js` a movement on some limbs only, and bones that scripts bend
  - Outdoors: `ground.js` hilly ground, land shapes, painting, water · `plants.js` grass and crowds of models, wind, the parts of a model file (Far, Solid, Shade) ·
    `outdoors.js` keeps them together, for the game and the editor: it plants, leaves out what is far away, and draws the still picture of far shadows ·
    `detail.js` fine detail on big models. `runtime.js` and `editor/viewport.js` both only talk to `Outdoors`.
  - "Realistic light" (scene setting `realistic`, off by default): `bounce.js` sends rays through the level on the graphics card and keeps the light in a grid of
    points (up to 1.5 million, half a metre apart in a normal level; points inside walls, rocks or the ground have no say) · `shading.js` lets every material read that grid · `effects.js` corner shade, glare, brightness, smooth edges, and less of it on slow computers ·
    `batch.js` draws still things that look alike in one go. `editor/light.js` runs the same four in the scene view, a little per frame after each edit.
  - Day and night (scene setting `dayNight`, off by default): `daylight.js` knows where the sun and the moon are and the colors of every hour. Working out the bounced light again for every
    hour would take far too long, so its grid holds parts (sky above, horizon, lamps, the sun at seven places) that are mixed for the hour, because light simply adds up · `sky.js` draws sky, clouds, stars and moon.
  - `rooms.js` (part `room`): the insides of houses, in the same scene but far away. Each is lit by itself and only drawn while the camera is in it. `rooms.only(place, draw)` is the way to draw one place.
  - Every kind of material costs a moment the first time it is drawn. `rehearse()` in `runtime.js` draws one of everything behind the loading screen;
    make sure new materials and effects are part of that, or the game stutters at the first shot. three.js throws a self-written shader away together
    with the last material that uses it, so `particles.js` keeps its materials for the next emitter.
  - `play.js` starts a game in the editor, `exported.js` starts an exported one
  - `spritez.d.ts` describes the script API for autocomplete
- `editor/` is the interface. `store.js` holds the open scene (undo, autosave, reloading when files change on disk). Change scenes only through `edit()`/`editObject()`.
- `app/` is the Electron side: files, terminals, checkpoints (git), export. The editor reaches it only through `preload.cjs`.
  - One window holds one game until it is closed; another game gets another window. The list of games only covers the game, so terminals keep running.
    `main.mjs` keeps a "desk" per window (its game, file watcher, ...). Code that works for a window runs inside `at(desk, ...)` and finds it with `here()` and `project()`: never keep
    the open game in a global. All games share the address `game://project` (so their saves stay put), and a request header says which window is asking.
  - `exporter.mjs` packs a game into one HTML file. `publisher.mjs` tries that file out unseen, takes a picture, and makes a GitHub release of it. The app Spritezer (its own repo) looks for
    public repos with the topic `spritez-game`, and in their latest release for a `.html` file and a `cover.*`: change these only together. A topic like `category-puzzle` is the category it shows.
    It only lists the games of one account (`LISTED` in `publisher.mjs`). Anybody else who publishes gets a link to their own release page instead.
    `publish` in a game's `project.json` names another repo for the releases, for games whose source is private.
- `templates/`: starter games. `_all/` is copied into each new game. `_guide.md` becomes `.spritez/GUIDE.md` in every game each time it opens, with `{{SPRITEZ}}` replaced by this folder.
  It tells Claude inside a game that it may read and change Spritez too, so changes here can come from a game's conversation.

## Rules

- When the script API or scene format changes, update `spritez.d.ts` **and** `templates/_guide.md`, or Claude and autocomplete will be wrong inside games.
- Never break existing games: give new settings a default that behaves like before.
- The game runs in an iframe on its own `game://` origin and process, with no access to files or terminals. Keep it that way: game code can be anything.
- New file operations must go through `inside()` in `app/projects.mjs`, which refuses paths outside the project.
- Add a check to `test/smoke.mjs` for new behaviour.
