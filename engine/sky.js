// The sky of a scene with day and night: colors, sun, moon, stars, and clouds with a real shape that drift by.
// What the sky looks like at which hour is decided in daylight.js. This file only draws it.
import * as THREE from 'three';
import { shared } from './shading.js';

const v = (value) => ({ value });
const VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** How the color goes from the horizon (0) to straight above (1). The light that bounces around uses the same rule. */
export const SKY_PART = 'float skyUp(float y) { return 1.0 - pow(1.0 - clamp(y, 0.0, 1.0), 3.5); }';

// ---------------------------------------------------------------- clouds

// A cube full of soft lumps that fits together on all sides. Red: big lumps, green: small ones.
const NOISE = `
  precision highp float; layout(location = 0) out vec4 result; uniform float deep; const float SIZE = 64.0;
  vec3 dice(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
  float lumps(vec3 at, float n) {   // near the middle of a lump 1, between them 0
    at *= n; vec3 cell = floor(at), f = at - cell; float best = 1.0;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec3 o = vec3(x, y, z); vec3 d = o + dice(mod(cell + o, n) + n * 7.0) - f; best = min(best, dot(d, d)); }
    return 1.0 - sqrt(best);
  }
  float waves(vec3 at, float n) {
    at *= n; vec3 c = floor(at), f = at - c; f = f * f * (3.0 - 2.0 * f); float s = 0.0;
    for (int i = 0; i < 8; i++) { vec3 o = vec3(i & 1, (i >> 1) & 1, i >> 2); vec3 w = mix(1.0 - f, f, o); s += dice(mod(c + o, n) + n * 13.0).x * w.x * w.y * w.z; }
    return s;
  }
  void main() {
    vec3 at = vec3(gl_FragCoord.xy, deep + 0.5) / SIZE;
    float soft = waves(at, 4.0) * 0.55 + waves(at, 8.0) * 0.3 + waves(at, 16.0) * 0.15;
    float big = lumps(at, 4.0) * 0.6 + lumps(at, 8.0) * 0.28 + lumps(at, 16.0) * 0.12, small = lumps(at, 8.0) * 0.5 + lumps(at, 16.0) * 0.32 + lumps(at, 32.0) * 0.18;
    result = vec4(clamp(soft * 0.45 + big * 0.62, 0.0, 1.0), small, soft, 1.0);
  }`;

// Where is there cloud? The layer lies between two heights. Flat below, puffy above.
const CLOUD = `
  precision highp sampler3D; uniform sampler3D lumps; uniform vec3 drift; uniform float cloudy;
  const float LOW = 420.0, HIGH = 820.0;
  float cloudAt(vec3 p, bool fine) {
    float h = (p.y - LOW) / (HIGH - LOW); if (h < 0.0 || h > 1.0) return 0.0;
    vec3 at = (p + drift) / 2600.0;
    float shape = textureLod(lumps, at, 0.0).r, where = textureLod(lumps, vec3(at.x * 0.31, 0.37, at.z * 0.31), 0.0).b;
    float room = smoothstep(0.0, 0.07, h) * (1.0 - smoothstep(0.28, 1.0, h));
    float d = shape * 0.62 + where * 0.62 - mix(0.67, 0.35, cloudy) - (1.0 - room) * 0.30;
    if (fine && d > 0.0) d -= (1.0 - textureLod(lumps, at * 4.3 + 0.5, 0.0).g) * 0.085 * (1.0 - d * 2.0);
    return clamp(d * 7.0, 0.0, 1.0);
  }`;

// One side of a cube at a time, one every few frames. Stores how much sun and how much sky each spot of a cloud gets, and how thick it is.
const CLOUDS = `
  precision highp float; precision highp int; layout(location = 0) out vec4 result;
  uniform float size; uniform int side; uniform vec3 toSun;
  ${CLOUD}
  void main() {
    vec2 u = gl_FragCoord.xy / size * 2.0 - 1.0;
    vec3 way = normalize(side == 0 ? vec3(1.0, -u.y, -u.x) : side == 1 ? vec3(-1.0, -u.y, u.x) : side == 2 ? vec3(u.x, 1.0, u.y) : side == 3 ? vec3(u.x, -1.0, -u.y) : side == 4 ? vec3(u.x, -u.y, 1.0) : vec3(-u.x, -u.y, -1.0));
    result = vec4(0.0);
    if (way.y < 0.025) return;
    // The layer is curved a little, like the real sky, or it would never end at the horizon.
    float y = way.y + 0.035, from = LOW / y, to = min(HIGH / y, from + 2400.0);
    const int STEPS = 40;
    float each = (to - from) / float(STEPS), t = from + each * (mod(floor(gl_FragCoord.x), 2.0) * 0.5 + mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) * 0.25 + 0.125);   // four neighbours look at four depths, and the sky mixes them
    float open = 1.0, sun = 0.0, sky = 0.0;
    float ahead = dot(way, toSun), glare = 0.75 + 0.9 * pow(max(ahead, 0.0), 6.0);
    for (int i = 0; i < STEPS && open > 0.02; i++, t += each) {
      vec3 p = vec3(way.x * t, y * t, way.z * t);
      float d = cloudAt(p, true); if (d <= 0.0) continue;
      float thick = 0.0, go = 26.0;
      for (int k = 0; k < 5; k++) { p += toSun * go; thick += cloudAt(p, false) * go; go *= 1.7; }
      float gets = max(exp(-thick * 0.018), exp(-thick * 0.0045) * 0.42), h = (y * t - LOW) / (HIGH - LOW), stop = 1.0 - exp(-d * each * 0.028);
      sun += open * stop * gets * glare; sky += open * stop * (0.45 + 0.55 * smoothstep(0.0, 0.65, h)); open *= 1.0 - stop;
    }
    float far = smoothstep(0.02, 0.17, way.y);
    result = vec4(sun * 0.5, sky * 0.5, 0.0, 1.0 - open) * far;
  }`;

// ---------------------------------------------------------------- the sky itself

const DOME_VERTEX = `
  varying vec3 vWay;
  void main() { gl_Position = vec4(position.xy, 1.0, 1.0); vec4 far = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0); vWay = (vec4(far.xyz / far.w, 0.0) * viewMatrix).xyz; }`;
const SMALL = 640;   // how fine the picture of the clouds is, for each side of the cube
const DOME = `
  varying vec3 vWay; const float SMALL = ${SMALL}.0;
  uniform vec3 up, low, under, sunWay, moonWay, glow, disc, moon, cloudSun, cloudSky; uniform float stars, clock, blend, plain, twinkle; uniform samplerCube cloudsA, cloudsB;
  ${SKY_PART}
  vec3 dice(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
  float bumps(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(dice(vec3(i, 1.0)).x, dice(vec3(i + vec2(1.0, 0.0), 1.0)).x, f.x), mix(dice(vec3(i + vec2(0.0, 1.0), 1.0)).x, dice(vec3(i + 1.0, 1.0)).x, f.x), f.y); }
  // Four spots half a dot away: together they give the middle of the four depths that were looked at.
  vec4 cloudsAt(vec3 way) {
    vec3 a = abs(way); float m = max(a.x, max(a.y, a.z)); vec3 p = way / m, h = (a.x == m ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) / SMALL, w = (a.y == m ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0)) / SMALL;
    vec4 A = textureLod(cloudsA, p + h + w, 0.0) + textureLod(cloudsA, p + h - w, 0.0) + textureLod(cloudsA, p - h + w, 0.0) + textureLod(cloudsA, p - h - w, 0.0);
    vec4 B = textureLod(cloudsB, p + h + w, 0.0) + textureLod(cloudsB, p + h - w, 0.0) + textureLod(cloudsB, p - h + w, 0.0) + textureLod(cloudsB, p - h - w, 0.0);
    return mix(A, B, blend) * 0.25;
  }
  void main() {
    vec3 way = normalize(vWay); float y = way.y, toward = dot(way, sunWay), a = max(toward, 0.0);
    vec3 c = mix(low, up, skyUp(y));
    c += glow * (pow(a, 5.0) * 0.30 + pow(a, 40.0) * 0.45) * (1.0 - 0.75 * smoothstep(0.0, 0.7, y));
    if (plain < 0.5) {
      if (stars > 0.0 && y > -0.05) {   // each star sits somewhere in a little cube of its own
        vec3 p = way * 58.0, cell = floor(p), luck = dice(cell), at = cell + 0.25 + dice(cell + 17.0) * 0.5; float r = length(cross(way, normalize(at))) * 58.0;
        float big = pow(luck.x, 26.0), shine = 0.78 + 0.22 * sin(clock * (1.0 + luck.y * 2.5) + luck.z * 40.0) * twinkle;
        c += mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.88, 0.72), luck.y) * pow(smoothstep(0.085 + big * 0.12, 0.0, r), 1.6) * step(0.80, luck.x) * (0.5 + big * 4.5) * shine * stars * smoothstep(-0.02, 0.25, y);
      }
      float m = dot(way, moonWay);
      if (moon.b > 0.0 && m > 0.99) {
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), moonWay)), top = cross(moonWay, side); vec2 at = vec2(dot(way, side), dot(way, top)) / 0.036; float r = length(at);
        float face = 0.80 + 0.20 * smoothstep(0.35, 0.65, bumps(at * 2.3 + 4.0) * 0.65 + bumps(at * 5.0) * 0.35);
        c = mix(c, moon * face * 2.1, smoothstep(1.0, 0.94, r)); c += moon * 0.16 * exp(-max(r - 1.0, 0.0) * 1.1) * step(0.94, r);
      }
      c += disc * smoothstep(0.99955, 0.99972, toward);
    }
    vec4 k = cloudsAt(way);
    c = c * (1.0 - k.a) + cloudSun * k.r * 2.0 + cloudSky * k.g * 2.0;
    c = mix(c, y < 0.0 ? mix(low + glow * pow(a, 5.0) * 0.30, under, smoothstep(0.0, -0.30, y)) : c, step(y, 0.0));
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export class Sky {
  constructor(renderer) {
    this.renderer = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.flat = new THREE.Camera();
    const raw = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false });

    const lumps = this.lumps = new THREE.WebGL3DRenderTarget(64, 64, 64, { depthBuffer: false, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    for (const wrap of ['wrapS', 'wrapT', 'wrapR']) lumps.texture[wrap] = THREE.RepeatWrapping;
    const noise = raw(NOISE, { deep: v(0) });
    for (let i = 0; i < 64; i++) { noise.uniforms.deep.value = i; this.paint(noise, lumps, i); }
    noise.dispose();

    const cube = () => new THREE.WebGLCubeRenderTarget(SMALL, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.cubes = [cube(), cube(), cube()];   // the one before, the one now, and the one that is being painted
    this.drift = v(new THREE.Vector3());
    this.clouds = raw(CLOUDS, { size: v(SMALL), side: v(0), toSun: v(new THREE.Vector3(0, 1, 0)), lumps: v(lumps.texture), drift: this.drift, cloudy: v(0.4) });
    this.side = 0;
    this.since = 0;

    const color = () => v(new THREE.Color(0, 0, 0)), way = () => v(new THREE.Vector3(0, 1, 0));
    this.look = {
      up: color(), low: color(), under: color(), glow: color(), disc: color(), moon: color(), cloudSun: color(), cloudSky: color(), sunWay: way(), moonWay: way(),
      stars: v(0), clock: v(0), twinkle: v(1), blend: v(1), plain: v(0), cloudsA: v(this.cubes[0].texture), cloudsB: v(this.cubes[1].texture),
    };
    this.dome = new THREE.Mesh(this.quad.geometry, new THREE.ShaderMaterial({ vertexShader: DOME_VERTEX, fragmentShader: DOME, uniforms: this.look, depthWrite: false, depthFunc: THREE.LessEqualDepth, fog: false }));
    Object.assign(this.dome, { name: 'sky', frustumCulled: false, renderOrder: 1e5 });
    this.dome.userData.noShade = true;
    this.dome.raycast = () => {};
  }

  paint(material, target, layer) {
    const { renderer } = this, before = renderer.getRenderTarget();
    this.quad.material = material;
    renderer.setRenderTarget(target, layer);
    renderer.render(this.quad, this.flat);
    renderer.setRenderTarget(before);
  }

  /** Paints one side of the clouds. After six of them there is a new picture, and the old one melts into it. */
  paintSide(toSun) {
    if (this.side === 0) { this.clouds.uniforms.toSun.value.copy(toSun); }
    this.clouds.uniforms.side.value = this.side;
    this.paint(this.clouds, this.cubes[2], this.side);
    if (++this.side < 6) return false;
    this.side = 0;
    this.cubes = [this.cubes[1], this.cubes[2], this.cubes[0]];
    this.look.cloudsA.value = this.cubes[0].texture;
    this.look.cloudsB.value = this.cubes[1].texture;
    return true;
  }

  /** `at once` when the time has jumped, or at the start: no slow melting. */
  update(dt, toSun, cloudy, wind, atOnce = false) {
    this.clouds.uniforms.cloudy.value = cloudy;
    this.drift.value.addScaledVector(wind, -dt * 7);
    this.look.clock.value = (this.look.clock.value + dt) % 7200;
    if (atOnce) { this.side = 0; for (let i = 0; i < 12; i++) this.paintSide(toSun); this.look.blend.value = 1; this.since = 0; return; }
    const EACH = 0.12;   // seconds between two sides
    this.since += dt;
    if (this.since >= EACH) { this.since = Math.min(this.since - EACH, EACH); this.paintSide(toSun); }
    this.look.blend.value = Math.min(1, (this.side * EACH + this.since) / (6 * EACH));
  }

  /** Clouds also throw soft shadows on the land. */
  shadows(amount, cloudy) {
    shared.cloudShade.value = amount;
    shared.cloudMap.value = this.lumps.texture;
    shared.cloudDrift.value.copy(this.drift.value);
    shared.cloudAmount.value = cloudy;
  }

  close() {
    this.dome.removeFromParent();
    this.dome.material.dispose(); this.clouds.dispose(); this.lumps.dispose(); this.quad.geometry.dispose();
    for (const c of this.cubes) c.dispose();
    shared.cloudShade.value = 0;
    shared.cloudMap.value = null;
  }
}
