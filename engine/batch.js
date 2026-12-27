// Draws still things that look the same in one go. A level of 600 walls, beams and lamps then costs as much as a handful.
// It keeps an eye on every one of them: as soon as a script moves, hides, recolors or removes one, it is drawn on its own again.
import * as THREE from 'three';
import { canMove } from './bounce.js';
import { isShown } from './nodes.js';
import { Crowd, sortMeshes } from './plants.js';

const HIDDEN = 31;   // a layer no camera looks at. Clicking still finds things there.
const LOOKS = ['color', 'texture', 'tile', 'repeat', 'roughness', 'metalness', 'glow', 'castShadow', 'receiveShadow'];

const seen = new THREE.Frustum(), m4 = new THREE.Matrix4(), stay = () => {};

export class Batches {
  /** With `rooms`, only things in the same place are put together. */
  constructor(scene, rooms = null) {
    this.scene = scene;
    this.rooms = rooms;
    this.piles = [];
    this.crowds = [];
    this.homes = new Map();
  }

  /** Where the crowds of a place live. */
  home(place) {
    if (!this.homes.has(place)) { const g = new THREE.Group(); g.userData.place = place; this.scene.add(g); this.homes.set(place, g); }
    return this.homes.get(place);
  }

  build(objects) {
    const piles = new Map();
    for (const o of objects) {
      const { mesh } = o.node.userData.parts, data = o.data.mesh;
      if (data?.shape === 'model' && mesh?.visible && !data.held && !data.animation && !o.data.scripts?.length && !canMove(o) && isShown(o.node)) { this.model(o, mesh, data); continue; }
      if (!mesh?.isMesh || !mesh.visible || data.shape === 'plane' || (data.opacity ?? 1) < 1 || canMove(o) || !isShown(o.node)) continue;
      const place = this.rooms?.of(o) ?? null, key = JSON.stringify(LOOKS.map((k) => data[k])) + (this.rooms?.list.indexOf(place) ?? '');
      if (!piles.has(key)) piles.set(key, []);
      piles.get(key).push({ object: o, mesh, color: mesh.material.color.getHex(), place: mesh.matrixWorld.clone() });
    }
    for (const members of piles.values()) if (members.length > 1) { const pile = { members, place: this.rooms?.of(members[0].object) ?? null }; this.piles.push(pile); this.merge(pile); }
    for (const pile of this.crowds) this.gather(pile);
  }

  /** Models of the same file, such as rocks and trees, become one crowd. */
  model(object, mesh, data) {
    const root = mesh.children[0];
    if (!root || object.node.userData.animation?.clips.length) return;
    const place = this.rooms?.of(object) ?? null, key = JSON.stringify([data.model, data.part, data.show, data.colors, data.castShadow, data.receiveShadow, data.wind, data.detail, data.detailTile, data.whole]) + (this.rooms?.list.indexOf(place) ?? '');
    let pile = this.crowds.find((k) => k.key === key);
    if (!pile) this.crowds.push(pile = { key, members: [], data, place });
    pile.members.push({ object, mesh, root, place: mesh.matrixWorld.clone() });
  }

  gather(pile) {
    pile.crowd?.close();
    pile.crowd = null;
    if (!pile.members.length) return;
    const shape = sortMeshes(pile.members[0].root);
    if (pile.members.length < 2 && !shape.far.length) { for (const m of pile.members) this.hide(m.mesh, false); return; }
    for (const { mesh } of pile.members) this.hide(mesh, true);
    pile.crowd = new Crowd(this.home(pile.place), shape, pile.members.map(({ root }) => root.matrixWorld.clone()), { castShadow: pile.data.castShadow !== false, receiveShadow: pile.data.receiveShadow !== false });
  }

  /** A hidden model is only watched as a whole (see check). Where its parts are does not have to be worked out every frame. */
  hide(mesh, hidden) {
    mesh.traverse((o) => { if (o.isMesh) o.layers.set(hidden ? HIDDEN : 0); });
    for (const part of mesh.children) { part.visible = !hidden; part.userData.inCrowd = hidden; if (hidden) part.updateMatrixWorld = stay; else delete part.updateMatrixWorld; }
    if (!hidden) mesh.updateMatrixWorld(true);
  }

  /** For a scene without an outdoors. */
  lookFrom(camera, quality) {
    if (!this.crowds.length) return;
    camera.updateMatrixWorld();
    this.update(camera, seen.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, m4.copy(camera.matrixWorld).invert())), [1, 0.9, 0.75, 0.55, 0.4][quality] ?? 1);
  }
  update(camera, view, near) { for (const { crowd } of this.crowds) crowd?.update(camera, view, near); }
  showAll() { for (const { crowd } of this.crowds) crowd?.showAll(); }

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
    pile.whole.userData.place = pile.place;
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
    for (const pile of this.crowds) {
      const gone = pile.members.filter(({ object, mesh, place }) => !object.alive || object.node.userData.parts.mesh !== mesh || !mesh.visible || !mesh.matrixWorld.equals(place) || !isShown(object.node));
      if (!gone.length) continue;
      for (const { mesh } of gone) this.hide(mesh, false);
      pile.members = pile.members.filter((m) => !gone.includes(m));
      this.gather(pile);
    }
  }

  close() {
    for (const pile of this.piles) { for (const { mesh } of pile.members) mesh.layers.set(0); this.drop(pile); }
    for (const pile of this.crowds) { for (const { mesh } of pile.members) this.hide(mesh, false); pile.crowd?.close(); }
    this.piles = []; this.crowds = [];
    for (const g of this.homes.values()) g.removeFromParent();
    this.homes.clear();
  }
}
