// Rooms: places of their own inside a scene, such as the inside of a house. Only the place where the camera is gets drawn,
// so going in and out costs nothing, and the people outside go on with their lives meanwhile.
import * as THREE from 'three';
import { canMove } from './bounce.js';

const at = new THREE.Vector3();

export class Rooms {
  /** `objects` know { node, data, parent }. */
  constructor(scene, objects) {
    this.scene = scene;
    this.now = null;
    this.list = objects.filter((o) => o.data.room).map((object) => {
      const box = new THREE.Box3();
      object.node.updateWorldMatrix(true, true);
      box.expandByObject(object.node);
      return { object, box, near: object.data.room.near ?? 15, bright: object.data.room.bright ?? 1, around: new THREE.Color(object.data.room.around ?? '#1b1820') };
    });
  }

  /** The room that an object of the scene file belongs to, or null for outside. */
  of(object) { for (let o = object; o; o = o.parent) { const room = this.list.find((r) => r.object === o); if (room) return room; } return null; }

  /** The same objects, sorted by place. Outside comes first. */
  places(objects) { return [null, ...this.list].map((room) => ({ room, objects: this.list.length ? objects.filter((o) => this.of(o) === room) : objects })); }

  /** The room at a place in the world: inside its walls, or this much farther. */
  at(place, more = null) { return this.list.find((r) => r.box.distanceToPoint(place) <= (more ?? r.near)) ?? null; }

  /** Notes for everything at the top of the scene where it belongs. What can move, such as the player, belongs to where it is. */
  sort(objects) {
    for (const o of objects) {
      const place = this.of(o) ?? (canMove(o) ? 'moves' : null), { particles } = o.node.userData.parts;
      if (!o.parent) o.node.userData.place = place;
      if (particles) Object.assign(particles.points.userData, { place, owner: o.node });
    }
  }

  /** Calls `draw` with only this place to be seen. */
  only(room, draw) {
    if (!this.list.length) { draw(); return; }
    const hidden = [], { scene } = this, { background } = scene;
    for (const child of scene.children) {
      let { place } = child.userData;
      if (place === 'moves') place = this.at(at.setFromMatrixPosition((child.userData.owner ?? child).matrixWorld), 0.5);
      if (place !== undefined && place !== room && child.visible) { child.visible = false; hidden.push(child); }
    }
    if (room) scene.background = room.around;
    draw();
    scene.background = background;
    for (const child of hidden) child.visible = true;
  }
}
