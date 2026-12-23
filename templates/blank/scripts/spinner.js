import { Script } from 'spritez';

export default class Spinner extends Script {
  static props = { speed: 45 };

  update(dt) {
    this.object.rotation.y += this.speed * dt;
  }
}
