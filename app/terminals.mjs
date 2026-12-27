// Real terminals inside the editor. This is where Claude Code runs.
import pty from 'node-pty';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { here, HOME, project } from './projects.mjs';

/** What the console's "Ask Claude to fix it" button says. No quotes in here: it goes on a command line. */
const FIX = 'My game had errors the last time I ran it. Read .spritez/last-run.log, find the cause, fix it, and tell me in plain words what was wrong.';

const open = new Map(); // id -> the running program, with the desk of its window
let serial = 0;

function shellProgram() {
  if (process.platform !== 'win32') return [process.env.SHELL ?? '/bin/bash', []];
  const modern = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
  return [existsSync(modern) ? modern : 'powershell.exe', ['-NoLogo']];
}

function environment() {
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  // If Spritez was itself started from a Claude Code session, do not let that leak in.
  for (const key of Object.keys(env)) if (/^(CLAUDECODE$|CLAUDE_CODE_|ELECTRON_|SPRITEZ_)/.test(key)) delete env[key];
  return env;
}

export const terminals = {
  /** where: 'project' (the game) or 'spritez' (this editor's own source). */
  open({ where = 'project', claude = false, fix = false, cols = 80, rows = 24 } = {}) {
    const [program, args] = shellProgram();
    const command = fix ? `claude '${FIX}'` : 'claude';
    const run = !claude ? args : process.platform === 'win32' ? [...args, '-NoExit', '-Command', command] : ['-ic', `${command}; exec $SHELL`];
    const id = ++serial, desk = here();
    const p = pty.spawn(program, run, { name: 'xterm-256color', cols, rows, cwd: where === 'spritez' ? HOME : project().root ?? HOME, env: environment() });
    p.desk = desk;
    open.set(id, p);
    p.onData((data) => desk.send('terminals:data', id, data));
    p.onExit(() => { open.delete(id); desk.send('terminals:exit', id); });
    return id;
  },
  /** Types the same request into a Claude that is already running. */
  askFix(id) {
    const p = open.get(id);
    p?.write(FIX);
    setTimeout(() => open.get(id)?.write('\r'), 200);
  },
  write(id, data) { open.get(id)?.write(data); },
  resize(id, cols, rows) { if (cols > 1 && rows > 1) open.get(id)?.resize(Math.floor(cols), Math.floor(rows)); },
  kill(id) { open.get(id)?.kill(); },
};

/** Ends the terminals of one window. */
export function killTerminals(desk) {
  for (const [id, p] of open) {
    if (p.desk !== desk) continue;
    open.delete(id);
    try { p.kill(); } catch { /* already gone */ }
  }
}
