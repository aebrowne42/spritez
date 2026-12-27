// "Realistic light" for the whole picture. Draws the scene the way a camera would see it:
//   1. soft shade in corners and under things      2. the scene itself, with room for very bright light
//   3. a glow around bright things                 4. brightness that adapts like an eye, and film-like colors
// On a computer that cannot keep up it does less, step by step, so games stay smooth.
import * as THREE from 'three';
import { HELD_SLICE, cutKind, openUp, shared } from './shading.js';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: `varying vec2 vUv;\n${fragmentShader}`, uniforms, depthTest: false, depthWrite: false, ...extra });
const v = (value) => ({ value });

// Soft shade: from every spot, look around in a few directions and see how much open space there is (GTAO, Jimenez 2016).
const CORNERS = `
  uniform sampler2D depthMap, normalMap; uniform vec2 size, lens; uniform float near, far, radius, strength; uniform int slices, steps;
  float distanceAt(vec2 uv) { float d = textureLod(depthMap, uv, 0.0).x; if (d < ${HELD_SLICE}) d /= ${HELD_SLICE}; return near * far / (far - d * (far - near)); }
  vec3 spot(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * lens * z, -z); }
  void main() {
    float z = distanceAt(vUv);
    if (z > far * 0.9 || z > 150.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
    vec3 here = spot(vUv, z), eye = normalize(-here), n = normalize(textureLod(normalMap, vUv, 0.0).xyz * 2.0 - 1.0);
    here += n * z * 0.0015;
    float reach = min(radius / (2.0 * lens.y * z), 0.22);                 // how far to look, as part of the picture height
    ivec2 px = ivec2(gl_FragCoord.xy) & 3;
    float noise = float((px.x * 4 + px.y * 9 + (px.x ^ px.y) * 6) & 15) / 16.0, jump = fract(float((px.y - px.x) & 3) * 0.25 + noise * 0.618);
    float open = 0.0;
    for (int s = 0; s < slices; s++) {
      float turn = (float(s) + noise) * 3.14159265 / float(slices);
      vec2 way = vec2(cos(turn), sin(turn));
      vec3 side = vec3(way, 0.0), flatSide = side - dot(side, eye) * eye, axis = normalize(cross(flatSide, eye));
      vec3 inSlice = n - axis * dot(n, axis);
      float len = max(length(inSlice), 1e-4), lean = clamp(dot(inSlice, eye) / len, -1.0, 1.0);
      float tilt = sign(dot(flatSide, inSlice)) * acos(lean);
      float lowA = cos(tilt + 1.5707963), lowB = cos(tilt - 1.5707963), a = lowA, b = lowB;
      for (int i = 0; i < steps; i++) {
        float t = (float(i) + jump) / float(steps);
        vec2 go = way * vec2(size.y / size.x, 1.0) * max(t * t * reach, (float(i) + 1.0) * 1.2 / size.y);
        vec2 u = vUv + go, w = vUv - go;
        vec3 p = spot(u, distanceAt(u)) - here, q = spot(w, distanceAt(w)) - here;
        float pl = length(p), ql = length(q);
        a = max(a, mix(lowA, dot(p, eye) / pl, clamp(2.0 - 2.0 * pl / radius, 0.0, 1.0)));
        b = max(b, mix(lowB, dot(q, eye) / ql, clamp(2.0 - 2.0 * ql / radius, 0.0, 1.0)));
      }
      float h0 = -acos(clamp(b, -1.0, 1.0)), h1 = acos(clamp(a, -1.0, 1.0));
      open += len * (lean + 2.0 * h0 * sin(tilt) - cos(2.0 * h0 - tilt) + lean + 2.0 * h1 * sin(tilt) - cos(2.0 * h1 - tilt)) * 0.25;
    }
    open = clamp(open / float(slices), 0.0, 1.0);
    gl_FragColor = vec4(pow(open, strength), z, 0.0, 1.0);
  }`;

const SMOOTH = `
  uniform sampler2D map; uniform vec2 texel;
  void main() {
    vec2 c = textureLod(map, vUv, 0.0).rg; float sum = 0.0, total = 0.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      vec2 s = textureLod(map, vUv + vec2(x, y) * texel, 0.0).rg;
      float w = max(0.0, 1.0 - abs(s.g - c.g) / (0.02 * c.g + 0.01)) * (abs(x) == 2 ? 0.5 : 1.0) * (abs(y) == 2 ? 0.5 : 1.0);
      sum += s.r * w; total += w;
    }
    gl_FragColor = vec4(sum / max(total, 1e-4), c.g, 0.0, 1.0);
  }`;

// Glow: shrink the picture again and again, then add the small versions back together.
const SHRINK = `
  uniform sampler2D map; uniform vec2 texel; uniform float first, start;
  vec3 at(vec2 o) { vec3 c = min(textureLod(map, vUv + o * texel, 0.0).rgb, vec3(60.0)); return c; }
  float calm(vec3 c) { return first > 0.5 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b))) : 1.0; }
  void main() {
    vec3 c = at(vec2(0.0)), e = at(vec2(-1.0, -1.0)), f = at(vec2(1.0, -1.0)), g = at(vec2(-1.0, 1.0)), h = at(vec2(1.0, 1.0));
    vec3 l = at(vec2(-2.0, 0.0)), r = at(vec2(2.0, 0.0)), t = at(vec2(0.0, 2.0)), b = at(vec2(0.0, -2.0));
    vec3 lt = at(vec2(-2.0, 2.0)), rt = at(vec2(2.0, 2.0)), lb = at(vec2(-2.0, -2.0)), rb = at(vec2(2.0, -2.0));
    vec3 A = (e + f + g + h) * 0.25, B = (lt + t + l + c) * 0.25, C = (t + rt + c + r) * 0.25, D = (l + c + lb + b) * 0.25, E = (c + r + b + rb) * 0.25;
    float wa = 0.5 * calm(A), wb = 0.125 * calm(B), wc = 0.125 * calm(C), wd = 0.125 * calm(D), we = 0.125 * calm(E);
    vec3 sum = (A * wa + B * wb + C * wc + D * wd + E * we) / (wa + wb + wc + wd + we);
    if (first > 0.5) { float bright = max(sum.r, max(sum.g, sum.b)); sum *= smoothstep(start * 0.6, start * 2.5, bright); }
    gl_FragColor = vec4(sum, 1.0);
  }`;
const GROW = `
  uniform sampler2D map; uniform vec2 texel; uniform float amount;
  void main() {
    vec3 s = textureLod(map, vUv, 0.0).rgb * 4.0;
    s += (textureLod(map, vUv + vec2(texel.x, 0.0), 0.0) + textureLod(map, vUv - vec2(texel.x, 0.0), 0.0) + textureLod(map, vUv + vec2(0.0, texel.y), 0.0) + textureLod(map, vUv - vec2(0.0, texel.y), 0.0)).rgb * 2.0;
    s += (textureLod(map, vUv + texel, 0.0) + textureLod(map, vUv - texel, 0.0) + textureLod(map, vUv + texel * vec2(1.0, -1.0), 0.0) + textureLod(map, vUv + texel * vec2(-1.0, 1.0), 0.0)).rgb;
    gl_FragColor = vec4(s / 16.0 * amount, 1.0);
  }`;

// How bright is the view? The middle counts most. Moves slowly from the old answer to the new one, like an eye: it gets used to
// the dark in a second or so, and to bright light much quicker.
const ADAPT = `
  uniform sampler2D map, before; uniform float speed;
  void main() {
    float sum = 0.0, total = 0.0;
    for (int y = 0; y < 9; y++) for (int x = 0; x < 16; x++) {
      vec2 at = (vec2(x, y) + 0.5) / vec2(16.0, 9.0); float w = 1.2 - length(at - 0.5);
      vec3 c = min(textureLod(map, at, 0.0).rgb, vec3(4.0)); sum += log(dot(c, vec3(0.2126, 0.7152, 0.0722)) + 0.02) * w; total += w;
    }
    float now = exp(sum / total), old = textureLod(before, vec2(0.5), 0.0).r;
    gl_FragColor = vec4(old > 0.0 ? mix(old, now, now > old ? min(speed * 3.0, 1.0) : speed) : now, 0.0, 0.0, 1.0);
  }`;

const FINISH = `
  uniform sampler2D map, glow, eye; uniform float exposure, glowAmount, adapt, edges, frame; uniform vec2 texel;
  #define saturate(x) clamp(x, 0.0, 1.0)
  // Film-like colors (ACES, fitted by Stephen Hill): bright things turn white softly instead of clipping.
  vec3 film(vec3 c) {
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    return saturate(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c);
  }
  void main() {
    vec3 c = max(textureLod(map, vUv, 0.0).rgb, vec3(0.0));
    c += textureLod(glow, vUv, 0.0).rgb * glowAmount;
    float seen = textureLod(eye, vec2(0.5), 0.0).r;
    c *= exposure * mix(1.0, clamp(0.32 / max(seen, 0.001), 0.6, 5.0), adapt);
    vec2 off = vUv - 0.5;
    c *= 1.0 - edges * dot(off, off) * 1.3;
    c = film(c * 1.05);
    float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(grey), c, 1.08);
    c = mix(c * vec3(0.975, 0.995, 1.035), c, smoothstep(0.0, 0.45, grey));   // shadows a touch cooler
    c = saturate(c);
    c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    // A whisper of noise hides the steps in smooth skies.
    c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715)))) - 0.5) / 170.0;
    gl_FragColor = vec4(c, dot(c, vec3(0.299, 0.587, 0.114)));
  }`;

// Smooths the last jagged edges (FXAA by Timothy Lottes, the short version).
const EDGES = `
  uniform sampler2D map; uniform vec2 texel;
  void main() {
    vec4 m = textureLod(map, vUv, 0.0);
    float nw = textureLodOffset(map, vUv, 0.0, ivec2(-1, 1)).a, ne = textureLodOffset(map, vUv, 0.0, ivec2(1, 1)).a, sw = textureLodOffset(map, vUv, 0.0, ivec2(-1, -1)).a, se = textureLodOffset(map, vUv, 0.0, ivec2(1, -1)).a;
    float low = min(m.a, min(min(nw, ne), min(sw, se))), high = max(m.a, max(max(nw, ne), max(sw, se)));
    if (high - low < max(0.045, high * 0.125)) { gl_FragColor = vec4(m.rgb, 1.0); return; }
    vec2 d = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
    d = clamp(d / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * 0.03125, 0.0078125)), vec2(-8.0), vec2(8.0)) * texel;
    vec4 a = 0.5 * (textureLod(map, vUv - d / 6.0, 0.0) + textureLod(map, vUv + d / 6.0, 0.0));
    vec4 b = a * 0.5 + 0.25 * (textureLod(map, vUv - d * 0.5, 0.0) + textureLod(map, vUv + d * 0.5, 0.0));
    gl_FragColor = vec4(b.a < low || b.a > high ? a.rgb : b.rgb, 1.0);
  }`;

// What to leave out on slower computers, step by step.
const QUALITY = [
  { scale: 1, samples: 4, slices: 3, steps: 6 },
  { scale: 1, samples: 2, slices: 2, steps: 4 },
  { scale: 0.8, samples: 2, slices: 2, steps: 3 },
  { scale: 0.65, samples: 0, slices: 0, steps: 0 },
  { scale: 0.5, samples: 0, slices: 0, steps: 0 },
];

/** How a thing is made: plain, with a skeleton (100), many copies (200), and how many shapes it can change into. */
const kindOf = (o) => (o.isSkinnedMesh ? 100 : o.isInstancedMesh ? 200 : 0) + (o.geometry.morphAttributes.position?.length ?? 0);

export class Effects {
  constructor(renderer) {
    this.renderer = renderer;
    this.level = 0;
    this.slow = this.long = 0;
    this.frame = 0;
    this.look = { exposure: 1, glow: 0.35, adapt: 0.55, corners: 0.9 };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.flat = new THREE.Camera();
    this.normals = new Map();
    const texel = () => v(new THREE.Vector2());
    this.corners = pass(CORNERS, { depthMap: v(null), normalMap: v(null), size: texel(), lens: texel(), near: v(0.05), far: v(500), radius: v(0.9), strength: v(1.5), slices: v(3), steps: v(6) });
    this.smooth = pass(SMOOTH, { map: v(null), texel: texel() });
    this.shrink = pass(SHRINK, { map: v(null), texel: texel(), first: v(1), start: v(1) });
    this.grow = pass(GROW, { map: v(null), texel: texel(), amount: v(1) }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.adapt = pass(ADAPT, { map: v(null), before: v(null), speed: v(1) });
    this.final = pass(FINISH, { map: v(null), glow: v(null), eye: v(null), exposure: v(1), glowAmount: v(0.3), adapt: v(0.5), edges: v(0.5), frame: v(0), texel: texel() });
    this.edge = pass(EDGES, { map: v(null), texel: texel() });
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.eyes = [new THREE.WebGLRenderTarget(1, 1, half), new THREE.WebGLRenderTarget(1, 1, half)];
    this.targets = [];
  }

  /** Another scene may look through walls, or not any more. */
  refresh() { for (const m of this.normals.values()) m.needsUpdate = true; }

  /** The simple material that shows only the shape. One for each way a thing can be made: a single one would have to be set up again at every change between them. */
  shapeOf(o) {
    const like = Array.isArray(o.material) ? o.material[0] : o.material, kind = kindOf(o) + cutKind(like);
    let m = this.normals.get(kind);
    if (!m) this.normals.set(kind, m = openUp(new THREE.MeshNormalMaterial({ side: THREE.DoubleSide }), like));
    return m;
  }

  resize(width, height) {
    const q = QUALITY[this.level];
    const w = Math.max(2, Math.round(width * q.scale)), h = Math.max(2, Math.round(height * q.scale));
    if (this.w === w && this.h === h && this.made === this.level) return;
    for (const t of this.targets) t.dispose();
    Object.assign(this, { w, h, made: this.level, targets: [] });
    const target = (tw, th, options) => { const t = new THREE.WebGLRenderTarget(Math.max(1, Math.round(tw)), Math.max(1, Math.round(th)), { type: THREE.HalfFloatType, depthBuffer: false, ...options }); this.targets.push(t); return t; };
    this.main = target(w, h, { depthBuffer: true, samples: q.samples, resolveDepthBuffer: false });
    this.done = target(w, h, { type: THREE.UnsignedByteType });
    this.shape = this.shade = this.shade2 = null;
    if (q.slices) {
      const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }, sw = Math.ceil(w / 2), sh = Math.ceil(h / 2);
      this.shape = target(sw, sh, { ...nearest, depthBuffer: true, depthTexture: new THREE.DepthTexture(sw, sh, THREE.FloatType) });
      this.shade = target(sw, sh, { ...nearest, format: THREE.RGFormat });
      this.shade2 = target(sw, sh, { ...nearest, format: THREE.RGFormat });
    }
    this.glows = [];
    for (let i = 1; i <= 6 && Math.min(w, h) >> i > 4; i++) this.glows.push(target(w / 2 ** i, h / 2 ** i));
  }

  /** Gets the shaders of these things ready, all at the same time. One by one, when each is first seen, takes many times longer. */
  async prepare(things, scene, camera) {
    const { renderer } = this, size = renderer.getDrawingBufferSize(new THREE.Vector2()), waiting = [];
    this.resize(size.x, size.y);
    const list = (all) => ({ traverse: (f) => all.forEach(f), traverseVisible() {} });
    renderer.setRenderTarget(this.main);
    waiting.push(renderer.compileAsync(list(things), camera, scene));
    // The quick first drawing uses one simple material for everything.
    const plain = things.filter((o) => o.isMesh && !o.material.transparent && !o.userData.noShade).map((o) => Object.create(o, { material: { value: this.shapeOf(o) } }));
    waiting.push(renderer.compileAsync(list(plain), camera, scene));
    for (const m of [this.corners, this.smooth, this.shrink, this.grow, this.adapt, this.final]) { this.quad.material = m; waiting.push(renderer.compileAsync(this.quad, this.flat)); }
    renderer.setRenderTarget(null);
    this.quad.material = this.edge; waiting.push(renderer.compileAsync(this.quad, this.flat));
    await Promise.all(waiting);
  }

  draw(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.flat);
  }

  /** A quick first drawing with only the shape of things, to work out the soft shade from. */
  drawCorners(scene, camera) {
    const { renderer, corners, smooth, shape } = this, q = QUALITY[this.level], hidden = [], dressed = [];
    scene.traverseVisible((o) => {
      if (o.isPoints || o.isSprite || o.isLine || (o.isMesh && (o.material.transparent || o.material.depthWrite === false || o.userData.noShade))) hidden.push(o);
      else if (o.isMesh) dressed.push([o, o.material]);
    });
    for (const o of hidden) o.visible = false;
    const { background, fog } = scene;
    scene.background = scene.fog = null;
    for (const [o] of dressed) o.material = this.shapeOf(o);
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(shape);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = shadows;
    for (const [o, material] of dressed) o.material = material;
    Object.assign(scene, { background, fog });
    for (const o of hidden) o.visible = true;
    const u = corners.uniforms, p = camera.projectionMatrix.elements;
    u.depthMap.value = shape.depthTexture;
    u.normalMap.value = shape.texture;
    u.size.value.set(shape.width, shape.height);
    u.lens.value.set(1 / p[0], 1 / p[5]);
    u.near.value = camera.near; u.far.value = camera.far;
    u.slices.value = q.slices; u.steps.value = q.steps;
    this.draw(corners, this.shade);
    smooth.uniforms.map.value = this.shade.texture;
    smooth.uniforms.texel.value.set(1 / shape.width, 1 / shape.height);
    this.draw(smooth, this.shade2);
    shared.depthMap.value = shape.depthTexture;
    shared.depthLook.value.set(1 / this.w, 1 / this.h, camera.near, camera.far);
    shared.shadeMap.value = this.shade2.texture;
    shared.shadeScale.value.set(shape.width / this.w, shape.height / this.h);
  }

  /** `width` and `height` are only needed when it fills a part of the canvas (see setViewport in three.js). */
  render(scene, camera, dt = 0.016, width = null, height = null) {
    const { renderer, look } = this, size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.resize(width ?? size.x, height ?? size.y);
    const auto = renderer.autoClear;
    renderer.autoClear = true;
    shared.shadeOn.value = shared.depthOn.value = 0;
    shared.leafSoft.value = QUALITY[this.level].samples ? 1 : 0;
    this.corners.uniforms.strength.value = 1 + look.corners * 0.7;
    const shaded = this.shape && look.corners > 0, moves = scene.matrixWorldAutoUpdate;
    if (shaded) { this.drawCorners(scene, camera); shared.shadeOn.value = shared.depthOn.value = 1; }
    renderer.setRenderTarget(this.main);
    if (shaded) scene.matrixWorldAutoUpdate = false;   // drawCorners() just worked out where everything is
    renderer.render(scene, camera);
    scene.matrixWorldAutoUpdate = moves;

    const s = this.shrink.uniforms, g = this.grow.uniforms;
    let from = this.main;
    this.glows.forEach((to, i) => {
      s.map.value = from.texture; s.texel.value.set(1 / from.width, 1 / from.height); s.first.value = i ? 0 : 1; s.start.value = 1.1 / look.exposure;
      this.draw(this.shrink, to);
      from = to;
    });
    // The eye looks at the whole picture, not only at the bright parts.
    const [now, before] = this.eyes;
    const a = this.adapt.uniforms;
    a.map.value = this.main.texture; a.before.value = before.texture; a.speed.value = this.frame ? 1 - Math.exp(-dt * 1.6) : 1;
    this.draw(this.adapt, now);
    this.eyes.reverse();
    renderer.autoClear = false;
    for (let i = this.glows.length - 2; i >= 0; i--) {
      const small = this.glows[i + 1];
      g.map.value = small.texture; g.texel.value.set(1 / small.width, 1 / small.height); g.amount.value = 0.85;
      this.draw(this.grow, this.glows[i]);
    }
    renderer.autoClear = true;
    const f = this.final.uniforms;
    f.map.value = this.main.texture; f.glow.value = this.glows[0].texture; f.eye.value = now.texture;
    f.exposure.value = look.exposure; f.glowAmount.value = look.glow; f.adapt.value = look.adapt; f.frame.value = this.frame++ % 64;
    this.draw(this.final, this.done);
    this.edge.uniforms.map.value = this.done.texture;
    this.edge.uniforms.texel.value.set(1 / this.w, 1 / this.h);
    this.draw(this.edge, null);
    renderer.autoClear = auto;
  }

  /** Called every frame with the real time it took. Too slow for a while? Then do less. */
  watch(seconds) {
    // One long frame says nothing: something was loading, or you looked at another window. Many in a row do: this computer is that slow.
    this.long = seconds > 0.09 ? this.long + 1 : 0;
    if (this.long === 1 || this.long === 2) return;
    this.slow += ((seconds > 1 / 42 ? 1 : 0) - this.slow) * (1 - Math.exp(-0.9 * Math.min(seconds, 0.5)));
    if (this.slow > 0.6 && this.level < QUALITY.length - 1) { this.level++; this.slow = 0; console.info(`Spritez: made the picture a little simpler to keep the game smooth (step ${this.level} of ${QUALITY.length - 1})`); }
  }

  close() {
    for (const t of [...this.targets, ...this.eyes]) t.dispose();
    for (const m of [this.corners, this.smooth, this.shrink, this.grow, this.adapt, this.final, this.edge, ...this.normals.values()]) m.dispose();
    this.quad.geometry.dispose();
    shared.shadeOn.value = shared.depthOn.value = 0;
    shared.shadeMap.value = shared.depthMap.value = null;
  }
}
