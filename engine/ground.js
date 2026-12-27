// Hilly ground, and water that fills its low places.
// The ground starts as a gentle landscape. "Land" pieces then shape it: hills, flat places, paths, the rim of a valley.
// They are ordinary objects that can be moved, turned and resized, and they work in the order of the list.
import * as THREE from 'three';
import { withDefaults } from './schema.js';

export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-6))); return t * t * (3 - 2 * t); };

/** A number from 0 to 1 that is always the same for the same whole numbers. */
export function dice(x, z, seed = 0) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Soft random hills and dips between -1 and 1. */
export function noise(x, z, seed = 0) {
  const i = Math.floor(x), j = Math.floor(z);
  let u = x - i, v = z - j;
  u = u * u * u * (u * (u * 6 - 15) + 10); v = v * v * v * (v * (v * 6 - 15) + 10);
  const a = dice(i, j, seed), b = dice(i + 1, j, seed), c = dice(i, j + 1, seed), d = dice(i + 1, j + 1, seed);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
const layers = (x, z, seed, n = 3) => { let sum = 0, k = 1, all = 0; for (let i = 0; i < n; i++, k /= 2) { sum += noise(x, z, seed + i * 7) * k; all += k; x = x * 2.03 + 11; z = z * 2.03 - 7; } return sum / all; };

// ---------------------------------------------------------------- the pieces that shape it

const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), turn = new THREE.Euler();

class Piece {
  constructor(object, points, index) {
    Object.assign(this, withDefaults('land', object.data.land), { index });
    object.node.matrixWorld.decompose(p, q, s);
    const yaw = turn.setFromQuaternion(q, 'YXZ').y;
    Object.assign(this, { x: p.x, y: p.y, z: p.z, cos: Math.cos(yaw), sin: Math.sin(yaw), wide: Math.abs(s.x) / 2, long: Math.abs(s.z) / 2 });
    let reach = Math.hypot(this.wide, this.long) + this.edge * 1.5 + 1;
    let [x0, x1, z0, z1] = [p.x - reach, p.x + reach, p.z - reach, p.z + reach];
    if (this.kind === 'path') {
      const curve = points.length > 1 ? new THREE.CatmullRomCurve3(points, false, 'centripetal') : null;
      this.line = curve ? curve.getSpacedPoints(Math.max(2, Math.ceil(curve.getLength() / 0.8))) : points;
      reach = this.width / 2 + this.edge * 1.5 + 1;
      x0 = Math.min(...this.line.map((a) => a.x)) - reach; x1 = Math.max(...this.line.map((a) => a.x)) + reach;
      z0 = Math.min(...this.line.map((a) => a.z)) - reach; z1 = Math.max(...this.line.map((a) => a.z)) + reach;
      // A long path is looked at in stretches, so most of it can be skipped: { from, to, x0, x1, z0, z1 }.
      this.reach = reach;
      this.stretches = [];
      for (let from = 0; from + 1 < this.line.length; from += 8) {
        const to = Math.min(from + 8, this.line.length - 1), part = this.line.slice(from, to + 1), xs = part.map((a) => a.x), zs = part.map((a) => a.z);
        this.stretches.push({ from, to, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
      }
    }
    if (this.kind === 'valley') { x0 = z0 = -Infinity; x1 = z1 = Infinity; }
    Object.assign(this, { x0, x1, z0, z1, level: p.y, pulls: this.follow === 'points' });
  }

  /** How many metres outside its outline is this spot? Less than 0 is inside. */
  away(x, z) {
    if (this.kind === 'path') {
      let best = this.reach ** 2;   // farther away it changes nothing
      const { line } = this;
      for (const part of this.stretches) {
        const px = Math.max(part.x0 - x, 0, x - part.x1), pz = Math.max(part.z0 - z, 0, z - part.z1);
        if (px * px + pz * pz >= best) continue;
        for (let i = part.from; i < part.to; i++) {
          const a = line[i], b = line[i + 1], dx = b.x - a.x, dz = b.z - a.z;
          const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
          const d = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2;
          if (d < best) { best = d; this.level = a.y + (b.y - a.y) * t; }
        }
      }
      return Math.sqrt(best) - this.width / 2;
    }
    const u = Math.abs((x - this.x) * this.cos - (z - this.z) * this.sin), v = Math.abs((x - this.x) * this.sin + (z - this.z) * this.cos);
    if (this.round) { const k = Math.hypot(u / this.wide, v / this.long); return (k - 1) * (k > 1e-6 ? Math.hypot(u, v) / k : Math.min(this.wide, this.long)); }
    const corner = Math.min(this.wide, this.long) * 0.35, a = u - this.wide + corner, b = v - this.long + corner;
    return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - corner;
  }
}

/** The points of a path are the objects inside it, in order. */
const pointsOf = (object) => object.node.children.filter((c) => c.userData.id).map((c) => c.getWorldPosition(new THREE.Vector3()));

// ---------------------------------------------------------------- the ground

export class Ground {
  /** `pieces` are the objects with a "land" part. All of them know { node, data }. */
  constructor(object, pieces) {
    this.object = object;
    this.look = withDefaults('ground', object.data.ground);
    object.node.matrixWorld.decompose(p, q, s);
    const { detail } = this.look;
    this.at = p.clone();
    this.size = new THREE.Vector3(Math.max(1, Math.abs(s.x)), Math.abs(s.y) || 1, Math.max(1, Math.abs(s.z)));
    // One more than needed, so that round numbers such as 12, 0, -3 are not exactly on a corner point: a ray that hits just that point can slip through.
    this.nx = Math.min(401, Math.max(2, Math.round(this.size.x / detail) + 1));
    this.nz = Math.min(401, Math.max(2, Math.round(this.size.z / detail) + 1));
    this.x0 = p.x - this.size.x / 2; this.z0 = p.z - this.size.z / 2;
    this.dx = this.size.x / this.nx; this.dz = this.size.z / this.nz;
    this.pieces = pieces.map((o, i) => new Piece(o, o.data.land.kind === 'path' ? pointsOf(o) : [], i)).filter((k) => k.kind !== 'path' || k.line.length > 1);
    this.shape();
  }

  /** Height and paint at a spot, straight from the pieces. `paint` gets the three paints, and as the fourth how much it is kept clear. */
  work(x, z, paint = null) {
    const { bumps, bumpSize, seed } = this.look;
    let y = this.at.y + bumps * layers(x / bumpSize, z / bumpSize, seed);
    for (const k of this.pieces) {
      if (x < k.x0 || x > k.x1 || z < k.z0 || z > k.z1) continue;
      const ragged = Math.min(k.edge * 0.35, 1.6);
      let out = k.away(x, z);
      const level = k.level;
      out += noise(x / 4.3, z / 4.3, seed + 50 + k.index) * ragged * (k.kind === 'flat' ? smooth(0, k.edge, out) : 1);   // nature has no straight lines
      const inside = k.kind === 'hill' ? smooth(0, -k.edge, out) : k.kind === 'valley' ? smooth(0, k.edge, out) : smooth(k.edge, 0, out);
      if (k.kind === 'hill' || k.kind === 'valley') y += k.height * inside + (k.crags ? k.crags * inside * (1.2 * Math.abs(layers(x / 7, z / 7, seed + 90, 3)) - 0.25) * 2 : 0);
      else if (k.kind === 'flat') y += (k.y - y) * inside;
      else if (k.kind === 'path') y += k.pulls ? (level + k.height - y) * inside : k.height * inside;
      if (paint && (k.paint > 0 || k.clear)) {
        const soft = Math.min(k.edge, 1.4) + 0.1, covers = k.kind === 'valley' ? smooth(0, k.edge * 0.5, out) : smooth(soft, -soft * 0.6, out);
        if (k.paint > 0) for (let i = 0; i < 3; i++) paint[i] = i === k.paint - 1 ? Math.max(paint[i], covers) : paint[i] * (1 - covers);
        if (k.clear) paint[3] = Math.max(paint[3], covers);
      }
    }
    return y;
  }

  shape() {
    const { nx, nz, dx, dz, x0, z0 } = this;
    this.heights = new Float32Array((nx + 1) * (nz + 1));   // z runs fastest, as the physics engine wants it
    for (let i = 0, n = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) this.heights[n++] = this.work(x0 + i * dx, z0 + j * dz) - this.at.y;
    // Which picture shows where: a small map with the three paints, and slow changes of tone.
    const w = Math.min(512, Math.ceil(this.size.x / 0.5)), h = Math.min(512, Math.ceil(this.size.z / 0.5)), data = new Uint8Array(w * h * 4), clear = this.clear = new Uint8Array(w * h), paint = [0, 0, 0, 0];
    for (let j = 0, n = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) / w * this.size.x, z = z0 + (j + 0.5) / h * this.size.z;
      paint.fill(0);
      this.work(x, z, paint);
      for (let c = 0; c < 3; c++) data[n++] = paint[c] * 255;
      clear[j * w + i] = paint[3] * 255;
      data[n++] = 127.5 + 127.5 * this.tone(x, z);
    }
    this.paint = { data, w, h };
  }

  /** Slow changes of color over the land, from -1 to 1. Grass uses it too, so it matches. */
  tone(x, z) { return Math.max(-1, Math.min(1, layers(x / 13, z / 13, this.look.seed + 31, 3) * 1.5)); }

  has(x, z) { return x >= this.x0 && z >= this.z0 && x <= this.x0 + this.size.x && z <= this.z0 + this.size.z; }

  /** The height of the ground at a spot, exactly as it is drawn. */
  heightAt(x, z) {
    const { nx, nz, heights: H } = this;
    const u = Math.min(nx - 1e-4, Math.max(0, (x - this.x0) / this.dx)), v = Math.min(nz - 1e-4, Math.max(0, (z - this.z0) / this.dz));
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, n = i * (nz + 1) + j;
    const h00 = H[n], h01 = H[n + 1], h10 = H[n + nz + 1], h11 = H[n + nz + 2];
    return this.at.y + (a + b < 1 ? h00 + (h10 - h00) * a + (h01 - h00) * b : h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b));   // two triangles, cut the same way as in the physics engine
  }

  /** How steep it is there: 0 is flat, 1 is straight up. */
  steepAt(x, z) {
    const e = 0.6, a = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e), b = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return 1 - 1 / Math.hypot(1, a, b);
  }

  /** How much of a paint (1, 2 or 3) covers this spot, or of any paint without a number. */
  paintAt(x, z, which = 0) {
    const { data } = this.paint, n = this.dot(x, z) * 4;
    return (which ? data[n + which - 1] : Math.max(data[n], data[n + 1], data[n + 2])) / 255;
  }

  /** How much this spot has to stay free of plants, from 0 to 1. */
  clearAt(x, z) { return this.clear[this.dot(x, z)] / 255; }

  dot(x, z) {
    const { w, h } = this.paint;
    return Math.min(h - 1, Math.max(0, Math.floor((z - this.z0) / this.size.z * h))) * w + Math.min(w - 1, Math.max(0, Math.floor((x - this.x0) / this.size.x * w)));
  }

  /** The visible ground, as big as the object it hangs under. */
  mesh(material) {
    const { nx, nz, dx, dz, size, heights: H } = this, count = H.length, position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
    for (let i = 0, n = 0; i <= nx; i++) for (let j = 0; j <= nz; j++, n++) {
      position[n * 3] = i / nx - 0.5; position[n * 3 + 1] = H[n] / size.y; position[n * 3 + 2] = j / nz - 0.5;
      const l = H[i ? n - nz - 1 : n], r = H[i < nx ? n + nz + 1 : n], b = H[j ? n - 1 : n], f = H[j < nz ? n + 1 : n];
      const x = (l - r) / (dx * (i && i < nx ? 2 : 1)), z = (b - f) / (dz * (j && j < nz ? 2 : 1)), k = 1 / Math.hypot(x, 1, z);
      normal[n * 3] = x * k * size.x; normal[n * 3 + 1] = k * size.y; normal[n * 3 + 2] = z * k * size.z;   // undone by the size of the object
    }
    const index = new Uint32Array(nx * nz * 6);
    for (let i = 0, n = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const a = i * (nz + 1) + j, b = a + nz + 1; index.set([a, a + 1, b, b, a + 1, b + 1], n); n += 6; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.ownGeometry = true;
    return mesh;
  }

  /** Big triangles for working out how light bounces, only inside this box. Each is three points. */
  *coarse(box, step = 2) {
    const x0 = Math.max(this.x0, box.min.x), x1 = Math.min(this.x0 + this.size.x, box.max.x), z0 = Math.max(this.z0, box.min.z), z1 = Math.min(this.z0 + this.size.z, box.max.z);
    const nx = Math.ceil((x1 - x0) / step), nz = Math.ceil((z1 - z0) / step), at = (i, j) => { const x = x0 + (x1 - x0) * i / nx, z = z0 + (z1 - z0) * j / nz; return new THREE.Vector3(x, this.heightAt(x, z), z); };
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1); yield [a, c, b]; yield [a, d, c]; }
  }
}

// ---------------------------------------------------------------- what the ground looks like

/** Puts pictures of the same size on top of each other in one texture. `draw(i)` gives the numbers of picture i, or null. */
function stack(count, size, draw, colors) {
  const data = new Uint8Array(size * size * 4 * count);
  for (let i = 0; i < count; i++) { const one = draw(i); if (one) data.set(one, size * size * 4 * i); }
  const t = new THREE.DataArrayTexture(data, size, size, count);
  t.colorSpace = colors ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const canvas = () => { const c = document.createElement('canvas'); return c.getContext('2d', { willReadFrequently: true }); };
function pixels(texture, size, g) {
  if (!texture?.image?.width) return null;
  g.canvas.width = g.canvas.height = size;
  g.drawImage(texture.image, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}

const PICTURES = [['texture', 'tile'], ['steepTexture', 'steepTile'], ['paint1', 'paintTile1'], ['paint2', 'paintTile2'], ['paint3', 'paintTile3']];

/** The files a ground needs, so they can be loaded first. */
export function groundPictures(look, assets) {
  return PICTURES.map(([name]) => look[name] && { main: assets.texture(look[name]), ...assets.companions(look[name]) });
}

const SOIL_VERTEX = 'varying vec3 vSpot; varying vec3 vUp;';
const SOIL = `
  uniform highp sampler2DArray soilColor, soilShape; uniform sampler2D soilPaint; uniform vec4 soilPlace; uniform float soilTile[5], soilHas[5], soilSteep, soilWet;
  varying vec3 vSpot; varying vec3 vUp;
  vec3 soilRgb, soilBend; float soilRough, soilShade, ownShade;
  vec3 sDx, sDy;
  vec4 soilAt(highp sampler2DArray map, float n, vec2 uv, vec2 dx, vec2 dy) { return textureGrad(map, vec3(uv, n), dx, dy); }

  void readSoil() {
    vec3 n = normalize(vUp); sDx = dFdx(vSpot); sDy = dFdy(vSpot);
    vec4 paint = texture2D(soilPaint, (vSpot.xz - soilPlace.xy) * soilPlace.zw);
    float away = length(vViewPosition), blur = smoothstep(6.0, 34.0, away) * 0.6;
    float steep = soilHas[1] * smoothstep(soilSteep - 0.05, soilSteep + 0.09, 1.0 - n.y + (paint.a - 0.5) * 0.10);
    float w[5]; w[1] = steep;
    float rest = 1.0 - steep;
    for (int i = 0; i < 3; i++) w[i + 2] = paint[i] * soilHas[i + 2] * (1.0 - steep * 0.85);
    w[0] = max(0.0, rest - max(w[2], max(w[3], w[4])));
    vec4 c[5]; vec4 s[5]; vec3 bend[5]; float high[5], most = 0.0;
    for (int i = 0; i < 5; i++) {
      c[i] = s[i] = vec4(0.0); bend[i] = vec3(0.0); high[i] = 0.0;
      if (w[i] < 0.004) continue;
      float k = 1.0 / soilTile[i], f = float(i);
      if (i == 1) {   // on steep sides the picture comes from the sides, so it is never stretched
        vec3 b = pow(abs(n), vec3(4.0)); b /= b.x + b.y + b.z;
        vec2 u; vec4 t;
        if (b.x > 0.02) { u = vec2(vSpot.z, -vSpot.y) * k; vec2 dx = vec2(sDx.z, -sDx.y) * k, dy = vec2(sDy.z, -sDy.y) * k; c[1] += b.x * mix(soilAt(soilColor, f, u, dx, dy), soilAt(soilColor, f, u * 0.31 + 0.3, dx * 0.31, dy * 0.31), 0.35 + blur * 0.5); t = soilAt(soilShape, f, u, dx, dy); s[1] += b.x * t; t.xy = t.xy * 2.0 - 1.0; bend[1] += b.x * vec3(0.0, t.y, t.x); }
        if (b.z > 0.02) { u = vec2(vSpot.x, -vSpot.y) * k; vec2 dx = vec2(sDx.x, -sDx.y) * k, dy = vec2(sDy.x, -sDy.y) * k; c[1] += b.z * mix(soilAt(soilColor, f, u, dx, dy), soilAt(soilColor, f, u * 0.31 + 0.3, dx * 0.31, dy * 0.31), 0.35 + blur * 0.5); t = soilAt(soilShape, f, u, dx, dy); s[1] += b.z * t; t.xy = t.xy * 2.0 - 1.0; bend[1] += b.z * vec3(t.x, t.y, 0.0); }
        if (b.y > 0.02) { u = vSpot.xz * k; vec2 dx = sDx.xz * k, dy = sDy.xz * k; c[1] += b.y * soilAt(soilColor, f, u, dx, dy); t = soilAt(soilShape, f, u, dx, dy); s[1] += b.y * t; t.xy = t.xy * 2.0 - 1.0; bend[1] += b.y * vec3(t.x, 0.0, -t.y); }
      } else {
        vec2 u = vSpot.xz * k, dx = sDx.xz * k, dy = sDy.xz * k;
        c[i] = soilAt(soilColor, f, u, dx, dy);
        // From far away you would see the picture repeat. A second, bigger copy hides that.
        if (blur > 0.01) c[i] = mix(c[i], soilAt(soilColor, f, u * 0.27 + 0.4, dx * 0.27, dy * 0.27), blur);
        s[i] = soilAt(soilShape, f, u, dx, dy);
        vec2 t = s[i].xy * 2.0 - 1.0; bend[i] = vec3(t.x, 0.0, -t.y);
      }
      high[i] = c[i].a * 0.55 + w[i];
      most = max(most, high[i]);
    }
    // Where two pictures meet, the high parts of one stick out of the other: pebbles through moss.
    float total = 0.0; vec4 color = vec4(0.0); vec2 rest2 = vec2(0.0); soilBend = vec3(0.0);
    for (int i = 0; i < 5; i++) { if (w[i] < 0.004) continue; float b = max(high[i] - most + 0.22, 0.0); total += b; color += c[i] * b; rest2 += s[i].zw * b; soilBend += bend[i] * b; }
    total = max(total, 1e-4); color /= total; rest2 /= total; soilBend /= total;
    color.rgb *= mix(vec3(0.78, 0.82, 0.77), vec3(1.15, 1.10, 1.0), paint.a);
    float wet = smoothstep(soilWet + 0.30, soilWet + 0.02, vSpot.y + (color.a - 0.5) * 0.18);
    soilRgb = color.rgb * mix(1.0, 0.45, wet);
    soilRough = mix(max(rest2.x, 0.3), 0.28, wet * 0.8);
    soilShade = rest2.y;
  }`;

let lastStacks = null;
/** The pictures on top of each other. Making them takes half a second, so the last ones are kept for the next time. */
function stacks(look, pictures) {
  const key = JSON.stringify([look.color, ...PICTURES.map(([name], i) => [look[name], ...Object.values(pictures[i] || {}).map((t) => t?.image?.width ?? 0)])]);
  if (lastStacks?.key === key) return lastStacks;
  lastStacks?.colors.dispose(); lastStacks?.shapes.dispose();
  const size = 1024, g = canvas();
  const colors = stack(PICTURES.length, size, (i) => {
    const out = new Uint8Array(size * size * 4), set = pictures[i];
    const c = set && pixels(set.main, size, g);
    if (c) out.set(c); else { const flat = new THREE.Color(look.color); for (let n = 0; n < out.length; n += 4) { out[n] = flat.r ** (1 / 2.2) * 255; out[n + 1] = flat.g ** (1 / 2.2) * 255; out[n + 2] = flat.b ** (1 / 2.2) * 255; } }
    const h = set && pixels(set.height, size, g);
    for (let n = 0; n < out.length; n += 4) out[n + 3] = h ? h[n] : c ? (c[n] + c[n + 1] + c[n + 2]) / 3 : 128;
    return out;
  }, true);
  const shapes = stack(PICTURES.length, size, (i) => {
    const out = new Uint8Array(size * size * 4).fill(128), set = pictures[i] || {};
    const bumps = pixels(set.normal, size, g), orm = pixels(set.orm, size, g), rough = orm ? null : pixels(set.rough, size, g), ao = orm ? null : pixels(set.ao, size, g);
    for (let n = 0; n < out.length; n += 4) {
      if (bumps) { out[n] = bumps[n]; out[n + 1] = bumps[n + 1]; }
      out[n + 2] = orm ? orm[n + 1] : rough ? rough[n] : 235;
      out[n + 3] = orm ? orm[n] : ao ? ao[n] : 255;
    }
    return out;
  }, false);
  return lastStacks = { key, colors, shapes };
}

/** Makes the material of the ground. `level` is the height of the water, if there is any. */
export function groundMaterial(ground, pictures, level) {
  const { look } = ground, { colors, shapes } = stacks(look, pictures);
  const map = new THREE.DataTexture(ground.paint.data, ground.paint.w, ground.paint.h);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const own = {
    soilColor: { value: colors }, soilShape: { value: shapes }, soilPaint: { value: map }, soilPlace: { value: new THREE.Vector4(ground.x0, ground.z0, 1 / ground.size.x, 1 / ground.size.z) },
    soilTile: { value: PICTURES.map(([, tile]) => Math.max(0.1, look[tile])) }, soilHas: { value: pictures.map((k, i) => (k || !i ? 1 : 0)) },
    soilSteep: { value: 1 - Math.cos(look.steepFrom * Math.PI / 180) }, soilWet: { value: level },
  };
  const material = new THREE.MeshStandardMaterial({ roughness: 1 });
  material.userData.uniforms = own;
  material.userData.prepare = { name: 'ground', run(shader) {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader.replace('void main() {', `${SOIL_VERTEX}\nvoid main() {`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vSpot = (modelMatrix * vec4(transformed, 1.0)).xyz; vUp = transpose(inverse(mat3(modelMatrix))) * objectNormal;`);
    shader.fragmentShader = `#define OWN_SHADE\n${shader.fragmentShader}`.replace('void main() {', `${SOIL}\nvoid main() {`)
      .replace('#include <map_fragment>', 'readSoil(); diffuseColor.rgb *= soilRgb; ownShade = soilShade;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = soilRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(normalize(normalize(vUp) + soilBend * 0.9), 0.0)).xyz);');
  } };
  material.addEventListener('dispose', () => map.dispose());
  return material;
}

// ---------------------------------------------------------------- water

let ripples = null;
/** Small waves that fit together at the edges, as bumps. */
function rippleTexture() {
  if (ripples) return ripples;
  const n = 256, h = new Float32Array(n * n), r = (i) => dice(i, 5, 77);
  for (let w = 0; w < 46; w++) {   // many waves in all directions, each fits a whole number of times
    const f = 2 + Math.floor(r(w) ** 1.5 * 20), a = r(w + 100) * 6.283, kx = Math.round(Math.cos(a) * f), kz = Math.round(Math.sin(a) * f), k = Math.hypot(kx, kz) || 1, phase = r(w + 200) * 6.283, tall = 1 / k ** 1.25;
    const table = (f2, k2, start) => Float32Array.from({ length: n }, (_, i) => f2(k2 * i / n * 6.2832 + start)), sx = table(Math.sin, kx, phase), cx = table(Math.cos, kx, phase), sy = table(Math.sin, kz, 0), cy = table(Math.cos, kz, 0);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) { const t = 1 - Math.abs(sx[x] * cy[y] + cx[x] * sy[y]); h[i] += tall * t * Math.sqrt(Math.max(t, 0)); }
  }
  const data = new Uint8Array(n * n * 4);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const at = (a, b) => h[((b + n) % n) * n + ((a + n) % n)];
    data[i * 4] = 128 + 127 * Math.max(-1, Math.min(1, (at(x - 1, y) - at(x + 1, y)) * 2.2)); data[i * 4 + 1] = 128 + 127 * Math.max(-1, Math.min(1, (at(x, y - 1) - at(x, y + 1)) * 2.2)); data[i * 4 + 2] = Math.min(255, h[i] * 34); data[i * 4 + 3] = 255;
  }
  ripples = new THREE.DataTexture(data, n, n);
  ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping;
  ripples.minFilter = THREE.LinearMipmapLinearFilter; ripples.magFilter = THREE.LinearFilter;
  ripples.generateMipmaps = true;
  ripples.anisotropy = 8;
  ripples.needsUpdate = true;
  return ripples;
}

export const clock = { value: 0 };   // seconds, for everything that moves by itself: water and wind

const WATER = `
  uniform sampler2D ripples; uniform float clock, waves, clear; uniform vec2 flow; uniform vec3 shallow, deepColor;
  varying vec3 vSpot; varying float vDeep;
  vec3 wBend; float wFoam;
  void readWater() {
    vec2 at = vSpot.xz, go = flow * clock;
    vec3 a = texture2D(ripples, (at - go) * 0.21).rgb, b = texture2D(ripples, (at.yx * vec2(1.0, -1.0) - go * 0.6 + vec2(clock * 0.03, 0.0)) * 0.47).rgb, c = texture2D(ripples, (at + go * 0.2 + vec2(0.0, clock * 0.05)) * 0.06).rgb;
    vec2 n = (a.xy - 0.5) * 0.9 + (b.xy - 0.5) * 0.6 + (c.xy - 0.5) * 0.8;
    float far = 1.0 / (1.0 + length(vViewPosition) * 0.03);
    wBend = vec3(n.x, 0.0, n.y) * waves * far;
    wFoam = smoothstep(0.80, 1.25, (a.z + b.z) * 0.8 + 0.35 * smoothstep(0.10, 0.0, vDeep)) * smoothstep(0.14, 0.02, vDeep) * 0.6;
  }`;

/** A flat sheet of water, left out where the ground is above it. */
export function waterMesh(object, ground) {
  const look = withDefaults('water', object.data.water), node = object.node;
  node.matrixWorld.decompose(p, q, s);
  const nx = Math.min(200, Math.max(1, Math.round(Math.abs(s.x) / 0.8))), nz = Math.min(200, Math.max(1, Math.round(Math.abs(s.z) / 0.8))), at = new THREE.Vector3();
  const position = [], deep = [], index = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    at.set(i / nx - 0.5, 0, j / nz - 0.5);
    position.push(at.x, 0, at.z);
    at.applyMatrix4(node.matrixWorld);
    deep.push(ground?.has(at.x, at.z) ? at.y - ground.heightAt(at.x, at.z) : 3);
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const a = i * (nz + 1) + j, b = a + nz + 1; if (Math.max(deep[a], deep[b], deep[a + 1], deep[b + 1]) > -0.05) index.push(a, b + 1, b, a, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('deep', new THREE.Float32BufferAttribute(deep, 1));
  g.setIndex(index);
  const way = new THREE.Vector3(0, 0, -1).applyQuaternion(q).multiplyScalar(look.flow);
  const own = { ripples: { value: rippleTexture() }, clock, waves: { value: look.waves }, clear: { value: Math.max(0.05, look.clear) }, flow: { value: new THREE.Vector2(way.x, way.z) }, shallow: { value: new THREE.Color(look.shallow) }, deepColor: { value: new THREE.Color(look.color) } };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.07, metalness: 0, transparent: true, depthWrite: false });
  material.userData.prepare = { name: 'water', run(shader) {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'attribute float deep; varying vec3 vSpot; varying float vDeep;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vSpot = (modelMatrix * vec4(transformed, 1.0)).xyz; vDeep = deep;');
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${WATER}\nvoid main() {`)
      .replace('#include <map_fragment>', `readWater();
        float wThick = max(vDeep, 0.0) * (1.0 + 0.7 / max(0.25, normalize(vViewPosition).z)), wDark = 1.0 - exp(-wThick / clear);
        diffuseColor.rgb = mix(mix(shallow, deepColor, wDark), vec3(0.85), wFoam * 0.8);
        diffuseColor.a = max(clamp(0.10 + wDark * 0.88, 0.0, 1.0) * smoothstep(0.0, 0.05, vDeep), wFoam * 0.75 * smoothstep(-0.02, 0.03, vDeep));`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + (viewMatrix * vec4(wBend, 0.0)).xyz);')
      // Seen from the side, water is a mirror, however clear it is.
      .replace('#include <opaque_fragment>', `float wMirror = pow(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 4.0);
        diffuseColor.a = max(diffuseColor.a, wMirror * smoothstep(0.0, 0.08, vDeep));
        outgoingLight = (totalDiffuse * diffuseColor.a + totalSpecular) / max(diffuseColor.a, 0.02);\n#include <opaque_fragment>`);
  } };
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  mesh.userData.ownGeometry = mesh.userData.ownMaterial = true;
  mesh.renderOrder = 1;
  g.computeBoundingBox();
  mesh.userData.half = new THREE.Box3().copy(g.boundingBox).applyMatrix4(node.matrixWorld).getSize(new THREE.Vector3()).multiplyScalar(0.5);
  pools.add(mesh); g.addEventListener('dispose', () => pools.delete(mesh));
  return mesh;
}

const pools = new Set(), middle = new THREE.Vector3(), origin = new THREE.Vector3();   // all the water there is

/** When something see-through is drawn: before the water when it is under it, after the water when it is above it. Water has 1. Who gave a thing a renderOrder has decided it. */
function rank({ object, geometry, renderOrder }) {
  if (renderOrder || !pools.size) return renderOrder;
  middle.copy(object.isSprite ? origin : geometry.boundingSphere?.center ?? origin).applyMatrix4(object.matrixWorld);
  for (const { matrixWorld: { elements: at }, userData: { half } } of pools) if (middle.y < at[13] && Math.abs(middle.x - at[12]) < half.x && Math.abs(middle.z - at[14]) < half.z) return 0;
  return 1.5;
}

/** See-through things are drawn from far to near, as three.js does it. The middle of a lake says nothing about that, so water gets its place by height. */
export const drawOrder = (a, b) => a.groupOrder - b.groupOrder || rank(a) - rank(b) || b.z - a.z || a.id - b.id;
