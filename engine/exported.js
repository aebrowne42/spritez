// Starts an exported game, where everything is packed into the page itself.
import { game } from './runtime.js';

/** Every script comes as a function that loads it. Not before the game is running, or what it does while it loads (such as save.get) would go wrong. */
export function start(scripts) {
  const { name, startScene, json, assets } = window.SPRITEZ;
  return game.boot({
    canvas: document.querySelector('canvas'),
    overlay: document.querySelector('#ui'),
    host: {
      name, startScene, files: [...Object.keys(json), ...Object.keys(assets)],
      json: async (path) => { if (!(path in json)) throw new Error('the file is missing'); return structuredClone(json[path]); },
      url: (path) => assets[path] ?? path,
      script: async (path) => {
        const load = scripts[path];
        if (!load) throw new Error('the file is missing');
        return typeof load === 'function' ? load() : load;   // an editor from before this was changed, that is still open, hands over what is loaded already
      },
    },
  });
}
