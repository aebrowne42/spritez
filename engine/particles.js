import * as THREE from 'three';

const MAX = 1000;
const up = new THREE.Vector3(0, 1, 0);
const v = new THREE.Vector3();
const axis = new THREE.Vector3();
const origin = new THREE.Vector3();
const quat = new THREE.Quaternion();
const color = new THREE.Color();

/** One emitter. Particles live in world space, so they trail behind moving objects. */
export class Particles {
  constructor(options) {
    this.o = options;
    this.live = [];
    this.debt = 0;
    this.start = new THREE.Color(options.color);
    this.end = new THREE.Color(options.endColor);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: options.glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { height: { value: 800 } },
      vertexShader: `
        attribute vec4 tint; attribute float size; uniform float height; varying vec4 vTint;
        void main() {
          vTint = tint;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * p;
          gl_PointSize = size * height * projectionMatrix[1][1] * 0.5 / max(0.01, -p.z);
        }`,
      fragmentShader: `
        varying vec4 vTint;
        void main() {
          float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
          gl_FragColor = vec4(vTint.rgb, vTint.a * a);
          #include <colorspace_fragment>
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.raycast = () => {};
    this.points.onBeforeRender = (renderer) => {
      this.points.material.uniforms.height.value = renderer.getDrawingBufferSize(size2).y;
    };
  }

  emit(group) {
    if (this.live.length >= MAX) return;
    group.getWorldPosition(origin);
    group.getWorldQuaternion(quat);
    const angle = Math.random() * this.o.spread * Math.PI / 180;
    const turn = Math.random() * Math.PI * 2;
    axis.set(Math.cos(turn), 0, Math.sin(turn));
    v.copy(up).applyAxisAngle(axis, angle).applyQuaternion(quat).multiplyScalar(this.o.speed * (0.7 + Math.random() * 0.6));
    this.live.push({ x: origin.x, y: origin.y, z: origin.z, vx: v.x, vy: v.y, vz: v.z, age: 0, life: this.o.life * (0.7 + Math.random() * 0.6) });
  }

  burst(group, count) {
    for (let i = 0; i < count; i++) this.emit(group);
  }

  update(dt, group, shown) {
    if (shown && this.o.playing) {
      this.debt += this.o.rate * dt;
      while (this.debt >= 1) { this.debt--; this.emit(group); }
    }
    const { position, tint, size } = this.points.geometry.attributes;
    let n = 0;
    for (const p of this.live) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vy -= this.o.gravity * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const t = p.age / p.life;
      color.lerpColors(this.start, this.end, t);
      position.setXYZ(n, p.x, p.y, p.z);
      tint.setXYZW(n, color.r, color.g, color.b, this.o.opacity * Math.min(1, (1 - t) * 3));
      size.setX(n, this.o.size + (this.o.endSize - this.o.size) * t);
      this.live[n++] = p;
    }
    this.live.length = n;
    this.points.geometry.setDrawRange(0, n);
    position.needsUpdate = tint.needsUpdate = size.needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

const size2 = new THREE.Vector2();
