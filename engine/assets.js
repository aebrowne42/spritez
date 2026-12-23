// Loads and caches pictures and models. `resolve` turns a project path into a URL.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/addons/utils/SkeletonUtils.js';

export class Assets {
  constructor(resolve) {
    this.resolve = resolve;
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

  /** A texture shared by everything using the same file and repeat. */
  texture(path, repeat = 1) {
    const key = `${path}|${repeat}`;
    if (this.textures.has(key)) return this.textures.get(key);
    const texture = new THREE.Texture();
    texture.colorSpace = THREE.SRGBColorSpace;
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
