// Marks on walls and floors: burns, splats, bullet holes. The oldest ones make room for new ones.
import * as THREE from 'three';

const MOST = 100;
const square = new THREE.PlaneGeometry(1, 1);
const out = new THREE.Vector3(0, 0, 1);

export class Marks {
  constructor(scene, assets) {
    this.scene = scene;
    this.assets = assets;
    this.list = [];
  }

  /** One of each kind, to get their shaders ready before the first real one. */
  samples() {
    const map = new THREE.Texture();
    return [{}, { normalMap: map }, { emissiveMap: map }, { roughnessMap: map }].map((more) => {
      const material = new THREE.MeshStandardMaterial({ map, transparent: true, polygonOffset: true, ...more });
      material.userData.mark = true;
      const mesh = new THREE.Mesh(square, material);
      mesh.receiveShadow = true;
      return mesh;
    });
  }

  /** `hit` is what scene.raycast found. A glowing mark cools down during its time, others fade at the end. */
  add(hit, { picture, size = 1, time = 10, color = '#ffffff', glow = 0 } = {}) {
    if (!hit?.point || !hit.normal || !picture) return;
    const { normal, rough, orm } = this.assets.companions(picture), map = this.assets.texture(picture);
    const material = new THREE.MeshStandardMaterial({
      map, color: glow ? '#000000' : color, normalMap: normal ?? null, roughnessMap: rough ?? orm ?? null, roughness: normal ? 0.18 : 0.95,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    if (glow) { material.emissive.set(color); material.emissiveMap = map; material.emissiveIntensity = glow; material.blending = THREE.AdditiveBlending; }
    material.userData.mark = true;
    const mesh = new THREE.Mesh(square, material);
    mesh.position.copy(hit.point).addScaledVector(hit.normal, 0.004);
    mesh.quaternion.setFromUnitVectors(out, hit.normal).multiply(new THREE.Quaternion().setFromAxisAngle(out, Math.random() * Math.PI * 2));
    mesh.scale.setScalar(size);
    mesh.receiveShadow = true;
    mesh.renderOrder = -1;
    mesh.raycast = () => {};
    this.scene.add(mesh);
    this.list.push({ mesh, time, left: time, glow });
    if (this.list.length > MOST) this.drop(this.list.shift());
  }

  update(dt) {
    this.list = this.list.filter((m) => {
      m.left -= dt;
      if (m.left <= 0) { this.drop(m); return false; }
      const { material } = m.mesh;
      if (m.glow) material.emissiveIntensity = m.glow * (m.left / m.time) ** 2;
      else material.opacity = Math.min(1, m.left / Math.min(2, m.time / 2));
      return true;
    });
  }

  drop(m) { m.mesh.removeFromParent(); m.mesh.material.dispose(); }
  close() { for (const m of this.list) this.drop(m); this.list = []; }
}
