// Loads and caches pictures and models. `resolve` turns a project path into a URL.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/addons/utils/SkeletonUtils.js';

// Extra pictures that make a surface lifelike. For "wall.webp" they are called "wall-normal.webp", "wall-orm.webp" and so on.
const COMPANIONS = ['normal', 'orm', 'rough', 'metal', 'ao', 'glow', 'height'];

/** Is this file one of the extra pictures of that picture? Then this returns which: 'normal', 'orm' and so on. */
export function companionOf(file, picture) {
  const base = picture.replace(/\.\w+$/, '-');
  const kind = file.startsWith(base) && file.slice(base.length).replace(/\.\w+$/, '');
  return COMPANIONS.includes(kind) ? kind : null;
}

/** Thin things with holes in the picture, seen from both sides, are leaves: light shines through them and their edges are soft. */
function leaves(scene) {
  scene.traverse((o) => { for (const m of [o.material].flat()) if (m?.alphaTest > 0 && m.side === THREE.DoubleSide) { m.userData.leaf = true; m.alphaToCoverage = true; if (m.map) m.map.anisotropy = 8; } });
}

/** Materials whose name starts with "Night" glow only when it is dark, such as lit windows. "Day" ones glow with the light of the sky, such as a window seen from inside. */
function hours(scene) {
  scene.traverse((o) => { for (const m of [o.material].flat()) { const when = /^(night|day)/i.exec(m?.name ?? '')?.[1]; if (when) m.userData.glowAt = when.toLowerCase(); } });
}

/** A copy with bones of its own. Parts that shared one skeleton still do, so its bones go to the graphics card once and not for every shirt and shoe. */
function copyWhole(source) {
  const scene = cloneModel(source), from = [], to = [], shared = new Map();
  source.traverse((o) => { if (o.isSkinnedMesh) from.push(o); });
  scene.traverse((o) => { if (o.isSkinnedMesh) to.push(o); });
  from.forEach(({ skeleton }, i) => { if (shared.has(skeleton)) to[i].skeleton = shared.get(skeleton); else shared.set(skeleton, to[i].skeleton); });
  return scene;
}

/** A named thing in a model file that holds several. */
export function findPart(scene, part) {
  const name = THREE.PropertyBinding.sanitizeNodeName(part);
  return scene.children.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? scene.getObjectByName(name);
}

export class Assets {
  /** `list()` returns the paths of all files of the project. */
  constructor(resolve, list = () => []) {
    this.resolve = resolve;
    this.list = list;
    this.textures = new Map();
    this.models = new Map();
    this.ready = new Map(); // models that finished loading, usable straight away
    this.pending = new Set();
    this.gltf = new GLTFLoader();
  }

  track(promise) {
    this.pending.add(promise);
    promise.finally(() => this.pending.delete(promise));
    return promise;
  }

  async settled() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** A texture shared by everything using the same file and repeat. `plain` is for pictures that hold bumps or shine, not colors. */
  texture(path, repeat = 1, plain = false) {
    const key = `${path}|${repeat}|${plain}`;
    if (this.textures.has(key)) return this.textures.get(key);
    const texture = new THREE.Texture();
    texture.colorSpace = plain ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat, repeat);
    texture.anisotropy = 8;
    this.textures.set(key, texture);
    this.track(new THREE.ImageLoader().setCrossOrigin('anonymous').loadAsync(this.resolve(path)).then(
      (image) => { texture.image = image; texture.needsUpdate = true; },
      () => console.error(`Could not load the picture "${path}"`),
    ));
    return texture;
  }

  /** The extra pictures that belong to a picture, for as far as they exist: { normal, orm, rough, metal, ao, glow }. */
  companions(path, repeat = 1) {
    const found = {};
    for (const file of this.list()) {
      const kind = companionOf(file, path);
      if (kind) found[kind] = this.texture(file, repeat, kind !== 'glow');
    }
    return found;
  }

  /** Loads a model file without making a copy, so that it is there when it is needed. */
  fetchModel(path) {
    if (!this.models.has(path)) {
      this.models.set(path, this.track(this.gltf.loadAsync(this.resolve(path)).then(
        (gltf) => { leaves(gltf.scene); hours(gltf.scene); this.ready.set(path, gltf); return gltf; },
        () => { console.error(`Could not load the model "${path}"`); return null; },
      )));
    }
    return this.models.get(path);
  }

  /** Resolves to { scene, animations }, a fresh copy each time, or null if it failed. With `part`, only that part of the file is copied. */
  model(path, part = '') { return this.fetchModel(path).then((gltf) => gltf && this.copy(gltf, part)); }

  modelNow(path, part = '') {
    const gltf = this.ready.get(path);
    return gltf ? this.copy(gltf, part) : null;
  }

  copy(gltf, part = '') {
    // A file can hold fifty things. Copying them all to use one takes long when there are hundreds of objects.
    const one = part ? findPart(gltf.scene, part) : null;
    let bones = false;
    one?.traverse((o) => { if (o.isSkinnedMesh) bones = true; });   // these need the whole file
    if (!one || bones) return { scene: copyWhole(gltf.scene), animations: gltf.animations };
    const scene = new THREE.Group();
    scene.add(one.clone(true));
    return { scene, animations: gltf.animations };
  }

  /** Forget a file so the next use loads it again (it changed on disk). */
  forget(path) {
    for (const key of this.textures.keys()) if (key.startsWith(`${path}|`)) this.textures.delete(key);
    this.models.delete(path);
    this.ready.delete(path);
  }
}
