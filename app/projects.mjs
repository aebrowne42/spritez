// Game projects on disk: creating, opening, reading, writing and watching files.
import { app, dialog, shell } from 'electron';
import { AsyncLocalStorage } from 'node:async_hooks';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const HOME = path.resolve(import.meta.dirname, '..');
const IGNORED = new Set(['.git', '.spritez', 'node_modules', 'export', '.vscode', '.claude']);

// Every window has one game of its own, and a "desk" with everything that belongs to it (see main.mjs).
// Work for a window runs inside at(desk, ...), also after an await, so code in here only has to say project().
const desks = new AsyncLocalStorage();
export const at = (desk, fn) => desks.run(desk, fn);
export const here = () => desks.getStore();
export const project = () => here().project;

const gamesFolder = () => process.env.SPRITEZ_GAMES ?? path.join(app.getPath('documents'), 'Spritez Games');
const recentsFile = () => path.join(app.getPath('userData'), 'recent.json');
const readJSON = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };

/** Turns a project path into a real one, refusing anything outside the project. */
export function inside(rel) {
  if (!project().root) throw new Error('No project is open');
  const full = path.resolve(project().root, String(rel));
  const back = path.relative(project().root, full);
  if (back.startsWith('..') || path.isAbsolute(back)) throw new Error(`"${rel}" is outside the project`);
  if (back.split(path.sep)[0].toLowerCase() === '.git') throw new Error('The .git folder is off limits');
  return full;
}

const slashes = (p) => p.split(path.sep).join('/');
const checkName = (name) => {
  if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) throw new Error(`"${name}" cannot be used as a name`);
  return name;
};

function remember(root) {
  const list = [root, ...readJSON(recentsFile(), []).filter((p) => p !== root)].slice(0, 20);
  writeFileSync(recentsFile(), JSON.stringify(list));
}

function freeName(folder, name) {
  const dot = name.indexOf('.', 1);
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let out = name;
  for (let i = 2; existsSync(path.join(folder, out)); i++) out = `${stem}-${i}${ext}`;
  return out;
}

export async function walk(dir = project().root, base = '') {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (IGNORED.has(e.name)) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push({ path: rel, folder: true }, ...await walk(path.join(dir, e.name), rel));
    else if (e.isFile()) out.push({ path: rel, folder: false });
  }
  return out;
}

export const projects = {
  list: () => readJSON(recentsFile(), []).map((root) => ({ root, name: readJSON(path.join(root, 'project.json'), null)?.name, open: !!here().holding(root) })).filter((p) => p.name),

  /** The game a new window was opened for, if any. */
  starting() { const root = here().starting; here().starting = null; return root ? projects.open(root) : null; },

  templates: () => readdirSync(path.join(HOME, 'templates'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('_'))
    .map((e) => ({ id: e.name, ...readJSON(path.join(HOME, 'templates', e.name, 'template.json'), {}) })).sort((a, b) => a.order - b.order),

  create({ name, template }) {
    name = checkName(String(name).trim());
    const root = path.join(gamesFolder(), name);
    if (existsSync(root)) throw new Error(`There is already a game called "${name}"`);
    if (!projects.templates().some((t) => t.id === template)) throw new Error('Unknown template');
    mkdirSync(root, { recursive: true });
    const skip = (src) => path.basename(src) !== 'template.json';
    cpSync(path.join(HOME, 'templates', '_all'), root, { recursive: true });
    cpSync(path.join(HOME, 'templates', template), root, { recursive: true, filter: skip });
    writeFileSync(path.join(root, '.gitignore'), '.spritez/\nexport/\nnode_modules/\n');
    for (const d of ['assets', 'prefabs', 'scenes', 'scripts']) mkdirSync(path.join(root, d), { recursive: true });
    const info = readJSON(path.join(root, 'project.json'), {});
    writeFileSync(path.join(root, 'project.json'), `${JSON.stringify({ name, ...info }, null, 2)}\n`);
    return projects.open(root);
  },

  /** Opens a game in this window. If this window already has one, or another window has that game, it is shown there: { elsewhere: true }. */
  open(root) {
    root = path.resolve(String(root));
    const info = readJSON(path.join(root, 'project.json'), null);
    if (!info?.name) throw new Error('That folder is not a Spritez game (it has no project.json)');
    const holder = here().holding(root);
    if (holder) { holder.show(); return { elsewhere: true }; }
    if (project().root) { here().openWindow(root); return { elsewhere: true }; }
    here().project = { root, info };
    // The guide Claude reads belongs to the editor, so it always matches the current engine.
    mkdirSync(path.join(root, '.spritez'), { recursive: true });
    // It also says where Spritez itself is, so that Claude can look things up there and improve it.
    const guide = readFileSync(path.join(HOME, 'templates', '_guide.md'), 'utf8').replaceAll('{{SPRITEZ}}', () => slashes(HOME));
    writeFileSync(path.join(root, '.spritez', 'GUIDE.md'), guide);
    cpSync(path.join(HOME, 'engine', 'spritez.d.ts'), path.join(root, '.spritez', 'spritez.d.ts'));
    remember(root);
    startWatching(root);
    return { root, info };
  },

  async openFolder() {
    const { filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath: existsSync(gamesFolder()) ? gamesFolder() : undefined, title: 'Open a Spritez game folder' });
    return filePaths[0] ? projects.open(filePaths[0]) : null;
  },

  forget(root) { writeFileSync(recentsFile(), JSON.stringify(readJSON(recentsFile(), []).filter((p) => p !== root))); },

  close() {
    here().watcher?.close();
    Object.assign(here(), { watcher: null, project: { root: null, info: null } });
  },

  async update(changes) {
    const file = inside('project.json');
    project().info = { ...readJSON(file, project().info), ...changes };
    await fs.writeFile(file, `${JSON.stringify(project().info, null, 2)}\n`);
    return project().info;
  },
};

function startWatching(root) {
  const desk = here(), { project } = desk;
  const changed = new Set();
  let timer = null, lost = false;
  desk.watcher = watch(root, { recursive: true }, (_type, name) => {
    if (name) {
      const rel = slashes(name);
      if (IGNORED.has(rel.split('/')[0])) return;
      changed.add(rel);
    } else lost = true;   // so much changed at once that Windows forgot what it was
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (desk.project !== project) return;
      if (lost) { lost = false; for (const f of await walk(root).catch(() => [])) if (!f.folder) changed.add(f.path); }
      if (desk.project !== project) return;
      if (changed.has('project.json')) project.info = readJSON(path.join(root, 'project.json'), project.info);
      desk.send('files:changed', [...changed], project.info);
      changed.clear();
    }, 120);
  });
  desk.watcher.on('error', () => {});
}

export const files = {
  list: () => walk(),
  read: (rel) => fs.readFile(inside(rel), 'utf8'),

  /** Saves text. With `expected`, refuses if someone else (like Claude) changed the file meanwhile. */
  async write(rel, text, expected) {
    const file = inside(rel);
    if (expected !== undefined && expected !== null) {
      const now = await fs.readFile(file, 'utf8').catch(() => null);
      if (now !== null && now !== expected) return { conflict: now };
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    // Write beside the file and swap, so a crash can never leave it half written.
    const temp = path.join(project().root, '.spritez', `write-${process.pid}-${Math.random().toString(36).slice(2)}`);
    await fs.writeFile(temp, text);
    try { await fs.rename(temp, file); } catch { await fs.writeFile(file, text); await fs.rm(temp, { force: true }); }
    return { saved: true };
  },

  async create(folder, name, text) {
    const dir = inside(folder);
    await fs.mkdir(dir, { recursive: true });
    const free = freeName(dir, checkName(name));
    await fs.writeFile(path.join(dir, free), text, { flag: 'wx' });
    return slashes(path.join(folder, free));
  },

  async mkdir(folder, name) { await fs.mkdir(path.join(inside(folder), checkName(name))); },

  async duplicate(rel) {
    const file = inside(rel);
    const name = freeName(path.dirname(file), path.basename(file));
    await fs.cp(file, path.join(path.dirname(file), name), { recursive: true });
    return slashes(path.join(path.dirname(rel), name));
  },

  /** Renames or moves, and fixes every scene, prefab and project setting that mentioned the old path. */
  async rename(from, to) {
    const a = inside(from), b = inside(to);
    if (a === project().root) throw new Error('The project folder cannot be moved from here');
    to.split('/').forEach(checkName);
    if (existsSync(b) && a.toLowerCase() !== b.toLowerCase()) throw new Error(`"${to}" already exists`);
    await fs.mkdir(path.dirname(b), { recursive: true });
    await fs.rename(a, b);
    for (const f of await walk()) {
      if (!f.path.endsWith('.json')) continue;
      const file = inside(f.path);
      const text = await fs.readFile(file, 'utf8');
      const next = text.replaceAll(`"${from}"`, `"${to}"`).replaceAll(`"${from}/`, `"${to}/`);
      if (next !== text) await fs.writeFile(file, next);
    }
    project().info = readJSON(inside('project.json'), project().info);
    return project().info;
  },

  async trash(rel) {
    const file = inside(rel);
    if (file === project().root || rel === 'project.json') throw new Error('The game needs that file');
    await shell.trashItem(file);
  },

  async import(sources, folder = 'assets') {
    const dir = inside(folder);
    await fs.mkdir(dir, { recursive: true });
    const made = [];
    for (const source of sources) {
      const name = freeName(dir, path.basename(source));
      await fs.cp(source, path.join(dir, name), { recursive: true });
      made.push(slashes(path.join(folder, name)));
    }
    return made;
  },

  async importDialog(folder) {
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Add files to your game', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Models, pictures and sounds', extensions: ['glb', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'mp3', 'wav', 'ogg', 'm4a', 'flac'] }, { name: 'Everything', extensions: ['*'] }],
    });
    return files.import(filePaths, folder);
  },

  reveal: (rel) => { shell.showItemInFolder(inside(rel)); },
};
