// Starts Spritez: opens the window and connects the editor to files, terminals and games.
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildAll, isStale } from '../build.mjs';
import { checkpoints } from './checkpoints.mjs';
import { exportGame } from './exporter.mjs';
import { mime } from './mime.mjs';
import { files, HOME, inside, project, projects, setWatcher, walk } from './projects.mjs';
import { killTerminals, terminals } from './terminals.mjs';

const EDITOR = 'spritez://editor';
let window = null;

if (process.env.SPRITEZ_USER_DATA) app.setPath('userData', process.env.SPRITEZ_USER_DATA);
app.setAppUserModelId('Spritez.GameMaker');
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });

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

async function serveGame(request) {
  const headers = { 'Access-Control-Allow-Origin': EDITOR, 'Cache-Control': 'no-store' };
  const rel = decodeURIComponent(new URL(request.url).pathname).slice(1);
  if (!project.root) return new Response('', { status: 404 });
  if (!rel) return new Response(PLAY_PAGE, { headers: { ...headers, 'Content-Type': 'text/html' } });
  if (rel === '__spritez/manifest.json') {
    const list = (await walk()).filter((f) => !f.folder).map((f) => f.path);
    return Response.json({ name: project.info.name, startScene: playScene ?? project.info.startScene, files: list }, { headers });
  }
  if (rel.startsWith('__spritez/')) {
    const root = path.join(HOME, 'dist', 'engine');
    const file = path.resolve(root, rel.slice(10));
    return file.startsWith(root + path.sep) ? serve(file, headers) : new Response('', { status: 403 });
  }
  try { return serve(inside(rel), headers); } catch { return new Response('', { status: 403, headers }); }
}

let playScene = null;
let closeAllowed = false;

const api = {
  projects, files, checkpoints,
  terminals: terminals((...args) => { if (window && !window.isDestroyed()) window.webContents.send(...args); }),
  game: {
    export: (options) => exportGame(options),
    /** Keeps the output of the latest run where Claude can read it. Also chooses which scene Play starts in. */
    log: async ({ text, scene }) => {
      if (scene !== undefined) playScene = scene;
      if (project.root && text !== undefined) await fs.writeFile(path.join(project.root, '.spritez', 'last-run.log'), text);
    },
  },
  app: {
    closing: () => { clearTimeout(closeTimer); },
    closeNow: () => { closeAllowed = true; window.close(); },
    openLink: (url) => { if (/^https?:\/\//.test(url)) return shell.openExternal(url); },
  },
};
for (const [prefix, methods] of Object.entries(api)) {
  for (const [name, fn] of Object.entries(methods)) {
    ipcMain.handle(`${prefix}:${name}`, async (event, ...args) => {
      // Only the editor page itself may ask. The game runs in a frame of its own and may not.
      if (event.senderFrame !== window?.webContents.mainFrame || !event.senderFrame.url.startsWith(`${EDITOR}/`)) return { error: 'Not allowed' };
      try { return { value: await fn(...args) }; } catch (e) { return { error: e.message }; }
    });
  }
}

let closeTimer = null;

function openWindow() {
  window = new BrowserWindow({
    width: 1560, height: 960, minWidth: 980, minHeight: 620, show: false, backgroundColor: '#14201f', title: 'Spritez',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#14201f', symbolColor: '#b9c8c4', height: 46 },
    icon: path.join(HOME, 'app', 'icon.ico'),
    webPreferences: { preload: path.join(HOME, 'app', 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  });
  window.once('ready-to-show', () => { if (process.env.SPRITEZ_TEST) window.showInactive(); else { window.maximize(); window.show(); } });
  window.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  window.webContents.on('will-navigate', (e) => e.preventDefault());
  window.webContents.on('before-input-event', (_e, key) => { if (key.type === 'keyDown' && key.key === 'F12') window.webContents.toggleDevTools(); });
  window.webContents.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { killTerminals(); window.webContents.reload(); } });
  window.on('close', (e) => {
    if (closeAllowed) return;
    e.preventDefault();
    window.webContents.send('app:closing');
    clearTimeout(closeTimer);
    // If the editor is stuck and never answers, still let people out.
    closeTimer = setTimeout(async () => {
      const { response } = await dialog.showMessageBox(window, { message: 'Spritez is not responding.', detail: 'Unsaved code would be lost.', buttons: ['Wait', 'Close anyway'] });
      if (response === 1) window.destroy();
    }, 3000);
  });
  window.on('closed', () => { window = null; });
  window.loadURL(`${EDITOR}/index.html`);
}

app.whenReady().then(async () => {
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
  setWatcher((changed, info) => window?.webContents.send('files:changed', changed, info));
  openWindow();
});
app.on('window-all-closed', () => { killTerminals(); projects.close(); app.quit(); });
