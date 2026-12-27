import * as THREE from 'three';
import { READ_AROUND, READ_DEPTH, isRealistic, shared } from './shading.js';

const MAX = 1000;
const up = new THREE.Vector3(0, 1, 0);
const v = new THREE.Vector3();
const axis = new THREE.Vector3();
const origin = new THREE.Vector3();
const quat = new THREE.Quaternion();
const color = new THREE.Color();
const nothing = new THREE.DataTexture(new Uint8Array(4), 1, 1);
nothing.needsUpdate = true;

const VERTEX = `
  attribute vec3 spot, way, look; attribute vec4 tint;   // look: how wide, how far turned, how far into the film
  uniform float across; varying vec2 vCorner, vNow, vNext; varying vec4 vTint; varying vec3 vLight; varying float vMix, vAway, vWide;
  ${READ_AROUND}
  vec2 cell(float n) { n = min(n, across * across - 1.0); return (vec2(mod(n, across), across - 1.0 - floor(n / across)) + position.xy + 0.5) / across; }
  void main() {
    vCorner = position.xy;
    vTint = tint;
    vWide = look.x;
    float at = look.z * (across * across - 1.0);
    vNow = cell(floor(at)); vNext = cell(floor(at) + 1.0); vMix = fract(at);
    vec4 p = viewMatrix * vec4(spot, 1.0);
    vec3 run = (viewMatrix * vec4(way, 0.0)).xyz;
    float far = length(run.xy);
    if (far > 1e-4) {   // a streak along its path
      vec2 along = run.xy / far;
      p.xy += along * position.y * (look.x + far) + vec2(along.y, -along.x) * position.x * look.x;
      p.z += run.z * position.y;
    } else {
      float s = sin(look.y), c = cos(look.y);
      p.xy += mat2(c, s, -s, c) * position.xy * look.x;
    }
    vAway = -p.z;
    vLight = vec3(1.0);
    #ifdef LIT
      vLight = lightInAir(spot);
    #endif
    gl_Position = projectionMatrix * p;
  }`;
const FRAGMENT = `
  uniform sampler2D map, fire; uniform float film, shine, additive;
  varying vec2 vCorner, vNow, vNext; varying vec4 vTint; varying vec3 vLight; varying float vMix, vAway, vWide;
  #ifdef LIT
    ${READ_DEPTH}
  #endif
  void main() {
    vec4 c = vTint;
    vec3 own = vec3(0.0);
    if (film > 0.5) {
      vec4 t = mix(texture2D(map, vNow), texture2D(map, vNext), vMix);
      c *= t;
      own = mix(texture2D(fire, vNow), texture2D(fire, vNext), vMix).rgb * vTint.a * shine;
    } else c.a *= smoothstep(0.5, 0.1, length(vCorner));
    c.rgb *= additive > 0.5 ? vec3(shine) : vLight;
    float soft = 1.0;
    #ifdef LIT
      soft = clamp((awayBehind() - vAway) / max(vWide * 0.35, 0.02), 0.0, 1.0);   // fades out where it meets a wall
      soft *= smoothstep(0.1, 0.5 + vWide * 0.7, vAway);                            // and right in front of your eyes: a cloud must not blind you
    #endif
    vec3 body = linearToOutputTexel(vec4(c.rgb, 1.0)).rgb * c.a, light = linearToOutputTexel(vec4(own, 1.0)).rgb;
    gl_FragColor = vec4((body + light) * soft, additive > 0.5 ? 0.0 : c.a * soft);
  }`;

// Materials that are not used now, for the next emitter. Throwing the last one away would throw its shader away too, and making that again takes long enough to see.
const spare = { lit: [], plain: [] };

function material(lit, own) {
  const old = spare[lit ? 'lit' : 'plain'].pop();
  if (old) { for (const [name, { value }] of Object.entries(own)) old.uniforms[name].value = value; return old; }
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: lit ? { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...shared, ...own } : own,
    defines: lit ? { LIT: '' } : {},
    lights: lit,
    vertexShader: VERTEX, fragmentShader: FRAGMENT,
  });
}

/** One emitter. Particles live in world space, so they trail behind moving objects. */
export class Particles {
  constructor(options, assets) {
    this.o = options;
    this.live = [];
    this.debt = 0;
    this.eye = null;
    this.start = new THREE.Color(options.color);
    this.end = new THREE.Color(options.endColor);
    const map = options.picture && assets ? assets.texture(options.picture) : null;
    const lit = isRealistic();
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [name, size] of [['spot', 3], ['way', 3], ['look', 3], ['tint', 4]]) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(MAX * size), size).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere();
    const own = {
      map: { value: map ?? nothing }, fire: { value: (map && assets.companions(options.picture).glow) ?? nothing }, film: { value: map ? 1 : 0 },
      across: { value: map ? Math.max(1, Math.round(options.frames)) : 1 }, shine: { value: options.brightness }, additive: { value: options.glow ? 1 : 0 },
    };
    this.points = new THREE.Mesh(g, material(lit, own));
    this.points.receiveShadow = true;
    this.points.frustumCulled = false;
    this.points.raycast = () => {};
    this.points.onBeforeRender = (renderer, scene, camera) => { this.eye = camera.getWorldPosition(this.eye ?? new THREE.Vector3()); };
  }

  emit(group) {
    if (this.live.length >= MAX) return;
    group.getWorldPosition(origin);
    group.getWorldQuaternion(quat);
    const { o } = this, some = () => 0.7 + Math.random() * 0.6;
    const angle = Math.random() * o.spread * Math.PI / 180;
    const turn = Math.random() * Math.PI * 2;
    axis.set(Math.cos(turn), 0, Math.sin(turn));
    v.copy(up).applyAxisAngle(axis, angle).applyQuaternion(quat);
    if (o.area > 0) origin.addScaledVector(v, o.area * Math.cbrt(Math.random()));
    v.multiplyScalar(o.speed * some());
    const spins = o.picture && !(o.stretch > 0);
    this.live.push({ x: origin.x, y: origin.y, z: origin.z, vx: v.x, vy: v.y, vz: v.z, age: 0, life: o.life * some(), wide: o.picture ? some() : 1, turn: spins ? turn : 0, spin: spins ? (Math.random() - 0.5) * 0.8 : 0 });
  }

  burst(group, count) {
    for (let i = 0; i < count; i++) this.emit(group);
  }

  update(dt, group, shown) {
    const { o } = this;
    if (shown && o.playing) {
      this.debt += o.rate * dt;
      while (this.debt >= 1) { this.debt--; this.emit(group); }
    }
    if (!this.live.length && !this.points.geometry.instanceCount) return;
    const { spot, way, look, tint } = this.points.geometry.attributes, slower = Math.exp(-o.drag * dt);
    this.live = this.live.filter((p) => (p.age += dt) < p.life);
    for (const p of this.live) {
      p.vy -= o.gravity * dt;
      p.vx *= slower; p.vy *= slower; p.vz *= slower;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.turn += p.spin * dt;
    }
    // Smoke has to be drawn from back to front.
    if (!o.glow && this.eye) {
      for (const p of this.live) p.far = (p.x - this.eye.x) ** 2 + (p.y - this.eye.y) ** 2 + (p.z - this.eye.z) ** 2;
      this.live.sort((a, b) => b.far - a.far);
    }
    const middle = v.set(0, 0, 0);
    this.live.forEach((p, n) => {
      const t = p.age / p.life;
      color.lerpColors(this.start, this.end, t);
      spot.setXYZ(n, p.x, p.y, p.z);
      way.setXYZ(n, p.vx * o.stretch, p.vy * o.stretch, p.vz * o.stretch);
      look.setXYZ(n, (o.size + (o.endSize - o.size) * (o.drag > 0 ? 1 - (1 - t) ** 3 : t)) * p.wide, p.turn, t);
      // A film fades by itself.
      tint.setXYZW(n, color.r, color.g, color.b, o.opacity * (o.frames > 1 ? 1 : Math.min(1, (1 - t) * 3)));
      middle.x += p.x; middle.y += p.y; middle.z += p.z;
    });
    const n = this.live.length;
    this.points.geometry.instanceCount = n;
    this.points.visible = n > 0;
    if (n) this.points.geometry.boundingSphere.center.copy(middle).divideScalar(n);   // decides what is drawn in front of what
    for (const a of [spot, way, look, tint]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  }

  dispose() {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    spare[this.points.material.lights ? 'lit' : 'plain'].push(this.points.material);
  }
}
