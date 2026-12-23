// Drives the real app and checks that the important things work.
//   node test/smoke.mjs        every part, side by side
//   node test/smoke.mjs play   only parts whose name contains "play"
// Each part starts its own Spritez with throwaway folders, so real games are never touched.
import { _electron as electron, chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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

async function start(name) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), `spritez-${name}-`));
  const games = path.join(temp, 'games');
  const app = await electron.launch({
    args: [root, '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
    cwd: root, env: { ...process.env, SPRITEZ_TEST: '1', SPRITEZ_USER_DATA: path.join(temp, 'user'), SPRITEZ_GAMES: games },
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

/** A tiny real model: a 1 x 2 x 1 box standing on the ground, with an animation called Hop. */
function sampleModel() {
  const corners = [];
  for (const y of [0, 2]) for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) corners.push(x, y, z);
  const faces = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 5, 1, 0, 4, 5, 1, 6, 2, 1, 5, 6, 2, 7, 3, 2, 6, 7, 3, 4, 0, 3, 7, 4];
  const bin = Buffer.concat([Buffer.from(new Float32Array(corners).buffer), Buffer.from(new Uint16Array(faces).buffer), Buffer.from(new Float32Array([0, 0.5, 1]).buffer), Buffer.from(new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 0]).buffer)]);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Body' }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.9, 1], metallicFactor: 0 } }], buffers: [{ byteLength: bin.length }],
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
        this.after(2, () => {
          console.log('slip ' + (gap() - landed).toFixed(4) + ' lift ' + o('Lift').position.x.toFixed(2));
          say('dynamic rests on floor', near(o('Crate').position.y, 0.5));
          say('character lands', o('Walker').grounded && near(o('Walker').position.y, 1, 0.06));
          say('character stops at wall', o('Walker').position.x < 3.05 && o('Walker').position.x > 2.8);
          say('ramp climb', o('Climber').position.y > 2.4);
          say('platform carries character', near(gap(), landed, 0.03) && o('Lift').position.x > 21.5);
          say('raycast', near(scene.raycast(vec(0, 10, 20), vec(0, -1, 0), 50)?.distance ?? 0, 10));
          say('child follows parent', near(o('Kid').worldPosition.y, o('Crate').position.y + 1));
          say('trigger fired', globalThis.triggered === 1);
          say('collide fired', globalThis.collided >= 1);
          console.log('DONE');
        });
      }
      update(dt) {
        scene.find('Walker').walk(4, 0); scene.find('Climber').walk(0, -4);
        scene.find('Lift').position.x += dt;
      }`));
    await fs.writeFile(path.join(dir, 'scripts/zone.js'), script('onTrigger(o) { if (o.name === "Crate") globalThis.triggered = (globalThis.triggered ?? 0) + 1; }'));
    await fs.writeFile(path.join(dir, 'scripts/hit.js'), script('onCollide(o) { if (o.name === "Wall") globalThis.collided = (globalThis.collided ?? 0) + 1; }'));
    await fs.writeFile(path.join(dir, 'scripts/bad.js'), script('update() { this.nothing.here = 1; }'));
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
      { id: 'look', name: 'Looker' }, { id: 'bad', name: 'Bad', scripts: [{ file: 'scripts/bad.js' }] },
    ] }));
    await page.waitForSelector('.row:has-text("Climber")');
    await t.play();
    await until('the checks to finish', async () => (await t.lines('log')).some((l) => l.includes('DONE')));
    await t.shot('running');
    if (process.env.VERBOSE) console.log((await t.lines('log')).filter((l) => l.includes('slip')).join());
    const results = (await t.lines('log')).filter((l) => /PASS|FAIL/.test(l));
    assert.deepEqual(results.filter((l) => l.includes('FAIL')), []);
    assert.equal(results.length, 14);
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
    await fs.writeFile(t.file('Asset Test', 'scripts/spinner.js'), "import { Script, scene } from 'spritez';\nexport default class S extends Script { start() { const r = scene.find('Robot'); this.after(2, () => console.log('robot', r.position.y.toFixed(1), r.animations.join(), r.node.userData.animation.current?.isRunning())); } }\n");
    await wait(700);
    await t.shot('scene');
    await t.play();
    // The box model's feet are at its origin, so resting on the floor means y is 0.
    await until('the robot to land', async () => (await t.lines('log')).some((l) => /robot -?0\.0 Hop true/.test(l)));
    await t.shot('running');
    assert.deepEqual(await t.lines('error'), []);
    assert.deepEqual(await t.lines('warn'), []);
  },

  async 'see realistic light and effects'(t) {
    const { page } = t;
    await t.create('blank', 'Light Test');
    const dir = path.join(t.games, 'Light Test'), svg = (inside) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">${inside}</svg>`;
    await fs.writeFile(path.join(dir, 'assets/robot.glb'), sampleModel());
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
    ] }));
    await page.waitForSelector('.row:has-text("Panel")');
    // How much of the picture is red, from 0 to 1.
    const red = async (where) => page.evaluate(async (png) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))])), { width, height } = bitmap;
      const g = new OffscreenCanvas(width, height).getContext('2d');
      g.drawImage(bitmap, 0, 0);
      const { data } = g.getImageData(0, 0, width, height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] > 50 && data[i] > data[i + 1] * 1.8 && data[i] > data[i + 2] * 1.8) n++;
      return n / (width * height);
    }, (await page.locator(where).screenshot()).toString('base64'));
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
    const share = await red('.game');
    if (process.env.VERBOSE) console.log('red in the game', share);
    assert.ok(share > 0.15, `the floor should be lit by the red panel, but only ${(share * 100).toFixed(1)}% of the game is red`);
    const results = (await t.lines('log')).filter((l) => /PASS|FAIL/.test(l));
    assert.deepEqual(results.filter((l) => l.includes('FAIL')), []);
    assert.equal(results.length, 5);
    assert.equal(await frame.locator('#ui .screen b').textContent(), 'hello');
    assert.ok(await frame.locator('#ui .screen img').evaluate((i) => i.naturalWidth > 0), 'pictures of the project work in ui.html');
    assert.deepEqual(await t.lines('error'), []);
    assert.deepEqual(await t.lines('warn'), []);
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
    await page.click('.dock-actions button:has-text("Claude")');
    await page.waitForSelector('.dock .tab.on:has-text("Claude")');
    // Its first screen in a new folder asks whether to trust it. Seeing that is enough; nothing is sent.
    await until('Claude Code to appear', async () => /claude|trust/i.test(await page.locator('.xterm-rows').textContent()), 25000);
    await wait(1500);
    await t.shot('running');
    assert(!/not recognized|cannot be launched/i.test(await page.locator('.xterm-rows').textContent()));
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

    // Export, then really play it in an ordinary browser straight from disk.
    const made = await page.evaluate(() => window.spritez.game.export({ reveal: false }));
    const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11'] });
    try {
      const web = await browser.newPage();
      const errors = [];
      web.on('pageerror', (e) => errors.push(e.message));
      web.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await web.goto(`file:///${made.file.replaceAll('\\', '/')}`);
      await until('the exported game', async () => /Coins 0 \/ 8/.test(await web.locator('#ui').textContent()), 15000);
      await web.keyboard.down('KeyW');
      await until('a coin in the exported game', async () => /Coins 1 \/ 8/.test(await web.locator('#ui').textContent()));
      await web.screenshot({ path: path.join(shots, 'export.png') });
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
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
