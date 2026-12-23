// Loads and caches pictures and models. `resolve` turns a project path into a URL.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/addons/utils/SkeletonUtils.js';

// Extra pictures that make a surface lifelike. For "wall.webp" they are called "wall-normal.webp", "wall-orm.webp" and so on.
const COMPANIONS = ['normal', 'orm', 'rough', 'metal', 'ao', 'glow'];

/** Is this file one of the extra pictures of that picture? Then this returns which: 'normal', 'orm' and so on. */
export function companionOf(file, picture) {
  const base = picture.replace(/\.\w+$/, '-');
  const kind = file.startsWith(base) && file.slice(base.length).replace(/\.\w+$/, '');
  return COMPANIONS.includes(kind) ? kind : null;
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

  /** Resolves to { scene, animations }, a fresh copy each time, or null if it failed. */
  model(path) {
    if (!this.models.has(path)) {
      this.models.set(path, this.track(this.gltf.loadAsync(this.resolve(path)).then(
        (gltf) => { this.ready.set(path, gltf); return gltf; },
        () => { console.error(`Could not load the model "${path}"`); return null; },
      )));
    }
    return this.models.get(path).then((gltf) => gltf && this.copy(gltf));
  }

  modelNow(path) {
    const gltf = this.ready.get(path);
    return gltf ? this.copy(gltf) : null;
  }

  copy(gltf) {
    return { scene: cloneModel(gltf.scene), animations: gltf.animations };
  }

  /** Forget a file so the next use loads it again (it changed on disk). */
  forget(path) {
    for (const key of this.textures.keys()) if (key.startsWith(`${path}|`)) this.textures.delete(key);
    this.models.delete(path);
    this.ready.delete(path);
  }
}
