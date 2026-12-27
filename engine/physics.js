// Collisions, gravity and characters, using the Rapier physics engine.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { withDefaults } from './schema.js';
import { geometry } from './nodes.js';
import { helperOf } from './plants.js';

const MAX_STEP = 1 / 50;
const SKIN = 0.02;
const DOWN = { x: 0, y: -1, z: 0 };
const p = new THREE.Vector3();
const q = new THREE.Quaternion();
const s = new THREE.Vector3();
const m = new THREE.Matrix4();
const box = new THREE.Box3();
const ZERO = { x: 0, y: 0, z: 0 };

/** The slope of the ground, if a character that just moved touched nothing but ground. */
function groundOnly(controller) {
  let slope = null;
  for (let i = 0; i < controller.numComputedCollisions(); i++) {
    const n = controller.computedCollision(i)?.normal1;
    if (!n || n.y < 0.7) return null;
    if (!slope || n.y < slope.y) slope = n;
  }
  return slope;
}

/** The steady spin that turns one rotation into another in h seconds. */
function spinBetween(from, to, h) {
  const d = to.clone().multiply(from.clone().invert());
  if (d.w < 0) d.set(-d.x, -d.y, -d.z, -d.w);
  const sin = Math.hypot(d.x, d.y, d.z);
  if (sin < 1e-9) return ZERO;
  const k = 2 * Math.atan2(sin, d.w) / sin / h;
  return { x: d.x * k, y: d.y * k, z: d.z * k };
}

export const initPhysics = () => RAPIER.init();

export class Physics {
  constructor(gravity) {
    this.gravity = gravity;
    this.world = new RAPIER.World({ x: 0, y: -gravity, z: 0 });
    this.events = new RAPIER.EventQueue(true);
    this.bodies = new Set();
    this.byCollider = new Map();
    this.early = [];
  }

  /** Lets rays find everything that was just placed, so scripts can look around in start(). It takes a tiny step (0 makes Rapier crash). */
  notice() {
    this.world.timestep = 0.001;
    this.world.step(this.events);
    this.events.drainCollisionEvents((...hit) => this.early.push(hit));
  }

  add(object, data) {
    const o = withDefaults('body', data);
    object.node.updateWorldMatrix(true, false);
    object.node.matrixWorld.decompose(p, q, s);
    const kinds = { static: 'fixed', dynamic: 'dynamic', kinematic: 'kinematicVelocityBased', character: 'kinematicPositionBased' };
    const desc = RAPIER.RigidBodyDesc[kinds[o.type] ?? 'fixed']().setTranslation(p.x, p.y, p.z);
    // Characters always stand upright; turning them only turns the picture.
    if (o.type !== 'character') desc.setRotation(q);
    if (o.type === 'dynamic') {
      desc.setGravityScale(o.gravityScale).setCcdEnabled(true);
      if (o.lockRotation) desc.lockRotations();
    }
    const body = {
      object, options: o, rigid: this.world.createRigidBody(desc), collider: null,
      position: p.clone(), rotation: q.clone(), scale: s.clone(),
      velocity: new THREE.Vector3(), walk: new THREE.Vector3(), grounded: false, touching: new Set(), carrier: null,
    };
    if (o.type === 'character') {
      const c = body.controller = this.world.createCharacterController(SKIN);
      c.enableAutostep(0.35, 0.15, false);
      c.enableSnapToGround(0.25);
      c.setMaxSlopeClimbAngle(50 * Math.PI / 180);
      c.setMinSlopeSlideAngle(55 * Math.PI / 180);
      c.setApplyImpulsesToDynamicBodies(true);
      c.setCharacterMass(1);
    }
    this.bodies.add(body);
    this.buildCollider(body);
    return body;
  }

  buildCollider(body) {
    const { options: o, object } = body;
    if (body.collider) {
      for (const c of [body.collider, ...(body.more ?? [])]) { this.byCollider.delete(c.handle); this.world.removeCollider(c, true); }
    }
    const desc = this.shape(body, object.data.mesh)
      .setFriction(o.friction).setRestitution(o.bounce)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      .setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL)
      .setSensor(o.trigger && o.type !== 'character');
    if (o.type === 'dynamic') desc.setMass(o.mass);
    body.collider = this.world.createCollider(desc, body.rigid);
    this.byCollider.set(body.collider.handle, body);
    // A wood is one object with many trunks.
    body.more = (object.node.userData.parts.solids ?? []).flatMap(({ geometry: g, places }) => places.map((place) => {
      const at = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < at.length; i += 3) p.fromBufferAttribute(g.attributes.position, i / 3).applyMatrix4(place).sub(body.position).toArray(at, i);
      const trunk = RAPIER.ColliderDesc.convexHull(at);
      if (!trunk) return null;
      const c = this.world.createCollider(trunk.setFriction(o.friction).setTranslation(0, 0, 0), body.rigid);
      this.byCollider.set(c.handle, body);
      return c;
    }).filter(Boolean));
    if (body.off) this.setSolid(body, false);
  }

  shape(body, mesh) {
    const C = RAPIER.ColliderDesc;
    const x = Math.abs(body.scale.x) || 0.001, y = Math.abs(body.scale.y) || 0.001, z = Math.abs(body.scale.z) || 0.001;
    const wide = Math.max(x, z);
    const look = mesh?.shape ?? 'box';
    let kind = body.options.shape;

    // A character of a given size. A model stands on its own position, other shapes are centred on it.
    const { type, wide: fat, tall } = body.options;
    if (type === 'character' && fat > 0 && tall > 0) return C.capsule(Math.max(0, (tall * y - fat * wide) / 2), fat * wide / 2).setTranslation(0, look === 'model' ? tall * y / 2 : 0, 0);

    const { land, solids } = body.object.node.userData.parts;
    if (land) return C.heightfield(land.nz, land.nx, land.heights, { x: land.size.x, y: 1, z: land.size.z });
    if (solids) return C.ball(0.01).setTranslation(0, -1000, 0);   // the trunks follow in buildCollider

    if (look === 'model') {
      const part = body.object.node.userData.parts.mesh;
      const points = this.points(part, body.object.node);
      // The model says itself what is solid. With "mesh" exactly those parts, so a house can have an open door.
      if (points.own && !(kind === 'mesh' && ['static', 'kinematic'].includes(type))) return C.convexHull(points.vertices) ?? C.cuboid(x / 2, y / 2, z / 2);
      if (kind === 'mesh' && points.vertices.length) {
        return body.options.type === 'static' || body.options.type === 'kinematic'
          ? C.trimesh(points.vertices, points.indices)
          : C.convexHull(points.vertices) ?? C.cuboid(x / 2, y / 2, z / 2);
      }
      if (!box.isEmpty()) {
        // `box` was measured by points(), in this object's own space.
        const c = box.getCenter(new THREE.Vector3()), h = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
        const r = Math.max(h.x, h.z);
        const flat = (n) => Math.max(n, 0.01);
        if (kind === 'sphere') return C.ball(flat(Math.max(h.x, h.y, h.z))).setTranslation(c.x, c.y, c.z);
        if (kind === 'capsule' || (kind === 'auto' && body.options.type === 'character')) return C.capsule(Math.max(0, h.y - r), flat(Math.min(r, Math.max(h.y, 0.01)))).setTranslation(c.x, c.y, c.z);
        return C.cuboid(flat(h.x), flat(h.y), flat(h.z)).setTranslation(c.x, c.y, c.z);
      }
      return C.cuboid(x / 2, y / 2, z / 2);
    }

    if (kind === 'auto') kind = { sphere: 'sphere', capsule: 'capsule', box: 'box', plane: 'plane', cylinder: 'cylinder', cone: 'cone', ramp: 'mesh', torus: 'mesh' }[look] ?? 'box';
    if (kind === 'sphere') return C.ball(Math.max(x, y, z) / 2);
    if (kind === 'capsule') {
      const height = look === 'capsule' ? 2 * y : y;
      return C.capsule(Math.max(0, height / 2 - wide / 2), wide / 2);
    }
    if (kind === 'cylinder') return C.cylinder(y / 2, wide / 2);
    if (kind === 'cone') return C.cone(y / 2, wide / 2);
    if (kind === 'plane') return C.cuboid(x / 2, 0.05, z / 2).setTranslation(0, -0.05, 0);
    if (kind === 'mesh') {
      const g = geometry(look);
      const v = new Float32Array(g.attributes.position.array);
      for (let i = 0; i < v.length; i += 3) { v[i] *= body.scale.x; v[i + 1] *= body.scale.y; v[i + 2] *= body.scale.z; }
      const hollow = look === 'torus' && body.options.type !== 'dynamic';
      const index = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: v.length / 3 }, (_, i) => i);
      return hollow ? C.trimesh(v, index) : C.convexHull(v) ?? C.cuboid(x / 2, y / 2, z / 2);
    }
    if (look === 'capsule') return C.cuboid(x / 2, y, z / 2);
    return C.cuboid(x / 2, y / 2, z / 2);
  }

  /** All model vertices in the object's own space with its scale applied. Also measures `box`. */
  points(part, node) {
    const vertices = [], indices = [];
    box.makeEmpty();
    if (!part) return { vertices: new Float32Array(), indices: new Uint32Array() };
    node.updateWorldMatrix(true, true);
    node.matrixWorld.decompose(p, q, s);
    const toLocal = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)).invert();
    const v = new THREE.Vector3(), all = [];
    const visit = (o, helper) => { helper = helperOf(o.name) ?? helper; if (o.isMesh) all.push({ o, helper }); for (const c of o.children) visit(c, helper); };
    visit(part, null);
    const own = all.some((a) => a.helper === 'solid');
    all.filter((a) => a.helper === (own ? 'solid' : null)).forEach(({ o }) => {
      const start = vertices.length / 3;
      const pos = o.geometry.attributes.position;
      m.multiplyMatrices(toLocal, o.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        o.getVertexPosition(i, v).applyMatrix4(m);
        box.expandByPoint(v);
        vertices.push(v.x, v.y, v.z);
      }
      const index = o.geometry.index;
      for (let i = 0; i < (index ? index.count : pos.count); i++) indices.push(start + (index ? index.getX(i) : i));
    });
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), own };
  }

  remove(body) {
    if (!this.bodies.delete(body)) return;
    for (const c of [body.collider, ...(body.more ?? [])]) this.byCollider.delete(c.handle);
    if (body.controller) this.world.removeCharacterController(body.controller);
    this.world.removeRigidBody(body.rigid);
    for (const other of body.touching) other.touching.delete(body);
  }

  step(dt, emit) {
    if (dt <= 0) return;
    const report = (h1, h2, started) => {
      const a = this.byCollider.get(h1), b = this.byCollider.get(h2);
      if (a && b) this.touch(a, b, started, emit);
    };
    for (const hit of this.early.splice(0)) report(...hit);
    this.readScripts();
    const steps = Math.ceil(dt / MAX_STEP);
    const h = dt / steps;
    for (let i = 1; i <= steps; i++) {
      const moving = [...this.bodies].filter((b) => b.target);
      for (const b of moving) {
        b.stepFrom = { p: new THREE.Vector3().lerpVectors(b.from, b.target, (i - 1) / steps), q: new THREE.Quaternion().slerpQuaternions(b.fromTurn, b.turn, (i - 1) / steps) };
        b.stepTo = { p: new THREE.Vector3().lerpVectors(b.from, b.target, i / steps), q: new THREE.Quaternion().slerpQuaternions(b.fromTurn, b.turn, i / steps) };
      }
      // Characters go first, while platforms have no velocity. Rapier's character controller would
      // otherwise add its own guess at riding along, which slips. walk() carries riders exactly.
      for (const b of this.bodies) if (b.controller) this.walk(b, h, emit);
      for (const b of moving) {
        b.rigid.setLinvel(p.subVectors(b.stepTo.p, b.stepFrom.p).divideScalar(h), true);
        b.rigid.setAngvel(spinBetween(b.stepFrom.q, b.stepTo.q, h), true);
      }
      this.world.timestep = h;
      this.world.step(this.events);
      for (const b of moving) {
        b.rigid.setLinvel(ZERO, true);
        b.rigid.setAngvel(ZERO, true);
        b.rigid.setTranslation(b.stepTo.p, true);
        b.rigid.setRotation(b.stepTo.q, true);
      }
      this.events.drainCollisionEvents(report);
    }
    this.writeNodes();
  }

  touch(a, b, started, emit) {
    const trigger = a.collider.isSensor() || b.collider.isSensor();
    // Solid hits on a character are reported by walk(), which knows about them more reliably.
    if (!trigger && (a.controller || b.controller)) return;
    if (started) { a.touching.add(b); b.touching.add(a); } else { a.touching.delete(b); b.touching.delete(a); }
    emit(a.object, b.object, trigger, started);
  }

  /** Pick up anything scripts moved since the last frame. */
  readScripts() {
    for (const b of this.bodies) {
      b.object.node.updateWorldMatrix(true, false);
      b.object.node.matrixWorld.decompose(p, q, s);
      b.target = null;
      if (s.distanceToSquared(b.scale) > 1e-8) { b.scale.copy(s); this.buildCollider(b); }
      const moved = p.distanceToSquared(b.position) > 1e-10;
      const turned = 1 - Math.abs(q.dot(b.rotation)) > 1e-9;
      if (!moved && !turned) continue;
      if (b.options.type === 'kinematic') {
        b.from = b.position.clone(); b.target = p.clone();
        b.fromTurn = b.rotation.clone(); b.turn = q.clone();
      } else {
        if (moved) b.rigid.setTranslation(p, true);
        if (turned && !b.controller) b.rigid.setRotation(q, true);
      }
      b.position.copy(p);
      b.rotation.copy(q);
    }
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  setSolid(body, on) {
    body.off = !on;
    for (const c of [body.collider, ...(body.more ?? [])]) c.setEnabled(on);
    if (!on) for (const other of body.touching) { other.touching.delete(body); body.touching.delete(other); }
  }

  walk(b, h, emit) {
    if (b.off) return;
    const c = b.controller, now = b.rigid.translation();
    // Who stands still on something that stays where it is, stays there too. Five times a second it is worked out anyway, in case something has changed.
    const { rest } = b;
    if (rest && (rest.left -= h) > 0 && !b.walk.x && !b.walk.z && b.velocity.y <= 0 && Math.hypot(rest.x - now.x, rest.y - now.y, rest.z - now.z) < 1e-3 && this.bodies.has(rest.on) && !rest.on.off) { b.velocity.set(0, 0, 0); return; }
    b.rest = null;
    b.velocity.x = b.walk.x;
    b.velocity.z = b.walk.z;
    b.velocity.y = Math.max(-60, b.velocity.y - this.gravity * b.options.gravityScale * h);
    const rising = b.velocity.y > 0;
    if (rising) c.disableSnapToGround(); else c.enableSnapToGround(0.25);
    const move = { x: b.velocity.x * h, y: b.velocity.y * h, z: b.velocity.z * h };
    const at = b.rigid.translation();
    // Ride along: go exactly where the platform takes this spot, unless something else is in the way.
    let ride = ZERO;
    const carrier = b.carrier;
    if (carrier?.target && this.bodies.has(carrier)) {
      const { stepFrom, stepTo } = carrier;
      p.copy(at).sub(stepFrom.p).applyQuaternion(q.copy(stepFrom.q).invert()).applyQuaternion(stepTo.q).add(stepTo.p).sub(at);
      c.disableSnapToGround();
      c.computeColliderMovement(b.collider, p, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, (other) => other.handle !== carrier.collider.handle);
      ride = c.computedMovement();
      if (!rising) c.enableSnapToGround(0.25);
    }
    // Some things do not stop this character: see passThrough.
    const solid = b.passes?.length ? (other) => !this.byCollider.get(other.handle)?.object.tags.some((t) => b.passes.includes(t)) : undefined;
    c.computeColliderMovement(b.collider, move, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, solid);
    let go = c.computedMovement();
    // Now and then it refuses to move for one frame, just because it touches the ground. Then try again along the ground, a hair higher.
    if (!rising && Math.hypot(go.x, go.z) < Math.hypot(move.x, move.z) * 0.97) {
      const n = groundOnly(c);
      if (n) {
        const into = move.x * n.x + move.y * n.y + move.z * n.z;
        c.computeColliderMovement(b.collider, { x: move.x - n.x * into, y: move.y - n.y * into + 0.006, z: move.z - n.z * into }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, solid);
        go = c.computedMovement();
      }
    }
    b.rigid.setNextKinematicTranslation({ x: at.x + go.x + ride.x, y: at.y + go.y + ride.y, z: at.z + go.z + ride.z });
    b.grounded = c.computedGrounded() && !rising;
    if (b.grounded && b.velocity.y < 0) b.velocity.y = 0;
    if (rising && go.y < move.y * 0.2) b.velocity.y = 0; // bumped its head

    const hits = new Set();
    for (let i = 0; i < c.numComputedCollisions(); i++) {
      const hit = c.computedCollision(i);
      const other = hit?.collider && this.byCollider.get(hit.collider.handle);
      if (other) hits.add(other);
    }
    b.carrier = null;
    if (b.grounded) {
      const shape = b.collider.shape;
      const half = (shape.halfHeight ?? 0) + (shape.radius ?? shape.halfExtents?.y ?? 0.5);
      const under = this.cast(b.collider.translation(), DOWN, half + 0.35, b);
      if (under) hits.add(under.body);
      if (under?.body.options.type === 'static' && Math.hypot(go.x, go.y, go.z) < 1e-5 && !b.walk.x && !b.walk.z) b.rest = { x: at.x, y: at.y, z: at.z, on: under.body, left: 0.2 };
      // Near an edge the ray can miss, so fall back to whatever is being touched.
      b.carrier = under ? (under.body.options.type === 'kinematic' ? under.body : null) : [...hits].find((x) => x.options.type === 'kinematic') ?? null;
    }
    for (const other of hits) if (!b.touching.has(other)) { b.touching.add(other); other.touching.add(b); emit(b.object, other.object, false, true); }
    for (const other of [...b.touching]) {
      if (other.collider.isSensor() || hits.has(other)) continue;
      b.touching.delete(other); other.touching.delete(b);
      emit(b.object, other.object, false, false);
    }
  }

  writeNodes() {
    for (const b of this.bodies) {
      if (b.options.type === 'static' || (b.options.type === 'dynamic' && b.rigid.isSleeping())) continue;
      const node = b.object.node;
      p.copy(b.rigid.translation());
      if (b.controller) node.getWorldQuaternion(q); else q.copy(b.rigid.rotation());
      b.position.copy(p);
      b.rotation.copy(q);
      if (b.options.type === 'kinematic') continue;
      if (node.parent?.parent) {
        m.compose(p, q, b.scale).premultiply(node.parent.matrixWorld.clone().invert());
        m.decompose(node.position, node.quaternion, s);
      } else {
        node.position.copy(p);
        if (!b.controller) node.quaternion.copy(q);
      }
    }
  }

  cast(from, direction, distance, ignore) {
    const length = Math.hypot(direction.x, direction.y, direction.z) || 1;
    const ray = new RAPIER.Ray(from, { x: direction.x / length, y: direction.y / length, z: direction.z / length });
    const hit = this.world.castRayAndGetNormal(ray, distance, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, ignore?.rigid);
    const body = hit && this.byCollider.get(hit.collider.handle);
    return body ? { body, distance: hit.timeOfImpact, point: ray.pointAt(hit.timeOfImpact), normal: hit.normal } : null;
  }

  free() {
    this.events.free();
    this.world.free();
  }
}
