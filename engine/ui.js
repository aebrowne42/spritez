// Text and buttons drawn on top of the game.
const SPOTS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'];

class UI {
  items = new Map();

  attach(root) {
    this.root = root;
    this.spots = Object.fromEntries(SPOTS.map((name) => {
      const el = document.createElement('div');
      el.className = `spot ${name}`;
      root.append(el);
      return [name, el];
    }));
  }

  put(id, tag, at, style) {
    let el = this.items.get(id);
    if (!el || el.tagName.toLowerCase() !== tag) {
      el?.remove();
      el = document.createElement(tag);
      this.items.set(id, el);
    }
    const spot = this.spots[at] ?? this.spots['top-left'];
    if (el.parentNode !== spot) spot.append(el);
    Object.assign(el.style, style);
    return el;
  }

  /** Show or update a line of text. Use the same id to change it later. */
  text(id, text, { at = 'top-left', size = 24, color = '#ffffff' } = {}) {
    const el = this.put(id, 'div', at, { fontSize: `${size}px`, color });
    if (el.textContent !== String(text)) el.textContent = text;
  }

  button(id, label, onClick, { at = 'center', size = 22 } = {}) {
    const el = this.put(id, 'button', at, { fontSize: `${size}px` });
    el.textContent = label;
    el.onclick = onClick;
  }

  /** A bar from 0 to 1, for health or progress. */
  bar(id, value, { at = 'top-left', color = '#ff7a45', width = 200 } = {}) {
    const el = this.put(id, 'section', at, { width: `${width}px` });
    if (!el.firstChild) el.append(document.createElement('i'));
    Object.assign(el.firstChild.style, { width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color });
  }

  remove(id) { this.items.get(id)?.remove(); this.items.delete(id); }
  clear() { for (const id of [...this.items.keys()]) this.remove(id); }
}

export const ui = new UI();
