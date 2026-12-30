import * as THREE from 'three';

export type P2 = readonly [number, number];

/** A closed outline running anticlockwise, with the outward normal at every point. */
export interface Outline { points: P2[]; normals: P2[] }

/** Rounded rectangle centred on (cx, cy). With r equal to half the height it becomes a pill. */
export function roundedOutline(w: number, h: number, r: number, cx = 0, cy = 0, steps = 14): Outline {
  const points: P2[] = [], normals: P2[] = [];
  const corners: [number, number, number][] = [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 1], [-w / 2 + r, -h / 2 + r, 2], [w / 2 - r, -h / 2 + r, 3]];
  for (const [x, y, q] of corners)
    for (let i = 0; i <= steps; i++) {
      const a = (q + i / steps) * (Math.PI / 2);
      points.push([cx + x + Math.cos(a) * r, cy + y + Math.sin(a) * r]);
      normals.push([Math.cos(a), Math.sin(a)]);
    }
  return { points, normals };
}

export const toShape = (o: Outline): THREE.Shape => new THREE.Shape(o.points.map(([x, y]) => new THREE.Vector2(x, y)));
export const toPath = (o: Outline): THREE.Path => new THREE.Path(o.points.map(([x, y]) => new THREE.Vector2(x, y)));

/** Run a moulding around an outline. The profile lists (outward, up) pairs from the inside out; the outline lies in XY and "up" is +Z. */
export function moulding(o: Outline, profile: P2[]): THREE.BufferGeometry {
  const n = o.points.length, m = profile.length;
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  let run = 0;
  for (let i = 0; i <= n; i++) {
    const [x, y] = o.points[i % n], [nx, ny] = o.normals[i % n];
    if (i > 0) { const [px, py] = o.points[i - 1]; run += Math.hypot(x - px, y - py); }
    profile.forEach(([out, up], j) => { position.push(x + nx * out, y + ny * out, up); uv.push(run, j / (m - 1)); });
  }
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j, b = a + m;
      index.push(a, b + 1, b, a, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  weldSeam(g, m, n);
  return g;
}

/** Average the normals where a loop closes, so no line shows there. */
function weldSeam(g: THREE.BufferGeometry, m: number, n: number): void {
  const normal = g.getAttribute('normal');
  for (let j = 0; j < m; j++) {
    const a = new THREE.Vector3().fromBufferAttribute(normal, j).add(new THREE.Vector3().fromBufferAttribute(normal, n * m + j)).normalize();
    normal.setXYZ(j, a.x, a.y, a.z);
    normal.setXYZ(n * m + j, a.x, a.y, a.z);
  }
}

/** Half-round profile for beads, pipes and rims. */
export const bead = (w: number, h: number, steps = 8): P2[] =>
  Array.from({ length: steps + 1 }, (_, i) => { const a = Math.PI * (1 - i / steps); return [(Math.cos(a) * w) / 2, Math.sin(a) * h] as const; });

export function lathe(points: P2[], segments = 48): THREE.BufferGeometry {
  return new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), segments);
}

/** Merge geometries that share a material. Every input keeps only position, normal and uv. */
export function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  for (const g of parts) {
    const base = position.length / 3;
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), t = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) index.push(base + i);
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(index);
  return out;
}

/** Place a geometry: move, turn (radians) and scale in one go. */
export function put(g: THREE.BufferGeometry, at: [number, number, number], turn: [number, number, number] = [0, 0, 0], scale: number | [number, number, number] = 1): THREE.BufferGeometry {
  const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
  return g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), s));
}

/** A round bar between two points. */
export function rod(from: [number, number, number], to: [number, number, number], r: number, segments = 10): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const g = new THREE.CylinderGeometry(r, r, a.distanceTo(b), segments, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

/** A box whose edges catch the light. */
export function block(w: number, h: number, d: number, r = 0.004): THREE.BufferGeometry {
  const o = roundedOutline(w - 0.0001, h - 0.0001, Math.min(r, w / 2.01, h / 2.01), 0, 0, 3);
  const g = new THREE.ExtrudeGeometry(toShape(o), { depth: d - r * 2, bevelEnabled: true, bevelThickness: r, bevelSize: r * 0.9, bevelOffset: -r * 0.9, bevelSegments: 2, curveSegments: 4 });
  return g.translate(0, 0, -d / 2 + r);
}
