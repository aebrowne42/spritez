// The code editor (the same one VS Code uses).
import * as monaco from 'monaco-editor';
import { javascriptDefaults } from 'monaco-editor/language/typescript/monaco.contribution.js';
import types from '../engine/spritez.d.ts';
import { attempt, button, dialog, h, toast } from './dom.js';
import { on, store } from './store.js';
import { addTab, currentTab, removeTab, showTab, updateTab } from './tabs.js';
import { fileKind } from '../engine/schema.js';

const api = window.spritez;
self.MonacoEnvironment = { getWorker: (_id, label) => new Worker(`/workers/${label === 'javascript' || label === 'typescript' ? 'ts' : label === 'json' ? 'json' : 'editor'}.js`) };

javascriptDefaults.setCompilerOptions({ target: 99, module: 99, moduleResolution: 2, allowNonTsExtensions: true, allowJs: true, checkJs: true, strict: false, noImplicitAny: false });
// Files import each other, but only open ones are loaded here, so "cannot find module" means nothing.
javascriptDefaults.setDiagnosticsOptions({ diagnosticCodesToIgnore: [2307, 2792, 7016, 2306] });
javascriptDefaults.addExtraLib(types, 'file:///spritez.d.ts');

monaco.editor.defineTheme('spritez', {
  base: 'vs-dark', inherit: true,
  rules: [
    { token: 'comment', foreground: '7a918b' }, { token: 'keyword', foreground: 'ff9a6e' }, { token: 'string', foreground: 'c3d15f' }, { token: 'number', foreground: 'ffd27a' },
    { token: 'type', foreground: '7fd0c0' }, { token: 'identifier', foreground: 'e6eeeb' }, { token: 'delimiter', foreground: 'a9bbb6' },
  ],
  colors: { 'editor.background': '#182523', 'editor.lineHighlightBackground': '#1f2f2c', 'editorLineNumber.foreground': '#5b716b', 'editorLineNumber.activeForeground': '#b9c8c4', 'editorGutter.background': '#182523', 'editor.selectionBackground': '#ff7a4544', 'editorCursor.foreground': '#ff7a45', 'editorWidget.background': '#1f2f2c', 'editorSuggestWidget.selectedBackground': '#34504a', 'focusBorder': '#ff7a45' },
});

const holder = h('div', { class: 'code-editor' });
const notice = h('div', { class: 'notice hidden' });
const pane = h('div', { class: 'code hidden' }, notice, holder);
let editor = null;
const open = new Map(); // path -> { model, disk, saved, view, theirs }
let shown = null;

const language = (path) => ({ js: 'javascript', mjs: 'javascript', json: 'json', md: 'markdown', css: 'css', html: 'html', ts: 'typescript' }[path.split('.').pop()] ?? 'plaintext');
const isDirty = (f) => f.model.getAlternativeVersionId() !== f.saved;
export const unsaved = () => [...open].filter(([, f]) => isDirty(f)).map(([p]) => p);

function start() {
  if (editor) return;
  editor = monaco.editor.create(holder, { model: null, theme: 'spritez', automaticLayout: true, fontFamily: '"Cascadia Code", Consolas, monospace', fontSize: 14, lineHeight: 22, minimap: { enabled: false }, scrollBeyondLastLine: false, tabSize: 2, padding: { top: 12 }, smoothScrolling: true, fixedOverflowWidgets: true, renderLineHighlight: 'all' });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => attempt(saveAll));
}

function show(path) {
  if (shown && open.has(shown)) open.get(shown).view = editor.saveViewState();
  shown = path;
  const f = open.get(path);
  editor.setModel(f.model);
  if (f.view) editor.restoreViewState(f.view);
  editor.focus();
  drawNotice();
}

export async function openCode(path, line, column = 1) {
  start();
  if (!open.has(path)) {
    const text = await attempt(() => api.files.read(path));
    if (text === undefined) return;
    if (!open.has(path)) addFile(path, text);
  }
  showTab(`code:${path}`);
  if (line) { editor.revealLineInCenter(line); editor.setPosition({ lineNumber: line, column }); }
}

function addFile(path, text) {
  const uri = monaco.Uri.file(`/${path}`);
  monaco.editor.getModel(uri)?.dispose();
  const model = monaco.editor.createModel(text, language(path), uri);
  const f = { model, disk: text, saved: model.getAlternativeVersionId(), view: null, theirs: null };
  open.set(path, f);
  const id = `code:${path}`;
  model.onDidChangeContent(() => updateTab(id, { dirty: isDirty(f) }));
  addTab(id, { label: path.split('/').pop(), title: path, icon: fileKind(path), el: pane, shared: true, shown: () => show(path), close: () => close(path) });
}

async function close(path) {
  const f = open.get(path);
  if (isDirty(f)) {
    const answer = await dialog({ title: `Save ${path.split('/').pop()}?`, body: h('p', null, 'It has changes that are not saved yet.'), actions: [{ label: 'Cancel' }, { label: "Don't save", value: 'drop' }, { label: 'Save', value: 'save', main: true }] });
    if (!answer) return;
    if (answer === 'save' && !await attempt(() => save(path))) return;
  }
  closeCode(path);
}

/** Close without asking. Also closes everything inside a folder. */
export function closeCode(path) {
  for (const [p, f] of [...open]) {
    if (p !== path && !p.startsWith(`${path}/`)) continue;
    open.delete(p);
    if (shown === p) shown = null;
    removeTab(`code:${p}`);
    f.model.dispose();
  }
}

export function moveCode(from, to) {
  for (const [p, f] of [...open]) {
    if (p !== from && !p.startsWith(`${from}/`)) continue;
    const next = to + p.slice(from.length);
    const text = f.model.getValue(), dirty = isDirty(f), wasShown = currentTab() === `code:${p}`;
    closeCode(p);
    addFile(next, f.disk);
    if (dirty) open.get(next).model.setValue(text);
    if (wasShown) showTab(`code:${next}`);
  }
}

async function save(path) {
  const f = open.get(path);
  if (!f || !isDirty(f)) return true;
  const text = f.model.getValue(), version = f.model.getAlternativeVersionId();
  const result = await api.files.write(path, text, f.disk);
  if (result.conflict !== undefined) { f.theirs = result.conflict; showTab(`code:${path}`); drawNotice(); return false; }
  f.disk = text;
  f.saved = version;
  updateTab(`code:${path}`, { dirty: isDirty(f) });
  return true;
}
/** Returns false if some file could not be saved because it also changed on disk. */
export async function saveAll() {
  let ok = true;
  for (const path of unsaved()) if (!await save(path)) ok = false;
  return ok;
}

function drawNotice() {
  const f = open.get(shown);
  notice.classList.toggle('hidden', !f?.theirs && f?.theirs !== '');
  if (!f || f.theirs === null) return;
  notice.replaceChildren(h('span', null, 'This file was also changed outside the editor, probably by Claude.'),
    button('Load that version', () => { take(f, f.theirs); drawNotice(); }, { kind: 'small' }),
    button('Keep mine', () => { f.disk = f.theirs; f.theirs = null; drawNotice(); attempt(saveAll); }, { kind: 'small' }));
}

function take(f, text) {
  f.model.pushEditOperations([], [{ range: f.model.getFullModelRange(), text }], () => null);
  Object.assign(f, { disk: text, saved: f.model.getAlternativeVersionId(), theirs: null });
  for (const [p, x] of open) if (x === f) updateTab(`code:${p}`, { dirty: false });
}

on('changed', async (changed) => {
  for (const path of changed) {
    const f = open.get(path);
    if (!f) continue;
    const text = await api.files.read(path).catch(() => null);
    if (text === null) { if (!store.files.some((x) => x.path === path) && !isDirty(f)) closeCode(path); continue; }
    if (text === f.disk || !open.has(path)) continue;
    if (text === f.model.getValue() || !isDirty(f)) take(f, text); else { f.theirs = text; if (shown === path) drawNotice(); toast(`${path} changed on disk while you were editing it.`); }
  }
});
on('project', () => { for (const p of [...open.keys()]) closeCode(p); });
