import { Script, scene, audio } from 'spritez';

export default class Coin extends Script {
  static props = { spin: 140 };

  update(dt) {
    this.object.rotation.y += this.spin * dt;
  }

  onTrigger(other) {
    if (!other.hasTag('player')) return;
    scene.spawn('Sparkle', this.object.worldPosition);
    audio.beep({ from: 880, to: 1320, time: 0.12, volume: 0.12 });
    scene.find('Game').getScript('game').collect();
    this.object.destroy();
  }
}
