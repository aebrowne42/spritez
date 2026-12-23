// Terminal tabs, including the one Claude lives in.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { attempt, h } from './dom.js';
import { addDock, removeDock, showDock } from './dock.js';

const api = window.spritez;
const open = new Map(); // id -> { term, claude, where }
const early = new Map(); // output that arrives before the tab exists

const theme = {
  background: '#101a19', foreground: '#e6eeeb', cursor: '#ff7a45', cursorAccent: '#101a19', selectionBackground: '#ff7a4555',
  black: '#1b2a28', red: '#ff6b6b', green: '#a9c95a', yellow: '#ffd27a', blue: '#6cb6ff', magenta: '#e39ad6', cyan: '#7fd0c0', white: '#d5dfdc',
  brightBlack: '#6f8680', brightRed: '#ff9090', brightGreen: '#c3d15f', brightYellow: '#ffe2a6', brightBlue: '#9acbff', brightMagenta: '#f0bbe7', brightCyan: '#a5e3d6', brightWhite: '#ffffff',
};

export const openTerminal = (options = {}) => attempt(async () => {
  const el = h('div', { class: 'terminal' });
  const term = new Terminal({ theme, fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13.5, lineHeight: 1.15, cursorBlink: true, scrollback: 10000, allowProposedApi: false, windowsPty: { backend: 'conpty', buildNumber: 22621 } });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const label = options.where === 'spritez' ? 'Improve Spritez' : options.claude ? 'Claude' : 'Terminal';
  const key = `term:${crypto.randomUUID()}`;
  let id = null;
  const resize = () => { if (!el.clientWidth || !el.clientHeight) return; fit.fit(); if (id !== null) api.terminals.resize(id, term.cols, term.rows); };
  addDock(key, { label, icon: options.where === 'spritez' ? 'wrench' : options.claude ? 'claude' : 'terminal', el, shown: () => { resize(); term.focus(); }, close: () => { if (id !== null) api.terminals.kill(id); open.delete(id); removeDock(key); term.dispose(); } });
  term.open(el);
  showDock(key);
  new ResizeObserver(resize).observe(el);

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    if (e.ctrlKey && e.code === 'KeyC' && term.hasSelection()) { navigator.clipboard.writeText(term.getSelection()); term.clearSelection(); return false; }
    if (e.ctrlKey && e.code === 'KeyV') return false; // the browser pastes, and xterm hears it
    if (e.shiftKey && e.key === 'Enter') { e.preventDefault(); api.terminals.write(id, '\x1b\r'); return false; } // a new line in Claude
    return !/^F(5|6|12)$/.test(e.key);
  });
  id = await api.terminals.open({ ...options, cols: term.cols, rows: term.rows });
  open.set(id, { term, key, claude: !!options.claude, where: options.where ?? 'project' });
  term.onData((data) => api.terminals.write(id, data));
  for (const data of early.get(id) ?? []) term.write(data);
  early.delete(id);
  return id;
});

/** Ask Claude to look at the last run's errors, using a running Claude if there is one. */
export function askClaudeToFix() {
  const running = [...open].find(([, t]) => t.claude && t.where === 'project');
  if (!running) return openTerminal({ claude: true, fix: true });
  showDock(running[1].key);
  return api.terminals.askFix(running[0]);
}

export function closeTerminals() {
  for (const [id, t] of [...open]) { api.terminals.kill(id); open.delete(id); removeDock(t.key); t.term.dispose(); }
}

api.terminals.onData((id, data) => {
  const t = open.get(id);
  if (t) t.term.write(data); else early.set(id, [...(early.get(id) ?? []), data]);
});
api.terminals.onExit((id) => { const t = open.get(id); if (t) { t.term.write('\r\n\x1b[90mThis terminal has ended.\x1b[0m\r\n'); open.delete(id); } });
