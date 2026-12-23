import { Script, audio } from 'spritez';

export default class Ball extends Script {
  static props = { seconds: 6 };

  start() {
    this.after(this.seconds, () => this.object.destroy());
  }

  onCollide(other) {
    if (other.hasTag('crate')) audio.beep({ from: 180, to: 60, time: 0.12, volume: 0.15 });
  }
}
