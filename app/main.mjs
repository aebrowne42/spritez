// Starts Spritez: opens windows and connects the editor in each of them to files, terminals and games.
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell, webFrameMain } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildAll, isStale } from '../build.mjs';
import { checkpoints } from './checkpoints.mjs';
import { exportGame } from './exporter.mjs';
import { mime } from './mime.mjs';
import { at, files, here, HOME, inside, project, projects, walk } from './projects.mjs';
import { publisher } from './publisher.mjs';
import { killTerminals, terminals } from './terminals.mjs';

const EDITOR = 'spritez://editor';
/** One per window: its game, and everything that belongs to it. By the id of the page in the window. */
const desks = new Map();
let ready = false;

if (process.env.SPRITEZ_USER_DATA) app.setPath('userData', process.env.SPRITEZ_USER_DATA);
app.setAppUserModelId('Spritez.GameMaker');
const first = app.requestSingleInstanceLock();
if (!first) app.quit();
// Starting Spritez again opens another window, unless one is still waiting for a game.
app.on('second-instance', () => {
  if (!ready) return;
  const free = [...desks.values()].find((d) => !d.project.root && !d.starting);
  if (free) free.show(); else openWindow();
});

const privileges = { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true };
protocol.registerSchemesAsPrivileged([{ scheme: 'spritez', privileges }, { scheme: 'game', privileges }]);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const EDITOR_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: game:; media-src game:; connect-src 'self' data: blob: game:; worker-src 'self'; frame-src game:";

const PLAY_PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/__spritez/page.css">
<script type="importmap">{"imports":{"spritez":"/__spritez/index.js","three":"/__spritez/three.js"}}</script></head>
<body><canvas tabindex="0"></canvas><div id="ui"></div><script type="module" src="/__spritez/play.js"></script></body></html>`;

async function serve(file, headers = {}) {
  try {
    return new Response(await fs.readFile(file), { headers: { 'Content-Type': mime(file), 'Cache-Control': 'no-store', ...headers } });
  } catch {
    return new Response('Not found', { status: 404, headers });
  }
}

function serveEditor(request) {
  const rel = decodeURIComponent(new URL(request.url).pathname).slice(1) || 'index.html';
  const root = path.join(HOME, 'dist', 'editor');
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep)) return new Response('', { status: 403 });
  return serve(file, { 'Content-Security-Policy': EDITOR_CSP });
}

/** Every game has the same address, so that what it saved is found again in any window. This header, set below, says which window is asking. */
const WINDOW = 'x-spritez-window';
function serveGame(request) {
  const playing = [...desks.values()].filter((d) => d.project.root);
  // Workers belong to no window. With one game open there is no doubt; otherwise do not guess.
  const desk = desks.get(Number(request.headers.get(WINDOW))) ?? (playing.length === 1 ? playing[0] : null);
  return desk ? at(desk, () => gameFile(request)) : new Response('', { status: 404 });
}

async function gameFile(request) {
  const headers = { 'Access-Control-Allow-Origin': EDITOR, 'Cache-Control': 'no-store' };
  const rel = decodeURIComponent(new URL(request.url).pathname).slice(1);
  if (!project().root) return new Response('', { status: 404 });
  if (!rel) return new Response(PLAY_PAGE, { headers: { ...headers, 'Content-Type': 'text/html' } });
  if (rel === '__spritez/manifest.json') {
    const list = (await walk()).filter((f) => !f.folder).map((f) => f.path);
    return Response.json({ name: project().info.name, startScene: here().playScene ?? project().info.startScene, files: list }, { headers });
  }
  if (rel.startsWith('__spritez/')) {
    const root = path.join(HOME, 'dist', 'engine');
    const file = path.resolve(root, rel.slice(10));
    return file.startsWith(root + path.sep) ? serve(file, headers) : new Response('', { status: 403 });
  }
  try { return serve(inside(rel), headers); } catch { return new Response('', { status: 403, headers }); }
}

const api = {
  projects, files, checkpoints, terminals,
  game: {
    export: (options) => exportGame(options),
    preparePublish: () => publisher.prepare(),
    publish: (options) => publisher.publish(options),
    /** Keeps the output of the latest run where Claude can read it. Also chooses which scene Play starts in. */
    log: async ({ text, scene }) => {
      if (scene !== undefined) here().playScene = scene;
      if (project().root && text !== undefined) await fs.writeFile(path.join(project().root, '.spritez', 'last-run.log'), text);
    },
    /** Ends the process of a game stuck in a loop. Games in several windows can share one, and the next game would land in it too. */
    unstick: async () => {
      const pid = here().gamePid, alive = () => app.getAppMetrics().some((m) => m.pid === pid && m.type === 'Tab');
      if (!pid || pid === here().window.webContents.getOSProcessId() || !alive()) return;
      process.kill(pid);
      for (let i = 0; i < 40 && alive(); i++) await new Promise((r) => setTimeout(r, 25));
    },
  },
  app: {
    closing: () => { clearTimeout(here().closeTimer); },
    closeNow: () => { here().window.destroy(); },
    openLink: (url) => { if (/^https?:\/\//.test(url)) return shell.openExternal(url); },
  },
};
for (const [prefix, methods] of Object.entries(api)) {
  for (const [name, fn] of Object.entries(methods)) {
    ipcMain.handle(`${prefix}:${name}`, async (event, ...args) => {
      // Only the editor page itself may ask. The game runs in a frame of its own and may not.
      const desk = desks.get(event.sender.id);
      if (!desk || event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith(`${EDITOR}/`)) return { error: 'Not allowed' };
      try { return { value: await at(desk, () => fn(...args)) }; } catch (e) { return { error: e.message }; }
    });
  }
}

/** Opens a window with the list of games, or with the game in the folder `starting`. */
function openWindow(starting = null) {
  const window = new BrowserWindow({
    width: 1560, height: 960, minWidth: 980, minHeight: 620, show: false, backgroundColor: '#14201f', title: 'Spritez',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#14201f', symbolColor: '#b9c8c4', height: 46 },
    icon: path.join(HOME, 'app', 'icon.ico'),
    webPreferences: { preload: path.join(HOME, 'app', 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  });
  const id = window.webContents.id;
  const desk = {
    window, starting, project: { root: null, info: null }, watcher: null, playScene: null, gamePid: null, closeTimer: null, openWindow,
    send: (...args) => { if (!window.isDestroyed()) window.webContents.send(...args); },
    show: () => { if (window.isMinimized()) window.restore(); window.focus(); },
    /** The desk that has this game open, in any window. */
    holding: (root) => [...desks.values()].find((d) => (d.project.root ?? d.starting)?.toLowerCase() === root.toLowerCase()),
  };
  const closeGame = () => { killTerminals(desk); at(desk, projects.close); };
  desks.set(id, desk);
  window.once('ready-to-show', () => { if (process.env.SPRITEZ_TEST) window.showInactive(); else { window.maximize(); window.show(); } });
  window.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  window.webContents.on('will-navigate', (e) => e.preventDefault());
  window.webContents.on('did-frame-navigate', (_e, url, _code, _status, isMain, processId, frameId) => { if (!isMain && url.startsWith('game://')) desk.gamePid = webFrameMain.fromId(processId, frameId)?.osProcessId ?? null; });
  window.webContents.on('before-input-event', (_e, key) => { if (key.type === 'keyDown' && key.key === 'F12') window.webContents.toggleDevTools(); });
  window.webContents.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { closeGame(); window.webContents.reload(); } });
  window.on('close', (e) => {
    e.preventDefault();
    window.webContents.send('app:closing');
    clearTimeout(desk.closeTimer);
    // If the editor is stuck and never answers, still let people out.
    desk.closeTimer = setTimeout(async () => {
      const { response } = await dialog.showMessageBox(window, { message: 'Spritez is not responding.', detail: 'Unsaved code would be lost.', buttons: ['Wait', 'Close anyway'] });
      if (response === 1) window.destroy();
    }, 3000);
  });
  window.on('closed', () => { clearTimeout(desk.closeTimer); closeGame(); desks.delete(id); });
  window.loadURL(`${EDITOR}/index.html`);
}

app.whenReady().then(async () => {
  if (!first) return;
  Menu.setApplicationMenu(null);
  try { if (isStale()) await buildAll(); } catch (e) {
    dialog.showErrorBox('Spritez could not start', `A change to the editor's own code has a mistake in it:\n\n${e.message}\n\nOpen a terminal in ${HOME}, run "claude", and paste this message.`);
    app.exit(1);
    return;
  }
  protocol.handle('spritez', serveEditor);
  protocol.handle('game', serveGame);
  const allowed = new Set(['pointerLock', 'fullscreen', 'clipboard-sanitized-write', 'clipboard-read']);
  session.defaultSession.setPermissionRequestHandler((_w, permission, done, details) => done(allowed.has(permission) && (permission !== 'clipboard-read' || details.requestingUrl.startsWith(EDITOR))));
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['game://*/*'] }, ({ requestHeaders, webContentsId }, done) => done({ requestHeaders: { ...requestHeaders, [WINDOW]: String(webContentsId ?? '') } }));
  ready = true;
  openWindow();
});
app.on('window-all-closed', () => app.quit());
