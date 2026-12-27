// Works out how light bounces around a level: sun coming in through a door, a red wall tinting the floor,
// glowing strips lighting up a dark hall. Part of "Realistic light" (see also shading.js and effects.js).
//
// The parts of the level that never move are packed into textures. The graphics card then sends rays through them from a
// grid of points in the air, and stores what light arrives at each point and from where. Materials read that grid.
// The first rough answer is ready when the level opens. After that it gets finer, a little per frame.
import * as THREE from 'three';
import { shared, READ_BOUNCE } from './shading.js';
import { helperOf, isLeafy } from './plants.js';

const ROUNDS = 20, RAYS = 32;       // each round sends this many rays from every point
const FRESH = new Set([0, 1, 2, 4]); // rounds that start over, because the one before now knows about one more bounce
const MOST_POINTS = 1500000;
export const WIDE = 1024;                   // width of the textures that hold the level

// ---------------------------------------------------------------- the level as simple shapes

// Boxes, pillars, balls and ramps are followed exactly. Only models are made of triangles.
const KIND = { triangle: 0, box: 1, cylinder: 2, sphere: 3, ramp: 4, plane: 5 };
const LIKE = { capsule: ['cylinder', 1, 2, 1], cone: ['cylinder', 0.6, 1, 0.6], plane: ['plane', 1, 0.02, 1] };   // close enough for light
export const EACH = 16;   // numbers per thing

/** A lamp as twenty numbers, for the graphics card. */
export function lampNumbers({ light, box, color }) {
  if (light) {
    light.updateWorldMatrix(true, true);
    const p = light.getWorldPosition(new THREE.Vector3()), c = light.color.clone().multiplyScalar(light.intensity);
    const way = light.target ? light.target.getWorldPosition(new THREE.Vector3()).sub(p).normalize() : new THREE.Vector3();
    light.visible = false;   // from now on its light comes from the grid, which walls do stop
    return [p.x, p.y, p.z, 1, 0, 0, 0, light.distance || 60, 0, 0, 0, light.distance || 60, way.x, way.y, way.z, light.angle ? Math.cos(light.angle) : -1, c.r, c.g, c.b, 0];
  }
  const e = box.elements;
  return [e[12], e[13], e[14], 0, e[0] / 2, e[1] / 2, e[2] / 2, reachOf({ box, color }), e[4] / 2, e[5] / 2, e[6] / 2, 0, e[8] / 2, e[9] / 2, e[10] / 2, 0, color.r, color.g, color.b, 0];
}

const averages = new WeakMap();
/** The average color of a picture, as light (not as screen color). */
function averageColor(texture) {
  const image = texture?.image;
  if (!image?.width) return new THREE.Color(1, 1, 1);
  if (!averages.has(image)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    const sum = new THREE.Color(0, 0, 0), one = new THREE.Color();
    try {
      g.drawImage(image, 0, 0, 16, 16);
      const { data } = g.getImageData(0, 0, 16, 16);
      for (let i = 0; i < data.length; i += 4) sum.add(one.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace));
      sum.multiplyScalar(4 / data.length);
    } catch { sum.setRGB(0.5, 0.5, 0.5); }
    averages.set(image, sum);
  }
  return averages.get(image).clone();
}

/** Things with a script, or that fall or walk, can move. Light only bounces off what stays put. */
export function canMove(object) {
  for (let o = object; o; o = o.parent) if (o.data.scripts?.length || (o.data.body && (o.data.body.type ?? 'static') !== 'static') || !o.node.visible) return true;
  return false;
}

/** How far away you still see what a lamp does. */
function reachOf({ light, box, color }) {
  if (light) return light.distance || 60;
  const e = box.elements, [x, y, z] = [0, 1, 2].map((i) => Math.hypot(e[i * 4], e[i * 4 + 1], e[i * 4 + 2]));
  return Math.sqrt(Math.max(color.r, color.g, color.b) * (x * y + y * z + z * x) / 0.02) + Math.max(x, y, z);
}

/** How far apart the points of the grid are in a level of this size. */
export function cellFor({ x, y, z }, finest = 0.45, most = MOST_POINTS) {
  let cell = finest;
  const cells = () => [x, y, z].map((s) => Math.ceil(s / cell));
  while (cells().reduce((a, b) => a * b, 1) > most || Math.max(...cells()) > 400) cell *= 1.03;
  return cell;
}

/**
 * In a landscape the grid ends where the buildings end. A lamp that stands out there by itself takes it along, as far as it shines.
 * Where that would make the grid too coarse for the buildings, it goes without: then it is a normal light, which also shines through walls.
 */
function takeAlong(lamps, bounds, lands, coarsest, most) {
  const free = [], spot = new THREE.Vector3(), size = new THREE.Vector3();
  for (const lamp of lamps) {
    const at = lamp.light ? lamp.light.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3().setFromMatrixPosition(lamp.box), reach = Math.min(reachOf(lamp), lamp.light ? 30 : 16);
    const low = Math.max(...lands.filter((l) => l.has(at.x, at.z)).map((l) => l.heightAt(at.x, at.z)));
    if (!bounds.containsPoint(at) && at.y - low < reach) free.push({ lamp, far: bounds.distanceToPoint(at), box: new THREE.Box3(spot.set(at.x - reach, Math.min(low, at.y) - 0.5, at.z - reach).clone(), new THREE.Vector3(at.x + reach, at.y + Math.min(reach, 5), at.z + reach)) });
  }
  for (const { lamp, box } of free.sort((a, b) => a.far - b.far)) {
    const more = bounds.clone().union(box);
    for (const land of lands) for (const corners of land.coarse(more, 4)) for (const k of corners) more.expandByPoint(spot.set(more.min.x, k.y, more.min.z));   // the hills in there make it higher
    if (cellFor(more.getSize(size), 0.45, most) < coarsest) bounds.union(box); else if (lamp.light) lamps.splice(lamps.indexOf(lamp), 1);
  }
}

/** `shade` are simple stand-ins for the trees of a wood: { geometry, material, places }. Lamps know when they burn: always, or only at night. */
export function collect(objects, shade = [], { coarsest = 0.6, most = MOST_POINTS } = {}) {
  const things = [], mats = [], lamps = [], bounds = new THREE.Box3(), box = new THREE.Box3(), wild = objects.some((o) => o.data.body && o.node.userData.parts.land);
  const low = [], high = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), m4 = new THREE.Matrix4();
  const material = (m, g = null) => {
    const id = mats.push(m.color.clone().multiply(averageColor(m.map))) - 1, painted = g && m.vertexColors && g.attributes.color, own = new Map();
    if (!painted) return () => id;
    return (i) => {   // colors painted on the model itself, rounded, so there are not too many
      const c = new THREE.Color(painted.getX(i), painted.getY(i), painted.getZ(i)), key = [c.r, c.g, c.b].map((k) => Math.round(Math.sqrt(k) * 12)).join();
      if (!own.has(key)) own.set(key, mats.push(c.multiply(mats[id])) - 1);
      return own.get(key);
    };
  };
  const note = (numbers) => { things.push(...numbers); low.push(box.min.x, box.min.y, box.min.z); high.push(box.max.x, box.max.y, box.max.z); };
  // `solid`: it has an inside, so what sees its back is in there.
  const triangle = (id, solid) => { box.setFromPoints([a, b, c]); b.sub(a); c.sub(a); note([a.x, a.y, a.z, 0, b.x, b.y, b.z, 0, c.x, c.y, c.z, 0, KIND.triangle, id, solid ? 1 : 0, 0]); };
  const triangles = (g, place, id, solid) => {
    const p = g.attributes.position, { index } = g, corners = place.determinant() < 0 ? [a, c, b] : [a, b, c];   // a mirrored model is inside out
    for (let i = 0, n = index ? index.count : p.count; i < n; i += 3) { corners.forEach((v, k) => v.fromBufferAttribute(p, index ? index.getX(i + k) : i + k).applyMatrix4(place)); triangle(id(index ? index.getX(i) : i), solid); }
  };
  for (const o of objects) {
    const { mesh, light } = o.node.userData.parts;
    const data = o.data.mesh, { tags } = o.data;
    if (canMove(o)) continue;
    if (light && !light.isDirectionalLight && !light.castShadow) { light.visible = true; lamps.push({ light, when: o.data.light.glowAt }); }
    // In a landscape, places that the game marked with a tag (to start, to walk, to find things) need good light too, even if nothing is built there.
    if (wild && !mesh && !light && tags?.length) { o.node.getWorldPosition(a); bounds.expandByPoint(b.set(a.x - 6, a.y, a.z - 6)).expandByPoint(b.set(a.x + 6, a.y + 1, a.z + 6)); }
    if (!mesh || (data.opacity ?? 1) < 0.6 || ['text', 'sprite', 'torus'].includes(data.shape)) continue;
    let lit = false;
    // Glowing shapes are lamps: they are aimed at directly, which gives much smoother light than hoping a ray finds them.
    if (data.glow > 0 && data.shape !== 'model') { if (data.glowAt !== 'day') lamps.push({ when: data.glowAt, box: mesh.matrixWorld, color: mesh.material.emissive.clone().multiply(averageColor(mesh.material.emissiveMap)).multiplyScalar(mesh.material.emissiveIntensity) }); continue; }
    if (data.castShadow === false) continue;
    if (data.shape === 'model') {
      // Leaves are far too many. A model can have a simple stand-in for them, called Shade. For other models the simple version is enough.
      const parts = [], visit = (part, helper) => {
        helper = helperOf(part.name) ?? helper;
        if (!part.visible && !helper && part !== mesh) return;   // a part that is not shown
        if (part.isMesh && !part.isSkinnedMesh && !part.material.transparent && !isLeafy(part.material) && part.material.userData.glowAt !== 'day') parts.push({ part, helper });
        for (const child of part.children) visit(child, helper);
      };
      visit(mesh, null);
      // A model can bring its own lamps, such as the windows of a house: boxes called Lightbox, as bright as their material glows.
      for (const { part } of parts.filter((p) => p.helper === 'lightbox')) {
        lit = true;
        part.geometry.computeBoundingBox();
        const { min, max } = part.geometry.boundingBox, m = part.material;
        lamps.push({ when: m.userData.glowAt, box: part.matrixWorld.clone().multiply(new THREE.Matrix4().makeTranslation(a.addVectors(min, max).multiplyScalar(0.5))).scale(b.subVectors(max, min)), color: m.emissive.clone().multiply(averageColor(m.emissiveMap)).multiplyScalar(m.emissiveIntensity) });
      }
      const has = (kind) => parts.some((p) => p.helper === kind), use = has('shade') ? ['shade', 'solid'] : has('far') ? ['far'] : [null];
      for (const { part, helper } of parts) if (use.includes(helper)) triangles(part.geometry, part.matrixWorld, material(part.material, part.geometry), helper !== 'shade' && part.material.side === THREE.FrontSide);
      box.setFromObject(mesh);
    } else {
      const [kind, x, y, z] = LIKE[data.shape] ?? [data.shape ?? 'box', 1, 1, 1];
      m4.copy(o.node.matrixWorld).scale(a.set(x, y, z));
      box.min.set(-0.5, -0.5, -0.5); box.max.set(0.5, 0.5, 0.5);
      box.applyMatrix4(m4);
      const e = m4.invert().elements;
      note([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14], KIND[kind] ?? KIND.box, material(mesh.material)(), 0, 0]);
    }
    // Very big or far things (a ground that goes on for ever, a moon) catch light, but do not stretch the grid.
    // The grid of light covers what people build. Rocks all over a landscape, or a thin mast, would only make it coarser. A model with lamps of its own is a house.
    if (o.data.body && box.getSize(a).length() < 260 && (!wild || o.data.mesh.shape !== 'model' || lit) && Math.max(a.x, a.z) > 0.7) bounds.union(box);
  }
  if (wild && !bounds.isEmpty()) takeAlong(lamps, bounds, objects.filter((o) => o.data.body && o.node.userData.parts.land).map((o) => o.node.userData.parts.land), coarsest, most);
  // Hilly ground counts only where there is something to light, or the grid of light would get too coarse.
  // Ground without physics is only there to look at from afar.
  if (!bounds.isEmpty()) for (const { node, data } of objects) {
    const { land, ground } = node.userData.parts;
    if (!land || !data.body) continue;
    const id = mats.push(ground.material.userData.average ?? new THREE.Color(0.10, 0.12, 0.05)) - 1, area = bounds.clone().expandByScalar(10);
    for (const [p, q, r] of land.coarse(area)) {
      a.copy(p); b.copy(q); c.copy(r);
      for (const k of [p, q, r]) if (k.x > bounds.min.x && k.x < bounds.max.x && k.z > bounds.min.z && k.z < bounds.max.z) { bounds.min.y = Math.min(bounds.min.y, k.y); bounds.max.y = Math.max(bounds.max.y, k.y); }
      triangle(id, true);
    }
  }
  for (const { geometry, material: look, places } of shade) { const id = material(look); for (const place of places) triangles(geometry, place, id, false); }
  return { things: new Float32Array(things), low, high, mats, lamps, bounds };
}

/** A short name for a lot of numbers. The same numbers always give the same name. */
function fingerprint(...lists) {
  let a = 1, b = 2;
  for (const list of lists) for (const n of new Uint32Array(new Float32Array([...list, list.length]).buffer)) {
    a = Math.imul(a ^ n, 2654435761); a ^= a >>> 15;
    b = Math.imul(b ^ n, 1597334677); b ^= b >>> 13;
  }
  return `${a >>> 0} ${b >>> 0} `;
}

/** Sorts things into boxes inside boxes, so a ray can skip most of them. Every box knows where to go on when it is missed. */
export function buildTree(low, high) {
  const count = low.length / 3, order = new Uint32Array(count).map((_, i) => i), nodes = [], BINS = 12;
  low = Float64Array.from(low); high = Float64Array.from(high);
  const middles = low.map((v, i) => (v + high[i]) / 2), all = new Float64Array(6), number = new Uint32Array(BINS), bins = new Float64Array(BINS * 6), rest = new Float64Array(BINS), sum = new Float64Array(6);
  const clear = (b, at) => { b[at] = b[at + 1] = b[at + 2] = Infinity; b[at + 3] = b[at + 4] = b[at + 5] = -Infinity; };
  const area = (b) => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return x < 0 ? 0 : x * y + y * z + z * x; };
  /** Makes box b, at place `at` in its list, big enough for a box from another list. */
  const join = (b, at, lo, l, hi, h) => {
    if (lo[l] < b[at]) b[at] = lo[l]; if (lo[l + 1] < b[at + 1]) b[at + 1] = lo[l + 1]; if (lo[l + 2] < b[at + 2]) b[at + 2] = lo[l + 2];
    if (hi[h] > b[at + 3]) b[at + 3] = hi[h]; if (hi[h + 1] > b[at + 4]) b[at + 4] = hi[h + 1]; if (hi[h + 2] > b[at + 5]) b[at + 5] = hi[h + 2];
  };
  const split = (from, to) => {
    const at = nodes.length, n = to - from;
    clear(all, 0);
    for (let i = from; i < to; i++) join(all, 0, low, order[i] * 3, high, order[i] * 3);
    nodes.push(all[0], all[1], all[2], -1, all[3], all[4], all[5], 0);
    let best = Infinity, axis = -1, cut = 0;
    if (n > 2) for (let k = 0; k < 3; k++) {
      let lo = Infinity, hi = -Infinity;
      for (let i = from; i < to; i++) { const m = middles[order[i] * 3 + k]; if (m < lo) lo = m; if (m > hi) hi = m; }
      if (hi - lo < 1e-5) continue;
      number.fill(0);
      for (let i = 0; i < BINS; i++) clear(bins, i * 6);
      for (let i = from; i < to; i++) { const o = order[i] * 3, bin = Math.min(BINS - 1, Math.floor((middles[o + k] - lo) / (hi - lo) * BINS)); number[bin]++; join(bins, bin * 6, low, o, high, o); }
      // What a cut costs: from the right first, then from the left.
      let ln = 0, rn = 0;
      clear(sum, 0);
      for (let c = BINS - 1; c > 0; c--) { if (number[c]) { rn += number[c]; join(sum, 0, bins, c * 6, bins, c * 6 + 3); } rest[c] = rn ? rn * area(sum) : -1; }
      clear(sum, 0);
      for (let c = 1; c < BINS; c++) {
        if (number[c - 1]) { ln += number[c - 1]; join(sum, 0, bins, c * 6 - 6, bins, c * 6 - 3); }
        const cost = ln * area(sum) + rest[c];
        if (ln && rest[c] >= 0 && cost < best) { best = cost; axis = k; cut = lo + (hi - lo) * c / BINS; }
      }
    }
    let half = axis < 0 && n > 7 ? from + 7 : -1;   // more than 7 things in the very same place
    if (axis >= 0) {
      let i = from, j = to - 1;
      while (i <= j) if (middles[order[i] * 3 + axis] < cut) i++; else { const s = order[i]; order[i] = order[j]; order[j] = s; j--; }
      half = i;
    }
    if (half > from && half < to) { split(from, half); split(half, to); } else nodes[at + 3] = from * 8 + n;
    nodes[at + 7] = nodes.length / 8;
  };
  split(0, count);
  return { nodes: new Float32Array(nodes), order };
}

export function table(data) {
  const height = Math.max(1, Math.ceil(data.length / 4 / WIDE)), all = new Float32Array(WIDE * height * 4);
  all.set(data);
  const texture = new THREE.DataTexture(all, WIDE, height, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------- the rays

const GRID = `
  uniform ivec3 grid; uniform int across; uniform vec3 corner; uniform float cell;
  // Point number n of the grid. The height comes last, so the 3D texture has few layers.
  ivec3 pointAt(ivec2 px) { int n = px.x + px.y * across; return ivec3(n % grid.x, n / (grid.x * grid.z), (n / grid.x) % grid.z); }
  ivec2 pixelOf(ivec3 p) { int n = p.x + p.z * grid.x + p.y * grid.x * grid.z; return ivec2(n % across, n / across); }`;

export const RAY_SHADER = `
  precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
  layout(location = 0) out vec4 out0; layout(location = 1) out vec4 out1; layout(location = 2) out vec4 out2; layout(location = 3) out vec4 out3;
  uniform sampler2D nodes, things, mats, lamps;
  uniform int nodeCount, lampCount;
  uniform vec3 toSun, sunColor;
  uniform samplerCube sky; uniform mat3 skyTurn; uniform float skyLight, skyBlur;
  uniform mat3 spin; uniform vec3 dice;
  const float PI = 3.14159265;
  ${GRID}
  ${READ_BOUNCE}

  vec4 get(sampler2D map, int i) { return texelFetch(map, ivec2(i & ${WIDE - 1}, i >> ${Math.log2(WIDE)}), 0); }

  bool behind;   // the last ray met the back of something solid, so it may have started in there
  // Follows a ray. With "any", it stops at the first thing in the way, whatever it is. "inside" means it started in a wall.
  bool follow(vec3 from, vec3 way, float far, bool any, out float dist, out vec3 normal, out int mat, out bool inside) {
    vec3 inv = 1.0 / (way + vec3(lessThan(abs(way), vec3(1e-7))) * 1e-7);
    int i = 0; dist = far; mat = -1; normal = vec3(0.0); inside = behind = false;
    for (int guard = 0; guard < 4000 && i < nodeCount; guard++) {
      vec4 a = get(nodes, i * 2), b = get(nodes, i * 2 + 1);
      vec3 t0 = (a.xyz - from) * inv, t1 = (b.xyz - from) * inv, lo = min(t0, t1), hi = max(t0, t1);
      if (max(max(lo.x, lo.y), max(lo.z, 0.0)) <= min(min(hi.x, hi.y), min(hi.z, dist))) {
        if (a.w < 0.0) { i++; continue; }
        int first = int(a.w) >> 3, last = first + (int(a.w) & 7);
        for (int k = first; k < last; k++) {
          vec4 p = get(things, k * 4), q = get(things, k * 4 + 1), r = get(things, k * 4 + 2), what = get(things, k * 4 + 3);
          if (what.x < 0.5) {   // a triangle
            vec3 h = cross(way, r.xyz); float det = dot(q.xyz, h);
            if (abs(det) < 1e-9) continue;
            vec3 s = (from - p.xyz) / det, c = cross(s, q.xyz); float u = dot(s, h), v = dot(way, c), t = dot(r.xyz, c);
            if (u < 0.0 || v < 0.0 || u + v > 1.0 || t < 1e-3 || t >= dist) continue;
            dist = t; mat = int(what.y); normal = cross(q.xyz, r.xyz); behind = det < 0.0 && what.z > 0.5; if (det < 0.0) normal = -normal;
          } else {              // a shape: look at it as if it were 1 metre big, in the middle of the world
            vec3 o = vec3(dot(p.xyz, from) + p.w, dot(q.xyz, from) + q.w, dot(r.xyz, from) + r.w), d = vec3(dot(p.xyz, way), dot(q.xyz, way), dot(r.xyz, way));
            d += vec3(lessThan(abs(d), vec3(1e-7))) * 1e-7;
            vec3 x0 = (-0.5 - o) / d, x1 = (0.5 - o) / d, in3 = min(x0, x1), out3 = max(x0, x1), n;
            float start, end;
            if (what.x < 1.5 || what.x > 3.5) {
              start = max(in3.x, max(in3.y, in3.z)); end = min(out3.x, min(out3.y, out3.z));
              n = start == in3.x ? vec3(-sign(d.x), 0.0, 0.0) : start == in3.y ? vec3(0.0, -sign(d.y), 0.0) : vec3(0.0, 0.0, -sign(d.z));
              if (what.x > 3.5 && what.x < 4.5) {   // a ramp is half a box
                float s = o.y + o.z, m = d.y + d.z, t = -s / (abs(m) < 1e-6 ? 1e-6 : m);
                if (m < 0.0) { if (t > start) { start = t; n = vec3(0.0, 1.0, 1.0); } } else end = min(end, t);
              }
            } else {
              bool ball = what.x > 2.5; vec3 e = ball ? vec3(1.0) : vec3(1.0, 0.0, 1.0);
              float A = dot(d * e, d), B = dot(o * e, d), C = dot(o * e, o) - 0.25, D = B * B - A * C;
              if (D <= 0.0) continue;
              D = sqrt(D); start = (-B - D) / A; end = (-B + D) / A; n = (o + d * start) * e;
              if (!ball) { if (in3.y > start) { start = in3.y; n = vec3(0.0, -sign(d.y), 0.0); } end = min(end, out3.y); }
            }
            if (start >= end || end < 1e-3 || start >= dist) continue;
            if (start < 1e-3) { if (any || what.x > 4.5) continue; inside = true; mat = 0; return true; }
            dist = start; behind = false; mat = int(what.y); normal = p.xyz * n.x + q.xyz * n.y + r.xyz * n.z;
          }
          if (any) return true;
        }
      }
      i = int(b.w);
    }
    return mat >= 0;
  }

  void main() {
    ivec2 px = ivec2(gl_FragCoord.xy);
    ivec3 at = pointAt(px);
    out0 = out1 = out2 = out3 = vec4(0.0);
    if (at.y >= grid.y) return;
    vec3 here = corner + (vec3(at) + 0.5) * cell;
    vec3 sum = vec3(0.0), wayR = vec3(0.0), wayG = vec3(0.0), wayB = vec3(0.0);
    float inside = 0.0, open = 0.0, room = 0.0, dist; vec3 n, none; int mat, m, backs = 0; bool within;

    for (int i = 0; i < ${RAYS}; i++) {
      float z = 1.0 - (2.0 * float(i) + 1.0) / ${RAYS}.0, turn = float(i) * 2.39996323, r = sqrt(1.0 - z * z);
      vec3 way = spin * vec3(r * cos(turn), r * sin(turn), z), light;
      if (follow(here, way, 1e4, false, dist, n, mat, within)) {
        if (within || (behind && ++backs > ${RAYS / 4})) { inside = ${RAYS}.0; break; }   // this point is in a wall, in a rock or under the ground
        vec4 color = get(mats, mat);
        n = normalize(n);
        vec3 spot = here + way * dist + n * 0.004;
        light = bounceToward(readBounce(spot + n * cell * 0.5), n);
        float facing = dot(n, toSun);
        if (facing > 0.0 && !follow(spot, toSun, 1e4, true, z, none, m, within)) light += sunColor * facing;
        light *= color.rgb / PI;
        room += min(dist, 40.0);
      } else { light = textureLod(sky, skyTurn * way, skyBlur).rgb * skyLight; open++; room += 40.0; }
      sum += light; wayR += light.r * way; wayG += light.g * way; wayB += light.b * way;
    }
    if (inside > 0.0) { out0.a = out3.a = 1.0; return; }
    float share = PI / ${RAYS}.0;
    sum *= share; wayR *= share * 2.0; wayG *= share * 2.0; wayB *= share * 2.0;

    for (int i = 0; i < lampCount; i++) {
      vec4 a = get(lamps, i * 5), x = get(lamps, i * 5 + 1), y = get(lamps, i * 5 + 2), z = get(lamps, i * 5 + 3);
      vec3 to = a.xyz - here;
      if (dot(to, to) > x.w * x.w) continue;
      vec3 color = get(lamps, i * 5 + 4).rgb, luck = fract(dice + float(i) * vec3(0.7549, 0.5698, 0.3247));
      float power;
      if (a.w > 0.5) {                          // a point or spot light
        float d = max(length(to), 0.05), edge = clamp(1.0 - pow(d / y.w, 4.0), 0.0, 1.0);
        power = edge * edge / max(pow(d, 1.6), 0.01);
        if (z.w > -1.0) power *= smoothstep(z.w, mix(z.w, 1.0, 0.35), dot(z.xyz, -to / d));
      } else {                                  // a glowing shape: aim at a random spot on a side that can be seen from here
        vec3 size = vec3(length(x.xyz), length(y.xyz), length(z.xyz));
        vec3 ux = x.xyz / size.x, uy = y.xyz / size.y, uz = z.xyz / size.z, q = -vec3(dot(to, ux), dot(to, uy), dot(to, uz));
        vec3 sides = 4.0 * size.yzx * size.zxy * step(size, abs(q));
        float all = sides.x + sides.y + sides.z, choice = luck.z * all;
        if (all <= 0.0) continue;
        vec3 s = (vec3(luck.xy, fract(luck.x + luck.y * 3.0)) * 2.0 - 1.0) * size;
        float away;
        if (choice < sides.x) { s.x = sign(q.x) * size.x; away = q.x - s.x; } else if (choice < sides.x + sides.y) { s.y = sign(q.y) * size.y; away = q.y - s.y; } else { s.z = sign(q.z) * size.z; away = q.z - s.z; }
        to += ux * s.x + uy * s.y + uz * s.z;
        float d2 = max(dot(to, to), 1e-4);
        power = min(all * abs(away) / (d2 * sqrt(d2)), 6.0);
      }
      dist = length(to);
      vec3 way = to / dist;
      if (power * max(color.r, max(color.g, color.b)) < 0.002 || follow(here, way, dist - 0.03, true, dist, none, m, within)) continue;
      color *= power;
      sum += color * 0.25; wayR += color.r * way * 0.5; wayG += color.g * way * 0.5; wayB += color.b * way * 0.5;
    }
    out0 = vec4(sum, inside / ${RAYS}.0); out1 = vec4(wayR, open / ${RAYS}.0); out2 = vec4(wayG, room / ${RAYS}.0); out3 = vec4(wayB, 1.0);
  }`;

// Copies the points into the 3D texture that materials read. Points inside walls get no say, so light does not leak through.
export const KEEP_SHADER = `
  precision highp float; precision highp int; precision highp sampler2D;
  layout(location = 0) out vec4 result;
  uniform sampler2D sum0, sum1, sum2, sum3; uniform int layer;
  ${GRID}
  vec4 part(int which, ivec2 px) { return which == 0 ? texelFetch(sum0, px, 0) : which == 1 ? texelFetch(sum1, px, 0) : which == 2 ? texelFetch(sum2, px, 0) : texelFetch(sum3, px, 0); }
  // In how many of the rounds did this point turn out to be in the open? 0 if it hardly ever was.
  float good(ivec2 px) { float rounds = max(texelFetch(sum3, px, 0).a, 1.0), bad = texelFetch(sum0, px, 0).a; return bad / rounds < 0.5 ? rounds - bad : 0.0; }
  void main() {
    int slab = grid.y + 2, which = layer / slab;
    ivec3 p = ivec3(int(gl_FragCoord.x), clamp(layer - which * slab - 1, 0, grid.y - 1), int(gl_FragCoord.y));
    ivec2 px = pixelOf(p);
    float times = good(px), n = 0.0; vec4 near = vec4(0.0);
    if (times > 0.0) { vec4 v = part(which, px) / times; result = which == 0 ? vec4(v.rgb, 1.0) : v; return; }
    for (int i = 0; i < 27; i++) {
      ivec3 q = p + ivec3(i % 3, (i / 3) % 3, i / 9) - 1;
      if (any(lessThan(q, ivec3(0))) || any(greaterThanEqual(q, grid))) continue;
      ivec2 o = pixelOf(q);
      times = good(o);
      if (times > 0.0) { near += part(which, o) / times; n++; }
    }
    result = n > 0.0 ? near / n * 0.002 : vec4(0.0);
    if (which == 0) result.a = n > 0.0 ? 0.002 : 0.0;
  }`;

export const pass = (fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
export const halton = (i, base) => { let f = 1, r = 0; for (let n = i + 1; n > 0; n = Math.floor(n / base)) { f /= base; r += f * (n % base); } return r; };

export class Bounce {
  constructor(renderer) {
    this.renderer = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.camera = new THREE.Camera();
    this.known = new Map();   // the answers for the last few levels
    this.done = true;
    const add = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, premultipliedAlpha: true };
    const v = (value) => ({ value });
    const grid = { grid: v(new THREE.Vector3(1, 1, 1)), across: v(1), corner: v(new THREE.Vector3()), cell: v(1) };
    this.rays = pass(RAY_SHADER, {
      ...grid, bounceMap: shared.bounceMap, bounceCorner: shared.bounceCorner, bounceGrid: shared.bounceGrid, bounceCell: shared.bounceCell, bounceOn: shared.bounceOn,
      nodes: v(null), things: v(null), mats: v(null), lamps: v(null), nodeCount: v(0), lampCount: v(0),
      toSun: v(new THREE.Vector3(0, 1, 0)), sunColor: v(new THREE.Color(0, 0, 0)), sky: v(null), skyTurn: v(new THREE.Matrix3()), skyLight: v(1), skyBlur: v(2),
      spin: v(new THREE.Matrix3()), dice: v(new THREE.Vector3()),
    }, add);
    this.keep = pass(KEEP_SHADER, { ...grid, layer: v(0), sum0: v(null), sum1: v(null), sum2: v(null), sum3: v(null) });
    // The first use of these shaders takes a second or two, so do that now, while the files of the level are loading.
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, count: 4 });
    this.quad.material = this.rays;
    renderer.setRenderTarget(target);
    renderer.render(this.quad, this.camera);
    renderer.setRenderTarget(null);
    target.dispose();
  }

  /**
   * Reads the level and works out a first rough answer. An answer from before stays visible until then.
   * Without `wait`, a function that lets the page breathe, it only gets ready and the caller has to call step().
   */
  async open(objects, scene, sun, sky, wait = null, shade = []) {
    this.finish();
    const { things, low, high, mats, lamps, bounds } = collect(objects, shade);
    this.bounds = bounds.clone();
    if (!things.length || bounds.isEmpty()) { this.close(); return false; }
    const lampData = lamps.flatMap(lampNumbers);
    // Nothing changed since the last time this level was open? Then the answer is still the same.
    this.name = fingerprint(things, mats.flatMap((m) => [m.r, m.g, m.b]), lampData, sun?.visible ? [...sun.position.clone().sub(sun.target.position), ...sun.color, sun.intensity] : [],
      [scene.environmentIntensity, scene.backgroundRotation.y, ...bounds.min, ...bounds.max]) + sky;
    const known = this.known.get(this.name);
    if (known) { this.swap(known); return true; }

    const { nodes, order } = buildTree(low, high);
    const sorted = new Float32Array(things.length);
    order.forEach((from, i) => sorted.set(things.subarray(from * EACH, (from + 1) * EACH), i * EACH));
    const size = bounds.expandByScalar(0.6).getSize(new THREE.Vector3());
    size.y += 2.5;   // some air above the highest wall
    const cell = cellFor(size), grid = size.clone().divideScalar(cell).ceil(), points = grid.x * grid.y * grid.z;
    const across = Math.min(2048, Math.ceil(Math.sqrt(points) / 32) * 32), down = Math.ceil(points / across);
    const half = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };
    this.sums = new THREE.WebGLRenderTarget(across, down, { ...half, count: 4 });
    const atlas = new THREE.WebGL3DRenderTarget(grid.x, grid.z, (grid.y + 2) * 4, { ...half, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    Object.assign(this, { across, down, points, round: 0, at: 0, sun, scene, done: false });

    const corner = bounds.min.clone();
    this.tables = [table(nodes), table(sorted), table(mats.flatMap((m) => [m.r, m.g, m.b, 1])), table(lampData)];
    const { uniforms } = this.rays, fill = (values) => { for (const [name, value] of Object.entries(values)) uniforms[name].value = value; };
    fill({ grid, across, corner, cell, nodes: this.tables[0], things: this.tables[1], mats: this.tables[2], lamps: this.tables[3], nodeCount: nodes.length / 8, lampCount: lampData.length / 20 });
    this.sums.textures.forEach((t, i) => { this.keep.uniforms[`sum${i}`].value = t; });
    this.next = { atlas, corner, grid, cell };
    this.nextRound();
    // How fast is this graphics card? Do a piece and wait for it: first a tiny one that also prepares the shader, then bigger ones.
    const ready = () => this.renderer.readRenderTargetPixels(this.sums, 0, 0, 1, 1, new Uint16Array(4), 0);
    const measure = (lines) => {
      const began = performance.now(), { round } = this;
      this.trace(lines);
      if (this.done) return 0;   // that was the last piece
      ready();
      const took = Math.max(0.05, performance.now() - began);
      if (this.round === round) this.speed = lines / took;   // lines per millisecond
      return took;
    };
    // Something else may still be going on, such as pictures arriving. Only if twice as much really takes longer, this is its true speed.
    for (let lines = 1, before = 0; (wait || !this.speed) && this.round < 1 && lines <= 128; lines *= 4) {
      const took = measure(lines);
      if (took > 12 && took > before * 2) break;
      before = took;
    }
    // Finish it now if that takes about a second. Otherwise show a rough answer, and make it finer while the game runs.
    const began = performance.now();
    while (wait && !this.done && (this.round < 1 || performance.now() - began < 1200)) { measure(this.portion(24)); await wait(); }
    return true;
  }

  nextRound() {
    const { renderer, rays, round, scene } = this;
    if (FRESH.has(round)) { renderer.setRenderTarget(this.sums); const alpha = renderer.getClearAlpha(); renderer.setClearColor(0, 0); renderer.clear(); renderer.setClearColor(0, alpha); renderer.setRenderTarget(null); }
    const u = rays.uniforms;
    u.dice.value.set(halton(round, 2), halton(round, 3), halton(round, 5));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(halton(round, 7) * 6.28, halton(round, 11) * 6.28, halton(round, 13) * 6.28));
    u.spin.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
    const sun = this.sun?.visible ? this.sun : null;
    if (sun) { u.toSun.value.copy(sun.position).sub(sun.target.position).normalize(); u.sunColor.value.copy(sun.color).multiplyScalar(sun.intensity); } else u.sunColor.value.setRGB(0, 0, 0);
    u.sky.value = this.sky;
    u.skyLight.value = scene.environmentIntensity;
    u.skyTurn.value.setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(scene.backgroundRotation).transpose());
  }

  /** Sends the rays for some lines of points. */
  trace(lines) {
    const { renderer, sums } = this;
    lines = Math.min(lines, this.down - this.at);
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    sums.scissorTest = true;
    sums.scissor.set(0, this.at, this.across, lines);
    renderer.setRenderTarget(sums);
    this.quad.material = this.rays;
    renderer.render(this.quad, this.camera);
    sums.scissorTest = false;
    renderer.setRenderTarget(null);
    renderer.autoClear = clear;
    this.at += lines;
    if (this.at < this.down) return;
    // The round is complete: hand it to the materials.
    const { atlas } = this.next ?? this;
    this.quad.material = this.keep;
    for (let i = 0; i < atlas.depth; i++) { this.keep.uniforms.layer.value = i; renderer.setRenderTarget(atlas, i); renderer.render(this.quad, this.camera); }
    renderer.setRenderTarget(null);
    this.at = 0;
    this.round++;
    if (this.next) { this.swap({ ...this.next, spot: this.openSpot() }); this.next = null; }
    if (this.round >= ROUNDS) this.finish(); else this.nextRound();
  }

  /** How many lines can be done in this many milliseconds? */
  portion(ms) { return Math.max(1, Math.min(Math.floor((this.speed || 1) * ms), this.down - this.at)); }

  /** Goes on for about this many milliseconds. */
  step(ms) { if (!this.done) this.trace(this.portion(ms)); }

  /** A spot with some room around it near the middle of the level, a good place to look around from for reflections. */
  openSpot() {
    const { grid, cell, corner } = this.next, { across } = this, best = { score: -Infinity, at: new THREE.Vector3() }, all = new Uint16Array(across * this.down * 4);
    this.renderer.readRenderTargetPixels(this.sums, 0, 0, across, this.down, all, undefined, 2);
    const read = THREE.DataUtils.fromHalfFloat, one = read(all[3]) || 1;
    for (let y = Math.ceil(1.5 / cell); y < Math.min(grid.y, 6 / cell); y++) for (let z = 0; z < grid.z; z += 2) for (let x = 0; x < grid.x; x += 2) {
      const room = read(all[(x + z * grid.x + y * grid.x * grid.z) * 4 + 3]);
      if (!room) continue;   // in a wall
      const score = room / one - Math.hypot(x - grid.x / 2, z - grid.z / 2) * cell * 0.06;
      if (score > best.score) { best.score = score; best.at.set(x + 0.5, y + 0.5, z + 0.5).multiplyScalar(cell).add(corner); }
    }
    return best.at;
  }

  /** Hands a grid to the materials, and drops the one from before. */
  swap(grid) {
    if (this.atlas !== grid.atlas && !this.isKnown(this.atlas)) this.atlas?.dispose();
    Object.assign(this, grid);
    shared.bounceMap.value = this.atlas.texture;
    shared.bounceCorner.value.copy(this.corner);
    shared.bounceGrid.value.copy(this.grid);
    shared.bounceCell.value = this.cell;
    shared.bounceOn.value = 1;
  }

  isKnown(atlas) { return [...this.known.values()].some((k) => k.atlas === atlas); }

  finish() {
    if (this.round >= ROUNDS) {
      const { atlas, spot, corner, grid, cell } = this;
      this.known.set(this.name, { atlas, spot, corner, grid, cell });
      if (this.known.size > 3) { const [oldest] = this.known; this.known.delete(oldest[0]); if (oldest[1].atlas !== atlas) oldest[1].atlas.dispose(); }
    }
    this.next?.atlas.dispose();
    this.next = null;
    this.round = 0;
    this.done = true;
    for (const t of this.tables ?? []) t.dispose();
    this.sums?.dispose();
    this.tables = this.sums = null;
    for (const material of [this.rays, this.keep]) for (const u of Object.values(material.uniforms)) if (u.value?.isTexture && u !== shared.bounceMap) u.value = null;
  }

  close() {
    this.finish();
    if (!this.isKnown(this.atlas)) this.atlas?.dispose();
    this.atlas = this.spot = null;
    shared.bounceOn.value = 0;
    shared.bounceMap.value = null;
  }
}
