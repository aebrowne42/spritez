// The bottom area: Console plus terminal tabs.
import { h, icon } from './dom.js';

const bar = h('div', { class: 'tabs', role: 'tablist' });
const actions = h('div', { class: 'dock-actions' });
const stage = h('div', { class: 'stage' });
export const dock = h('section', { class: 'dock' }, h('div', { class: 'dock-bar' }, bar, actions), stage);
export const setDockActions = (...els) => actions.replaceChildren(...els);
const tabs = new Map();
let current = null;

export function addDock(id, tab) { tabs.set(id, tab); stage.append(tab.el); if (!current) showDock(id); else draw(); }
export function removeDock(id) {
  tabs.get(id)?.el.remove();
  tabs.delete(id);
  if (current === id) showDock([...tabs.keys()].pop()); else draw();
}
export function badge(id, count) { const t = tabs.get(id); if (t && t.count !== count) { t.count = count; draw(); } }
export function showDock(id) {
  current = id;
  for (const [key, t] of tabs) t.el.classList.toggle('hidden', key !== id);
  draw();
  tabs.get(id)?.shown?.();
}
function draw() {
  bar.replaceChildren(...[...tabs].map(([id, t]) => h('div', { class: `tab ${id === current ? 'on' : ''}` },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === current), onClick: () => showDock(id) }, icon(t.icon, 14), t.label, t.count ? h('span', { class: 'count' }, t.count) : null),
    t.close && h('button', { type: 'button', class: 'mini', title: 'Close', 'aria-label': `Close ${t.label}`, onClick: t.close }, icon('close', 13)))));
}
