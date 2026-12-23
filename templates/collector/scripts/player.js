import { Script, input, scene, audio } from 'spritez';

export default class Player extends Script {
  static props = { speed: 7, jumpPower: 10, fallLimit: -12 };

  start() {
    this.home = this.object.position.clone();
  }

  update(dt) {
    // Walk relative to where the camera is looking.
    const forward = scene.camera.forward;
    const right = scene.camera.right;
    forward.y = 0;
    forward.normalize();
    const move = forward.multiplyScalar(input.y).add(right.multiplyScalar(input.x));
    if (move.length() > 1) move.normalize();
    this.object.walk(move.x * this.speed, move.z * this.speed);

    // Turn smoothly toward the direction we are walking.
    if (move.length() > 0.1) {
      const goal = Math.atan2(-move.x, -move.z) * 180 / Math.PI;
      const turn = ((goal - this.object.rotation.y + 540) % 360 + 360) % 360 - 180;
      this.object.rotation.y += turn * Math.min(1, dt * 12);
    }

    if (input.pressed('space', 'pad-a') && this.object.grounded) {
      this.object.jump(this.jumpPower);
      audio.beep({ from: 260, to: 520, time: 0.14, wave: 'triangle' });
    }

    // Fell off? Go back to the start.
    if (this.object.position.y < this.fallLimit) {
      this.object.position.copy(this.home);
      this.object.setVelocity(0, 0, 0);
      audio.beep({ from: 300, to: 80, time: 0.4, wave: 'sawtooth' });
    }
  }
}
