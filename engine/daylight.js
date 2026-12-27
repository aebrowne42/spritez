// Day and night: where the sun and the moon are, how bright they shine, and which colors the sky has at every hour.
//
// The light that bounces around a level (bounce.js) takes long to work out, far too long to do it again whenever the sun has moved.
// So it is worked out in parts: what the blue sky above gives, what the horizon gives, what the lamps give, and what the sun gives from
// seven places along its way. All light simply adds up, so at any hour the right mixture of these parts is the right answer.
import * as THREE from 'three';
import { shared } from './shading.js';
import { SKY_PART, Sky } from './sky.js';
import { EACH, KEEP_SHADER, RAY_SHADER, buildTree, cellFor, collect, halton, lampNumbers, pass, table } from './bounce.js';

const RAD = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The sky and the light at some moments of the day. "r" counts in hours from sunrise and "s" from sunset, so days can be long or short.
//   up, low: the sky above and at the horizon    light, shine: the color and strength of the sun or moon
//   glow: the sky around the sun    cloud, shade: clouds where the light falls and where not    eye: how far the eye opens    sky, puff: how bright the sky and the clouds are
const LOOKS = [
  { s: 1.7, up: '#1a2b5e', low: '#38538f', light: '#a9c1ff', shine: 0.24, glow: '#000000', much: 0, cloud: '#6479ae', shade: '#2b3a68', eye: 1.25, sky: 1, puff: 0.95 },
  { r: -1.4, up: '#1a2b5e', low: '#38538f', light: '#a9c1ff', shine: 0.24, glow: '#000000', much: 0, cloud: '#6479ae', shade: '#2b3a68', eye: 1.25, sky: 1, puff: 0.95 },
  { r: -0.5, up: '#3c5a9c', low: '#d3a9b6', light: '#ffb08a', shine: 0.0, glow: '#ff9a7a', much: 0.45, cloud: '#e8a5a0', shade: '#6d77a6', eye: 1.2, sky: 1, puff: 1.1 },
  { r: 0.35, up: '#5587cb', low: '#ffd3ac', light: '#ffb47c', shine: 0.55, glow: '#ffae6c', much: 0.9, cloud: '#ffd2ac', shade: '#a99dbb', eye: 1.08, sky: 1.1, puff: 1.35 },
  { r: 1.6, up: '#4a8edb', low: '#dfeaf0', light: '#ffdcae', shine: 0.9, glow: '#ffe2b4', much: 0.6, cloud: '#fff2dd', shade: '#a9b9d6', eye: 1.0, sky: 1.18, puff: 1.6 },
  { r: 3.2, day: 1, light: '#fff0d6', shine: 1.0, glow: '#fff6e2', much: 0.4, cloud: '#ffffff', shade: '#a6bddd', eye: 1.0, sky: 1.22, puff: 1.75 },
  { s: -4.0, day: 1, light: '#fff0d6', shine: 1.0, glow: '#fff6e2', much: 0.4, cloud: '#ffffff', shade: '#a6bddd', eye: 1.0, sky: 1.22, puff: 1.75 },
  { s: -2.0, up: '#4b8bd4', low: '#e9e4d2', light: '#ffdba4', shine: 0.98, glow: '#ffe0ac', much: 0.6, cloud: '#fff0d8', shade: '#a6b4d2', eye: 1.0, sky: 1.18, puff: 1.65 },
  { s: -0.9, up: '#5080c6', low: '#ffd9a2', light: '#ffbd78', shine: 0.85, glow: '#ffbe78', much: 0.95, cloud: '#ffdcae', shade: '#a59dbd', eye: 1.05, sky: 1.12, puff: 1.5 },
  { s: -0.15, up: '#4560a8', low: '#ffa479', light: '#ff8f52', shine: 0.4, glow: '#ff7f4a', much: 1.1, cloud: '#ffb08a', shade: '#8a7bab', eye: 1.12, sky: 1.05, puff: 1.3 },
  { s: 0.6, up: '#2d427f', low: '#c27b9c', light: '#ff8f70', shine: 0.0, glow: '#f0687a', much: 0.5, cloud: '#c9839a', shade: '#51558c', eye: 1.2, sky: 1, puff: 1.1 },
];
const COLORS = ['up', 'low', 'light', 'glow', 'cloud', 'shade'], NUMBERS = ['shine', 'much', 'eye', 'sky', 'puff'];

/** The way to the sun at a part of the day: 0 is sunrise in the east, 0.5 noon, 1 sunset in the west. From 1 to 2 it is below the horizon. */
export function wayAt(part, high, turn = 0) {
  const a = part * Math.PI, e = high * RAD;
  return new THREE.Vector3(Math.cos(a), Math.sin(a) * Math.sin(e), Math.sin(a) * Math.cos(e)).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * RAD);
}

export class Daylight {
  constructor(renderer, scene, environment, settings) {
    Object.assign(this, { renderer, scene, environment });
    this.sky = new Sky(renderer);
    scene.add(this.sky.dome);
    this.now = Object.fromEntries(COLORS.map((c) => [c, new THREE.Color()]));
    // What reflections and far hills get: only the sky, without the level.
    this.backdrop = new THREE.Scene();
    this.backdrop.add(new THREE.Mesh(this.sky.dome.geometry, this.sky.dome.material));
    this.backdrop.children[0].frustumCulled = false;
    this.cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.around = new THREE.CubeCamera(0.1, 10, this.cube);
    this.wind = new THREE.Vector3();
    this.hour = settings.hour;
    this.use(settings);
    this.jumped = true;
  }

  /** The settings of the scene. While editing they can change at any time. */
  use(settings) {
    const s = this.settings = settings, long = s.sunset - s.sunrise;
    this.keys = LOOKS.map((k) => ({ at: ((k.r !== undefined ? s.sunrise + k.r : s.sunset + k.s) + 24) % 24, k: { ...k, ...(k.day && { up: s.skyTop, low: s.skyHorizon }) } }))
      .map(({ at, k }) => ({ at, ...Object.fromEntries(COLORS.map((c) => [c, new THREE.Color(k[c])])), ...Object.fromEntries(NUMBERS.map((n) => [n, k[n]])) })).sort((a, b) => a.at - b.at);
    this.long = long;
    const a = s.windFrom * RAD;
    this.wind.set(-Math.sin(a), 0, -Math.cos(a)).multiplyScalar(s.wind);
    this.jumped = true;
  }

  /** Works out everything for this hour. */
  look() {
    const { settings: s, keys, now } = this, h = ((this.hour % 24) + 24) % 24;
    let i = keys.findIndex((k) => k.at > h); if (i < 0) i = 0;
    const b = keys[i], a = keys[(i + keys.length - 1) % keys.length], gap = ((b.at - a.at) + 24) % 24 || 24, t = smooth(0, 1, (((h - a.at) + 24) % 24) / gap);
    for (const c of COLORS) now[c].lerpColors(a[c], b[c], t);
    for (const n of NUMBERS) now[n] = a[n] + (b[n] - a[n]) * t;
    const isDay = h >= s.sunrise && h < s.sunset, part = isDay ? (h - s.sunrise) / this.long : 1 + (((h - s.sunset) + 24) % 24) / (24 - this.long);
    now.part = isDay ? part : part - 1;                       // the moon follows the same path at night
    now.sunWay = wayAt(part, s.sunHigh, s.skyTurn);
    now.moonWay = wayAt(part + 1, s.sunHigh, s.skyTurn);
    now.way = isDay ? now.sunWay : now.moonWay;
    now.strength = now.shine * smooth(0.0, 0.16, now.way.y);   // close to the horizon the light fades, so the change from sun to moon is not seen
    now.stars = isDay ? 0 : smooth(0.35, 1.5, Math.min(((h - s.sunset) + 24) % 24, ((s.sunrise - h) + 24) % 24));
    now.night = h > 12 ? smooth(s.sunset - 1.0, s.sunset - 0.2, h) : 1 - smooth(s.sunrise - 0.1, s.sunrise + 0.6, h);
    return now;
  }

  /** Every frame, before drawing. `sun` is the light of the scene. Says whether the time has jumped. */
  update(dt, sun, inRoom = false) {
    const s = this.settings, now = this.look(), u = this.sky.look, moved = Math.abs(this.hour - (this.last ?? this.hour)), jumped = this.jumped || (moved > 0.2 && moved < 23.8);
    this.last = this.hour; this.jumped = false;
    this.speed = dt > 0 ? moved / dt : 0;   // hours per second
    now.up.multiplyScalar(now.sky); now.low.multiplyScalar(now.sky);
    u.up.value.copy(now.up); u.low.value.copy(now.low);
    u.under.value.copy(now.low).multiplyScalar(0.35);
    u.glow.value.copy(now.glow).multiplyScalar(now.much);
    u.disc.value.copy(now.light).multiplyScalar(14 * smooth(-0.04, 0.02, now.sunWay.y));
    u.moon.value.set('#e8edff').multiplyScalar(now.stars);
    u.stars.value = now.stars;
    u.sunWay.value.copy(now.sunWay); u.moonWay.value.copy(now.moonWay);
    u.cloudSun.value.copy(now.cloud).multiplyScalar(now.puff); u.cloudSky.value.copy(now.shade).multiplyScalar(now.puff * 0.62 + 0.1);
    this.sky.dome.visible = !inRoom;
    this.sky.update(dt, now.way, s.clouds, this.wind, jumped);
    this.sky.shadows(s.clouds > 0 && !inRoom ? 0.62 : 0, s.clouds);
    shared.cloudWay.value.copy(now.way);
    if (sun) {
      sun.userData.way = now.way; sun.userData.full ??= { color: sun.color.clone(), intensity: sun.intensity };
      sun.color.copy(sun.userData.full.color).multiply(now.light);
      sun.intensity = sun.userData.full.intensity * now.strength;
    }
    shared.nightOn.value = now.night;
    shared.skyNow.value.copy(now.low).lerp(now.up, 0.35).multiplyScalar(1.15 * (1 - 0.8 * now.night));   // from a room with a lamp in it, the night outside looks almost black
    // Far things fade into exactly the color that the sky has behind them.
    shared.hazeSky.value.copy(now.low); shared.hazeSun.value.copy(now.glow).multiplyScalar(now.much * 0.3).add(now.low); shared.hazeWay.value.copy(now.sunWay);
    shared.hazeThick.value = s.realistic && !inRoom ? s.haze * 0.012 : 0;
    // The sky as shiny things see it.
    this.wait = (this.wait ?? 0) - dt;
    if (jumped || (this.wait <= 0 && Math.abs(this.hour - this.shown) > 0.05)) { this.wait = 1.5; this.shown = this.hour; this.reflect(); }
    return jumped;
  }

  reflect() {
    const u = this.sky.look, { environment, scene } = this;
    u.plain.value = 1;
    this.around.update(this.renderer, this.backdrop);
    u.plain.value = 0;
    this.seen = environment.pmrem.fromCubemap(this.cube.texture, this.seen ?? null);
    scene.background = null;
    scene.environment = this.seen.texture;
    scene.environmentRotation.y = 0;
  }

  close() { this.sky.close(); this.seen?.dispose(); this.cube.dispose(); this.backdrop.clear(); shared.nightOn.value = 1; shared.skyNow.value.setRGB(1, 1, 1); }
}

// ---------------------------------------------------------------- the light that bounces around, in parts

const SUNS = [0.045, 0.15, 0.31, 0.5, 0.69, 0.85, 0.955];   // where along the way of the sun
const ROUNDS = 14, FRESH = new Set([0, 1, 2, 4]);            // see bounce.js. Round 0 is the quick first answer
const MOST_OUTSIDE = 420000, MOST_IN_ROOM = 120000;

const RAYS = RAY_SHADER
  .replace('uniform samplerCube sky; uniform mat3 skyTurn; uniform float skyLight, skyBlur;', `uniform int skyKind;\n  ${SKY_PART}`)
  .replace('light = textureLod(sky, skyTurn * way, skyBlur).rgb * skyLight;', 'float above = skyUp(way.y); light = vec3(skyKind == 1 ? above * step(0.0, way.y) : skyKind == 2 ? (way.y > 0.0 ? 1.0 - above : 0.3) : 0.0);');

const PARTS = 6;
const each = (f) => Array.from({ length: PARTS }, (_, i) => f(i));
const MIX = `
  precision highp float; precision highp int; precision highp sampler3D; layout(location = 0) out vec4 result;
  uniform sampler3D ${each((i) => `part${i}`).join(', ')}; uniform vec3 tint[${PARTS}]; uniform int layer, slab;
  vec3 share(int which, vec3 t) { return which == 0 ? t : vec3(which == 1 ? t.r : which == 2 ? t.g : t.b); }   // the light itself, and then for red, green and blue where it comes from
  void main() {
    ivec3 p = ivec3(ivec2(gl_FragCoord.xy), layer); int which = layer / slab;
    vec4 a = texelFetch(part0, p, 0); vec3 sum = a.rgb * share(which, tint[0]);
    ${each((i) => (i ? `if (tint[${i}].r + tint[${i}].g + tint[${i}].b > 0.0) sum += texelFetch(part${i}, p, 0).rgb * share(which, tint[${i}]);` : '')).join('\n    ')}
    result = vec4(sum, a.a);
  }`;

const empty = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
empty.needsUpdate = true;
const v = (value) => ({ value });
const half = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };

/** The bits of a list of numbers, and of how many there are. */
const bitsOf = (list) => { const all = new Float32Array(list.length + 1); all.set(list); all[list.length] = list.length; return new Uint32Array(all.buffer); };

/** Does the work of Bounce (bounce.js) for a scene with day and night. It also knows about rooms: each has a grid of its own, and the one you are in is shown. */
export class DayBounce {
  constructor(renderer) {
    this.renderer = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.camera = new THREE.Camera();
    this.areas = [];
    this.before = [];   // while editing: the light from before the last change, shown until there is a first answer
    this.done = true;
    this.speed = {};
    const add = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, premultipliedAlpha: true };
    const grid = { grid: v(new THREE.Vector3(1, 1, 1)), across: v(1), corner: v(new THREE.Vector3()), cell: v(1) };
    this.rays = pass(RAYS, {
      ...grid, bounceMap: v(empty), bounceCorner: v(new THREE.Vector3()), bounceGrid: v(new THREE.Vector3(1, 1, 1)), bounceCell: v(1), bounceOn: v(0),
      nodes: v(null), things: v(null), mats: v(null), lamps: v(null), nodeCount: v(0), lampCount: v(0),
      toSun: v(new THREE.Vector3(0, 1, 0)), sunColor: v(new THREE.Color(0, 0, 0)), skyKind: v(0), spin: v(new THREE.Matrix3()), dice: v(new THREE.Vector3()),
    }, add);
    this.keep = pass(KEEP_SHADER, { ...grid, layer: v(0), sum0: v(null), sum1: v(null), sum2: v(null), sum3: v(null) });
    this.mixer = pass(MIX, { ...Object.fromEntries(each((i) => [`part${i}`, v(empty)])), tint: v(each(() => new THREE.Vector3())), layer: v(0), slab: v(1) });
  }

  /** The graphics card can already make its programs ready while the models are still being read. */
  warm() {
    if (this.warmed) return;
    this.warmed = true;
    const { renderer, quad } = this, target = new THREE.WebGLRenderTarget(1, 1, { ...half, count: 4 }), before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    for (const material of [this.rays, this.keep, this.mixer]) { quad.material = material; renderer.compile(quad, this.camera); }
    renderer.setRenderTarget(before);
    target.dispose();
  }

  /** `places`: [{ room, objects }], the first one is outside with room null. */
  async open(places, daylight, wait = null, shade = []) {
    const { settings } = daylight;
    this.stop();
    const areas = places.map(({ room, objects }) => this.survey(room, objects, room ? [] : shade, settings)).filter(Boolean), name = areas.map((a) => a.name).join(' | ');
    this.daylight = daylight;
    if (name === this.name && this.areas.length) {   // nothing changed: go on where it stopped
      for (const a of areas) this.forget(a);
      this.areas.forEach((a, i) => { a.room = areas[i].room; });
      this.show(this.area?.room ?? null, true);
      this.done = false;
      this.next();
      return true;
    }
    this.name = name;
    const before = wait ? [] : (this.before.length ? this.before : this.areas).filter((a) => a.shown);
    for (const a of [...this.before, ...this.areas]) if (!before.includes(a)) this.forget(a);
    this.before = before;
    this.areas = areas;
    this.area = null;
    if (!areas.length) { this.close(); return false; }
    this.done = false;
    this.next();
    if (wait) {
      // First a rough answer for everything. If that was quick, make it finer until about one second has gone. The rest follows during the game.
      const began = performance.now();
      while (!this.done && (!this.rough || performance.now() - began < 1000)) {
        const piece = performance.now();
        do this.measure(24); while (!this.done && !this.rough && performance.now() - piece < 40);   // a pause costs time too, so there are not too many
        await wait();
      }
    }
    this.show(null, true);
    return true;
  }

  /** The bounds of what is lit outside. */
  get bounds() { return this.areas.find((a) => !a.room)?.bounds ?? null; }

  /** Reads one place: the level outside, or one room. */
  survey(room, objects, shade, settings) {
    const { things, low, high, mats, lamps, bounds } = collect(objects, shade, room ? {} : { coarsest: 1, most: MOST_OUTSIDE });
    if (!things.length || bounds.isEmpty()) return null;
    const { nodes, order } = buildTree(low, high), sorted = new Float32Array(things.length);
    order.forEach((from, i) => sorted.set(things.subarray(from * EACH, (from + 1) * EACH), i * EACH));
    const kinds = { always: lamps.filter((l) => l.when !== 'night').flatMap(lampNumbers), night: lamps.filter((l) => l.when === 'night').flatMap(lampNumbers) };
    const box = bounds.clone().expandByScalar(room ? 0.25 : 0.6), size = box.getSize(new THREE.Vector3());
    if (!room) size.y += 2.5;   // some air above the highest wall
    const cell = room ? cellFor(size, 0.22, MOST_IN_ROOM) : cellFor(size, 0.45, MOST_OUTSIDE), grid = size.clone().divideScalar(cell).ceil(), points = grid.x * grid.y * grid.z;
    const across = Math.min(2048, Math.ceil(Math.sqrt(points) / 32) * 32);
    const sets = [{ kind: 'up' }, { kind: 'low' }, ...SUNS.map((part) => ({ kind: 'sun', part, way: wayAt(part, settings.sunHigh, settings.skyTurn) })), ...Object.keys(kinds).filter((k) => kinds[k].length).map((kind) => ({ kind }))].map((s) => ({ ...s, rounds: 0, atlas: null }));
    let a = 7; for (const list of [things, mats.flatMap((m) => [m.r, m.g, m.b]), kinds.always, kinds.night, [settings.sunHigh, settings.skyTurn, cell]]) for (const n of bitsOf(list)) { a = Math.imul(a ^ n, 2654435761); a ^= a >>> 15; }
    return {
      room, sets, grid, cell, across, down: Math.ceil(points / across), corner: box.min.clone(), bounds, name: `${a >>> 0}`, layers: (grid.y + 2) * 4, at: 0, shown: null,
      nodeCount: nodes.length / 8, tables: { nodes: table(nodes), things: table(sorted), mats: table(mats.flatMap((m) => [m.r, m.g, m.b, 1])), always: table(kinds.always), night: table(kinds.night) }, counts: { always: kinds.always.length / 20, night: kinds.night.length / 20 },
    };
  }

  atlas({ grid, layers }) { return new THREE.WebGL3DRenderTarget(grid.x, grid.z, layers, { ...half, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); }

  forget(area) {
    for (const t of Object.values(area.tables)) t.dispose();
    for (const s of area.sets) s.atlas?.dispose();
    area.shown?.dispose();
  }

  // ---- working it out

  /** Which part comes next? First a rough answer for all of them, then what counts most at this hour, in the place you are in. */
  next() {
    const weigh = ({ area, set }) => (set.rounds ? 0 : 1000) + (area === this.area ? 10 : 0) + (this.recipe().find((r) => r.set(area) === set)?.counts ?? 0);
    const open = this.areas.flatMap((area) => area.sets.filter((set) => set.rounds < ROUNDS).map((set) => ({ area, set }))).sort((a, b) => weigh(b) - weigh(a));
    this.rough = !open.some(({ set }) => !set.rounds);
    if (this.rough && this.before.length) { for (const a of this.before) this.forget(a); this.before = []; }
    if (!open.length) { this.finish(); return; }
    const { area, set } = open[0], { uniforms: u } = this.rays;
    if (this.sums && (this.sums.width !== area.across || this.sums.height !== area.down)) { this.sums.dispose(); this.sums = null; }
    this.sums ??= new THREE.WebGLRenderTarget(area.across, area.down, { ...half, count: 4 });
    this.job = { area, set, round: set.rounds, until: set.rounds ? ROUNDS : area.room ? ROUNDS * 2 : 1, atlas: this.atlas(area) };
    this.at = 0;
    const fill = (values) => { for (const [name, value] of Object.entries(values)) u[name].value = value; };
    fill({ grid: area.grid, across: area.across, corner: area.corner, cell: area.cell, bounceGrid: area.grid, bounceCorner: area.corner, bounceCell: area.cell, bounceMap: set.atlas?.texture ?? empty, bounceOn: set.atlas ? 1 : 0 });
    const kind = set.kind === 'night' ? 'night' : 'always';
    fill({ nodes: area.tables.nodes, things: area.tables.things, mats: area.tables.mats, nodeCount: area.nodeCount, lamps: area.tables[kind], lampCount: set.kind === kind ? area.counts[kind] : 0 });
    u.skyKind.value = set.kind === 'up' ? 1 : set.kind === 'low' ? 2 : 0;
    u.sunColor.value.setScalar(set.kind === 'sun' ? 1 : 0);
    if (set.way) u.toSun.value.copy(set.way);
    this.sums.textures.forEach((t, i) => { this.keep.uniforms[`sum${i}`].value = t; });
    this.nextRound();
  }

  nextRound() {
    const { renderer, rays: { uniforms: u }, job: { round } } = this;
    if (FRESH.has(round)) { renderer.setRenderTarget(this.sums); const alpha = renderer.getClearAlpha(); renderer.setClearColor(0, 0); renderer.clear(); renderer.setClearColor(0, alpha); renderer.setRenderTarget(null); }
    u.dice.value.set(halton(round, 2), halton(round, 3), halton(round, 5));
    u.spin.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(halton(round, 7) * 6.28, halton(round, 11) * 6.28, halton(round, 13) * 6.28)));
  }

  /** Sends the rays for some lines of points. */
  trace(lines) {
    const { renderer, sums, job } = this, { area } = job;
    lines = Math.min(lines, area.down - this.at);
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    sums.scissorTest = true;
    sums.scissor.set(0, this.at, area.across, lines);
    renderer.setRenderTarget(sums);
    this.quad.material = this.rays;
    renderer.render(this.quad, this.camera);
    sums.scissorTest = false;
    renderer.setRenderTarget(null);
    renderer.autoClear = clear;
    this.at += lines;
    if (this.at < area.down) return;
    this.quad.material = this.keep;
    for (let i = 0; i < area.layers; i++) { this.keep.uniforms.layer.value = i; renderer.setRenderTarget(job.atlas, i); renderer.render(this.quad, this.camera); }
    renderer.setRenderTarget(null);
    this.at = 0;
    job.round++;
    this.rays.uniforms.bounceMap.value = job.atlas.texture; this.rays.uniforms.bounceOn.value = 1;
    if (job.round < job.until) { this.nextRound(); return; }
    job.set.atlas?.dispose();
    job.set.atlas = job.atlas;
    job.set.rounds = job.round;
    area.at = 0; area.stale = area.layers;   // mix it in, a little per frame
    this.job = null;
    this.next();
  }

  get kind() { return `${this.job.area.room ? 'room' : 'out'} ${this.job.set.kind}`; }
  portion(ms) { return Math.max(1, Math.min(Math.floor((this.speed[this.kind] ?? 4) * ms), this.job.area.down - this.at)); }

  /** Does a piece of about this many milliseconds, waits for it, and learns how fast this computer is. */
  measure(ms) {
    const { kind, sums } = this, began = performance.now(), many = (this.speed[kind] ?? 4) * ms;
    let lines = 0;
    do { const n = this.portion(ms); this.trace(n); lines += n; } while (lines < many && this.job && this.kind === kind);   // a small room is done many times over in one piece
    if (this.sums === sums && sums) this.renderer.readRenderTargetPixels(sums, 0, 0, 1, 1, new Uint16Array(4), undefined, 0);
    const took = Math.max(0.05, performance.now() - began), speed = lines / took;
    this.speed[kind] = took < ms * 0.6 && lines < 400 ? Math.max(speed, (this.speed[kind] ?? 4) * 2) : speed;
  }

  /** Goes on for about this many milliseconds. */
  step(ms) { if (!this.done) this.trace(this.portion(ms)); }

  finish() { this.sums?.dispose(); this.sums = null; this.done = true; this.unhook(); }
  stop() { this.job?.atlas.dispose(); this.job = null; this.finish(); }
  unhook() { for (const material of [this.rays, this.keep, this.mixer]) for (const u of Object.values(material.uniforms)) if (u.value?.isTexture) u.value = u.value.isData3DTexture || u.value.is3DTexture || material === this.mixer ? empty : null; this.rays.uniforms.bounceMap.value = empty; }

  // ---- mixing the parts for this hour

  /** How much of each part there is now: [{ set(area), tint, counts }]. */
  recipe() {
    const { now, settings } = this.daylight, ambient = settings.ambient, full = this.daylight.sun?.userData.full, list = [];
    const color = (c, k) => new THREE.Vector3(c.r, c.g, c.b).multiplyScalar(k), of = (test) => (area) => area.sets.find(test);
    const put = (tint, test, inside = false) => list.push({ tint, set: of(test), counts: tint.x + tint.y + tint.z, inside });
    put(color(now.up, ambient), (s) => s.kind === 'up');
    put(color(now.low, ambient), (s) => s.kind === 'low');
    let i = SUNS.findIndex((p) => p > now.part); if (i < 0) i = SUNS.length; const a = Math.max(0, i - 1), b = Math.min(SUNS.length - 1, i), t = a === b ? 0 : (now.part - SUNS[a]) / (SUNS[b] - SUNS[a]);
    const power = (full?.intensity ?? 2.6) * now.strength;
    put(color(now.light, power * (1 - t)), (s) => s.part === SUNS[a]);
    if (b !== a) put(color(now.light, power * t), (s) => s.part === SUNS[b]);
    put(new THREE.Vector3(1, 1, 1).multiplyScalar(now.night), (s) => s.kind === 'night', true);
    put(new THREE.Vector3(1, 1, 1), (s) => s.kind === 'always', true);
    return list;
  }

  /** Paints some layers of the grid that is shown. */
  blend(area, layers) {
    const { renderer, mixer: { uniforms: u } } = this, bright = area.room?.bright ?? 1, parts = this.recipe().map((r) => ({ tint: r.inside ? r.tint : r.tint.multiplyScalar(bright), atlas: r.set(area)?.atlas })).filter((p) => p.atlas), before = renderer.getRenderTarget();
    area.shown ??= this.atlas(area);
    for (let i = 0; i < PARTS; i++) { u[`part${i}`].value = parts[i]?.atlas.texture ?? empty; if (parts[i]) u.tint.value[i].copy(parts[i].tint); else u.tint.value[i].set(0, 0, 0); }
    u.slab.value = area.layers / 4;
    this.quad.material = this.mixer;
    for (let n = Math.min(layers, area.layers); n > 0; n--) { u.layer.value = area.at; renderer.setRenderTarget(area.shown, area.at); renderer.render(this.quad, this.camera); area.at = (area.at + 1) % area.layers; }
    renderer.setRenderTarget(before);
  }

  /** Shows the light of the place the camera is in. */
  show(room, all = false) {
    const here = (list) => list.find((a) => a.room?.object === room?.object), area = here(this.before) ?? here(this.areas) ?? null, changed = area !== this.area;
    this.area = area;
    if (!area?.sets.some((s) => s.atlas)) { shared.bounceOn.value = 0; this.area = null; return; }
    if (all || changed) this.blend(area, 1e6);
    shared.bounceMap.value = area.shown.texture;
    shared.bounceCorner.value.copy(area.corner); shared.bounceGrid.value.copy(area.grid); shared.bounceCell.value = area.cell;
    shared.bounceOn.value = 1;
  }

  /** Every frame. The quicker the time goes, the more is mixed anew. */
  update(room, jumped, speed) {
    this.show(room, jumped);
    if (this.area && !jumped) this.blend(this.area, speed > 0.08 ? 1e6 : 12);
  }

  /** Another scene comes. What was worked out is kept: if it is the same one again, everything is there at once. */
  close() { this.stop(); shared.bounceOn.value = 0; shared.bounceMap.value = null; }
}
