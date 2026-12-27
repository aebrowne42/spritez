// Trees, bushes, flowers and grass: many copies of the same thing, drawn quickly, moving in the wind.
import * as THREE from 'three';
import { withDefaults } from './schema.js';
import { clock, dice, noise, smooth } from './ground.js';

// ---------------------------------------------------------------- wind

export const breeze = { way: { value: new THREE.Vector3(1, 0, 0.35) }, feet: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -1e4, 0, 0)) } };

// Tall things lean, their feet stand still. "uv1" says how loose a leaf is, and gives every branch its own rhythm.
const WIND_START = `
  uniform float windTime; uniform vec3 windWay; uniform vec4 windFeet[8];
  #ifndef USE_UV1
    attribute vec2 uv1;
  #endif`;
const WIND = `
  { mat4 wm = modelMatrix;
    #ifdef USE_INSTANCING
      wm = modelMatrix * instanceMatrix;
    #endif
    vec3 wr = wm[3].xyz; mat3 wt = mat3(wm); float ws = dot(wt[0], wt[0]), wHigh = max(transformed.y, 0.0) * sqrt(ws), wUp = max(wHigh - WIND_STILL, 0.0);
    float wGust = 0.55 + 0.45 * sin(windTime * 0.9 - dot(wr.xz, vec2(0.13, 0.05)) + sin(windTime * 0.37)), wBeat = uv1.y * 6.283 + wr.x * 1.3 + wr.z * 1.7;
    vec3 wGo = windWay * (wGust + 0.25 * sin(windTime * 2.1 + wr.x)) * WIND_POWER * (wUp * 0.010 + wUp * wUp * 0.0009);
    wGo += vec3(sin(windTime * 2.3 + wBeat), sin(windTime * 3.1 + wBeat * 1.3) * 0.7, cos(windTime * 2.7 + wBeat)) * uv1.x * WIND_POWER * (0.4 + 0.6 * wGust) * WIND_LOOSE;
    #ifdef WIND_FEET
      for (int i = 0; i < 8; i++) {   // someone walks through
        vec3 d = wr - windFeet[i].xyz; float near = 1.0 - clamp(length(d.xz) / windFeet[i].w, 0.0, 1.0);
        if (near > 0.0 && abs(d.y) < 1.5) wGo += vec3(normalize(d.xz + 1e-4), -0.35).xzy * near * min(wHigh, 1.0) * 0.9;
      }
    #endif
    transformed += (wGo * wt) / ws;
  }`;

/** Teaches a material to move in the wind. `low` is for plants that can be walked through. */
function blow(material, power, low) {
  const first = material.userData.prepare;   // it may be special in another way already
  const start = `#define WIND_POWER ${power.toFixed(2)}\n#define WIND_STILL ${low ? '0.0' : '2.5'}\n#define WIND_LOOSE ${low ? '0.022' : '0.035'}\n${low ? '#define WIND_FEET\n' : ''}`;
  const move = (shader) => {
    Object.assign(shader.uniforms, { windTime: clock, windWay: breeze.way, windFeet: breeze.feet });
    shader.vertexShader = start + shader.vertexShader.replace('void main() {', `${WIND_START}\nvoid main() {`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND}`);
  };
  material.userData.prepare = { name: `${first?.name ?? ''} wind ${power.toFixed(2)} ${low}`, move, run(shader) { first?.run(shader); move(shader); } };
  return material;
}

const windLooks = new WeakMap(), windShadows = new WeakMap();
function windy(material, power, low) {
  if (!(power > 0)) return material;
  if (!windLooks.has(material)) windLooks.set(material, new Map());
  const known = windLooks.get(material), key = `${power} ${low}`;
  if (!known.has(key)) {
    const own = material.clone();
    own.userData = { ...material.userData };
    known.set(key, blow(own, power, low));
  }
  return known.get(key);
}
/** Shadows of copies that do not move. With their own material, three.js does not have to set up the one of plain things again and again. */
const COPIES_SHADOW = new THREE.MeshDepthMaterial();
/** Its shadow has to move along. */
function shadowOf(material) {
  if (!material.userData.prepare?.move) return undefined;
  if (!windShadows.has(material)) {
    const m = new THREE.MeshDepthMaterial(), { move, name } = material.userData.prepare;
    // A shadow picture is coarse, so many needles fall in one dot. A higher limit leaves holes for the sun to shine through.
    m.onBeforeCompile = (shader) => { move(shader); shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', '#ifdef USE_ALPHATEST\n if (diffuseColor.a < 0.62) discard;\n#endif'); };
    m.customProgramCacheKey = () => name;
    windShadows.set(material, m);
  }
  return windShadows.get(material);
}

/** The same for a single mesh, with its shadow. */
export function inWind(mesh, power) {
  mesh.geometry.computeBoundingBox();
  const low = mesh.geometry.boundingBox.max.y < 2.2;
  mesh.material = windy(mesh.material, power, low);
  mesh.customDepthMaterial = shadowOf(mesh.material);
  mesh.userData.noShade = isLeafy(mesh.material);
}

// ---------------------------------------------------------------- the parts of a model file

/** Helpers inside a part: "Far" is what you see from far away, "Solid" is for physics, "Shade" for working out the light, "Lightbox" gives light. */
export const helperOf = (name) => /^(far|solid|shade|lightbox)(?![a-z])/i.exec(name)?.[1].toLowerCase() ?? null;

/** The numbers of an attribute, also of one that keeps them small as whole numbers. */
const LARGEST = new Map([[Int8Array, 127], [Uint8Array, 255], [Uint8ClampedArray, 255], [Int16Array, 32767], [Uint16Array, 65535], [Int32Array, 2147483647], [Uint32Array, 4294967295]]);
export function plainNumbers(a) {
  const { count, itemSize } = a, from = a.isInterleavedBufferAttribute ? a.data.array : a.array, step = a.isInterleavedBufferAttribute ? a.data.stride : itemSize, first = a.offset ?? 0;
  const out = new Float32Array(count * itemSize), most = a.normalized ? LARGEST.get(from.constructor) : 0;
  for (let i = 0, n = 0; i < count; i++) for (let k = 0, at = i * step + first; k < itemSize; k++) out[n++] = most ? Math.max(from[at + k] / most, -1) : from[at + k];
  return out;
}

/** A copy of a shape in another place. Small files keep their points as whole numbers, which leave no room to move: those become ordinary numbers first. */
function moved(geometry, place) {
  const copy = geometry.clone();
  for (const name of ['position', 'normal', 'tangent']) {
    const a = copy.attributes[name];
    if (!a || (!a.normalized && !a.isInterleavedBufferAttribute)) continue;
    copy.setAttribute(name, new THREE.BufferAttribute(plainNumbers(a), a.itemSize));
  }
  return copy.applyMatrix4(place);
}

/** Meshes of a part, sorted: { near, far, solid, shade }, each with its geometry in the space of the part. */
export function sortMeshes(part) {
  const out = { near: [], far: [], solid: [], shade: [], lightbox: [] };
  part.updateWorldMatrix(true, true);
  // Only where the part lies in the file does not count. Its own size and turn do, also for files that keep them on the part itself to be small.
  const back = (part.parent ? part.parent.matrixWorld.clone() : new THREE.Matrix4()).multiply(new THREE.Matrix4().makeTranslation(part.position)).invert(), m = new THREE.Matrix4(), same = new THREE.Matrix4();
  const visit = (o, kind) => {
    kind = helperOf(o.name) ?? kind;
    if (o.isMesh && !o.isSkinnedMesh) {
      m.multiplyMatrices(back, o.matrixWorld);
      const straight = m.elements.every((v, i) => Math.abs(v - same.elements[i]) < 1e-5);
      out[kind].push({ geometry: straight ? o.geometry : moved(o.geometry, m), material: o.material });
    }
    for (const c of o.children) visit(c, kind);
  };
  visit(part, 'near');
  return out;
}

export const isLeafy = (material) => material.alphaTest > 0 && material.side === THREE.DoubleSide;

// ---------------------------------------------------------------- many copies of one model

const eye = new THREE.Vector3(), ball = new THREE.Sphere();

export class Crowd {
  /** `shape` comes from sortMeshes, `places` is a list of matrices in the world. */
  constructor(root, shape, places, { see = 0, simple = 30, castShadow = true, receiveShadow = true, wind = 0, low = false } = {}) {
    Object.assign(this, { see, simple, castShadow, count: places.length, root });
    this.places = new Float32Array(places.length * 16);
    this.balls = new Float32Array(places.length * 4);
    const size = new THREE.Box3();
    for (const { geometry } of shape.near) { geometry.computeBoundingBox(); size.union(geometry.boundingBox); }
    const middle = size.getBoundingSphere(new THREE.Sphere());
    places.forEach((m, i) => {
      m.toArray(this.places, i * 16);
      ball.copy(middle).applyMatrix4(m);
      this.balls.set([ball.center.x, ball.center.y, ball.center.z, ball.radius], i * 4);
    });
    this.levels = [shape.near, shape.far].filter((list) => list.length).map((list) => {
      const own = new THREE.InstancedBufferAttribute(new Float32Array(places.length * 16), 16).setUsage(THREE.DynamicDrawUsage);
      const level = { own, seen: 0, all: 0, front: [], back: [] };
      level.meshes = list.map(({ geometry, material }) => {
        const look = windy(material, wind, low), mesh = new THREE.InstancedMesh(geometry, look, 1);
        mesh.instanceMatrix = own;
        mesh.frustumCulled = mesh.matrixAutoUpdate = false;
        mesh.castShadow = castShadow && material.userData.glowAt !== 'day'; mesh.receiveShadow = receiveShadow;   // the view behind a window lets the sun in
        mesh.customDepthMaterial = shadowOf(look) ?? (look.alphaTest ? undefined : COPIES_SHADOW);
        mesh.userData.noShade = isLeafy(material);
        mesh.userData.crowd = true;
        mesh.raycast = () => {};
        // Some are only drawn for their shadow, because they stand behind you.
        mesh.onBeforeRender = () => { mesh.count = level.seen; };
        mesh.onBeforeShadow = () => { mesh.count = level.all; };
        root.add(mesh);
        return mesh;
      });
      return level;
    });
  }

  update(camera, view, near = 1) {
    eye.setFromMatrixPosition(camera.matrixWorld);
    const { balls: b, levels, see } = this, simple = this.simple * near, far = see * near;
    for (const l of levels) { l.front.length = 0; l.back.length = 0; }
    for (let i = 0, n = 0; i < this.count; i++, n += 4) {
      const x = b[n] - eye.x, y = b[n + 1] - eye.y, z = b[n + 2] - eye.z, away = Math.sqrt(x * x + y * y + z * z) - b[n + 3] * 0.5;
      if (see && away > far) continue;
      const level = levels.length > 1 && away > simple ? levels[1] : levels[0];
      ball.center.set(b[n], b[n + 1], b[n + 2]); ball.radius = b[n + 3];
      if (view.intersectsSphere(ball)) level.front.push(i); else if (this.castShadow && away < 48) level.back.push(i);
    }
    for (const l of levels) {
      const out = l.own.array;
      let n = 0;
      for (const list of [l.front, l.back]) for (const i of list) { const from = i * 16; for (let k = 0; k < 16; k++) out[n++] = this.places[from + k]; }
      l.seen = l.front.length; l.all = l.seen + l.back.length;
      l.own.clearUpdateRanges();
      l.own.addUpdateRange(0, n);
      l.own.needsUpdate = n > 0;
      for (const m of l.meshes) { m.visible = l.all > 0; m.count = l.all; }
    }
  }

  /** Everything at once, for a shadow picture of the whole level. */
  showAll() {
    const l = this.levels[0];
    for (const other of this.levels) for (const m of other.meshes) m.visible = other === l;
    l.own.array.set(this.places);
    l.seen = l.all = this.count;
    l.own.clearUpdateRanges();
    l.own.needsUpdate = true;
    for (const m of l.meshes) m.count = this.count;
  }

  close() { for (const l of this.levels) for (const m of l.meshes) { m.removeFromParent(); m.dispose(); } }
}

// ---------------------------------------------------------------- grass

const CELL = 8;   // metres: grass is kept in squares, so squares behind you or far away cost nothing

/** A tuft of bent blades. With `rich`, each blade has more bends. */
function tuft(blades, rich, wide, seed) {
  const position = [], normal = [], color = [], loose = [], index = [];
  for (let i = 0; i < blades; i++) {
    const r = (k) => dice(i, k, seed), a = i * 2.4 + r(1), out = 0.02 + 0.30 * Math.sqrt(r(2)), turn = r(3) * 6.283, lean = 0.15 + 0.55 * r(4) ** 1.5, tall = 0.42 + 0.58 * r(5), w = wide * (0.75 + 0.5 * r(6));
    const x = Math.cos(a) * out, z = Math.sin(a) * out, lx = Math.cos(turn), lz = Math.sin(turn), steps = rich ? 3 : 1, first = position.length / 3, tone = 0.86 + 0.28 * r(7), dry = r(8) > 0.9 ? 1 : 0;
    for (let k = 0; k <= steps; k++) {
      const f = k / steps, h = tall * (f - 0.16 * lean * f * f), bend = lean * f * f * tall, half = w * (1 - f ** 1.6) * (0.75 + 0.6 * f * (1 - f) * 2);
      for (const side of k === steps ? [0] : [-1, 1]) {
        position.push(x + lx * bend - lz * half * side, h, z + lz * bend + lx * half * side);
        const up = 0.8, nx = -lx * (0.35 + lean * f) - lz * side * 0.35, nz = -lz * (0.35 + lean * f) + lx * side * 0.35, k1 = 1 / Math.hypot(nx, up, nz);
        normal.push(nx * k1, up * k1, nz * k1);
        const deep = 0.30 + 0.70 * f ** 0.8;   // dark between the stems
        color.push(tone * deep * (dry ? 1.35 : 1), tone * deep * (dry ? 1.05 : 1), tone * deep * (dry ? 0.7 : 1));
        loose.push(f * f, r(9));
      }
      if (k) { const n = first + (k - 1) * 2; if (k === steps) index.push(n, n + 1, n + 2); else index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(loose, 2));
  g.setIndex(index);
  return g;
}

const GRASS_START = `
  attribute vec4 place; attribute vec4 look; uniform vec2 grassSee; uniform vec3 grassA, grassB, grassDry;
  uniform float windTime; uniform vec3 windWay; uniform vec4 windFeet[8];
  #ifndef USE_UV1
    attribute vec2 uv1;
  #endif
  varying vec3 vGrass; mat2 grassTurn() { float s = sin(place.w), c = cos(place.w); return mat2(c, s, -s, c); }`;
const GRASS_BEND = `
  { float away = distance(place.xyz, cameraPosition), size = look.x * (1.0 - smoothstep(grassSee.x, grassSee.y, away + look.w * 9.0));
    transformed.xz = grassTurn() * transformed.xz; transformed *= vec3(size * 1.1, size * look.y, size * 1.1);
    float gust = 0.5 + 0.5 * sin(windTime * 1.5 - dot(place.xz, vec2(0.42, 0.2)) + 1.6 * sin(windTime * 0.31 + place.z * 0.11)), high = max(transformed.y, 0.0);
    vec3 go = windWay * (0.25 + gust) * high * 0.42 * GRASS_WIND + vec3(sin(windTime * 3.7 + place.x * 5.0 + uv1.y * 6.283), 0.0, cos(windTime * 4.3 + place.z * 5.0 + uv1.y * 6.283)) * high * uv1.x * 0.10 * GRASS_WIND;
    for (int i = 0; i < 8; i++) {   // someone walks through
      vec3 d = place.xyz + transformed - windFeet[i].xyz; float near = 1.0 - clamp(length(d.xz) / windFeet[i].w, 0.0, 1.0);
      if (near > 0.0 && abs(d.y) < 1.6) go += vec3(normalize(d.xz + 1e-4), 0.0).xzy * near * high * 1.6 - vec3(0.0, near * high * 0.75, 0.0);
    }
    go.y -= dot(go.xz, go.xz) / max(high, 0.05) * 0.45;
    transformed += place.xyz + go;
    vGrass = mix(mix(grassA, grassB, clamp(look.z * 0.5 + 0.5, 0.0, 1.0)), grassDry, clamp(look.z * 1.6 - 0.9, 0.0, 0.6)) * (0.90 + 0.25 * look.w);
  }`;

export class Meadow {
  constructor(root, look, spots) {
    Object.assign(this, { root, look, cells: [] });
    const near = tuft(26, true, 0.017, 3), far = tuft(13, false, 0.030, 3);
    this.shapes = [near, far];
    const dry = new THREE.Color(look.color).lerp(new THREE.Color('#b9a45c'), 0.65), see = { value: new THREE.Vector2(look.see * 0.6, look.see) };
    this.reach = see;
    const material = this.material = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.62 });
    material.userData.leaf = true;
    material.userData.prepare = { name: `grass ${look.wind}`, run(shader) {
      Object.assign(shader.uniforms, { windTime: clock, windWay: breeze.way, windFeet: breeze.feet, grassSee: see, grassA: { value: new THREE.Color(look.color) }, grassB: { value: new THREE.Color(look.color2) }, grassDry: { value: dry } });
      shader.vertexShader = `#define GRASS_WIND ${look.wind.toFixed(2)}\n${shader.vertexShader}`.replace('void main() {', `${GRASS_START}\nvoid main() {`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n objectNormal.xz = grassTurn() * objectNormal.xz;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${GRASS_BEND}`);
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying vec3 vGrass;\nvoid main() {').replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vGrass;');
    } };
    const cells = new Map();
    for (const s of spots) { const key = `${Math.floor(s.x / CELL)} ${Math.floor(s.z / CELL)}`; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(s); }
    for (const list of cells.values()) {
      const place = new Float32Array(list.length * 4), own = new Float32Array(list.length * 4), box = new THREE.Box3();
      list.forEach((s, i) => { place.set([s.x, s.y, s.z, s.turn], i * 4); own.set([s.size, s.tall, s.tone, s.luck], i * 4); box.expandByPoint(eye.set(s.x, s.y, s.z)); });
      const a = new THREE.InstancedBufferAttribute(place, 4), b = new THREE.InstancedBufferAttribute(own, 4), cell = { count: list.length, middle: box.getCenter(new THREE.Vector3()) };
      cell.meshes = this.shapes.map((shape) => {
        const g = new THREE.InstancedBufferGeometry();
        for (const k in shape.attributes) g.setAttribute(k, shape.attributes[k]);
        g.setIndex(shape.index); g.setAttribute('place', a); g.setAttribute('look', b);
        g.instanceCount = list.length;
        g.boundingSphere = box.clone().expandByScalar(0.8).getBoundingSphere(new THREE.Sphere());
        const mesh = new THREE.Mesh(g, material);
        mesh.receiveShadow = true;
        mesh.userData.noShade = mesh.userData.crowd = true;
        mesh.raycast = () => {};
        mesh.visible = false;
        root.add(mesh);
        return mesh;
      });
      this.cells.push(cell);
    }
  }

  update(camera, view, near = 1, share = 1) {
    eye.setFromMatrixPosition(camera.matrixWorld);
    const far = this.look.see * near;
    this.reach.value.set(far * 0.6, far);
    for (const c of this.cells) {
      const away = Math.hypot(c.middle.x - eye.x, c.middle.z - eye.z) - CELL * 0.7, seen = away < far, rich = away < 11 * near;
      c.meshes[0].visible = seen && rich; c.meshes[1].visible = seen && !rich;
      // The spots are in random order, so leaving out the last ones makes it thinner everywhere.
      const part = share * (1 - 0.5 * smooth(far * 0.35, far, away));
      for (const m of c.meshes) m.geometry.instanceCount = Math.ceil(c.count * part);
    }
  }

  showAll() { for (const c of this.cells) for (const m of c.meshes) m.visible = false; }
  close() { for (const c of this.cells) for (const m of c.meshes) { m.removeFromParent(); m.geometry.dispose(); } for (const g of this.shapes) g.dispose(); this.material.dispose(); }
}

// ---------------------------------------------------------------- where do they grow?

const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

/**
 * Finds spots for plants inside the area of an object. The same settings always give the same spots, on every computer.
 * `blocked(x, z, y, tall, room)` tells whether something solid stands there, or within `room` metres of it; `level` is the height of the water.
 */
export function findSpots(object, ground, level, blocked) {
  const look = withDefaults('plants', object.data.plants), m = object.node.matrixWorld;
  m.decompose(p, q, s);
  const wide = Math.abs(s.x), long = Math.abs(s.z), step = Math.sqrt(100 / Math.max(0.01, look.amount)), grass = look.kind === 'grass';
  const nx = Math.min(700, Math.ceil(wide / step)), nz = Math.min(700, Math.ceil(long / step)), sx = wide / nx, sz = long / nz, spots = [], at = new THREE.Vector3(), steepest = 1 - Math.cos(look.steepest * Math.PI / 180);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const r = (k) => dice(i * 16 + k, j, look.seed + 200);
    at.set((i + 0.5 + (r(0) - 0.5) * 0.92) * sx - wide / 2, 0, (j + 0.5 + (r(1) - 0.5) * 0.92) * sz - long / 2);
    if (look.round && (at.x / wide) ** 2 + (at.z / long) ** 2 > 0.25) continue;
    at.applyQuaternion(q).add(p);
    if (look.patchy > 0 && noise(at.x / 9, at.z / 9, look.seed + 60) * 0.5 + 0.5 + (r(2) - 0.5) * 0.25 < look.patchy) continue;
    const size = look.size * (1 + (r(3) * 2 - 1) * look.vary);
    let steep = 0, tone = 0;
    if (ground?.has(at.x, at.z)) {
      at.y = ground.heightAt(at.x, at.z);
      steep = ground.steepAt(at.x, at.z);
      if (steep > steepest * (0.85 + 0.3 * r(4)) || at.y < level + 0.04 + 0.12 * r(5)) continue;
      if (ground.clearAt(at.x, at.z) > 0.25 + 0.4 * r(6)) continue;
      if (look.avoid && ground.paintAt(at.x, at.z, look.avoid) > 0.25 + 0.4 * r(6)) continue;
      if (look.only && ground.paintAt(at.x, at.z, look.only) < 0.4 + 0.3 * r(6)) continue;
      tone = ground.tone(at.x, at.z);
    } else at.y = p.y;
    if (blocked(at.x, at.z, at.y, size, look.room)) continue;
    spots.push({ x: at.x, y: at.y, z: at.z, turn: r(7) * 6.2832, size, tall: grass ? look.tall * (0.72 + 0.4 * r(8) + 0.25 * tone) : 1, tone: Math.max(-1, Math.min(1, tone + (r(9) - 0.5) * 0.5)), luck: r(10), pick: r(11), lean: [r(12) - 0.5, r(13) - 0.5] });
  }
  // Mixed up, so that leaving out the last ones thins them evenly.
  if (grass) for (let i = spots.length - 1; i > 0; i--) { const k = Math.floor(dice(i, 3, look.seed) * (i + 1)); [spots[i], spots[k]] = [spots[k], spots[i]]; }
  return spots;
}

/** A spot as a matrix for a model: turned, a little crooked, and sunk in a bit. */
export function matrixAt(spot, straight) {
  const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(spot.lean[0] * straight, 0, spot.lean[1] * straight)), t = new THREE.Quaternion().setFromAxisAngle(up, spot.turn);
  return new THREE.Matrix4().compose(new THREE.Vector3(spot.x, spot.y - 0.03 * spot.size, spot.z), tilt.multiply(t), new THREE.Vector3(spot.size, spot.size, spot.size));
}
