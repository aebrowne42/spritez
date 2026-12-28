// Puts a finished game on GitHub, where Spritezer (the app for players) finds it: as a release with the exported game and a picture, on a repo with the topic below.
import { BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { exportGame } from './exporter.mjs';
import { here, project } from './projects.mjs';

const TOPIC = 'spritez-game';
/** Another topic, like category-puzzle, tells what kind of game it is. Spritezer has a menu of them, and shows any word that comes after this. */
const CATEGORY = 'category-', CATEGORIES = ['action', 'adventure', 'cards', 'puzzle', 'racing', 'role-playing', 'sports', 'strategy'];
/** Spritezer only lists the games of this account. Everybody else publishes on their own GitHub page, and shares the link. */
const LISTED = 'aebrowne42';
const isListed = (repo) => repo.split('/')[0].toLowerCase() === LISTED;
// Tests use a server of their own, and must never get to see the real key.
const TEST = process.env.SPRITEZ_GITHUB_API;
const API = TEST ?? 'https://api.github.com';

const git = (args, input = '') => new Promise((resolve, reject) => {
  const child = execFile('git', args, { cwd: project().root, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (error, out) => {
    if (!error) return resolve(out.trim());
    reject(new Error(error.code === 'ENOENT' ? 'Publishing needs Git, which is not installed (git-scm.com)' : `Git: ${error.message}`));
  });
  child.stdin.end(input);
});

/** The key Git already has for pushing. Without one, Git opens the page to sign in. It is only used here, and never kept or shown. */
async function key() {
  if (TEST) return 'test';
  const answer = await git(['credential', 'fill'], 'protocol=https\nhost=github.com\n\n').catch(() => '');
  const found = /^password=(.+)$/m.exec(answer)?.[1];
  if (!found) throw new Error('You are not signed in to GitHub. Push the game once from the terminal, sign in when it asks, and try again.');
  return found;
}

async function github(token, method, where, body, type) {
  let r;
  try {
    r = await fetch(where.startsWith('http') ? where : `${API}/${where}`, {
      method, body: body === undefined ? undefined : type ? body : JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'spritez', ...(body !== undefined && { 'Content-Type': type ?? 'application/json' }) },
    });
  } catch { throw new Error('Could not reach GitHub. Check your internet connection.'); }
  if (r.ok) return r.status === 204 ? null : r.json();
  const { message } = await r.json().catch(() => ({}));
  throw Object.assign(new Error(r.status === 401 ? 'GitHub did not accept your sign-in. Push the game once from the terminal, sign in again, and try again.' : `GitHub said no: ${message ?? r.status}`), { status: r.status });
}

/** Where players get the game: the repo it is pushed to, or the one that `publish` in project.json names, for a game whose source is private. */
async function repoOf() {
  const page = project().info.publish;
  if (page) {
    if (!/^[\w-]+\/[\w.-]+$/.test(page)) throw new Error(`"publish" in project.json has to look like "name/repo", and not like "${page}".`);
    return page;
  }
  const url = existsSync(path.join(project().root, '.git')) ? await git(['remote', 'get-url', 'origin']).catch(() => '') : '';
  const [, owner, name] = /github\.com[/:]([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url) ?? [];
  if (!name) throw new Error('This game is not on GitHub yet. Ask Claude: "Put this game in a public GitHub repo of its own, and push it."');
  return `${owner}/${name}`;
}

/** Does GitHub have exactly what is here? Looks at the last push or fetch, so it needs no internet. */
const isPushed = async () => { try { return !(await git(['status', '--porcelain'])) && await git(['rev-parse', 'HEAD']) === await git(['rev-parse', '@{upstream}']); } catch { return false; } };

/** Starts the exported game where nobody sees or hears it. Shows if it works at all, and gives a picture. It has storage of its own, so nothing you saved is touched. */
async function tryOut(file) {
  const window = new BrowserWindow({ show: false, width: 1280, height: 720, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, partition: `try-${Date.now()}`, backgroundThrottling: false } });
  const page = window.webContents, problems = [];
  page.setAudioMuted(true);
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.session.setPermissionRequestHandler((_w, _permission, done) => done(false));
  page.on('console-message', (e) => { if (e.level === 'error') problems.push(e.message); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const watch = async () => {
    await window.loadFile(file);
    // The loading screen may come a moment after the page, so it has to stay away for a while.
    for (let quiet = 0; quiet < 1500; quiet += 100) {
      await wait(100);
      if (await page.executeJavaScript("document.querySelector('#ui').classList.contains('loading')")) quiet = 0;
    }
    await wait(2000);   // things move into place, and fade in
    return { picture: (await page.capturePage()).toJPEG(85), problems };
  };
  try {
    return await Promise.race([watch(), wait(40000).then(() => ({ picture: null, problems: ['The game did not get past its loading screen.', ...problems] }))]);
  } finally { window.destroy(); }
}

async function ownPicture() {
  for (const name of ['cover.jpg', 'cover.png']) {
    const data = await fs.readFile(path.join(project().root, name)).catch(() => null);
    if (data) return { name, data };
  }
  return null;
}

export const publisher = {
  /** Packs the game and tries it out. Nothing is sent yet. */
  async prepare() {
    const desk = here(), { root, info } = project();
    desk.prepared = null;
    const repo = await repoOf(), token = await key();
    const about = await github(token, 'GET', `repos/${repo}`).catch((e) => { throw e.status === 404 ? new Error(`GitHub has no repo called ${repo}, or you may not see it.`) : e; });
    if (about.private) throw new Error(`The repo ${repo} is private, so players would not see the game. Make it public on GitHub, or ask Claude: "Keep the source of this game private, and publish it on a public page of its own."`);
    const [{ file, megabytes }, own, pushed] = await Promise.all([exportGame({ reveal: false }), ownPicture(), isPushed()]);
    const { picture, problems } = await tryOut(file);
    const cover = own ?? (picture && { name: 'cover.jpg', data: picture });
    // A copy in memory: this is what was tried out, also when somebody exports again in the meantime.
    desk.prepared = { root, repo, name: info.name, about, cover, game: await fs.readFile(file) };
    const category = about.topics?.find((t) => t.startsWith(CATEGORY))?.slice(CATEGORY.length) ?? '';
    return { repo, listed: isListed(repo), category, categories: [...new Set([...CATEGORIES, category])].filter(Boolean), name: info.name, description: about.description ?? '', megabytes, pushed, problems: [...new Set(problems)].slice(0, 5), cover: cover && `data:image/${cover.name.endsWith('png') ? 'png' : 'jpeg'};base64,${cover.data.toString('base64')}` };
  },

  /** Sends what prepare() made. Players see all of it at once, or nothing. Without a `category` the one it has stays, and '' takes it away. */
  async publish({ description, category }) {
    const desk = here(), made = desk.prepared;
    if (!made || made.root !== project().root) throw new Error('Press Publish again');
    const { repo, name, about, cover, game } = made, token = await key(), hub = (...args) => github(token, ...args);
    const tags = await hub('GET', `repos/${repo}/git/matching-refs/tags/v`);
    const tag = `v${Math.max(0, ...tags.map((t) => Number(/^refs\/tags\/v(\d+)$/.exec(t.ref)?.[1] ?? 0))) + 1}`;
    const file = `${repo.split('/')[1]}.html`;
    const release = await hub('POST', `repos/${repo}/releases`, { tag_name: tag, target_commitish: about.default_branch, name, draft: true, body: `${isListed(repo) ? `Play it with [Spritezer](https://github.com/${LISTED}/spritezer), or download` : 'To play it, download'} \`${file}\` and open it in a browser.` });
    try {
      const upload = (as, data, type) => hub('POST', `${release.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(as)}`, data, type);
      await upload(file, game, 'text/html');
      if (cover) await upload(cover.name, cover.data, cover.name.endsWith('png') ? 'image/png' : 'image/jpeg');
      description = String(description ?? '').trim();
      if (description !== (about.description ?? '')) await hub('PATCH', `repos/${repo}`, { description });
      const { names } = await hub('GET', `repos/${repo}/topics`);
      const wanted = new Set([...names.filter((n) => category === undefined || !n.startsWith(CATEGORY)), TOPIC, ...(category ? [CATEGORY + category] : [])]);
      if (wanted.size !== names.length || names.some((n) => !wanted.has(n))) await hub('PUT', `repos/${repo}/topics`, { names: [...wanted] });
      await hub('PATCH', `repos/${repo}/releases/${release.id}`, { draft: false, make_latest: 'true' });
    } catch (e) {
      await hub('DELETE', `repos/${repo}/releases/${release.id}`).catch(() => {});
      throw e;
    }
    desk.prepared = null;
    return { tag, link: `https://github.com/${repo}/releases/latest` };
  },
};
