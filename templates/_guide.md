# How Spritez games work

Spritez is a small 3D game maker. The person usually has it open while you work. **Files are the truth**:
when you save a scene, prefab or script, the editor picks it up at once. A running game has to be restarted.
This file is rewritten by the editor every time the project opens, so do not edit it.

You cannot press Play yourself. Ask the person to press Play (F5). Everything the game printed, including
errors, is then in `.spritez/last-run.log`. Read that when something is wrong. `.spritez/spritez.d.ts` lists the full script API.

## Files

- `project.json`: `name`, `startScene`
- `scenes/*.scene.json`: levels
- `prefabs/*.prefab.json`: reusable objects to spawn; same format as a scene, first object is the root
- `scripts/*.js`: behaviour
- `assets/`: models (`.glb` only), pictures (png, jpg, webp, svg), sounds (mp3, wav, ogg)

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
  `glow` [0], `opacity` [1], `castShadow` [true], `receiveShadow` [true], `held` [false] (in the player's hands: drawn in front of everything).
  For text: `text`. For model: `model`, `animation`.
- **body** (physics): `type` [static]: static (floors, walls), dynamic (falls, gets pushed), kinematic (moved by a script: platforms, doors),
  character (walks and jumps). `shape` [auto] auto, box, sphere, capsule, mesh. `trigger` [false] (things pass through, scripts get onTrigger),
  `mass` [1], `friction` [0.6], `bounce` [0], `lockRotation` [false], `gravityScale` [1].
  Children without their own body are only decoration.
- **light**: `type` [point] sun, point, spot. `color`, `intensity` [1], `range` [12], `angle` [40], `shadows` [false]. Sun and spot shine toward forward (-Z),
  so a sun needs a rotation such as [-50, 35, 0]. Use one sun, and shadows on few lights.
- **camera**: `active` [true], `fov` [60], `far` [500]
- **particles**: `playing` [true], `rate` [20], `life` [1.2], `speed` [2], `spread` [25], `size` [0.25], `endSize` [0], `gravity` [0], `color`, `endColor`, `opacity` [0.9], `glow` [true],
  `picture`, `frames` [1] (8 = the picture holds a film of 8 x 8 images), `area` [0] (start this far around), `drag` [0] (air resistance), `stretch` [0] (streaks, 0.03 for sparks), `brightness` [1]
- **sound**: `file`, `autoplay` [true], `loop` [true], `volume` [0.7], `range` [0 = heard everywhere]
- **scripts**: list of `{ "file", "props" }`

Scene `settings`: `skyTop`, `skyHorizon`, `skyGround`, `skyPicture` (360 degree picture), `skyTurn` [0], `ambient` [1], `realistic` [false], `exposure` [1], `bloom` [0.35],
`fog` [false], `fogColor`, `fogNear`, `fogFar`, `gravity` [20].

### Making a game look lifelike

- `"realistic": true` in the settings (the switch "Realistic light"): light bounces off walls, glowing things light up what is around them, corners get soft
  shade, bright things glare. The scene view shows it too. It works out how light travels when a level starts, so things that move are lit but do not bounce light.
- Lamps are shapes with `glow` (about 10 to 30). They need no `light` part. Use one sun with `shadows`, and leave `ambient` at 1.
- Surfaces: put extra pictures next to `wall.webp` and they are used by themselves: `wall-normal` (bumps), `wall-orm` (shade, roughness and metalness in
  one), or separately `wall-ao`, `wall-rough`, `wall-metal`, and `wall-glow`. Give every wall and floor the same kind of `tile`, and `bevel` around 0.03.
- Particles with a `picture` such as smoke.webp can have smoke-glow.webp next to it: the part that shines.
- Free pictures, skies and models without conditions (CC0): ambientcg.com and polyhaven.com. Keep the whole `assets` folder under about 40 MB, or exports get slow.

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
  `parent`, `children`, `distanceTo(o)`, `lookAt(o or x,y,z)`, `getScript('fileName')`, `destroy()`, `burst(n)` (particles), `play('Run', { loop })`, `mix({ Run: 0.7, Limp: 0.3 })`, `animations` and `part('Head')` (models),
  `node` (the three.js group).
- Physics. Character: `walk(x, z)` every frame, `jump(speed)`, `grounded`, `velocity`. Dynamic: `push(x,y,z)`, `spin(x,y,z)`, `setVelocity(x,y,z)`, `velocity`. Kinematic: just change `position`.
- Timers: `this.after(seconds, fn)`, `this.every(seconds, fn)`; both return `{ stop() }`. Do not use setTimeout.
- `input`: `x`, `y` (-1 to 1, WASD, arrows or gamepad; y is forward), `held(...keys)`, `pressed(...)`, `released(...)`, `mouse.dx/dy/wheel/x/y`, `lockMouse()`.
  Keys: 'a', '1', 'space', 'shift', 'ctrl', 'enter', 'escape', 'left', 'mouse', 'mouse-right', 'pad-a'.
- `scene`: `find(name)`, `findAll(tag)`, `spawn('PrefabName', x, y, z)`, `load('level 2')`, `restart()`, `raycast(from, direction, distance)`, `underMouse()`, `camera`, `useCamera(object)`,
  `add({ name, parent, position, mesh, light, ... })` (an object without a prefab), `flash({ position, color, brightness, range, time })` (a light that fades out),
  `mark(hit, { picture, size, time, color, glow })` (a burn or splat where a raycast hit). For shots and explosions use `flash`: adding a `light` with `shadows` during the game stutters.
- `ui`: `text(id, text, { at, size, color })`, `button(id, label, fn, { at })`, `bar(id, 0to1, { at, color })`, `remove(id)`. `at` is one of the nine spots such as 'top-left', 'center', 'bottom', or 'screen' for all of it.
  `html(id, '<b>hi</b>', { at })` puts any web page piece there and returns its element (styles, pictures as `src="assets/logo.png"`).
- `audio`: `play('assets/hit.wav', { volume, loop, pitch })`, `beep({ from, to, time, wave })` for sounds without files.
- `time.now`, `time.scale` (0.5 is slow motion), `save.set(key, value)`, `save.get(key, fallback)`.
- Assigning `position` replaces nothing by reference: use `position.set(x, y, z)`, `position.copy(v)` or `position.x = ...`.
- `import * as THREE from 'three'` works for advanced effects. No other packages are available.
- A script that throws is switched off and the error is logged; the rest of the game keeps running.
