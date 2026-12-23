// The project's files and folders.
import { fileKind } from '../engine/schema.js';
import { askText, attempt, button, confirm, h, icon, menu, menuUnder, toast } from './dom.js';
import { editObject, find, flush, format, on, openScene, selectAsset, store } from './store.js';
import { addFile } from './viewport.js';
import { closeCode, moveCode, openCode } from './code.js';
import { showTab } from './tabs.js';

const api = window.spritez;
const shut = new Set();
let current = null;
const tree = h('div', { class: 'tree', role: 'tree', 'aria-label': 'Files' });
export const filesPanel = h('section', { class: 'panel' }, h('header', null, h('span', { class: 'panel-title' }, 'Files'), button('New', (e) => menuUnder(e.currentTarget, newItems()), { icon: 'add', kind: 'small' })), tree);

const parentOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const nameOf = (path) => path.split('/').pop();
const stem = (name) => name.trim().replace(/\.js$/, '').replace(/[^\w -]/g, '');

const starter = (name) => `import { Script, input, scene, ui, audio, random } from 'spritez';

export default class ${name.replace(/(^|[\s_-]+)(\w)/g, (_m, _s, c) => c.toUpperCase()).replace(/\W/g, '').replace(/^(?=\d)/, 'S') || 'MyScript'} extends Script {
  // These show up as settings in the Details panel.
  static props = { speed: 2 };

  // Runs once, when the object appears.
  start() {
  }

  // Runs every frame. dt is the time since the last frame, in seconds.
  update(dt) {
    this.object.rotation.y += this.speed * 45 * dt;
  }
}
`;

export async function newScript(folder = 'scripts', attachTo = null) {
  const name = stem(await askText('New script', 'spinner', 'What does it do?', 'Create') ?? '');
  if (!name) return;
  const path = await attempt(() => api.files.create(folder, `${name}.js`, starter(name)));
  if (!path) return;
  if (attachTo && find(attachTo)) editObject(attachTo, (o) => { (o.scripts ??= []).push({ file: path }); });
  await openCode(path);
}

async function newScene() {
  const name = stem(await askText('New scene', 'level 2', 'Name', 'Create') ?? '');
  if (!name) return;
  const scene = { settings: {}, objects: [
    { id: 'sun', name: 'Sun', position: [0, 10, 0], rotation: [-50, 35, 0], light: { type: 'sun', shadows: true } },
    { id: 'camera', name: 'Camera', position: [0, 5, 12], rotation: [-18, 0, 0], camera: {} },
    { id: 'ground', name: 'Ground', scale: [40, 1, 40], mesh: { shape: 'plane', color: '#8fae7e' }, body: { type: 'static' } },
  ] };
  const path = await attempt(() => api.files.create('scenes', `${name}.scene.json`, format(scene)));
  if (path) await openFile(path);
}

export function newItems(folder = '') {
  return [
    { label: 'Script', icon: 'script', run: () => newScript(folder.startsWith('scripts') ? folder : 'scripts') },
    { label: 'Scene', icon: 'scene', run: newScene },
    { label: 'Folder', icon: 'folderPlus', run: async () => { const name = await askText('New folder', 'folder', 'Name', 'Create'); if (name) await attempt(() => api.files.mkdir(folder, name)); } },
    null,
    { label: 'Add models, pictures, sounds…', icon: 'upload', run: () => attempt(() => api.files.importDialog(folder.startsWith('assets') ? folder : 'assets')) },
  ];
}

export async function openFile(path) {
  const kind = fileKind(path);
  if (kind === 'scene' || kind === 'prefab') {
    await attempt(async () => { await openScene(path); showTab('scene'); if (kind === 'scene') await api.projects.update({ lastScene: path }); });
  } else if (kind === 'script' || /\.(json|md|txt|css|html|glsl|ts|mjs)$/i.test(path)) await openCode(path);
  else selectAsset(path);
}

async function rename(path, folder) {
  const old = nameOf(path);
  const suffix = folder ? '' : /(\.(scene|prefab)\.json|\.[^.]+)$/.exec(old)?.[0] ?? '';
  const name = await askText('Rename', old.slice(0, old.length - suffix.length), 'New name', 'Rename');
  if (name) await move(path, [parentOf(path), name + suffix].filter(Boolean).join('/'));
}
async function move(from, to) {
  if (from === to) return;
  await attempt(async () => {
    await flush();
    store.info = await api.files.rename(from, to);
    moveCode(from, to);
    if (store.scenePath === from || store.scenePath?.startsWith(`${from}/`)) await openScene(to + store.scenePath.slice(from.length));
  });
}
async function remove(path, folder) {
  if (path === store.scenePath || (folder && store.scenePath?.startsWith(`${path}/`))) return toast('That scene is open. Open another one first.');
  if (path === store.info.startScene) return toast('The game starts in that scene. Choose a different start scene first.');
  if (!await confirm(`Delete ${nameOf(path)}?`, 'It goes to the Recycle Bin, so you can get it back.', 'Delete')) return;
  if (await attempt(async () => { await api.files.trash(path); return true; })) closeCode(path);
}

function itemMenu(e, path, folder) {
  e.preventDefault();
  e.stopPropagation();
  const kind = folder ? 'folder' : fileKind(path);
  menu(e.clientX, e.clientY, [
    ...(folder ? [...newItems(path), null] : [{ label: 'Open', icon: kind, run: () => openFile(path) }]),
    ['scene', 'prefab'].includes(kind) && { label: 'Open as text', icon: 'other', run: () => openCode(path) },
    ['prefab', 'model', 'image', 'audio'].includes(kind) && { label: 'Add to the scene', icon: 'add', run: () => attempt(() => addFile(path)) },
    kind === 'scene' && { label: 'Start the game here', icon: 'flag', run: () => attempt(async () => { store.info = await api.projects.update({ startScene: path }); draw(); }) },
    { label: 'Rename', icon: 'rename', run: () => rename(path, folder) },
    !folder && { label: 'Duplicate', icon: 'copy', run: () => attempt(() => api.files.duplicate(path)) },
    { label: 'Show in Explorer', icon: 'folderOpen', run: () => attempt(() => api.files.reveal(path)) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, run: () => remove(path, folder) },
  ]);
}

function dropInto(el, folder) {
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('spritez/file')) { e.preventDefault(); e.stopPropagation(); el.classList.add('drop'); } });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('drop');
    const own = e.dataTransfer.getData('spritez/file');
    if (own) { if (parentOf(own) !== folder && !`${folder}/`.startsWith(`${own}/`)) move(own, [folder, nameOf(own)].filter(Boolean).join('/')); return; }
    const paths = [...e.dataTransfer.files].map((f) => api.pathOf(f)).filter(Boolean);
    if (paths.length) attempt(async () => { const made = await api.files.import(paths, folder || 'assets'); toast(`Added ${made.length === 1 ? nameOf(made[0]) : `${made.length} files`}`); });
  });
}
dropInto(tree, '');

function draw() {
  if (!store.project) return;
  const rows = [];
  const visit = (folder, depth) => {
    const here = store.files.filter((f) => parentOf(f.path) === folder && !nameOf(f.path).startsWith('.')).sort((a, b) => b.folder - a.folder || a.path.localeCompare(b.path, undefined, { numeric: true }));
    for (const f of here) {
      const closed = shut.has(f.path);
      const kind = f.folder ? (closed ? 'folder' : 'folderOpen') : fileKind(f.path);
      const label = nameOf(f.path).replace(/\.(scene|prefab)\.json$/, '');
      const el = h('div', {
        class: `row ${f.path === current ? 'on' : ''} ${f.path === store.scenePath ? 'open' : ''}`, role: 'treeitem', tabIndex: 0, title: f.path, draggable: true, style: { paddingLeft: `${8 + depth * 14}px` },
        onClick: () => { if (f.folder) { if (!shut.delete(f.path)) shut.add(f.path); draw(); } else { current = f.path; openFile(f.path); draw(); } },
        onKeydown: (e) => { if (e.key === 'Enter') e.currentTarget.click(); if (e.key === 'F2') rename(f.path, f.folder); if (e.key === 'Delete') { e.stopPropagation(); remove(f.path, f.folder); } },
        onContextmenu: (e) => itemMenu(e, f.path, f.folder),
        onDragstart: (e) => { e.dataTransfer.setData('spritez/file', f.path); e.dataTransfer.effectAllowed = 'copyMove'; },
      }, icon(kind, 15), h('span', { class: 'label' }, label), f.path === store.info?.startScene && h('span', { class: 'badge', title: 'The game starts here' }, icon('flag', 12)));
      if (f.folder) dropInto(el, f.path);
      rows.push(el);
      if (f.folder && !closed) visit(f.path, depth + 1);
    }
  };
  visit('', 0);
  tree.replaceChildren(...rows);
}
tree.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(e.clientX, e.clientY, newItems()); });
on('files scene-opened project', draw);
on('selection', () => { if (store.selected && current) { current = null; draw(); } });
