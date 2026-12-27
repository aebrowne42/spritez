// What happens to a skeleton on top of its main animation: other animations for some limbs only (the arms shoot while the legs
// run), bones that a script bends, and loose things such as a cape or a tail that swing by themselves.
import * as THREE from 'three';

const DEG = Math.PI / 180, ONE = new THREE.Vector3(1, 1, 1);
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), m1 = new THREE.Matrix4(), turn = new THREE.Euler(0, 0, 0, 'YXZ');
const clean = (name) => THREE.PropertyBinding.sanitizeNodeName(name);

/** How a bone is turned, seen from the model. */
function turnedIn(node, top, out) {
  out.identity();
  for (let o = node; o && o !== top; o = o.parent) out.premultiply(o.quaternion);
  return out;
}

export class Limbs {
  constructor(group, model) {
    this.group = group;
    this.model = model;
    this.touched = new Set();   // bones that are not where the main animation left them
    this.layers = new Map();    // bone name -> what plays from there on
    this.chains = [];
    model.traverse((o) => { if (loose(o) && !loose(o.parent)) this.chains.push(chainFrom(o, model)); });
  }

  /** Remember how the main animation has this bone. It is put back before the next frame, so nothing adds up. */
  keep(node) {
    if (this.touched.has(node)) return;
    this.touched.add(node);
    const b = (node.userData.calm ??= { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() });
    b.p.copy(node.position); b.q.copy(node.quaternion); b.s.copy(node.scale);
  }
  restore() {
    for (const n of this.touched) { const b = n.userData.calm; n.position.copy(b.p); n.quaternion.copy(b.q); n.scale.copy(b.s); }
    this.touched.clear();
  }

  /** Plays a clip on one bone and everything that hangs on it. No clip: back to what the rest of the body does. */
  play(clip, only, { loop, fade, fadeOut = fade, speed, again }) {
    const from = this.model.getObjectByName(clean(only));
    if (!from) { console.warn(`This model has no part called "${only}"`); return false; }
    if (!this.layers.has(only)) this.layers.set(only, { from, voices: [] });
    const { voices } = this.layers.get(only), top = voices.at(-1);
    if (!clip) { for (const v of voices) { v.ending = true; v.fadeOut = fadeOut; } return true; }
    if (top?.clip === clip && !top.ending && !again) { top.speed = speed; return true; }
    voices.push({ clip, loop, fade, fadeOut, speed, time: 0, amount: fade > 0 ? 0 : 1, ending: false, tracks: tracksFor(clip, from, this.model) });
    return true;
  }

  /** After the main animation moved everything. */
  apply(dt) {
    for (const { from, voices } of this.layers.values()) {
      for (const v of voices) {
        v.time += dt * v.speed;
        const long = v.clip.duration;
        if (v.loop) v.time = ((v.time % long) + long) % long; else if (v.time >= long) { v.time = long; v.ending = true; }
        v.amount += v.ending ? -(v.fadeOut > 0 ? dt / v.fadeOut : 1) : v.fade > 0 ? dt / v.fade : 1;
        v.amount = Math.max(0, Math.min(1, v.amount));
      }
      // One that is fully there hides the ones below it.
      let first = 0;
      voices.forEach((v, i) => { if (v.amount >= 1 && !v.ending) first = i; });
      voices.splice(0, first);
      for (let i = voices.length - 1; i >= 0; i--) if (voices[i].ending && voices[i].amount <= 0) voices.splice(i, 1);
      for (const v of voices) this.pose(v, from);
    }
  }

  pose({ tracks, time, amount }, from) {
    const k = amount * amount * (3 - 2 * amount);
    if (k <= 0) return;
    for (const { node, prop, sampler } of tracks.own) {
      this.keep(node);
      const value = sampler.evaluate(time);
      if (prop === 'quaternion') {
        q1.fromArray(value);
        // The first bone keeps the direction it has in its own animation, however the hips move. So an archer's aim stays steady on running legs.
        if (node === from) { q2.identity(); for (const up of tracks.above) q2.multiply(up.sampler ? q3.fromArray(up.sampler.evaluate(time)) : up.rest); q1.premultiply(q2).premultiply(turnedIn(from.parent, this.model, q2).invert()); }
        node.quaternion.slerp(q1, k);
      } else node[prop].lerp(v1.fromArray(value), k);
    }
  }

  /** Turns a bone on top of the animation, in degrees, seen from the model: x nods, y looks left and right, z tilts. */
  bend(node, x, y, z) {
    this.keep(node);
    turnedIn(node.parent, this.group, q2);
    q1.setFromEuler(turn.set(x * DEG, y * DEG, z * DEG));
    node.quaternion.premultiply(q3.copy(q2).invert().multiply(q1).multiply(q2));
  }

  /** Loose bones: they hang down, lag behind and fly up. Called when everything else is in place. */
  swing(dt, wind = null) {
    if (!this.chains.length || dt <= 0) return;
    this.group.updateWorldMatrix(true, true);
    const floor = this.group.getWorldPosition(v1).y + 0.03;
    for (const c of this.chains) swingChain(c, dt, floor, wind);
  }
}

/** The moving parts of a clip that belong to a bone and what hangs on it, and what turns the bones above it. */
function tracksFor(clip, from, model) {
  const known = (clip.limbTracks ??= new WeakMap());
  if (known.has(from)) return known.get(from);
  const own = [], turns = new Map();
  for (const track of clip.tracks) {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name), node = model.getObjectByName(nodeName);
    if (!node || !['quaternion', 'position', 'scale'].includes(propertyName)) continue;
    let inside = false;
    for (let o = node; o; o = o.parent) if (o === from) inside = true;
    if (inside) own.push({ node, prop: propertyName, sampler: track.createInterpolant() }); else if (propertyName === 'quaternion') turns.set(node, track.createInterpolant());
  }
  const above = [];
  for (let o = from.parent; o && o !== model; o = o.parent) above.unshift({ sampler: turns.get(o) ?? null, rest: (o.userData.start ??= o.quaternion.clone()) });
  known.set(from, { own, above });
  return known.get(from);
}

// ---------------------------------------------------------------- loose bones

/** Bones whose name starts with "Swing" hang loosely: a cape, a tail, a chain. Their blue side (+Z) points away from the body. */
const loose = (o) => !!o && /^swing(?![a-z])/i.test(o.name);

function chainFrom(first, model) {
  const holder = first.parent, links = [];
  model.updateWorldMatrix(true, true);
  const inHolder = m1.copy(holder.matrixWorld).invert().clone();
  for (let node = first; node; node = node.children.find(loose)) {
    const next = node.children.find(loose), tip = next ? next.position.clone() : links.length ? links.at(-1).tip.clone() : new THREE.Vector3(0, -0.2, 0);
    const place = inHolder.clone().multiply(node.matrixWorld);
    links.push({ node, tip, rest: node.quaternion.clone(), restTip: tip.clone().applyMatrix4(place), out: new THREE.Vector3(0, 0, 1).transformDirection(place), at: new THREE.Vector3(), was: new THREE.Vector3(), speed: new THREE.Vector3(), known: false });
  }
  return { holder, links };
}

const GRAVITY = 18, DRAG = 3.4, CALM = 7, HIGHEST = 0.12;   // CALM: how fast it stops swinging. HIGHEST: 0 is level, 1 straight up
function swingChain({ holder, links }, dt, floor, wind) {
  const steps = Math.max(1, Math.min(4, Math.ceil(dt / 0.02))), h = dt / steps;   // when time stands still (dt 0), it hangs on as it is
  for (let s = 1; s <= steps; s++) {
    for (const [i, l] of links.entries()) {
      const { node } = l, up = node.parent;
      up.matrixWorld.decompose(v2, q1, v3);
      const head = v4.copy(node.position).applyMatrix4(up.matrixWorld), scale = v3.y, long = l.tip.length() * scale;
      const restTurn = q2.copy(q1).multiply(l.rest);
      const target = v1.copy(l.restTip).applyMatrix4(holder.matrixWorld);
      if (!l.known || l.at.distanceToSquared(target) > 9) { l.at.copy(target); l.was.copy(head); l.speed.set(0, 0, 0); l.known = true; }
      // How fast the place it hangs from moves. It is dragged along a little, or it would whip around.
      const carried = v3.copy(head).sub(l.was).multiplyScalar(dt > 0 ? 1 / dt : 0).clampLength(0, 14);
      if (s === steps) l.was.copy(head);
      const calm = 1 - Math.exp(-CALM * h);
      l.speed.x += (carried.x - l.speed.x) * calm; l.speed.y += (carried.y - l.speed.y) * calm * (l.speed.y > carried.y ? 1 : 0.15); l.speed.z += (carried.z - l.speed.z) * calm;   // falling is not slowed down
      l.speed.y -= GRAVITY * h;
      const still = 1 - Math.exp(-DRAG * h);
      l.speed.x += ((wind?.x ?? 0) - l.speed.x) * still; l.speed.y -= l.speed.y * still; l.speed.z += ((wind?.z ?? 0) - l.speed.z) * still;
      const next = v3.copy(l.at).addScaledVector(l.speed, h);
      // Not through the back it hangs on, not above it, and not into the floor.
      const out = v2.copy(l.out).transformDirection(holder.matrixWorld);
      const inside = (next.x - target.x) * out.x + (next.y - target.y) * out.y + (next.z - target.z) * out.z;
      if (inside < 0) next.addScaledVector(out, -inside);
      next.sub(head).normalize();
      if (next.y > HIGHEST) { next.y = HIGHEST; next.normalize(); }
      next.multiplyScalar(long).add(head);
      if (next.y < floor) next.y = floor;
      if (h > 0) l.speed.copy(next).sub(l.at).divideScalar(h).clampLength(0, 14);
      l.at.copy(next);
      // Turn the bone so that its end is there.
      const now = v2.copy(l.tip).applyQuaternion(restTurn).normalize();
      q3.setFromUnitVectors(now, next.sub(head).normalize()).multiply(restTurn);
      node.quaternion.copy(q1.invert().multiply(q3));
      node.updateMatrix();
      node.matrixWorld.multiplyMatrices(up.matrixWorld, node.matrix);
      if (i === links.length - 1) for (const c of node.children) c.updateWorldMatrix(false, true);
    }
  }
}
