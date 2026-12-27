// Turns scene JSON into three.js objects. Used by both the editor and the running game,
// so what you see while editing is what you get when you press Play.
import * as THREE from 'three';
import { withDefaults, withSettings } from './schema.js';
import { findPart } from './assets.js';
import { Particles } from './particles.js';
import { roundedShape } from './shapes.js';
import { HELD_SLICE, isRealistic } from './shading.js';
import { helperOf, inWind } from './plants.js';
import { fineDetail } from './detail.js';
import { drawOrder } from './ground.js';
import { Limbs } from './limbs.js';

const RAD = Math.PI / 180;
const geometries = new Map();

function ramp() {
  // A 1x1x1 wedge: low at +z, high at -z.
  const shape = new THREE.Shape([new THREE.Vector2(-0.5, -0.5), new THREE.Vector2(0.5, -0.5), new THREE.Vector2(-0.5, 0.5)]);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  g.translate(0, 0, -0.5);
  g.rotateY(-Math.PI / 2);
  return g;
}

const GEOMETRY = {
  box: () => new THREE.BoxGeometry(1, 1, 1),
  sphere: () => new THREE.SphereGeometry(0.5, 40, 24),
  capsule: () => new THREE.CapsuleGeometry(0.5, 1, 10, 28),
  cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 40),
  cone: () => new THREE.ConeGeometry(0.5, 1, 40),
  plane: () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  ramp,
  torus: () => new THREE.TorusGeometry(0.4, 0.12, 20, 48),
};

export function geometry(shape) {
  if (!geometries.has(shape)) geometries.set(shape, (GEOMETRY[shape] ?? GEOMETRY.box)());
  return geometries.get(shape);
}

function textTexture(text, color) {
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  const font = '600 96px "Segoe UI", system-ui, sans-serif';
  const lines = String(text).split('\n');
  g.font = font;
  canvas.width = Math.max(8, Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))) + 24);
  canvas.height = lines.length * 120;
  g.font = font;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, canvas.width / 2, 60 + i * 120));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** For what the player holds: drawn in front of everything, so it never pokes into a wall. Not while editing. */
let playing = false;
export const startPlaying = () => { playing = true; };
// Shadows of everything with a skeleton. Sharing one material with plain things would mean setting it up again at every change between them.
// The shadow of things with bones. One for each number of shapes they can change into, or the graphics card would have to switch at every shirt and shoe.
const bent = new Map(), bentShadow = (shapes) => { if (!bent.has(shapes)) bent.set(shapes, new THREE.MeshDepthMaterial()); return bent.get(shapes); };

// Some things need a material of their own kind: "held" is drawn in front of everything, "whole" does not open up for the one you look at (see shading.js).
const others = { held: new WeakMap(), whole: new WeakMap() };
function lookAs(mesh, kind) {
  const all = others[kind], other = (m) => {
    if (!all.has(m)) { const own = m.clone(); own.userData = { ...m.userData, [kind]: true }; all.set(m, own); }
    return all.get(m);
  };
  mesh.material = Array.isArray(mesh.material) ? mesh.material.map(other) : other(mesh.material);
}
function hold(mesh) {
  lookAs(mesh, 'held');
  mesh.castShadow = false;
  mesh.onBeforeRender = (renderer) => renderer.getContext().depthRange(0, HELD_SLICE);
  mesh.onAfterRender = (renderer) => renderer.getContext().depthRange(0, 1);
}

export function buildMesh(data, assets, group) {
  const m = withDefaults('mesh', data);
  const see = { transparent: m.opacity < 1, opacity: m.opacity };

  if (m.shape === 'model') {
    const holder = new THREE.Group();
    const attach = (model) => {
      if (!model || holder.userData.gone) return;
      if (m.part) choosePart(model.scene, m);
      if (m.show) showOnly(model.scene, m.show);
      if (m.colors) recolor(model.scene, m.colors);
      const fine = m.detail && [assets.texture(m.detail), assets.companions(m.detail).normal];
      model.scene.traverse((o) => {
        if (helperOf(o.name)) o.visible = false;   // for physics, for light, or for when it is far away
        if (!o.isMesh) return;
        if (fine && !helperOf(o.name)) fineDetail(o, ...fine, m.detailTile);
        if (m.wind > 0) inWind(o, m.wind);
        o.castShadow = m.castShadow && ![o.material].flat().some((k) => k.userData.glowAt === 'day');   // the view behind a window lets the sun in
         o.receiveShadow = m.receiveShadow;
        // Arms and legs can reach outside the pose the model was made in. Leave room, or it vanishes at the edge of the screen.
        if (o.isSkinnedMesh) {
          const known = o.geometry.userData;   // measured once: every copy shares its geometry
          if (!known.reach) { o.computeBoundingSphere(); known.reach = o.boundingSphere; known.reach.radius *= 1.4; }
          o.boundingSphere = known.reach.clone();
          if (!o.material.alphaTest) o.customDepthMaterial = bentShadow(o.geometry.morphAttributes.position?.length ?? 0);
        }
        if (m.held && playing) hold(o); else if (m.whole && playing) lookAs(o, 'whole');
      });
      holder.add(model.scene);
      const mixer = new THREE.AnimationMixer(model.scene);
      group.userData.animation = { mixer, clips: model.animations, current: null, limbs: new Limbs(group, model.scene) };
      if (m.animation && playAnimation(group, m.animation) && !playing) mixer.update(0);   // while editing: how the animation begins
      group.userData.onModel?.();
    };
    if (m.model) {
      const now = assets.modelNow(m.model, m.part);
      if (now) attach(now); else assets.model(m.model, m.part).then(attach);
    }
    return holder;
  }

  if (m.shape === 'text') {
    const map = textTexture(m.text, m.color);
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: m.opacity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(map.image.width / map.image.height * (map.image.height / 120), map.image.height / 120), material);
    mesh.userData.owned = true;
    return mesh;
  }

  const tile = m.texture ? m.tile : 0, repeat = m.shape === 'sprite' || tile > 0 ? 1 : m.repeat;
  const map = m.texture ? assets.texture(m.texture, repeat) : null;

  if (m.shape === 'sprite') {
    return new THREE.Sprite(new THREE.SpriteMaterial({ color: m.color, map, transparent: true, opacity: m.opacity, alphaTest: 0.02 }));
  }

  const material = new THREE.MeshStandardMaterial({ color: m.color, map, roughness: m.roughness, metalness: m.metalness, ...see });
  if (map) dressMaterial(material, m, assets.companions(m.texture, repeat));
  if (m.glow > 0) { material.emissive.set(m.color); material.emissiveIntensity = m.glow; material.emissiveMap ??= map; material.userData.glowAt = m.glowAt; }
  if (m.shape === 'plane') material.side = THREE.DoubleSide;
  const own = (m.bevel > 0 && ['box', 'cylinder'].includes(m.shape)) || tile > 0;
  const mesh = new THREE.Mesh(own ? roundedShape(m, group, geometry(m.shape)) : geometry(m.shape), material);
  mesh.userData.ownGeometry = own;
  mesh.castShadow = m.castShadow;
  mesh.receiveShadow = m.receiveShadow;
  // Let the sunny side throw the shadow. Otherwise light creeps in where a roof rests on a wall.
  if (isRealistic() && m.shape !== 'plane') material.shadowSide = THREE.FrontSide;
  if (m.held && playing) hold(mesh); else if (m.whole) material.userData.whole = true;
  return mesh;
}

/** Keeps one of the things in a model file, in the middle of the object. */
function choosePart(scene, { model, part }) {
  const one = findPart(scene, part);
  if (!one) { console.warn(`"${model}" has no part called "${part}". It has: ${scene.children.map((c) => c.name).join(', ')}`); return; }
  scene.clear();
  scene.add(one);
  one.position.set(0, 0, 0);
}

/** Of a model with exchangeable parts, such as a person with many kinds of clothes, only the named ones are shown. A script can show others: object.part('Hat').visible = true. */
function showOnly(scene, names) {
  const keep = new Set();
  for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
    const part = findPart(scene, name);
    part?.traverse((o) => keep.add(o));
    for (let o = part; o; o = o.parent) keep.add(o);
  }
  const visit = (o) => { for (const c of o.children) { let shape = false; if (!c.isBone) c.traverse((k) => { shape ||= k.isMesh; }); if (shape && !keep.has(c)) c.visible = false; else visit(c); } };
  visit(scene);
}

/** "Hair #5a3a28, Coat #3f9a94": these materials get another color. Copies with the same colors share their materials, so that they can still be drawn together. */
const recolored = new WeakMap();
function recolor(scene, colors) {
  const wanted = new Map([...colors.matchAll(/([^,#]+?)\s*:?\s*(#[0-9a-f]{3,8})/gi)].map(([, name, color]) => [name.trim().toLowerCase(), color]));
  const other = (material) => {
    const color = wanted.get(material.name.toLowerCase());
    if (!color) return material;
    if (!recolored.has(material)) recolored.set(material, new Map());
    const made = recolored.get(material);
    if (!made.has(color)) { const copy = material.clone(); copy.color.set(color); made.set(color, copy); }
    return made.get(color);
  };
  scene.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(other) : other(o.material); });
}

/** Adds bumps, shine and shade from the pictures that go with the main one. */
function dressMaterial(material, m, { normal, orm, rough, metal, ao, glow }) {
  material.normalMap = normal ?? null;
  material.roughnessMap = rough ?? orm ?? null;
  material.metalnessMap = metal ?? orm ?? null;
  material.aoMap = ao ?? orm ?? null;
  // With pictures for them, the picture decides. The settings make everything a bit more or less rough.
  if (material.roughnessMap) material.roughness = Math.min(1, m.roughness / 0.8);
  if (material.metalnessMap) material.metalness = 1;
  if (glow) { material.emissiveMap = glow; material.emissive.set('#ffffff'); material.emissiveIntensity = 1; }
}

function findClip(a, name) {
  const clip = a.clips.find((c) => c.name === name) ?? a.clips.find((c) => c.name.toLowerCase().includes(String(name).toLowerCase()));
  if (clip) return clip;
  a.warned ??= new Set();
  if (!a.warned.has(name)) console.warn(`No animation called "${name}". This model has: ${a.clips.map((c) => c.name).join(', ') || 'none'}`);
  a.warned.add(name);
  return null;
}

/** One frame of animation: the whole body, then what plays on some limbs only. */
export function animate(group, dt) {
  const a = group.userData.animation;
  if (!a) return;
  a.limbs.restore();
  a.mixer.update(dt);
  a.limbs.apply(dt);
}

/** `only` is a bone: then just this bone and what hangs on it plays the animation, on top of what the rest of the body does. */
export function playAnimation(group, name, { loop = true, fade = 0.2, fadeOut, speed = 1, again = false, only = null } = {}) {
  const a = group.userData.animation, clip = a && name && findClip(a, name);
  if (only && a && (clip || !name)) return a.limbs.play(clip, only, { loop, fade, fadeOut, speed, again });
  if (!clip) return false;
  const action = a.mixer.clipAction(clip);
  if (a.mix) {   // from a mixture to a single animation
    for (const m of a.mix.values()) if (m.action !== action) m.action.fadeOut(fade);
    a.mix = null;
    a.current = null;
  }
  action.timeScale = speed;
  if (a.current === action && !again && (loop || action.isRunning())) return true;
  action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.setEffectiveWeight(1);
  action.clampWhenFinished = !loop;
  if (a.current && a.current !== action) a.current.fadeOut(fade);
  action.fadeIn(a.current || a.mixed ? fade : 0).play();
  a.current = action;
  return true;
}

/** Plays several animations at once and in step, for example { Run: 0.7, Limp: 0.3 }. Call it every frame with the amounts you want. */
export function mixAnimations(group, amounts, { fade = 0.15, speed = 1 } = {}, dt = 0) {
  const a = group.userData.animation;
  if (!a) return false;
  if (!a.mix) {
    a.current?.fadeOut(fade);
    a.arrived = a.current ? 0 : 1;   // the mixture comes in as fast as the single animation goes
    a.current = null;
    a.mix = new Map();
    a.step = 0;
    a.mixed = true;
  }
  const fresh = !a.mix.size;
  for (const name in amounts) {
    if (a.mix.has(name)) continue;
    const clip = findClip(a, name);
    if (!clip) continue;
    const action = a.mixer.clipAction(clip).reset().setLoop(THREE.LoopRepeat, Infinity).play();
    action.timeScale = 0;   // the time is set below, so that feet of different animations touch the ground together
    a.mix.set(name, { action, long: Math.max(0.01, clip.duration), amount: fresh ? Math.max(0, amounts[name]) : 0 });
  }
  const ease = fade > 0 ? Math.min(1, dt / fade) : 1;
  a.arrived = Math.min(1, a.arrived + ease);
  let total = 0, long = 0;
  for (const [name, m] of a.mix) {
    m.amount += (Math.max(0, amounts[name] ?? 0) - m.amount) * ease;
    total += m.amount;
    long += m.amount * m.long;
  }
  if (total < 1e-4) return true;
  a.step = (((a.step + dt * speed * total / long) % 1) + 1) % 1;
  for (const m of a.mix.values()) {
    m.action.enabled = true;
    m.action.setEffectiveWeight(m.amount / total * a.arrived);
    m.action.time = a.step * m.long;
  }
  return true;
}

function buildLight(data) {
  const l = withDefaults('light', data);
  let light;
  if (l.type === 'sun') {
    light = new THREE.DirectionalLight(l.color, l.intensity * 2.6);
    const c = light.shadow.camera;
    c.left = c.bottom = -35; c.right = c.top = 35; c.near = 1; c.far = 220;
    light.shadow.mapSize.set(4096, 4096);
    light.shadow.normalBias = isRealistic() ? 0.045 : 0.02;
    if (isRealistic()) light.shadow.radius = 3;
  } else if (l.type === 'spot') {
    light = new THREE.SpotLight(l.color, l.intensity * 60, l.range, l.angle * RAD, 0.35, 1.6);
    light.target.position.set(0, 0, -1);
    light.add(light.target);
    light.shadow.mapSize.set(1024, 1024);
  } else {
    light = new THREE.PointLight(l.color, l.intensity * 30, l.range, 1.6);
    light.shadow.mapSize.set(512, 512);
  }
  light.shadow.bias = l.type === 'sun' && isRealistic() ? -0.00008 : -0.0004;   // realistic shadows follow the slope of the ground themselves (see shading.js)
  light.castShadow = l.shadows;
  return light;
}

function dispose(object) {
  object.userData.gone = true;
  object.removeFromParent();
  object.traverse?.((o) => {
    if (o.isLight) o.dispose?.();
    if (o.userData.ownGeometry) o.geometry.dispose();
    if (o.userData.tinted) for (const m of [o.material].flat()) m.dispose();
    if (o.userData.owned) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); }
  });
}

/** Creates the empty three.js group for an object, positioned but without any parts. */
export function createNode(data) {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  group.userData = { id: data.id, parts: {} };
  setTransform(group, data);
  return group;
}

export function setTransform(group, data) {
  group.name = data.name ?? data.id;
  group.position.fromArray(data.position ?? [0, 0, 0]);
  const [x, y, z] = data.rotation ?? [0, 0, 0];
  group.rotation.set(x * RAD, y * RAD, z * RAD, 'YXZ');
  group.scale.fromArray(data.scale ?? [1, 1, 1]);
  group.visible = data.visible !== false;
}

/** (Re)builds the visible parts of an object: shape, light, camera, particles. With `lamps`, a point light borrows one of those. */
export function setParts(group, data, assets, root, lamps = null) {
  clearParts(group);
  const parts = group.userData.parts;
  if (data.mesh) group.add(parts.mesh = buildMesh(data.mesh, assets, group));
  const l = data.light && withDefaults('light', data.light);
  if (lamps && l?.type === 'point' && !l.shadows) {
    const lamp = lamps.add({ at: group, color: l.color, brightness: l.intensity, range: l.range });
    parts.lamp = { remove: () => lamps.remove(lamp) };
  } else if (data.light) {
    parts.light = buildLight(data.light);
    // A sun lives at the scene root and follows the view, so shadows are always sharp near the camera.
    if (parts.light.isDirectionalLight) root.add(parts.light, parts.light.target);
    else group.add(parts.light);
  }
  if (data.camera) {
    const c = withDefaults('camera', data.camera);
    group.add(parts.camera = new THREE.PerspectiveCamera(c.fov, 1, 0.05, c.far));
    parts.camera.userData.active = c.active;
  }
  if (data.particles) {
    parts.particles = new Particles(withDefaults('particles', data.particles), assets);
    root.add(parts.particles.points);
  }
}

/** `linger` gets particles that are still in the air, so smoke does not vanish together with the rocket it came from. */
/** Lays a colour over all that an object shows. Models share their materials, so the first time it gets its own. */
export function tintNode(group, color, amount) {
  const { mesh } = group.userData.parts, parts = [];
  if (!group.userData.tint) {
    if (!amount) return;
    mesh?.traverse((o) => { if (o.isMesh && o.material) parts.push(o); });
    if (!parts.length) return;   // still loading
    const tint = group.userData.tint = { value: new THREE.Vector4() };
    const own = (m) => { const copy = m.clone(); copy.userData = { ...m.userData, tint }; return copy; };
    for (const o of parts) { o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material); o.userData.tinted = true; }
  }
  const c = new THREE.Color(color);
  group.userData.tint.value.set(c.r, c.g, c.b, amount);
}

export function clearParts(group, linger = null) {
  const parts = group.userData.parts;
  group.userData.animation = group.userData.tint = null;
  if (parts.mesh) dispose(parts.mesh);
  for (const part of [parts.ground, parts.water]) if (part) { part.removeFromParent(); part.geometry.dispose(); part.material.dispose(); }
  if (parts.light) { parts.light.target?.removeFromParent(); dispose(parts.light); }
  parts.lamp?.remove();
  if (parts.camera) parts.camera.removeFromParent();
  if (parts.particles) { if (linger && parts.particles.live.length) linger.add(parts.particles); else parts.particles.dispose(); }
  group.userData.parts = {};
}

const dir = new THREE.Vector3();
const quat = new THREE.Quaternion();

export function isShown(group) {
  for (let o = group; o; o = o.parent) if (!o.visible && !o.userData.inCrowd) return false;   // in a crowd: it is there, but drawn together with others (batch.js)
  return true;
}

/** Per-frame upkeep for one object: sun position and particles. The editor also lets it do the animations. */
export function tickNode(group, dt, focus, moves = true) {
  const { parts, animation } = group.userData;
  if (animation && moves) { animate(group, dt); animation.limbs.swing(dt); }
  if (parts.light?.isDirectionalLight) {
    const sun = parts.light;
    if (sun.userData.way) dir.copy(sun.userData.way).negate(); else dir.set(0, 0, -1).applyQuaternion(group.getWorldQuaternion(quat));   // with day and night the hour decides (daylight.js)
    // Snap so the shadow edges do not shimmer as the camera moves.
    sun.target.position.set(Math.round(focus.x / 2) * 2, Math.round(focus.y / 2) * 2, Math.round(focus.z / 2) * 2);
    sun.position.copy(sun.target.position).addScaledVector(dir, -110);
    sun.visible = isShown(group);
  }
  if (parts.particles) parts.particles.update(dt, group, isShown(group));
}

/** Sky, sky light and fog. */
export class Environment {
  constructor(renderer, scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.key = '';
  }

  apply(settings) {
    const s = withSettings(settings);
    this.scene.environmentIntensity = s.ambient;
    this.scene.fog = s.fog ? new THREE.Fog(s.fogColor, s.fogNear, s.fogFar) : null;
    this.scene.backgroundRotation.y = s.skyTurn * RAD;
    this.scene.environmentRotation.y = this.seen ? 0 : s.skyTurn * RAD;
    const picture = s.skyPicture && this.assets;
    const key = picture ? s.skyPicture : s.skyTop + s.skyHorizon + s.skyGround;
    if (key === this.key) return;
    this.key = key;
    // While a picture loads, the plain colors are there.
    this.show(this.gradient(s));
    if (picture) {
      const url = this.assets.resolve(s.skyPicture);
      this.assets.track(new THREE.ImageLoader().setCrossOrigin('anonymous').loadAsync(url).then((image) => {
        if (this.key !== key) return;
        const sky = new THREE.Texture(image);
        sky.colorSpace = THREE.SRGBColorSpace;
        sky.needsUpdate = true;
        this.show(sky);
      }, () => console.error(`Could not load the sky picture "${s.skyPicture}"`)));
    }
  }

  show(sky) {
    sky.mapping = THREE.EquirectangularReflectionMapping;
    this.close();
    this.scene.background = this.picture = sky;
    this.light = this.pmrem.fromEquirectangular(sky);
    this.scene.environment = this.light.texture;
    this.scene.environmentRotation.y = this.scene.backgroundRotation.y;
  }

  /**
   * Lets shiny things reflect the level itself, seen from this spot, instead of only the sky. Without a spot it is still only the
   * sky, but in the same size: that size is built into every shader, and changing it later would mean making them all again.
   */
  reflect(spot = null) {
    const from = spot ? this.scene : new THREE.Scene();
    if (!spot) { from.background = this.picture; from.backgroundRotation.copy(this.scene.backgroundRotation); }
    const seen = this.pmrem.fromScene(from, 0, 0.1, 1000, { size: 256, ...(spot && { position: spot }) });
    this.seen?.dispose();
    this.seen = seen;
    this.scene.environment = seen.texture;
    this.scene.environmentRotation.y = 0;   // the sky in this picture is turned already
  }

  close() {
    this.picture?.dispose(); this.light?.dispose(); this.seen?.dispose();
    this.picture = this.light = this.seen = null;
  }

  gradient(s) {
    const canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 512;
    const g = canvas.getContext('2d');
    const gradient = g.createLinearGradient(0, 0, 0, 512);
    gradient.addColorStop(0, s.skyTop);
    gradient.addColorStop(0.2, s.skyTop);
    gradient.addColorStop(0.495, s.skyHorizon);
    gradient.addColorStop(0.52, s.skyGround);
    gradient.addColorStop(1, s.skyGround);
    g.fillStyle = gradient;
    g.fillRect(0, 0, 16, 512);
    const sky = new THREE.CanvasTexture(canvas);
    sky.colorSpace = THREE.SRGBColorSpace;
    return sky;
  }
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setTransparentSort(drawOrder);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  return renderer;
}

/** Parents come before children, so nodes can be attached in order. */
export function parentsFirst(objects) {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const done = new Set();
  const out = [];
  const visit = (o) => {
    if (done.has(o.id)) return;
    done.add(o.id);
    if (o.parent && byId.has(o.parent)) visit(byId.get(o.parent));
    out.push(o);
  };
  objects.forEach(visit);
  return out;
}
