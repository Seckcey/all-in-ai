/**
 * A tiny sculpting kit. Shapes are signed distance functions: negative inside, positive outside.
 * They are pressed together like clay, each lump bringing its own colour and the bone it follows.
 */
export type V3 = readonly [number, number, number];
export type Dist = (x: number, y: number, z: number) => number;

const { sqrt, abs, min, max, hypot, sin, cos, floor } = Math;
export const clamp = (v: number, lo = 0, hi = 1): number => (v < lo ? lo : v > hi ? hi : v);
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (lo: number, hi: number, v: number): number => {
  const t = clamp((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};
export const mirror = (p: V3): V3 => [-p[0], p[1], p[2]];

/** Rotation from Euler angles in degrees, applied X then Y then Z. Returned as a row-major 3×3. */
export function rotation(rx: number, ry: number, rz: number): number[] {
  const [a, b, c] = [rx, ry, rz].map((d) => (d * Math.PI) / 180);
  const [sa, ca, sb, cb, sc, cc] = [sin(a), cos(a), sin(b), cos(b), sin(c), cos(c)];
  return [
    cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa,
    sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa,
    -sb, cb * sa, cb * ca,
  ];
}

/** Place a shape: it is evaluated in its own space, turned by `rot` degrees and moved to `pos`. */
export function place(d: Dist, pos: V3, rot: V3 = [0, 0, 0]): Dist {
  const [px, py, pz] = pos;
  if (!rot[0] && !rot[1] && !rot[2]) return (x, y, z) => d(x - px, y - py, z - pz);
  const m = rotation(...rot);
  return (x, y, z) => {
    const a = x - px, b = y - py, c = z - pz;
    // The inverse of a rotation is its transpose.
    return d(m[0] * a + m[3] * b + m[6] * c, m[1] * a + m[4] * b + m[7] * c, m[2] * a + m[5] * b + m[8] * c);
  };
}

export const sphere = (c: V3, r: number): Dist => (x, y, z) => hypot(x - c[0], y - c[1], z - c[2]) - r;

export function ellipsoid(c: V3, r: V3, rot: V3 = [0, 0, 0]): Dist {
  const [a, b, e] = r;
  const smallest = min(a, b, e);
  return place((x, y, z) => {
    const k0 = sqrt((x / a) ** 2 + (y / b) ** 2 + (z / e) ** 2);
    const k1 = sqrt((x / (a * a)) ** 2 + (y / (b * b)) ** 2 + (z / (e * e)) ** 2);
    return k1 < 1e-9 ? -smallest : (k0 * (k0 - 1)) / k1;
  }, c, rot);
}

/** A capsule whose ends can have different radii. */
export function limb(a: V3, b: V3, ra: number, rb: number): Dist {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return (x, y, z) => {
    const pax = x - a[0], pay = y - a[1], paz = z - a[2];
    const yy = pax * bax + pay * bay + paz * baz;
    const zz = yy - l2;
    const cx = pax * l2 - bax * yy, cy = pay * l2 - bay * yy, cz = paz * l2 - baz * yy;
    const x2 = cx * cx + cy * cy + cz * cz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - rb;
    if (Math.sign(yy) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - ra;
    return (sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
  };
}

export function roundBox(c: V3, half: V3, r: number, rot: V3 = [0, 0, 0]): Dist {
  const [hx, hy, hz] = [half[0] - r, half[1] - r, half[2] - r];
  return place((x, y, z) => {
    const qx = abs(x) - hx, qy = abs(y) - hy, qz = abs(z) - hz;
    return hypot(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r;
  }, c, rot);
}

/** A ring lying in the XZ plane before it is turned. `squash` flattens it along Z. */
export function ring(c: V3, major: number, minor: number, rot: V3 = [0, 0, 0], squash = 1, height = 1): Dist {
  return place((x, y, z) => {
    const q = hypot(x, z / squash) - major;
    return hypot(q, y / height) - minor;
  }, c, rot);
}

/** A disc or short cylinder standing on the Y axis, with softened edges. */
export function puck(c: V3, radius: number, half: number, r: number, rot: V3 = [0, 0, 0]): Dist {
  return place((x, y, z) => {
    const dx = hypot(x, z) - radius + r, dy = abs(y) - half + r;
    return min(max(dx, dy), 0) + hypot(max(dx, 0), max(dy, 0)) - r;
  }, c, rot);
}

/** A tube that follows points along a smooth curve, with a radius at each point. */
export function tube(points: readonly V3[], radii: readonly number[], steps = 14): Dist {
  const samples: { p: V3; r: number }[] = [];
  const n = points.length - 1;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * n;
    const s = min(floor(t), n - 1);
    const f = t - s;
    const at = (k: number) => points[clamp(k, 0, n)];
    const [p0, p1, p2, p3] = [at(s - 1), at(s), at(s + 1), at(s + 2)];
    const p = [0, 1, 2].map((a) =>
      0.5 * (2 * p1[a] + (p2[a] - p0[a]) * f + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * f * f + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * f * f * f),
    ) as unknown as V3;
    samples.push({ p, r: mix(radii[s], radii[s + 1], f) });
  }
  const links = samples.slice(1).map((s, i) => limb(samples[i].p, s.p, samples[i].r, s.r));
  return (x, y, z) => {
    let d = 1e9;
    for (const link of links) d = min(d, link(x, y, z));
    return d;
  };
}

/** Hollow a shape out into a shell of the given thickness. */
export const shell = (d: Dist, thickness: number): Dist => (x, y, z) => abs(d(x, y, z)) - thickness / 2;
export const both = (a: Dist, b: Dist): Dist => (x, y, z) => max(a(x, y, z), b(x, y, z));
export const except = (a: Dist, b: Dist): Dist => (x, y, z) => max(a(x, y, z), -b(x, y, z));
export const either = (...ds: Dist[]): Dist => (x, y, z) => { let d = 1e9; for (const f of ds) d = min(d, f(x, y, z)); return d; };
export const melt = (k: number, ...ds: Dist[]): Dist => (x, y, z) => { let d = ds[0](x, y, z); for (let i = 1; i < ds.length; i++) d = smin(d, ds[i](x, y, z), k); return d; };
export const grow = (d: Dist, by: number): Dist => (x, y, z) => d(x, y, z) - by;
/** Everything on the side of a plane that `n` points away from. */
export const half = (p: V3, n: V3): Dist => {
  const l = hypot(...n);
  return (x, y, z) => ((x - p[0]) * n[0] + (y - p[1]) * n[1] + (z - p[2]) * n[2]) / l;
};

export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return min(a, b);
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// ---------------------------------------------------------------- noise

const hash = (x: number, y: number, z: number, salt: number): number => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(salt, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export function noise(x: number, y: number, z: number): number {
  const xi = floor(x), yi = floor(y), zi = floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const c = (i: number, j: number, k: number) => hash(xi + i, yi + j, zi + k, 7);
  return mix(
    mix(mix(c(0, 0, 0), c(1, 0, 0), u), mix(c(0, 1, 0), c(1, 1, 0), u), v),
    mix(mix(c(0, 0, 1), c(1, 0, 1), u), mix(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}

/** Rounded lumps packed together like curls of fleece. Returns 0 in the creases and 1 on top of a curl. */
export function curls(x: number, y: number, z: number, size: number): number {
  const X = x / size, Y = y / size, Z = z / size;
  const xi = floor(X), yi = floor(Y), zi = floor(Z);
  let nearest = 9;
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (let k = -1; k <= 1; k++) {
        const a = xi + i, b = yi + j, c = zi + k;
        const dx = a + 0.15 + 0.7 * hash(a, b, c, 1) - X;
        const dy = b + 0.15 + 0.7 * hash(a, b, c, 2) - Y;
        const dz = c + 0.15 + 0.7 * hash(a, b, c, 3) - Z;
        nearest = min(nearest, dx * dx + dy * dy + dz * dz);
      }
  return sqrt(max(0, 1 - nearest));
}

// ---------------------------------------------------------------- clay

export type Colour = readonly [number, number, number];
/** "#rrggbb" to linear light, which is what the renderer blends in. */
export function hex(code: string): Colour {
  const n = parseInt(code.slice(1), 16);
  return [16, 8, 0].map((s) => {
    const v = ((n >> s) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as unknown as Colour;
}

export interface Lump {
  shape: Dist;
  /** How softly it melts into what is already there. */
  k?: number;
  /** "cut" carves the shape away, "paint" only colours the surface inside it. */
  op?: 'add' | 'cut' | 'paint';
  colour?: Colour | ((x: number, y: number, z: number) => Colour);
  /** Width of the colour transition; crisp by default. */
  bleed?: number;
  /** The bone this lump follows, or a function giving weights for several. */
  bone?: string | ((x: number, y: number, z: number) => Record<string, number>);
  /** How fuzzy the surface is: 0 is smooth cloth, 1 is long fleece. */
  fuzz?: number;
  /** A repeating pattern drawn by the material rather than stored in the mesh. */
  pattern?: 'weave' | 'feathers' | 'none';
}

export interface Surface {
  colour: [number, number, number];
  fuzz: number;
  weave: number;
  feathers: number;
  weights: Map<string, number>;
}

/** An ordered pile of lumps that can be measured at any point. */
export class Clay {
  readonly lumps: Lump[];
  constructor(lumps: Lump[]) {
    this.lumps = lumps;
  }

  distance: Dist = (x, y, z) => {
    let d = 1e9;
    for (const lump of this.lumps) {
      if (lump.op === 'paint') continue;
      const s = lump.shape(x, y, z);
      if (lump.op === 'cut') d = -smin(-d, s, lump.k ?? 0);
      else d = smin(d, s, lump.k ?? 0);
    }
    return d;
  };

  /** The same sculpture, enlarged about a point and then moved. */
  scaled(s: number, about: V3, shift: V3 = [0, 0, 0]): Clay {
    const back = (v: number, a: number) => (v - about[a] - shift[a]) / s + about[a];
    return new Clay(this.lumps.map((lump) => {
      const { shape, colour, bone } = lump;
      return {
        ...lump,
        shape: (x, y, z) => shape(back(x, 0), back(y, 1), back(z, 2)) * s,
        k: lump.k === undefined ? undefined : lump.k * s,
        colour: typeof colour === 'function' ? (x, y, z) => colour(back(x, 0), back(y, 1), back(z, 2)) : colour,
        bone: typeof bone === 'function' ? (x, y, z) => bone(back(x, 0), back(y, 1), back(z, 2)) : bone,
      };
    }));
  }

  /** The lumps that can matter within `radius` of a point: a much shorter pile to measure. */
  near(x: number, y: number, z: number, radius: number): Clay {
    const reach = radius * 1.8;
    const d = this.distance(x, y, z);
    return new Clay(this.lumps.filter((lump) => {
      const s = lump.shape(x, y, z);
      const k = (lump.k ?? 0) + 0.012;
      return lump.op === 'cut' || lump.op === 'paint' ? s < reach + k : s < d + reach * 2 + k;
    }));
  }

  surface(x: number, y: number, z: number): Surface {
    let d = 1e9;
    const colour: [number, number, number] = [0.5, 0.5, 0.5];
    let fuzz = 0, weave = 0, feathers = 0;
    let weights = new Map<string, number>();
    for (const lump of this.lumps) {
      const s = lump.shape(x, y, z);
      const k = lump.k ?? 0;
      let cover: number; // how much of this lump is showing at this point
      let follow = 0;
      if (lump.op === 'paint') cover = smooth(lump.bleed ?? 0.002, -(lump.bleed ?? 0.002), s);
      else if (lump.op === 'cut') {
        const next = -smin(-d, s, k);
        cover = lump.colour ? smooth(0.004, -0.001, abs(next + s)) : 0;
        d = next;
      } else {
        const edge = lump.bleed ?? min(k * 0.25, 0.004) + 0.0008;
        cover = d > 1e8 ? 1 : smooth(-edge, edge, d - s);
        follow = d > 1e8 ? 1 : smooth(-max(k, 0.012), max(k, 0.012), d - s);
        d = smin(d, s, k);
      }
      if (cover > 0 && lump.colour) {
        const c = typeof lump.colour === 'function' ? lump.colour(x, y, z) : lump.colour;
        for (let i = 0; i < 3; i++) colour[i] = mix(colour[i], c[i], cover);
      }
      if (cover > 0 && lump.fuzz !== undefined) fuzz = mix(fuzz, lump.fuzz, cover);
      if (cover > 0 && (lump.colour || lump.pattern)) {
        weave = mix(weave, lump.pattern === 'weave' ? 1 : 0, cover);
        feathers = mix(feathers, lump.pattern === 'feathers' ? 1 : 0, cover);
      }
      if (follow > 0 && lump.bone) {
        const own = typeof lump.bone === 'function' ? lump.bone(x, y, z) : { [lump.bone]: 1 };
        const next = new Map<string, number>();
        for (const [b, w] of weights) next.set(b, w * (1 - follow));
        for (const [b, w] of Object.entries(own)) next.set(b, (next.get(b) ?? 0) + w * follow);
        weights = next;
      }
    }
    return { colour, fuzz, weave, feathers, weights };
  }
}
