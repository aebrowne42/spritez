// Bundles the editor and engine into dist/. The app runs this by itself when source files change.
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const at = (...p) => join(root, ...p);
const stamp = at('dist', '.stamp');

function newest(path) {
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  return Math.max(s.mtimeMs, ...readdirSync(path).map((f) => newest(join(path, f))));
}

export const isStale = () => !existsSync(stamp) || Math.max(...['engine', 'editor', 'build.mjs', 'package.json'].map((p) => newest(at(p)))) > statSync(stamp).mtimeMs;

export async function buildAll() {
  const started = Date.now();
  rmSync(at('dist'), { recursive: true, force: true });
  mkdirSync(at('dist/editor'), { recursive: true });
  const common = { bundle: true, format: 'esm', target: 'chrome140', logLevel: 'warning', absWorkingDir: root, legalComments: 'none' };
  const monaco = 'node_modules/monaco-editor/esm/vs';
  await Promise.all([
    build({ ...common, entryPoints: ['engine/index.js', 'engine/three.js', 'engine/play.js'], outdir: 'dist/engine', splitting: true }),
    build({ ...common, entryPoints: { main: 'editor/main.js' }, outdir: 'dist/editor', loader: { '.ttf': 'file', '.d.ts': 'text' }, minify: true }),
    build({
      ...common, format: 'iife', outdir: 'dist/editor/workers', minify: true,
      entryPoints: { editor: `${monaco}/editor/editor.worker.js`, ts: `${monaco}/language/typescript/ts.worker.js`, json: `${monaco}/language/json/json.worker.js` },
    }),
  ]);
  cpSync(at('editor/index.html'), at('dist/editor/index.html'));
  cpSync(at('engine/page.css'), at('dist/engine/page.css'));
  writeFileSync(stamp, '');
  return Date.now() - started;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(`Built in ${await buildAll()} ms`);
