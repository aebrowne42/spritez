// Packs a whole game into one HTML file that opens in any browser.
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { shell } from 'electron';
import { HOME, inside, project, walk } from './projects.mjs';
import { fileKind, sceneProblem } from '../engine/schema.js';
import { mime } from './mime.mjs';

export async function exportGame({ reveal = true } = {}) {
  const files = (await walk()).filter((f) => !f.folder).map((f) => f.path);
  const json = {}, assets = {}, scripts = new Set();
  for (const f of files) {
    const kind = fileKind(f);
    if (kind === 'scene' || kind === 'prefab') {
      let data;
      try { data = JSON.parse(await fs.readFile(inside(f), 'utf8')); } catch (e) { throw new Error(`${f} is not valid: ${e.message}`); }
      const problem = sceneProblem(data);
      if (problem) throw new Error(`${f}: ${problem}`);
      json[f] = data;
      for (const o of data.objects) for (const s of o.scripts ?? []) scripts.add(s.file);
    } else if (f.endsWith('.js')) {
      // Scripts can add objects with other scripts: scene.add({ scripts: [{ file: 'scripts/spark.js' }] })
      for (const [, s] of (await fs.readFile(inside(f), 'utf8')).matchAll(/['"`](scripts\/[^'"`\n]+\.js)['"`]/g)) if (files.includes(s)) scripts.add(s);
    } else if (['model', 'image', 'audio', 'font'].includes(kind)) {
      assets[f] = `data:${mime(f)};base64,${(await fs.readFile(inside(f))).toString('base64')}`;
    }
  }
  if (!json[project().info.startScene]) throw new Error(`The start scene (${project().info.startScene}) is missing`);
  for (const s of scripts) if (!files.includes(s)) throw new Error(`A scene uses ${s}, which does not exist`);

  const entry = `import { start } from ${JSON.stringify(path.join(HOME, 'engine/exported.js'))};
start({ ${[...scripts].map((s) => `${JSON.stringify(s)}: () => import(${JSON.stringify(inside(s))})`).join(', ')} });`;
  const result = await build({
    stdin: { contents: entry, resolveDir: HOME }, bundle: true, write: false, minify: true, format: 'iife', target: 'chrome110', logLevel: 'silent', legalComments: 'none', keepNames: true,
    alias: { spritez: path.join(HOME, 'engine/index.js') }, nodePaths: [path.join(HOME, 'node_modules')],
  }).catch((e) => { throw new Error(e.errors?.map((x) => `${x.location?.file ? `${path.basename(x.location.file)}:${x.location.line} ` : ''}${x.text}`).join('\n') || e.message); });

  const { name, startScene } = project().info;
  const safe = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  const title = name.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>${await fs.readFile(path.join(HOME, 'engine/page.css'), 'utf8')}</style></head>
<body><canvas tabindex="0"></canvas><div id="ui"></div>
<script>window.SPRITEZ=${safe({ name, startScene, json, assets })}</script>
<script>${result.outputFiles[0].text}</script></body></html>`;
  const out = path.join(project().root, 'export', `${path.basename(project().root)}.html`);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, html);
  if (reveal) shell.showItemInFolder(out);
  return { file: out, megabytes: Buffer.byteLength(html) / 1e6 };
}
