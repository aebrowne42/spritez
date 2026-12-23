import { Script, scene, ui, input } from 'spritez';

// Counts the crates that are still up on the ledge.
export default class Game extends Script {
  static props = { fallenBelow: 2 };

  start() {
    this.crates = scene.findAll('crate');
    this.won = false;
  }

  update() {
    if (this.won) return;
    const left = this.crates.filter((c) => c.position.y > this.fallenBelow).length;
    ui.text('left', `Crates left ${left}`, { at: 'top-left', size: 28 });
    if (left === 0) {
      this.won = true;
      ui.remove('aim');
      ui.text('win', 'Ledge cleared!', { at: 'center', size: 52 });
      ui.button('again', 'Play again', () => scene.restart(), { at: 'center' });
      input.unlockMouse();
    }
  }
}
