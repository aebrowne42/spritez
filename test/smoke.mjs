// Drives the real app and checks that the important things work.
//   node test/smoke.mjs        every part, side by side
//   node test/smoke.mjs play   only parts whose name contains "play"
// Each part starts its own Spritez with throwaway folders, so real games are never touched.
import { _electron as electron, chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buildAll } from '../build.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shots = path.join(root, 'test', 'shots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, check, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await check(); if (last) return last; } catch (e) { last = e.message; }
    await wait(80);
  }
  throw new Error(`Timed out waiting for ${what} (last: ${last})`);
}

/** Stands in for GitHub, so that no test can ever publish anything for real. */
const hub = { calls: [], topics: ['fun'], refuse: null };
const hubServer = http.createServer(async (q, r) => {
  const parts = []; for await (const p of q) parts.push(p);
  const body = Buffer.concat(parts), json = /json/.test(q.headers['content-type'] ?? '') ? JSON.parse(body) : null, what = `${q.method} ${q.url}`;
  hub.calls.push({ what, json, body });
  const say = (o, status = 200) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(status === 204 ? undefined : JSON.stringify(o)); };
  if (hub.refuse?.test(what)) return say({ message: 'refused by the test' }, 500);
  if (q.method === 'DELETE') return say(null, 204);
  if (/\/topics$/.test(q.url)) { if (json) hub.topics = json.names; return say({ names: hub.topics }); }
  if (/matching-refs/.test(q.url)) return say([{ ref: 'refs/tags/v1' }, { ref: 'refs/tags/v2' }, { ref: 'refs/tags/v2-old' }]);
  if (/^POST \/repos\/\w+\/shared-game\/releases$/.test(what)) return say({ id: 7, upload_url: `${hub.address}/upload/7{?name,label}` }, 201);
  if (/^GET \/repos\/\w+\/shared-game$/.test(what)) return say({ description: 'Old words', default_branch: 'main', private: false, topics: hub.topics });
  if (what === 'GET /repos/someone/secret') return say({ default_branch: 'main', private: true });
  return say({});
});
await new Promise((done) => hubServer.listen(0, '127.0.0.1', done));
hub.address = `http://127.0.0.1:${hubServer.address().port}`;

async function start(name) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), `spritez-${name}-`));
  const games = path.join(temp, 'games');
  const app = await electron.launch({
    args: [root, '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    cwd: root, env: { ...process.env, SPRITEZ_TEST: '1', SPRITEZ_USER_DATA: path.join(temp, 'user'), SPRITEZ_GAMES: games, SPRITEZ_GITHUB_API: hub.address },
  });
  const page = await app.firstWindow();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.stack));
  page.on('console', (m) => { if (m.type() === 'error' && !page.isClosed()) problems.push(m.text()); });
  await page.waitForSelector('.launcher');
  const t = {
    app, page, problems, games,
    shot: (n) => page.screenshot({ path: path.join(shots, `${name}-${n}.png`) }),
    file: (game, f) => path.join(games, game, f),
    async create(template, game) {
      await page.fill('#game-name', game);
      await page.click(`.template:has(input[value=${template}])`);
      await page.click('text=Create game');
      await page.waitForSelector('.left .row');
    },
    async play() {
      await page.click('.topbar .btn.play');
      const frame = await until('the game frame', () => page.frames().find((f) => f.url().startsWith('game://')));
      await until('the game to run', () => page.locator('.fps').textContent().then((s) => /^[1-9]\d* fps/.test(s)), 15000);
      return frame;
    },
    lines: (kind) => page.locator(`.line.${kind}`).allTextContents(),
    async end() {
      await app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
      await app.close().catch(() => {});
      await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    },
  };
  return t;
}

/** A tiny real model: a 1 x 2 x 1 box standing on the ground, with an animation called Hop. `more`: other boxes of that kind, { name, at, scale, glow }. */
function sampleModel(more = []) {
  const corners = [];
  for (const y of [0, 2]) for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) corners.push(x, y, z);
  const faces = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 5, 1, 0, 4, 5, 1, 6, 2, 1, 5, 6, 2, 7, 3, 2, 6, 7, 3, 4, 0, 3, 7, 4];
  const bin = Buffer.concat([Buffer.from(new Float32Array(corners).buffer), Buffer.from(new Uint16Array(faces).buffer), Buffer.from(new Float32Array([0, 0.5, 1]).buffer), Buffer.from(new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 0]).buffer)]);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, ...more.map((_, i) => i + 1)] }], nodes: [{ mesh: 0, name: 'Body' }, ...more.map(({ name, at, scale, glow }) => ({ mesh: glow ? 1 : 0, name, translation: at, scale }))], meshes: [0, 1].map((material) => ({ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material }] })),
    materials: [{ name: 'Paint', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.9, 1], metallicFactor: 0 } }, { emissiveFactor: [0.02, 1, 0.05], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 30 } } }], extensionsUsed: ['KHR_materials_emissive_strength'], buffers: [{ byteLength: bin.length }],
    bufferViews: [[0, 96], [96, 72], [168, 12], [180, 36]].map(([byteOffset, byteLength]) => ({ buffer: 0, byteOffset, byteLength })),
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 2, 0.5] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }, { bufferView: 2, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 3, componentType: 5126, count: 3, type: 'VEC3' }],
    animations: [{ name: 'Hop', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 2, output: 3 }] }],
  };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]);
  const word = (...n) => Buffer.from(new Uint32Array(n).buffer);
  return Buffer.concat([word(0x46546c67, 2, 28 + text.length + bin.length), word(text.length, 0x4e4f534a), text, word(bin.length, 0x004e4942), bin]);
}
function sampleSound() {
  const data = Buffer.alloc(8000);
  for (let i = 0; i < 4000; i++) data.writeInt16LE(Math.sin(i / 6) * 3000, i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(8036, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(8000, 24); head.writeUInt32LE(16000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(8000, 40);
  return Buffer.concat([head, data]);
}

/** How much of the picture is red (0), green (1) or blue (2), from 0 to 1. */
async function share(page, where, one = 0) {
  return page.evaluate(async ([png, one]) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))])), { width, height } = bitmap;
    const g = new OffscreenCanvas(width, height).getContext('2d');
    g.drawImage(bitmap, 0, 0);
    const { data } = g.getImageData(0, 0, width, height);
    const [p, q] = [0, 1, 2].filter((k) => k !== one);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + one] > 50 && data[i + one] > data[i + p] * 1.8 && data[i + one] > data[i + q] * 1.8) n++;
    return n / (width * height);
  }, [(await page.locator(where).screenshot()).toString('base64'), one]);
}

const parts = {
  async 'edit a scene'(t) {
    const { page } = t;
    await t.shot('launcher');
    await t.create('blank', 'Edit Test');
    const file = t.file('Edit Test', 'scenes/main.scene.json');
    const scene = async () => JSON.parse(await fs.readFile(file, 'utf8'));

    await page.click('.row:has-text("Box")');
    await page.waitForSelector('.card:has-text("spinner.js") .field:has-text("Speed")');
    await page.fill('[aria-label="Position x"]', '1+1.5');
    await page.press('[aria-label="Position x"]', 'Enter');
    await until('autosave', async () => (await scene()).objects.find((o) => o.id === 'box').position[0] === 2.5);
    await page.click('[title^="Undo"]');
    await until('undo to be saved', async () => (await scene()).objects.find((o) => o.id === 'box').position[0] === 0);
    await page.click('[title^="Redo"]');

    await page.click('.left button:has-text("Add")');
    await page.click('.menu button:has-text("Sphere")');
    await until('the new sphere', async () => (await scene()).objects.some((o) => o.mesh?.shape === 'sphere'));
    await t.shot('editor');

    // Pick the box by clicking on it in the 3D view.
    await page.keyboard.press('Delete');
    await until('the sphere to go', async () => !(await scene()).objects.some((o) => o.mesh?.shape === 'sphere'));
    await page.click('.row:has-text("Box")');
    await page.click('[title^="Focus"]');
    await page.click('.row:has-text("Sun")');
    const area = await page.locator('.viewport canvas').boundingBox();
    await page.mouse.click(area.x + area.width / 2, area.y + area.height / 2);
    await page.waitForSelector('.row.on:has-text("Box")');

    // Again, but in the very same instant the selection changes: the old arrows must not swallow the click.
    await wait(200);
    await page.evaluate(([x, y]) => {
      [...document.querySelectorAll('.left .row')].find((r) => r.textContent === 'Sun').click();
      const canvas = document.querySelector('.viewport canvas');
      for (const [type, buttons] of [['pointermove', 0], ['pointerdown', 1], ['pointerup', 0]]) canvas.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons }));
    }, [area.x + area.width / 2, area.y + area.height / 2]);
    await page.waitForSelector('.row.on:has-text("Box")', { timeout: 3000 });

    // Drag the red arrow of the move tool.
    await page.waitForTimeout(150);
    const before = (await scene()).objects.find((o) => o.id === 'box').position;
    let moved = false;
    for (const d of [55, 75, 95]) {
      await page.mouse.move(area.x + area.width / 2 + d, area.y + area.height / 2 + d * 0.25);
      await page.waitForTimeout(60);
      await page.mouse.down();
      await page.mouse.move(area.x + area.width / 2 + d + 90, area.y + area.height / 2 + 30, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(700);
      const now = (await scene()).objects.find((o) => o.id === 'box').position;
      if (JSON.stringify(now) !== JSON.stringify(before)) { moved = true; break; }
    }
    assert(moved, 'dragging the move arrows moves the box');

    // Someone else (Claude) edits the file.
    await wait(500);
    const outside = await scene();
    outside.objects.push({ id: 'from-claude', name: 'From Claude', position: [0, 3, 0], mesh: { shape: 'cone', color: '#55aaff' } });
    await fs.writeFile(file, JSON.stringify(outside));
    await page.waitForSelector('.row:has-text("From Claude")');
    await fs.writeFile(file, '{ broken');
    await page.waitForSelector('.toast.error:has-text("not valid")');
    assert(await page.locator('.row:has-text("From Claude")').count(), 'a broken file does not wipe the scene');
    await fs.writeFile(file, JSON.stringify(outside));

    // Camera preview, prefab, rename that fixes references.
    await page.click('.row:has-text("Camera")');
    await wait(200);
    await t.shot('camera');
    await page.click('.row:has-text("From Claude")', { button: 'right' });
    await page.click('text=Save as prefab');
    await page.click('dialog button[type=submit]');
    await until('the prefab file', () => fs.access(t.file('Edit Test', 'prefabs/From Claude.prefab.json')).then(() => true));
    await page.click('.row[title="scripts/spinner.js"]', { button: 'right' });
    await page.click('.menu button:has-text("Rename")');
    await page.fill('dialog input', 'turner');
    await page.click('dialog button[type=submit]');
    await until('the scene to use the new name', async () => (await fs.readFile(file, 'utf8')).includes('scripts/turner.js'));
  },

  async 'write code'(t) {
    const { page } = t;
    await t.create('blank', 'Code Test');
    const file = t.file('Code Test', 'scripts/spinner.js');
    await page.click('.row[title="scripts/spinner.js"]');
    await page.waitForSelector('.monaco-editor .view-line');
    await until('no false errors in a good script', async () => (await wait(2500), await page.locator('.squiggly-error').count() === 0), 9000);
    await page.click('.monaco-editor .view-lines');
    await page.keyboard.press('Control+End');
    await page.keyboard.type('// typed');
    await page.waitForSelector('.tab .dirty');
    await page.keyboard.press('Control+KeyS');
    await until('the save', async () => (await fs.readFile(file, 'utf8')).endsWith('// typed'));
    // Suggestions for the engine's own functions.
    await page.keyboard.type('\nimport { input } from "spritez"; input.');
    await page.waitForSelector('.suggest-widget.visible .monaco-list-row:has-text("lockMouse")', { timeout: 15000 });
    await t.shot('code');
    await page.keyboard.press('Escape');
    // Changed on disk while there are unsaved edits: nobody's work is thrown away.
    await fs.writeFile(file, '// from claude\n');
    await page.waitForSelector('.notice:not(.hidden)');
    await page.click('text=Load that version');
    await until('their version', async () => (await page.locator('.view-lines').textContent()).includes('from'));
    await fs.writeFile(file, '// again claude\n');
    await until('a clean file to follow the disk', async () => (await page.locator('.view-lines').textContent()).includes('again'));
  },

  async 'play the coin game'(t) {
    const { page } = t;
    await t.create('collector', 'Coin Test');
    await wait(600);
    await t.shot('scene');
    const frame = await t.play();
    await t.shot('playing');
    assert.deepEqual(await t.lines('error'), []);
    assert.match(await frame.locator('#ui').textContent(), /Coins 0 \/ 8/);
    // Walk forward into the first coin, which is straight ahead.
    await frame.locator('canvas').focus();
    await page.keyboard.down('KeyW');
    await until('a coin', async () => /Coins 1 \/ 8/.test(await frame.locator('#ui').textContent()));
    await page.keyboard.up('KeyW');
    await t.shot('coin');
    // Pausing stops the clock.
    await page.click('[title^="Pause"]');
    await wait(150);
    const clock = () => frame.locator('.top-right').textContent();
    const at = await clock();
    await wait(400);
    assert.equal(await clock(), at);
    await page.click('[title^="Pause"]');
    await until('the clock to go on', async () => (await clock()) !== at);
    assert.deepEqual(await t.lines('error'), []);
    await page.click('.topbar .btn.play');
    assert.equal(page.frames().length, 1);
  },

  async 'play first person'(t) {
    const { page } = t;
    await t.create('firstperson', 'FP Test');
    const frame = await t.play();
    assert.match(await frame.locator('#ui').textContent(), /Crates left 9/);
    await wait(500);
    assert.match(await frame.locator('#ui').textContent(), /Crates left 9/, 'the crates stay put until hit');
    const box = await page.locator('.game iframe').boundingBox();
    for (let i = 0; i < 6; i++) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(180); }
    await t.shot('throwing');
    await until('a crate to fall', async () => !/Crates left 9/.test(await frame.locator('#ui').textContent()), 8000);
    assert.deepEqual(await t.lines('error'), []);
  },

  async 'play the engine test'(t) {
    const { page } = t;
    await t.create('blank', 'Engine Test');
    const dir = path.join(t.games, 'Engine Test');
    const script = (body) => `import { Script, scene, input, vec, save, time } from 'spritez';\nexport default class T extends Script {\n${body}\n}\n`;
    await fs.writeFile(path.join(dir, 'scripts/check.js'), script(`
      start() {
        const say = (n, ok) => console.log((ok ? 'PASS ' : 'FAIL ') + n);
        const near = (a, b, d = 0.1) => Math.abs(a - b) < d;
        const o = (n) => scene.find(n);
        o('Rider').hits = 0;
        o('Looker').lookAt(10, 0, 0);
        say('lookAt faces the target', near(o('Looker').forward.x, 1));
        save.set('k', { a: 1 }); say('save', save.get('k').a === 1 && save.get('none', 5) === 5);
        const a = scene.spawn('Thing', 5, 5, 5), b = scene.spawn('Thing', 6, 5, 5);
        say('spawn', a.position.x === 5 && b.children.length === 1 && a.id !== b.id);
        const kid = a.children[0]; a.destroy(); say('destroy takes children', !kid.alive && b.alive);
        let ticks = 0; const e = this.every(0.1, () => ticks++);
        this.after(0.55, () => { e.stop(); say('timers', ticks >= 4 && ticks <= 6); });
        const gap = () => o('Rider').position.x - o('Lift').position.x;
        let landed; this.after(0.6, () => { landed = gap(); });
        o('Ghost').passThrough = ['ghostly'];
        // A model and a script that nothing but this line mentions, so they still have to be loaded.
        const gate = scene.add({ name: 'Gate', position: [60, 0, 0], mesh: { shape: 'model', model: 'assets/gate.glb' }, body: { shape: 'mesh' }, scripts: [{ file: 'scripts/late.js' }] });
        o('Door').solid = false;
        const seen = scene.onScreen([8, 0, 0]), down = scene.onScreen([8, -3, 0]); say('onScreen', seen.ahead && down.y > seen.y && near(down.x, seen.x, 2));
        this.after(0.3, () => { const at = scene.mouseOn(0), back = at && scene.onScreen(at); say('mouseOn', at === null || (near(at.y, 0) && near(back.x, input.mouse.x - document.querySelector('canvas').getBoundingClientRect().left, 2))); });
        this.after(2, () => {
          console.log('slip ' + (gap() - landed).toFixed(4) + ' lift ' + o('Lift').position.x.toFixed(2));
          say('dynamic rests on floor', near(o('Crate').position.y, 0.5));
          say('character lands', o('Walker').grounded && near(o('Walker').position.y, 1, 0.06));
          say('character stops at wall', o('Walker').position.x < 3.05 && o('Walker').position.x > 2.8);
          say('ramp climb', o('Climber').position.y > 2.4);
          say('platform carries character', near(gap(), landed, 0.03) && o('Lift').position.x > 21.5);
          say('passes through its tag only', o('Ghost').position.x > 34.5 && o('Ghost').position.x < 36.1);
          say('size of a character', near(o('Small').position.y, 0.5, 0.06));
          say('raycast', near(scene.raycast(vec(0, 10, 20), vec(0, -1, 0), 50)?.distance ?? 0, 10));
          say('child follows parent', near(o('Kid').worldPosition.y, o('Crate').position.y + 1));
          say('trigger fired', globalThis.triggered === 1);
          const feel = (x) => scene.raycast(vec(x, 1, 5), vec(0, 0, -1), 20)?.distance;
          say('a late model is solid where it says so', near(feel(58), 4.75) && near(feel(62), 4.75) && feel(60) === undefined);
          say('a late script starts', globalThis.late === 'Gate');
          say('a script may have something called broken', globalThis.named === 1);
          say('not solid', feel(70) === undefined && !o('Door').solid); o('Door').solid = true; this.after(0.1, () => say('solid again', near(feel(70), 4.5)));
          const twin = scene.add({ name: 'Twin', position: [64, 0, 0], mesh: { shape: 'model', model: 'assets/gate.glb' } }); gate.tint('#ff0000', 0.5);
          say('tint', gate.part('Body').material.userData.tint?.value.w === 0.5 && !twin.part('Body').material.userData.tint);
          say('collide fired', globalThis.collided >= 1);
          this.after(0.2, () => console.log('DONE'));
        });
      }
      update(dt) {
        scene.find('Walker').walk(4, 0); scene.find('Climber').walk(0, -4);
        scene.find('Lift').position.x += dt; scene.find('Ghost').walk(5, 0);
      }`));
    await fs.writeFile(path.join(dir, 'scripts/zone.js'), script('onTrigger(o) { if (o.name === "Crate") globalThis.triggered = (globalThis.triggered ?? 0) + 1; }'));
    await fs.writeFile(path.join(dir, 'scripts/hit.js'), script('onCollide(o) { if (o.name === "Wall") globalThis.collided = (globalThis.collided ?? 0) + 1; }'));
    await fs.writeFile(path.join(dir, 'scripts/bad.js'), script('update() { this.nothing.here = 1; }'));
    await fs.writeFile(path.join(dir, 'scripts/late.js'), script('start() { globalThis.late = this.object.name; }'));
    await fs.writeFile(path.join(dir, 'scripts/named.js'), script('start() { globalThis.named = 1; }\n  broken() {}'));
    await fs.writeFile(path.join(dir, 'assets/gate.glb'), sampleModel([-2, 2].map((x) => ({ name: `Solid ${x}`, at: [x, 0, 0], scale: [0.5, 1, 0.5] }))));
    await fs.writeFile(path.join(dir, 'prefabs/Thing.prefab.json'), JSON.stringify({ objects: [{ id: 'thing', name: 'Thing' }, { id: 'part', parent: 'thing', mesh: {} }] }));
    const box = { mesh: { shape: 'box' } }, cap = { mesh: { shape: 'capsule' }, body: { type: 'character' } };
    await fs.writeFile(path.join(dir, 'scenes/main.scene.json'), JSON.stringify({ settings: {}, objects: [
      { id: 'c', name: 'Check', scripts: [{ file: 'scripts/check.js' }] }, { id: 'cam', name: 'Camera', position: [8, 8, 22], rotation: [-20, 0, 0], camera: {} },
      { id: 'floor', name: 'Floor', scale: [100, 1, 100], mesh: { shape: 'plane' }, body: {} },
      { id: 'crate', name: 'Crate', position: [-5, 4, 0], ...box, body: { type: 'dynamic' } }, { id: 'kid', name: 'Kid', parent: 'crate', position: [0, 1, 0] },
      { id: 'zone', name: 'Zone', position: [-5, 2, 0], ...box, body: { trigger: true }, scripts: [{ file: 'scripts/zone.js' }] },
      { id: 'walker', name: 'Walker', position: [0, 3, 0], ...cap, scripts: [{ file: 'scripts/hit.js' }] }, { id: 'wall', name: 'Wall', position: [4, 2, 0], scale: [1, 4, 4], ...box, body: {} },
      { id: 'ramp', name: 'Ramp', position: [10, 1, 0], scale: [4, 2, 6], mesh: { shape: 'ramp' }, body: {} }, { id: 'climber', name: 'Climber', position: [10, 1.1, 5], ...cap },
      { id: 'lift', name: 'Lift', position: [20, 0.5, 0], scale: [3, 1, 3], ...box, body: { type: 'kinematic' } }, { id: 'rider', name: 'Rider', position: [20, 2.1, 0], ...cap },
      { id: 'ghost', name: 'Ghost', position: [30, 1.1, 0], ...cap }, { id: 'veil', name: 'Veil', tags: ['ghostly'], position: [32, 2, 0], scale: [1, 4, 4], ...box, body: {} }, { id: 'stop', name: 'Stop', position: [37, 2, 0], scale: [1, 4, 4], ...box, body: {} },
      { id: 'door', name: 'Door', position: [70, 1, 0], ...box, scale: [2, 2, 1], body: {} },
      { id: 'small', name: 'Small', position: [-10, 3, 0], mesh: { shape: 'capsule' }, body: { type: 'character', wide: 0.5, tall: 1 } },
      { id: 'look', name: 'Looker' }, { id: 'bad', name: 'Bad', scripts: [{ file: 'scripts/bad.js' }] }, { id: 'named', name: 'Named', scripts: [{ file: 'scripts/named.js' }] },
    ] }));
    await page.waitForSelector('.row:has-text("Climber")');
    await t.play();
    await until('the checks to finish', async () => (await t.lines('log')).some((l) => l.includes('DONE')));
    await t.shot('running');
    if (process.env.VERBOSE) console.log((await t.lines('log')).filter((l) => l.includes('slip')).join());
    const results = (await t.lines('log')).filter((l) => /PASS|FAIL/.test(l));
    assert.deepEqual(results.filter((l) => l.includes('FAIL')), []);
    assert.equal(results.length, 24);
    // The broken script reports once, names the line, and the log is there for Claude.
    const errors = await t.lines('error');
    assert.equal(errors.length, 1);
    assert.match(errors[0], /bad\.js:\d+/);
    await page.waitForSelector('text=Ask Claude to fix it');
    await until('the log file', async () => /ERROR scripts\/bad\.js/.test(await fs.readFile(path.join(dir, '.spritez/last-run.log'), 'utf8')));
    // The link opens the right file.
    await page.click('.line.error a >> nth=0');
    await page.waitForSelector('.tab.on:has-text("bad.js")');
  },

  async 'play with models, pictures and sounds'(t) {
    const { page } = t;
    await t.create('blank', 'Asset Test');
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'spritez-source-'));
    await fs.writeFile(path.join(outside, 'robot.glb'), sampleModel());
    await fs.writeFile(path.join(outside, 'beep.wav'), sampleSound());
    await fs.writeFile(path.join(outside, 'tiles.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#e8d9b5"/><rect width="32" height="32" fill="#b5653a"/><rect x="32" y="32" width="32" height="32" fill="#b5653a"/></svg>');
    const made = await page.evaluate((list) => window.spritez.files.import(list), ['robot.glb', 'beep.wav', 'tiles.svg'].map((f) => path.join(outside, f)));
    await fs.rm(outside, { recursive: true });
    assert.deepEqual(made, ['assets/robot.glb', 'assets/beep.wav', 'assets/tiles.svg']);

    // Add the model from its menu, then give it physics and an animation in the inspector.
    await page.click('.row[title="assets/robot.glb"]', { button: 'right' });
    await page.click('.menu button:has-text("Add to the scene")');
    await page.waitForSelector('.row.on:has-text("Robot")');
    await page.click('.row:has-text("Ground")');
    await page.selectOption('.field:has-text("Picture") select', 'assets/tiles.svg');
    await page.click('.left .row:has-text("Robot")');
    await until('the animation list', () => page.locator('.field:has-text("Animation") select').count());
    await page.selectOption('.field:has-text("Animation") select', 'Hop');
    await page.fill('[aria-label="Position y"]', '3');
    await page.press('[aria-label="Position y"]', 'Enter');
    await page.click('.right button:has-text("Add to this object")');
    await page.click('.menu button:has-text("Physics")');
    await page.selectOption('.card:has-text("Physics") .field:has-text("Type") select', 'dynamic');
    await page.click('.right button:has-text("Add to this object")');
    await page.click('.menu button:has-text("Sound")');
    await page.selectOption('.card:has-text("Sound") .field:has-text("File") select', 'assets/beep.wav');
    await fs.writeFile(t.file('Asset Test', 'scripts/spinner.js'), "import { Script, scene } from 'spritez';\nexport default class S extends Script { start() { const r = this.robot = scene.find('Robot'); this.after(2, () => console.log('robot', r.position.y.toFixed(1), r.animations.join(), r.node.userData.animation.current?.isRunning()));\n  // An animation on one limb only goes its own way, a bent bone does not turn further every frame, and both leave nothing behind.\n  this.after(1, () => { const body = r.part('Body'), limb = { only: 'Body', loop: false, fade: 0, fadeOut: 0, speed: 0.5 }; const ok = r.play('Hop', limb) && r.playTime('Hop') === 1; this.after(0.5, () => { const half = Math.abs(body.position.y - 0.5) < 0.06, bent = Math.abs(body.quaternion.y - Math.SQRT1_2) < 0.01; r.play('Hop', { ...limb, again: true }); this.after(0.2, () => { const again = Math.abs(body.position.y - 0.2) < 0.06; this.after(2.2, () => console.log('limbs', ok, half, bent, again, [...r.node.userData.animation.limbs.layers.values()][0].voices.length)); }); }); }); }\n  lateUpdate() { this.robot.bend('Body', 0, 90); } }\n");
    await wait(700);
    await t.shot('scene');
    await t.play();
    // The box model's feet are at its origin, so resting on the floor means y is 0.
    await until('the robot to land', async () => (await t.lines('log')).some((l) => /robot -?0\.0 Hop true/.test(l)));
    await until('the limbs', async () => (await t.lines('log')).some((l) => /limbs true true true true 0/.test(l)));
    await t.shot('running');
    assert.deepEqual(await t.lines('error'), []);
    assert.deepEqual(await t.lines('warn'), []);
  },

  async 'build a landscape'(t) {
    const { page } = t;
    await t.create('blank', 'Hills');
    const dir = path.join(t.games, 'Hills'), add = async (what) => { await page.click('.left button:has-text("Add")'); await page.click(`.menu button:has-text("${what}")`); await page.waitForSelector(`.left .row.on:has-text("${what === 'Trees and bushes' ? 'Trees' : what}")`); };
    // From the menu, as a person would do it.
    for (const what of ['Ground', 'Hill', 'Grass', 'Water']) await add(what);
    await wait(800);
    await t.shot('scene');
    // The same again with known numbers: a hill of 5 metres, a hole with water, a flat place, a path that follows its points, and trees.
    await fs.writeFile(path.join(dir, 'assets/tree.glb'), sampleModel());
    await fs.writeFile(path.join(dir, 'scripts/check.js'), `import { Script, scene, vec } from 'spritez';
      export default class Check extends Script {
        start() {
          const say = (n, ok, more = '') => console.log((ok ? 'PASS ' : 'FAIL ') + n + ' ' + more), near = (a, b, by = 0.15) => Math.abs(a - b) < by;
          say('hill', near(scene.groundAt(20, 0), 5), scene.groundAt(20, 0));
          say('hole', near(scene.groundAt(-20, 0), -3), scene.groundAt(-20, 0));
          say('flat place', near(scene.groundAt(0, 20), 2) && near(scene.groundAt(3, 22), 2), scene.groundAt(0, 20));
          say('path', near(scene.groundAt(0, -20), 1.5), scene.groundAt(0, -20));
          say('no ground far away', scene.groundAt(500, 0) === null);
          say('water', near(scene.waterAt(-20, 0), 2) && scene.waterAt(20, 0) === 0, scene.waterAt(-20, 0));
          say('rays hit the hill', near(scene.raycast(vec(17, 20, 2), vec(0, -1, 0), 50)?.point.y, scene.groundAt(17, 2)));
          const ball = scene.find('Ball'), walker = scene.find('Walker'), turned = ball.rotation.clone();
          // See-through things: one deep in the water, one above it but further away.
          const drawn = this.drawn = [], glass = { shape: 'box', opacity: 0.5 }, watch = (name, o) => o.node.traverse((m) => { if (m.isMesh) { const own = m.onBeforeRender; m.onBeforeRender = (...a) => { drawn.push(name); own.apply(m, a); }; } });
          watch('above', scene.add({ position: [-20, 1, -6], mesh: glass })); watch('water', scene.find('Water')); watch('under', scene.add({ position: [-20, -2, 0], mesh: glass }));
          say('rotation as numbers', turned.y === ball.rotation.y && ball.rotation.toArray().length === 3);
          this.after(1.5, () => {
            const trees = [];
            scene.three.traverse((o) => { if (o.isInstancedMesh && o.geometry.attributes.position.count < 40) for (let i = 0; i < o.count; i++) { const m = o.instanceMatrix.array, x = m[i * 16 + 12], z = m[i * 16 + 14]; trees.push({ deep: scene.waterAt(x, z), off: Math.abs(m[i * 16 + 13] - scene.groundAt(x, z)) }); } });
            say('trees stand on dry ground', trees.length > 5 && trees.every((k) => k.deep < 0.1 && k.off < 0.3), JSON.stringify([trees.length, Math.max(...trees.map((k) => k.deep)), Math.max(...trees.map((k) => k.off))]));
            const pictures = drawn.join(' ').split('next').map((p) => p.trim()).filter(Boolean).slice(-9);
            say('water is drawn after what is under it and before what is above it', pictures.length === 9 && pictures.every((p) => p === 'under water above'), pictures[0]);
            say('stands on the hill', walker.grounded && near(walker.position.y, 6, 0.3), walker.position.y);
            ball.push(5, 0, 0); ball.stop();
            this.after(0.05, () => { say('stop', Math.hypot(ball.velocity.x, ball.velocity.z) < 0.5); console.log('DONE'); });
          });
        }
        update() { this.drawn.push('next'); }
      }`);
    const land = (id, x, z, size, more) => ({ id, name: id, position: [x, more.y ?? 0, z], scale: [size, 1, size], land: { edge: 6, ...more.land } });
    await fs.writeFile(path.join(dir, 'scenes/main.scene.json'), JSON.stringify({ settings: { realistic: true, haze: 0.3 }, objects: [
      { id: 'check', name: 'Check', scripts: [{ file: 'scripts/check.js' }] }, { id: 'cam', name: 'Camera', position: [0, 9, 32], rotation: [-14, 0, 0], camera: {} },
      { id: 'sun', name: 'Sun', position: [0, 20, 0], rotation: [-40, 35, 0], light: { type: 'sun', intensity: 3, shadows: true } },
      { id: 'ground', name: 'Ground', scale: [90, 1, 90], ground: { bumps: 0 }, body: {} },
      land('hill', 20, 0, 16, { land: { kind: 'hill', height: 5 } }), land('hole', -20, 0, 16, { land: { kind: 'hill', height: -3 } }),
      land('place', 0, 20, 10, { y: 2, land: { kind: 'flat', round: false } }),
      { id: 'path', name: 'Path', land: { kind: 'path', follow: 'points', height: 0, width: 4, clear: true } }, ...[-10, 0, 10].map((x, i) => ({ id: `p${i}`, name: `Point ${i}`, parent: 'path', position: [x, 1.5, -20] })),
      { id: 'water', name: 'Water', position: [-20, -1, 0], scale: [30, 1, 30], water: {} },
      { id: 'grass', name: 'Grass', scale: [80, 1, 80], plants: {} },
      { id: 'trees', name: 'Trees', scale: [80, 1, 80], plants: { kind: 'model', model: 'assets/tree.glb', amount: 0.4, size: 1, see: 0, solid: true, room: 1 } },
      { id: 'walker', name: 'Walker', position: [20, 8, 0], mesh: { shape: 'capsule' }, body: { type: 'character' } },
      { id: 'ball', name: 'Ball', position: [4, 4, 22], rotation: [0, 30, 0], mesh: { shape: 'sphere' }, body: { type: 'dynamic' } },
    ] }));
    await page.waitForSelector('.row:has-text("Walker")');
    await wait(1200);
    await t.shot('landscape');
    await t.play();
    await until('the checks to finish', async () => (await t.lines('log')).some((l) => l.includes('DONE')));
    await t.shot('running');
    const results = (await t.lines('log')).filter((l) => /PASS|FAIL/.test(l));
    assert.deepEqual(results.filter((l) => l.includes('FAIL')), []);
    assert.equal(results.length, 12);
    assert.deepEqual(await t.lines('error'), []);
    assert.deepEqual(await t.lines('warn'), []);
  },

  async 'see realistic light and effects'(t) {
    const { page } = t;
    await t.create('blank', 'Light Test');
    const dir = path.join(t.games, 'Light Test'), svg = (inside) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">${inside}</svg>`;
    await fs.writeFile(path.join(dir, 'assets/robot.glb'), sampleModel());
    await fs.writeFile(path.join(dir, 'assets/lamp.glb'), sampleModel([{ name: 'Lightbox', at: [0, 4, 0], scale: [3, 0.5, 3], glow: true }]));   // a lamp inside a model
    await fs.writeFile(path.join(dir, 'assets/wall.svg'), svg('<rect width="64" height="64" fill="#ddd"/>'));
    await fs.writeFile(path.join(dir, 'assets/wall-normal.svg'), svg('<rect width="64" height="64" fill="#8080ff"/>'));
    await fs.writeFile(path.join(dir, 'assets/dot.svg'), svg('<circle cx="32" cy="32" r="30" fill="#fff"/>'));
    await fs.writeFile(path.join(dir, 'prefabs/Puff.prefab.json'), JSON.stringify({ objects: [{ id: 'puff', name: 'Puff', particles: { playing: false, picture: 'assets/dot.svg', drag: 3, stretch: 0.03, area: 0.5, brightness: 8 } }] }));
    await fs.writeFile(path.join(dir, 'scripts/check.js'), `import { Script, scene, ui, vec } from 'spritez';
      export default class Check extends Script {
        start() {
          const say = (n, ok) => console.log((ok ? 'PASS ' : 'FAIL ') + n), look = (o) => o.node.userData.parts.mesh;
          const hit = scene.raycast(vec(2, 3, 2), vec(0, -1, 0), 10);
          say('rays work in start', hit?.object.name === 'Floor');
          scene.mark(hit, { picture: 'assets/dot.svg', size: 1, time: 5 });
          scene.mark(hit, { picture: 'assets/dot.svg', size: 1, time: 1, color: '#00ff00', glow: 5 });
          scene.flash({ position: hit.point, color: '#0000ff', time: 0.3 });
          scene.spawn('Puff', 0, 1, 0).burst(30);
          const ball = scene.add({ name: 'Added', parent: this.object, position: [0, 1, 0], mesh: { shape: 'sphere' }, light: { range: 3, intensity: 0.02 } });
          say('add', scene.find('Added') === ball && ball.parent === this.object);
          const wall = scene.find('Floor');
          say('surface pictures', !!look(wall).material.normalMap && look(wall).geometry.attributes.position.count > 24);
          ui.html('note', '<img src="assets/dot.svg"><b>hello</b>', { at: 'screen' });
          const robot = scene.find('Robot');
          say('part of a model', robot.part('Body')?.isMesh === true && robot.part('nothing') === null);
          this.every(0.05, () => { robot.moved = Math.max(robot.moved ?? 0, robot.part('Body').position.y); robot.mix({ Hop: 1 }); });
          this.after(2.2, () => { say('mixed animation', robot.moved > 0.5); console.log('DONE'); });
        }
      }`);
    // A dark room. The only light is a glowing red panel, so a red floor means that light really travels. (Glare is off, it would make things red too.)
    await fs.writeFile(path.join(dir, 'scenes/main.scene.json'), JSON.stringify({ settings: { skyTop: '#000000', skyHorizon: '#000000', skyGround: '#000000', bloom: 0 }, objects: [
      { id: 'check', name: 'Check', scripts: [{ file: 'scripts/check.js' }] }, { id: 'cam', name: 'Camera', position: [0, 5, 7], rotation: [-35, 0, 0], camera: {} },
      { id: 'floor', name: 'Floor', position: [0, -0.5, 0], scale: [12, 1, 12], mesh: { texture: 'assets/wall.svg', tile: 2, bevel: 0.05 }, body: {} },
      { id: 'panel', name: 'Panel', position: [0, 1, -3], scale: [4, 1.5, 0.1], mesh: { color: '#ff1400', glow: 20 } },
      { id: 'robot', name: 'Robot', position: [4, 0, 2], mesh: { shape: 'model', model: 'assets/robot.glb' } },
      { id: 'lamp', name: 'Lamp', position: [-4, 0, 3], scale: [0.2, 0.2, 0.2], mesh: { shape: 'model', model: 'assets/lamp.glb' } },
    ] }));
    await page.waitForSelector('.row:has-text("Panel")');
    const red = (where, one) => share(page, where, one);
    await wait(500);
    const before = await red('.viewport');
    assert.ok(before < 0.012, `without realistic light only the panel is red, not ${(before * 100).toFixed(1)}%`);
    await page.click('.field:has-text("Realistic light") input');
    await until('the floor to be lit in the editor', async () => (await red('.viewport')) > before + 0.012, 20000);
    await t.shot('scene');
    if (process.env.VERBOSE) console.log('red before', before, 'after', await red('.viewport'));
    await until('the scene to be saved', async () => /"realistic": true/.test(await fs.readFile(path.join(dir, 'scenes/main.scene.json'), 'utf8')));
    const frame = await t.play();
    await until('the checks to finish', async () => (await t.lines('log')).some((l) => l.includes('DONE')));
    await t.shot('running');
    const lit = await red('.game');
    if (process.env.VERBOSE) console.log('red in the game', lit);
    assert.ok(lit > 0.15, `the floor should be lit by the red panel, but only ${(lit * 100).toFixed(1)}% of the game is red`);
    const green = await red('.game', 1);
    if (process.env.VERBOSE) console.log('green in the game', green);
    assert.ok(green > 0.01, `the lamp inside a model should light the floor, but only ${(green * 100).toFixed(2)}% of the game is green`);
    const results = (await t.lines('log')).filter((l) => /PASS|FAIL/.test(l));
    assert.deepEqual(results.filter((l) => l.includes('FAIL')), []);
    assert.equal(results.length, 5);
    assert.equal(await frame.locator('#ui .screen b').textContent(), 'hello');
    assert.ok(await frame.locator('#ui .screen img').evaluate((i) => i.naturalWidth > 0), 'pictures of the project work in ui.html');
    assert.deepEqual(await t.lines('error'), []);
    assert.deepEqual(await t.lines('warn'), []);
  },

  async 'light a lamp in a landscape'(t) {
    const { page } = t;
    await t.create('blank', 'Night');
    // Far from the only house the lamp has to light the ground too: first inside the grid of light, then as a normal lamp because the house is too far away.
    for (const [far, size] of [[16, 80], [230, 600]]) {
      const lamp = { id: 'lamp', name: `Lamp ${far}`, position: [0, 2.5, 0], light: { color: '#ff1400', intensity: 1, range: 14 } };
      await fs.writeFile(t.file('Night', 'scenes/main.scene.json'), JSON.stringify({ settings: { realistic: true, skyTop: '#000000', skyHorizon: '#000000', skyGround: '#000000', bloom: 0 }, objects: [
        { id: 'cam', name: 'Camera', position: [0, 6, 9], rotation: [-32, 0, 0], camera: {} }, { id: 'ground', name: 'Ground', scale: [size, 1, size], ground: { bumps: 0 }, body: {} },
        { id: 'house', name: 'House', position: [far, 1.5, 0], scale: [5, 3, 5], mesh: {}, body: {} }, lamp,
      ] }));
      await page.waitForSelector(`.row:has-text("Lamp ${far}")`);
      await t.play();
      await wait(900);
      await t.shot(`house-${far}`);
      const lit = await share(page, '.game');
      if (process.env.VERBOSE) console.log('red around the lamp', far, lit);
      assert.ok(lit > 0.05, `the lamp should light the ground, but only ${(lit * 100).toFixed(1)}% of the game is red (house ${far} m away)`);
      await page.click('.topbar .btn.play');
    }
    assert.deepEqual(await t.lines('error'), []);
  },

  async 'see day, night and rooms'(t) {
    const { page } = t;
    await t.create('blank', 'Day Test');
    await fs.writeFile(t.file('Day Test', 'assets/robot.glb'), sampleModel([{ name: 'Hat', at: [0, 2.2, 0], scale: [1.4, 0.2, 1.4] }, { name: 'Bag', at: [0, 0.6, -0.8], scale: [0.5, 0.4, 0.5] }]));
    await fs.writeFile(t.file('Day Test', 'scripts/day.js'), `import { Script, scene } from 'spritez';
      export default class Day extends Script {
        start() {
          const say = (n, ok) => console.log((ok ? 'PASS ' : 'FAIL ') + n), robot = scene.find('Robot');
          say('hour', scene.hour === 12 && scene.daylight === 1 && scene.room === null);
          say('parts that are shown', robot.part('Body').visible && robot.part('Hat').visible && !robot.part('Bag').visible);
          say('other colors', robot.part('Body').material.color.getHexString() === '20c040');
          window.night = () => { scene.hour = 0; scene.dayLength = 1; };
          window.later = () => { say('dark at night', scene.daylight < 0.05); say('time passes', scene.hour > 0.1 && scene.hour < 3); scene.dayLength = 0; scene.camera.position.set(0, 203, 5); };
          window.inside = () => { say('in the room', scene.room?.name === 'Inside'); scene.camera.position.set(0, 4, 8); scene.hour = 12; };
          window.end = () => { say('outside again', scene.room === null && scene.daylight === 1); console.log('DONE'); };
        }
      }`);
    // A red lamp that shines only at night, and far above it a room with a green one.
    await fs.writeFile(t.file('Day Test', 'scenes/main.scene.json'), JSON.stringify({ settings: { realistic: true, dayNight: true, hour: 12, bloom: 0, clouds: 0, ambient: 0 }, objects: [
      { id: 'cam', name: 'Camera', position: [0, 4, 8], rotation: [-25, 0, 0], camera: {} }, { id: 'sun', name: 'Sun', rotation: [-50, 30, 0], light: { type: 'sun', intensity: 0.3, shadows: true } },
      { id: 'floor', name: 'Floor', position: [0, -0.5, 0], scale: [30, 1, 30], mesh: { color: '#c8c8c8' }, body: {} }, { id: 'lamp', name: 'Night Lamp', position: [-2, 1, 0], scale: [1, 1, 1], mesh: { color: '#ff1400', glow: 25, glowAt: 'night' } },
      { id: 'robot', name: 'Robot', position: [3, 0, 0], mesh: { shape: 'model', model: 'assets/robot.glb', show: 'Body, Hat', colors: 'Paint #20c040' } },
      { id: 'inside', name: 'Inside', position: [0, 200, 0], room: { near: 12, around: '#000000' } },
      { id: 'boards', name: 'Boards', parent: 'inside', position: [0, -0.5, 0], scale: [8, 1, 8], mesh: { color: '#c8c8c8' }, body: {} }, { id: 'green', name: 'Green Lamp', parent: 'inside', position: [0, 1, -2], scale: [1, 1, 1], mesh: { color: '#14ff00', glow: 12 } },
      { id: 'day', name: 'Day Script', scripts: [{ file: 'scripts/day.js' }] },
    ] }));
    await page.waitForSelector('.row:has-text("Day Script")');
    await until('daylight in the editor', async () => (await share(page, '.viewport')) < 0.03, 15000);
    const frame = await t.play(), go = (step) => frame.evaluate((s) => window[s](), step), seen = {};
    const look = async (name) => { await t.shot(name); seen[name] = [await share(page, '.game'), await share(page, '.game', 1)].map((v) => +v.toFixed(4)); };
    await wait(700); await look('noon');
    await go('night'); await wait(900); await look('night');
    await go('later'); await wait(700); await look('room');
    await go('inside'); await wait(700); await go('end');
    if (process.env.VERBOSE) console.log('red and green', JSON.stringify(seen));
    assert.ok(seen.noon[0] < 0.03, `the lamp should be off at noon, but ${(seen.noon[0] * 100).toFixed(1)}% of the picture is red`);
    assert.ok(seen.night[0] > 0.08, `the lamp should light the floor at night, but only ${(seen.night[0] * 100).toFixed(1)}% of the picture is red`);
    assert.ok(seen.room[1] > 0.04 && seen.room[0] < 0.002, `in the room only its own green lamp should shine, not ${seen.room}`);
    await until('the checks to finish', async () => (await t.lines('log')).some((l) => l.includes('DONE')));
    const results = (await t.lines('log')).filter((l) => /PASS|FAIL/.test(l));
    assert.deepEqual(results.filter((l) => l.includes('FAIL')), []);
    assert.equal(results.length, 7);
    assert.deepEqual(await t.lines('error'), []);
  },

  async 'look through what is in front of somebody'(t) {
    const { page } = t;
    await t.create('blank', 'Look Through');
    // A blue hero behind a red wall. In front of the wall hangs a green bar that stays whole, and one close to the lens that has to fade.
    await fs.writeFile(t.file('Look Through', 'scenes/main.scene.json'), JSON.stringify({ settings: { seeThrough: 'Hero', seeThroughSize: 1.2 }, objects: [
      { id: 'cam', name: 'Camera', position: [0, 1.2, 9], camera: { fov: 40 } }, { id: 'sun', name: 'Sun', rotation: [-30, 0, 0], light: { type: 'sun', intensity: 2 } },
      { id: 'hero', name: 'Hero', position: [0, 0, 0], tags: ['hero'] }, { id: 'body', name: 'Body', parent: 'hero', position: [0, 1.6, 0], scale: [1.4, 1, 0.2], mesh: { color: '#1020ff' } },
      { id: 'wall', name: 'Wall', position: [0, 2, 3], scale: [12, 4, 0.2], mesh: { color: '#ff1010' } }, { id: 'bar', name: 'Bar', position: [0, 1.6, 4], scale: [0.2, 0.8, 0.2], mesh: { color: '#10ff20', whole: true } },
      { id: 'near', name: 'Near', position: [0, 1.2, 8.5], scale: [0.4, 0.4, 0.1], mesh: { color: '#ffffff', whole: true } },
    ] }));
    await page.waitForSelector('.row:has-text("Near")');
    await t.play();
    await wait(600);
    await t.shot('look-through');
    const [red, green, blue] = [await share(page, '.game', 0), await share(page, '.game', 1), await share(page, '.game', 2)];
    if (process.env.VERBOSE) console.log('red, green, blue', red, green, blue);
    assert.ok(red > 0.3, `the wall should still be there around the opening, but only ${(red * 100).toFixed(1)}% of the picture is red`);
    assert.ok(blue > 0.01, `the hero should be seen through the wall, but only ${(blue * 100).toFixed(1)}% of the picture is blue`);
    assert.ok(green > 0.003, `the bar should stay whole, but only ${(green * 100).toFixed(1)}% of the picture is green`);
    assert.deepEqual(await t.lines('error'), []);
  },

  async 'let shadows begin at the foot of things'(t) {
    const { page } = t;
    await t.create('blank', 'Low Sun');
    // Seen from above: a thin board on pale ground, and the sun low behind it. Between board and shadow there must be no line of light, and the sunny ground must not be blotchy.
    await fs.writeFile(t.file('Low Sun', 'scenes/main.scene.json'), JSON.stringify({ settings: { realistic: true, bloom: 0, ambient: 0.4 }, objects: [
      { id: 'cam', name: 'Camera', position: [0, 9, -0.6], rotation: [-90, 0, 0], camera: { fov: 30 } }, { id: 'sun', name: 'Sun', rotation: [-35, 0, 0], light: { type: 'sun', intensity: 2, shadows: true } },
      { id: 'floor', name: 'Floor', scale: [40, 1, 40], mesh: { shape: 'plane', color: '#b0b0b0', roughness: 1 }, body: {} }, { id: 'board', name: 'Thin Board', position: [0, 0.75, 0], scale: [2, 1.5, 0.01], mesh: { color: '#202020' } },
    ] }));
    await page.waitForSelector('.row:has-text("Thin Board")');
    await t.play();
    await wait(900);
    await t.shot('low-sun');
    const picture = (await page.locator('.game').first().screenshot()).toString('base64');
    const seen = await page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob()), { width: w, height: h } = image, c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.drawImage(image, 0, 0);
      const metre = h / (2 * 9 * Math.tan(15 * Math.PI / 180)), foot = h / 2 + 0.6 * metre, light = (x, y) => { const d = g.getImageData(Math.round(w / 2 + x * metre), Math.round(foot - y * metre), 1, 1).data; return d[0] + d[1] + d[2]; };
      const shade = light(0.3, 1.2), sunny = light(1.8, 1.2), half = (shade + sunny) / 2; let line = 0; for (let y = 0.03; y < 0.6; y += 1 / metre) if (light(0.3, y) > half) line += 1 / metre;
      const spots = [...Array(60)].map((_, i) => light(1.5 + (i % 10) * 0.05, 0.2 + Math.floor(i / 10) * 0.2));
      return { shade, sunny, line: +line.toFixed(3), rough: Math.max(...spots) - Math.min(...spots) };
    }, picture);
    if (process.env.VERBOSE) console.log('low sun', seen);
    assert.ok(seen.sunny > seen.shade * 1.5, 'there should be a shadow');
    assert.ok(seen.line < 0.035, `the shadow begins ${seen.line} m behind the board`);
    assert.ok(seen.rough < seen.sunny * 0.08, 'the sunny ground should be even');
    await page.click('.topbar .btn.play');
    assert.deepEqual(await t.lines('error'), []);
  },

  async 'have the colour of a hit ready'(t) {
    const { page } = t;
    await t.create('blank', 'Hit Test');
    // A shader that is made in the middle of a fight stops the game for a moment. Enemies that come later and are hit must not need a new one.
    await fs.writeFile(t.file('Hit Test', 'scripts/foe.js'), `import { Script } from 'spritez';
      const P = WebGL2RenderingContext.prototype, link = P.linkProgram; window.made = 0;
      P.linkProgram = function (p) { window.made++; return link.call(this, p); };
      export default class Foe extends Script { start() { this.object.tint('#ff0000', 0.5); } }`);
    await fs.writeFile(t.file('Hit Test', 'scripts/later.js'), `import { Script, scene } from 'spritez';
      export default class Later extends Script { start() { this.after(0.6, () => { const before = window.made; scene.spawn('Foe', 0, 1, 0); this.after(0.6, () => console.log('SHADERS ' + before + ' ' + (window.made - before))); }); } }`);
    await fs.mkdir(path.dirname(t.file('Hit Test', 'prefabs/x')), { recursive: true });
    await fs.writeFile(t.file('Hit Test', 'prefabs/Foe.prefab.json'), JSON.stringify({ objects: [{ id: 'foe', name: 'Foe', mesh: { shape: 'capsule' }, body: { type: 'character' }, scripts: [{ file: 'scripts/foe.js' }] }] }));
    await fs.writeFile(t.file('Hit Test', 'scenes/main.scene.json'), JSON.stringify({ settings: { realistic: true }, objects: [
      { id: 'cam', name: 'Camera', position: [0, 2, 6], camera: {} }, { id: 'sun', name: 'Sun', rotation: [-50, 30, 0], light: { type: 'sun', shadows: true } },
      { id: 'floor', name: 'Floor', scale: [20, 1, 20], mesh: { shape: 'plane' }, body: {} }, { id: 'later', name: 'Someone Comes', scripts: [{ file: 'scripts/later.js' }] },
    ] }));
    await page.waitForSelector('.row:has-text("Someone Comes")');
    await t.play();
    const line = await until('the enemy to come', async () => (await t.lines('log')).find((l) => l.includes('SHADERS')));
    const [, before, late] = line.match(/SHADERS (\d+) (\d+)/).map(Number);
    if (process.env.VERBOSE) console.log('shaders', before, late);
    assert.ok(before > 5, 'the test should see shaders being made');
    assert.equal(late, 0, 'a tinted enemy came with a new shader');
    await t.shot('hit');
    assert.deepEqual(await t.lines('error'), []);
  },

  async 'use keyboard, mouse and clock'(t) {
    const { page } = t;
    await t.create('blank', 'Input Test');
    // It reads something saved while it is still being loaded. In an exported game that has to work too.
    await fs.writeFile(t.file('Input Test', 'scripts/spinner.js'), `import { Script, input, save, time, ui } from 'spritez';
      const kept = save.get('before', 'nothing'), KEYS = ['mouse', 'mouse-right', 'mouse-middle', 'w', 'enter'];
      export default class T extends Script {
        start() { ui.html('field', '<input style="pointer-events:auto">', { at: 'top' }); console.log('KEPT ' + kept); save.set('before', 'something'); this.frames = 0; }
        update(dt) {
          const now = KEYS.filter((k) => input.held(k)).join('+') || 'nothing';
          if (now !== this.last) console.log('DOWN ' + (this.last = now));
          if (input.pressed('p')) time.scale = 0;
          if (input.pressed('o')) time.scale = 1;
          this.frames++; ui.text('clock', [time.now.toFixed(3), this.frames, dt].join(' '), { at: 'bottom' });
        }
        onClick() { console.log('CLICK'); }
      }`);
    await page.click('.row:has-text("Box")');
    const frame = await t.play(), box = await page.locator('.game iframe').boundingBox();
    const down = async () => (await t.lines('log')).filter((l) => l.includes('DOWN')).map((l) => l.replace(/.*DOWN /, '').trim());
    // Two buttons at once, and the first one comes up first.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (const [what, button] of [['down', 'left'], ['down', 'right'], ['up', 'left'], ['up', 'right'], ['down', 'middle'], ['up', 'middle']]) { await page.mouse[what]({ button }); await wait(120); }
    assert.deepEqual(await down(), ['nothing', 'mouse', 'mouse+mouse-right', 'mouse-right', 'nothing', 'mouse-middle', 'nothing']);
    // What is written into a text field is not for the game, except for Enter.
    await frame.click('input');
    await page.keyboard.type('wow p');
    await page.keyboard.press('Enter', { delay: 120 });
    await wait(120);
    assert.equal(await frame.locator('input').inputValue(), 'wow p');
    assert.deepEqual((await down()).slice(7), ['enter', 'nothing']);
    await frame.locator('canvas').focus();
    // When time stands still, scripts go on.
    const clock = async () => (await frame.locator('.bottom').textContent()).split(' ').map(Number);
    await page.keyboard.press('KeyP', { delay: 60 });
    await wait(100);
    const [at, frames] = await clock();
    await wait(300);
    const [still, more, dt] = await clock();
    assert.deepEqual([still, dt], [at, 0]);
    assert.ok(more > frames + 5, 'update goes on while time stands still');
    await page.keyboard.press('KeyO', { delay: 60 });
    await until('time to go on', async () => (await clock())[0] > at);
    assert.deepEqual(await t.lines('error'), []);
    const made = await page.evaluate(() => window.spritez.game.export({ reveal: false }));
    const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11'] });
    try {
      const web = await browser.newPage(), lines = [];
      web.on('console', (m) => lines.push(m.text()));
      for (const what of ['nothing', 'something']) {
        await web.goto(`file:///${made.file.replaceAll('\\', '/')}`);
        await until('the exported game', () => lines.some((l) => l === `KEPT ${what}`), 15000);
      }
    } finally { await browser.close(); }
  },

  async 'survive a frozen game'(t) {
    const { page } = t;
    await t.create('blank', 'Loop Test');
    await fs.writeFile(t.file('Loop Test', 'scripts/spinner.js'), "import { Script } from 'spritez';\nexport default class S extends Script { start() { this.after(0.5, () => { console.log('looping'); this.after(0.3, () => { for (;;); }); }); } }\n");
    // Not page.click: that waits for the frozen page, which is the test tool's problem, not Spritez's.
    await page.evaluate(() => document.querySelector('.topbar .btn.play').click());
    await until('the loop', async () => (await t.lines('log')).some((l) => l.includes('looping')), 15000);
    // The editor itself must stay quick the whole time, then explain, then recover.
    let slowest = 0;
    await until('the explanation', async () => {
      const at = Date.now();
      const text = await page.evaluate(() => document.querySelector('.console-lines').textContent);
      slowest = Math.max(slowest, Date.now() - at);
      return text.includes('stopped responding');
    }, 12000);
    assert(slowest < 1000, `the editor froze for ${slowest} ms`);
    const label = await page.evaluate(() => { const b = document.querySelector('.topbar .btn.play'); b.click(); return b.textContent; });
    assert.equal(label, 'Play');
    await until('the stuck game to be gone', () => page.frames().length === 1);
    await page.click('.row:has-text("Box")', { timeout: 4000 });
  },

  async 'open claude'(t) {
    const { page } = t;
    await t.create('blank', 'Claude Test');
    // Claude reads CLAUDE.md, which pulls in the guide, which says where Spritez itself is.
    assert((await fs.readFile(t.file('Claude Test', 'CLAUDE.md'), 'utf8')).includes('@.spritez/GUIDE.md'));
    const guide = await fs.readFile(t.file('Claude Test', '.spritez/GUIDE.md'), 'utf8');
    assert(guide.includes(`${root.replaceAll('\\', '/')}/CLAUDE.md`) && !guide.includes('{{'), 'the guide names the folder of Spritez');
    await page.click('.dock-actions button:has-text("Claude")');
    await page.waitForSelector('.dock .tab.on:has-text("Claude")');
    // Its first screen in a new folder asks whether to trust it. Seeing that is enough; nothing is sent.
    await until('Claude Code to appear', async () => /claude|trust/i.test(await page.locator('.xterm-rows').textContent()), 25000);
    await wait(1500);
    await t.shot('running');
    assert(!/not recognized|cannot be launched/i.test(await page.locator('.xterm-rows').textContent()));
  },

  async 'keep terminals and open several windows'(t) {
    const { page, app } = t;
    const text = () => page.locator('.xterm-rows').textContent();
    const windows = (n) => until(`${n} windows`, () => app.windows().length === n);
    const speak = (game, word) => fs.writeFile(t.file(game, 'scripts/spinner.js'), `import { Script } from 'spritez';\nexport default class S extends Script { start() { console.log('this is ${word}'); } }\n`);
    const says = (p, word) => until(`the game to say ${word}`, async () => (await p.locator('.line.log').allTextContents()).some((l) => l.includes(`this is ${word}`)), 15000);

    await t.create('blank', 'First Game');
    await page.click('.dock-actions button:has-text("Terminal")');
    await until('a prompt', async () => /First Game>/.test(await text()), 20000);
    // Something slow is still busy while the list of games is on screen.
    await page.keyboard.type('Start-Sleep 2; echo ("still" + "-alive")\r');
    await page.click('.brand');
    await page.waitForSelector('.launcher .recent:has-text("First Game") em');
    assert(!await page.locator('.workspace').isVisible());
    await t.shot('games');
    await wait(2500);
    await page.click('text=Back to First Game');
    await until('what the terminal did meanwhile', async () => (await text()).includes('still-alive'));
    await page.click('.xterm');
    await page.keyboard.type('echo ("typing" + "-works")\r');
    await until('the terminal to listen', async () => (await text()).includes('typing-works'));

    // Another game gets another window; this one goes back to its own game.
    await page.click('.brand');
    await page.fill('#game-name', 'Second Game');
    await page.click('.template:has(input[value=blank])');
    await page.click('text=Create game');
    await windows(2);
    const other = app.windows().find((w) => w !== page);
    other.on('pageerror', (e) => t.problems.push(e.stack));
    other.on('console', (m) => { if (m.type() === 'error' && !other.isClosed()) t.problems.push(m.text()); });
    await other.waitForSelector('.left .row');
    assert.equal(await other.locator('.project-name').textContent(), 'Second Game');
    assert.equal(await page.locator('.project-name').textContent(), 'First Game');
    assert(await page.locator('.workspace').isVisible());

    // Both play at once, each with its own files, and changes on disk reach the right window.
    await speak('First Game', 'one');
    await speak('Second Game', 'two');
    for (const p of [page, other]) await p.click('.topbar .btn.play');
    await says(page, 'one');
    await says(other, 'two');
    await other.screenshot({ path: path.join(shots, 'second-window.png') });
    assert(!(await t.lines('log')).some((l) => l.includes('two')));
    const saved = await page.frames().find((f) => f.url().startsWith('game://')).evaluate(() => { localStorage.shared = 'yes'; return new Promise((r) => setTimeout(() => r(localStorage.shared), 100)); });
    assert.equal(saved, 'yes');
    await until('saves to be shared', () => other.frames().find((f) => f.url().startsWith('game://')).evaluate(() => localStorage.shared === 'yes'));
    for (const p of [page, other]) await p.click('.topbar .btn.play');
    const level = t.file('Second Game', 'scenes/main.scene.json'), data = JSON.parse(await fs.readFile(level, 'utf8'));
    data.objects.push({ id: 'newcomer', name: 'Newcomer' });
    await fs.writeFile(level, JSON.stringify(data));
    await other.waitForSelector('.row:has-text("Newcomer")');
    assert.equal(await page.locator('.row:has-text("Newcomer")').count(), 0);

    // A game that is open somewhere is never opened twice.
    await other.click('.brand');
    await other.click('.recent:has-text("First Game")');
    await other.waitForSelector('.left .row');
    assert.equal(app.windows().length, 2);

    // Starting Spritez again gives a window to choose a game in. Doing it twice does not give two.
    for (let i = 0; i < 2; i++) { await app.evaluate(({ app: a }) => { a.emit('second-instance'); }); await windows(3); }
    const third = app.windows().find((w) => w !== page && w !== other);
    await third.waitForSelector('.launcher');
    await third.evaluate(() => { window.close(); });
    await windows(2);

    // Closing one window leaves the other one, and its terminal, alone.
    await other.evaluate(() => { window.close(); });
    await windows(1);
    await page.click('.dock .tab button:has-text("Terminal")');
    await page.keyboard.type('echo ("not" + "-disturbed")\r');
    await until('the first terminal', async () => (await text()).includes('not-disturbed'));
  },

  async 'recover from a frozen game with several windows'(t) {
    const { page, app } = t;
    // Straight to the windows: the test tool gives up on a page as soon as the game inside it is ended.
    const ask = (game, code) => app.evaluate(({ BrowserWindow }, [g, c]) => BrowserWindow.getAllWindows().find((w) => w.getTitle().startsWith(g)).webContents.executeJavaScript(c), [game, code]);
    const press = (game) => ask(game, "{ const b = document.querySelector('.topbar .btn.play'); b.click(); b.textContent; }");
    const runs = (game) => until(`${game} to run`, () => ask(game, "/^[1-9]\\d* fps/.test(document.querySelector('.fps').textContent)"), 15000);
    const explained = (game) => ask(game, "document.querySelector('.console-lines').textContent.includes('stopped responding')");
    await t.create('blank', 'Stuck Game');
    await fs.writeFile(t.file('Stuck Game', 'scripts/spinner.js'), "import { Script } from 'spritez';\nexport default class S extends Script { start() { this.after(0.5, () => { console.log('looping'); this.after(0.3, () => { for (;;); }); }); } }\n");
    await page.click('.brand');
    await page.fill('#game-name', 'Fine Game');
    await page.click('.template:has(input[value=blank])');
    await page.click('text=Create game');
    const other = await until('the other window', () => app.windows().find((w) => w !== page));
    await other.waitForSelector('.left .row');
    await press('Fine Game');
    await runs('Fine Game');
    await press('Stuck Game');
    await until('the loop', () => ask('Stuck Game', "document.querySelector('.console-lines').textContent.includes('looping')"), 15000);
    // Games may share a process, so the fine one can be stuck too. Both editors must still answer, and stopping has to be enough.
    await until('the explanation', () => explained('Stuck Game'), 12000);
    for (const game of ['Stuck Game', 'Fine Game']) assert.equal(await press(game), 'Play');
    await press('Fine Game');
    await runs('Fine Game');
    for (const game of ['Stuck Game', 'Fine Game']) assert.equal(await ask(game, "document.querySelector('.project-name').textContent"), game);
  },

  async 'terminal, checkpoints, export'(t) {
    const { page } = t;
    await t.create('collector', 'Tools Test');
    await page.click('.dock-actions button:has-text("Terminal")');
    await until('a prompt', async () => /Tools Test>/.test(await page.locator('.xterm-rows').textContent()), 20000);
    await page.keyboard.type('echo ("spr" + "itez-ok")\r');
    await until('output', async () => (await page.locator('.xterm-rows').textContent()).includes('spritez-ok'));
    await t.shot('terminal');

    const file = t.file('Tools Test', 'scripts/coin.js');
    const original = await fs.readFile(file, 'utf8');
    const save = async (name) => { await page.click('text=Checkpoints'); await page.fill('dialog input', name); await page.click('text=Save checkpoint'); await page.waitForSelector('dialog', { state: 'detached' }); };
    await save('First');
    await fs.writeFile(file, '// ruined');
    await fs.writeFile(t.file('Tools Test', 'scripts/extra.js'), '// extra');
    await page.click('text=Checkpoints');
    await page.waitForSelector('.checkpoints li');
    await t.shot('checkpoints');
    await page.click('.checkpoints li:has-text("First") button');
    await page.click('dialog button[type=submit]');
    await until('the old version', async () => (await fs.readFile(file, 'utf8')) === original);
    assert(!(await fs.readdir(t.file('Tools Test', 'scripts'))).includes('extra.js'));
    await page.click('text=Checkpoints');
    await until('the safety checkpoint', async () => (await page.locator('.checkpoints').textContent()).includes('Before going back'));
    await page.click('text=Close');

    // Very many changes at once: Windows forgets their names, but the editor still has to notice the scene.
    const scenePath = t.file('Tools Test', 'scenes/main.scene.json'), burst = JSON.parse(await fs.readFile(scenePath, 'utf8'));
    burst.objects.push({ id: 'after-burst', name: 'After Burst' });
    for (let i = 0; i < 150; i++) writeFileSync(t.file('Tools Test', `assets/one-of-very-many-pictures-${i}.svg`), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    writeFileSync(scenePath, JSON.stringify(burst));
    await page.waitForSelector('.row:has-text("After Burst")');
    for (let i = 0; i < 150; i++) await fs.rm(t.file('Tools Test', `assets/one-of-very-many-pictures-${i}.svg`));

    // Export, then really play it in an ordinary browser straight from disk. One of its scripts is mentioned by another script only.
    await fs.writeFile(t.file('Tools Test', 'scripts/late.js'), "import { Script, ui } from 'spritez';\nexport default class Late extends Script { start() { ui.text('late', 'late hello', { at: 'bottom' }); } }\n");
    await fs.writeFile(t.file('Tools Test', 'scripts/caller.js'), "import { Script, scene } from 'spritez';\nexport default class Caller extends Script { start() { scene.add({ name: 'Late', scripts: [{ file: 'scripts/late.js' }] }); } }\n");
    const level = t.file('Tools Test', 'scenes/main.scene.json'), data = JSON.parse(await fs.readFile(level, 'utf8'));
    data.objects.push({ id: 'caller', name: 'Caller', scripts: [{ file: 'scripts/caller.js' }] });
    await fs.writeFile(level, JSON.stringify(data));
    await page.waitForSelector('.row:has-text("Caller")');
    const made = await page.evaluate(() => window.spritez.game.export({ reveal: false }));
    const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11'] });
    try {
      const web = await browser.newPage();
      const errors = [];
      web.on('pageerror', (e) => errors.push(e.message));
      web.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await web.goto(`file:///${made.file.replaceAll('\\', '/')}`);
      await until('the exported game', async () => /Coins 0 \/ 8/.test(await web.locator('#ui').textContent()), 15000);
      await until('the script that only a script mentions', async () => /late hello/.test(await web.locator('#ui').textContent()));
      await web.keyboard.down('KeyW');
      await until('a coin in the exported game', async () => /Coins 1 \/ 8/.test(await web.locator('#ui').textContent()));
      await web.screenshot({ path: path.join(shots, 'export.png') });
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  },

  async 'publish'(t) {
    const { page } = t, publish = '.topbar button:has-text("Publish")', since = (from) => hub.calls.slice(from).map((c) => c.what);
    await t.create('collector', 'Shared Game');
    await page.click(publish);
    await page.waitForSelector('.toast.error:has-text("not on GitHub yet")');
    const git = (...args) => execFileSync('git', args, { cwd: t.file('Shared Game', '.'), stdio: 'ignore' });
    git('init'); git('remote', 'add', 'origin', 'https://github.com/aebrowne42/shared-game.git');

    // Trying the game out gives a real picture, and sends nothing.
    await page.click(publish);
    await page.waitForSelector('dialog img.cover', { timeout: 20000 });
    const [wide, colors] = await page.evaluate(async () => {
      const img = document.querySelector('img.cover'); await img.decode();
      const c = new OffscreenCanvas(64, 36).getContext('2d'); c.drawImage(img, 0, 0, 64, 36);
      const d = c.getImageData(0, 0, 64, 36).data, seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
      return [img.naturalWidth, seen.size];
    });
    assert(wide >= 1280 && colors > 12, `the picture looks empty (${wide} wide, ${colors} colors)`);
    assert.equal(await page.locator('.trouble').count(), 0);
    assert.equal(await page.inputValue('dialog input'), 'Old words');
    assert.match(await page.locator('dialog').textContent(), /Everybody with Spritezer/);
    await t.shot('dialog');
    assert(hub.calls.every((c) => c.what.startsWith('GET ')));

    // Players only see the release after everything is there.
    let from = hub.calls.length;
    await page.fill('dialog input', 'Find all the coins');
    assert.equal(await page.inputValue('dialog select'), '');
    await page.selectOption('dialog select', { label: 'Role playing' });
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('.toast:has-text("Published Shared Game v3")');
    const find = (what) => hub.calls.slice(from).find((c) => c.what.startsWith(what));
    assert.deepEqual([find('POST /repos/aebrowne42/shared-game/releases').json.tag_name, find('POST /repos/aebrowne42/shared-game/releases').json.draft], ['v3', true]);
    assert(find('POST /upload/7?name=shared-game.html').body.includes('window.SPRITEZ='));
    assert.equal(find('POST /upload/7?name=cover.jpg').body.readUInt16BE(0), 0xffd8);
    assert.equal(find('PATCH /repos/aebrowne42/shared-game').json.description, 'Find all the coins');
    assert.deepEqual(hub.topics, ['fun', 'spritez-game', 'category-role-playing']);
    assert.deepEqual([hub.calls.at(-1).what, hub.calls.at(-1).json.draft], ['PATCH /repos/aebrowne42/shared-game/releases/7', false]);

    // The next time it knows the category, also one that is not in the list. Another choice takes its place.
    hub.topics = ['category-pinball', 'spritez-game', 'fun']; from = hub.calls.length;
    await page.click(publish);
    await page.waitForSelector('dialog select', { timeout: 20000 });
    assert.equal(await page.inputValue('dialog select'), 'pinball');
    await page.selectOption('dialog select', 'puzzle');
    await page.click('dialog button[type=submit]');
    await until('the new category', () => hub.topics.join() === 'spritez-game,fun,category-puzzle');
    await until('the end of publishing', () => page.locator(publish).isEnabled());

    // Spritezer does not list the games of other people, so they hear something else.
    git('remote', 'set-url', 'origin', 'https://github.com/someone/shared-game.git');

    // A game with a mistake says so, and an upload that fails leaves nothing behind.
    await fs.writeFile(t.file('Shared Game', 'scripts/coin.js'), "import { Script } from 'spritez';\nexport default class Coin extends Script { start() { throw new Error('bad coin'); } }\n");
    hub.refuse = /cover/; from = hub.calls.length;
    await page.click(publish);
    await page.waitForSelector('.trouble:has-text("bad coin")', { timeout: 20000 });
    const words = await page.locator('dialog').textContent();
    assert(/github\.com\/someone\/shared-game/.test(words) && !/Spritezer|Category/.test(words), words);
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('.toast.error:has-text("refused by the test")');
    assert.equal(since(from).at(-1), 'DELETE /repos/someone/shared-game/releases/7');

    hub.refuse = null; from = hub.calls.length;
    await page.click(publish);
    await page.waitForSelector('dialog img.cover', { timeout: 20000 });
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog:has-text("Link to share")');
    assert.equal(await page.inputValue('dialog input'), 'https://github.com/someone/shared-game/releases/latest');
    assert(!/Spritezer/.test(find('POST /repos/someone/shared-game/releases').json.body));
    await t.shot('link');
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog', { state: 'detached' });

    // The source can be in a private repo, and the game on a page of its own. Nothing goes to the private one.
    git('remote', 'set-url', 'origin', 'https://github.com/someone/secret.git');
    from = hub.calls.length;
    await page.click(publish);
    await page.waitForSelector('.toast.error:has-text("is private")');
    await page.evaluate(() => window.spritez.projects.update({ publish: 'someone/shared-game' }));
    await page.click(publish);
    await page.waitForSelector('dialog img.cover', { timeout: 20000 });
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('dialog:has-text("Link to share")');
    assert.deepEqual(since(from).filter((c) => /secret/.test(c)), ['GET /repos/someone/secret']);
  },
};

const filter = process.argv[2] ?? '';
// REPEAT=5 runs each chosen part several times, to catch things that only fail now and then.
const chosen = Object.entries(parts).filter(([name]) => name.includes(filter)).flatMap((p) => Array(Number(process.env.REPEAT ?? 1)).fill(p));
await buildAll();
await fs.mkdir(shots, { recursive: true });
let failed = 0;
const run = async ([name, part]) => {
  const began = Date.now();
  let t;
  try {
    t = await start(name.replace(/\W+/g, '-'));
    await Promise.race([part(t), wait(45000).then(() => { throw new Error('This part took over 45 seconds'); })]);
    const real = t.problems.filter((p) => !/Autofocus|Canceled/.test(p));
    assert.deepEqual(name.includes('engine') ? [] : real, [], 'the editor itself logged errors');
    console.log(`ok    ${name} (${((Date.now() - began) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed++;
    await t?.shot('FAILED').catch(() => {});
    console.log(`FAIL  ${name} (${((Date.now() - began) / 1000).toFixed(1)}s)\n      ${e.stack?.split('\n').slice(0, 12).join('\n      ')}\n      editor errors: ${JSON.stringify(t?.problems.slice(0, 4))}`);
  } finally { await t?.end(); }
};
// Three at a time: quick, without starving any one game of the graphics card.
const queue = [...chosen];
await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await run(queue.shift()); }));
console.log(failed ? `\n${failed} failed` : '\nAll good');
process.exit(failed ? 1 : 0);
