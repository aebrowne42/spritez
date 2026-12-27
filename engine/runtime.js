// Runs a game: loads a scene, starts scripts, and steps everything each frame.
import * as THREE from 'three';
import { Assets } from './assets.js';
import { Environment, createNode, createRenderer, parentsFirst, setParts, clearParts, tickNode, animate, playAnimation, tintNode, mixAnimations, isShown, startPlaying } from './nodes.js';
import { Physics, initPhysics } from './physics.js';
import { Bounce, canMove } from './bounce.js';
import { Batches } from './batch.js';
import { Effects } from './effects.js';
import { DayBounce, Daylight } from './daylight.js';
import { Rooms } from './rooms.js';
import { Lamps } from './lamps.js';
import { Marks } from './marks.js';
import { Outdoors } from './outdoors.js';
import { useRealisticShading, useSeeThrough, lookThroughTo, keepShaders } from './shading.js';
import { fileKind, withDefaults, withSettings, sceneProblem } from './schema.js';
import { input } from './input.js';
import { audio } from './audio.js';
import { ui } from './ui.js';

const DEG = 180 / Math.PI;
const vec = (x, y, z) => (typeof x === 'number' ? new THREE.Vector3(x, y ?? 0, z ?? 0) : Array.isArray(x) ? new THREE.Vector3(...x) : new THREE.Vector3(x?.x ?? 0, x?.y ?? 0, x?.z ?? 0));
const prefabPath = (name) => (name.endsWith('.prefab.json') ? name : `prefabs/${name}.prefab.json`);
const scenePath = (name) => (name.endsWith('.scene.json') ? name : `scenes/${name}.scene.json`);

class Degrees {
  constructor(euler) { this.e = euler; }
  get x() { return this.e.x * DEG; } set x(v) { this.e.x = v / DEG; }
  get y() { return this.e.y * DEG; } set y(v) { this.e.y = v / DEG; }
  get z() { return this.e.z * DEG; } set z(v) { this.e.z = v / DEG; }
  set(x, y, z) { this.e.set(x / DEG, y / DEG, z / DEG); return this; }
  copy(other) { return this.set(other.x, other.y, other.z); }
  /** The angles as they are now, as plain numbers. */
  clone() { return new THREE.Vector3(this.x, this.y, this.z); }
  toArray() { return [this.x, this.y, this.z]; }
}

/** One thing in the scene. Scripts reach theirs with `this.object`. */
export class GameObject {
  constructor(data) {
    this.data = data;
    this.id = data.id;
    this.name = data.name ?? data.id;
    this.tags = [...(data.tags ?? [])];
    this.node = createNode(data);
    this.node.userData.object = this;
    this.position = this.node.position;
    this.rotation = new Degrees(this.node.rotation);
    this.scale = this.node.scale;
    this.scripts = [];
    this.body = null;
    this.alive = true;
  }

  get visible() { return this.node.visible; }
  set visible(v) { this.node.visible = v; }
  get parent() { return this.node.parent?.userData.object ?? null; }
  get children() { return this.node.children.map((c) => c.userData.object).filter(Boolean); }
  get worldPosition() { return this.node.getWorldPosition(new THREE.Vector3()); }
  /** Unit vector pointing the way this object faces (its -Z side). */
  get forward() { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.node.getWorldQuaternion(new THREE.Quaternion())); }
  get right() { return new THREE.Vector3(1, 0, 0).applyQuaternion(this.node.getWorldQuaternion(new THREE.Quaternion())); }

  get color() { return `#${this.node.userData.parts.mesh?.material?.color?.getHexString() ?? 'ffffff'}`; }
  set color(c) {
    const material = this.node.userData.parts.mesh?.material;
    material?.color?.set(c);
    if (material?.emissiveIntensity && this.data.mesh?.glow) material.emissive.set(c);
  }
  /** Lays a colour over all of it, also over a model: tint('#ffffff', 0.7) when it is hit, and tint('#ffffff', 0) to end that. */
  tint(color, amount = 1) { tintNode(this.node, color, amount); }
  get text() { return this.data.mesh?.text ?? ''; }
  set text(t) {
    if (this.data.mesh?.shape !== 'text' || this.data.mesh.text === String(t)) return;
    this.data.mesh.text = String(t);
    game.rebuild(this);
  }

  hasTag(tag) { return this.tags.includes(tag); }
  distanceTo(other) { return this.worldPosition.distanceTo(other.worldPosition ?? vec(other)); }

  /** Turn to face a point or another object. */
  lookAt(target, y, z) {
    const to = target?.worldPosition ?? vec(target, y, z);
    const world = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(this.worldPosition, to, new THREE.Vector3(0, 1, 0)));
    const parent = this.node.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion();
    this.node.quaternion.copy(parent.invert().multiply(world));
  }

  // ---- physics ----
  get velocity() {
    if (this.body?.controller) return this.body.velocity;
    const v = this.body?.rigid.linvel();
    return new THREE.Vector3(v?.x ?? 0, v?.y ?? 0, v?.z ?? 0);
  }
  set velocity(v) { this.setVelocity(v); }
  setVelocity(x, y, z) {
    const v = vec(x, y, z);
    if (this.body?.controller) { this.body.velocity.copy(v); this.body.walk.set(v.x, 0, v.z); } else this.body?.rigid.setLinvel(v, true);
  }
  /** A sudden shove. Dynamic objects only. */
  push(x, y, z) { this.needs('dynamic', 'push'); this.body?.rigid.applyImpulse(vec(x, y, z), true); }
  spin(x, y, z) { this.needs('dynamic', 'spin'); this.body?.rigid.applyTorqueImpulse(vec(x, y, z), true); }
  /** Stand still at once: no speed and no spin. */
  stop() { this.setVelocity(0, 0, 0); if (!this.body?.controller) this.body?.rigid.setAngvel({ x: 0, y: 0, z: 0 }, true); }
  /** Tags of things that this character walks straight through, such as ['enemy']. */
  get passThrough() { return this.body?.passes ?? []; }
  set passThrough(tags) { this.needs('character', 'passThrough'); if (this.body) this.body.passes = [tags].flat(); }
  /** False: everything goes straight through it, such as a ghost, or an enemy that has fallen. A character then stays where it is. */
  get solid() { return !!this.body && !this.body.off; }
  set solid(v) { if (this.body) game.physics.setSolid(this.body, !!v); }
  /** Walk at this speed (units per second). Characters only. */
  walk(x, z) { this.needs('character', 'walk'); this.body?.walk.set(x, 0, z); }
  /** Jump with this upward speed. Characters only. */
  jump(speed) { this.needs('character', 'jump'); if (this.body?.controller) { this.body.velocity.y = speed; this.body.grounded = false; } }
  get grounded() {
    if (!this.body) return false;
    if (this.body.controller) return this.body.grounded;
    const size = new THREE.Box3().setFromObject(this.node);
    return !!game.physics.cast(this.worldPosition, { x: 0, y: -1, z: 0 }, (size.max.y - size.min.y) / 2 + 0.08, this.body);
  }
  needs(type, method) {
    if (this.body?.options.type === type || this.warned) return;
    this.warned = true;
    console.warn(`${this.name}.${method}() needs Physics set to "${type}"`);
  }

  // ---- extras ----
  /** Play one of the model's animations. With `only` just one bone and what hangs on it plays it, such as the arms of someone who runs. */
  play(name, options) { return playAnimation(this.node, name, options); }
  /** How long an animation takes, in seconds. */
  playTime(name) { return this.node.userData.animation?.clips.find((c) => c.name === name)?.duration ?? 0; }
  /** Turn a bone on top of the animation, in degrees: x nods, y looks left and right, z tilts. Call it in lateUpdate, every frame. */
  bend(name, x, y = 0, z = 0) { const bone = this.part(name); if (bone) this.node.userData.animation.limbs.bend(bone, x, y, z); }
  /** Play several at once, mixed: { Run: 0.7, Limp: 0.3 }. Call it every frame. */
  mix(amounts, options) { return mixAnimations(this.node, amounts, options, time.delta); }
  /** A named piece of the model, such as a bone, a wheel or a door. It is a three.js object: move or turn it in lateUpdate. */
  part(name) { return this.node.userData.parts.mesh?.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)) ?? null; }
  get animations() { return this.node.userData.animation?.clips.map((c) => c.name) ?? []; }
  burst(count = 20) { this.node.userData.parts.particles?.burst(this.node, count); }
  getScript(type) { return this.scripts.find((s) => (typeof type === 'string' ? s.file.replace(/^.*\/|\.js$/g, '') === type : s instanceof type)) ?? null; }
  destroy() { game.destroy(this); }
}

/** Base class for every script. */
export class Script {
  start() {}
  /** Run a function once after some seconds. */
  after(seconds, fn) { return game.timer(this, seconds, fn, false); }
  /** Run a function again and again, every so many seconds. */
  every(seconds, fn) { return game.timer(this, seconds, fn, true); }
}

export const time = { now: 0, delta: 0, scale: 1 };

const off = new WeakSet();   // scripts that made a mistake and were switched off

class Game {
  objects = new Map();
  scripts = [];
  classes = new Map();    // the class in every script file that is loaded
  arriving = new Map();   // and the promises of all that were asked for
  timers = new Set();
  smoke = new Set();   // particles whose object is gone
  paused = false;
  frames = 0;
  prefabs = new Map();
  serial = 0;

  async boot({ canvas, overlay, host }) {
    this.host = host;
    this.canvas = canvas;
    this.renderer = createRenderer(canvas);
    startPlaying();
    this.assets = new Assets(host.url, () => host.files);
    audio.resolve = host.url;
    input.attach(canvas, (e) => this.click(e));
    ui.attach(overlay, host.url);
    // A font in the project can be used by its file name: assets/Cinzel.woff2 is the font Cinzel.
    for (const f of host.files.filter((x) => fileKind(x) === 'font')) document.fonts.add(new FontFace(f.split('/').pop().replace(/\.[^.]+$/, ''), `url("${host.url(f)}")`));
    this.fallbackCamera = new THREE.PerspectiveCamera(60, 1, 0.05, 500);
    this.fallbackCamera.position.set(0, 6, 12);
    this.fallbackCamera.lookAt(0, 0, 0);
    await initPhysics();
    await Promise.all(host.files.filter((f) => f.endsWith('.prefab.json')).map(async (f) => {
      const prefab = await host.json(f).catch((e) => { console.error(`Could not read ${f}: ${e.message}`); });
      if (!prefab) return;
      const problem = sceneProblem(prefab);
      if (problem) console.error(`${f} is not right: ${problem}`); else this.prefabs.set(f, prefab);
    }));
    await this.load(host.startScene);
    this.last = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /** Switch to another scene. */
  async load(name) {
    const path = scenePath(name);
    if (this.loading) { if (path !== this.entering) this.next = path; return; }
    this.loading = true;
    this.entering = path;
    ui.loading(true);
    try {
      const data = await this.host.json(path);
      const problem = sceneProblem(data);
      if (problem) throw new Error(problem);
      this.clear();
      this.path = path;
      this.settings = withSettings(data.settings);
      this.scene = new THREE.Scene();
      useRealisticShading(this.settings.realistic);
      useSeeThrough(!!this.settings.seeThrough);
      this.effects?.refresh();
      this.environment = new Environment(this.renderer, this.scene, this.assets);
      this.environment.apply(this.settings);
      this.daylight = this.settings.dayNight ? new Daylight(this.renderer, this.scene, this.environment, this.settings) : null;
      this.daylight?.update(0, null);
      if (this.settings.realistic) this.bounce = this.daylight ? (this.dayBounce ??= new DayBounce(this.renderer)) : (this.stillBounce ??= new Bounce(this.renderer));
      this.bounce?.warm?.();
      this.physics = new Physics(this.settings.gravity);
      // Get prefab scripts and models ready too, so spawning is instant.
      const everything = [data, ...this.prefabs.values()].flatMap((s) => s.objects);
      const files = new Set(everything.flatMap((o) => (o.scripts ?? []).map((s) => s.file)));
      await Promise.all([...files].map((f) => this.loadScript(f)));
      for (const o of everything) if (o.mesh?.shape === 'model' && o.mesh.model) this.assets.fetchModel(o.mesh.model);
      this.outdoors = Outdoors.has(data.objects) ? new Outdoors(this.scene, this.assets) : null;
      this.outdoors?.prepare(data.objects);
      await this.assets.settled();
      const made = this.create(data.objects, this.scene);
      await this.assets.settled();
      this.scene.updateMatrixWorld(true);
      this.rooms = new Rooms(this.scene, made);
      this.rooms.sort(made);
      this.outdoors?.build(made);
      this.entering = null;
      this.marks = new Marks(this.scene, this.assets);
      if (this.settings.realistic) this.lamps = new Lamps(this.scene);
      this.begin(made);
      for (let n = -1; n !== this.arriving.size;) { n = this.arriving.size; await Promise.all(this.arriving.values()); }   // scripts that only another script asked for
      if (this.settings.realistic && !this.next) { await this.assets.settled(); await this.light(); }
    } catch (e) {
      console.error(`Could not open the scene ${path}: ${e.message}`);
    }
    this.loading = false;
    this.entering = null;
    if (this.next) {
      const next = this.next;
      this.next = null;
      await this.load(next);
      return;
    }
    ui.loading(false);
    input.endFrame();   // forget clicks and mouse movement from before you could see anything
    this.last = performance.now();
  }

  restart() { return this.load(this.path); }

  /** "Realistic light": works out how light bounces around, and what shiny things reflect. */
  async light() {
    this.effects ??= new Effects(this.renderer);
    this.effects.frame = 0;
    Object.assign(this.effects.look, { exposure: this.settings.exposure, glow: this.settings.bloom, adapt: 0.55 });
    this.bounce.sky = this.environment.light.texture;
    this.scene.updateMatrixWorld(true);
    const sun = this.sun, wait = () => new Promise((r) => setTimeout(r));
    if (this.daylight) { this.daylight.sun = sun; this.daylight.update(0, sun); }
    for (const o of this.objects.values()) tickNode(o.node, 0, new THREE.Vector3());
    this.outdoors?.weather(this.settings, this.environment, sun);
    let bounced = false;
    try {
      if (this.daylight) bounced = await this.bounce.open(this.rooms.places([...this.objects.values()]), this.daylight, wait, this.outdoors?.shade);
      else bounced = await this.bounce.open([...this.objects.values()], this.scene, sun, this.settings.skyPicture, wait, this.outdoors?.shade);
    } catch (e) { console.warn(`This computer cannot work out how light bounces: ${e.message}`); this.bounce.close(); }
    this.batches = new Batches(this.scene, this.rooms);
    this.batches.build([...this.objects.values()]);
    await this.rehearse(() => {
      if (bounced && !this.daylight) this.reflect();
      this.farShadows();
    });
  }

  get sun() { return [...this.objects.values()].map((o) => o.node.userData.parts.light).find((l) => l?.isDirectionalLight); }

  /** The still picture of the shadows far away. With day and night it is made again whenever the sun has moved a little. */
  farShadows() {
    const { sun } = this;
    if (!this.outdoors || !sun) return;
    const moving = [...this.objects.values()].filter((o) => o.node.userData.parts.mesh && canMove(o)).map((o) => o.node.userData.parts.mesh);
    this.rooms.only(null, () => this.outdoors.farShadows(this.renderer, sun, this.bounce.bounds ?? new THREE.Box3(), moving, this.batches));
    this.farWay = sun.userData.way?.clone();
  }

  /** Of plants and other crowds, only what can be seen from here is drawn. */
  lookAround(camera, dt = 0) {
    const level = this.settings.realistic ? this.effects?.level ?? 0 : 0;
    if (this.outdoors) this.outdoors.update(camera, dt, level, this.batches); else this.batches?.lookFrom(camera, level);
  }

  /**
   * Draws one of everything that prefabs can bring, out of sight. The graphics card needs a moment the first time it sees
   * something, and that moment should be now, not at the first explosion. `first` is done when the shaders are ready.
   */
  async rehearse(first) {
    const stage = new THREE.Group(), lit = this.lamps;
    stage.position.y = -1e4;
    this.scene.add(stage);
    this.lamps = new Lamps(new THREE.Group());   // lights in prefabs would count as real ones
    const cast = [...this.prefabs.values()].flatMap((p) => this.create(p.objects, stage)), looks = new Map();
    // tint() gives a thing a look of its own, often in the middle of a fight, when it is hit. So there is one more of everything that is likely to get one, with a colour over it.
    const tints = ({ file }) => { for (let c = this.classes.get(file); c && c !== Script; c = Object.getPrototypeOf(c)) if (/\.tint\(/.test(c)) return true; return false; };
    for (const { data: { mesh, body, scripts } } of this.objects.values()) if (mesh && ((body?.type ?? 'static') !== 'static' || scripts?.some(tints))) looks.set(JSON.stringify({ ...mesh, color: 0, text: 0 }), mesh);
    const tinted = this.create([...looks.values()].map((mesh, i) => ({ id: `tinted ${i}`, mesh })), stage);
    cast.push(...tinted);
    this.lamps = lit;
    for (const o of cast) {
      const { particles, light } = o.node.userData.parts;
      this.objects.delete(o.id);
      light?.removeFromParent();
      if (particles) { stage.add(particles.points); particles.points.geometry.instanceCount = 1; }
    }
    await this.assets.settled();   // now the models are really there
    for (const o of tinted) tintNode(o.node, '#ffffff', 0.5);
    const samples = [...this.marks.samples(), new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.Texture(), transparent: true, alphaTest: 0.02 }))];   // things scripts may add later
    stage.add(...samples);
stage.traverse((o) => { o.visible = true; });
    if (!this.daylight) this.environment.reflect();
    const things = [];
    this.scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isSprite || o.isLine) && o.layers.isEnabled(0) && (isShown(o) || o.userData.crowd)) things.push(o); });
    await this.effects.prepare(things, this.scene, this.camera);
    stage.visible = false;
    first();
    stage.visible = true;
    // Draw all of the level this once, also what is out of sight, such as enemies that a script has just put somewhere.
    const culled = [];
    this.scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
    this.lookAround(this.camera);
    this.effects.render(this.scene, this.camera);
    this.effects.frame = 0;
    // Hidden things, such as a gun nobody holds yet, are not drawn. Their pictures go to the graphics card now all the same.
    this.scene.traverse((o) => {
      if (o.isMesh && !isShown(o)) for (const m of [o.material].flat()) for (const map of Object.values(m)) if (map?.isTexture && map.image) this.renderer.initTexture(map);
    });
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));   // wait until the graphics card has really done it
    keepShaders(this.renderer);
    for (const o of culled) o.frustumCulled = true;
    stage.removeFromParent();
    for (const o of cast) clearParts(o.node);
    for (const m of samples) m.material.dispose();
  }

  /** Looks around from an open spot in the level, for reflections. Things that move are left out. */
  reflect() {
    const spot = this.bounce.spot, hidden = [];
    for (const o of this.objects.values()) {
      const { mesh, particles } = o.node.userData.parts;
      if (particles) hidden.push(particles.points);
      if (mesh && canMove(o)) hidden.push(mesh);
    }
    const shown = hidden.filter((h) => h.visible);
    for (const h of shown) h.visible = false;
    for (const o of this.objects.values()) if (o.node.userData.parts.light?.isDirectionalLight) tickNode(o.node, 0, spot);
    if (this.outdoors) this.outdoors.showAll(this.batches); else this.batches?.showAll();
    this.environment.reflect(spot);
    for (const h of shown) h.visible = true;
    this.lookAround(this.camera);
  }

  /** Loads a script, once. */
  loadScript(file) {
    const get = async () => {
      let type = null;
      try {
        const found = (await this.host.script(file)).default;
        if (typeof found !== 'function' || !(found.prototype instanceof Script)) throw new Error('it should "export default class ... extends Script"');
        type = found;
      } catch (e) {
        const where = e.stack?.includes('/scripts/') ? `\n${e.stack}` : '';
        console.error(`${file} could not start: ${e.message}${where}`);
      }
      this.classes.set(file, type);
    };
    if (!this.arriving.has(file)) this.arriving.set(file, get());
    return this.arriving.get(file);
  }

  clear() {
    keepShaders(this.renderer);
    this.clearing = true;
    for (const o of [...this.objects.values()]) this.destroy(o);
    this.clearing = false;
    for (const p of this.smoke) p.dispose();
    this.smoke.clear();
    this.timers.clear();
    this.scripts = [];
    ui.clear();
    audio.stopAll();
    this.physics?.free();
    this.environment?.close();
    this.daylight?.close();
    this.bounce?.close();
    this.batches?.close();
    this.marks?.close();
    this.outdoors?.close();
    this.batches = this.lamps = this.outdoors = this.daylight = this.rooms = this.room = null;
    time.now = 0;
    time.scale = 1;
  }

  create(list, root) {
    const local = new Map();
    const made = [];
    for (const data of parentsFirst(list)) {
      const o = new GameObject(structuredClone(data));
      if (this.objects.has(o.id)) o.id = `${o.id}#${++this.serial}`;
      this.objects.set(o.id, o);
      local.set(data.id, o);
      (local.get(data.parent)?.node ?? root).add(o.node);
      setParts(o.node, o.data, this.assets, this.scene, this.lamps);
      made.push(o);
    }
    this.rooms?.sort(made);
    return made;
  }

  /** Physics, sounds and scripts, once everything is in place. */
  begin(made) {
    for (const o of made) if (o.data.body || o.node.userData.parts.solids?.length) {
      o.body = this.physics.add(o, o.data.body ?? {});
      // Its model may still be loading. Then its size is known only later.
      if (o.data.mesh?.shape === 'model') o.node.userData.onModel = () => { if (o.body && o.alive) this.physics.buildCollider(o.body); };
    }
    if (this.loading) this.physics.notice();
    for (const o of made) {
      const sound = o.data.sound && withDefaults('sound', o.data.sound);
      if (sound?.file) {
        o.sound = { ...sound, handle: sound.autoplay ? audio.play(sound.file, sound) : null };
      }
      for (const s of o.data.scripts ?? []) this.attach(o, s);
    }
    const late = made.flatMap((o) => (o.data.scripts ?? []).filter((s) => !this.classes.has(s.file)).map((s) => [o, s]));
    for (const o of made) for (const s of [...o.scripts]) this.call(s, 'start');
    // A script that no scene or prefab mentions is not loaded yet. It starts as soon as it is.
    for (const [o, s] of late) this.loadScript(s.file).then(() => { const script = o.alive && this.attach(o, s); if (script) this.call(script, 'start'); });
  }

  attach(o, { file, props }) {
    const type = this.classes.get(file);
    if (!type) return null;
    let script;
    try { script = new type(); } catch (e) { console.error(`${file} could not start: ${e.stack}`); return null; }
    Object.assign(script, structuredClone(type.props ?? {}), props, { object: o, file });
    o.scripts.push(script);
    this.scripts.push(script);
    return script;
  }

  rebuild(object) { setParts(object.node, object.data, this.assets, this.scene, this.lamps); }

  /** Run a script method. A script that throws is switched off, so one mistake does not flood the console. */
  call(script, method, arg) {
    if (off.has(script) || !script.object.alive || typeof script[method] !== 'function') return;
    try {
      const result = script[method](arg);
      if (result instanceof Promise) result.catch((e) => this.fail(script, method, e));
    } catch (e) { this.fail(script, method, e); }
  }

  fail(script, method, e) {
    if (!script.object.alive) return;
    off.add(script);
    console.error(`${script.file} stopped working on "${script.object.name}", in ${method}():\n${e?.stack ?? e}`);
  }

  timer(script, seconds, fn, repeat) {
    const t = { script, fn, left: seconds, seconds: Math.max(seconds, 0.001), repeat };
    this.timers.add(t);
    return { stop: () => this.timers.delete(t) };
  }

  /** Makes a new object from a description like the ones in a scene file. */
  add(data) {
    const made = this.create([{ id: `added-${++this.serial}`, ...data, parent: undefined }], data.parent?.node ?? this.scene);
    made[0].node.updateWorldMatrix(true, true);
    this.begin(made);
    return made[0];
  }

  /** A light that fades out quickly. */
  flash({ position, time = 0.15, ...look } = {}) {
    this.lamps ??= new Lamps(this.scene);
    this.lamps.add({ ...look, time, at: position?.node ?? vec(position) });
  }

  spawn(name, x, y, z) {
    const path = prefabPath(name);
    const prefab = this.prefabs.get(path);
    if (!prefab) { console.error(`There is no prefab at ${path}`); return null; }
    const made = this.create(prefab.objects, this.scene);
    const root = made[0];
    if (x !== undefined) root.position.copy(x.worldPosition ?? vec(x, y, z));
    root.node.updateMatrixWorld(true);
    this.begin(made);
    return root;
  }

  destroy(object) {
    if (!object.alive) return;
    for (const child of object.children) this.destroy(child);
    for (const s of object.scripts) this.call(s, 'onDestroy');
    object.alive = false;
    if (object.body) this.physics.remove(object.body);
    object.sound?.handle?.stop();
    clearParts(object.node, this.clearing ? null : this.smoke);
    object.node.removeFromParent();
    this.objects.delete(object.id);
    this.scripts = this.scripts.filter((s) => s.object !== object);
    for (const t of this.timers) if (t.script.object === object) this.timers.delete(t);
  }

  get camera() {
    let first = null;
    for (const o of this.objects.values()) {
      const c = o.node.userData.parts.camera;
      if (c && isShown(o.node)) { if (c.userData.active) return c; first ??= c; }
    }
    return first ?? this.fallbackCamera;
  }

  useCamera(object) {
    for (const o of this.objects.values()) {
      const c = o.node.userData.parts.camera;
      if (c) c.userData.active = o === object;
    }
  }

  /** A line from the eye through this spot on the screen. */
  sight(x, y) {
    const r = this.canvas.getBoundingClientRect(), caster = new THREE.Raycaster();
    caster.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), this.camera);
    return caster;
  }

  mouseOn(height) {
    this.camera.updateWorldMatrix(true, false);
    const { origin, direction } = this.sight(input.mouse.x, input.mouse.y).ray, far = (height - origin.y) / direction.y;
    return far > 0 && far < 1e4 ? origin.addScaledVector(direction, far) : null;
  }

  onScreen(place) {
    const { camera } = this, { clientWidth: w, clientHeight: h } = this.canvas;
    camera.updateWorldMatrix(true, false);
    const ahead = place.clone().applyMatrix4(camera.matrixWorldInverse).z < 0, p = place.clone().project(camera);
    return { x: (p.x * 0.5 + 0.5) * w, y: (0.5 - p.y * 0.5) * h, ahead };
  }

  pick(x, y) {
    const caster = this.sight(x, y);
    caster.layers.enableAll();
    const hit = caster.intersectObjects(this.scene.children, true).find((h) => isShown(h.object));
    for (let o = hit?.object; o; o = o.parent) if (o.userData.object) return { object: o.userData.object, point: hit.point };
    return null;
  }

  click(e) {
    if (this.paused || this.loading || !this.scene || !this.scripts.some((s) => s.onClick)) return;
    const at = input.mouse.locked ? [innerWidth / 2, innerHeight / 2] : [e.clientX, e.clientY];
    for (let o = this.pick(...at)?.object; o; o = o.parent) {
      const listeners = o.scripts.filter((s) => s.onClick);
      if (listeners.length) { listeners.forEach((s) => this.call(s, 'onClick')); return; }
    }
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) audio.pause(); else audio.resume();
  }

  frame(now) {
    const took = (now - this.last) / 1000, real = Math.max(0.001, Math.min(took, 0.1));   // never 0, or scripts that divide by it break
    this.last = now;
    if (this.loading || !this.scene) return;
    input.readGamepad();
    if (!this.paused) this.tick(real * time.scale);
    // A script may have asked for another scene during this frame.
    if (!this.loading) {
      this.draw(this.paused ? 0 : real * time.scale, real);
      if (this.settings.realistic) this.effects.watch(took);
    }
    input.endFrame();
  }

  tick(dt) {
    time.delta = dt;
    time.now += dt;
    if (this.daylight && this.settings.dayLength > 0) this.daylight.hour = (this.daylight.hour + dt * 24 / (this.settings.dayLength * 60)) % 24;
    for (const t of [...this.timers]) {
      if ((t.left -= dt) > 0) continue;
      if (t.repeat) t.left += t.seconds; else this.timers.delete(t);
      if (off.has(t.script) || !t.script.object.alive) continue;
      try { t.fn.call(t.script); } catch (e) { this.fail(t.script, 'timer', e); }
    }
    for (const s of [...this.scripts]) this.call(s, 'update', dt);
    if (this.loading) return;
    const hits = [];
    this.physics.step(dt, (a, b, trigger, started) => hits.push([a, b, trigger, started]));
    for (const [a, b, trigger, started] of hits) {
      const method = trigger ? (started ? 'onTrigger' : 'onTriggerEnd') : (started ? 'onCollide' : 'onCollideEnd');
      for (const s of [...a.scripts]) if (b.alive) this.call(s, method, b);
      for (const s of [...b.scripts]) if (a.alive) this.call(s, method, a);
    }
    // Models are posed before lateUpdate, so a script can still turn a head or place a hand there.
    for (const o of this.objects.values()) animate(o.node, dt);
    for (const s of [...this.scripts]) this.call(s, 'lateUpdate', dt);
    for (const o of this.objects.values()) o.node.userData.animation?.limbs.swing(dt);
  }

  draw(dt, real = dt) {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    if (this.width !== w || this.height !== h) this.renderer.setSize(this.width = w, this.height = h, false);
    const camera = this.camera;
    if (camera.aspect !== w / h) { camera.aspect = w / h; camera.updateProjectionMatrix(); }
    this.scene.updateMatrixWorld();
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const focus = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(14).add(eye);
    const room = this.room = this.rooms?.at(eye) ?? null, jumped = this.daylight?.update(real, this.daylight.sun ??= this.sun, !!room);
    for (const o of this.objects.values()) {
      tickNode(o.node, dt, focus, false);
      if (o.sound?.handle && o.sound.range > 0) o.sound.handle.volume = o.sound.volume * Math.max(0, 1 - o.worldPosition.distanceTo(eye) / o.sound.range);
    }
    for (const p of this.smoke) { p.update(dt, null, false); if (!p.live.length) { p.dispose(); this.smoke.delete(p); } }
    this.lamps?.update(dt, eye);
    this.marks?.update(dt);
    this.frames++;
    if (this.shaders !== this.renderer.info.programs.length) { keepShaders(this.renderer); this.shaders = this.renderer.info.programs.length; }   // the ones that came during the game too
    if (this.settings.seeThrough) { const who = scene.find(this.settings.seeThrough); if (who) lookThroughTo(who.worldPosition, this.settings.seeThroughSize); }
    this.batches?.check();
    if (this.outdoors) this.outdoors.walkers = [...this.physics.bodies].filter((b) => b.controller).map((b) => ({ x: b.position.x, y: b.position.y, z: b.position.z }));
    this.lookAround(camera, dt);
    if (!this.settings.realistic) { this.rooms.only(room, () => this.renderer.render(this.scene, camera)); return; }
    if (!this.bounce.done) {
      this.bounce.step(3);
      if (this.bounce.done && !this.daylight) this.reflect();   // the light is final now, so look around once more
    }
    if (this.daylight) {
      const { now, speed } = this.daylight, { way } = now;
      this.bounce.update(room, jumped, speed);
      Object.assign(this.effects.look, { exposure: this.settings.exposure * now.eye, adapt: room ? 0.72 : 0.3 });   // indoors your eyes get used to less light
      if (!room && now.strength > 0.01 && (!this.farWay || jumped || this.farWay.angleTo(way) > 0.011)) this.farShadows();
    }
    this.rooms.only(room, () => this.effects.render(this.scene, camera, real));
  }
}

export const game = new Game();

/** What scripts use to look things up and change the world. */
export const scene = {
  get name() { return game.path?.replace(/^.*\/|\.scene\.json$/g, '') ?? ''; },
  get camera() { return game.camera.parent?.userData.object ?? null; },
  get three() { return game.scene; },
  get objects() { return [...game.objects.values()]; },
  find: (name) => scene.objects.find((o) => o.name === name) ?? null,
  findAll: (tag) => scene.objects.filter((o) => o.tags.includes(tag)),
  spawn: (prefab, x, y, z) => game.spawn(prefab, x, y, z),
  add: (data) => game.add(data),
  flash: (options) => game.flash(options),
  mark: (hit, options) => game.marks.add(hit, options),
  load: (name) => { game.load(name); },
  restart: () => { game.restart(); },
  useCamera: (object) => game.useCamera(object),
  raycast(from, direction, distance = 100, ignore = null) {
    const hit = game.physics.cast(from.worldPosition ?? vec(from), vec(direction), distance, (ignore ?? (from instanceof GameObject ? from : null))?.body);
    return hit && { object: hit.body.object, distance: hit.distance, point: vec(hit.point), normal: vec(hit.normal) };
  },
  /** What is under the mouse: { object, point } or null. */
  underMouse: () => game.pick(input.mouse.x, input.mouse.y),
  /** The place where the mouse points at flat ground of this height, or null when it points at the sky. */
  mouseOn: (height = 0) => game.mouseOn(height),
  /** Where a place in the world is on the screen, in pixels: { x, y, ahead }. ahead is false behind the camera. */
  onScreen: (place) => game.onScreen(place?.worldPosition ?? vec(place)),
  /** The time of day in a scene with day and night: 0 to 24, so 13.5 is half past one. Change it, and sun, sky and light follow. */
  get hour() { return game.daylight?.hour ?? game.settings?.hour ?? 12; },
  set hour(h) { if (game.daylight) game.daylight.hour = ((h % 24) + 24) % 24; },
  /** How many minutes a day takes. 0: the time stands still. */
  get dayLength() { return game.settings?.dayLength ?? 0; },
  set dayLength(minutes) { game.settings.dayLength = minutes; },
  /** 1 by day, 0 at night, and in between at dusk and dawn. */
  get daylight() { return game.daylight ? 1 - game.daylight.now.night : 1; },
  /** The room the camera is in (an object with the part "room"), or null outside. */
  get room() { return game.room?.object ?? null; },
  /** The height of hilly ground at a place, or null where there is none. */
  groundAt: (x, z) => game.outdoors?.ground(x, z)?.heightAt(x, z) ?? null,
  /** How deep the water is at a place. 0 is dry. */
  waterAt: (x, z) => game.outdoors?.waterAt(x, z) ?? 0,
};

const slot = (key) => `spritez:${game.host.name}:${key}`;

/** Remembers things between plays. */
export const save = {
  get(key, fallback = null) { const name = slot(key); try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; } },
  set(key, value) { localStorage.setItem(slot(key), JSON.stringify(value)); },
  remove(key) { localStorage.removeItem(slot(key)); },
};

export const random = (min = 0, max = 1) => min + Math.random() * (max - min);
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const lerp = (a, b, t) => a + (b - a) * t;
export { vec };
