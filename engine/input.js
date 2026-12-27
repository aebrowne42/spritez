// Keyboard, mouse and gamepad.
const NAMES = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  ShiftLeft: 'shift', ShiftRight: 'shift', ControlLeft: 'ctrl', ControlRight: 'ctrl', AltLeft: 'alt', AltRight: 'alt',
};
const BUTTONS = ['mouse', 'mouse-middle', 'mouse-right'];
const PAD = { 0: 'pad-a', 1: 'pad-b', 2: 'pad-x', 3: 'pad-y', 4: 'pad-lb', 5: 'pad-rb', 6: 'pad-lt', 7: 'pad-rt', 8: 'pad-back', 9: 'pad-start', 12: 'pad-up', 13: 'pad-down', 14: 'pad-left', 15: 'pad-right' };

const keyName = (e) => NAMES[e.code] ?? e.code.replace(/^(Key|Digit)/, '').toLowerCase();
const buttonName = (e) => BUTTONS[e.button] ?? `mouse-${e.button}`;

/** Is somebody writing into a text field that a script put on the screen? Then the letters belong there. Escape, and Enter in a field with one line, are for the game all the same. */
const typing = (e) => !!e.target.matches?.('textarea, [contenteditable], input:not([type=range], [type=checkbox], [type=radio], [type=button], [type=color])')
  && e.code !== 'Escape' && !(e.target.tagName === 'INPUT' && /Enter$/.test(e.code));

class Input {
  constructor() {
    this.down = new Set();
    this.justDown = new Set();
    this.justUp = new Set();
    this.pad = { x: 0, y: 0, lookX: 0, lookY: 0 };
    this.mouse = { x: 0, y: 0, dx: 0, dy: 0, wheel: 0, locked: false };
    this.wantsLock = false;
  }

  /** `click` is called with every press of the left button, or of a finger. */
  attach(canvas, click) {
    this.canvas = canvas;
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || /^F\d+$/.test(e.code) || typing(e)) return;
      e.preventDefault();
      if (!e.repeat) this.press(keyName(e));
    });
    addEventListener('keyup', (e) => this.release(keyName(e)));
    addEventListener('blur', () => { for (const k of [...this.down]) this.release(k); });
    const down = (e) => {
      window.focus();
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      this.press(buttonName(e));
      if (this.wantsLock && document.pointerLockElement !== canvas) canvas.requestPointerLock()?.catch?.(() => {});
      if (e.button === 0) click?.(e);
    };
    // The mouse has events of its own. With several buttons at once "pointerdown" only tells about the first one that goes down and "pointerup"
    // about the last one that comes up: the second button would be missed, and the first one would be held for ever.
    canvas.addEventListener('mousedown', down);
    addEventListener('mouseup', (e) => { this.release(buttonName(e)); if (e.button > 2) e.preventDefault(); });   // the side buttons would leave the page
    // Fingers and pens. Without preventDefault the browser sends all of it once more, as if there was a mouse.
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { e.preventDefault(); down(e); } });
    for (const end of ['pointerup', 'pointercancel']) addEventListener(end, (e) => { if (e.pointerType !== 'mouse') this.release(buttonName(e)); });
    addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      this.mouse.dx += e.movementX; this.mouse.dy += e.movementY;
    });
    canvas.addEventListener('wheel', (e) => { this.mouse.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => { this.mouse.locked = document.pointerLockElement === canvas; });
  }

  press(k) { if (!this.down.has(k)) { this.down.add(k); this.justDown.add(k); } }
  release(k) { if (this.down.delete(k)) this.justUp.add(k); }

  held(...keys) { return keys.some((k) => this.down.has(k)); }
  pressed(...keys) { return keys.some((k) => this.justDown.has(k)); }
  released(...keys) { return keys.some((k) => this.justUp.has(k)); }

  /** -1 (left) to 1 (right): A/D, arrow keys or left stick. */
  get x() { return this.held('d', 'right') - this.held('a', 'left') || this.pad.x; }
  /** -1 (back) to 1 (forward): W/S, arrow keys or left stick. */
  get y() { return this.held('w', 'up') - this.held('s', 'down') || this.pad.y; }

  /** Catches the mouse: at once if somebody has just clicked or pressed a key (only then browsers allow it), otherwise with the next click. */
  lockMouse() {
    if (!this.wantsLock && navigator.userActivation?.isActive) this.canvas?.requestPointerLock()?.catch?.(() => {});
    this.wantsLock = true;
  }
  unlockMouse() { this.wantsLock = false; if (document.pointerLockElement) document.exitPointerLock(); }

  readGamepad() {
    const pad = navigator.getGamepads?.().find((g) => g?.connected);
    if (!pad) return;
    const dead = (n) => (Math.abs(n) < 0.15 ? 0 : n);
    this.pad = { x: dead(pad.axes[0]), y: -dead(pad.axes[1]) || 0, lookX: dead(pad.axes[2] ?? 0), lookY: dead(pad.axes[3] ?? 0) };
    pad.buttons.forEach((b, i) => { if (PAD[i]) b.pressed ? this.press(PAD[i]) : this.release(PAD[i]); });
  }

  endFrame() {
    this.justDown.clear();
    this.justUp.clear();
    this.mouse.dx = this.mouse.dy = this.mouse.wheel = 0;
  }
}

export const input = new Input();
