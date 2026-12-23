// Turns scene JSON into three.js objects. Used by both the editor and the running game,
// so what you see while editing is what you get when you press Play.
import * as THREE from 'three';
import { withDefaults, withSettings } from './schema.js';
import { Particles } from './particles.js';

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

export function buildMesh(data, assets, group) {
  const m = withDefaults('mesh', data);
  const see = { transparent: m.opacity < 1, opacity: m.opacity };

  if (m.shape === 'model') {
    const holder = new THREE.Group();
    const attach = (model) => {
      if (!model || holder.userData.gone) return;
      model.scene.traverse((o) => {
        if (o.isMesh) { o.castShadow = m.castShadow; o.receiveShadow = m.receiveShadow; }
      });
      holder.add(model.scene);
      const mixer = new THREE.AnimationMixer(model.scene);
      group.userData.animation = { mixer, clips: model.animations, current: null };
      if (m.animation) playAnimation(group, m.animation);
      group.userData.onModel?.();
    };
    if (m.model) {
      const now = assets.modelNow(m.model);
      if (now) attach(now); else assets.model(m.model).then(attach);
    }
    return holder;
  }

  if (m.shape === 'text') {
    const map = textTexture(m.text, m.color);
    const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: m.opacity, side: THREE.DoubleSide, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(map.image.width / map.image.height * (map.image.height / 120), map.image.height / 120), material);
    mesh.userData.owned = true;
    return mesh;
  }

  const map = m.texture ? assets.texture(m.texture, m.shape === 'sprite' ? 1 : m.repeat) : null;

  if (m.shape === 'sprite') {
    return new THREE.Sprite(new THREE.SpriteMaterial({ color: m.color, map, transparent: true, opacity: m.opacity, alphaTest: 0.02 }));
  }

  const material = new THREE.MeshStandardMaterial({ color: m.color, map, roughness: m.roughness, metalness: m.metalness, ...see });
  if (m.glow > 0) { material.emissive.set(m.color); material.emissiveIntensity = m.glow; material.emissiveMap = map; }
  if (m.shape === 'plane') material.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geometry(m.shape), material);
  mesh.castShadow = m.castShadow;
  mesh.receiveShadow = m.receiveShadow;
  return mesh;
}

export function playAnimation(group, name, { loop = true, fade = 0.2, speed = 1 } = {}) {
  const a = group.userData.animation;
  if (!a) return false;
  const clip = a.clips.find((c) => c.name === name) ?? a.clips.find((c) => c.name.toLowerCase().includes(String(name).toLowerCase()));
  if (!clip) {
    a.warned ??= new Set();
    if (!a.warned.has(name)) console.warn(`No animation called "${name}". This model has: ${a.clips.map((c) => c.name).join(', ') || 'none'}`);
    a.warned.add(name);
    return false;
  }
  const action = a.mixer.clipAction(clip);
  action.timeScale = speed;
  if (a.current === action && (loop || action.isRunning())) return true;
  action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.clampWhenFinished = !loop;
  if (a.current && a.current !== action) a.current.fadeOut(fade);
  action.fadeIn(a.current ? fade : 0).play();
  a.current = action;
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
    light.shadow.normalBias = 0.02;
  } else if (l.type === 'spot') {
    light = new THREE.SpotLight(l.color, l.intensity * 60, l.range, l.angle * RAD, 0.35, 1.6);
    light.target.position.set(0, 0, -1);
    light.add(light.target);
    light.shadow.mapSize.set(1024, 1024);
  } else {
    light = new THREE.PointLight(l.color, l.intensity * 30, l.range, 1.6);
    light.shadow.mapSize.set(512, 512);
  }
  light.shadow.bias = -0.0004;
  light.castShadow = l.shadows;
  return light;
}

function dispose(object) {
  object.userData.gone = true;
  object.removeFromParent();
  object.traverse?.((o) => {
    if (o.isLight) o.dispose?.();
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

/** (Re)builds the visible parts of an object: shape, light, camera, particles. */
export function setParts(group, data, assets, root) {
  clearParts(group);
  const parts = group.userData.parts;
  if (data.mesh) group.add(parts.mesh = buildMesh(data.mesh, assets, group));
  if (data.light) {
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
    parts.particles = new Particles(withDefaults('particles', data.particles));
    root.add(parts.particles.points);
  }
}

export function clearParts(group) {
  const parts = group.userData.parts;
  group.userData.animation = null;
  if (parts.mesh) dispose(parts.mesh);
  if (parts.light) { parts.light.target?.removeFromParent(); dispose(parts.light); }
  if (parts.camera) parts.camera.removeFromParent();
  if (parts.particles) parts.particles.dispose();
  group.userData.parts = {};
}

const dir = new THREE.Vector3();
const quat = new THREE.Quaternion();

export function isShown(group) {
  for (let o = group; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Per-frame upkeep for one object: sun position, animation, particles. */
export function tickNode(group, dt, focus) {
  const { parts, animation } = group.userData;
  if (animation) animation.mixer.update(dt);
  if (parts.light?.isDirectionalLight) {
    const sun = parts.light;
    dir.set(0, 0, -1).applyQuaternion(group.getWorldQuaternion(quat));
    // Snap so the shadow edges do not shimmer as the camera moves.
    sun.target.position.set(Math.round(focus.x / 2) * 2, Math.round(focus.y / 2) * 2, Math.round(focus.z / 2) * 2);
    sun.position.copy(sun.target.position).addScaledVector(dir, -110);
    sun.visible = isShown(group);
  }
  if (parts.particles) parts.particles.update(dt, group, isShown(group));
}

/** Sky, sky light and fog. */
export class Environment {
  constructor(renderer, scene) {
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.key = '';
  }

  apply(settings) {
    const s = withSettings(settings);
    this.scene.environmentIntensity = s.ambient;
    this.scene.fog = s.fog ? new THREE.Fog(s.fogColor, s.fogNear, s.fogFar) : null;
    const key = s.skyTop + s.skyHorizon + s.skyGround;
    if (key === this.key) return;
    this.key = key;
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
    sky.mapping = THREE.EquirectangularReflectionMapping;
    this.scene.background?.dispose?.();
    this.scene.environment?.dispose?.();
    this.scene.background = sky;
    this.scene.environment = this.pmrem.fromEquirectangular(sky).texture;
  }
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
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
