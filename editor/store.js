// The open project and scene, with undo and autosave.
//
// The scene file on disk is the truth. Edits here are saved within half a second,
// and edits made elsewhere (by Claude, say) show up here straight away.
import { sceneProblem } from '../engine/schema.js';
import { toast } from './dom.js';

const api = window.spritez;
const listeners = {};
export const on = (events, fn) => { for (const e of events.split(' ')) (listeners[e] ??= []).push(fn); };
export const emit = (event, ...args) => { for (const fn of listeners[event] ?? []) fn(...args); };

export const store = { project: null, info: null, files: [], scene: null, scenePath: null, selected: null, asset: null };

let past = [], future = [];
let mergeKey = null;
let disk = null; // the text last known to be in the file
let saveTimer = null;
let dirty = false;

export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;
export const objects = () => store.scene?.objects ?? [];
export const find = (id, scene = store.scene) => scene?.objects.find((o) => o.id === id) ?? null;
export const selected = () => find(store.selected);
export const isPrefab = () => !!store.scenePath?.endsWith('.prefab.json');

/** Readable JSON: short lists of numbers or words stay on one line. */
export function format(data) {
  return `${JSON.stringify(data, null, 2).replace(/\[\n\s+((?:-?[\d.e+-]+|"[^"\n]*")(?:,\n\s+(?:-?[\d.e+-]+|"[^"\n]*"))*)\n\s+\]/g, (_m, inner) => `[${inner.replace(/,\n\s+/g, ', ')}]`)}\n`;
}

export function select(id) {
  store.asset = null;
  store.selected = id && find(id) ? id : null;
  mergeKey = null;
  emit('selection');
}
export function selectAsset(path) {
  store.asset = path;
  store.selected = null;
  emit('selection');
}

/** Change the scene. `change` gets a copy to modify. Edits sharing a `merge` key become one undo step. */
export function edit(change, { merge = null, from = null } = {}) {
  if (!store.scene) return;
  const draft = structuredClone(store.scene);
  change(draft);
  if (!merge || merge !== mergeKey) past.push(store.scene);
  if (past.length > 200) past.shift();
  mergeKey = merge;
  future = [];
  replace(draft, from);
  saveSoon();
}
export const endMerge = () => { mergeKey = null; };
export const editObject = (id, change, options) => edit((s) => { const o = find(id, s); if (o) change(o, s); }, options);

function replace(scene, from) {
  store.scene = scene;
  if (store.selected && !find(store.selected)) { store.selected = null; emit('selection'); }
  emit('scene', from);
}

export function undo() { if (!past.length) return; future.push(store.scene); mergeKey = null; replace(past.pop()); saveSoon(); }
export function redo() { if (!future.length) return; past.push(store.scene); mergeKey = null; replace(future.pop()); saveSoon(); }

function saveSoon() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flush().catch((e) => toast(`The scene could not be saved: ${e.message}`, 'error')), 400);
}

let saving = Promise.resolve();
/** Write any waiting scene changes now. */
export function flush() {
  clearTimeout(saveTimer);
  saving = saving.catch(() => {}).then(async () => {
    if (!dirty || !store.scenePath) return;
    dirty = false;
    const text = format(store.scene);
    const path = store.scenePath;
    if (text === disk) return;
    let result;
    try { result = await api.files.write(path, text, disk); } catch (e) { dirty = true; throw e; }
    if (result.conflict !== undefined) takeFromDisk(result.conflict);
    else if (path === store.scenePath) disk = text;
  });
  return saving;
}

function parse(text, path) {
  let scene;
  try { scene = JSON.parse(text); } catch (e) { throw new Error(`${path} is not valid JSON: ${e.message}`); }
  const problem = sceneProblem(scene);
  if (problem) throw new Error(`${path}: ${problem}`);
  scene.settings ??= {};
  return scene;
}

function takeFromDisk(text) {
  if (text === disk) return;
  let scene;
  try { scene = parse(text, store.scenePath); } catch (e) { toast(e.message, 'error'); return; }
  clearTimeout(saveTimer);
  dirty = false;
  disk = text;
  past.push(store.scene);
  future = [];
  mergeKey = null;
  replace(scene);
  toast('The scene was changed outside the editor. Undo brings back what you had.');
}

export async function openScene(path) {
  await flush();
  const text = await api.files.read(path);
  const scene = parse(text, path);
  Object.assign(store, { scenePath: path, selected: null, asset: null });
  disk = text;
  dirty = false;
  past = [];
  future = [];
  mergeKey = null;
  replace(scene);
  emit('selection');
  emit('scene-opened');
}

export async function refreshFiles() {
  store.files = await api.files.list();
  emit('files');
}

export async function openProject({ root, info }) {
  Object.assign(store, { project: root, info, scene: null, scenePath: null, selected: null, asset: null });
  await refreshFiles();
  emit('project');
  const first = [info.lastScene, info.startScene, ...store.files.map((f) => f.path).filter((p) => p.endsWith('.scene.json'))].find((p) => p && store.files.some((f) => f.path === p));
  if (first) await openScene(first);
}

api.files.onChange(async (changed, info) => {
  if (!store.project) return;
  store.info = info;
  try {
    await refreshFiles();
    if (store.scenePath && changed.includes(store.scenePath)) {
      const text = await api.files.read(store.scenePath).catch(() => null);
      if (text !== null) takeFromDisk(text);
    }
  } catch (e) { toast(e.message, 'error'); }
  emit('changed', changed);
});

/** "Red Box" becomes red-box, or red-box-2 if that is taken. */
export function freshId(name, scene = store.scene) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'object';
  let id = base;
  for (let i = 2; find(id, scene); i++) id = `${base}-${i}`;
  return id;
}
export function freshName(name, scene = store.scene) {
  const base = name.replace(/ \d+$/, '');
  let out = name;
  for (let i = 2; scene.objects.some((o) => o.name === out); i++) out = `${base} ${i}`;
  return out;
}

export function family(id, scene = store.scene) {
  const out = [];
  const visit = (o) => { out.push(o); for (const c of scene.objects) if (c.parent === o.id) visit(c); };
  const first = find(id, scene);
  if (first) visit(first);
  return out;
}

export function addObject(data) {
  let id;
  edit((s) => {
    id = freshId(data.name, s);
    s.objects.push({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], ...data, id, name: freshName(data.name, s) });
  });
  select(id);
  return id;
}

/** Adds copies of objects with new ids. The first one is the top of the group. */
export function addCopies(list, { parent, position } = {}) {
  let first;
  edit((s) => {
    const ids = new Map();
    for (const source of list) {
      const o = structuredClone(source);
      o.name = ids.size ? o.name : freshName(o.name ?? o.id, s);
      o.id = freshId(o.name ?? o.id, s);
      ids.set(source.id, o.id);
      if (ids.size > 1) o.parent = ids.get(source.parent) ?? ids.values().next().value;
      else {
        first = o.id;
        if (parent) o.parent = parent; else delete o.parent;
        if (position) o.position = position;
      }
      s.objects.push(o);
    }
  });
  select(first);
  return first;
}

export function duplicateSelected() { const o = selected(); if (o) addCopies(family(o.id), { parent: o.parent }); }
export function deleteSelected() {
  const o = selected();
  if (!o) return;
  const gone = new Set(family(o.id).map((x) => x.id));
  edit((s) => { s.objects = s.objects.filter((x) => !gone.has(x.id)); });
}
