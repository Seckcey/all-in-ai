import {
  both, Clay, curls, either, ellipsoid, except, grow, half, hex, limb, melt, noise, place, puck, ring, roundBox, shell, smooth,
  sphere, tube, type Colour, type Dist, type Lump, type V3,
} from './sdf.ts';

/** A piece of a puppet that is meshed on its own, so cloth can overlap cloth without melting into it. */
export interface Piece {
  name: string;
  clay: Clay;
  bounds: [V3, V3];
  /** Grid size in metres: smaller where faces and fingers need it. */
  cell: number;
  /** Also produce the piece's mirror image, with L bones becoming R bones. */
  mirrored?: boolean;
  /** Small trimmings keep more of their detail. */
  crisp?: boolean;
}

export interface Bone {
  name: string;
  parent: string | null;
  /** Rest position in the puppet's own space: +Y up, facing +Z, its left hand towards +X. */
  at: V3;
}

export interface Puppet {
  name: string;
  bones: Bone[];
  pieces: Piece[];
  eyes: { at: V3; radius: number; facing: V3; lid: string; iris: string; white: string; lashes: boolean }[];
  /** The colours of the clothes, so the app can change them when two of a kind sit down together. */
  wears?: [cloth: string, trim: string];
}

// ---------------------------------------------------------------- shared tailoring

/** Signed distance to a polygon in the XY plane, extruded through Z. */
export function outline(points: readonly (readonly [number, number])[], round = 0): Dist {
  return (x, y) => {
    let d = Infinity, s = 1;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i++) {
      const [ax, ay] = points[i], [bx, by] = points[j];
      const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
      const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
      d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
      const c1 = y >= ay, c2 = y < by, c3 = ex * wy > ey * wx;
      if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
    }
    return s * Math.sqrt(d) - round;
  };
}

const front: Dist = (_x, _y, z) => -z;
/** Cloth laid on a body: the part of a slightly larger body that falls inside an outline. */
const appliqué = (body: Dist, thickness: number, cut: Dist, side: Dist = front): Dist =>
  both(both(grow(body, thickness), cut), side);
const bothSides = (d: Dist): Dist => (x, y, z) => d(Math.abs(x), y, z);

/** Where a shape's front surface is at (x, y). */
function frontOf(d: Dist, x: number, y: number): number {
  let z = 0.6;
  for (let i = 0; i < 160 && z > -0.2; i++) { const s = d(x, y, z); if (s < 0.0004) break; z -= Math.max(0.0008, s * 0.7); }
  return z;
}

/** The nearest point on a surface. */
function onto(d: Dist, p: V3, lift = 0): V3 {
  let [x, y, z] = p;
  const e = 0.0008;
  for (let i = 0; i < 24; i++) {
    const s = d(x, y, z) - lift;
    if (Math.abs(s) < 0.0001) break;
    const g = [d(x + e, y, z) - d(x - e, y, z), d(x, y + e, z) - d(x, y - e, z), d(x, y, z + e) - d(x, y, z - e)];
    const l = Math.hypot(...g) || 1;
    x -= (g[0] / l) * s; y -= (g[1] / l) * s; z -= (g[2] / l) * s;
  }
  return [x, y, z];
}

/** A line of embroidery that follows the surface it is sewn to. */
function stitch(d: Dist, path: V3[], radius: number, samples = 16): Dist {
  const points: V3[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * (path.length - 1), k = Math.min(path.length - 2, Math.floor(t)), f = t - k;
    points.push(onto(d, [0, 1, 2].map((a) => path[k][a] + (path[k + 1][a] - path[k][a]) * f) as unknown as V3, radius * 0.1));
  }
  return tube(points, points.map((_, i) => radius * (0.55 + 0.45 * Math.sin((Math.PI * Math.min(i, samples - i) * 2) / samples / 2 + 0.2))), samples * 2);
}

/** A strip of felt laid along a surface, wider than it is thick. */
function ribbon(d: Dist, path: V3[], widths: number[], thickness: number): Dist {
  const points: V3[] = [], radii: number[] = [];
  const samples = 14;
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * (path.length - 1), k = Math.min(path.length - 2, Math.floor(t)), f = t - k;
    points.push(onto(d, [0, 1, 2].map((a) => path[k][a] + (path[k + 1][a] - path[k][a]) * f) as unknown as V3));
    radii.push(widths[k] + (widths[k + 1] - widths[k]) * f);
  }
  const band = tube(points, radii, samples * 2);
  return (x, y, z) => Math.max(band(x, y, z), Math.abs(d(x, y, z)) - thickness);
}

const button = (body: Dist, x: number, y: number, r: number, colour: Colour, bone: string): Lump => ({
  shape: ellipsoid([x, y, frontOf(body, x, y) + r * 0.25], [r, r, r * 0.55]), colour, bone, k: 0.001, fuzz: 0,
});

/** Soft folds that gather where a sleeve bends. */
function folds(d: Dist, at: number, spread: number, depth: number, count: number): Dist {
  return (x, y, z) => {
    const near = Math.exp(-(((x - at) / spread) ** 2));
    const wave = Math.sin((x - at) * count + Math.atan2(z, y) * 1.4 + noise(x * 18, y * 18, z * 18) * 1.6);
    return d(x, y, z) - near * depth * wave;
  };
}

interface ArmStyle {
  shoulder: V3;
  upper: number;
  fore: number;
  sleeve: { upper: number; elbow: number; wrist: number; colour: Colour; puff: number };
  cuff: { colour: Colour; radius: number; length: number };
  garter?: Colour;
  patch?: Colour;
  hand: { palm: Colour; tip: Colour; fingers: { angle: number; length: number; radius: number; z: number }[]; palmSize: V3; thumb: { length: number; radius: number }; feathered: boolean };
}

/** The left arm in a T-pose along +X. The right arm is its mirror image. */
function arm(style: ArmStyle): { bones: Bone[]; pieces: Piece[] } {
  const [sx, sy, sz] = style.shoulder;
  const elbow: V3 = [sx + style.upper, sy, sz];
  const wrist: V3 = [elbow[0] + style.fore, sy, sz];
  const along = (x: number) => {
    const bend = smooth(elbow[0] - 0.055, elbow[0] + 0.055, x);
    return { upperL: 1 - bend, foreL: bend };
  };
  const s = style.sleeve;
  const plain = melt(0.05,
    limb([sx - 0.02, sy, sz], [elbow[0], sy, sz], s.upper, s.elbow),
    limb([elbow[0], sy, sz], [wrist[0] - 0.012, sy, sz], s.elbow, s.wrist),
    sphere([sx - 0.005, sy + 0.004, sz], s.upper * 1.08));
  const puffed: Dist = s.puff ? melt(0.06, plain, ellipsoid([wrist[0] - 0.07, sy - 0.004, sz], [0.075, s.wrist + s.puff, s.wrist + s.puff])) : plain;
  const sleeve = folds(folds(puffed, elbow[0], 0.075, 0.0042, 105), wrist[0] - 0.05, 0.05, s.puff ? 0.0034 : 0.0018, 120);
  const cuffAt = wrist[0] - 0.006;
  const cuffLump: Lump = {
    shape: puck([cuffAt, sy, sz], style.cuff.radius, style.cuff.length / 2, 0.006, [0, 0, 90]),
    colour: style.cuff.colour, bone: 'foreL', k: 0.002, fuzz: 0.1,
  };
  const lumps: Lump[] = [{ shape: sleeve, colour: s.colour, bone: along, fuzz: 0.15 }, cuffLump];
  if (style.garter) {
    const gx = sx + style.upper * 0.56;
    lumps.push({ shape: ring([gx, sy, sz], s.upper * 0.92, 0.0085, [0, 0, 90], 1, 2.1), colour: style.garter, bone: 'upperL', k: 0.002, fuzz: 0.05 });
    lumps.push({ shape: ellipsoid([gx, sy + 0.012, sz + s.upper * 0.94], [0.012, 0.013, 0.008]), colour: style.garter, bone: 'upperL', k: 0.002 });
  }

  if (style.patch) lumps.push({ shape: ellipsoid([elbow[0] - 0.004, sy, sz - s.elbow], [0.052, 0.036, 0.026]), op: 'paint', colour: style.patch, bleed: 0.0014, fuzz: 0.5 });

  const h = style.hand;
  const [px, py, pz] = h.palmSize;
  const palmAt: V3 = [wrist[0] + px * 0.86, sy - 0.002, sz];
  const bones: Bone[] = [
    { name: 'upperL', parent: 'chest', at: style.shoulder },
    { name: 'foreL', parent: 'upperL', at: elbow },
    { name: 'handL', parent: 'foreL', at: wrist },
  ];
  const palm = melt(0.02, ellipsoid(palmAt, [px, py, pz]), limb([wrist[0] - 0.02, sy, sz], [wrist[0] + 0.02, sy, sz], py * 0.92, py * 0.96));
  const hand: Lump[] = [{ shape: palm, colour: h.palm, bone: 'handL', fuzz: 0.45 }];
  h.fingers.forEach((f, i) => {
    const a = (f.angle * Math.PI) / 180;
    const root: V3 = [palmAt[0] + px * 0.55, sy - 0.002, sz + f.z];
    const mid: V3 = [root[0] + Math.cos(a) * f.length * 0.5, sy - 0.002, root[2] + Math.sin(a) * f.length * 0.5];
    const tip: V3 = [root[0] + Math.cos(a) * f.length, sy - 0.005, root[2] + Math.sin(a) * f.length];
    bones.push({ name: `finger${i}aL`, parent: 'handL', at: root }, { name: `finger${i}bL`, parent: `finger${i}aL`, at: mid });
    const flat = h.feathered ? 0.62 : 0.86;
    const squash = (d: Dist): Dist => (x, y, z) => d(x, sy - 0.003 + (y - sy + 0.003) / flat, z) * flat;
    hand.push(
      { shape: squash(limb(root, mid, f.radius, f.radius * 1.02)), colour: h.palm, bone: `finger${i}aL`, k: 0.016, fuzz: 0.4 },
      { shape: squash(limb(mid, tip, f.radius * 1.02, f.radius * (h.feathered ? 0.62 : 0.9))), colour: h.palm, bone: `finger${i}bL`, k: 0.01, fuzz: 0.4 },
      { shape: sphere([tip[0] + Math.cos(a) * 0.004, tip[1], tip[2] + Math.sin(a) * 0.004], f.radius * 1.25), op: 'paint', colour: h.tip, bleed: h.feathered ? 0.012 : 0.0015, fuzz: h.feathered ? 0.3 : 0 },
    );
  });
  const t = h.thumb;
  const tRoot: V3 = [wrist[0] + px * 0.5, sy - 0.004, sz + pz * 0.62];
  const tMid: V3 = [tRoot[0] + t.length * 0.36, sy - 0.006, tRoot[2] + t.length * 0.42];
  const tTip: V3 = [tMid[0] + t.length * 0.42, sy - 0.008, tMid[2] + t.length * 0.22];
  bones.push({ name: 'thumbaL', parent: 'handL', at: tRoot }, { name: 'thumbbL', parent: 'thumbaL', at: tMid });
  hand.push(
    { shape: limb(tRoot, tMid, t.radius * 1.08, t.radius), colour: h.palm, bone: 'thumbaL', k: 0.02, fuzz: 0.4 },
    { shape: limb(tMid, tTip, t.radius, t.radius * 0.82), colour: h.palm, bone: 'thumbbL', k: 0.008, fuzz: 0.4 },
  );
  if (!h.feathered) hand.push({ shape: sphere(tTip, t.radius * 1.15), op: 'paint', colour: h.tip, bleed: 0.0015, fuzz: 0 });

  const reach = s.upper + s.puff + 0.03;
  return {
    bones,
    pieces: [
      { name: 'arm', clay: new Clay(lumps), bounds: [[sx - 0.11, sy - reach, sz - reach], [wrist[0] + 0.03, sy + reach, sz + reach]], cell: 0.0056, mirrored: true },
      { name: 'hand', clay: new Clay(hand), bounds: [[wrist[0] - 0.05, sy - 0.055, sz - 0.09], [wrist[0] + px * 2 + 0.15, sy + 0.055, sz + 0.13]], cell: 0.0038, mirrored: true },
    ],
  };
}

const BODY_BONES = (chest: number): Bone[] => [
  { name: 'root', parent: null, at: [0, 0, 0] },
  { name: 'spine', parent: 'root', at: [0, 0.08, -0.02] },
  { name: 'chest', parent: 'spine', at: [0, chest, -0.01] },
];
const torsoWeights = (low: number, high: number) => (_x: number, y: number) => {
  const up = smooth(low, high, y);
  const hip = smooth(0.12, -0.02, y);
  return { root: hip, spine: (1 - hip) * (1 - up), chest: (1 - hip) * up };
};

const LINEN = hex('#f3ecdd');
const BRASS = hex('#c99a45');
const VERMILION = hex('#d8432a');

// ---------------------------------------------------------------- the wardrobe

/** Two legs in tweed, bent at the knee to go under the table. */
function trousers(cloth: Colour, shoes: Colour): Piece {
  const tweed = (x: number, y: number, z: number): Colour => {
    const v = 0.82 + 0.36 * Math.abs(noise(x * 160, y * 160, z * 160));
    return [cloth[0] * v, cloth[1] * v, cloth[2] * v];
  };
  const leg = bothSides(melt(0.05, limb([0.085, 0.02, 0.02], [0.115, 0.03, 0.34], 0.088, 0.066), limb([0.115, 0.02, 0.36], [0.12, -0.36, 0.33], 0.064, 0.048)));
  const legs: Lump[] = [
    { shape: leg, colour: tweed, bone: 'root', fuzz: 0.3 },
    { shape: bothSides(ellipsoid([0.12, -0.415, 0.37], [0.052, 0.04, 0.088])), colour: shoes, bone: 'root', k: 0.01, fuzz: 0 },
  ];
  return { name: 'legs', clay: new Clay(legs), bounds: [[-0.24, -0.48, -0.1], [0.24, 0.13, 0.49]], cell: 0.0095 };
}

/** A lounge suit with a tie. Whoever wears it brings their own head. */
function suit(c: { cloth: Colour; trim: Colour; tie: Colour; stripe: Colour; square?: Colour; legs: Colour; shoes: Colour }): Piece[] {
  const jacket = melt(0.09,
    ellipsoid([0, 0.33, 0.002], [0.2, 0.19, 0.135]),
    ellipsoid([0, 0.13, 0.018], [0.198, 0.2, 0.158]),
    limb([-0.14, 0.445, -0.004], [0.14, 0.445, -0.004], 0.062, 0.062),
    ellipsoid([0, 0.0, 0.01], [0.222, 0.12, 0.185]));
  const creased: Dist = (x, y, z) =>
    jacket(x, y, z) - 0.0035 * Math.sin(y * 62 + Math.abs(x) * 38 + noise(x * 9, y * 9, z * 9) * 3) * smooth(0.3, 0.05, y) * smooth(-0.05, 0.1, y);
  const weights = torsoWeights(0.18, 0.36);
  const torso: Lump[] = [{ shape: creased, colour: c.cloth, bone: weights, fuzz: 0.35 },
    { shape: both(outline([[-0.0014, -0.14], [0.0014, -0.14], [0.03, 0.17], [0.027, 0.17]]), front), op: 'cut', colour: c.trim, k: 0.004 }];
  const shirt: Lump[] = [{ shape: appliqué(jacket, 0.0035, outline([[0, 0.18], [0.058, 0.36], [0.078, 0.53], [-0.078, 0.53], [-0.058, 0.36]])), colour: LINEN, bone: weights, fuzz: 0.05 }];
  const tie: Lump[] = [
    { shape: appliqué(jacket, 0.013, outline([[-0.016, 0.485], [0.016, 0.485], [0.012, 0.448], [0.037, 0.235], [0, 0.178], [-0.037, 0.235], [-0.012, 0.448]], 0.003)),
      colour: (x, y) => ((x * 0.8 + y + 2) * 34) % 1 < 0.16 ? c.stripe : c.tie, bone: weights, fuzz: 0.1 },
    { shape: ellipsoid([0, 0.484, frontOf(jacket, 0, 0.47) + 0.015], [0.027, 0.022, 0.017]), colour: c.tie, bone: 'chest', k: 0.004, fuzz: 0.1 },
  ];
  const lapel: Lump[] = [{
    shape: appliqué(jacket, 0.0115, outline([[0.004, 0.165], [0.064, 0.2], [0.12, 0.33], [0.096, 0.357], [0.13, 0.384], [0.102, 0.5], [0.064, 0.52], [0.047, 0.36]], 0.003)),
    colour: c.trim, bone: weights, fuzz: 0.5,
  }];
  const collar: Lump[] = [{
    shape: both(shell(limb([0, 0.47, -0.012], [0, 0.6, 0.004], 0.092, 0.084), 0.012), both(half([0, 0.558, 0.02], [0, 1, 0.3]), half([0, 0.47, 0], [0, -1, 0]))),
    colour: LINEN, bone: 'chest', fuzz: 0.05,
  }];
  const trimmings: Lump[] = [
    { shape: appliqué(jacket, 0.0065, outline([[0.122, 0.335], [0.176, 0.342], [0.175, 0.326], [0.122, 0.319]], 0.002)), colour: c.trim, bone: 'chest', fuzz: 0.3 },
    { shape: appliqué(jacket, 0.0105, outline([[0.128, 0.336], [0.133, 0.369], [0.147, 0.349], [0.159, 0.373], [0.171, 0.341]], 0.002)), colour: c.square ?? VERMILION, bone: 'chest', k: 0.001, bleed: 0.0008, fuzz: 0.1 },
    ...[0.052, -0.052].flatMap((x) => [0.138, 0.072].map((y) => button(jacket, x, y, 0.0125, BRASS, 'spine'))),
  ];
  return [
    { name: 'torso', clay: new Clay(torso), bounds: [[-0.26, -0.14, -0.2], [0.26, 0.55, 0.22]], cell: 0.0075 },
    { name: 'shirt', clay: new Clay(shirt), bounds: [[-0.1, 0.15, 0.02], [0.1, 0.55, 0.2]], cell: 0.0045 },
    { name: 'tie', clay: new Clay(tie), bounds: [[-0.06, 0.15, 0.04], [0.06, 0.53, 0.2]], cell: 0.0034, crisp: true },
    { name: 'lapel', clay: new Clay(lapel), bounds: [[-0.01, 0.14, -0.01], [0.15, 0.54, 0.2]], cell: 0.0036, crisp: true, mirrored: true },
    { name: 'collar', clay: new Clay(collar), bounds: [[-0.13, 0.44, -0.13], [0.13, 0.62, 0.13]], cell: 0.0046, crisp: true },
    { name: 'trimmings', clay: new Clay(trimmings), bounds: [[-0.09, 0.04, 0.02], [0.2, 0.39, 0.21]], cell: 0.0032, crisp: true },
    trousers(c.legs, c.shoes),
  ];
}

/** Shirt sleeves, a waistcoat with a watch chain, and a bow tie. */
function waistcoat(c: { shirt: Colour; cloth: Colour; trim: Colour; bow: Colour; knot: Colour }): Piece[] {
  const body = melt(0.1,
    ellipsoid([0, 0.2, 0.015], [0.222, 0.23, 0.215]),
    ellipsoid([0, 0.36, 0.03], [0.168, 0.15, 0.158]),
    ellipsoid([0, 0.03, -0.01], [0.2, 0.13, 0.19]));
  const weights = torsoWeights(0.16, 0.34);
  const armhole = bothSides(place(puck([0, 0, 0], 0.076, 0.2, 0.01, [0, 0, 90]), [0.2, 0.375, 0.02]));
  const vestCut = outline([[-0.4, -0.3], [0.4, -0.3], [0.4, 0.4], [0.13, 0.475], [0.088, 0.45], [0, 0.245], [-0.088, 0.45], [-0.13, 0.475], [-0.4, 0.4]], 0.002);
  const back = outline([[-0.4, -0.3], [0.4, -0.3], [0.4, 0.4], [0.13, 0.485], [-0.13, 0.485], [-0.4, 0.4]], 0.002);
  const vestShape: Dist = (x, y, z) => Math.max(shell(grow(body, 0.0065), 0.011)(x, y, z), z > 0.02 ? vestCut(x, y, z) : back(x, y, z), -armhole(x, y, z));
  const shirt: Lump[] = [
    { shape: body, colour: c.shirt, bone: weights, fuzz: 0.05 },
    ...[-0.034, -0.017, 0.017, 0.034].map((x): Lump => ({ shape: both(outline([[x - 0.001, 0.24], [x + 0.001, 0.24], [x + 0.001, 0.5], [x - 0.001, 0.5]]), front), op: 'cut', colour: hex('#cfc5b2'), k: 0.003 })),
  ];
  const vest: Lump[] = [
    { shape: vestShape, colour: c.cloth, bone: weights, fuzz: 0.3, pattern: 'weave' },
    { shape: both(outline([[-0.0014, -0.3], [0.0014, -0.3], [0.0014, 0.25], [-0.0014, 0.25]]), front), op: 'cut', colour: c.trim, k: 0.003 },
  ];
  const lapel: Lump[] = [{
    shape: appliqué(body, 0.0185, outline([[0.003, 0.235], [0.05, 0.275], [0.115, 0.4], [0.132, 0.458], [0.09, 0.46], [0.054, 0.365]], 0.003)),
    colour: c.trim, bone: weights, fuzz: 0.5,
  }];
  const chainAt = (x: number, y: number, lift: number): V3 => [x, y, frontOf(body, x, y) + lift];
  const trimmings: Lump[] = [
    ...[0.2, 0.145, 0.09, 0.035].map((y) => button((x, yy, z) => body(x, yy, z) - 0.0115, 0.0165, y, 0.0125, BRASS, 'spine')),
    { shape: tube([chainAt(0.02, 0.09, 0.016), chainAt(0.055, 0.06, 0.016), chainAt(0.1, 0.066, 0.016), chainAt(0.136, 0.112, 0.015)], [0.0042, 0.0042, 0.0042, 0.0042], 20), colour: BRASS, bone: 'spine', k: 0.001, fuzz: 0 },
    { shape: appliqué(body, 0.016, outline([[0.105, 0.113], [0.172, 0.123], [0.171, 0.107], [0.105, 0.097]], 0.002)), colour: c.trim, bone: 'spine', k: 0.001, bleed: 0.001, fuzz: 0.3 },
  ];
  const neckwear: Lump[] = [
    { shape: both(shell(limb([0, 0.44, 0.02], [0, 0.57, 0.028], 0.101, 0.092), 0.012), both(half([0, 0.524, 0.03], [0, 1, 0.12]), half([0, 0.455, 0], [0, -1, 0]))), colour: c.shirt, bone: 'chest', fuzz: 0.05 },
    { shape: bothSides(melt(0.012, limb([0.012, 0.485, 0.138], [0.066, 0.493, 0.126], 0.0115, 0.029), limb([0.062, 0.508, 0.127], [0.066, 0.476, 0.127], 0.0155, 0.0155))), colour: c.bow, bone: 'chest', k: 0.001, fuzz: 0.2 },
    { shape: roundBox([0, 0.487, 0.143], [0.0145, 0.017, 0.013], 0.006), colour: c.knot, bone: 'chest', k: 0.001, fuzz: 0.2 },
  ];
  return [
    { name: 'shirt', clay: new Clay(shirt), bounds: [[-0.26, -0.13, -0.23], [0.26, 0.54, 0.26]], cell: 0.0078 },
    { name: 'vest', clay: new Clay(vest), bounds: [[-0.27, -0.14, -0.24], [0.27, 0.51, 0.27]], cell: 0.0054 },
    { name: 'lapel', clay: new Clay(lapel), bounds: [[-0.01, 0.21, 0.02], [0.16, 0.48, 0.27]], cell: 0.0036, crisp: true, mirrored: true },
    { name: 'trimmings', clay: new Clay(trimmings), bounds: [[-0.02, 0.0, 0.1], [0.2, 0.24, 0.28]], cell: 0.0032, crisp: true },
    { name: 'neckwear', clay: new Clay(neckwear), bounds: [[-0.14, 0.42, -0.13], [0.14, 0.6, 0.19]], cell: 0.0044, crisp: true },
  ];
}

// ---------------------------------------------------------------- the llama

/** Everything on the neck is modelled at one size and then enlarged, because faces have to read from across a room. */
const enlarge = (p: V3, s: number, about: V3, shift: V3): V3 => p.map((v, a) => (v - about[a]) * s + about[a] + shift[a]) as unknown as V3;

function llama(): Puppet {
  const fleece = hex('#f0e4cc');
  const fleeceDeep = hex('#cdb48c');
  const face = hex('#e7d5b6');
  const ochre = hex('#c67f1c');
  const ochreDark = hex('#94560f');
  const petrol = hex('#123f49');
  const nose = hex('#4b322c');
  const horn = hex('#3b2a26');

  const about: V3 = [0, 0.5, 0], shift: V3 = [0, -0.055, 0], size = 1.2;
  const neckTube = tube([[0, 0.47, -0.014], [0, 0.6, -0.006], [0, 0.73, 0.012], [0, 0.845, 0.03], [0, 0.9, 0.04]], [0.066, 0.062, 0.06, 0.063, 0.05]);
  const woolly = (d: Dist, curl: number, depth: number): Dist => (x, y, z) => {
    const s = d(x, y, z);
    if (s > depth * 3) return s - depth;
    // Curls of two sizes, pushed about by noise so they do not line up like cobbles.
    const n = noise(x * 24, y * 24, z * 24) * 0.008;
    return s - (curls(x + n, y * 0.9 - n, z + n, curl) * 0.72 + curls(x - n, y, z, curl * 0.52) * 0.28) * depth;
  };
  const alongNeck = (_x: number, y: number) => {
    const a = smooth(0.5, 0.6, y), b = smooth(0.62, 0.74, y), c = smooth(0.76, 0.87, y);
    return { chest: 1 - a, neck1: a * (1 - b), neck2: a * b * (1 - c), head: a * b * c };
  };
  const wool = (x: number, y: number, z: number): Colour => {
    const n = noise(x * 24, y * 24, z * 24) * 0.008;
    const t = curls(x + n, y * 0.9 - n, z + n, 0.029) * 0.8 + 0.25 * noise(x * 60, y * 60, z * 60);
    return [0, 1, 2].map((i) => fleeceDeep[i] + (fleece[i] - fleeceDeep[i]) * smooth(0.05, 0.7, t)) as unknown as Colour;
  };
  const muzzle = melt(0.045,
    ellipsoid([0, 0.925, 0.062], [0.071, 0.071, 0.083]),
    limb([0, 0.905, 0.105], [0, 0.876, 0.212], 0.056, 0.042),
    ellipsoid([0, 0.868, 0.218], [0.043, 0.032, 0.036]),
    ellipsoid([0, 0.85, 0.182], [0.036, 0.028, 0.06]));
  const smile = bothSides(stitch(muzzle, [[0, 0.8585, 0.262], [0.021, 0.856, 0.25], [0.039, 0.857, 0.214], [0.046, 0.863, 0.182], [0.049, 0.8755, 0.157]], 0.0034, 14));
  const features = new Clay([
    { shape: both(both(grow(muzzle, 0.0032), melt(0.012, ellipsoid([0, 0.897, 0.246], [0.034, 0.0165, 0.034]), ellipsoid([0, 0.884, 0.25], [0.0165, 0.0165, 0.03]))), front), colour: nose, bone: 'head', fuzz: 0.15 },
    { shape: bothSides(ellipsoid([0.0185, 0.894, 0.253], [0.0052, 0.0088, 0.012], [0, 0, 38])), op: 'paint', colour: hex('#160c0a'), bleed: 0.0008, fuzz: 0 },
    { shape: stitch(muzzle, [[0, 0.874, 0.262], [0, 0.8585, 0.262]], 0.0032, 5), colour: nose, bone: 'head', k: 0.001, fuzz: 0.1 },
    { shape: smile, colour: nose, bone: 'head', k: 0.001, fuzz: 0.1 },
  ]);
  const headClay = new Clay([
    { shape: woolly(neckTube, 0.029, 0.0115), colour: wool, bone: alongNeck, fuzz: 1 },
    { shape: woolly(bothSides(ellipsoid([0.04, 0.888, 0.03], [0.047, 0.055, 0.058])), 0.027, 0.011), colour: wool, bone: 'head', k: 0.03, fuzz: 1 },
    { shape: muzzle, colour: face, bone: 'head', k: 0.022, bleed: 0.008, fuzz: 0.45 },
    // Heavy brow ridges give it the half-asleep look.
    { shape: bothSides(ellipsoid([0.05, 0.953, 0.106], [0.028, 0.014, 0.025], [16, 28, -14])), colour: face, bone: 'head', k: 0.018, fuzz: 0.45 },
    { shape: bothSides(sphere([0.053, 0.929, 0.118], 0.0245)), op: 'cut', colour: hex('#6f5140'), k: 0.007 },
    // A little warmth in the cheeks.
    { shape: bothSides(ellipsoid([0.066, 0.888, 0.13], [0.024, 0.02, 0.03])), op: 'paint', colour: hex('#dcae8c'), bleed: 0.016, fuzz: 0.5 },
    // The fringe, falling over one eye a little more than the other.
    { shape: woolly(melt(0.03, ellipsoid([0, 0.992, 0.042], [0.068, 0.048, 0.066]), ellipsoid([-0.012, 0.98, 0.1], [0.05, 0.031, 0.034], [32, 0, 10]), ellipsoid([-0.03, 0.965, 0.112], [0.026, 0.02, 0.022])), 0.029, 0.017), colour: wool, bone: 'head', k: 0.012, fuzz: 1 },
  ]);
  const ear: Lump[] = [
    { shape: tube([[0.045, 0.968, 0.02], [0.073, 1.035, 0.004], [0.084, 1.105, 0.008], [0.066, 1.168, 0.03]], [0.018, 0.027, 0.022, 0.006]), colour: fleece, bone: 'earL', fuzz: 0.8 },
    { shape: tube([[0.052, 0.99, 0.045], [0.076, 1.04, 0.032], [0.084, 1.1, 0.032], [0.07, 1.15, 0.046]], [0.012, 0.02, 0.0155, 0.004]), op: 'cut', colour: hex('#c58a74'), k: 0.006, bleed: 0.004, fuzz: 0.3 },
  ];
  const arms = arm({
    shoulder: [0.172, 0.448, 0.002], upper: 0.262, fore: 0.262,
    sleeve: { upper: 0.064, elbow: 0.053, wrist: 0.045, colour: ochre, puff: 0 },
    cuff: { colour: LINEN, radius: 0.0415, length: 0.036 }, patch: hex('#6b3d1c'),
    hand: {
      palm: fleece, tip: horn, feathered: false, palmSize: [0.042, 0.028, 0.042], thumb: { length: 0.06, radius: 0.0155 },
      fingers: [{ angle: 10, length: 0.076, radius: 0.0205, z: 0.02 }, { angle: -10, length: 0.076, radius: 0.0205, z: -0.02 }],
    },
  });
  const up = (p: V3) => enlarge(p, size, about, shift);

  return {
    name: 'llama',
    bones: [
      ...BODY_BONES(0.33),
      { name: 'neck1', parent: 'chest', at: up([0, 0.56, -0.01]) },
      { name: 'neck2', parent: 'neck1', at: up([0, 0.69, 0.006]) },
      { name: 'head', parent: 'neck2', at: up([0, 0.86, 0.032]) },
      { name: 'earL', parent: 'head', at: up([0.05, 0.975, 0.02]) },
      ...arms.bones,
    ],
    pieces: [
      ...suit({ cloth: ochre, trim: ochreDark, tie: petrol, stripe: hex('#d9a441'), legs: hex('#54483f'), shoes: horn }),
      { name: 'head', clay: headClay.scaled(size, about, shift), bounds: [[-0.15, 0.44, -0.13], [0.15, 1.12, 0.34]], cell: 0.0046 },
      { name: 'features', clay: features.scaled(size, about, shift), bounds: [[-0.08, 0.85, 0.12], [0.08, 0.97, 0.34]], cell: 0.0026, crisp: true },
      { name: 'ear', clay: new Clay(ear).scaled(size, about, shift), bounds: [[0.0, 0.94, -0.05], [0.15, 1.28, 0.1]], cell: 0.0046, mirrored: true },
      ...arms.pieces,
    ],
    eyes: [1, -1].map((s) => ({
      at: up([0.0505 * s, 0.929, 0.1115]), radius: 0.0232 * size, facing: [0.42 * s, 0.0, 0.9] as V3,
      lid: '#d8c19a', iris: '#2a1912', white: '#efe6d4', lashes: true,
    })),
  };
}

// ---------------------------------------------------------------- the quail

function quail(): Puppet {
  const slate = hex('#4f6f93');
  const slateLight = hex('#8ea8c0');
  const chestnut = hex('#6e3417');
  const mask = hex('#17151b');
  const cream = hex('#f4ecd9');
  const cobalt = hex('#1b3f8c');
  const cobaltDark = hex('#112a5e');
  const horn = hex('#2c282c');

  const leg = bothSides(melt(0.05, limb([0.09, 0.02, 0.02], [0.115, 0.03, 0.31], 0.09, 0.06), limb([0.115, 0.02, 0.32], [0.118, -0.31, 0.3], 0.056, 0.038)));
  const shin = hex('#b9793a');
  const legs: Lump[] = [
    { shape: leg, colour: hex('#39414f'), bone: 'root', fuzz: 0.2 },
    { shape: bothSides(limb([0.118, -0.3, 0.3], [0.118, -0.41, 0.31], 0.015, 0.014)), colour: shin, bone: 'root', k: 0.004, fuzz: 0 },
    { shape: bothSides(melt(0.01, limb([0.118, -0.42, 0.31], [0.118, -0.43, 0.41], 0.014, 0.008), limb([0.118, -0.42, 0.31], [0.165, -0.43, 0.39], 0.013, 0.008), limb([0.118, -0.42, 0.31], [0.072, -0.43, 0.39], 0.013, 0.008))), colour: shin, bone: 'root', k: 0.004, fuzz: 0 },
  ];

  const plumage = (_x: number, y: number): Colour =>
    [0, 1, 2].map((i) => slateLight[i] + (slate[i] - slateLight[i]) * smooth(0.5, 0.62, y)) as unknown as Colour;
  const alongNeck = (_x: number, y: number) => {
    const a = smooth(0.49, 0.56, y), b = smooth(0.56, 0.64, y);
    return { chest: 1 - a, neck1: a * (1 - b), head: a * b };
  };
  const about: V3 = [0, 0.5, 0.02], shift: V3 = [0, -0.012, 0], size = 1.22;
  const headShape = melt(0.055,
    melt(0.03, ellipsoid([0, 0.688, 0.045], [0.099, 0.094, 0.104]), ellipsoid([0, 0.655, 0.075], [0.074, 0.062, 0.075])),
    limb([0, 0.47, 0.024], [0, 0.63, 0.036], 0.08, 0.072));
  const stripes = new Clay([
    { shape: bothSides(ribbon(headShape, [[0.012, 0.742, 0.146], [0.046, 0.748, 0.126], [0.086, 0.735, 0.074], [0.1, 0.702, 0.024], [0.096, 0.652, -0.012]], [0.006, 0.0125, 0.0125, 0.0105, 0.004], 0.0036)), colour: cream, bone: 'head', fuzz: 0.6 },
    { shape: bothSides(ribbon(headShape, [[0.094, 0.68, 0.07], [0.09, 0.63, 0.088], [0.078, 0.582, 0.098], [0.042, 0.545, 0.115], [0, 0.534, 0.12]], [0.0045, 0.0105, 0.012, 0.0115, 0.0115], 0.0036)), colour: cream, bone: alongNeck, k: 0.002, fuzz: 0.6 },
  ]);
  // A short stout beak in two parts.
  const beak = new Clay([
    { shape: melt(0.012, ellipsoid([0, 0.682, 0.146], [0.0255, 0.0205, 0.03]), limb([0, 0.684, 0.154], [0, 0.664, 0.197], 0.018, 0.0042)), colour: horn, bone: 'head', fuzz: 0 },
    { shape: melt(0.01, ellipsoid([0, 0.6555, 0.146], [0.0195, 0.0095, 0.024]), limb([0, 0.6545, 0.152], [0, 0.6505, 0.18], 0.0085, 0.0036)), colour: hex('#4b4146'), bone: 'head', k: 0.0005, bleed: 0.0008, fuzz: 0 },
  ]);
  const headClay = new Clay([
    { shape: headShape, colour: plumage, bone: alongNeck, fuzz: 0.7, pattern: 'feathers' },
    // Chestnut cap, black bib, and the white lines that make a quail look permanently surprised.
    { shape: ellipsoid([0, 0.755, -0.01], [0.108, 0.07, 0.108], [14, 0, 0]), op: 'paint', colour: chestnut, bleed: 0.0025, fuzz: 0.7 },
    { shape: ellipsoid([0, 0.625, 0.128], [0.074, 0.088, 0.078], [-8, 0, 0]), op: 'paint', colour: mask, bleed: 0.0025, fuzz: 0.6 },
    { shape: bothSides(ellipsoid([0.058, 0.692, 0.115], [0.038, 0.031, 0.05])), op: 'paint', colour: mask, bleed: 0.0025, fuzz: 0.6 },
    { shape: bothSides(sphere([0.056, 0.7, 0.122], 0.0245)), op: 'cut', colour: mask, k: 0.006 },
  ]);
  const plumeTube = tube([[0, 0.765, 0.05], [0, 0.835, 0.052], [0, 0.9, 0.082], [0, 0.924, 0.142], [0, 0.886, 0.196]], [0.006, 0.0125, 0.0225, 0.0325, 0.017], 22);
  const plume = new Clay([{
    shape: (x, y, z) => plumeTube(x * 1.6, y, z) * 0.72, colour: mask, fuzz: 0.7,
    bone: (_x, y, z) => { const t = smooth(0.83, 0.915, y + (z - 0.06) * 0.45); return { plume1: 1 - t, plume2: t }; },
  }]);
  const arms = arm({
    shoulder: [0.158, 0.376, 0.022], upper: 0.24, fore: 0.25,
    sleeve: { upper: 0.063, elbow: 0.057, wrist: 0.042, colour: LINEN, puff: 0.018 },
    cuff: { colour: hex('#e9e0cc'), radius: 0.0405, length: 0.038 },
    garter: VERMILION,
    hand: {
      palm: slate, tip: hex('#1f3049'), feathered: true, palmSize: [0.04, 0.023, 0.04], thumb: { length: 0.058, radius: 0.0125 },
      fingers: [
        { angle: 15, length: 0.08, radius: 0.017, z: 0.0245 },
        { angle: 0, length: 0.1, radius: 0.0178, z: 0 },
        { angle: -15, length: 0.08, radius: 0.017, z: -0.0245 },
      ],
    },
  });
  const tail: Lump[] = [{
    shape: melt(0.03, ellipsoid([0, 0.08, -0.2], [0.12, 0.09, 0.07], [-26, 0, 0]), ellipsoid([0, 0.02, -0.26], [0.085, 0.045, 0.06], [-34, 0, 0])),
    colour: slate, bone: 'root', fuzz: 0.7, pattern: 'feathers',
  }];
  const up = (p: V3) => enlarge(p, size, about, shift);

  return {
    name: 'quail',
    bones: [
      ...BODY_BONES(0.3),
      { name: 'neck1', parent: 'chest', at: up([0, 0.51, 0.02]) },
      { name: 'head', parent: 'neck1', at: up([0, 0.6, 0.032]) },
      { name: 'plume1', parent: 'head', at: up([0, 0.77, 0.052]) },
      { name: 'plume2', parent: 'plume1', at: up([0, 0.885, 0.075]) },
      ...arms.bones,
    ],
    pieces: [
      ...waistcoat({ shirt: LINEN, cloth: cobalt, trim: cobaltDark, bow: VERMILION, knot: hex('#a82c18') }),
      { name: 'tail', clay: new Clay(tail), bounds: [[-0.15, -0.06, -0.36], [0.15, 0.2, -0.1]], cell: 0.0085 },
      { name: 'legs', clay: new Clay(legs), bounds: [[-0.24, -0.47, -0.1], [0.24, 0.13, 0.45]], cell: 0.0085 },
      { name: 'head', clay: headClay.scaled(size, about, shift), bounds: [[-0.15, 0.43, -0.11], [0.15, 0.86, 0.26]], cell: 0.0042 },
      { name: 'stripes', clay: stripes.scaled(size, about, shift), bounds: [[-0.15, 0.5, -0.05], [0.15, 0.83, 0.22]], cell: 0.0034, crisp: true },
      { name: 'beak', clay: beak.scaled(size, about, shift), bounds: [[-0.05, 0.62, 0.13], [0.05, 0.75, 0.26]], cell: 0.0034, crisp: true },
      { name: 'plume', clay: plume.scaled(size, about, shift), bounds: [[-0.05, 0.78, 0.0], [0.05, 1.07, 0.3]], cell: 0.0046 },
      ...arms.pieces,
    ],
    eyes: [1, -1].map((s) => ({
      at: up([0.0535 * s, 0.7, 0.117]), radius: 0.0235 * size, facing: [0.4 * s, 0.03, 0.91] as V3,
      lid: '#3a3440', iris: '#120d0c', white: '#eda43a', lashes: false,
    })),
  };
}

// ---------------------------------------------------------------- the players that are not models

/** What two travellers made of luggage can have in common, and what tells them apart. */
interface Luggage {
  name: string;
  canvas: Colour; leather: Colour; leatherDark: Colour; wood: Colour; sleeve: Colour;
  hat: Lump[];
  /** Pieces that need a finer mesh of their own. */
  trinkets?: Piece[];
  label: Lump[];
  eyes: { lid: string; iris: string; white: string };
}

/** The baseline bot is a traveller made of luggage: a trunk for a body and a suitcase for a head. */
function suitcase(): Puppet {
  const hatFelt = hex('#2c2f38');
  return luggage({
    name: 'suitcase',
    canvas: hex('#5d6a58'), leather: hex('#a9672f'), leatherDark: hex('#5b3015'), wood: hex('#7a4f2b'), sleeve: hex('#454b55'),
    hat: [
      { shape: puck([0, 0.703, 0.008], 0.152, 0.0075, 0.006, [3, 0, 0]), colour: hatFelt, bone: 'head', fuzz: 0.6 },
      { shape: melt(0.03, puck([0, 0.75, 0.004], 0.098, 0.046, 0.03, [3, 0, 0]), ellipsoid([0, 0.782, 0.002], [0.094, 0.034, 0.094])), colour: hatFelt, bone: 'head', k: 0.012, fuzz: 0.6 },
      { shape: puck([0, 0.722, 0.006], 0.1015, 0.0125, 0.002, [3, 0, 0]), colour: VERMILION, bone: 'head', k: 0.001, fuzz: 0.2 },
    ],
    label: [
      // Two hotel stickers and a claim ticket.
      { shape: place(roundBox([0, 0, 0], [0.034, 0.024, 0.0015], 0.0012), [-0.045, 0.16, 0.1465], [0, 0, 11]), colour: (x, y) => (Math.abs(y - 0.16 - (x + 0.045) * 0.19) < 0.007 ? VERMILION : LINEN), bone: 'spine', fuzz: 0 },
      { shape: puck([0.044, 0.1, 0.1465], 0.028, 0.0015, 0.0008, [90, 0, 0]), colour: (x, y) => (Math.hypot(x - 0.044, y - 0.1) < 0.017 ? hex('#e2ae3f') : hex('#234c8c')), bone: 'spine', k: 0.0005, fuzz: 0 },
    ],
    eyes: { lid: '#c99a45', iris: '#241a10', white: '#f0dca6' },
  });
}

/** Its crooked cousin: black lacquer, a mask over the eyes, and an ace up where everybody can see it. */
function sharp(): Puppet {
  const straw = hex('#e8dcc2'), night = hex('#17151b'), red = hex('#b3241a'), card = hex('#fbf6e8');
  // A mask of two almond shapes on a ribbon that runs around the case.
  const almonds = bothSides(outline([[0.03, 0.628], [0.045, 0.655], [0.085, 0.676], [0.132, 0.678], [0.158, 0.662], [0.15, 0.622], [0.126, 0.593], [0.084, 0.583], [0.048, 0.6]], 0.006));
  const ribbon: Dist = (_x, y) => Math.abs(y - 0.634) - 0.013;
  const mask = both(grow(HEAD_BOX, 0.0035), melt(0.012, both(almonds, front), ribbon));
  const [at, turned]: [V3, V3] = [[0.066, 0.76, 0.0968], [-6, 33, -16]];
  const pip = place((x, y) => Math.abs(x) / 0.0125 + Math.abs(y) / 0.0175 - 1, at, turned);
  const suit = (x: number, colour: Colour): Lump => ({
    shape: puck([x, 0.13, 0.1465], 0.0165, 0.0015, 0.0008, [90, 0, 0]), k: 0.0005, bone: 'spine', fuzz: 0,
    colour: (px, py) => (Math.abs(px - x) / 0.0082 + Math.abs(py - 0.13) / 0.011 < 1 ? colour : LINEN),
  });
  return luggage({
    name: 'sharp',
    canvas: hex('#2a2a33'), leather: hex('#6e262b'), leatherDark: hex('#2b1013'), wood: hex('#4a1c22'), sleeve: hex('#24242c'),
    hat: [
      // A gambler's straw: a wide flat brim, a flat crown and a black band.
      { shape: puck([0, 0.704, 0.012], 0.184, 0.0065, 0.005, [4, 0, 0]), colour: straw, bone: 'head', fuzz: 0.25 },
      { shape: puck([0, 0.748, 0.006], 0.103, 0.045, 0.012, [4, 0, 0]), colour: straw, bone: 'head', k: 0.008, fuzz: 0.25 },
    ],
    trinkets: [
      { name: 'band', bounds: [[-0.12, 0.695, -0.11], [0.12, 0.76, 0.125]], cell: 0.0036, crisp: true, clay: new Clay([{ shape: puck([0, 0.727, 0.008], 0.1064, 0.0145, 0.001, [4, 0, 0]), colour: night, bone: 'head', fuzz: 0.3 }]) },
      { name: 'ace', bounds: [[0.02, 0.7, 0.05], [0.115, 0.82, 0.135]], cell: 0.0017, crisp: true, clay: new Clay([{ shape: place(roundBox([0, 0, 0], [0.0265, 0.037, 0.0014], 0.0012), at, turned), colour: (x, y, z) => (pip(x, y, z) < 0 ? red : card), bone: 'head', fuzz: 0 }]) },
      { name: 'mask', bounds: [[-0.2, 0.56, -0.125], [0.2, 0.7, 0.165]], cell: 0.0036, crisp: true, clay: new Clay([{ shape: mask, colour: night, bone: 'head', fuzz: 0.5 }]) },
    ],
    label: [suit(-0.058, night), suit(-0.02, red), suit(0.018, night), suit(0.056, red)],
    eyes: { lid: '#6e262b', iris: '#160d0c', white: '#f3e2ae' },
  });
}

const HEAD_BOX = roundBox([0, 0.6, 0.02], [0.182, 0.098, 0.128], 0.03);

function luggage(look: Luggage): Puppet {
  const { canvas: canvasGreen, leather: tan, leatherDark: tanDark, wood } = look;
  const bodyWeights = torsoWeights(0.18, 0.38);
  const trunkBox = roundBox([0, 0.205, 0], [0.2, 0.245, 0.145], 0.022);
  const trunk: Lump[] = [
    { shape: trunkBox, colour: canvasGreen, bone: bodyWeights, fuzz: 0.3 },
    { shape: both(shell(roundBox([0, 0.205, 0], [0.203, 0.248, 0.148], 0.022), 0.003), (_x, y) => Math.abs(y - 0.33) - 0.0016), op: 'cut', colour: tanDark, k: 0.002 },
  ];
  const slats: Lump[] = [
    ...[-0.115, 0.115].map((x): Lump => ({ shape: roundBox([x, 0.205, 0], [0.017, 0.254, 0.154], 0.006), colour: wood, bone: bodyWeights, k: 0.001, fuzz: 0 })),
    ...[-1, 1].flatMap((x) => [-0.03, 0.44].flatMap((y) => [-1, 1].map((z): Lump => ({ shape: roundBox([x * 0.184, y, z * 0.129], [0.026, 0.026, 0.026], 0.014), colour: BRASS, bone: y > 0.2 ? 'chest' : 'spine', k: 0.001, fuzz: 0 })))),
    { shape: roundBox([0, 0.33, 0.152], [0.034, 0.03, 0.008], 0.005), colour: BRASS, bone: 'chest', k: 0.001, fuzz: 0 },
    { shape: bothSides(puck([0.0, 0.322, 0.16], 0.0065, 0.004, 0.001, [90, 0, 0])), op: 'cut', colour: hex('#241a10'), k: 0.001 },
  ];
  const headWeights = { head: 1 };
  const case_: Lump[] = [
    { shape: HEAD_BOX, colour: (x, y, z) => { const v = 0.9 + 0.2 * noise(x * 26, y * 26, z * 26); return [tan[0] * v, tan[1] * v, tan[2] * v]; }, bone: () => headWeights, fuzz: 0.12 },
    { shape: limb([0, 0.44, 0.0], [0, 0.52, 0.01], 0.06, 0.06), colour: tanDark, bone: (_x, y) => { const t = smooth(0.45, 0.52, y); return { chest: 1 - t, neck1: t }; }, k: 0.002, fuzz: 0.1 },
    // The seam where the lid meets the case doubles as a very flat mouth.
    { shape: both(shell(roundBox([0, 0.6, 0.02], [0.183, 0.099, 0.129], 0.03), 0.007), (_x, y) => Math.abs(y - 0.581) - 0.0022), op: 'cut', colour: hex('#2a1509'), k: 0.002 },
    ...[-1, 1].flatMap((x) => [0.516, 0.684].map((y): Lump => ({ shape: sphere([x * 0.172, y, 0.138], 0.05), op: 'paint', colour: tanDark, bleed: 0.0014, fuzz: 0.1 }))),
    { shape: bothSides(sphere([0.086, 0.628, 0.142], 0.029)), op: 'cut', colour: tanDark, k: 0.004 },
  ];
  const fittings: Lump[] = [
    { shape: bothSides(both(ring([0.086, 0.628, 0.149], 0.0335, 0.0065, [90, 0, 0]), (_x, _y, z) => 0.143 - z)), colour: BRASS, bone: 'head', fuzz: 0 },
    // The handle hangs like a moustache.
    { shape: tube([[-0.05, 0.556, 0.152], [-0.046, 0.545, 0.176], [0, 0.538, 0.184], [0.046, 0.545, 0.176], [0.05, 0.556, 0.152]], [0.0085, 0.0105, 0.0135, 0.0105, 0.0085], 18), colour: tanDark, bone: 'head', k: 0.001, fuzz: 0.1 },
    { shape: bothSides(puck([0.05, 0.557, 0.15], 0.0135, 0.008, 0.003, [90, 0, 0])), colour: BRASS, bone: 'head', k: 0.001, fuzz: 0 },
  ];
  const arms = arm({
    shoulder: [0.196, 0.36, 0.0], upper: 0.24, fore: 0.25,
    sleeve: { upper: 0.046, elbow: 0.043, wrist: 0.038, colour: look.sleeve, puff: 0 },
    cuff: { colour: LINEN, radius: 0.045, length: 0.03 },
    hand: {
      palm: LINEN, tip: LINEN, feathered: false, palmSize: [0.042, 0.027, 0.042], thumb: { length: 0.06, radius: 0.0155 },
      fingers: [
        { angle: 12, length: 0.074, radius: 0.0165, z: 0.025 },
        { angle: 0, length: 0.084, radius: 0.0168, z: 0 },
        { angle: -12, length: 0.074, radius: 0.0165, z: -0.025 },
      ],
    },
  });
  return {
    name: look.name,
    bones: [
      ...BODY_BONES(0.3),
      { name: 'neck1', parent: 'chest', at: [0, 0.46, 0] },
      { name: 'head', parent: 'neck1', at: [0, 0.52, 0.01] },
      ...arms.bones,
    ],
    pieces: [
      { name: 'trunk', clay: new Clay(trunk), bounds: [[-0.23, -0.07, -0.18], [0.23, 0.49, 0.18]], cell: 0.0066 },
      { name: 'slats', clay: new Clay(slats), bounds: [[-0.23, -0.08, -0.18], [0.23, 0.49, 0.18]], cell: 0.0052, crisp: true },
      { name: 'label', clay: new Clay(look.label), bounds: [[-0.1, 0.06, 0.135], [0.09, 0.2, 0.155]], cell: 0.0022, crisp: true },
      { name: 'case', clay: new Clay(case_), bounds: [[-0.21, 0.36, -0.13], [0.21, 0.72, 0.18]], cell: 0.0052 },
      { name: 'fittings', clay: new Clay(fittings), bounds: [[-0.14, 0.51, 0.11], [0.14, 0.68, 0.21]], cell: 0.0034, crisp: true },
      { name: 'hat', clay: new Clay(look.hat), bounds: [[-0.2, 0.68, -0.19], [0.2, 0.84, 0.21]], cell: 0.0056 },
      ...(look.trinkets ?? []),
      ...arms.pieces,
    ],
    eyes: [1, -1].map((s) => ({
      at: [0.086 * s, 0.628, 0.136] as V3, radius: 0.027, facing: [0.1 * s, 0, 1] as V3,
      ...look.eyes, lashes: false,
    })),
  };
}

// ---------------------------------------------------------------- the visitors, who play for hosted models

/** Fur is never one colour, and where two colours meet the edge is ragged. */
const tufts = (x: number, y: number, z: number): number => noise(x * 46, y * 30, z * 46) * 0.006 + noise(x * 130, y * 80, z * 130) * 0.003;
const blend = (a: Colour, b: Colour, t: number): Colour => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as unknown as Colour;

interface Visitor {
  name: string;
  wears: [cloth: string, trim: string];
  clothes: Piece[];
  /** Height of the chest bone, and where the neck rises from the collar. */
  chest: number;
  arms: ReturnType<typeof arm>;
  head: Lump[];
  /** Noses, beaks, spectacles: small crisp things on the face. */
  features: Lump[];
  faceDepth: number;
  crown: { name: string; lumps: Lump[]; bounds: [V3, V3]; mirrored?: boolean }[];
  bones: Bone[];
  eye: { at: V3; radius: number; facing: V3; lid: string; iris: string; white: string; lashes?: boolean };
}

/** A head on a short neck. Like the others it is modelled at one size and enlarged, so faces read from across the room. */
function visitor(v: Visitor): Puppet {
  const about: V3 = [0, 0.5, 0.02], shift: V3 = [0, -0.012, 0], size = 1.22;
  const up = (p: V3) => enlarge(p, size, about, shift);
  const { at, radius, facing } = v.eye;
  return {
    name: v.name,
    wears: v.wears,
    bones: [
      ...BODY_BONES(v.chest),
      { name: 'neck1', parent: 'chest', at: up([0, 0.51, 0.02]) },
      { name: 'head', parent: 'neck1', at: up([0, 0.6, 0.032]) },
      ...v.bones.map((b) => ({ ...b, at: up(b.at) })),
      ...v.arms.bones,
    ],
    pieces: [
      ...v.clothes,
      { name: 'head', clay: new Clay(v.head).scaled(size, about, shift), bounds: [[-0.19, 0.43, -0.13], [0.19, 0.86, 0.02 + v.faceDepth]], cell: 0.0044 },
      { name: 'features', clay: new Clay(v.features).scaled(size, about, shift), bounds: [[-0.15, 0.58, 0.0], [0.15, 0.81, 0.04 + v.faceDepth]], cell: 0.0029, crisp: true },
      ...v.crown.map((c) => ({ name: c.name, clay: new Clay(c.lumps).scaled(size, about, shift), bounds: [up(c.bounds[0]), up(c.bounds[1])] as [V3, V3], cell: 0.0044, mirrored: c.mirrored })),
      ...v.arms.pieces,
    ],
    eyes: [1, -1].map((s) => ({
      at: up([at[0] * s, at[1], at[2]]), radius: radius * size, facing: [facing[0] * s, facing[1], facing[2]] as V3,
      lid: v.eye.lid, iris: v.eye.iris, white: v.eye.white, lashes: v.eye.lashes ?? false,
    })),
  };
}

const alongShortNeck = (_x: number, y: number) => {
  const a = smooth(0.49, 0.56, y), b = smooth(0.56, 0.64, y);
  return { chest: 1 - a, neck1: a * (1 - b), head: a * b };
};
const PAW = {
  feathered: false, palmSize: [0.041, 0.027, 0.041] as V3, thumb: { length: 0.056, radius: 0.015 },
  fingers: [{ angle: 13, length: 0.068, radius: 0.0172, z: 0.0245 }, { angle: 0, length: 0.078, radius: 0.0178, z: 0 }, { angle: -13, length: 0.068, radius: 0.0172, z: -0.0245 }],
};
const WING = {
  feathered: true, palmSize: [0.04, 0.023, 0.04] as V3, thumb: { length: 0.058, radius: 0.0125 },
  fingers: [{ angle: 15, length: 0.084, radius: 0.017, z: 0.0245 }, { angle: 0, length: 0.106, radius: 0.0178, z: 0 }, { angle: -15, length: 0.084, radius: 0.017, z: -0.0245 }],
};
const jacketArm = (cloth: Colour, patch: Colour, cuff: Colour, hand: ArmStyle['hand']) => arm({
  shoulder: [0.172, 0.448, 0.002], upper: 0.25, fore: 0.256,
  sleeve: { upper: 0.064, elbow: 0.053, wrist: 0.045, colour: cloth, puff: 0 }, cuff: { colour: cuff, radius: 0.0415, length: 0.036 }, patch, hand,
});
const shirtArm = (shirt: Colour, cuff: Colour, garter: Colour, hand: ArmStyle['hand']) => arm({
  shoulder: [0.158, 0.376, 0.022], upper: 0.24, fore: 0.25,
  sleeve: { upper: 0.063, elbow: 0.057, wrist: 0.042, colour: shirt, puff: 0.018 }, cuff: { colour: cuff, radius: 0.0405, length: 0.038 }, garter, hand,
});

function fox(): Puppet {
  const rust = hex('#b04a1a'), rustDeep = hex('#7f3110'), cream = hex('#f2e5cb'), soot = hex('#251816');
  const wears: Visitor['wears'] = ['#c4a877', '#80623a'], [camel, camelDark] = wears.map(hex), petrol = hex('#14464a');
  const snout = melt(0.03, limb([0, 0.67, 0.08], [0, 0.6555, 0.208], 0.05, 0.0225), limb([0, 0.642, 0.09], [0, 0.6355, 0.182], 0.034, 0.0155));
  const skull = melt(0.045,
    ellipsoid([0, 0.692, 0.03], [0.099, 0.084, 0.092]),
    bothSides(melt(0.01,
      limb([0.05, 0.672, 0.04], [0.143, 0.632, -0.012], 0.05, 0.004),
      limb([0.048, 0.658, 0.042], [0.126, 0.592, -0.006], 0.045, 0.004),
      limb([0.04, 0.642, 0.042], [0.093, 0.562, 0.004], 0.038, 0.004))),
    snout,
    limb([0, 0.45, 0.004], [0, 0.63, 0.024], 0.074, 0.07));
  const fur = (x: number, y: number, z: number): Colour => {
    const ax = Math.abs(x), t = tufts(x, y, z);
    // Cream runs under the snout, out over the cheeks and down the throat.
    const line = 0.652 + 0.3 * Math.max(0, ax - 0.028) - 0.55 * Math.max(0, ax - 0.092) - 4.5 * Math.max(0, -0.012 - z);
    const top = blend(rustDeep, rust, smooth(-0.35, 0.3, noise(x * 30, y * 22, z * 30) + 0.25));
    return blend(cream, top, smooth(-0.004, 0.004, y - line + t));
  };
  const smirk = bothSides(stitch(snout, [[0, 0.6455, 0.224], [0.014, 0.6435, 0.213], [0.028, 0.6475, 0.178], [0.039, 0.6555, 0.143], [0.047, 0.668, 0.12]], 0.0031, 14));
  const ear: Lump[] = [
    { shape: (x, y, z) => tube([[0.048, 0.735, 0.012], [0.079, 0.81, 0.004], [0.104, 0.892, 0.004]], [0.044, 0.031, 0.0055])(x, y, 0.008 + (z - 0.008) / 0.62) * 0.62, colour: (x, y, z) => blend(rust, soot, smooth(0.845, 0.857, y + tufts(x, y, z))), bone: 'earL', fuzz: 0.75 },
    { shape: tube([[0.054, 0.752, 0.042], [0.08, 0.812, 0.03], [0.1, 0.87, 0.017]], [0.026, 0.018, 0.004]), op: 'cut', colour: hex('#e3c6a0'), k: 0.005, bleed: 0.004, fuzz: 0.6 },
  ];
  return visitor({
    name: 'fox', wears, chest: 0.33, faceDepth: 0.26,
    clothes: suit({ cloth: camel, trim: camelDark, tie: petrol, stripe: hex('#c9d0c0'), square: petrol, legs: hex('#4a3a2c'), shoes: soot }),
    arms: jacketArm(camel, camelDark, LINEN, { palm: soot, tip: hex('#0e0807'), ...PAW }),
    head: [
      { shape: skull, colour: fur, bone: alongShortNeck, fuzz: 0.75 },
      // Brows drawn down towards the nose: this one is always up to something.
      { shape: bothSides(ellipsoid([0.049, 0.7265, 0.1], [0.028, 0.0095, 0.019], [14, 26, 15])), colour: rust, bone: 'head', k: 0.012, fuzz: 0.7 },
      { shape: bothSides(sphere([0.0475, 0.7045, 0.1055], 0.0225)), op: 'cut', colour: rustDeep, k: 0.006 },
    ],
    features: [
      { shape: melt(0.008, ellipsoid([0, 0.6675, 0.229], [0.0175, 0.0135, 0.0135]), ellipsoid([0, 0.656, 0.2285], [0.008, 0.01, 0.009])), colour: soot, bone: 'head', fuzz: 0 },
      { shape: smirk, colour: soot, bone: 'head', k: 0.001, fuzz: 0.1 },
    ],
    crown: [{ name: 'ear', lumps: ear, bounds: [[0.0, 0.69, -0.04], [0.13, 0.91, 0.05]], mirrored: true }],
    bones: [{ name: 'earL', parent: 'head', at: [0.058, 0.75, 0.012] }],
    eye: { at: [0.0455, 0.7045, 0.0995], radius: 0.0218, facing: [0.46, 0.02, 0.88], lid: '#8a3714', iris: '#1b100b', white: '#e6b445' },
  });
}

function badger(): Puppet {
  const white = hex('#efe7d5'), black = hex('#1b181a'), grey = hex('#6f6a66'), greyLight = hex('#9b958d');
  const wears: Visitor['wears'] = ['#0f625c', '#073c39'], [teal, tealDark] = wears.map(hex);
  const snout = melt(0.03, limb([0, 0.672, 0.08], [0, 0.656, 0.19], 0.058, 0.0305), limb([0, 0.638, 0.09], [0, 0.633, 0.168], 0.042, 0.0225));
  const skull = melt(0.05,
    ellipsoid([0, 0.692, 0.026], [0.104, 0.084, 0.098]),
    bothSides(ellipsoid([0.066, 0.645, 0.028], [0.062, 0.057, 0.062], [0, 0, -18])),
    snout,
    limb([0, 0.47, 0.02], [0, 0.62, 0.03], 0.086, 0.09));
  const coat = (x: number, y: number, z: number): Colour => {
    const ax = Math.abs(x), t = tufts(x, y, z);
    // Two black bands run from beside the nose, through the eyes and over the ears.
    const centre = 0.0225 + (0.195 - z) * 0.235, width = 0.011 + (0.195 - z) * 0.074;
    const floor = 0.655 + 0.12 * Math.max(0, 0.12 - z) + 0.95 * Math.max(0, ax - 0.031);
    const band = Math.max(Math.abs(ax - centre) - width, floor - y) + t * 0.7;
    const back = smooth(0.004, -0.03, z + t * 1.6 + (y - 0.69) * 0.25) * smooth(-0.004, 0.012, band + 0.01);
    const pepper = blend(grey, greyLight, smooth(-0.2, 0.6, noise(x * 120, y * 60, z * 120)));
    return blend(blend(black, white, smooth(-0.0022, 0.0022, band)), pepper, back);
  };
  const lens: V3 = [0.0535, 0.7025, 0.1335];
  return visitor({
    name: 'badger', wears, chest: 0.3, faceDepth: 0.255,
    clothes: [...waistcoat({ shirt: LINEN, cloth: teal, trim: tealDark, bow: hex('#dda42c'), knot: hex('#a9771a') }), trousers(hex('#3b3a40'), black)],
    arms: shirtArm(LINEN, hex('#e9e0cc'), hex('#1b181a'), { palm: hex('#2b2729'), tip: hex('#d8cbb2'), ...PAW }),
    head: [
      { shape: skull, colour: coat, bone: alongShortNeck, fuzz: 0.85 },
      { shape: bothSides(ellipsoid([0.051, 0.7275, 0.096], [0.027, 0.0105, 0.02], [14, 24, -6])), colour: coat, bone: 'head', k: 0.012, fuzz: 0.85 },
      { shape: bothSides(sphere([0.0505, 0.7035, 0.1045], 0.0205)), op: 'cut', colour: black, k: 0.006 },
    ],
    features: [
      { shape: melt(0.01, ellipsoid([0, 0.6705, 0.2165], [0.0235, 0.017, 0.0155]), ellipsoid([0, 0.656, 0.215], [0.0105, 0.011, 0.01])), colour: black, bone: 'head', fuzz: 0 },
      { shape: bothSides(stitch(snout, [[0, 0.6455, 0.21], [0.02, 0.642, 0.198], [0.035, 0.6425, 0.165], [0.046, 0.65, 0.13]], 0.0032, 12)), colour: black, bone: 'head', k: 0.001, fuzz: 0.1 },
      // Reading glasses, worn a little low.
      { shape: bothSides(ring(lens, 0.031, 0.0036, [90, 22, 0])), colour: BRASS, bone: 'head', fuzz: 0 },
      { shape: tube([[0.0245, 0.707, 0.146], [0.011, 0.7155, 0.1525], [0, 0.7175, 0.154], [-0.011, 0.7155, 0.1525], [-0.0245, 0.707, 0.146]], [0.0034, 0.0034, 0.0034, 0.0034, 0.0034], 14), colour: BRASS, bone: 'head', k: 0.001, fuzz: 0 },
      { shape: bothSides(limb([0.0825, 0.7045, 0.1215], [0.1105, 0.7155, 0.012], 0.0035, 0.0035)), colour: BRASS, bone: 'head', k: 0.001, fuzz: 0 },
    ],
    crown: [{
      name: 'ear', mirrored: true, bounds: [[0.03, 0.7, -0.05], [0.14, 0.81, 0.04]],
      lumps: [
        { shape: ellipsoid([0.0865, 0.754, -0.004], [0.029, 0.031, 0.0155], [0, 0, -26]), colour: (x, y, z) => blend(black, white, smooth(0.028, 0.0315, Math.hypot(x - 0.079, y - 0.744) + tufts(x, y, z) * 0.4)), bone: 'earL', fuzz: 0.85 },
        { shape: ellipsoid([0.086, 0.752, 0.014], [0.0165, 0.018, 0.0095], [0, 0, -26]), op: 'cut', colour: hex('#5b4a44'), k: 0.005, fuzz: 0.4 },
      ],
    }],
    bones: [{ name: 'earL', parent: 'head', at: [0.075, 0.735, -0.002] }],
    eye: { at: [0.049, 0.7035, 0.0985], radius: 0.0196, facing: [0.42, 0.0, 0.9], lid: '#29252a', iris: '#140f0d', white: '#efe4c8' },
  });
}

function raven(): Puppet {
  const ink = hex('#1c1a26'), sheen = hex('#3d3760'), horn = hex('#121118');
  const wears: Visitor['wears'] = ['#4d3270', '#291839'], [violet, violetDark] = wears.map(hex);
  const skull = melt(0.045,
    ellipsoid([0, 0.694, 0.03], [0.09, 0.083, 0.099]),
    ellipsoid([0, 0.664, 0.062], [0.07, 0.057, 0.068]),
    limb([0, 0.45, 0.004], [0, 0.64, 0.026], 0.076, 0.074));
  const plumage = (x: number, y: number, z: number): Colour => blend(ink, sheen, smooth(-0.15, 0.75, noise(x * 16, y * 12, z * 16) + 0.55 * noise(x * 70, y * 34, z * 70)) * 0.75);
  // A beard of long throat feathers, every raven's pride.
  const beard = Array.from({ length: 11 }, (_, i): Dist => {
    const a = ((i - 5) / 5) * 1.25, r = 0.062 + 0.006 * (i % 2), drop = 0.571 - 0.014 * (i % 2) + 0.018 * Math.abs(a);
    return limb([Math.sin(a) * r, 0.642, 0.02 + Math.cos(a) * r], [Math.sin(a) * r * 1.42, drop, 0.012 + Math.cos(a) * r * 1.5], 0.0185, 0.0035);
  });
  const upper = melt(0.02, ellipsoid([0, 0.692, 0.118], [0.033, 0.029, 0.034]), tube([[0, 0.691, 0.118], [0, 0.6955, 0.168], [0, 0.6855, 0.215], [0, 0.6575, 0.2445]], [0.031, 0.0265, 0.0185, 0.0045], 18));
  const lower = melt(0.012, ellipsoid([0, 0.6575, 0.118], [0.024, 0.0125, 0.03]), limb([0, 0.6575, 0.124], [0, 0.6535, 0.212], 0.0145, 0.0042));
  return visitor({
    name: 'raven', wears, chest: 0.33, faceDepth: 0.26,
    clothes: suit({ cloth: violet, trim: violetDark, tie: hex('#cfc9dc'), stripe: hex('#8f86ab'), square: hex('#e2ae3f'), legs: hex('#2c2933'), shoes: horn }),
    arms: jacketArm(violet, violetDark, LINEN, { palm: hex('#2a2739'), tip: horn, ...WING }),
    head: [
      { shape: skull, colour: plumage, bone: alongShortNeck, fuzz: 0.6, pattern: 'feathers' },
      { shape: melt(0.006, ...beard), colour: plumage, bone: alongShortNeck, k: 0.012, fuzz: 0.6 },
      { shape: bothSides(ellipsoid([0.05, 0.7295, 0.098], [0.029, 0.0105, 0.021], [16, 24, 12])), colour: ink, bone: 'head', k: 0.012, fuzz: 0.6 },
      { shape: bothSides(sphere([0.0545, 0.7055, 0.1065], 0.0225)), op: 'cut', colour: horn, k: 0.006 },
    ],
    features: [
      { shape: upper, colour: horn, bone: 'head', fuzz: 0 },
      { shape: lower, colour: hex('#25232e'), bone: 'head', k: 0.0005, bleed: 0.0008, fuzz: 0 },
      { shape: bothSides(ellipsoid([0.0225, 0.7025, 0.15], [0.005, 0.0042, 0.011], [0, 14, 0])), op: 'cut', colour: hex('#05050a'), k: 0.002 },
    ],
    crown: [{
      name: 'crest', bounds: [[-0.05, 0.72, -0.17], [0.05, 0.86, 0.06]],
      lumps: [-1, 0, 1].map((i): Lump => ({
        shape: tube([[i * 0.012, 0.758, 0.03], [i * 0.017, 0.792 - Math.abs(i) * 0.008, -0.012], [i * 0.022, 0.806 - Math.abs(i) * 0.013, -0.066], [i * 0.028, 0.8 - Math.abs(i) * 0.02, -0.126]], [0.013, 0.0165, 0.0125, 0.003], 18),
        colour: plumage, k: 0.004, fuzz: 0.6, bone: (_x, _y, z) => { const t = smooth(-0.02, -0.08, z); return { plume1: 1 - t, plume2: t }; },
      })),
    }],
    bones: [{ name: 'plume1', parent: 'head', at: [0, 0.77, 0.02] }, { name: 'plume2', parent: 'plume1', at: [0, 0.8, -0.05] }],
    eye: { at: [0.0525, 0.7055, 0.101], radius: 0.022, facing: [0.44, 0.02, 0.89], lid: '#322d45', iris: '#0c0b12', white: '#c3cfe6' },
  });
}

function hare(): Puppet {
  const fur = hex('#a5835c'), furDeep = hex('#77583a'), cream = hex('#f1e5cd'), pink = hex('#cf8f86'), soot = hex('#2a1d19');
  const wears: Visitor['wears'] = ['#a52a5e', '#671338'], [berry, berryDark] = wears.map(hex), shirt = hex('#d9e3ea');
  const snout = melt(0.025, ellipsoid([0, 0.668, 0.088], [0.055, 0.047, 0.062]), bothSides(ellipsoid([0.0215, 0.6515, 0.129], [0.028, 0.0225, 0.0255])), ellipsoid([0, 0.63, 0.106], [0.026, 0.018, 0.03]));
  const skull = melt(0.045,
    ellipsoid([0, 0.698, 0.022], [0.083, 0.083, 0.09]),
    bothSides(ellipsoid([0.05, 0.66, 0.035], [0.042, 0.042, 0.05])),
    snout,
    limb([0, 0.47, 0.02], [0, 0.63, 0.026], 0.078, 0.07));
  const coat = (x: number, y: number, z: number): Colour => {
    const ax = Math.abs(x), t = tufts(x, y, z);
    const top = blend(furDeep, fur, smooth(-0.5, 0.45, noise(x * 90, y * 46, z * 90) + 0.4 * noise(x * 20, y * 20, z * 20)));
    const chin = smooth(-0.004, 0.004, y - 0.659 - 0.18 * ax + 0.6 * Math.max(0, 0.02 - z) + t);
    // Pale rings around the eyes make them look even bigger.
    const ringed = smooth(0.036, 0.0305, Math.hypot(ax - 0.058, y - 0.707, (z - 0.085) * 0.8) + t * 0.6);
    return blend(blend(cream, top, chin), cream, ringed);
  };
  const tip = (x: number, y: number, z: number, along: number): Colour => blend(blend(furDeep, fur, smooth(-0.5, 0.4, noise(x * 80, y * 40, z * 80))), soot, smooth(-0.004, 0.006, along + tufts(x, y, z)));
  const flat = (d: Dist, z0: number, by: number): Dist => (x, y, z) => d(x, y, z0 + (z - z0) / by) * by;
  const upright: Lump[] = [
    { shape: flat(tube([[0.03, 0.75, 0.004], [0.044, 0.83, -0.006], [0.058, 0.93, -0.01], [0.062, 1.035, 0.004]], [0.022, 0.034, 0.034, 0.007], 18), -0.004, 0.55), colour: (x, y, z) => tip(x, y, z, y - 0.982), bone: 'earL', fuzz: 0.75 },
    { shape: tube([[0.034, 0.785, 0.024], [0.047, 0.85, 0.018], [0.058, 0.93, 0.016], [0.06, 1.0, 0.018]], [0.011, 0.0205, 0.0205, 0.004], 16), op: 'cut', colour: pink, k: 0.006, bleed: 0.004, fuzz: 0.4 },
  ];
  // The other ear gave up halfway.
  const folded: Lump[] = [
    { shape: flat(tube([[-0.03, 0.75, 0.004], [-0.046, 0.83, -0.004], [-0.066, 0.905, 0.0], [-0.108, 0.937, 0.012], [-0.15, 0.903, 0.022], [-0.168, 0.843, 0.026]], [0.022, 0.033, 0.032, 0.03, 0.027, 0.007], 22), 0.006, 0.6), colour: (x, y, z) => tip(x, y, z, -x - 0.148 + (0.9 - y) * 0.35), bone: 'earR', fuzz: 0.75 },
    { shape: tube([[-0.034, 0.785, 0.026], [-0.05, 0.85, 0.022], [-0.066, 0.892, 0.022]], [0.011, 0.0195, 0.013], 14), op: 'cut', colour: pink, k: 0.006, bleed: 0.004, fuzz: 0.4 },
  ];
  return visitor({
    name: 'hare', wears, chest: 0.3, faceDepth: 0.19,
    clothes: [...waistcoat({ shirt, cloth: berry, trim: berryDark, bow: hex('#1d2f5c'), knot: hex('#111d3c') }), trousers(hex('#4c4348'), soot)],
    arms: shirtArm(shirt, hex('#f2efe6'), hex('#e0a92f'), { palm: fur, tip: cream, ...PAW }),
    head: [
      { shape: skull, colour: coat, bone: alongShortNeck, fuzz: 0.8 },
      { shape: bothSides(sphere([0.0585, 0.7065, 0.087], 0.0265)), op: 'cut', colour: furDeep, k: 0.006 },
    ],
    features: [
      { shape: melt(0.006, ellipsoid([0, 0.6765, 0.1475], [0.0135, 0.0075, 0.009]), ellipsoid([0, 0.671, 0.1495], [0.006, 0.0085, 0.007])), colour: hex('#b9645f'), bone: 'head', fuzz: 0.1 },
      { shape: stitch(snout, [[0, 0.668, 0.154], [0, 0.653, 0.15]], 0.0028, 5), colour: soot, bone: 'head', k: 0.001, fuzz: 0.1 },
      { shape: bothSides(stitch(snout, [[0, 0.653, 0.15], [0.012, 0.6385, 0.146], [0.028, 0.6345, 0.136], [0.044, 0.642, 0.12]], 0.0028, 12)), colour: soot, bone: 'head', k: 0.001, fuzz: 0.1 },
      { shape: bothSides(roundBox([0.0056, 0.6415, frontOf(snout, 0.0056, 0.6415) + 0.0015], [0.0051, 0.0115, 0.0045], 0.0022)), colour: hex('#fbf6e8'), bone: 'head', k: 0.0005, bleed: 0.0006, fuzz: 0 },
    ],
    crown: [
      { name: 'ear', lumps: upright, bounds: [[-0.005, 0.71, -0.045], [0.11, 1.05, 0.045]] },
      { name: 'ear folded', lumps: folded, bounds: [[-0.205, 0.71, -0.045], [0.005, 0.985, 0.06]] },
    ],
    bones: [{ name: 'earL', parent: 'head', at: [0.034, 0.765, 0.002] }],
    eye: { at: [0.0565, 0.7065, 0.081], radius: 0.0257, facing: [0.56, 0.02, 0.83], lid: '#8d6a47', iris: '#22140d', white: '#e9c274' },
  });
}

export const puppets = (): Puppet[] => [llama(), quail(), suitcase(), sharp(), fox(), badger(), raven(), hare()];
