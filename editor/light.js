// Shows "Realistic light" while you edit, made by the same code as in the game.
// After a change it waits until your hands are still for a moment, and then works the light out again, a little per frame.
import * as THREE from 'three';
import { Batches } from '../engine/batch.js';
import { Bounce, canMove } from '../engine/bounce.js';
import { Effects } from '../engine/effects.js';
import { isShown } from '../engine/nodes.js';

export class LiveLight {
  /** `objects()` gives what is in the scene: { node, data, parent, alive }. `aside(fn)` runs something while the grid and handles are hidden. */
  constructor({ renderer, world, environment, assets, objects, aside }) {
    Object.assign(this, { renderer, world, environment, assets, objects, aside });
    this.batches = new Batches(world);
    this.changedAt = 0;      // 0: nothing to do
    this.reflectAt = 0;
  }

  /** Only made when a scene needs it, because it takes a moment. */
  start() {
    this.effects = new Effects(this.renderer);
    this.small = new Effects(this.renderer);   // for the little picture of a selected camera
    this.small.level = 2;
    this.bounce = new Bounce(this.renderer);
  }

  changed() { this.changedAt = performance.now(); }

  draw(camera, settings, dt) {
    if (!this.effects) this.start();
    const now = performance.now();
    if (this.changedAt && now - this.changedAt > 350 && !this.assets.pending.size) { this.changedAt = 0; this.begin(settings); }
    if (!this.bounce.done) {
      this.bounce.step(4);
      if (this.bounce.done) this.reflectAt = now;
    }
    // Looking around for the reflections takes a moment, so not while you are busy.
    if (this.reflectAt && now - Math.max(this.reflectAt, this.changedAt) > 900) { this.reflectAt = 0; this.reflect(); }
    this.batches.check();
    this.look(this.effects, settings);
    this.effects.watch(dt);
    this.effects.render(this.world, camera, dt);
  }

  /** The same picture at another size, in the part of the canvas that was set. */
  drawSmall(camera, settings, dt, width, height) {
    this.look(this.small, settings);
    this.small.render(this.world, camera, dt, width, height);
  }

  look(effects, { exposure, bloom }) { Object.assign(effects.look, { exposure, glow: bloom }); }

  begin(settings) {
    const objects = this.objects();
    this.batches.close();
    this.world.updateMatrixWorld(true);
    const sun = objects.map((o) => o.node.userData.parts.light).find((l) => l?.isDirectionalLight);
    this.bounce.sky = this.environment.light.texture;
    const spot = this.bounce.spot;
    this.bounce.open(objects, this.world, sun, settings.skyPicture + settings.skyTop + settings.skyHorizon + settings.skyGround)
      .then((lit) => { if (lit && this.bounce.done && (spot !== this.bounce.spot || !this.environment.seen)) this.reflectAt = performance.now(); })
      .catch((e) => { console.warn(`This computer cannot work out how light bounces: ${e.message}`); this.bounce.close(); });
    this.batches.build(objects);
  }

  /** What shiny things reflect: the level, seen from an open spot, without the things that move. */
  reflect() {
    if (!this.bounce.spot) return;
    const hidden = this.objects().flatMap((o) => {
      const { mesh, particles } = o.node.userData.parts;
      return [particles?.points, mesh && canMove(o) ? mesh : null];
    }).filter((x) => x?.visible && isShown(x));
    for (const x of hidden) x.visible = false;
    this.aside(() => this.environment.reflect(this.bounce.spot));
    for (const x of hidden) x.visible = true;
  }

  /** Another scene, or "Realistic light" was switched off. */
  close() {
    this.changedAt = this.reflectAt = 0;
    this.batches.close();
    this.bounce?.close();
  }
}
