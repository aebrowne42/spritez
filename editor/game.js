// The Game tab: runs the real game in its own frame, and collects what it says.
import { attempt, button, h, toast } from './dom.js';
import { flush, isPrefab, on, store } from './store.js';
import { addTab, showTab } from './tabs.js';
import { addDock, badge, showDock } from './dock.js';
import { openCode, saveAll } from './code.js';
import { askClaudeToFix } from './terminal.js';

const api = window.spritez;
const screen = h('div', { class: 'game' });
const lines = h('div', { class: 'console-lines', role: 'log' });
const fixBar = h('div', { class: 'fix hidden' }, h('span', null, 'Your game had an error.'), button('Ask Claude to fix it', () => attempt(askClaudeToFix), { icon: 'claude', kind: 'small main' }));
const consolePane = h('div', { class: 'console' }, fixBar, lines);

let frame = null;
let paused = false;
let errors = 0;
let log = [];
let logTimer = null;
let previous = null;
let heard = 0; // when the game last said anything
let stuck = false; // it has said nothing for so long that Stop has to end its process
let ending = null; // while a stuck game is being ended
const watchers = [];
export const onGame = (fn) => watchers.push(fn);
const tell = (extra = {}) => { for (const fn of watchers) fn({ playing: !!frame, paused, ...extra }); };

const idle = () => h('div', { class: 'game-idle' }, h('p', null, 'Press Play to try your game.'), button('Play', play, { icon: 'play', kind: 'play' }));

export async function play() {
  await attempt(async () => {
    if (!await saveAll()) return;
    await flush();
    if (!store.files.some((f) => f.path.endsWith('.scene.json'))) { toast('Make a scene first.'); return; }
    remove();
    await ending;
    log = [];
    errors = 0;
    previous = null;
    lines.replaceChildren();
    fixBar.classList.add('hidden');
    badge('console', 0);
    await api.game.log({ text: '', scene: isPrefab() || !store.scenePath ? null : store.scenePath });
    frame = h('iframe', { src: `game://project/?${Date.now()}`, title: 'Game', sandbox: 'allow-scripts allow-same-origin allow-pointer-lock', allow: 'autoplay; gamepad; fullscreen' });
    paused = false;
    heard = 0;
    screen.replaceChildren(frame);
    showTab('game');
    tell();
  });
}
function remove() {
  if (frame && (stuck || (heard && Date.now() - heard > 2500))) ending = api.game.unstick().catch(() => {});
  frame?.remove();
  frame = null;
  stuck = false;
}
export function stop() {
  if (!frame) return;
  remove();
  paused = false;
  screen.replaceChildren(idle());
  tell();
  showTab('scene');
}
export const togglePlay = () => (frame ? stop() : play());
export function togglePause() {
  if (!frame) return;
  paused = !paused;
  frame.contentWindow.postMessage({ type: 'pause', paused }, 'game://project');
  tell();
}

/** Turns "game://project/scripts/player.js:12:5" into something to click. */
function linked(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(/(?:game:\/\/project\/)?((?:scripts|prefabs|scenes)\/[^\s:()"]+)(?::(\d+))?(?::(\d+))?/g)) {
    const path = decodeURIComponent(m[1]);
    if (!store.files.some((f) => f.path === path)) continue;
    out.push(text.slice(at, m.index), h('a', { href: '#', onClick: (e) => { e.preventDefault(); openCode(path, Number(m[2]) || undefined, Number(m[3]) || 1); } }, path + (m[2] ? `:${m[2]}` : '')));
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}

export function print(level, text) {
  // Lines from inside the engine are noise to someone fixing their own script.
  text = String(text).split('\n').filter((l) => !/^\s*at .*__spritez\//.test(l)).join('\n').slice(0, 8000);
  const now = new Date().toTimeString().slice(0, 8);
  log.push(`[${now}] ${level.toUpperCase()} ${text.replaceAll('game://project/', '')}`);
  if (log.length > 2000) log.splice(0, 500);
  clearTimeout(logTimer);
  logTimer = setTimeout(() => api.game.log({ text: `${log.join('\n')}\n` }).catch(() => {}), 150);
  if (previous && previous.text === text && previous.level === level) {
    previous.count.textContent = ++previous.n;
  } else {
    const count = h('span', { class: 'times' });
    const stay = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
    lines.append(h('div', { class: `line ${level}` }, h('time', null, now), h('pre', null, linked(text)), count));
    while (lines.childElementCount > 1000) lines.firstChild.remove();
    if (stay) lines.scrollTop = lines.scrollHeight;
    previous = { text, level, count, n: 1 };
  }
  if (level === 'error') {
    badge('console', ++errors);
    if (errors === 1) { fixBar.classList.remove('hidden'); showDock('console'); }
  }
}

addEventListener('message', (e) => {
  if (!frame || e.source !== frame.contentWindow || !e.data?.spritez) return;
  const { type } = e.data;
  heard = Date.now();
  stuck = false;
  if (type === 'log') print(['log', 'info', 'warn', 'error'].includes(e.data.level) ? e.data.level : 'log', e.data.text);
  if (type === 'fps') tell({ fps: Number(e.data.fps) });
  if (type === 'key') { if (e.data.key === 'F5') stop(); else togglePause(); }
});

// A running game reports every second. Silence means a script is stuck.
setInterval(() => {
  if (!frame || !heard || document.hidden || Date.now() - heard < 5000) return;
  heard = 0;
  stuck = true;
  print('error', 'The game has stopped responding. A script is probably stuck in a "for" or "while" loop that never ends. Press Stop, then fix the loop. (If another Spritez window is playing too, the loop may be in that game. Stop it there, then restart this one.)');
}, 1000);
// Windows slows down a game nobody can see, so being quiet in a covered window means nothing.
addEventListener('visibilitychange', () => { if (heard) heard = Date.now(); });

const welcome = () => h('p', { class: 'empty' }, 'Messages and errors from your game show up here. Use console.log() in a script to print something.');

export function startGamePanel() {
  screen.replaceChildren(idle());
  addTab('game', { label: 'Game', icon: 'play', el: screen, shown: () => frame?.focus() });
  addDock('console', { label: 'Console', icon: 'console', el: consolePane });
  on('project', () => { remove(); screen.replaceChildren(idle()); lines.replaceChildren(welcome()); fixBar.classList.add('hidden'); badge('console', 0); tell(); });
  on('changed', (changed) => { if (frame && changed.some((p) => /^(scripts|scenes|prefabs|assets)\//.test(p) && p.includes('.'))) tell({ stale: true }); });
}
