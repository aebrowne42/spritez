import { Script, time } from 'spritez';

// Glides back and forth. "move" is how far it goes from where it starts.
export default class Platform extends Script {
  static props = { move: [0, 3, 0], seconds: 5 };

  start() {
    this.home = this.object.position.clone();
  }

  update() {
    const t = 0.5 - 0.5 * Math.cos(time.now / this.seconds * Math.PI * 2);
    const [x, y, z] = this.move;
    this.object.position.set(this.home.x + x * t, this.home.y + y * t, this.home.z + z * t);
  }
}
