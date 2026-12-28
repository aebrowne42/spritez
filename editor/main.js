// Puts the editor together.
import './style.css';
import { attempt, button, confirm, dialog, h, icon, toast } from './dom.js';
import { canRedo, canUndo, deleteSelected, duplicateSelected, flush, on, openProject, redo, store, undo } from './store.js';
import { setActive, startViewport, viewport } from './viewport.js';
import { copySelected, hierarchy, pasteCopied } from './hierarchy.js';
import { inspector } from './inspector.js';
import { filesPanel } from './files.js';
import { addTab, currentTab, middle, showTab } from './tabs.js';
import { dock, setDockActions } from './dock.js';
import { onGame, play, startGamePanel, stop, togglePause, togglePlay } from './game.js';
import { saveAll, unsaved } from './code.js';
import { openTerminal } from './terminal.js';
import { launcher } from './launcher.js';

const api = window.spritez;
const root = document.querySelector('#app');

// ---- top bar ----
const projectName = h('span', { class: 'project-name' });
const playButton = button('Play', togglePlay, { icon: 'play', kind: 'play', title: 'Play (F5)' });
const pauseButton = button('', togglePause, { icon: 'pause', title: 'Pause (F6)' });
const restartButton = button('Restart', play, { icon: 'restart', title: 'Start the game again' });
const fps = h('span', { class: 'fps' });
const undoButton = button('', undo, { icon: 'undo', title: 'Undo (Ctrl+Z)' });
const redoButton = button('', redo, { icon: 'redo', title: 'Redo (Ctrl+Y)' });
const publishButton = button('Publish', publishGame, { icon: 'upload', title: 'Put the game on GitHub, for others to play' });
const topbar = h('header', { class: 'topbar' },
  h('button', { type: 'button', class: 'brand', title: 'All games', onClick: () => home() }, 'spritez'), projectName, undoButton, redoButton,
  h('div', { class: 'spring' }), playButton, pauseButton, restartButton, fps, h('div', { class: 'spring' }),
  button('Checkpoints', showCheckpoints, { icon: 'history', title: 'Save points you can go back to' }),
  button('Export', exportGame, { icon: 'share', title: 'Make a file you can share' }), publishButton);

onGame(({ playing, paused, fps: rate, stale }) => {
  playButton.replaceChildren(icon(playing ? 'stop' : 'play'), h('span', null, playing ? 'Stop' : 'Play'));
  playButton.classList.toggle('playing', playing);
  pauseButton.hidden = restartButton.hidden = !playing;
  pauseButton.classList.toggle('on', paused);
  if (rate !== undefined) fps.textContent = paused ? 'Paused' : `${rate} fps`;
  if (!playing) fps.textContent = '';
  if (stale) { restartButton.classList.add('attention'); restartButton.title = 'Files changed. Restart to see it.'; } else if (rate === undefined) restartButton.classList.remove('attention');
});
pauseButton.hidden = restartButton.hidden = true;
on('scene', () => { undoButton.disabled = !canUndo(); redoButton.disabled = !canRedo(); });

// ---- layout ----
function splitter(name, axis, sign, min, max) {
  const start = Number(localStorage[`size-${name}`]);
  if (start) document.documentElement.style.setProperty(`--${name}`, `${start}px`);
  const el = h('div', { class: `split ${axis}`, role: 'separator', 'aria-orientation': axis === 'x' ? 'vertical' : 'horizontal' });
  el.addEventListener('pointerdown', (e) => {
    const from = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--${name}`));
    const at = axis === 'x' ? e.clientX : e.clientY;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
    const move = (m) => {
      const size = Math.max(min, Math.min(max(), from + sign * ((axis === 'x' ? m.clientX : m.clientY) - at)));
      document.documentElement.style.setProperty(`--${name}`, `${size}px`);
      localStorage[`size-${name}`] = size;
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', () => { el.removeEventListener('pointermove', move); document.body.classList.remove('resizing'); }, { once: true });
  });
  return el;
}
const workspace = h('div', { class: 'workspace' },
  h('aside', { class: 'left' }, hierarchy, splitter('files', 'y', -1, 120, () => innerHeight - 260), filesPanel),
  splitter('left', 'x', 1, 180, () => innerWidth * 0.35),
  h('div', { class: 'center' }, middle, splitter('dock', 'y', -1, 90, () => innerHeight - 260), dock),
  splitter('right', 'x', -1, 230, () => innerWidth * 0.4),
  h('aside', { class: 'right' }, inspector));

setDockActions(
  button('Claude', () => openTerminal({ claude: true }), { icon: 'claude', kind: 'small', title: 'Open Claude in this game' }),
  button('Terminal', () => openTerminal(), { icon: 'terminal', kind: 'small', title: 'Open a terminal in this game' }),
  button('Improve Spritez', async () => {
    if (localStorage.improveKnown || await confirm('Improve Spritez with Claude', 'This opens Claude in the source code of Spritez itself, not your game. Ask for a feature, then close every Spritez window and start it again to get it.', 'Open Claude', false)) {
      localStorage.improveKnown = 'yes';
      openTerminal({ claude: true, where: 'spritez' });
    }
  }, { icon: 'wrench', kind: 'small', title: 'Ask Claude to change this editor' }));

// A window has one game, until it is closed. The list of games covers the game without closing it, so terminals keep running.
let games = null; // the list, while it is shown
/** `project` is what opening a game gave. If that game is in another window, this one goes back to its own. */
async function enter(project) {
  if (project.elsewhere) { if (store.project) back(); return; }
  root.append(topbar, workspace);
  uncover();
  addTab('scene', { label: 'Scene', icon: 'scene', el: viewport });
  startViewport();
  startGamePanel();
  showTab('scene');
  projectName.textContent = project.info.name;
  document.title = `${project.info.name} · Spritez`;
  await attempt(() => openProject(project));
}

/** Makes sure nothing is lost. Returns false if the person wants to stay. */
async function settle() {
  await attempt(flush);
  const files = unsaved();
  if (!files.length) return true;
  const answer = await dialog({ title: 'Save your code first?', body: h('p', null, `Not saved yet: ${files.join(', ')}`), actions: [{ label: 'Cancel' }, { label: "Don't save", value: 'drop' }, { label: 'Save', value: 'save', main: true }] });
  if (answer === 'save') return !!await attempt(saveAll);
  return answer === 'drop';
}
/** Shows the list of games. A game that is open stays open behind it. */
async function home() {
  const open = store.project && { name: store.info.name, back };
  const list = await launcher(enter, open);
  stop();
  games?.remove();
  games = h('div', { class: 'games' }, h('header', { class: 'topbar' }, open && button(`Back to ${open.name}`, back, { icon: 'back' })), list);
  topbar.hidden = workspace.hidden = true;
  setActive(false);
  root.append(games);
}
function uncover() {
  games?.remove();
  games = null;
  topbar.hidden = workspace.hidden = false;
}
function back() { uncover(); showTab(currentTab()); }
api.app.onClosing(async () => { api.app.closing(); if (!store.project || await settle()) api.app.closeNow(); });

// ---- checkpoints and export ----
async function showCheckpoints() {
  const list = await attempt(api.checkpoints.list);
  if (!list) return;
  const message = h('input', { type: 'text', placeholder: 'What works right now?', 'aria-label': 'Checkpoint name' });
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  let finish;
  const back = async (c) => {
    finish();
    if (!await confirm(`Go back to "${c.message}"?`, 'Your game as it is now is saved as a checkpoint first, so you can always return to it.', 'Go back', false)) return;
    if (!await settle()) return;
    await attempt(async () => { await api.checkpoints.restore(c.id); toast(`Went back to "${c.message}"`); });
  };
  await dialog({
    title: 'Checkpoints', wide: true,
    body: [h('p', { class: 'note' }, 'A checkpoint saves your whole game as it is now. Make one whenever something works, and before asking Claude for a big change.'), message,
      h('ul', { class: 'checkpoints' }, list.map((c) => h('li', null, h('div', null, h('strong', null, c.message), h('span', null, when(c.at))), button('Go back', () => back(c), { kind: 'small' })))), !list.length && h('p', { class: 'empty' }, 'No checkpoints yet.')],
    actions: [{ label: 'Close', run: (done) => done() }, { label: 'Save checkpoint', main: true, run: (done) => {
      attempt(async () => {
        if (!await saveAll()) return;
        await flush();
        toast(await api.checkpoints.save(message.value || 'Checkpoint') ? 'Checkpoint saved' : 'Nothing has changed since the last checkpoint');
        done();
      });
      return true;
    } }],
    ready: (f) => { finish = f; },
  });
}

async function exportGame() {
  await attempt(async () => {
    if (!await saveAll()) return;
    await flush();
    toast('Packing your game…');
    const { megabytes } = await api.game.export();
    toast(`Done. One file, ${megabytes.toFixed(1)} MB. Open it in a browser, send it to a friend, or upload it to itch.io.`);
  });
}

async function publishGame() {
  const busy = (text) => { publishButton.disabled = !!text; publishButton.querySelector('span').textContent = text || 'Publish'; };
  await attempt(async () => {
    if (!await saveAll()) return;
    await flush();
    busy('Trying it out…');
    const made = await api.game.preparePublish();
    const description = h('input', { type: 'text', value: made.description, maxLength: 200, placeholder: 'What is the game about?' });
    const category = made.listed && h('select', null, h('option', { value: '' }, 'None'), made.categories.map((c) => h('option', { value: c, selected: c === made.category }, (c[0].toUpperCase() + c.slice(1)).replaceAll('-', ' '))));
    const sure = await dialog({
      title: `Publish ${made.name}?`, wide: true,
      body: [made.cover ? h('img', { class: 'cover', src: made.cover, alt: 'The picture players see' }) : h('p', { class: 'note' }, 'There is no picture, so players see the first letter of the name.'),
        made.problems.length > 0 && h('div', { class: 'trouble', role: 'alert' }, h('strong', null, 'Something went wrong while trying the game:'), made.problems.map((p) => h('p', null, p.slice(0, 300)))),
        h('label', { class: 'stack' }, 'Description', description),
        category && h('label', { class: 'stack' }, 'Category', category),
        h('p', { class: 'note' }, made.listed
          ? `Everybody with Spritezer can install it (${made.megabytes.toFixed(1)} MB), and who has it already gets this version by itself. It goes to github.com/${made.repo}, where anyone can see it.`
          : `It goes to your page github.com/${made.repo}, where anyone can download it (${made.megabytes.toFixed(1)} MB) and play it in a browser. You get a link to share.`),
        !made.pushed && h('p', { class: 'note' }, 'Players get the game as it is now. The source code on GitHub is older, because not everything is committed and pushed.'),
        h('p', { class: 'note' }, 'For a picture of your own, put cover.jpg or cover.png in the folder of the game.')],
      actions: [{ label: 'Cancel', value: false }, { label: 'Publish', value: true, main: true }],
    });
    if (!sure) return;
    busy('Publishing…');
    const { tag, link } = await api.game.publish({ description: description.value, category: category ? category.value : undefined });
    if (made.listed) { toast(`Published ${made.name} ${tag}. Spritezer shows it the next time it looks for games.`); return; }
    busy('');
    await dialog({
      title: `Published ${made.name} ${tag}`,
      body: [h('label', { class: 'stack' }, 'Link to share', h('input', { type: 'text', value: link, readOnly: true })),
        h('p', { class: 'note' }, 'It always shows the newest version. Players download the .html file there, and open it in a browser.')],
      actions: [{ label: 'Open the page', run: () => attempt(() => api.app.openLink(link)) }, { label: 'Done', main: true, value: true }],
    });
  });
  busy('');
}

// ---- keyboard ----
addEventListener('keydown', (e) => {
  if (!store.project || games || document.querySelector('dialog')) return;
  if (e.key === 'F5') { e.preventDefault(); togglePlay(); return; }
  if (e.key === 'F6') { e.preventDefault(); togglePause(); return; }
  if (e.target.closest?.('.xterm, .code')) return;
  if (e.ctrlKey && e.code === 'KeyS') { e.preventDefault(); attempt(async () => { await saveAll(); await flush(); toast('Saved'); }); return; }
  if (e.target.matches?.('input, textarea, select')) return;
  const keys = { KeyZ: e.shiftKey ? redo : undo, KeyY: redo, KeyD: duplicateSelected, KeyC: copySelected, KeyV: pasteCopied };
  if (e.ctrlKey && keys[e.code]) { e.preventDefault(); keys[e.code](); }
  if (e.key === 'Delete') deleteSelected();
});
// Dropping a file anywhere unexpected should do nothing, not open it.
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => e.preventDefault());

const starting = await attempt(api.projects.starting);
if (starting) await enter(starting); else await home();
