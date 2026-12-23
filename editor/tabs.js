// The tabs across the middle: Scene, Game, and one per open code file.
import { h, icon } from './dom.js';
import { setActive } from './viewport.js';

const bar = h('div', { class: 'tabs', role: 'tablist' });
const stage = h('div', { class: 'stage' });
export const middle = h('main', { class: 'middle' }, bar, stage);

const tabs = new Map(); // id -> { label, icon, el, close, dirty, shown }
let current = null;
export const currentTab = () => current;

export function addTab(id, tab) {
  tabs.set(id, tab);
  if (!tab.el.parentNode) stage.append(tab.el);
  draw();
}
export function removeTab(id) {
  const ids = [...tabs.keys()];
  const tab = tabs.get(id);
  if (!tab) return;
  if (!tab.shared) tab.el.remove();
  tabs.delete(id);
  if (current === id) showTab(ids[ids.indexOf(id) - 1] ?? 'scene'); else draw();
}
export function updateTab(id, changes) { const t = tabs.get(id); if (t) { Object.assign(t, changes); draw(); } }

export function showTab(id) {
  if (!tabs.has(id)) return;
  current = id;
  const tab = tabs.get(id);
  for (const t of tabs.values()) t.el.classList.toggle('hidden', t.el !== tab.el);
  setActive(id === 'scene');
  tab.shown?.();
  draw();
}

function draw() {
  bar.replaceChildren(...[...tabs].map(([id, t]) => h('div', { class: `tab ${id === current ? 'on' : ''}`, title: t.title, onAuxclick: (e) => { if (e.button === 1) t.close?.(); } },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === current), onClick: () => showTab(id) }, icon(t.icon, 14), t.label, t.dirty && h('span', { class: 'dirty', title: 'Not saved yet' })),
    t.close && h('button', { type: 'button', class: 'mini', title: 'Close', 'aria-label': `Close ${t.label}`, onClick: () => t.close() }, icon('close', 13)))));
}
