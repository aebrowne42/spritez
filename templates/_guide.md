# How Spritez games work

Spritez is a small 3D game maker. The person usually has it open while you work. **Files are the truth**:
when you save a scene, prefab or script, the editor picks it up at once. A running game has to be restarted.
This file is rewritten by the editor every time the project opens, so do not edit it.

You cannot press Play yourself. Ask the person to press Play (F5). Everything the game printed, including
errors, is then in `.spritez/last-run.log`. Read that when something is wrong. `.spritez/spritez.d.ts` lists the full script API.

## Spritez itself

The source of Spritez (engine and editor) is on this computer, in `{{SPRITEZ}}`. You may read and change it without being told to.

- **Look there** when this guide does not answer something, or when the engine does not do what you expect. Start with `{{SPRITEZ}}/CLAUDE.md`: it says
  where everything is, and its rules count for every change you make there.
- **Change it** when the game needs something Spritez cannot do, or when the mistake is in Spritez and not in the game. What only this game needs belongs in its own scripts.
  All games of this person use the same Spritez, so nothing may work differently for the others. Say in plain words what you changed in Spritez.
- `.spritez/GUIDE.md` and `.spritez/spritez.d.ts` are copies. The originals are `templates/_guide.md` and `engine/spritez.d.ts` over there.
- A change to Spritez shows after closing every Spritez window and starting it again. That also ends the terminals in it, and you with them if you run in one: finish first, then ask the
  person to do it. `claude --continue` in a terminal of the game picks the conversation up again.

## Files

- `project.json`: `name`, `startScene`, and only if the source is private `publish`, see "Sharing the game" below
- `scenes/*.scene.json`: levels
- `prefabs/*.prefab.json`: reusable objects to spawn; same format as a scene, first object is the root
- `scripts/*.js`: behaviour
- `assets/`: models (`.glb` only), pictures (png, jpg, webp, svg), sounds (mp3, wav, ogg), fonts (woff2, ttf; `assets/Cinzel.woff2` is `font-family: Cinzel` in `ui.html`)

Paths are always relative to the project folder with forward slashes: `"assets/tree.glb"`.

## Scene format

```json
{
  "settings": { "skyTop": "#3f86c9", "gravity": 20 },
  "objects": [
    {
      "id": "crate", "name": "Crate", "tags": ["solid"], "parent": "some-other-id",
      "position": [0, 0.5, 0], "rotation": [0, 45, 0], "scale": [1, 1, 1], "visible": true,
      "mesh": { "shape": "box", "color": "#c98a4b" },
      "body": { "type": "dynamic", "mass": 2 },
      "scripts": [{ "file": "scripts/spinner.js", "props": { "speed": 3 } }]
    }
  ]
}
```

- `id` must be unique in the file. Everything except `id` is optional. Leave out values that equal the default.
- 1 unit is about 1 metre. Y is up. Rotation is in degrees. **Forward is -Z.**
- Children move with their parent; their position is relative to it.
- Shapes are 1 unit in size before `scale` (a capsule is 1 wide and 2 tall) and centred on their position,
  so a box resting on the ground at y=0 has y=0.5.

### Parts an object can have (defaults in brackets)

- **mesh**: `shape` [box] box, sphere, capsule, cylinder, cone, plane (flat floor facing up), ramp (high end at -Z), torus,
  sprite (picture that always faces the camera), text, model. `color` [#ffffff], `texture`, `tile` [0] (how many metres one picture covers; 0 stretches it
  over each side), `repeat` [1] (only without `tile`), `bevel` [0] (rounded edges in metres, for box and cylinder), `roughness` [0.8], `metalness` [0],
  `glow` [0], `opacity` [1], `castShadow` [true], `receiveShadow` [true], `held` [false] (in the player's hands: drawn in front of everything), `whole` [false] (does not open up for `seeThrough`; for thin things such as a lamp post).
  For text: `text`. For model: `model`, `animation`, `part` (one named thing out of a file that holds several), `detail` (a surface picture laid thinly over a big
  model, so it stays sharp up close) with `detailTile` [1.5], `wind` [0] (1 lets a tree move), `show` (for a model with exchangeable parts, such as many kinds of hair and clothes:
  the names of the parts to show, "Body, Hair short, Coat"; empty shows everything), `colors` (other colours for its materials: "Hair #5a3a28, Coat #3f9a94").
- **body** (physics): `type` [static]: static (floors, walls), dynamic (falls, gets pushed), kinematic (moved by a script: platforms, doors),
  character (walks and jumps). `shape` [auto] auto, box, sphere, capsule, mesh. `trigger` [false] (things pass through, scripts get onTrigger),
  `mass` [1], `friction` [0.6], `bounce` [0], `lockRotation` [false], `gravityScale` [1]. Character: `wide` and `tall` in metres [0: measured]; give a person
  made from a model 0.7 and 1.75, because models are measured with their arms stretched out.
  Children without their own body are only decoration.
- **light**: `type` [point] sun, point, spot. `color`, `intensity` [1], `range` [12], `angle` [40], `shadows` [false]. Sun and spot shine toward forward (-Z),
  so a sun needs a rotation such as [-50, 35, 0]. Use one sun, and shadows on few lights.
- **camera**: `active` [true], `fov` [60], `far` [500]
- **room**: the inside of a house as a place of its own, see "Day and night, and rooms" below
- **particles**: `playing` [true], `rate` [20], `life` [1.2], `speed` [2], `spread` [25], `size` [0.25], `endSize` [0], `gravity` [0], `color`, `endColor`, `opacity` [0.9], `glow` [true],
  `picture`, `frames` [1] (8 = the picture holds a film of 8 x 8 images), `area` [0] (start this far around), `drag` [0] (air resistance), `stretch` [0] (streaks, 0.03 for sparks), `brightness` [1]
- **ground**, **land**, **plants**, **water**: see "Outdoors" below
- **sound**: `file`, `autoplay` [true], `loop` [true], `volume` [0.7], `range` [0 = heard everywhere]
- **scripts**: list of `{ "file", "props" }`

Scene `settings`: `skyTop`, `skyHorizon`, `skyGround`, `skyPicture` (360 degree picture), `skyTurn` [0], `ambient` [1], `realistic` [false], `exposure` [1], `bloom` [0.35],
`haze` [0] (0.3 lets far things fade into the sky; needs `realistic`), `wind` [1], `windFrom` [0], `fog` [false], `fogColor`, `fogNear`, `fogFar`, `gravity` [20],
`seeThrough` (name of an object, for games seen from above or from behind: walls and roofs in front of it open up around it, and what comes right in front of the camera fades), `seeThroughSize` [2.4],
`dayNight` [false] and what belongs to it (below).

### Making a game look lifelike

- `"realistic": true` in the settings (the switch "Realistic light"): light bounces off walls, glowing things light up what is around them, corners get soft
  shade, bright things glare. The scene view shows it too. It works out how light travels when a level starts, so things that move are lit but do not bounce light.
- Lamps are shapes with `glow` (about 10 to 30). They need no `light` part. Use one sun with `shadows`, and leave `ambient` at 1.
- Surfaces: put extra pictures next to `wall.webp` and they are used by themselves: `wall-normal` (bumps), `wall-orm` (shade, roughness and metalness in
  one), or separately `wall-ao`, `wall-rough`, `wall-metal`, and `wall-glow`. Give every wall and floor the same kind of `tile`, and `bevel` around 0.03.
- Particles with a `picture` such as smoke.webp can have smoke-glow.webp next to it: the part that shines.
- Free pictures, skies and models without conditions (CC0): ambientcg.com and polyhaven.com. Keep the whole `assets` folder under about 40 MB, or exports get slow.

### Outdoors

Hills, woods and streams are made of four kinds of objects (in the editor: New object, Outdoors). They work best with `realistic`.

- **ground**: one object. Its `scale` is the size, such as [120, 1, 120], and its height is where the land lies. Needs a `body` to stand on. `texture`, `tile` [3], `steepTexture` (steep
  sides, such as rock; from `steepFrom` [34] degrees), `paint1` to `paint3` (more pictures to paint with, each with `paintTile1`...), `bumps` [0.5] and `bumpSize` [18] (gentle hills
  everywhere), `detail` [1] (metres between two points), `seed`.
- **land**: changes the ground under it; `position` and `scale` say where, later ones go over earlier ones. `kind` [hill] hill (`height`, below 0 digs), flat (a level place at the height of
  the object, for a building), valley (everything outside goes up), paint (only another picture), or path: a line through its child objects, `width` [3] wide; with
  `"follow": "points"` the ground moves to the height of those children, for the bed of a stream. All of them: `edge` [5] (soft edge), `crags` [0] (rocky), `paint` [0] (1, 2 or 3),
  `clear` [false] (nothing grows here).
- **plants**: fills its area. `kind` [grass] or model (with `model` and `part`; "birch" takes every part whose name starts with that). `amount` [1200] on every 100 square metres (trees 1 to 5),
  `size`, `vary` [0.3], `patchy` [0], `only` / `avoid` (a paint number), `room` [0] (metres to keep from solid things), `round`, `solid` [false] (trunks you bump into), `see` [45] (how far it is
  shown, 0 always), `simple` [30] (from here the simpler version), `wind` [1], `seed`. Plants stay out of water, solid things and `clear` land by themselves.
- **water**: a flat sheet at the height of the object, wherever the ground is lower. `color`, `shallow`, `clear` [0.9] (metres you can see down), `waves`, `flow`.
- Names inside a model file that mean something: a child called "Far ..." is shown from far away, "Solid ..." is its simple shape for physics (with `"shape": "mesh"` several of them, with gaps),
  "Shade ..." is used for working out the light, "Lightbox ..." is a box that gives light, as bright as its material glows, such as the windows of a house.
- In scripts: `scene.groundAt(x, z)` is the height of the ground, `scene.waterAt(x, z)` how deep the water is. To put an object on the ground in a scene file, its height has to be
  written there: the ground can go up and down by itself (`bumps`), so ask the person to look, or let a script place it.
- Good light follows what is built, lamps, and places that have a tag. A corner of a landscape that stays dark: put a tagged object there, such as a starting place.

### Day and night, and rooms

- `"dayNight": true` in the settings: the sun rises and sets, with moon, stars and clouds, and the light goes with it. Needs one `light` of type sun (its direction and colour are then
  worked out; its `intensity` counts). Also `hour` [10] (0 to 24, when the scene starts), `dayLength` [0] (minutes; 0 stands still), `sunrise` [6], `sunset` [20], `sunHigh` [58] (degrees at noon),
  `clouds` [0.4]. `skyTop` and `skyHorizon` are the colours at midday. Best with `realistic`. The scene view shows the hour that is set.
- `glowAt` [always] on a mesh with `glow`, or on a light: night is for street lamps, day (meshes only) for a window seen from inside. In a model file, a material whose name starts with
  "Night" glows only at night and one starting with "Day" only by day, such as the windows of a house.
- **room**: put this part on an object and hang the inside of a house on it, far away from everything else, such as 200 metres up. It is lit by itself and only drawn while the camera is in it
  or `near` [15] metres to it; outside is not drawn then. `bright` [1] is how much daylight comes in (2 or 3 is friendlier), `around` [#1b1820] the colour around it. A script brings the player there:
  change the player's `position`. Walls that only face inward let the camera look in from outside.
- In scripts: `scene.hour` (read it, or set it to jump), `scene.dayLength`, `scene.daylight` (1 by day, 0 at night), `scene.room` (the room the camera is in, or null).

## Scripts

```js
import { Script, input, scene, ui, audio, time, save, random, pick, clamp, lerp, vec } from 'spritez';

export default class Player extends Script {
  static props = { speed: 6, jumpPower: 9 };   // plain values only; shown as settings in the editor, read as this.speed

  start() {}                 // once, when the object appears
  update(dt) {               // every frame; multiply movement by dt
    this.object.walk(input.x * this.speed, -input.y * this.speed);
    if (input.pressed('space') && this.object.grounded) this.object.jump(this.jumpPower);
  }
  lateUpdate(dt) {}          // after movement, physics and animations; use it for cameras, or to turn a head
  onCollide(other) {}        // touched something solid        (onCollideEnd)
  onTrigger(other) {}        // entered or was entered by a trigger (onTriggerEnd)
  onClick() {}               // clicked with the mouse
  onDestroy() {}
}
```

- `this.object`: `position`, `rotation` (degrees), `scale`, `worldPosition`, `forward`, `right`, `name`, `tags`, `hasTag(t)`, `visible`, `color`, `text`,
  `parent`, `children`, `distanceTo(o)`, `lookAt(o or x,y,z)`, `getScript('fileName')`, `destroy()`, `burst(n)` (particles), `tint('#ffffff', 0.7)` (a colour laid over it, also over a model: a flash when it is hit; `tint('#ffffff', 0)` ends it), `play('Run', { loop })`, `mix({ Run: 0.7, Limp: 0.3 })`, `animations` and `part('Head')` (models),
  `node` (the three.js group).
- More for models: `play('Throw', { only: 'Spine', loop: false, again: true })` plays it on that bone and what hangs on it, while the legs go on running (`play(null, { only: 'Spine' })`
  stops it). `bend('Head', x, y, z)` turns a bone on top of the animation, in degrees, every frame in lateUpdate. `playTime('Run')` is its length in seconds.
  Bones whose name starts with "Swing" (a cape, a tail) swing by themselves; their +Z side points away from the body.
- Physics. Character: `walk(x, z)` every frame, `jump(speed)`, `grounded`, `velocity`, `passThrough = ['enemy']` (tags it walks straight through; twenty enemies or more in one crowd should pass through each other and push each other apart in their script, that is much faster). Anything: `solid = false` (nothing touches it any more, such as a fallen enemy). Dynamic: `push(x,y,z)`, `spin(x,y,z)`, `setVelocity(x,y,z)`, `velocity`, `stop()`. Kinematic: just change `position`.
- Timers: `this.after(seconds, fn)`, `this.every(seconds, fn)`; both return `{ stop() }`. Do not use setTimeout.
- `input`: `x`, `y` (-1 to 1, WASD, arrows or gamepad; y is forward), `held(...keys)`, `pressed(...)`, `released(...)`, `mouse.dx/dy/wheel/x/y`, `lockMouse()`.
  Keys: 'a', '1', 'space', 'shift', 'ctrl', 'enter', 'escape', 'left', 'mouse', 'mouse-right', 'mouse-middle', 'mouse-3' (side button), 'pad-a'. `justDown` holds the names of all that were pressed in
  this frame, for a menu where players choose their keys. What somebody writes into a text field (`<input>` in `ui.html`) does not reach the game, except for Enter and Escape.
- `scene`: `find(name)`, `findAll(tag)`, `spawn('PrefabName', x, y, z)`, `load('level 2')`, `restart()`, `raycast(from, direction, distance)`, `underMouse()`, `mouseOn(height)` (where the mouse points at flat ground), `onScreen(object)` (its place on the screen, in pixels), `camera`, `useCamera(object)`, `groundAt(x, z)`, `waterAt(x, z)`,
  `add({ name, parent, position, mesh, light, ... })` (an object without a prefab), `flash({ position, color, brightness, range, time })` (a light that fades out),
  `mark(hit, { picture, size, time, color, glow })` (a burn or splat where a raycast hit). For shots and explosions use `flash`: adding a `light` with `shadows` during the game stutters.
- `ui`: `text(id, text, { at, size, color })`, `button(id, label, fn, { at })`, `bar(id, 0to1, { at, color })`, `remove(id)`. `at` is one of the nine spots such as 'top-left', 'center', 'bottom', or 'screen' for all of it.
  `html(id, '<b>hi</b>', { at })` puts any web page piece there and returns its element (styles, pictures as `src="assets/logo.png"`; in a script that changes them later use `ui.url('assets/logo.png')`).
- `audio`: `play('assets/hit.wav', { volume, loop, pitch })` (returns `{ stop(), volume, playing }`), `prepare('assets/hit.wav', ...)` in start() so the first one is not late, `beep({ from, to, time, wave })` for sounds without files.
- `time.now`, `time.scale` (0.5 is slow motion; 0 stops everything, for a menu: `update(dt)` still runs then, with dt 0, so do not divide by it), `save.set(key, value)`, `save.get(key, fallback)`.
- Assigning `position` replaces nothing by reference: use `position.set(x, y, z)`, `position.copy(v)` or `position.x = ...`.
- `import * as THREE from 'three'` works for advanced effects. No other packages are available.
- A script that throws is switched off and the error is logged; the rest of the game keeps running.

## Sharing the game

The Publish button sends the exported game to GitHub, as a release that players can download. Normally it goes to the public repo the game is pushed to.

- A public repo also shows every file in `assets`. Some licences allow a model or sound in a finished game, but not passing on the file itself. Then the source has to be in a private repo.
- For that, push the game to a private repo, make a second, public one with nothing but a README, and write its name into `project.json`: `"publish": "owner/repo"`. Never push the source there.
- What a game saved on somebody's computer belongs to the repo it was published on. Going on with another one loses it, so keep the page and move the source.
