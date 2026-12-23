import { Script, input, scene, audio, ui, clamp } from 'spritez';

export default class Player extends Script {
  static props = { speed: 6, runSpeed: 10, jumpPower: 8, sensitivity: 0.12, throwSpeed: 38 };

  start() {
    this.home = this.object.position.clone();
    this.eyes = this.object.children.find((c) => c.name === 'Eyes');
    input.lockMouse();
    ui.text('aim', '+', { at: 'center', size: 26 });
    ui.text('help', 'Click to throw, WASD to move, Shift to run, Space to jump', { at: 'bottom', size: 16 });
  }

  update(dt) {
    // Turn the whole body left and right, but only tilt the eyes up and down.
    if (input.mouse.locked) {
      this.object.rotation.y -= input.mouse.dx * this.sensitivity;
      this.eyes.rotation.x = clamp(this.eyes.rotation.x - input.mouse.dy * this.sensitivity, -85, 85);
    }

    const speed = input.held('shift') ? this.runSpeed : this.speed;
    const move = this.object.forward.multiplyScalar(input.y).add(this.object.right.multiplyScalar(input.x));
    if (move.length() > 1) move.normalize();
    this.object.walk(move.x * speed, move.z * speed);
    if (input.pressed('space') && this.object.grounded) this.object.jump(this.jumpPower);

    if (input.pressed('mouse')) this.throwBall();
    if (this.object.position.y < -15) this.object.position.copy(this.home);
  }

  throwBall() {
    const aim = this.eyes.forward;
    const from = this.eyes.worldPosition.add(aim.clone().multiplyScalar(1));
    const ball = scene.spawn('Ball', from);
    ball.setVelocity(aim.x * this.throwSpeed, aim.y * this.throwSpeed, aim.z * this.throwSpeed);
    audio.beep({ from: 320, to: 140, time: 0.1, wave: 'triangle' });
  }
}
