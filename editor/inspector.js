// Settings for whatever is selected: an object, a file, or the scene itself.
import { COMPONENTS, SETTINGS, FILE_TYPES, fileKind, trim, withDefaults, withSettings } from '../engine/schema.js';
import { attempt, button, h, icon, menuUnder } from './dom.js';
import { edit, editObject, endMerge, on, selected, store } from './store.js';
import { companionOf } from '../engine/assets.js';
import { addFile, animationsOf, assetURL, iconFor, partsOf } from './viewport.js';
import { readProps } from './props.js';
import { openCode } from './code.js';
import { newScript } from './files.js';

const api = window.spritez;
const body = h('div', { class: 'inspector' });
export const inspector = h('section', { class: 'panel' }, h('header', null, h('span', { class: 'panel-title' }, 'Details')), body);

const words = (key) => { const s = key.replace(/([A-Z])/g, ' $1').replace(/[_-]+/g, ' ').toLowerCase(); return s[0].toUpperCase() + s.slice(1); };
const tidy = (n) => String(Math.round(n * 1000) / 1000);
let serial = 0;

/** A number box. Drag its label sideways to change the value smoothly. */
function numberInput(value, set, { min = -Infinity, max = Infinity, step = 0.1 } = {}, handle) {
  const input = h('input', { type: 'text', inputMode: 'decimal', value: tidy(value), spellcheck: false });
  const limit = (n) => Math.min(max, Math.max(min, n));
  const apply = () => {
    // Simple sums like 2*3+1 are allowed.
    const text = input.value.replace(',', '.');
    let n = Number(text);
    if (!Number.isFinite(n) && /^[\d\s.+\-*/()]+$/.test(text)) n = sum(text);
    if (text.trim() && Number.isFinite(n)) { value = limit(n); set(value); }
    input.value = tidy(value);
  };
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', apply);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    const d = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (d) { e.preventDefault(); value = limit(value + d * step * (e.shiftKey ? 10 : 1)); input.value = tidy(value); set(value, `key-${input.id}`); }
  });
  handle?.classList.add('scrub');
  handle?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const key = `scrub-${++serial}`;
    const from = value, x = e.clientX;
    handle.setPointerCapture(e.pointerId);
    const move = (m) => { value = limit(Math.round((from + (m.clientX - x) * step * 0.25 * (m.shiftKey ? 5 : 1)) * 1000) / 1000); input.value = tidy(value); set(value, key); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', () => { handle.removeEventListener('pointermove', move); endMerge(); }, { once: true });
  });
  return input;
}

function sum(text) {
  let i = 0;
  const s = text.replace(/\s/g, '');
  const atom = () => { if (s[i] === '(') { i++; const v = add(); i++; return v; } if (s[i] === '-') { i++; return -atom(); } const m = /^[\d.]+/.exec(s.slice(i)); if (!m) return NaN; i += m[0].length; return Number(m[0]); };
  const times = () => { let v = atom(); while ('*/'.includes(s[i]) && s[i]) v = s[i++] === '*' ? v * atom() : v / atom(); return v; };
  const add = () => { let v = times(); while ('+-'.includes(s[i]) && s[i]) v = s[i++] === '+' ? v + times() : v - times(); return v; };
  const v = add();
  return i === s.length ? v : NaN;
}

function row(label, control, help) {
  const id = control.id || (control.id = `f${++serial}`);
  return h('div', { class: 'field', title: help }, typeof label === 'string' ? h('label', { htmlFor: id }, label) : label, control);
}

/** One setting. `set(value, mergeKey)` saves it; `redraw` is for settings that show or hide others. */
function field(key, spec, value, set, redraw) {
  const label = spec.label ?? words(key);
  const name = h('label', null, label);
  const tie = (el) => { el.id = `f${++serial}`; name.htmlFor = el.id; return row(name, el, spec.help); };
  if (spec.type === 'number') return tie(numberInput(value, set, spec, name));
  if (spec.type === 'bool') return tie(h('input', { type: 'checkbox', class: 'switch', checked: value, onChange: (e) => { set(e.target.checked); redraw(); } }));
  if (spec.type === 'color') {
    const code = h('input', { type: 'text', value, class: 'hex', spellcheck: false, 'aria-label': `${label} code`, onChange: () => { if (/^#[0-9a-f]{6}$/i.test(code.value)) { well.value = code.value; set(code.value); } else code.value = well.value; } });
    const merge = `color-${++serial}`;
    const well = h('input', { type: 'color', value, onInput: () => { code.value = well.value; set(well.value, merge); }, onChange: endMerge });
    well.id = `f${++serial}`; name.htmlFor = well.id;
    return h('div', { class: 'field', title: spec.help }, name, h('div', { class: 'color' }, well, code));
  }
  if (spec.type === 'select') return tie(h('select', { onChange: (e) => { set(e.target.value); redraw(); } }, spec.options.map((o) => h('option', { value: o, selected: o === value }, !o ? 'None' : spec.exact ? o : words(o)))));
  if (spec.type === 'file') {
    const all = store.files.filter((f) => !f.folder && FILE_TYPES[spec.accept].includes(f.path.split('.').pop().toLowerCase())).map((f) => f.path);
    // Pictures such as wall-normal.png come along with wall.png, so they are not a choice.
    const options = spec.accept === 'image' ? all.filter((f) => !/-\w+\.\w+$/.test(f) || !all.some((p) => companionOf(f, p))) : all;
    if (value && !options.includes(value)) options.unshift(value);
    const el = h('select', { onChange: (e) => { set(e.target.value); redraw(); } }, h('option', { value: '' }, options.length ? 'None' : `No ${spec.accept} files yet`), options.map((o) => h('option', { value: o, selected: o === value }, o.replace(/^assets\//, ''))));
    const r = tie(el);
    r.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('spritez/file')) { e.preventDefault(); r.classList.add('drop'); } });
    r.addEventListener('dragleave', () => r.classList.remove('drop'));
    r.addEventListener('drop', (e) => { const p = e.dataTransfer.getData('spritez/file'); r.classList.remove('drop'); if (fileKind(p) === spec.accept) { set(p); redraw(); } });
    return r;
  }
  return tie(h('input', { type: 'text', value, spellcheck: false, onChange: (e) => set(e.target.value) }));
}

function vector(label, value, set, spec) {
  const now = [...value];
  return h('div', { class: 'field' }, h('label', null, label), h('div', { class: 'vector' }, ['x', 'y', 'z'].map((axis, i) => {
    const handle = h('span', { class: axis }, axis.toUpperCase());
    const input = numberInput(now[i], (n, merge) => { now[i] = n; set([...now], merge); }, spec, handle);
    input.setAttribute('aria-label', `${label} ${axis}`);
    return h('div', null, handle, input);
  })));
}

const card = (title, name, content, tools = []) => h('details', { class: 'card', open: !folded.has(title), onToggle: (e) => { if (e.target.open) folded.delete(title); else folded.add(title); } },
  h('summary', null, icon(name, 15), h('span', null, title), ...tools), h('div', { class: 'card-body' }, content));
const folded = new Set();
const remover = (title, run) => h('button', { type: 'button', class: 'mini', title, 'aria-label': title, onClick: (e) => { e.preventDefault(); run(); draw(); } }, icon('close', 14));

function drawObject(o) {
  const id = o.id;
  const change = (fn, merge) => editObject(id, fn, { merge, from: 'inspector' });
  const out = [
    h('div', { class: 'heading' }, icon(iconFor(o), 18), h('input', { type: 'text', value: o.name ?? o.id, class: 'name', 'aria-label': 'Name', spellcheck: false, onChange: (e) => change((x) => { x.name = e.target.value.trim() || x.id; }) })),
    row('Tags', h('input', { type: 'text', value: (o.tags ?? []).join(', '), placeholder: 'enemy, coin', spellcheck: false, onChange: (e) => change((x) => { const t = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); if (t.length) x.tags = t; else delete x.tags; }) }), 'Words scripts can search for: scene.findAll("enemy")'),
    vector('Position', o.position ?? [0, 0, 0], (v, m) => change((x) => { x.position = v; }, m), { step: 0.1 }),
    vector('Rotation', o.rotation ?? [0, 0, 0], (v, m) => change((x) => { x.rotation = v; }, m), { step: 1 }),
    vector('Size', o.scale ?? [1, 1, 1], (v, m) => change((x) => { x.scale = v; }, m), { step: 0.1 }),
  ];

  for (const [key, component] of Object.entries(COMPONENTS)) {
    if (!o[key]) continue;
    const values = withDefaults(key, o[key]);
    const fields = Object.entries(component.fields).filter(([, spec]) => !spec.when || spec.when(values)).map(([name, spec]) => {
      const set = (v, merge) => change((x) => { x[key] = trim(component.fields, { ...x[key], [name]: v }); }, merge);
      if (key === 'mesh' && name === 'animation') {
        const names = animationsOf(id);
        if (names.length) return field(name, { ...spec, type: 'select', exact: true, options: ['', ...names] }, values[name], set, draw);
      }
      if (name === 'part' && values.model) {
        const names = partsOf(values.model), kinds = key === 'plants' ? [...new Set(names.map((n) => n.split('-')[0]))].filter((k) => names.filter((n) => n.startsWith(k)).length > 1) : [];
        if (names.length > 1) return field(name, { ...spec, type: 'select', exact: true, options: [...new Set(['', ...kinds, ...names, values[name]])] }, values[name], set, draw);
      }
      return field(name, spec, values[name], set, draw);
    });
    out.push(card(component.label, key === 'light' ? 'point' : key, fields, [remover(`Remove ${component.label}`, () => change((x) => { delete x[key]; }))]));
  }

  (o.scripts ?? []).forEach((s, i) => {
    const name = s.file.split('/').pop();
    const exists = store.files.some((f) => f.path === s.file);
    const content = h('div', null, exists ? null : h('p', { class: 'problem' }, `${s.file} is missing.`));
    out.push(card(name, 'script', content, [
      exists && h('button', { type: 'button', class: 'mini', title: 'Edit the code', 'aria-label': 'Edit the code', onClick: (e) => { e.preventDefault(); openCode(s.file); } }, icon('rename', 14)),
      remover('Remove script', () => change((x) => { x.scripts.splice(i, 1); if (!x.scripts.length) delete x.scripts; })),
    ].filter(Boolean)));
    if (exists) api.files.read(s.file).then((code) => {
      const props = readProps(code);
      const fields = Object.entries(props).map(([key, start]) => {
        const value = s.props?.[key] ?? start;
        const set = (v, merge) => change((x) => { const p = x.scripts[i].props ??= {}; if (JSON.stringify(v) === JSON.stringify(start)) delete p[key]; else p[key] = v; if (!Object.keys(p).length) delete x.scripts[i].props; }, merge);
        if (Array.isArray(start) && start.length === 3 && start.every(Number.isFinite)) return vector(words(key), value, set, { step: 0.1 });
        if (typeof start === 'number') return field(key, { type: 'number', step: Math.abs(start) >= 10 ? 1 : 0.1 }, value, set, draw);
        if (typeof start === 'boolean') return field(key, { type: 'bool' }, value, set, () => {});
        if (typeof start === 'string') return field(key, { type: /^#[0-9a-f]{6}$/i.test(start) ? 'color' : 'text' }, value, set, () => {});
        return null;
      });
      content.replaceChildren(...(fields.some(Boolean) ? fields.filter(Boolean) : [h('p', { class: 'note' }, 'Add "static props = { speed: 5 }" to this script to get settings here.')]));
    }).catch(() => {});
  });

  out.push(button('Add to this object', (e) => menuUnder(e.currentTarget, [
    ...Object.entries(COMPONENTS).filter(([key]) => !o[key]).map(([key, c]) => ({ label: c.label, icon: key === 'light' ? 'point' : key, run: () => { change((x) => { x[key] = key === 'body' ? { type: 'static' } : {}; }); draw(); } })),
    { heading: 'Scripts' },
    { label: 'New script…', icon: 'add', run: () => newScript('scripts', id) },
    ...store.files.filter((f) => f.path.startsWith('scripts/') && f.path.endsWith('.js') && !(o.scripts ?? []).some((s) => s.file === f.path))
      .map((f) => ({ label: f.path.slice(8), icon: 'script', run: () => { change((x) => { (x.scripts ??= []).push({ file: f.path }); }); draw(); } })),
  ]), { icon: 'add', kind: 'wide' }));
  return out;
}

function drawAsset(path) {
  const kind = fileKind(path);
  const url = assetURL(path);
  return [
    h('div', { class: 'heading' }, icon(kind, 18), h('strong', null, path.split('/').pop())),
    kind === 'image' ? h('img', { src: url, class: 'thumb', alt: '' }) : null,
    kind === 'audio' ? h('audio', { src: url, controls: true }) : null,
    h('p', { class: 'note' }, path),
    ['image', 'audio', 'model', 'prefab'].includes(kind) && button('Add to the scene', () => attempt(() => addFile(path)), { icon: 'add', kind: 'wide' }),
  ].filter(Boolean);
}

function drawScene() {
  if (!store.scene) return [h('p', { class: 'empty' }, 'Open a scene from Files to get started.')];
  const values = withSettings(store.scene.settings);
  const name = store.scenePath.split('/').pop().replace(/\.(scene|prefab)\.json$/, '');
  return [
    h('div', { class: 'heading' }, icon('scene', 18), h('strong', null, name)),
    h('p', { class: 'note' }, 'Nothing is selected, so these are the settings for the whole scene.'),
    card('Sky and world', 'sun', Object.entries(SETTINGS).filter(([, s]) => !s.when || s.when(values)).map(([key, spec]) =>
      field(key, spec, values[key], (v, merge) => edit((s) => { s.settings = trim(SETTINGS, { ...s.settings, [key]: v }); }, { merge, from: 'inspector' }), draw))),
  ];
}

export function draw() {
  const o = selected();
  const top = body.scrollTop;
  body.replaceChildren(...(o ? drawObject(o) : store.asset ? drawAsset(store.asset) : drawScene()));
  body.scrollTop = top;
}
on('selection', () => { draw(); body.scrollTop = 0; });
on('model-ready', (id) => { if (store.selected === id && !body.contains(document.activeElement)) draw(); });
on('scene', (from) => { if (from !== 'inspector') draw(); });
on('changed', (changed) => { if (changed.some((p) => (selected()?.scripts ?? []).some((s) => s.file === p)) && !body.contains(document.activeElement)) draw(); });
