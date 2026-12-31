import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { charts, GRID, LAMPS, SHEET } from '../../web/src/stage/light.ts';
import { buildRoom, SEAT_Y, TABLE_Y, TALL, WIDE, type Layout } from '../../web/src/stage/room.ts';

export const LAYOUTS: Layout[] = [WIDE, TALL];

/** The room paints its own wood and wool, which nobody has to see here. This is as much of a canvas as that takes. */
function pretendCanvas(): void {
  const pixels = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  const pen = new Proxy({}, { get: (_, name) => (name === 'createImageData' ? pixels : name === 'getImageData' ? (_x: number, _y: number, w: number, h: number) => pixels(w, h) : () => {}), set: () => true });
  (globalThis as { document?: unknown }).document ??= { createElement: () => ({ width: 1, height: 1, getContext: () => pen }) };
}

/** What a point of the light sheet lies on. */
export interface Texels { count: number; index: Int32Array; at: Float32Array; normal: Float32Array; chart: Uint8Array }
export interface Scene {
  layout: Layout;
  /** Nine numbers a triangle, and how much red, green and blue light it throws back. */
  corners: Float32Array;
  albedo: Float32Array;
  /** Triangles from here on are the two people, who only count for the light on the room. */
  people: number;
  texels: Texels;
  lamps: LampPlan;
  /** Changes whenever the room changes in a way that light would notice. */
  room: string;
}
export interface LampPlan {
  key: number[]; keyAim: number[]; keyCone: [number, number];
  bulb: number[]; shade: number[]; sconces: number[][];
  sky: { x: number; y: number; w: number; h: number; z: number };
  seats: { at: number[]; aim: number[] }[]; seatCone: [number, number];
}

/** The average of the walnut that the room paints, in linear light. */
const WALNUT = [0.2, 0.073, 0.028];

export function room(layout: Layout): Scene {
  pretendCanvas();
  const { group, landscape, lampAt, sconcesAt, stands } = buildRoom(layout);
  group.updateMatrixWorld(true);
  const corners: number[] = [], albedo: number[] = [], shade: number[] = [];
  const index = new Int32Array(SHEET.w * SHEET.h).fill(-1), at: number[] = [], normal: number[] = [], chart: number[] = [], depth: number[] = [];
  const hash = createHash('sha256');
  const note = (values: ArrayLike<number>) => hash.update(Int32Array.from(values, (v) => Math.round(v * 2000)));
  const skip = new Set<THREE.Object3D>([landscape.mesh]);
  for (const s of stands) s.traverse((o) => skip.add(o));

  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || skip.has(o) || o.material instanceof THREE.MeshBasicMaterial) return;
    const m = o.material as THREE.MeshStandardMaterial, g = o.geometry as THREE.BufferGeometry;
    const p = g.getAttribute('position').clone().applyMatrix4(o.matrixWorld), n = g.getAttribute('normal').clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(o.matrixWorld)), uv1 = g.getAttribute('uv1');
    const colour = m.color.toArray().map((c, i) => c * (m.map ? WALNUT[i] : 1) * (m.metalness > 0.5 ? 0.6 : 1));
    const glows = m.emissiveIntensity > 0 && m.emissive.r > 0;
    note(p.array); note(colour);
    if (uv1) note(uv1.array);
    const count = g.index ? g.index.count : p.count, corner = (i: number) => (g.index ? g.index.getX(i) : i);
    for (let i = 0; i < count; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
      const tri = [a, b, c].flatMap((k) => [p.getX(k), p.getY(k), p.getZ(k)]);
      corners.push(...tri); albedo.push(...colour);
      if (glows) shade.push(...tri);
      if (uv1) paint([a, b, c], p, n, uv1);
    }
  });

  /** Find out which points of the sheet a triangle covers, and where in the room they are. */
  function paint([a, b, c]: number[], p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, n: typeof p, uv: typeof p): void {
    const [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap((k) => [uv.getX(k) * SHEET.w - 0.5, uv.getY(k) * SHEET.h - 0.5]);
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) return;
    for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.02)); y <= Math.max(ay, by, cy) + 0.02; y++)
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.02)); x <= Math.max(ax, bx, cx) + 0.02; x++) {
        const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area, v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area, w = 1 - u - v;
        if (u < -0.02 || v < -0.02 || w < -0.02) continue;
        const mix = (from: typeof p, k: number) => from.getComponent(a, k) * u + from.getComponent(b, k) * v + from.getComponent(c, k) * w;
        const spot = [mix(p, 0), mix(p, 1), mix(p, 2)], out = new THREE.Vector3(mix(n, 0), mix(n, 1), mix(n, 2)).normalize();
        const cell = y * SHEET.w + x, front = out.z * 10 + spot[2];
        let slot = index[cell];
        // The wood panels share their place with the wall behind them. What is in front gets it.
        if (slot >= 0 && depth[slot] >= front) continue;
        if (slot < 0) { slot = index[cell] = depth.length; depth.push(0); chart.push(charts.findIndex(([, [l, t, cw, ch]]) => x >= l && x < l + cw && y >= t && y < t + ch)); }
        depth[slot] = front;
        for (let k = 0; k < 3; k++) { at[slot * 3 + k] = spot[k]; normal[slot * 3 + k] = out.getComponent(k); }
      }
  }

  // Two people sit in the chairs all the time, so they always keep some light from the velvet behind them.
  const people = corners.length / 9;
  for (const m of [-1, 1]) {
    const seat = new THREE.Matrix4().makeRotationY(-m * layout.turn).setPosition(m * layout.seatX, SEAT_Y + 0.05, layout.seatZ);
    for (const [px, py, pz, rx, ry, rz] of [[0, 0.22, 0.01, 0.17, 0.3, 0.14], [0, 0.66, 0.05, 0.12, 0.15, 0.12], [-0.2, 0.2, 0.12, 0.06, 0.2, 0.07], [0.2, 0.2, 0.12, 0.06, 0.2, 0.07], [0, 0.02, 0.2, 0.17, 0.09, 0.2]]) {
      const g = new THREE.SphereGeometry(1, 14, 10).applyMatrix4(new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(px, py, pz)).applyMatrix4(seat).toNonIndexed();
      const p = g.getAttribute('position').array;
      for (let i = 0; i < p.length; i += 9) { corners.push(...p.slice(i, i + 9)); albedo.push(0.25, 0.2, 0.16); }
    }
  }

  const { window: glass } = layout, seats = [-1, 1].map((m) => ({ at: [m * (layout.seatX + 0.3), 2.8, 0.95], aim: [m * (layout.seatX - 0.08), 1.02, layout.seatZ + 0.05] }));
  const lamps: LampPlan = {
    key: [-1, 3.7, 3.3], keyAim: [0, 0.98, -0.05], keyCone: [0.46, 0.85], bulb: [lampAt.x, TABLE_Y + 0.385, lampAt.z], shade,
    sconces: sconcesAt.map((v) => v.toArray()), sky: { x: 0, y: glass.y, w: glass.w, h: glass.h, z: -0.98 }, seats, seatCone: [0.4, 0.95],
  };
  hash.update(JSON.stringify([LAMPS, SHEET, GRID, charts, { ...lamps, shade: 0 }]));
  return {
    layout, corners: new Float32Array(corners), albedo: new Float32Array(albedo), people, lamps, room: hash.digest('hex').slice(0, 16),
    texels: { count: depth.length, index, at: new Float32Array(at), normal: new Float32Array(normal), chart: new Uint8Array(chart) },
  };
}
