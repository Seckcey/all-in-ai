import type { LampPlan } from './scene.ts';

/** Triangles in nested boxes, so that a ray only has to look at the few it might hit. */
export interface Tree { nodes: Float32Array; links: Int32Array; tris: Float32Array; paint: Float32Array }

const share = (a: Float32Array) => { const s = new Float32Array(new SharedArrayBuffer(a.byteLength)); s.set(a); return s; };

export function plant(corners: Float32Array, albedo: Float32Array, count = corners.length / 9): Tree {
  const order = Int32Array.from({ length: count }, (_, i) => i), middle = new Float32Array(count * 3), lo = new Float32Array(count * 3), hi = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) {
    const [p, q, r] = [corners[i * 9 + a], corners[i * 9 + 3 + a], corners[i * 9 + 6 + a]];
    lo[i * 3 + a] = Math.min(p, q, r) - 1e-5; hi[i * 3 + a] = Math.max(p, q, r) + 1e-5; middle[i * 3 + a] = (lo[i * 3 + a] + hi[i * 3 + a]) / 2;
  }
  const nodes: number[] = [], links: number[] = [];
  const grow = (from: number, to: number): number => {
    const me = links.length / 2, box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], span = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++) for (let a = 0; a < 3; a++) {
      const t = order[i] * 3 + a;
      box[a] = Math.min(box[a], lo[t]); box[a + 3] = Math.max(box[a + 3], hi[t]); span[a] = Math.min(span[a], middle[t]); span[a + 3] = Math.max(span[a + 3], middle[t]);
    }
    nodes.push(...box); links.push(0, 0);
    if (to - from <= 4) { links[me * 2] = ~from; links[me * 2 + 1] = to - from; return me; }
    // Try twelve cuts along each axis and take the one with the least surface to hit.
    let best = Infinity, cutAxis = 0, cut = 0;
    for (let a = 0; a < 3; a++) {
      const wide = span[a + 3] - span[a];
      if (wide < 1e-6) continue;
      const bins = Array.from({ length: 12 }, () => ({ n: 0, b: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] }));
      for (let i = from; i < to; i++) {
        const t = order[i] * 3, bin = bins[Math.min(11, Math.floor(((middle[t + a] - span[a]) / wide) * 12))];
        bin.n++;
        for (let k = 0; k < 3; k++) { bin.b[k] = Math.min(bin.b[k], lo[t + k]); bin.b[k + 3] = Math.max(bin.b[k + 3], hi[t + k]); }
      }
      const cost = (some: typeof bins) => {
        const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; let n = 0;
        for (const s of some) { n += s.n; for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], s.b[k]); b[k + 3] = Math.max(b[k + 3], s.b[k + 3]); } }
        const [x, y, z] = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
        return n ? n * (x * y + y * z + z * x) : Infinity;
      };
      for (let k = 1; k < 12; k++) { const c = cost(bins.slice(0, k)) + cost(bins.slice(k)); if (c < best) { best = c; cutAxis = a; cut = span[a] + (wide * k) / 12; } }
    }
    let half = from;
    for (let i = from; i < to; i++) if (middle[order[i] * 3 + cutAxis] < cut) { const t = order[i]; order[i] = order[half]; order[half++] = t; }
    if (half === from || half === to) half = (from + to) >> 1;
    links[me * 2] = grow(from, half); links[me * 2 + 1] = grow(half, to);
    return me;
  };
  grow(0, count);
  const tris = new Float32Array(count * 12), paint = new Float32Array(count * 3);
  order.forEach((t, i) => {
    for (let a = 0; a < 3; a++) {
      tris[i * 12 + a] = corners[t * 9 + a]; tris[i * 12 + 3 + a] = corners[t * 9 + 3 + a] - corners[t * 9 + a]; tris[i * 12 + 6 + a] = corners[t * 9 + 6 + a] - corners[t * 9 + a];
      paint[i * 3 + a] = albedo[t * 3 + a];
    }
    const [ux, uy, uz, vx, vy, vz] = tris.subarray(i * 12 + 3, i * 12 + 9), n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n) || 1;
    for (let a = 0; a < 3; a++) tris[i * 12 + 9 + a] = n[a] / l;
  });
  const shared = new Int32Array(new SharedArrayBuffer(links.length * 4)); shared.set(links);
  return { nodes: share(new Float32Array(nodes)), links: shared, tris: share(tris), paint: share(paint) };
}

const stack = new Int32Array(96);
/** The nearest triangle along a ray, or -1, with its distance in `hit`. With `any` the first one that is in the way will do. */
export const hit = { t: 0 };
export function shoot({ nodes, links, tris }: Tree, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number, any: boolean): number {
  const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
  let found = -1, best = far, top = 0;
  stack[top++] = 0;
  while (top) {
    const k = stack[--top], b = k * 6;
    const x0 = (nodes[b] - ox) * ix, x1 = (nodes[b + 3] - ox) * ix, y0 = (nodes[b + 1] - oy) * iy, y1 = (nodes[b + 4] - oy) * iy, z0 = (nodes[b + 2] - oz) * iz, z1 = (nodes[b + 5] - oz) * iz;
    const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0), away = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), best);
    if (near > away) continue;
    const link = links[k * 2];
    if (link >= 0) {
      // Look at the nearer half first.
      const other = links[k * 2 + 1], c = link * 6, d = other * 6;
      const first = (nodes[c] + nodes[c + 3] - nodes[d] - nodes[d + 3]) * dx + (nodes[c + 1] + nodes[c + 4] - nodes[d + 1] - nodes[d + 4]) * dy + (nodes[c + 2] + nodes[c + 5] - nodes[d + 2] - nodes[d + 5]) * dz < 0;
      stack[top++] = first ? other : link; stack[top++] = first ? link : other;
      continue;
    }
    for (let i = ~link, end = i + links[k * 2 + 1]; i < end; i++) {
      const o = i * 12, ux = tris[o + 3], uy = tris[o + 4], uz = tris[o + 5], vx = tris[o + 6], vy = tris[o + 7], vz = tris[o + 8];
      const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det, sx = ox - tris[o], sy = oy - tris[o + 1], sz = oz - tris[o + 2], u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const t = (vx * qx + vy * qy + vz * qz) * inv;
      if (t > 1e-4 && t < best) { best = t; found = i; if (any) return i; }
    }
  }
  hit.t = best;
  return found;
}

// ---------------------------------------------------------------- lamps

/** Key, bulb, shade, sconces, sky, left, right, in the order of LAMPS. */
export const COUNT = 7;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface Plan extends Omit<LampPlan, 'shade'> { shade: Float32Array; shadeRun: Float32Array; shadeArea: number }
export function plan(lamps: LampPlan): Plan {
  const shade = new Float32Array(lamps.shade), run = new Float32Array(shade.length / 9);
  let area = 0;
  for (let i = 0; i < run.length; i++) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = shade.subarray(i * 9, i * 9 + 9);
    area += Math.hypot((by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
    run[i] = area;
  }
  return { ...lamps, shade, shadeRun: run, shadeArea: area };
}

/**
 * Light that reaches a point straight from every lamp: `out` gets how much, `from` which way it came. Every lamp is as
 * bright as one of three.js with an intensity of 1. Without a normal it is the light on a surface that faces the lamp.
 */
export function gather(tree: Tree, p: Plan, x: number, y: number, z: number, n: [number, number, number] | null, rnd: () => number, out: Float64Array, from: Float64Array): void {
  out.fill(0);
  const reach = (lamp: number, tx: number, ty: number, tz: number, strength: (d2: number, dx: number, dy: number, dz: number) => number, short = 0) => {
    let dx = tx - x, dy = ty - y, dz = tz - z;
    const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2);
    dx /= d; dy /= d; dz /= d;
    const cos = n ? dx * n[0] + dy * n[1] + dz * n[2] : 1;
    if (cos <= 0) return;
    const e = strength(d2, dx, dy, dz) * cos;
    if (e <= 0 || shoot(tree, x, y, z, dx, dy, dz, d - short - 2e-3, true) >= 0) return;
    out[lamp] = e; from[lamp * 3] = dx; from[lamp * 3 + 1] = dy; from[lamp * 3 + 2] = dz;
  };
  /** A point on a ball, evenly. */
  const ball = (c: number[], r: number): [number, number, number] => { const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u) * r; return [c[0] + Math.cos(a) * s, c[1] + u * r, c[2] + Math.sin(a) * s]; };
  const spot = (at: number[], aim: number[], [angle, blur]: [number, number]) => {
    const a = [at[0] - aim[0], at[1] - aim[1], at[2] - aim[2]], l = Math.hypot(...a), outer = Math.cos(angle), inner = Math.cos(angle * (1 - blur));
    return (d2: number, dx: number, dy: number, dz: number) => smooth(outer, inner, (dx * a[0] + dy * a[1] + dz * a[2]) / l) / d2;
  };
  reach(0, ...ball(p.key, 0.12), spot(p.key, p.keyAim, p.keyCone));
  reach(1, ...ball(p.bulb, 0.028), (d2) => 1 / d2);
  {
    // The shade glows all over, inside and out. Together it gives as much light as a bulb with an intensity of 1.
    const pick = rnd() * p.shadeArea;
    let i = 0, end = p.shadeRun.length - 1;
    while (i < end) { const m = (i + end) >> 1; if (p.shadeRun[m] < pick) i = m + 1; else end = m; }
    const s = p.shade, o = i * 9;
    let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const ux = s[o + 3] - s[o], uy = s[o + 4] - s[o + 1], uz = s[o + 5] - s[o + 2], vx = s[o + 6] - s[o], vy = s[o + 7] - s[o + 1], vz = s[o + 8] - s[o + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    reach(2, s[o] + ux * u + vx * v + nx * 3e-3, s[o + 1] + uy * u + vy * v + ny * 3e-3, s[o + 2] + uz * u + vz * v + nz * 3e-3, (d2, dx, dy, dz) => (4 * Math.max(0, -(dx * nx + dy * ny + dz * nz))) / d2);
  }
  { const one = rnd() < 0.5 ? 0 : 1; reach(3, ...ball(p.sconces[one], 0.055), (d2) => 2 / Math.max(d2, 0.003)); }
  // The sky fills the window. Its upper part is bright, the land below it is not.
  reach(4, p.sky.x + (rnd() - 0.5) * p.sky.w, p.sky.y + (rnd() - 0.5) * p.sky.h, p.sky.z, (d2, _dx, dy, dz) => (Math.max(0, -dz) * p.sky.w * p.sky.h * (0.4 + 0.6 * smooth(-0.15, 0.35, dy))) / d2);
  p.seats.forEach((s, i) => reach(5 + i, ...ball(s.at, 0.07), spot(s.at, s.aim, p.seatCone)));
}

/** The half of the carriage that the audience looks in from. Nobody sees it, but it throws light back all the same. */
const SHELL: { axis: 0 | 1 | 2; at: number; paint: [number, number, number] }[] = [
  { axis: 1, at: 2.95, paint: [0.5, 0.44, 0.35] }, { axis: 2, at: 2.9, paint: [0.1, 0.1, 0.08] }, { axis: 0, at: -3.2, paint: [0.09, 0.12, 0.1] }, { axis: 0, at: 3.2, paint: [0.09, 0.12, 0.1] }, { axis: 1, at: 0.01, paint: [0.05, 0.07, 0.06] },
];

/**
 * Follow a ray around the room and add up the light that comes back along it from every lamp, times `weight`.
 * Returns whether it began by hitting the back of something, as rays do that start inside a thing.
 */
export function follow(tree: Tree, p: Plan, ray: [number, number, number, number, number, number], weight: number, rnd: () => number, add: (lamp: number, c: number, light: number) => void, bounces = 4): boolean {
  let [x, y, z, dx, dy, dz] = ray, r = weight, g = weight, b = weight, inside = false;
  const light = new Float64Array(COUNT), from = new Float64Array(COUNT * 3);
  for (let i = 0; i < bounces; i++) {
    const tri = shoot(tree, x, y, z, dx, dy, dz, 20, false);
    let t = tri >= 0 ? hit.t : Infinity, n: [number, number, number] = [0, 0, 0], paint: ArrayLike<number> = [0, 0, 0];
    if (tri >= 0) { n = [tree.tris[tri * 12 + 9], tree.tris[tri * 12 + 10], tree.tris[tri * 12 + 11]]; paint = tree.paint.subarray(tri * 3, tri * 3 + 3); }
    else {
      const o = [x, y, z], d = [dx, dy, dz];
      for (const s of SHELL) { const k = (s.at - o[s.axis]) / d[s.axis]; if (k > 1e-3 && k < t) { t = k; n = [0, 0, 0]; n[s.axis] = -Math.sign(d[s.axis]); paint = s.paint; } }
      // Out of the window, into the night.
      if (t === Infinity || z + dz * t < -0.985) return inside;
    }
    const facing = dx * n[0] + dy * n[1] + dz * n[2];
    if (facing > 0) { if (i === 0) inside = true; n = [-n[0], -n[1], -n[2]]; }
    x += dx * t + n[0] * 2e-3; y += dy * t + n[1] * 2e-3; z += dz * t + n[2] * 2e-3;
    r *= paint[0]; g *= paint[1]; b *= paint[2];
    if (Math.max(r, g, b) < weight * 0.004) return inside;
    gather(tree, p, x, y, z, n, rnd, light, from);
    // A corner right beside a lamp would only add speckle.
    for (let l = 0; l < COUNT; l++) if (light[l] > 20) light[l] = 20;
    for (let l = 0; l < COUNT; l++) if (light[l]) { add(l, 0, (light[l] * r) / Math.PI); add(l, 1, (light[l] * g) / Math.PI); add(l, 2, (light[l] * b) / Math.PI); }
    [dx, dy, dz] = scatter(n, rnd(), rnd());
  }
  return inside;
}

/** A direction away from a surface, more often straight up than along it. */
export function scatter([nx, ny, nz]: [number, number, number], u: number, v: number): [number, number, number] {
  const r = Math.sqrt(u), a = v * Math.PI * 2, x = r * Math.cos(a), y = r * Math.sin(a), z = Math.sqrt(1 - u);
  const s = nz >= 0 ? 1 : -1, k = -1 / (s + nz), m = nx * ny * k;
  return [x * (1 + s * nx * nx * k) + y * m + z * nx, x * s * m + y * (s + ny * ny * k) + z * ny, -x * s * nx - y * ny + z * nz];
}
