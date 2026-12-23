// Text and buttons drawn on top of the game.
// 'screen' covers everything, for things such as a crosshair or a red edge when you get hurt.
const SPOTS = ['screen', 'top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'];

class UI {
  items = new Map();

  attach(root, url = (path) => path) {
    this.root = root;
    this.url = url;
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

  /** Your own piece of web page on top of the game, for when text, buttons and bars are not enough. Returns the element, so you can change it later. */
  html(id, html, { at = 'top-left' } = {}) {
    const el = this.put(id, 'article', at, {});
    if (el.source !== html) {
      el.innerHTML = html.replace(/(src=["']|url\(["']?)(assets\/[^"')]+)/g, (all, before, path) => before + this.url(path));   // pictures of this project
      el.source = html;
    }
    return el;
  }

  /** Hides everything behind a dark screen while a level gets ready. The word "Loading" only shows up when it takes a moment. */
  loading(busy) { this.root.classList.toggle('loading', busy); }

  remove(id) { this.items.get(id)?.remove(); this.items.delete(id); }
  clear() { for (const id of [...this.items.keys()]) this.remove(id); }
}

export const ui = new UI();
