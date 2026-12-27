// Keeps everything outdoors together: the ground, water and plants of a scene, the wind, haze, and shadows far away.
// Used by the running game and by the editor.
import * as THREE from 'three';
import { withDefaults, withSettings } from './schema.js';
import { Ground, clock, groundMaterial, groundPictures, waterMesh } from './ground.js';
import { Crowd, Meadow, breeze, findSpots, helperOf, matrixAt, sortMeshes } from './plants.js';
import { shared } from './shading.js';

const NEAR = [1, 0.9, 0.75, 0.55, 0.4], SHARE = [1, 0.85, 0.6, 0.4, 0.25];   // how far and how thick plants are shown, for each quality step
const isOutdoor = (data) => data.ground || data.land || data.plants || data.water;
const shown = (node) => { for (let o = node; o; o = o.parent) if (!o.visible) return false; return true; };

const v = new THREE.Vector3(), box = new THREE.Box3(), view = new THREE.Frustum(), m4 = new THREE.Matrix4();

/** The sides of a rounded lump, as planes. A point behind all of them is inside. */
function planesOf(geometry, place) {
  const { index, attributes: { position } } = geometry, at = (i) => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(place), out = [];
  for (let i = 0, n = index?.count ?? position.count; i < n; i += 3) { const k = new THREE.Plane().setFromCoplanarPoints(at(i), at(i + 1), at(i + 2)); if (k.normal.lengthSq() > 0.5) out.push(k); }
  return out;
}

/** Solid things where nothing can grow. Finding out is quick, because they are sorted into squares of 4 metres. */
function blockers(objects) {
  const squares = new Map();
  for (const { node, data } of objects) {
    if (!data.body || data.body.trigger || (data.body.type ?? 'static') !== 'static' || !data.mesh || data.ground || ['plane', 'text', 'sprite'].includes(data.mesh.shape)) continue;
    const { mesh } = node.userData.parts;
    if (!mesh || !shown(node)) continue;
    const back = node.matrixWorld.clone().invert(), local = new THREE.Box3(), sides = [];
    if (data.mesh.shape === 'model') {
      m4.copy(back);
      // A rock with a simple shape for physics: use that, because grass can grow right up to it.
      const hulls = [];
      mesh.traverse((o) => { if (o.isMesh && helperOf(o.name) === 'solid') hulls.push(o); });
      if (hulls.length === 1) sides.push(...planesOf(hulls[0].geometry, back.clone().multiply(hulls[0].matrixWorld)));
      mesh.traverse((o) => { if (o.isMesh && (sides.length ? o === hulls[0] : shown(o))) { o.geometry.computeBoundingBox(); local.union(box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(back)); } });
    } else local.set(new THREE.Vector3(-0.5, data.mesh.shape === 'capsule' ? -1 : -0.5, -0.5), new THREE.Vector3(0.5, data.mesh.shape === 'capsule' ? 1 : 0.5, 0.5));
    if (local.isEmpty()) continue;
    const one = { back, place: node.matrixWorld, local, sides, round: ['cylinder', 'sphere', 'capsule', 'cone'].includes(data.mesh.shape), low: 0 };
    box.copy(local).applyMatrix4(node.matrixWorld).expandByScalar(0.3);
    if (box.max.x - box.min.x > 300) continue;
    for (let i = Math.floor(box.min.x / 4); i <= box.max.x / 4; i++) for (let j = Math.floor(box.min.z / 4); j <= box.max.z / 4; j++) { const key = `${i} ${j}`; if (!squares.has(key)) squares.set(key, []); squares.get(key).push(one); }
  }
  const inside = (x, z, y, tall) => (squares.get(`${Math.floor(x / 4)} ${Math.floor(z / 4)}`) ?? []).some(({ back, local, round, sides }) => [0.05, 0.4, 0.9].some((h) => {
    v.set(x, y + h * tall, z).applyMatrix4(back);
    if (!local.containsPoint(v) || sides.some((k) => k.distanceToPoint(v) > 0)) return false;
    return !round || Math.hypot(v.x, v.z) < 0.5;
  }));
  // Something solid within `room` metres, next to the trunk or in the lower branches?
  const near = (x, z, y, room) => {
    for (let i = Math.floor((x - room) / 4); i <= (x + room) / 4; i++) for (let j = Math.floor((z - room) / 4); j <= (z + room) / 4; j++) for (const { back, place, local } of squares.get(`${i} ${j}`) ?? []) for (const h of [0.6, 2.2, 4]) {
      v.set(x, y + h, z).applyMatrix4(back).clamp(local.min, local.max).applyMatrix4(place);
      if (Math.abs(v.y - y - h) < 0.9 && Math.hypot(v.x - x, v.z - z) < room) return true;
    }
    return false;
  };
  return (x, z, y, tall, room = 0) => inside(x, z, y, tall) || (room > 0 && near(x, z, y, room));
}

export class Outdoors {
  constructor(scene, assets) {
    Object.assign(this, { scene, assets, grounds: [], homes: [], growths: [], sheets: [], shade: [], level: null });
    this.root = new THREE.Group();
    this.root.name = 'outdoors';
    this.root.userData.place = null;   // not to be seen from inside a room
    scene.add(this.root);
    this.walkers = [];   // who bends the grass: things with a position, as { x, y, z }
  }

  /** Something in this list belongs outdoors? */
  static has(list) { return list.some(isOutdoor); }

  /** Everything the land and the plants depend on, as text. The same text means nothing has to be done again. */
  static keys(list) {
    if (!Outdoors.has(list)) return { land: '', plants: '' };
    const byId = new Map(list.map((o) => [o.id, o])), paths = new Set(list.filter((o) => o.land?.kind === 'path').map((o) => o.id));
    const place = (o) => (o ? [o.position, o.rotation, o.scale, o.visible, place(byId.get(o.parent))] : 0);
    return {
      land: JSON.stringify(list.filter((o) => o.ground || o.land || o.water || paths.has(o.parent)).map((o) => [o.ground, o.land, o.water, place(o)])),
      plants: JSON.stringify(list.filter((o) => o.plants || (o.body && o.mesh)).map((o) => [o.plants, o.body && [o.body.type, o.body.trigger, o.mesh?.shape, o.mesh?.model, o.mesh?.part], place(o)])),
    };
  }

  /** Loads what is needed. Call build() when the files are there. */
  prepare(list) {
    for (const o of list) {
      if (o.ground) groundPictures(withDefaults('ground', o.ground), this.assets);
      if (o.plants?.kind === 'model' && o.plants.model) this.assets.fetchModel(o.plants.model);
    }
  }

  waterAt(x, z) {
    let deep = 0;
    for (const s of this.sheets) {
      box.setFromCenterAndSize(v.set(0, 0, 0), new THREE.Vector3(1, 0, 1)).applyMatrix4(s.matrixWorld);
      if (x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z) deep = Math.max(deep, box.max.y - (this.ground(x, z)?.heightAt(x, z) ?? -Infinity));
    }
    return deep;
  }

  ground(x, z) { return this.grounds.find((g) => g.has(x, z)) ?? null; }

  /** Makes everything again. `objects` know { node, data }. */
  build(objects) { this.shape(objects); this.grow(objects); }

  /** The ground and the water. */
  shape(objects) {
    this.clearLand();
    const having = (what) => objects.filter((o) => o.data[what] && shown(o.node));
    for (const o of objects) o.node.updateWorldMatrix(true, false);
    const pools = having('water');
    this.level = (x, z) => Math.max(-1e5, ...pools.map((o) => { box.setFromCenterAndSize(v.set(0, 0, 0), new THREE.Vector3(1, 1, 1)).applyMatrix4(o.node.matrixWorld); return x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z ? o.node.matrixWorld.elements[13] : -1e5; }));
    const levels = pools.map((o) => o.node.matrixWorld.elements[13]), wet = levels.length ? Math.max(...levels) : -1e5;
    for (const o of having('ground')) {
      const { parts } = o.node.userData, ground = new Ground(o, having('land'));
      o.node.add(parts.ground = ground.mesh(groundMaterial(ground, groundPictures(ground.look, this.assets), wet)));
      parts.land = ground;
      this.grounds.push(ground);
      this.homes.push(o.node);
    }
    for (const o of pools) {
      o.node.getWorldPosition(v);
      const sheet = waterMesh(o, this.ground(v.x, v.z));
      o.node.add(o.node.userData.parts.water = sheet);
      sheet.updateWorldMatrix(true, false);   // scripts may ask how deep it is before the first picture
      this.sheets.push(sheet);
    }
  }

  /** The plants. They need the ground to be there. */
  grow(objects) {
    this.clearPlants();
    for (const o of objects) o.node.updateWorldMatrix(true, false);
    const blocked = blockers(objects), level = this.level ?? (() => -1e5);
    for (const o of objects.filter((k) => k.data.plants && shown(k.node))) {
      const look = withDefaults('plants', o.data.plants), home = new THREE.Group();
      o.node.getWorldPosition(v);
      const ground = this.ground(v.x, v.z), growth = { node: o.node, home, crowds: [] };
      this.root.add(home);
      this.growths.push(growth);
      if (look.kind === 'grass') { growth.crowds.push(new Meadow(home, look, findSpots(o, ground, level(v.x, v.z), blocked))); continue; }
      const model = look.model && this.assets.ready.get(look.model);   // only its shapes are used, so it needs no copy
      if (!model) continue;
      model.scene.updateMatrixWorld(true);
      const wanted = THREE.PropertyBinding.sanitizeNodeName(look.part).toLowerCase(), parts = model.scene.children.filter((c) => c.name.toLowerCase().startsWith(wanted));
      if (!parts.length) { console.warn(`"${look.model}" has no part whose name starts with "${look.part}". It has: ${model.scene.children.map((c) => c.name).join(', ')}`); continue; }
      const spots = findSpots(o, ground, level(v.x, v.z), blocked), solids = [], shapes = parts.map(sortMeshes), trunks = shapes.some((k) => k.solid.length);
      parts.forEach((part, i) => {
        const places = spots.filter((s) => Math.min(parts.length - 1, Math.floor(s.pick * parts.length)) === i).map((s) => matrixAt(s, look.solid ? 0.06 : 0.25));
        if (!places.length) return;
        const shape = shapes[i], low = !look.solid;
        growth.crowds.push(new Crowd(home, shape, places, { see: look.see, simple: look.simple, castShadow: look.castShadow, wind: look.wind, low }));
        for (const { geometry, material } of shape.shade) this.shade.push({ geometry, material, places });
        if (look.solid) solids.push(...(trunks ? shape.solid : shape.near).map(({ geometry }) => ({ geometry, places })));   // a file with trunks: what has none is soft
      });
      o.node.userData.parts.solids = solids;
    }
  }

  /** Every frame: shows what can be seen from here. `quality` is the step of the effects, 0 is the best. */
  update(camera, dt, quality = 0, batches = null) {
    clock.value = (clock.value + dt) % 7200;
    camera.updateMatrixWorld();
    view.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, m4.copy(camera.matrixWorld).invert()));
    const near = NEAR[quality] ?? 1, share = SHARE[quality] ?? 1;
    for (const g of this.growths) {
      g.home.visible = shown(g.node);
      if (g.home.visible) for (const c of g.crowds) c.update(camera, view, near, share);
    }
    batches?.update(camera, view, near);
    if (!this.growths.length) return;
    // The nearest walkers push plants aside.
    const eye = v.setFromMatrixPosition(camera.matrixWorld), feet = breeze.feet.value;
    const close = this.walkers.map((w) => ({ w, d: (w.x - eye.x) ** 2 + (w.y - eye.y) ** 2 + (w.z - eye.z) ** 2 })).sort((a, b) => a.d - b.d);
    for (let i = 0; i < feet.length; i++) { const w = close[i]?.w; if (w) feet[i].set(w.x, w.y, w.z, w.wide ?? 0.75); else feet[i].set(0, -1e4, 0, 1); }
  }

  /** Everything at once, for a picture that looks in all directions. The next update() undoes it. */
  showAll(batches) { for (const g of this.growths) for (const c of g.crowds) c.showAll(); batches?.showAll(); }

  weather(settings, environment, sun) {
    const s = withSettings(settings), a = s.windFrom * Math.PI / 180;
    breeze.way.value.set(-Math.sin(a), 0, -Math.cos(a)).multiplyScalar(s.wind);
    shared.hazeThick.value = s.realistic ? s.haze * 0.012 : 0;
    if (!shared.hazeThick.value) return;
    const { toSun, all } = horizon(environment, sun);
    shared.hazeSun.value.copy(toSun).multiplyScalar(s.ambient); shared.hazeSky.value.copy(all).multiplyScalar(s.ambient);
    if (sun) shared.hazeWay.value.copy(sun.position).sub(sun.target.position).normalize();
  }

  /**
   * One still picture of all sun shadows in the level. Near you the shadows are drawn sharp in every frame; this one is for the
   * rest, so a forest in the distance has shadows too. `moving` are things that must not be in it.
   */
  farShadows(renderer, sun, bounds, moving = [], batches = null) {
    const again = this.far;   // when only the sun has moved, the same picture is painted over
    bounds = bounds.clone();
    for (const { at, size } of this.grounds) bounds.union(box.set(v.set(at.x - size.x / 2, at.y, at.z - size.z / 2), new THREE.Vector3(at.x + size.x / 2, at.y, at.z + size.z / 2)));
    if (!sun?.castShadow || bounds.isEmpty() || bounds.getSize(v).length() < 50) { this.dropShadows(); return; }
    const hidden = moving.filter((o) => o.visible), shadow = sun.shadow, c = shadow.camera, before = { left: c.left, right: c.right, top: c.top, bottom: c.bottom, far: c.far, map: shadow.map, at: sun.position.clone(), to: sun.target.position.clone() };
    const middle = bounds.getCenter(new THREE.Vector3()), reach = Math.min(130, Math.hypot(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) / 2 + 4), way = sun.target.position.clone().sub(sun.position).normalize();
    for (const o of hidden) o.visible = false;
    this.showAll(batches);
    sun.target.position.copy(middle); sun.position.copy(middle).addScaledVector(way, -200);
    Object.assign(c, { left: -reach, right: reach, top: reach, bottom: -reach, far: 420 });
    c.updateProjectionMatrix();
    shadow.map = again ?? null;
    // Only the shadow is drawn: this camera looks at a layer with nothing on it.
    const none = new THREE.PerspectiveCamera(), target = new THREE.WebGLRenderTarget(1, 1), { background } = this.scene, mask = sun.layers.mask, old = renderer.getRenderTarget();
    none.layers.set(30); c.layers.set(0); c.layers.enable(30); sun.layers.enable(30);
    this.scene.background = null;
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    renderer.setRenderTarget(target);
    renderer.render(this.scene, none);
    renderer.setRenderTarget(old);
    this.scene.background = background;
    sun.layers.mask = mask; c.layers.set(0);
    target.dispose();
    this.far = shadow.map;
    shared.farShadowMap.value = this.far?.depthTexture ?? null;
    shared.farShadowMatrix.value.copy(shadow.matrix);
    shared.farShadowOn.value = this.far ? 1 : 0;
    shadow.map = before.map;
    Object.assign(c, { left: before.left, right: before.right, top: before.top, bottom: before.bottom, far: before.far });
    c.updateProjectionMatrix();
    sun.position.copy(before.at); sun.target.position.copy(before.to);
    for (const o of hidden) o.visible = true;
  }

  dropShadows() {
    if (this.far) { this.far.depthTexture?.dispose(); this.far.dispose(); }
    this.far = null;
    shared.farShadowOn.value = 0;
    shared.farShadowMap.value = null;
  }

  clearPlants() {
    for (const g of this.growths) { for (const c of g.crowds) c.close(); g.home.removeFromParent(); g.node.userData.parts.solids = null; }
    this.growths = []; this.shade = [];
  }

  clearLand() {
    for (const s of this.sheets) { if (s.parent) s.parent.userData.parts.water = null; s.removeFromParent(); s.geometry.dispose(); s.material.dispose(); }
    for (const { userData: { parts } } of this.homes) { if (parts.ground) { parts.ground.removeFromParent(); parts.ground.geometry.dispose(); parts.ground.material.dispose(); } parts.ground = parts.land = null; }
    this.grounds = []; this.sheets = []; this.homes = [];
  }

  close() { this.clearPlants(); this.clearLand(); this.dropShadows(); shared.hazeThick.value = 0; this.root.removeFromParent(); }
}

/** The color of the sky just above the horizon: all around, and near the sun. */
function horizon(environment, sun) {
  const image = environment.picture?.image, all = new THREE.Color(0.6, 0.7, 0.8), toSun = all.clone();
  if (!image?.width) return { all, toSun };
  const c = document.createElement('canvas'), w = c.width = 64, h = c.height = 32, g = c.getContext('2d', { willReadFrequently: true });
  try {
    g.drawImage(image, 0, 0, w, h);
    const { data } = g.getImageData(0, 0, w, h), one = new THREE.Color(), way = new THREE.Vector3(), sunny = sun ? sun.position.clone().sub(sun.target.position).setY(0).normalize() : null, turn = environment.scene.backgroundRotation.y;
    let n = 0, k = 0;
    all.setRGB(0, 0, 0); toSun.setRGB(0, 0, 0);
    for (let y = Math.floor(h * 0.40); y < h * 0.49; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      one.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
      all.add(one); n++;
      const a = (x + 0.5) / w * 2 * Math.PI;   // the direction this column of the picture shows
      way.set(-Math.cos(a), 0, -Math.sin(a)).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
      const near = sunny ? Math.max(0, way.dot(sunny)) ** 6 : 0;
      toSun.add(one.multiplyScalar(near)); k += near;
    }
    all.multiplyScalar(1 / n);
    if (k > 0) toSun.multiplyScalar(1 / k); else toSun.copy(all);
  } catch { /* a picture from elsewhere cannot be read */ }
  return { all, toSun };
}
