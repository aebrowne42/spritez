import { Script, scene, ui, audio, time, save, input } from 'spritez';

// Keeps score and decides when you have won.
export default class Game extends Script {
  start() {
    this.total = scene.findAll('coin').length;
    this.found = 0;
    this.done = false;
    this.show();
    ui.text('help', 'WASD to move, Space to jump, mouse to look', { at: 'bottom', size: 16 });
    this.after(7, () => ui.remove('help'));
  }

  update() {
    if (!this.done) ui.text('clock', time.now.toFixed(1), { at: 'top-right', size: 28 });
  }

  show() {
    ui.text('coins', `Coins ${this.found} / ${this.total}`, { at: 'top-left', size: 28, color: '#ffe08a' });
  }

  collect() {
    this.found++;
    this.show();
    if (this.found === this.total) this.win();
  }

  win() {
    this.done = true;
    const best = Math.min(time.now, save.get('best', Infinity) ?? Infinity);
    save.set('best', best);
    ui.text('win', 'You got them all!', { at: 'center', size: 52 });
    ui.text('best', `Time ${time.now.toFixed(1)}   Best ${best.toFixed(1)}`, { at: 'center', size: 22 });
    ui.button('again', 'Play again', () => scene.restart(), { at: 'center' });
    input.unlockMouse();
    [523, 659, 784, 1047].forEach((from, i) => this.after(i * 0.12, () => audio.beep({ from, time: 0.2, wave: 'triangle' })));
  }
}
