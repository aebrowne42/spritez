// Starts a game inside the editor's Game tab. Scripts are loaded straight from the project folder.
import { game } from './runtime.js';

const say = (message) => parent.postMessage({ spritez: true, ...message }, '*');
const show = (v) => {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.stack;
  if (v?.isVector3) return `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;
  if (v?.node && v?.name) return `[${v.name}]`;
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
};
for (const level of ['log', 'info', 'warn', 'error']) {
  const original = console[level];
  console[level] = (...args) => { original.apply(console, args); say({ type: 'log', level, text: args.map(show).join(' ') }); };
}
addEventListener('error', (e) => say({ type: 'log', level: 'error', text: e.error?.stack ?? e.message }));
addEventListener('unhandledrejection', (e) => say({ type: 'log', level: 'error', text: e.reason?.stack ?? String(e.reason) }));
addEventListener('keydown', (e) => { if (e.code === 'F5' || e.code === 'F6') { e.preventDefault(); say({ type: 'key', key: e.code }); } });
addEventListener('message', (e) => {
  if (e.source !== parent) return;
  if (e.data?.type === 'pause') game.setPaused(e.data.paused);
});

const get = async (path) => {
  const r = await fetch(`/${path.split('/').map(encodeURIComponent).join('/')}`);
  if (!r.ok) throw new Error('the file is missing');
  return r;
};
const { name, files, startScene } = await (await fetch('/__spritez/manifest.json')).json();
await game.boot({
  canvas: document.querySelector('canvas'),
  overlay: document.querySelector('#ui'),
  host: {
    name, files, startScene,
    json: async (path) => (await get(path)).json(),
    url: (path) => `/${path.split('/').map(encodeURIComponent).join('/')}`,
    script: (path) => import(`/${path.split('/').map(encodeURIComponent).join('/')}`),
  },
});
window.focus();
let frames = 0;
setInterval(() => { say({ type: 'fps', fps: game.renderer.info.render.frame - frames }); frames = game.renderer.info.render.frame; }, 1000);
say({ type: 'ready' });
