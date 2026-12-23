# Spritez

A small 3D game maker for Windows, built for one person who is new to game development. They ask Claude for
features; keep the editor simple, explain changes in plain words, and prefer sensible defaults over options.

Plain JavaScript modules, no framework. Electron + three.js + Rapier (physics) + Monaco (code) + xterm/node-pty (terminal).

- `npm start`: run it. It rebuilds `dist/` by itself when `engine/` or `editor/` changed. Close and reopen the app to see changes to `app/` or `editor/`.
- `npm test`: checks moving platforms (`test/ride.mjs`, physics only), then drives the real app in throwaway folders (under 30 seconds, windows will flash up). `node test/smoke.mjs play` runs matching parts, `REPEAT=5` repeats them. Screenshots land in `test/shots/`; look at them after UI changes.

## Layout

- `engine/` runs in games, and `nodes.js`, `assets.js`, `schema.js` and `particles.js` also run in the editor's scene view, so both look the same.
  - `schema.js`: every setting an object can have, as data. It drives the inspector, defaults and engine. **Most new features start here.**
  - `nodes.js` scene JSON to three.js · `runtime.js` game loop, objects, script API · `physics.js` · `input.js` · `audio.js` · `ui.js`
  - `play.js` starts a game in the editor, `exported.js` starts an exported one
  - `spritez.d.ts` describes the script API for autocomplete
- `editor/` is the interface. `store.js` holds the open scene (undo, autosave, reloading when files change on disk). Change scenes only through `edit()`/`editObject()`.
- `app/` is the Electron side: files, terminals, checkpoints (git), export. The editor reaches it only through `preload.cjs`.
- `templates/`: starter games. `_all/` is copied into each new game. `_guide.md` becomes `.spritez/GUIDE.md` in every game each time it opens.

## Rules

- When the script API or scene format changes, update `spritez.d.ts` **and** `templates/_guide.md`, or Claude and autocomplete will be wrong inside games.
- Never break existing games: give new settings a default that behaves like before.
- The game runs in an iframe on its own `game://` origin and process, with no access to files or terminals. Keep it that way: game code can be anything.
- New file operations must go through `inside()` in `app/projects.mjs`, which refuses paths outside the project.
- Add a check to `test/smoke.mjs` for new behaviour.
