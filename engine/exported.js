// Starts an exported game, where everything is packed into the page itself.
import { game } from './runtime.js';

export function start(scripts) {
  const { name, startScene, json, assets } = window.SPRITEZ;
  return game.boot({
    canvas: document.querySelector('canvas'),
    overlay: document.querySelector('#ui'),
    host: {
      name, startScene, files: [...Object.keys(json), ...Object.keys(assets)],
      json: async (path) => { if (!(path in json)) throw new Error('the file is missing'); return structuredClone(json[path]); },
      url: (path) => assets[path] ?? path,
      script: async (path) => { if (!scripts[path]) throw new Error('the file is missing'); return scripts[path]; },
    },
  });
}
