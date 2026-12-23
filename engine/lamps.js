// Lights that come and go: a shot, an explosion, a glowing thing that flies along.
// Adding a normal three.js light makes every material in the level be built again, which stutters. So a few lights are
// always there, switched off, and whatever shines most into your view gets to use them.
import * as THREE from 'three';

const MOST = 6;
const spot = new THREE.Vector3();

export class Lamps {
  constructor(scene) {
    this.wanted = new Set();
    this.real = Array.from({ length: MOST }, () => {
      const light = new THREE.PointLight('#ffffff', 0, 10, 1.6);
      scene.add(light);
      return light;
    });
  }

  /** `at` is a place or a three.js object to stay with. With `time` it fades out in that many seconds. */
  add({ at, color = '#ffffff', brightness = 1, range = 12, time = 0 }) {
    const lamp = { at: at.isObject3D ? at : new THREE.Vector3().copy(at), color: new THREE.Color(color), brightness, range, time, left: time };
    this.wanted.add(lamp);
    return lamp;
  }

  remove(lamp) { this.wanted.delete(lamp); }

  /** Every frame: hand out the lights. */
  update(dt, eye) {
    const list = [];
    for (const lamp of this.wanted) {
      if (lamp.time > 0 && (lamp.left -= dt) <= 0) { this.wanted.delete(lamp); continue; }
      const place = lamp.at.isObject3D ? lamp.at.getWorldPosition(new THREE.Vector3()) : lamp.at;
      if (lamp.at.isObject3D && !shown(lamp.at)) continue;
      const strength = lamp.brightness * (lamp.time > 0 ? (lamp.left / lamp.time) ** 2 : 1);
      list.push({ lamp, place, strength, counts: strength * lamp.range / (4 + spot.copy(place).distanceTo(eye)) });
    }
    list.sort((a, b) => b.counts - a.counts);
    this.real.forEach((light, i) => {
      const use = list[i];
      light.intensity = use ? use.strength * 30 : 0;
      if (!use) return;
      light.position.copy(use.place);
      light.color.copy(use.lamp.color);
      light.distance = use.lamp.range;
    });
  }
}

function shown(o) {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}
