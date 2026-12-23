// Shapes made to measure: with softly rounded edges, and a picture that is the same size on every wall.
// They are made in the real size of the object and then divided by its scale, because three.js multiplies by it again.
import * as THREE from 'three';

const STEPS = 3;   // corners in one rounded edge

/** A box with rounded edges: points near an edge are pulled onto a small ball in the corner. */
function box(w, h, d, bevel) {
  const r = Math.min(bevel, w / 2.2, h / 2.2, d / 2.2), all = r > 0 ? STEPS * 2 + 1 : 1;
  const g = new THREE.BoxGeometry(1, 1, 1, all, all, all).toNonIndexed(), p = g.attributes.position, n = g.attributes.normal;
  const half = [w / 2, h / 2, d / 2], v = [0, 0, 0], out = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    [p.getX(i), p.getY(i), p.getZ(i)].forEach((c, a) => {
      if (!r) { v[a] = c * half[a] * 2; return; }
      const step = Math.round((c + 0.5) * all), bend = (k) => r * (1 - Math.tan(Math.PI / 4 * (1 - k / STEPS)));
      v[a] = step <= STEPS ? -half[a] + bend(step) : half[a] - bend(all - step);
    });
    if (r) {
      const inner = v.map((c, a) => Math.max(r - half[a], Math.min(half[a] - r, c)));
      out.set(v[0] - inner[0], v[1] - inner[1], v[2] - inner[2]).normalize();
      n.setXYZ(i, out.x, out.y, out.z);
      p.setXYZ(i, inner[0] + out.x * r, inner[1] + out.y * r, inner[2] + out.z * r);
    } else p.setXYZ(i, ...v);
  }
  return g;
}

/** A pillar or disc with rounded rims. */
function cylinder(w, h, d, bevel) {
  const radius = 0.5, big = Math.max(w, d), rx = Math.min(bevel, h / 2.2, big / 2.2) / big, ry = rx * big, points = [new THREE.Vector2(0, -h / 2)];
  if (rx > 0) {
    for (let i = 0; i <= STEPS; i++) { const a = i / STEPS * Math.PI / 2; points.push(new THREE.Vector2(radius - rx + Math.sin(a) * rx, -h / 2 + ry - Math.cos(a) * ry)); }
    for (let i = 0; i <= STEPS; i++) { const a = i / STEPS * Math.PI / 2; points.push(new THREE.Vector2(radius - rx + Math.cos(a) * rx, h / 2 - ry + Math.sin(a) * ry)); }
  } else for (const [x, y] of [[radius, -h / 2], [radius, -h / 2], [radius, h / 2], [radius, h / 2]]) points.push(new THREE.Vector2(x, y));
  points.push(new THREE.Vector2(0, h / 2));
  const g = new THREE.LatheGeometry(points, big > 4 ? 80 : 40).scale(w, 1, d).toNonIndexed();
  if (!rx) g.computeVertexNormals();
  g.userData.around = big * Math.PI;   // so the picture can be rolled around it without a seam
  return g;
}

/**
 * Lays the picture over a shape at the same size everywhere. Neighbours line up, because it counts from the middle of the world.
 * But a side that fits a whole number of pictures starts at its own corner: a crate of 1 m with pictures of 1 m shows exactly one.
 */
function wrap(g, size, group, measure) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2), round = g.userData.around;
  const from = group.position.clone().applyQuaternion(group.quaternion.clone().invert());
  measure.forEach((long, k) => { if (Math.abs(long / size - Math.round(long / size)) < 0.01) from.setComponent(k, long / 2); });
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const times = round && Math.max(1, Math.round(round / size));   // whole pictures around a pillar
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a);
    b.cross(c);   // which way this triangle faces
    const x = Math.abs(b.x), y = Math.abs(b.y), z = Math.abs(b.z);
    for (let k = i; k < i + 3; k++) {
      a.fromBufferAttribute(p, k).add(from);
      if (times && y < Math.hypot(x, z)) { uv[k * 2] = g.attributes.uv.getX(k) * times; uv[k * 2 + 1] = a.y / size; continue; }
      const flat = y >= x && y >= z;
      uv[k * 2] = (flat ? a.x : x > z ? (b.x > 0 ? -a.z : a.z) : (b.z > 0 ? a.x : -a.x)) / size;   // never mirrored, so words stay readable
      uv[k * 2 + 1] = (flat ? (b.y > 0 ? -a.z : a.z) : a.y) / size;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function roundedShape(m, group, plain) {
  const s = group.scale, size = [Math.abs(s.x) || 1, Math.abs(s.y) || 1, Math.abs(s.z) || 1];
  const g = m.shape === 'box' ? box(...size, m.bevel) : m.shape === 'cylinder' ? cylinder(...size, m.bevel) : (plain.index ? plain.toNonIndexed() : plain.clone()).scale(...size);
  if (m.texture && m.tile > 0) wrap(g, m.tile, group, size);
  const p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, p.getX(i) / size[0], p.getY(i) / size[1], p.getZ(i) / size[2]);
    v.set(n.getX(i) * size[0], n.getY(i) * size[1], n.getZ(i) * size[2]).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  return g;
}
