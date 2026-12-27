// The 3D scene view: looking around, selecting, moving things, dropping files in.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { Assets, companionOf } from '../engine/assets.js';
import { Environment, createNode, createRenderer, clearParts, isShown, parentsFirst, setParts, setTransform, tickNode } from '../engine/nodes.js';
import { fileKind, withSettings } from '../engine/schema.js';
import { useRealisticShading, isRealistic } from '../engine/shading.js';
import { Outdoors } from '../engine/outdoors.js';
import { LiveLight } from './light.js';
import { addCopies, addObject, editObject, emit, find, on, select, selected, store } from './store.js';
import { attempt, h, icon, toast } from './dom.js';

const api = window.spritez;
export const assetURL = (path) => `game://project/${path.split('/').map(encodeURIComponent).join('/')}`;
const round = (n) => Math.round(n * 1e4) / 1e4 || 0;

const canvas = h('canvas', { tabIndex: 0, 'aria-label': 'Scene' });
const tools = h('div', { class: 'view-tools' });
const hint = h('div', { class: 'view-hint' }, 'Drag to orbit · Right-drag to look, WASD to fly · Middle-drag to pan · F to focus');
const getting = h('div', { class: 'getting', hidden: true }, 'Getting the scene ready...');
export const viewport = h('div', { class: 'viewport' }, canvas, tools, hint, getting);

let renderer, environment, gizmo, orbit, live, outdoors;
const world = new THREE.Scene();
const overlay = new THREE.Group();
const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 3000);
let paths = [];   // of all files in the project
const assets = new Assets(assetURL, () => paths);
const nodes = new Map(); // id -> { node, look, marker }
const raycaster = new THREE.Raycaster();
raycaster.layers.enableAll();
let dragging = false;
let snapping = localStorage.snap === 'on';
let mode = 'translate';
let gridWanted = null;   // null: nobody has said, so it is there unless the scene has a landscape, which it would cut through
const gridOn = () => gridWanted ?? !store.scene?.objects.some((o) => o.ground);
let active = true;
export const setActive = (v) => { active = v; };

const outline = new THREE.Box3Helper(new THREE.Box3(), 0xff7a45);
outline.material.depthTest = false;
outline.material.transparent = true;
const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 2.5, 0xffd27a, 0.5, 0.25);

const markerTextures = {};
function markerTexture(name) {
  if (markerTextures[name]) return markerTextures[name];
  const size = 96;
  const c = h('canvas', { width: size, height: size });
  const texture = markerTextures[name] = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const svg = icon(name, 52);
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('stroke', '#ffffff');
  const image = new Image();
  image.onload = () => {
    const g = c.getContext('2d');
    g.fillStyle = '#14201fd9';
    g.beginPath(); g.arc(size / 2, size / 2, 42, 0, 7); g.fill();
    g.drawImage(image, 22, 22, 52, 52);
    texture.needsUpdate = true;
  };
  image.src = `data:image/svg+xml,${encodeURIComponent(svg.outerHTML)}`;
  return texture;
}

export const iconFor = (o) => (o.ground ? 'ground' : o.land ? (o.land.kind ?? 'hill') : o.plants ? (o.plants.kind === 'model' ? 'plants' : 'grass') : o.water ? 'water' : o.camera ? 'camera' : o.light ? (o.light.type ?? 'point') : o.mesh ? (o.mesh.shape ?? 'box') : o.particles ? 'particles' : o.sound ? 'sound' : o.room ? 'room' : 'empty');

function sync() {
  if (!store.scene) return;
  const settings = withSettings(store.scene.settings);
  if (settings.realistic !== isRealistic()) {   // every material has to be made again
    useRealisticShading(settings.realistic);
    live.close();
    for (const entry of nodes.values()) entry.look = null;
    world.traverse((o) => { for (const m of [o.material].flat()) if (m) m.needsUpdate = true; });
  }
  environment.apply(settings);
  const alive = new Set(store.scene.objects.map((o) => o.id));
  for (const [id, entry] of nodes) if (!alive.has(id)) removeEntry(id, entry);
  for (const o of parentsFirst(store.scene.objects)) {
    let entry = nodes.get(o.id);
    if (!entry) nodes.set(o.id, entry = { node: createNode(o), look: null, marker: null, alive: true });
    const parent = nodes.get(o.parent)?.node ?? world;
    if (entry.node.parent !== parent) parent.add(entry.node);
    entry.data = o;
    entry.parent = nodes.get(o.parent) ?? null;
    if (!(dragging && gizmo.object === entry.node)) setTransform(entry.node, o);
    // Rounded edges and pictures with a size are made to measure, so they depend on where it is and how big.
    const { tile, bevel } = o.mesh ?? {}, measures = tile > 0 ? [o.scale, o.position, o.rotation] : bevel > 0 ? o.scale : null;
    const look = JSON.stringify([o.mesh, o.light, o.camera, o.particles, measures]);
    if (entry.look !== look) {
      entry.node.userData.onModel = () => { emit('model-ready', o.id); live.changed(); };
      setParts(entry.node, o, assets, world);
      entry.look = look;
    }
    const mark = o.mesh || o.ground ? null : iconFor(o);
    if (entry.mark !== mark) {
      entry.marker?.removeFromParent();
      entry.marker = null;
      entry.mark = mark;
      if (mark) {
        entry.marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture(mark), depthTest: false, sizeAttenuation: false, transparent: true, toneMapped: false, fog: false }));
        entry.marker.scale.setScalar(0.045);
        entry.marker.renderOrder = 10;
        entry.marker.userData.id = o.id;
        overlay.add(entry.marker);
      }
    }
  }
  attachGizmo();
  live.changed();
  const keys = Outdoors.keys(store.scene.objects);
  if (keys.land !== land.keys?.land) land.shape = true;
  if (land.shape || keys.plants !== land.keys?.plants) land.grow = performance.now();
  land.keys = keys;
}

const land = { keys: null, shape: false, grow: 0 };
/** Changes to the land show at once. Plants grow again when your hands are still for a moment, because there are so many. */
function tend() {
  if (!land.shape && !land.grow) return;
  const list = [...nodes.values()];
  outdoors.prepare(store.scene.objects);
  if (assets.pending.size) return;
  if (land.shape) { land.shape = false; outdoors.shape(list); live.changed(); }
  if (land.grow && !dragging && performance.now() - land.grow > (outdoors.growths.length ? 500 : 0)) { land.grow = 0; outdoors.grow(list); live.changed(); }
}

function removeEntry(id, entry) {
  entry.alive = false;
  if (gizmo.object === entry.node) gizmo.detach();
  // Children that are staying get re-attached by sync().
  for (const child of [...entry.node.children]) if (child.userData.id) child.removeFromParent();
  clearParts(entry.node);
  entry.node.removeFromParent();
  entry.marker?.removeFromParent();
  nodes.delete(id);
}

function attachGizmo() {
  const entry = nodes.get(store.selected);
  if (!entry || mode === 'select') { gizmo.detach(); return; }
  if (gizmo.object === entry.node) return;
  gizmo.attach(entry.node);
  // Move its click areas right away. Until the next frame they would still be at the previous object.
  gizmo.axis = null;
  gizmo.getHelper().updateMatrixWorld(true);
}

function commit() {
  const id = gizmo.object?.userData.id;
  if (!id) return;
  const n = gizmo.object;
  editObject(id, (o) => {
    o.position = n.position.toArray().map(round);
    o.rotation = [n.rotation.x, n.rotation.y, n.rotation.z].map((r) => round(THREE.MathUtils.radToDeg(r)));
    o.scale = n.scale.toArray().map(round);
  });
}

function setMode(next) {
  mode = next;
  if (mode !== 'select') gizmo.setMode(mode);
  gizmo.setSpace(mode === 'translate' ? 'world' : 'local');
  attachGizmo();
  drawTools();
}
function setSnap(on) {
  snapping = on;
  localStorage.snap = on ? 'on' : 'off';
  gizmo.setTranslationSnap(on ? 0.5 : null);
  gizmo.setRotationSnap(on ? THREE.MathUtils.degToRad(15) : null);
  gizmo.setScaleSnap(on ? 0.25 : null);
  drawTools();
}
function drawTools() {
  const tool = (name, label, isOn, run) => h('button', { type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(isOn), onClick: () => { run(); canvas.focus(); } }, icon(name, 17));
  tools.replaceChildren(
    tool('select', 'Select only (Q)', mode === 'select', () => setMode('select')),
    tool('move', 'Move (W)', mode === 'translate', () => setMode('translate')),
    tool('rotate', 'Rotate (E)', mode === 'rotate', () => setMode('rotate')),
    tool('scale', 'Resize (R)', mode === 'scale', () => setMode('scale')),
    h('i'),
    tool('snap', 'Snap to steps', snapping, () => setSnap(!snapping)),
    tool('grid', 'Show grid', gridOn(), () => { gridWanted = !gridOn(); drawTools(); }),
    tool('focus', 'Focus on selection (F)', false, focus),
  );
}

const boundsOf = (node) => {
  const bounds = new THREE.Box3();
  const size = new THREE.Box3();
  node.updateWorldMatrix(true, true);
  node.traverse((o) => { if ((o.isMesh || o.isSprite) && isShown(o)) bounds.union(size.setFromObject(o)); });
  // Land and plants have no shape of their own, so show the area they work on.
  const { land: piece, plants, water } = nodes.get(node.userData.id)?.data ?? {};
  if (piece?.kind === 'path') for (const c of node.children) if (c.userData.id) bounds.expandByPoint(c.getWorldPosition(new THREE.Vector3()));
  if ((piece && piece.kind !== 'path') || plants || water) bounds.union(size.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 0.01, 0.5)).applyMatrix4(node.matrixWorld));
  if (bounds.isEmpty()) bounds.setFromCenterAndSize(node.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0.6, 0.6, 0.6));
  return bounds;
};

export function focus() {
  const entry = nodes.get(store.selected);
  const bounds = entry ? boundsOf(entry.node) : new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(6, 3, 6));
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const away = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(away, Math.max(2, Math.min(sphere.radius, 60) * 3.2));
}

function pointer(e) {
  const r = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
}

function pick(e) {
  pointer(e);
  const markers = [...nodes.values()].map((n) => n.marker).filter((m) => m?.visible);
  const mark = raycaster.intersectObjects(markers)[0];
  if (mark) return { id: mark.object.userData.id, point: mark.point };
  const hit = raycaster.intersectObjects([...nodes.values()].filter((n) => n.node.parent === world && live.isHere(n)).map((n) => n.node), true).find((x) => isShown(x.object));
  for (let o = hit?.object; o; o = o.parent) if (o.userData.id) return { id: o.userData.id, point: hit.point };
  return null;
}

/** Where something dropped at the mouse should land. */
function landing(e) {
  const hit = pick(e);
  if (hit) return hit.point.toArray().map(round);
  const at = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  return (at && at.distanceTo(camera.position) < 200 ? at : raycaster.ray.at(10, new THREE.Vector3())).toArray().map(round);
}

/** A spot in front of the view, for objects added from a menu. */
export function spotAhead() {
  const t = orbit.target;
  return [round(Math.round(t.x * 2) / 2), Math.max(0, round(Math.round(t.y * 2) / 2)), round(Math.round(t.z * 2) / 2)];
}

export async function addFile(path, position = spotAhead(), onto = null) {
  const kind = fileKind(path);
  const name = path.split('/').pop().replace(/\.(scene|prefab)?\.?[^.]+$/, '').replace(/[-_]+/g, ' ') || 'Object';
  const title = name[0].toUpperCase() + name.slice(1);
  if (kind === 'model') return addObject({ name: title, position, mesh: { shape: 'model', model: path } });
  if (kind === 'audio') return addObject({ name: title, position, sound: { file: path } });
  if (kind === 'image') {
    const target = onto && find(onto);
    if (target?.mesh && !['model', 'text'].includes(target.mesh.shape)) { editObject(onto, (o) => { o.mesh.texture = path; }); return select(onto); }
    return addObject({ name: title, position: [position[0], position[1] + 0.5, position[2]], mesh: { shape: 'sprite', texture: path } });
  }
  if (kind === 'prefab') {
    if (path === store.scenePath) return toast('A prefab cannot contain itself.');
    const prefab = JSON.parse(await api.files.read(path));
    return addCopies(parentsFirst(prefab.objects), { position });
  }
  if (kind === 'script') {
    const id = onto ?? store.selected;
    if (!id) return toast('Drop a script onto an object, or select one first.');
    editObject(id, (o) => { if (!o.scripts?.some((s) => s.file === path)) (o.scripts ??= []).push({ file: path }); });
    return select(id);
  }
  return toast('That kind of file cannot go in a scene.');
}

/** The position, rotation and scale that keep an object in place under a new parent. */
export function localUnder(id, parentId) {
  const node = nodes.get(id).node;
  node.updateWorldMatrix(true, false);
  const m = node.matrixWorld.clone();
  const parent = nodes.get(parentId)?.node;
  if (parent) { parent.updateWorldMatrix(true, false); m.premultiply(parent.matrixWorld.clone().invert()); }
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(p, q, s);
  const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
  return { position: p.toArray().map(round), rotation: [e.x, e.y, e.z].map((r) => round(THREE.MathUtils.radToDeg(r))), scale: s.toArray().map(round) };
}

/** The names of the things in a model file, once it has loaded. */
export const partsOf = (path) => assets.ready.get(path)?.scene.children.map((c) => c.name) ?? [];

/** Animation names in the selected model, once it has loaded. */
export const animationsOf = (id) => nodes.get(id)?.node.userData.animation?.clips.map((c) => c.name) ?? [];

const flying = { on: false, keys: new Set(), speed: 8 };
function setupMouse() {
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    down = { x: e.clientX, y: e.clientY, button: e.button, gizmo: gizmo.axis !== null && gizmo.object };
    if (e.button === 2) {
      flying.on = true;
      orbit.enabled = false;
      canvas.setPointerCapture(e.pointerId);
    }
  }, true);
  canvas.addEventListener('pointermove', (e) => {
    if (!flying.on) return;
    const look = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    look.y -= e.movementX * 0.0035;
    look.x = THREE.MathUtils.clamp(look.x - e.movementY * 0.0035, -1.55, 1.55);
    const distance = camera.position.distanceTo(orbit.target);
    camera.quaternion.setFromEuler(look);
    orbit.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), distance);
  });
  const stop = () => { flying.on = false; flying.keys.clear(); orbit.enabled = true; };
  canvas.addEventListener('pointerup', (e) => {
    if (e.button === 2) stop();
    const still = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4;
    if (still && down.button === 0 && !down.gizmo) select(pick(e)?.id ?? null);
    down = null;
  });
  canvas.addEventListener('pointercancel', stop);
  canvas.addEventListener('blur', stop);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('keydown', (e) => {
    if (flying.on) { flying.keys.add(e.code); e.preventDefault(); e.stopPropagation(); return; }
    if (e.ctrlKey || e.altKey) return;
    const next = { KeyQ: 'select', KeyW: 'translate', KeyE: 'rotate', KeyR: 'scale' }[e.code];
    if (next) setMode(next);
    if (e.code === 'KeyF') focus();
  });
  canvas.addEventListener('keyup', (e) => flying.keys.delete(e.code));
  canvas.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('spritez/file')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  canvas.addEventListener('drop', (e) => {
    const path = e.dataTransfer.getData('spritez/file');
    if (!path) return;
    e.preventDefault();
    attempt(() => addFile(path, landing(e), pick(e)?.id));
  });
}

function fly(dt) {
  if (!flying.on) return;
  const k = (code) => (flying.keys.has(code) ? 1 : 0);
  const move = new THREE.Vector3(k('KeyD') - k('KeyA'), 0, k('KeyS') - k('KeyW')).applyQuaternion(camera.quaternion);
  move.y += k('KeyE') - k('KeyQ');
  if (!move.lengthSq()) return;
  move.normalize().multiplyScalar(flying.speed * dt * (k('ShiftLeft') ? 4 : 1));
  camera.position.add(move);
  orbit.target.add(move);
}

let last = performance.now();
let width = 0, height = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const w = viewport.clientWidth, t = viewport.clientHeight;
  if (!active || !w || !t || !store.scene) return;
  if (w !== width || t !== height) {
    renderer.setSize(width = w, height = t, false);
    camera.aspect = w / t;
    camera.updateProjectionMatrix();
  }
  fly(dt);
  if (!flying.on) orbit.update();
  world.updateMatrixWorld();
  for (const { node } of nodes.values()) {
    // Editing shows models in their resting pose; animation plays in the game.
    const animation = node.userData.animation;
    node.userData.animation = null;
    tickNode(node, dt, orbit.target);
    node.userData.animation = animation;
  }
  const entry = nodes.get(store.selected);
  const data = selected();
  outline.visible = !!entry;
  arrow.visible = !!entry && !!(data?.camera || (data?.light && data.light.type !== 'point' && data.light.type));
  if (entry) outline.box.copy(boundsOf(entry.node));
  if (arrow.visible) {
    entry.node.getWorldPosition(arrow.position);
    arrow.setDirection(new THREE.Vector3(0, 0, -1).applyQuaternion(entry.node.getWorldQuaternion(new THREE.Quaternion())));
  }
  renderer.setViewport(0, 0, w, t);
  const settings = withSettings(store.scene.settings);
  tend();
  for (const [id, entry] of nodes) {
    const { marker, node, mark } = entry;
    if (!marker) continue;
    // Icons get smaller with the distance. Of empty objects, such as the points of a path, only the near ones are shown, because there can be hundreds.
    const far = node.getWorldPosition(marker.position).distanceTo(camera.position), chosen = id === store.selected || (store.selected && entry.data.parent === store.selected);
    marker.visible = isShown(node) && live.isHere(entry) && (chosen || far < (mark === 'empty' ? 22 : 90));
    marker.scale.setScalar(0.045 * Math.min(1, Math.max(0.45, 18 / far)));
  }
  overlay.children[0].visible = gridOn() && !live.room;
  if (settings.realistic) live.draw(camera, settings, dt); else live.drawPlain(camera, settings, dt);
  getting.hidden = !(settings.realistic && live.fresh);   // big scenes need some seconds, and nothing moves meanwhile
  if (data?.camera && entry.node.userData.parts.camera) preview(entry.node.userData.parts.camera, w, settings, dt);
}

/** Does something while the grid, icons and handles are not there. */
function aside(fn) {
  const helper = gizmo.getHelper(), shown = helper.visible;
  overlay.visible = helper.visible = false;
  fn();
  overlay.visible = true;
  helper.visible = shown;
}

/** A small picture of what the selected camera sees. */
function preview(cam, w, settings, dt) {
  const pw = Math.min(300, w * 0.32), ph = pw * 9 / 16;
  cam.aspect = 16 / 9;
  cam.updateProjectionMatrix();
  renderer.setScissorTest(true);
  renderer.setScissor(w - pw - 14, 14, pw, ph);
  renderer.setViewport(w - pw - 14, 14, pw, ph);
  const sharp = renderer.getPixelRatio();
  aside(() => { if (settings.realistic) live.drawSmall(cam, settings, dt, pw * sharp, ph * sharp); else live.drawPlain(cam, settings, 0); });
  renderer.setScissorTest(false);
}

export function startViewport() {
  renderer = createRenderer(canvas);
  environment = new Environment(renderer, world, assets);
  outdoors = new Outdoors(world, assets);
  const grid = new THREE.GridHelper(200, 200, 0x52706a, 0x40544f);
  grid.material.transparent = true;
  grid.material.opacity = 0.45;
  grid.material.depthWrite = false;
  grid.position.y = 0.003;
  overlay.add(grid, outline, arrow);
  world.add(overlay);
  camera.position.set(9, 8, 14);
  orbit = new OrbitControls(camera, canvas);
  orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
  orbit.enableDamping = false;
  orbit.zoomToCursor = true;
  orbit.target.set(0, 1, 0);
  live = new LiveLight({ renderer, world, environment, assets, outdoors, objects: () => [...nodes.values()], aside, busy: () => land.shape || land.grow > 0, target: orbit.target });
  gizmo = new TransformControls(camera, canvas);
  gizmo.setSize(0.85);
  gizmo.addEventListener('dragging-changed', (e) => {
    dragging = e.value;
    orbit.enabled = !e.value;
    if (!e.value) commit();
  });
  world.add(gizmo.getHelper());
  setupMouse();
  setMode('translate');
  setSnap(snapping);
  on('scene', sync);
  on('selection', attachGizmo);
  on('scene-opened', () => { drawTools(); live.opened(); const s = store.selected; store.selected = null; focus(); store.selected = s; });
  on('files', () => { paths = store.files.map((f) => f.path); });
  on('project', () => {
    environment.key = '';
    live.close();
    outdoors.clearPlants(); outdoors.clearLand();
    land.keys = null;
    for (const [id, entry] of [...nodes]) removeEntry(id, entry);
    for (const cache of [assets.textures, assets.models, assets.ready]) cache.clear();
  });
  on('changed', (changed) => {
    const media = changed.filter((p) => ['model', 'image'].includes(fileKind(p)));
    if (!media.length || !store.scene) return;
    for (const p of media) assets.forget(p);
    const uses = (path) => path && media.some((p) => p === path || companionOf(p, path));
    for (const o of store.scene.objects) if ([o.mesh?.model, o.mesh?.texture, o.mesh?.detail, o.particles?.picture].some(uses)) { const e = nodes.get(o.id); if (e) e.look = null; }
    if (store.scene.objects.some((o) => [o.plants?.model, ...['texture', 'steepTexture', 'paint1', 'paint2', 'paint3'].map((k) => o.ground?.[k])].some(uses))) land.keys = null;
    if (uses(store.scene.settings?.skyPicture)) environment.key = '';
    sync();
  });
  requestAnimationFrame(frame);
}
