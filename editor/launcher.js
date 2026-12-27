// The first screen: pick a game or start a new one.
import { attempt, button, h, icon } from './dom.js';

const api = window.spritez;

/** `opened` gets the chosen game. `current` is the game this window already has, if any: { name, back }. */
export async function launcher(opened, current) {
  const [recent, templates] = await Promise.all([api.projects.list(), api.projects.templates()]);
  let choice = templates.find((t) => t.start)?.id ?? templates[0].id;
  const name = h('input', { type: 'text', placeholder: 'My first game', spellcheck: false, maxLength: 60, id: 'game-name' });
  const go = async (fn) => { const result = await attempt(fn); if (result) await opened(result); };
  const newWindow = current && h('p', { class: 'note' }, `${current.name} stays open. Another game opens in its own window.`);
  const cards = h('div', { class: 'templates', role: 'radiogroup', 'aria-label': 'Start from' }, templates.map((t) => h('label', { class: 'template' },
    h('input', { type: 'radio', name: 'template', value: t.id, checked: t.id === choice, onChange: () => { choice = t.id; } }), h('strong', null, t.name), h('span', null, t.about))));
  return h('div', { class: 'launcher' },
    h('div', { class: 'launch-new' },
      h('h1', null, 'spritez'),
      h('form', { onSubmit: (e) => { e.preventDefault(); go(() => api.projects.create({ name: name.value || name.placeholder, template: choice })); } },
        h('label', { htmlFor: 'game-name', class: 'big' }, 'Name your game'), name, h('p', { class: 'big' }, 'Start from'), cards,
        h('button', { type: 'submit', class: 'btn main big' }, 'Create game'))),
    h('div', { class: 'launch-recent' },
      h('h2', null, 'Your games'), newWindow,
      recent.length ? h('ul', null, recent.map((p) => h('li', null,
        h('button', { type: 'button', class: 'recent', onClick: () => go(() => api.projects.open(p.root)) }, h('strong', null, p.name, p.open && h('em', null, 'open')), h('span', null, p.root)),
        h('button', { type: 'button', class: 'mini', title: 'Remove from this list (keeps the files)', 'aria-label': `Remove ${p.name} from this list`, onClick: async (e) => { await api.projects.forget(p.root); e.target.closest('li').remove(); } }, icon('close', 14)))))
        : h('p', { class: 'note' }, 'Games you make will be listed here.'),
      button('Open a game folder…', () => go(() => api.projects.openFolder()), { icon: 'folderOpen' })));
}
