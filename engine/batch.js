// Draws still things that look the same in one go. A level of 600 walls, beams and lamps then costs as much as a handful.
// It keeps an eye on every one of them: as soon as a script moves, hides, recolors or removes one, it is drawn on its own again.
import * as THREE from 'three';
import { canMove } from './bounce.js';
import { isShown } from './nodes.js';

const HIDDEN = 31;   // a layer no camera looks at. Clicking still finds things there.
const LOOKS = ['color', 'texture', 'tile', 'repeat', 'roughness', 'metalness', 'glow', 'castShadow', 'receiveShadow'];

export class Batches {
  constructor(scene) {
    this.scene = scene;
    this.piles = [];
  }

  build(objects) {
    const piles = new Map();
    for (const o of objects) {
      const { mesh } = o.node.userData.parts, data = o.data.mesh;
      if (!mesh?.isMesh || !mesh.visible || data.shape === 'plane' || (data.opacity ?? 1) < 1 || canMove(o) || !isShown(o.node)) continue;
      const key = JSON.stringify(LOOKS.map((k) => data[k]));
      if (!piles.has(key)) piles.set(key, []);
      piles.get(key).push({ object: o, mesh, color: mesh.material.color.getHex(), place: mesh.matrixWorld.clone() });
    }
    for (const members of piles.values()) if (members.length > 1) { const pile = { members }; this.piles.push(pile); this.merge(pile); }
  }

  merge(pile) {
    this.drop(pile);
    if (!pile.members.length) return;
    let size = 0;
    for (const { mesh } of pile.members) size += mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count;
    const position = new Float32Array(size * 3), normal = new Float32Array(size * 3), uv = new Float32Array(size * 2);
    const turn = new THREE.Matrix3();
    let at = 0;
    for (const { mesh, place } of pile.members) {
      const { index, attributes: a } = mesh.geometry, flip = place.determinant() < 0, m = place.elements, r = turn.getNormalMatrix(place).elements;
      for (let i = 0, n = index?.count ?? a.position.count; i < n; i++, at++) {
        const j = flip && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i, k = index ? index.getX(j) : j;
        let x = a.position.getX(k), y = a.position.getY(k), z = a.position.getZ(k);   // written out, because there are hundreds of thousands
        position[at * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; position[at * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; position[at * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        x = a.normal.getX(k); y = a.normal.getY(k); z = a.normal.getZ(k);
        const nx = r[0] * x + r[3] * y + r[6] * z, ny = r[1] * x + r[4] * y + r[7] * z, nz = r[2] * x + r[5] * y + r[8] * z, long = Math.hypot(nx, ny, nz) || 1;
        normal[at * 3] = nx / long; normal[at * 3 + 1] = ny / long; normal[at * 3 + 2] = nz / long;
        uv[at * 2] = a.uv.getX(k); uv[at * 2 + 1] = a.uv.getY(k);
      }
      mesh.layers.set(HIDDEN);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const first = pile.members[0].mesh;
    pile.whole = new THREE.Mesh(g, first.material);
    pile.whole.castShadow = first.castShadow; pile.whole.receiveShadow = first.receiveShadow;
    pile.whole.raycast = () => {};
    pile.whole.matrixAutoUpdate = false;
    this.scene.add(pile.whole);
  }

  drop(pile) {
    pile.whole?.removeFromParent();
    pile.whole?.geometry.dispose();
    pile.whole = null;
  }

  /** Every frame: is everything still where it was? */
  check() {
    for (const pile of this.piles) {
      const gone = pile.members.filter(({ object, mesh, place, color }) => !object.alive || object.node.userData.parts.mesh !== mesh || !mesh.visible || mesh.material.color.getHex() !== color
        || !mesh.matrixWorld.equals(place) || !isShown(object.node));
      if (!gone.length) continue;
      for (const { mesh } of gone) mesh.layers.set(0);
      pile.members = pile.members.filter((m) => !gone.includes(m));
      this.merge(pile);
    }
  }

  close() { for (const pile of this.piles) this.drop(pile); this.piles = []; }
}
