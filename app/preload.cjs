// The only bridge between the editor page and the computer.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel) => async (...args) => {
  const { value, error } = await ipcRenderer.invoke(channel, ...args);
  if (error) throw new Error(error);
  return value;
};
const on = (channel) => (fn) => { ipcRenderer.on(channel, (_e, ...args) => fn(...args)); };
const group = (prefix, names) => Object.fromEntries(names.map((n) => [n, call(`${prefix}:${n}`)]));

contextBridge.exposeInMainWorld('spritez', {
  projects: group('projects', ['list', 'templates', 'create', 'open', 'openFolder', 'forget', 'starting', 'update']),
  files: { ...group('files', ['list', 'read', 'write', 'create', 'mkdir', 'rename', 'trash', 'duplicate', 'import', 'importDialog', 'reveal']), onChange: on('files:changed') },
  terminals: { ...group('terminals', ['open', 'write', 'resize', 'kill', 'askFix']), onData: on('terminals:data'), onExit: on('terminals:exit') },
  checkpoints: group('checkpoints', ['list', 'save', 'restore']),
  game: group('game', ['export', 'preparePublish', 'publish', 'log', 'unstick']),
  app: { ...group('app', ['closeNow', 'closing', 'openLink']), onClosing: on('app:closing') },
  pathOf: (file) => webUtils.getPathForFile(file),
});
