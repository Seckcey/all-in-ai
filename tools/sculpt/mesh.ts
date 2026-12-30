import { MeshoptSimplifier } from 'meshoptimizer';
import { Clay, clamp, type Dist, type V3 } from './sdf.ts';

export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  /** RGB in linear light. */
  colours: Float32Array;
  occlusion: Float32Array;
  fuzz: Float32Array;
  /** Strength of the woven and feathered patterns, two numbers per vertex. */
  pattern: Float32Array;
  joints: Uint8Array;
  weights: Float32Array;
  indices: Uint32Array;
}

/**
 * Turn clay into triangles with surface nets: one vertex per grid cell the surface passes through,
 * then nudged exactly onto the surface. Blocks far from the surface are skipped.
 */
export function mesh(clay: Clay, bounds: [V3, V3], cell: number, bones: readonly string[]): Mesh {
  const [lo, hi] = bounds;
  const n = [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a]) / cell) + 1);
  const [nx, ny, nz] = n;
  const field = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const B = 8;
  const reach = B * cell * 1.9;
  const local = new Map<number, Clay>();
  const block = (i: number, j: number, k: number) => ((i / B) | 0) + 512 * (((j / B) | 0) + 512 * ((k / B) | 0));
  for (let k0 = 0; k0 < nz; k0 += B)
    for (let j0 = 0; j0 < ny; j0 += B)
      for (let i0 = 0; i0 < nx; i0 += B) {
        const centre = [lo[0] + (i0 + B / 2) * cell, lo[1] + (j0 + B / 2) * cell, lo[2] + (k0 + B / 2) * cell] as const;
        const mid = clay.distance(...centre);
        const far = Math.abs(mid) > reach;
        const here = far ? clay : clay.near(...centre, B * cell);
        if (!far) local.set(block(i0, j0, k0), here);
        for (let k = k0; k < Math.min(k0 + B, nz); k++)
          for (let j = j0; j < Math.min(j0 + B, ny); j++)
            for (let i = i0; i < Math.min(i0 + B, nx); i++)
              field[at(i, j, k)] = far ? mid : here.distance(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
      }

  const index = new Int32Array(nx * ny * nz).fill(-1);
  const points: number[] = [];
  const owners: Clay[] = [];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) if (field[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] < 0) inside++;
        if (inside === 0 || inside === 8) continue;
        let x = 0, y = 0, z = 0, crossings = 0;
        for (const [a, b] of EDGES) {
          const [ai, aj, ak, bi, bj, bk] = [a & 1, (a >> 1) & 1, a >> 2, b & 1, (b >> 1) & 1, b >> 2];
          const da = field[at(i + ai, j + aj, k + ak)], db = field[at(i + bi, j + bj, k + bk)];
          if (da < 0 === db < 0) continue;
          const t = da / (da - db);
          x += ai + (bi - ai) * t; y += aj + (bj - aj) * t; z += ak + (bk - ak) * t;
          crossings++;
        }
        index[at(i, j, k)] = points.length / 3;
        owners.push(local.get(block(i, j, k)) ?? clay);
        points.push(lo[0] + (i + x / crossings) * cell, lo[1] + (j + y / crossings) * cell, lo[2] + (k + z / crossings) * cell);
      }

  const quads: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) quads.push(a, c, b, a, d, c); else quads.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = field[at(i, j, k)] < 0;
        if (s !== field[at(i + 1, j, k)] < 0) quad(index[at(i, j - 1, k - 1)], index[at(i, j, k - 1)], index[at(i, j, k)], index[at(i, j - 1, k)], !s);
        if (s !== field[at(i, j + 1, k)] < 0) quad(index[at(i - 1, j, k - 1)], index[at(i - 1, j, k)], index[at(i, j, k)], index[at(i, j, k - 1)], !s);
        if (s !== field[at(i, j, k + 1)] < 0) quad(index[at(i - 1, j - 1, k)], index[at(i, j - 1, k)], index[at(i, j, k)], index[at(i - 1, j, k)], !s);
      }

  const count = points.length / 3;
  const out: Mesh = {
    positions: new Float32Array(points), normals: new Float32Array(count * 3), colours: new Float32Array(count * 3),
    occlusion: new Float32Array(count), fuzz: new Float32Array(count), pattern: new Float32Array(count * 2), joints: new Uint8Array(count * 4),
    weights: new Float32Array(count * 4), indices: new Uint32Array(quads),
  };
  const e = cell * 0.35;
  const grad = (clay: Clay, x: number, y: number, z: number): [number, number, number] => {
    const g: [number, number, number] = [
      clay.distance(x + e, y, z) - clay.distance(x - e, y, z),
      clay.distance(x, y + e, z) - clay.distance(x, y - e, z),
      clay.distance(x, y, z + e) - clay.distance(x, y, z - e),
    ];
    const l = Math.hypot(...g) || 1;
    return [g[0] / l, g[1] / l, g[2] / l];
  };
  for (let v = 0; v < count; v++) {
    const here = owners[v];
    let [x, y, z] = out.positions.subarray(v * 3, v * 3 + 3);
    let g = grad(here, x, y, z);
    for (let pass = 0; pass < 2; pass++) {
      const d = clamp(here.distance(x, y, z), -cell * 0.6, cell * 0.6);
      x -= g[0] * d; y -= g[1] * d; z -= g[2] * d;
      g = grad(here, x, y, z);
    }
    // Vertices near the edge of a painted marking slide onto it, so the marking gets a clean outline.
    for (const lump of here.lumps) {
      if (lump.op !== 'paint' || (lump.bleed ?? 0.002) > 0.003) continue;
      const s = lump.shape(x, y, z);
      if (Math.abs(s) > cell * 0.55) continue;
      const m = [
        lump.shape(x + e, y, z) - lump.shape(x - e, y, z),
        lump.shape(x, y + e, z) - lump.shape(x, y - e, z),
        lump.shape(x, y, z + e) - lump.shape(x, y, z - e),
      ].map((d) => d / (2 * e));
      const into = m[0] * g[0] + m[1] * g[1] + m[2] * g[2];
      const t = m.map((d, a) => d - g[a] * into);
      const steep = t[0] ** 2 + t[1] ** 2 + t[2] ** 2;
      if (steep < 0.05) continue;
      x -= (t[0] * s) / steep; y -= (t[1] * s) / steep; z -= (t[2] * s) / steep;
      g = grad(here, x, y, z);
      const d = clamp(here.distance(x, y, z), -cell * 0.4, cell * 0.4);
      x -= g[0] * d; y -= g[1] * d; z -= g[2] * d;
      break;
    }
    out.positions.set([x, y, z], v * 3);
    out.normals.set(g, v * 3);
    const surface = here.surface(x, y, z);
    out.colours.set(surface.colour, v * 3);
    out.fuzz[v] = surface.fuzz;
    out.pattern.set([surface.weave, surface.feathers], v * 2);
    const top = [...surface.weights].filter(([, w]) => w > 0.004).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((s, [, w]) => s + w, 0) || 1;
    if (!top.length) out.weights[v * 4] = 1;
    top.forEach(([name, w], i) => {
      const bone = bones.indexOf(name);
      if (bone < 0) throw new Error(`Unknown bone ${name}`);
      out.joints[v * 4 + i] = bone;
      out.weights[v * 4 + i] = w / total;
    });
  }
  return out;
}

const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;

/** Directions spread evenly over a sphere. */
const RAYS = Array.from({ length: 22 }, (_, i) => {
  const y = 1 - ((i + 0.5) / 22) * 2;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963;
  return [Math.cos(a) * r, y, Math.sin(a) * r] as const;
});

/** Bake how enclosed each vertex is, taking every neighbouring piece into account. */
export function shade(m: Mesh, neighbours: Clay[]): Mesh {
  // Pieces do not melt into each other, so each is measured on its own and the nearest wins.
  const parts = neighbours.map((c) => new Clay(c.lumps.filter((l) => l.op !== 'paint')));
  const cache = new Map<string, Clay[]>();
  const size = 0.06;
  for (let i = 0; i < m.occlusion.length; i++) {
    const [x, y, z] = m.positions.subarray(i * 3, i * 3 + 3);
    const cell = [x, y, z].map((v) => Math.floor(v / size));
    const key = cell.join();
    let near = cache.get(key);
    if (!near) {
      const c = cell.map((v) => (v + 0.5) * size) as [number, number, number];
      near = parts.filter((p) => p.distance(...c) < 0.34).map((p) => p.near(...c, 0.1));
      cache.set(key, near);
    }
    const here = near;
    const distance: Dist = (a, b, c) => { let d = 1; for (const p of here) d = Math.min(d, p.distance(a, b, c)); return d; };
    m.occlusion[i] = occlusion(distance, x, y, z, m.normals.subarray(i * 3, i * 3 + 3));
  }
  return m;
}

/** How much open air a point on the surface can see, from 0 in a deep crease to 1 in the open. */
function occlusion(distance: Dist, x: number, y: number, z: number, n: ArrayLike<number>): number {
  let open = 0, total = 0;
  for (const [rx, ry, rz] of RAYS) {
    let dx = rx + n[0] * 1.02, dy = ry + n[1] * 1.02, dz = rz + n[2] * 1.02;
    const l = Math.hypot(dx, dy, dz) || 1;
    dx /= l; dy /= l; dz /= l;
    let t = 0.012, seen = 1;
    for (let step = 0; step < 7 && t < 0.16; step++) {
      const d = distance(x + dx * t, y + dy * t, z + dz * t);
      seen = Math.min(seen, clamp((d / t) * 2 + 0.12));
      if (seen <= 0) break;
      t += Math.max(d, 0.01);
    }
    open += seen;
    total++;
  }
  return open / total;
}

/**
 * Drop vertices that nobody would miss. Smooth cloth collapses to large triangles, while seams, folds
 * and the edges of painted markings keep theirs. `error` is the largest deviation allowed, in metres.
 */
export async function simplify(m: Mesh, error: number): Promise<Mesh> {
  await MeshoptSimplifier.ready;
  const count = m.occlusion.length;
  const attributes = new Float32Array(count * 7);
  for (let i = 0; i < count; i++) {
    attributes.set(m.normals.subarray(i * 3, i * 3 + 3), i * 7);
    for (let a = 0; a < 3; a++) attributes[i * 7 + 3 + a] = Math.sqrt(m.colours[i * 3 + a]);
    attributes[i * 7 + 6] = m.fuzz[i];
  }
  const scale = MeshoptSimplifier.getScale(m.positions, 3);
  const [indices] = MeshoptSimplifier.simplifyWithAttributes(
    m.indices, m.positions, 3, attributes, 7, [0.3, 0.3, 0.3, 1.1, 1.1, 1.1, 0.2], null, 0, error / scale, [],
  );
  const map = new Int32Array(count).fill(-1);
  let kept = 0;
  for (const i of indices) if (map[i] < 0) map[i] = kept++;
  const take = <T extends Float32Array | Uint8Array>(source: T, size: number): T => {
    const out = new (source.constructor as new (n: number) => T)(kept * size);
    for (let i = 0; i < count; i++) if (map[i] >= 0) for (let a = 0; a < size; a++) out[map[i] * size + a] = source[i * size + a];
    return out;
  };
  return {
    positions: take(m.positions, 3), normals: take(m.normals, 3), colours: take(m.colours, 3), occlusion: take(m.occlusion, 1),
    fuzz: take(m.fuzz, 1), pattern: take(m.pattern, 2), joints: take(m.joints, 4), weights: take(m.weights, 4), indices: indices.map((i) => map[i]),
  };
}

/** Combine meshes that share a skeleton. */
export function join(meshes: Mesh[]): Mesh {
  const total = (f: (m: Mesh) => number) => meshes.reduce((s, m) => s + f(m), 0);
  const vertices = total((m) => m.occlusion.length);
  const out: Mesh = {
    positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3), colours: new Float32Array(vertices * 3),
    occlusion: new Float32Array(vertices), fuzz: new Float32Array(vertices), pattern: new Float32Array(vertices * 2), joints: new Uint8Array(vertices * 4),
    weights: new Float32Array(vertices * 4), indices: new Uint32Array(total((m) => m.indices.length)),
  };
  let v = 0, i = 0;
  for (const m of meshes) {
    out.positions.set(m.positions, v * 3); out.normals.set(m.normals, v * 3); out.colours.set(m.colours, v * 3);
    out.occlusion.set(m.occlusion, v); out.fuzz.set(m.fuzz, v); out.pattern.set(m.pattern, v * 2); out.joints.set(m.joints, v * 4); out.weights.set(m.weights, v * 4);
    for (let q = 0; q < m.indices.length; q++) out.indices[i + q] = m.indices[q] + v;
    v += m.occlusion.length; i += m.indices.length;
  }
  return out;
}
