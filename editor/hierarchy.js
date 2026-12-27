// The list of everything in the scene.
import { button, h, icon, menu, menuUnder, askText, attempt, toast } from './dom.js';
import { addCopies, addObject, deleteSelected, duplicateSelected, editObject, family, find, format, isPrefab, objects, on, select, selected, store } from './store.js';
import { focus, iconFor, localUnder, spotAhead } from './viewport.js';

const api = window.spritez;
const closed = new Set();
const list = h('div', { class: 'tree', role: 'tree', tabIndex: 0, 'aria-label': 'Objects in the scene' });
const title = h('span', { class: 'panel-title' }, 'Objects');
const search = h('input', { type: 'search', placeholder: 'Find an object', class: 'search', onInput: () => draw() });
export const hierarchy = h('section', { class: 'panel' },
  h('header', null, title, button('Add', (e) => menuUnder(e.currentTarget, addItems()), { icon: 'add', kind: 'small' })), search, list);

const SHAPES = ['box', 'sphere', 'capsule', 'cylinder', 'cone', 'plane', 'ramp', 'torus'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function addItems(parent) {
  const add = (name, data, lift = 0) => () => {
    const at = spotAhead();
    addObject({ name, position: parent ? [0, 0, 0] : [at[0], at[1] + lift, at[2]], ...(parent && { parent }), ...data });
  };
  return [
    { heading: 'Solid shapes' },
    ...SHAPES.map((s) => ({ label: s === 'plane' ? 'Floor' : cap(s), icon: s, run: add(s === 'plane' ? 'Floor' : cap(s), { mesh: { shape: s, color: '#d8ddd6' }, body: { type: 'static' }, ...(s === 'plane' && { scale: [20, 1, 20] }) }, s === 'plane' ? 0 : s === 'capsule' ? 1 : 0.5) })),
    { heading: 'Outdoors' },
    { label: 'Ground', icon: 'ground', run: add('Ground', { scale: [80, 1, 80], tags: ['solid'], ground: {}, body: { type: 'static' } }) },
    { label: 'Hill', icon: 'hill', run: add('Hill', { scale: [16, 1, 16], land: { kind: 'hill' } }) },
    { label: 'Valley', icon: 'valley', run: add('Valley', { scale: [60, 1, 60], land: { kind: 'valley', height: 10, edge: 12, crags: 3, round: false } }) },
    { label: 'Flat place', icon: 'flat', run: add('Flat place', { scale: [8, 1, 8], land: { kind: 'flat', edge: 4, round: false, clear: true } }) },
    { label: 'Path', icon: 'path', run: () => {
      const at = spotAhead();
      addCopies([{ id: 'path', name: 'Path', land: { kind: 'path', height: -0.1, edge: 1.5, paint: 1, clear: true } }, ...[[-8, 0, 3], [0, 0, -1], [8, 0, 2]].map((p, i) => ({ id: `point-${i}`, name: `Point ${i + 1}`, parent: 'path', position: p }))], { parent, position: parent ? [0, 0, 0] : at });
    } },
    { label: 'Grass', icon: 'grass', run: add('Grass', { scale: [30, 1, 30], plants: {} }) },
    { label: 'Trees and bushes', icon: 'plants', run: add('Trees', { scale: [30, 1, 30], plants: { kind: 'model', amount: 2, size: 1, see: 0, solid: true } }) },
    { label: 'Water', icon: 'water', run: add('Water', { scale: [30, 1, 30], water: {} }) },
    { heading: 'Everything else' },
    { label: 'Text', icon: 'text', run: add('Text', { mesh: { shape: 'text', text: 'Hello' } }, 1) },
    { label: 'Picture', icon: 'image', run: add('Picture', { mesh: { shape: 'sprite' } }, 1) },
    { label: 'Lamp', icon: 'point', run: add('Lamp', { light: { type: 'point' } }, 3) },
    { label: 'Sun', icon: 'sun', run: add('Sun', { light: { type: 'sun', shadows: true }, rotation: [-50, 35, 0] }, 8) },
    { label: 'Spotlight', icon: 'spot', run: add('Spotlight', { light: { type: 'spot', shadows: true }, rotation: [-90, 0, 0] }, 5) },
    { label: 'Camera', icon: 'camera', run: add('Camera', { camera: {} }, 3) },
    { label: 'Particles', icon: 'particles', run: add('Particles', { particles: {} }, 0.5) },
    { label: 'Sound', icon: 'sound', run: add('Sound', { sound: {} }, 1) },
    { label: 'Empty group', icon: 'empty', run: add('Group', {}) },
  ];
}

let clipboard = null;
export function copySelected() { const o = selected(); if (o) { clipboard = structuredClone(family(o.id)); toast(`Copied ${o.name}`); } }
export function pasteCopied() { if (clipboard) addCopies(clipboard); }

async function rename(o) {
  const name = await askText('Rename object', o.name ?? o.id, 'Name', 'Rename');
  if (name) editObject(o.id, (x) => { x.name = name; });
}

/** Saves an object and its children as a reusable prefab file. */
async function makePrefab(o) {
  const name = await askText('Save as prefab', o.name.replace(/[^\w -]/g, ''), 'Scripts create copies with scene.spawn("this name")', 'Save');
  if (!name) return;
  const copy = structuredClone(family(o.id));
  delete copy[0].parent;
  copy[0].position = [0, 0, 0];
  const path = await attempt(() => api.files.create('prefabs', `${name}.prefab.json`, format({ objects: copy })));
  if (path) toast(`Saved ${path}`);
}

function itemMenu(e, o) {
  e.preventDefault();
  select(o.id);
  menu(e.clientX, e.clientY, [
    { label: 'Focus', icon: 'focus', keys: 'F', run: focus },
    { label: 'Rename', icon: 'rename', keys: 'F2', run: () => rename(o) },
    { label: 'Duplicate', icon: 'copy', keys: 'Ctrl D', run: duplicateSelected },
    { label: 'Add inside…', icon: 'add', run: () => menu(e.clientX, e.clientY, addItems(o.id)) },
    { label: 'Save as prefab…', icon: 'prefab', run: () => makePrefab(o) },
    null,
    { label: 'Delete', icon: 'trash', keys: 'Del', danger: true, run: deleteSelected },
  ]);
}

function reparent(id, parent) {
  if (id === parent || (parent && family(id).some((x) => x.id === parent)) || (find(id).parent ?? null) === parent) return;
  const place = localUnder(id, parent);
  editObject(id, (o) => { Object.assign(o, place); if (parent) o.parent = parent; else delete o.parent; });
}
const dropTarget = (el, parent) => {
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('spritez/object')) { e.preventDefault(); e.stopPropagation(); el.classList.add('drop'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.remove('drop'); const id = e.dataTransfer.getData('spritez/object'); if (id && find(id)) reparent(id, parent); });
};
dropTarget(list, null);

function row(o, depth, hasKids) {
  const hidden = o.visible === false;
  const el = h('div', {
    class: `row ${store.selected === o.id ? 'on' : ''} ${hidden ? 'faded' : ''}`, role: 'treeitem', 'aria-selected': String(store.selected === o.id), draggable: true, style: { paddingLeft: `${8 + depth * 14}px` }, data: { id: o.id },
    onClick: () => { select(o.id); list.focus(); }, onDblclick: () => { select(o.id); focus(); }, onContextmenu: (e) => itemMenu(e, o),
    onDragstart: (e) => { e.dataTransfer.setData('spritez/object', o.id); e.dataTransfer.effectAllowed = 'move'; },
  },
  h('span', { class: `twist ${hasKids ? '' : 'none'}`, onClick: (e) => { e.stopPropagation(); if (!closed.delete(o.id)) closed.add(o.id); draw(); } }, icon(closed.has(o.id) ? 'right' : 'down', 13)),
  icon(iconFor(o), 15), h('span', { class: 'label' }, o.name ?? o.id),
  o.scripts?.length ? h('span', { class: 'badge', title: o.scripts.map((s) => s.file).join('\n') }, icon('script', 12)) : null,
  h('button', { type: 'button', class: 'mini', title: hidden ? 'Show' : 'Hide', 'aria-label': hidden ? 'Show' : 'Hide', onClick: (e) => { e.stopPropagation(); editObject(o.id, (x) => { if (hidden) delete x.visible; else x.visible = false; }); } }, icon(hidden ? 'eyeOff' : 'eye', 14)));
  dropTarget(el, o.id);
  return el;
}

function draw() {
  title.textContent = isPrefab() ? `Prefab: ${store.scenePath.split('/').pop().replace('.prefab.json', '')}` : 'Objects';
  const all = objects();
  const rows = [];
  const text = search.value.trim().toLowerCase();
  search.hidden = all.length < 12 && !text;
  if (text) {
    for (const o of all) if (`${o.name} ${(o.tags ?? []).join(' ')}`.toLowerCase().includes(text)) rows.push(row(o, 0, false));
  } else {
    const kids = new Map();
    for (const o of all) { const p = o.parent ?? null; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(o); }
    const visit = (o, depth) => {
      const below = kids.get(o.id) ?? [];
      rows.push(row(o, depth, below.length > 0));
      if (!closed.has(o.id)) below.forEach((c) => visit(c, depth + 1));
    };
    (kids.get(null) ?? []).forEach((o) => visit(o, 0));
  }
  if (!rows.length) rows.push(h('p', { class: 'empty' }, text ? 'Nothing matches.' : 'Nothing here yet. Press Add to put something in the scene.'));
  list.replaceChildren(...rows);
  list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}

list.addEventListener('keydown', (e) => {
  const rows = [...list.querySelectorAll('.row')];
  const at = rows.findIndex((r) => r.dataset.id === store.selected);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)]; if (next) select(next.dataset.id); }
  if (e.key === 'F2' && selected()) rename(selected());
  if (e.key === 'f' && !e.ctrlKey) focus();
});
on('scene selection', draw);
