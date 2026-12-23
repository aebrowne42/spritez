import { Script, input, scene, clamp, vec } from 'spritez';

// Circles around the target. Click the game, then move the mouse to look around.
export default class FollowCamera extends Script {
  static props = { target: 'Player', distance: 10, height: 1, sensitivity: 0.15 };

  start() {
    this.target = scene.find(this.target);
    this.turn = 0;
    this.tilt = 25;
    input.lockMouse();
  }

  lateUpdate(dt) {
    if (!this.target?.alive) return;
    if (input.mouse.locked) {
      this.turn -= input.mouse.dx * this.sensitivity;
      this.tilt += input.mouse.dy * this.sensitivity;
    }
    this.turn -= input.pad.lookX * 160 * dt;
    this.tilt = clamp(this.tilt - input.pad.lookY * 100 * dt, 5, 75);

    const t = this.turn * Math.PI / 180;
    const u = this.tilt * Math.PI / 180;
    const away = vec(Math.sin(t) * Math.cos(u), Math.sin(u), Math.cos(t) * Math.cos(u));
    const middle = this.target.worldPosition;
    middle.y += this.height;

    // Come closer if a wall is in the way.
    const wall = scene.raycast(middle, away, this.distance, this.target);
    const distance = wall ? Math.max(1.5, wall.distance - 0.3) : this.distance;
    this.object.position.copy(middle).add(away.multiplyScalar(distance));
    this.object.lookAt(middle);
  }
}
