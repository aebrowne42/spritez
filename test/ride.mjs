// Runs only the physics, without the app: does a character stay put on a moving platform at any frame rate?
import * as THREE from 'three';
import { Physics, initPhysics } from '../engine/physics.js';

await initPhysics();
const thing = (scene, position, scale, mesh) => {
  const node = new THREE.Group();
  node.position.set(...position); node.scale.set(...scale); scene.add(node);
  node.userData = { parts: {} };
  return { node, data: { mesh }, position: node.position };
};

export function ride({ dts, move, seconds = 3 }) {
  const scene = new THREE.Scene();
  const physics = new Physics(20);
  const lift = thing(scene, [20, 0.5, 0], [3, 1, 3], { shape: 'box' });
  const rider = thing(scene, [20, 2.1, 0], [1, 1, 1], { shape: 'capsule' });
  physics.add(lift, { type: 'kinematic' });
  const body = physics.add(rider, { type: 'character' });
  let t = 0, landed = null, airborne = 0, frames = 0;
  // Where the rider stands on the platform, turning with it.
  const gap = () => rider.position.clone().sub(lift.position).applyQuaternion(lift.node.quaternion.clone().invert());
  while (t < seconds) {
    const dt = dts[frames++ % dts.length];
    t += dt;
    const v = move(t);
    if (v[3]) lift.node.rotation.y = v[3];
    lift.position.set(20 + v[0], 0.5 + v[1], v[2]);
    physics.step(dt, () => {});
    if (t > 0.6) { landed ??= gap(); if (!body.grounded) airborne++; }
  }
  const slip = gap().sub(landed);
  physics.free();
  return { x: slip.x, y: slip.y, z: slip.z, airborne };
}

const rates = { '144 fps': [1 / 144], '60 fps': [1 / 60], '30 fps': [1 / 30], uneven: [0.004, 0.016, 0.05, 0.009, 0.1, 0.007] };
const paths = {
  sideways: (t) => [t, 0, 0],
  'back and forth': (t) => [2 - 2 * Math.cos(t * 2), 0, 0],
  'up and down': (t) => [0, 1.5 - 1.5 * Math.cos(t * 2), 0],
  diagonal: (t) => [t, t * 0.7, -t],
  'downhill fast': (t) => { const s = Math.max(0, t - 0.5); return [s * 3, -s * 4, 0]; },
  'turning and moving': (t) => [1 - Math.cos(t), 0, 0, t],
};
let bad = 0;
for (const [path, move] of Object.entries(paths)) for (const [rate, dts] of Object.entries(rates)) {
  const r = ride({ dts, move });
  const ok = Math.max(Math.abs(r.x), Math.abs(r.y), Math.abs(r.z)) < 0.03;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${path}, ${rate}: slip ${r.x.toFixed(3)} ${r.y.toFixed(3)} ${r.z.toFixed(3)}, airborne frames ${r.airborne}`);
}
process.exitCode = bad ? 1 : 0;
