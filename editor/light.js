// Shows "Realistic light" while you edit, made by the same code as in the game.
// After a change it waits until your hands are still for a moment, and then works the light out again, a little per frame.
import * as THREE from 'three';
import { Batches } from '../engine/batch.js';
import { Bounce, canMove } from '../engine/bounce.js';
import { DayBounce, Daylight } from '../engine/daylight.js';
import { Effects } from '../engine/effects.js';
import { isShown } from '../engine/nodes.js';
import { Rooms } from '../engine/rooms.js';

export class LiveLight {
  /** `objects()` gives what is in the scene: { node, data, parent, alive }. `aside(fn)` runs something while the grid and handles are hidden. `target` is the point you look at. */
  constructor({ renderer, world, environment, assets, outdoors, objects, aside, busy, target }) {
    Object.assign(this, { renderer, world, environment, assets, outdoors, objects, aside, busy, target });
    this.batches = new Batches(world);
    this.rooms = new Rooms(world, []);
    this.room = null;        // the one you are looking into
    this.changedAt = 0;      // 0: nothing to do
    this.reflectAt = 0;
    this.fresh = true;       // nothing of this scene has been shown yet
  }

  /** Only made when a scene needs it, because it takes a moment. */
  start() {
    this.effects = new Effects(this.renderer);
    this.small = new Effects(this.renderer);   // for the little picture of a selected camera
    this.small.level = 2;
  }

  changed() { this.changedAt = performance.now(); this.newRooms = true; this.sun = undefined; }

  /** Is this object in the place that is shown? */
  isHere(object) { return !this.rooms.list.length || this.rooms.of(object) === this.room; }

  /** Day and night, at the hour the scene starts with, and which place is shown. Every frame, before drawing. */
  time(settings, camera, dt) {
    const { world, environment } = this;
    if (this.newRooms) { this.newRooms = false; const all = this.objects(); this.rooms = this.batches.rooms = new Rooms(world, all); this.rooms.sort(all); }
    const eye = camera.getWorldPosition(new THREE.Vector3()), room = this.rooms.at(eye) ?? this.rooms.at(this.target, 0.5);
    this.sun ??= this.objects().map((o) => o.node.userData.parts.light).find((l) => l?.isDirectionalLight) ?? null;
    if (!settings.dayNight) { this.endDay(settings); return { room, jumped: false }; }
    const name = JSON.stringify(settings);
    if (!this.daylight) this.daylight = new Daylight(this.renderer, world, environment, settings);
    else if (name !== this.dayName) this.daylight.use(settings);
    if (name !== this.dayName) { this.dayName = name; this.daylight.hour = settings.hour; }
    if (world.background) this.daylight.jumped = true;   // the plain sky was put back by a change of its colors
    this.daylight.sun = this.sun;
    return { room, jumped: this.daylight.update(dt, this.sun, !!room) };
  }

  /** Back to the sky and the sun as they are set. */
  endDay(settings) {
    if (!this.daylight) return;
    this.daylight.close();
    this.daylight = this.dayName = null;
    for (const { node } of this.objects()) {
      const sun = node.userData.parts.light, full = sun?.userData.full;
      if (full) { sun.color.copy(full.color); sun.intensity = full.intensity; delete sun.userData.full; delete sun.userData.way; }
    }
    this.environment.key = '';
    if (settings) this.environment.apply(settings);
  }

  /** Without "Realistic light". */
  drawPlain(camera, settings, dt) {
    const { room } = this.time(settings, camera, dt);
    this.room = room;
    this.outdoors.update(camera, dt);
    this.rooms.only(room, () => this.renderer.render(this.world, camera));
  }

  /** Another scene was opened: nothing of it is ready, even if the one before was nearly done. */
  opened() { this.fresh = true; this.run = null; this.changed(); }

  draw(camera, settings, dt) {
    if (!this.effects) this.start();
    const now = performance.now(), { room, jumped } = this.time(settings, camera, dt);
    this.room = room;
    const ready = !this.assets.pending.size && !this.busy();
    if (this.changedAt && ready && (this.fresh || now - this.changedAt > 350)) { this.changedAt = 0; this.begin(settings); }
    // Right after opening a scene: first get everything ready, which goes much quicker all at once than while drawing.
    if (this.fresh) return;
    if (!this.bounce.done) {
      this.bounce.step(4);
      if (this.bounce.done) this.reflectAt = now;
    }
    // Looking around for the reflections takes a moment, so not while you are busy.
    if (this.reflectAt && now - Math.max(this.reflectAt, this.changedAt) > 900) { this.reflectAt = 0; this.reflect(); }
    this.batches.check();
    this.outdoors.update(camera, dt, this.effects.level, this.batches);
    if (this.daylight) this.bounce.update(room, jumped, 0);
    this.look(this.effects, settings, room);
    this.effects.watch(dt);
    this.rooms.only(room, () => this.effects.render(this.world, camera, dt));
  }

  /** The same picture at another size, in the part of the canvas that was set. */
  drawSmall(camera, settings, dt, width, height) {
    if (this.fresh) return;
    const { room } = this.time(settings, camera, 0);
    if (this.daylight) this.bounce.show(room);
    this.outdoors.update(camera, 0, this.small.level, this.batches);
    this.look(this.small, settings, room);
    this.rooms.only(room, () => this.small.render(this.world, camera, dt, width, height));
  }

  /** The same as in the game (runtime.js). */
  look(effects, { exposure, bloom }, room) { Object.assign(effects.look, { exposure: exposure * (this.daylight?.now.eye ?? 1), glow: bloom, adapt: !this.daylight ? 0.55 : room ? 0.72 : 0.3 }); }

  begin(settings) {
    const objects = this.objects();
    this.batches.close();
    this.world.updateMatrixWorld(true);
    const { sun, daylight } = this, bounce = daylight ? (this.dayBounce ??= new DayBounce(this.renderer)) : (this.stillBounce ??= new Bounce(this.renderer));
    if (this.bounce !== bounce) { this.bounce?.close(); this.bounce = bounce; }
    bounce.sky = this.environment.light.texture;
    this.outdoors.weather(settings, this.environment, sun);
    if (!daylight && !this.environment.seen) this.environment.reflect();
    const { spot } = bounce, wait = this.fresh ? () => new Promise((r) => setTimeout(r)) : null;
    const light = (daylight ? bounce.open(this.rooms.places(objects), daylight, wait, this.outdoors.shade)
      : bounce.open(objects, this.world, sun, settings.skyPicture + settings.skyTop + settings.skyHorizon + settings.skyGround, null, this.outdoors.shade))
      .then((lit) => { if (lit && (daylight || (bounce.done && (spot !== bounce.spot || this.environment.seen !== this.mine)))) this.reflectAt = performance.now(); })
      .catch((e) => { console.warn(`This computer cannot work out how light bounces: ${e.message}`); this.bounce.close(); });
    this.batches.build(objects);
    if (!this.fresh) return;
    const things = [], run = this.run = {};
    this.world.traverse((o) => { if ((o.isMesh || o.isSprite || o.isLine) && o.layers.isEnabled(0) && (isShown(o) || o.userData.crowd)) things.push(o); });
    // The first look around takes longest, so it belongs here too. It is repeated when the light is right.
    light.then(() => this.effects.prepare(things, this.world, new THREE.PerspectiveCamera())).then(() => { if (this.run === run) this.reflect(); }).catch(() => {}).then(() => { if (this.run === run) this.fresh = false; });
  }

  /** What shiny things reflect: the level, seen from an open spot, without the things that move. */
  reflect() {
    if (!this.daylight && !this.bounce.spot) return;
    const hidden = this.objects().flatMap((o) => {
      const { mesh, particles } = o.node.userData.parts;
      return [particles?.points, mesh && canMove(o) ? mesh : null];
    }).filter((x) => x?.visible && isShown(x));
    for (const x of hidden) x.visible = false;
    this.aside(() => {
      this.outdoors.showAll(this.batches);
      if (!this.daylight) this.environment.reflect(this.bounce.spot);
      this.rooms.only(null, () => this.outdoors.farShadows(this.renderer, this.sun, this.bounce.bounds ?? new THREE.Box3(), hidden, this.batches));
    });
    this.mine = this.environment.seen;
    for (const x of hidden) x.visible = true;
  }

  /** Another scene, or "Realistic light" was switched off. */
  close() {
    this.changedAt = this.reflectAt = 0;
    this.fresh = true;
    this.run = null;
    this.endDay();
    this.outdoors.dropShadows();
    this.batches.close();
    this.bounce?.close();
  }
}
