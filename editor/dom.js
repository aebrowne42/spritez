// Small helpers for building the interface.
import { createElement, icons } from './icons.js';

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export function icon(name, size = 16) {
  const el = createElement(icons[name] ?? icons.file);
  el.setAttribute('width', size);
  el.setAttribute('height', size);
  el.setAttribute('aria-hidden', 'true');
  el.classList.add('icon');
  return el;
}

export const button = (label, onClick, { icon: name, kind = '', title } = {}) =>
  h('button', { type: 'button', class: `btn ${kind}`, onClick, title, 'aria-label': label ? undefined : title }, name && icon(name), label && h('span', null, label));

let openMenu = null;
export const closeMenu = () => { openMenu?.remove(); openMenu = null; };

/** items: { label, icon, run, danger, keys } or null for a line */
export function menu(x, y, items) {
  closeMenu();
  const el = openMenu = h('div', { class: 'menu', role: 'menu' }, items.filter((i) => i !== undefined && i !== false).map((i) => (i === null ? h('hr')
    : i.heading ? h('div', { class: 'menu-heading' }, i.heading)
      : h('button', { type: 'button', role: 'menuitem', class: i.danger ? 'danger' : '', onClick: () => { closeMenu(); i.run(); } }, icon(i.icon ?? 'dot'), h('span', null, i.label), i.keys && h('kbd', null, i.keys)))));
  document.body.append(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 6))}px`;
  el.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 6))}px`;
  el.addEventListener('keydown', (e) => {
    const all = [...el.querySelectorAll('button')];
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { e.preventDefault(); all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus(); }
    if (e.key === 'Escape') closeMenu();
  });
  el.querySelector('button')?.focus();
}
export const menuUnder = (el, items) => { const r = el.getBoundingClientRect(); menu(r.left, r.bottom + 4, items); };
addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); }, true);
addEventListener('blur', closeMenu);

export function toast(text, kind = '') {
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, text);
  document.querySelector('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 4000);
}

/** Runs something and shows its error, if any, instead of failing silently. */
export async function attempt(fn) {
  try { return await fn(); } catch (e) { toast(e.message, 'error'); return undefined; }
}

export function dialog({ title, body, actions, wide, ready }) {
  return new Promise((resolve) => {
    const el = h('dialog', { class: wide ? 'wide' : '' });
    const finish = (v) => { el.close(); el.remove(); resolve(v); };
    const form = h('form', { method: 'dialog', onSubmit: (e) => { e.preventDefault(); actions.find((a) => a.main)?.run?.(finish) ?? finish(actions.find((a) => a.main)?.value); } },
      h('h2', null, title), h('div', { class: 'dialog-body' }, body),
      h('div', { class: 'dialog-actions' }, actions.map((a) => h('button', { type: a.main ? 'submit' : 'button', class: `btn ${a.main ? 'main' : ''} ${a.danger ? 'danger' : ''}`, onClick: a.main ? undefined : () => (a.run ? a.run(finish) : finish(a.value)) }, a.label))));
    el.append(form);
    el.addEventListener('cancel', (e) => { e.preventDefault(); finish(undefined); });
    document.body.append(el);
    ready?.(finish);
    el.showModal();
    const input = el.querySelector('input');
    input?.focus();
    input?.select?.();
  });
}

export async function askText(title, value = '', label = 'Name', ok = 'OK') {
  const input = h('input', { type: 'text', value, spellcheck: false });
  return dialog({ title, body: h('label', { class: 'stack' }, label, input), actions: [{ label: 'Cancel' }, { label: ok, main: true, run: (done) => { done(input.value.trim() || undefined); return true; } }] });
}

export const confirm = (title, detail, ok, danger = true) => dialog({ title, body: h('p', null, detail), actions: [{ label: 'Cancel', value: false }, { label: ok, value: true, main: true, danger }] });
