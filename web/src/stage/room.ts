import * as THREE from 'three';
import { PAINT } from '../art/palette.ts';
import { Landscape } from './landscape.ts';
import { onSheet, type Chart } from './light.ts';
import { canvas, cloth, slopeMap } from './materials.ts';
import { bead, block, lathe, merged, moulding, put, rod, roundedOutline, toPath, toShape, type P2 } from './shapes.ts';

export const TABLE_Y = 0.74;
export const SEAT_Y = 0.6;
export const CARD = { w: 0.15, h: 0.21 };

/** Where everything stands. Phones get a tighter set seen from higher up, the way a photographer would re-stage it. */
export interface Layout {
  name: 'wide' | 'tall';
  seatX: number;
  seatZ: number;
  /** How far the players turn from facing the camera towards each other, in radians. */
  turn: number;
  table: { half: number; depth: number; z: number };
  /** The card holder. Phones hang it on the front of the table, where it can be big without hiding the chips. */
  rail: { y: number; z: number; card: number; gap: number; tilt: number };
  lamp: [number, number];
  window: { w: number; h: number; y: number };
  camera: { at: [number, number, number]; look: [number, number, number]; width: number; height: number };
  /** Distances from the centre line; the left seat uses them negated. */
  cards: { x: number; z: number };
  stack: { x: number; z: number };
  bet: { x: number; z: number };
  pot: { z: number };
  /** The dealer button, clear of a stack two columns wide. */
  button: { x: number; z: number };
  /** Undealt cards and, beside them, folded ones. */
  deck: { x: number; z: number };
  near: { x: number; z: number };
  far: { x: number; z: number };
  /** The stand that holds a player's own two cards up to the audience, and turns them a little towards it. */
  shown: { x: number; z: number; card: number; raise: number; turn: number };
  /** Beside each head, where a player's thoughts come out. */
  mind: { x: number; y: number; z: number };
}

export const WIDE: Layout = {
  name: 'wide', seatX: 0.99, seatZ: -0.1, turn: 0.98,
  table: { half: 0.86, depth: 0.43, z: 0.06 },
  rail: { y: TABLE_Y, z: 0.02, card: 1, gap: 0.013, tilt: 0.3 },
  lamp: [0, -0.27],
  window: { w: 1.62, h: 0.86, y: 1.4 },
  camera: { at: [0, 2.02, 4.5], look: [0, 1.17, 0], width: 3.02, height: 1.42 },
  cards: { x: 0.6, z: 0.05 }, stack: { x: 0.53, z: 0.33 }, bet: { x: 0.285, z: 0.31 }, pot: { z: 0.33 }, button: { x: 0.4075, z: 0.385 }, deck: { x: 0.47, z: -0.16 },
  near: { x: 0.745, z: 0.21 }, far: { x: 0.7, z: -0.13 }, shown: { x: 0.572, z: 0.05, card: 0.94, raise: 0.09, turn: 0.12 },
  mind: { x: 0.62, y: 1.49, z: -0.1 },
};

export const TALL: Layout = {
  name: 'tall', seatX: 0.74, seatZ: -0.12, turn: 0.8,
  table: { half: 0.66, depth: 0.4, z: 0.12 },
  rail: { y: 0.425, z: 0.7, card: 1.4, gap: 0.011, tilt: 0.3 },
  lamp: [0, -0.16],
  window: { w: 1.02, h: 0.86, y: 1.5 },
  camera: { at: [0, 2.35, 4.4], look: [0, 1.12, 0], width: 1.78, height: 2.12 },
  cards: { x: 0.36, z: 0.04 }, stack: { x: 0.31, z: 0.34 }, bet: { x: 0.155, z: 0.17 }, pot: { z: 0.27 }, button: { x: 0.2, z: 0.395 }, deck: { x: 0.2, z: -0.1 },
  near: { x: 0.49, z: 0.21 }, far: { x: 0.46, z: -0.1 }, shown: { x: 0.292, z: 0.04, card: 1.18, raise: 0.066, turn: 0.06 },
  mind: { x: 0.6, y: 1.6, z: -0.1 },
};

/** Walnut veneer: long wandering grain with darker heartwood bands. */
function walnutTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(1024, 512);
  const image = g.createImageData(1024, 512);
  // The same lattice points come up millions of times, so they are worked out once.
  const h = Float64Array.from({ length: 100_200 }, (_, n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); });
  const n1 = (x: number) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return h[i] * (1 - u) + h[i + 1] * u; };
  const n2 = (x: number, y: number) => { const i = Math.floor(y), f = y - i, u = f * f * (3 - 2 * f); return n1(x + i * 57.3) * (1 - u) + n1(x + (i + 1) * 57.3) * u; };
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 1024; x++) {
      const wander = n2(x / 260, y / 120) * 40 + n2(x / 90 + 9, y / 60) * 9;
      const v = (y + wander) / 512;
      const band = 0.5 + 0.5 * Math.sin(v * 58 + 4 * n1(v * 9));
      const fine = n2(x / 46, (y + wander) * 1.4) * 0.5 + n2(x / 14, (y + wander) * 3.1) * 0.5;
      const pore = n2(x / 20 + 5, (y + wander) * 2.2) > 0.82 ? 0.75 : 1;
      const t = (0.42 + 0.34 * band + 0.42 * fine) * pore;
      const i = (y * 1024 + x) * 4;
      image.data[i] = 158 * t; image.data[i + 1] = 98 * t; image.data[i + 2] = 60 * t; image.data[i + 3] = 255;
    }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Reflections for the polished parts: a warm lamp, a cool window and the dark of the carriage. */
export function surroundings(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const add = (colour: string, power: number, at: [number, number, number], size: [number, number, number]) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(...at); m.scale.set(...size);
    scene.add(m);
  };
  add('#3a2a20', 0.55, [0, 0, 0], [12, 7, 12]);
  add('#ffd9a0', 9, [0, 3.2, 1], [5, 0.1, 0.8]);
  add('#7fa6d8', 2.6, [0, 1, -5.8], [6, 2.4, 0.1]);
  add('#ffc98a', 5, [-5.6, 1.4, 1], [0.1, 1.2, 1.4]);
  add('#ffc98a', 5, [5.6, 1.4, 1], [0.1, 1.2, 1.4]);
  add('#e8dcc4', 0.9, [0, 0.5, 5.8], [7, 3, 0.1]);
  add('#5a1f22', 0.7, [0, -3.3, 0], [10, 0.2, 10]);
  const generator = new THREE.PMREMGenerator(renderer);
  const texture = generator.fromScene(scene, 0.03).texture;
  generator.dispose();
  return texture;
}

/** A few points of an outline, joined by a smooth curve. */
const rounded = (points: P2[]): P2[] => new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0))).getPoints(20).map((p) => [Math.max(0.001, p.x), p.y]);

/** The shade seen from outside: brightest where the bulb is, deeper in colour towards the top and at the rim. */
function throughGlass(): THREE.DataTexture {
  const n = 64, data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    // The first half of the outline is the inside of the shade, seen from below. It looks right into the light.
    const out = (i / (n - 1) - 0.5) * 2, k = out < 0 ? 1 : 0.22 + 0.78 * Math.exp(-(((out - 0.36) / 0.3) ** 2));
    data.set([255 * Math.min(1, 0.35 + 0.65 * k), 255 * k, 255 * k * k, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, 1, n);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Milk glass: a bright middle, and an edge where more of the glass is in the way. */
function milky(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.getAttribute('normal'), colours = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const k = Math.max(0, n.getZ(i) * 0.95 - n.getY(i) * 0.3) ** 1.6;
    colours.set([0.62 + 0.5 * k, 0.4 + 0.72 * k, 0.2 + 0.92 * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return g;
}

export interface Room {
  group: THREE.Group;
  landscape: Landscape;
  curtains: THREE.Mesh[];
  shade: THREE.MeshStandardMaterial;
  sconces: THREE.MeshBasicMaterial;
  readingLamps: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  lampAt: THREE.Vector3;
  /** The lampshade and its pull chain hang loose, and move with the train. */
  hanging: { shade: THREE.Group; chain: THREE.Group };
  /** Where the coffee steams: the spout of the pot, then the cups. */
  steamAt: THREE.Vector3[];
  sconcesAt: THREE.Vector3[];
  /** One card stand per seat. Its origin is on the table, and cards lean on it like on the big holder. */
  stands: [THREE.Group, THREE.Group];
}

/** How far cards lean back in a holder, and the room between two of them on a stand. */
export const LEAN = 0.3;
export const PAIR_GAP = 0.009;

export function buildRoom(layout: Layout): Room {
  const group = new THREE.Group();
  const wood = walnutTexture();
  const varnish = (repeat: [number, number], colour = '#ffffff', turned = false) => {
    const map = wood.clone();
    map.repeat.set(...repeat);
    if (turned) map.rotation = Math.PI / 2;
    map.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map, color: colour, roughness: 0.36, metalness: 0 });
  };
  const brass = new THREE.MeshStandardMaterial({ color: '#c8994a', metalness: 1, roughness: 0.27 });
  const dullBrass = new THREE.MeshStandardMaterial({ color: '#b98d47', metalness: 1, roughness: 0.46 });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, shadow: 'both' | 'cast' | 'receive' | 'none' = 'receive') => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = shadow === 'both' || shadow === 'cast';
    mesh.receiveShadow = shadow === 'both' || shadow === 'receive';
    group.add(mesh);
    return mesh;
  };

  /** Light on the far wall, from corner to corner, and on what is flat against it. */
  const onWall = (g: THREE.BufferGeometry) => onSheet(g, 'wall', ({ x, y }) => [(x + 3.2) / 6.4, (y + 0.2) / 3.3]);
  /** Light on something that was built as a grid, using that grid. */
  const onGrid = (g: THREE.BufferGeometry, chart: Chart) => {
    const uv = g.getAttribute('uv'), far = [0, 1].map((a) => { const all = Array.from({ length: uv.count }, (_, i) => uv.getComponent(i, a)); return [Math.min(...all), Math.max(...all)]; });
    return onSheet(g, chart, (_, u, v) => [(u - far[0][0]) / (far[0][1] - far[0][0]), (v - far[1][0]) / (far[1][1] - far[1][0])]);
  };

  // ---------------------------------------------------------------- far wall
  const { w, h, y: wy } = layout.window;
  const wallZ = -0.98;
  const opening = roundedOutline(w, h, 0.2, 0, wy);
  const wallShape = new THREE.Shape([new THREE.Vector2(-3.2, -0.2), new THREE.Vector2(3.2, -0.2), new THREE.Vector2(3.2, 3.1), new THREE.Vector2(-3.2, 3.1)]);
  wallShape.holes.push(toPath(opening));
  const lacquer = new THREE.MeshStandardMaterial({ color: '#2f5c50', roughness: 0.5 });
  add(onWall(new THREE.ShapeGeometry(wallShape, 24).translate(0, 0, wallZ)), lacquer);
  // Deep polished window frame, stepped like a picture frame.
  const frame: P2[] = [[-0.012, -0.1], [-0.012, 0.012], [0.0, 0.026], [0.018, 0.03], [0.034, 0.024], [0.04, 0.012], [0.052, 0.012], [0.06, 0.004], [0.06, -0.01]];
  add(moulding(opening, frame).translate(0, 0, wallZ), dullBrass);
  add(moulding(roundedOutline(w - 0.02, h - 0.02, 0.19, 0, wy), [[0.004, -0.12], [-0.008, -0.05], [0.004, -0.02]]).translate(0, 0, wallZ), new THREE.MeshStandardMaterial({ color: '#14110f', roughness: 0.7 }));
  // Walnut below the sill, with a brass line, and pilasters either side of the window.
  const dadoTop = wy - h / 2 - 0.115;
  add(onWall(put(block(6.4, dadoTop + 0.2, 0.03, 0.006), [0, (dadoTop - 0.2) / 2, wallZ + 0.015])), varnish([0.5, 1.2], '#c9a78c'));
  add(merged([
    put(block(6.4, 0.014, 0.02, 0.003), [0, dadoTop + 0.007, wallZ + 0.04]),
    put(block(6.4, 0.005, 0.012, 0.002), [0, dadoTop - 0.05, wallZ + 0.036]),
  ]), brass);
  const sill = put(block(w + 0.34, 0.03, 0.15, 0.008), [0, wy - h / 2 - 0.075, wallZ + 0.07]);
  add(sill, varnish([0.6, 0.4], '#b58a68'), 'both');

  // Coffee for the night: a pot from Milan and two small cups, on the sill beside the lamp.
  const sillY = wy - h / 2 - 0.06, sillZ = wallZ + 0.085, near = layout.name === 'wide' ? 1 : 0.82;
  const steamAt: THREE.Vector3[] = [];
  {
    const px = -0.37 * near, faceted = (points: P2[]) => { const g = lathe(points, 8).toNonIndexed(); g.computeVertexNormals(); return g; };
    const tin = new THREE.MeshStandardMaterial({ color: '#cfccc4', metalness: 1, roughness: 0.3 }), bakelite = new THREE.MeshStandardMaterial({ color: '#17100e', roughness: 0.32 });
    add(put(merged([
      faceted([[0, 0], [0.046, 0], [0.047, 0.006], [0.036, 0.062], [0.0375, 0.064], [0.0375, 0.074], [0.034, 0.076], [0.033, 0.08], [0.045, 0.142], [0.0455, 0.145], [0.04, 0.149], [0.006, 0.163], [0, 0.163]]),
      put(new THREE.CylinderGeometry(0.018, 0.002, 0.05, 3), [0.0375, 0.12, 0], [0, Math.PI / 2, 0]),
    ]), [px, sillY, sillZ], [0, 0.32, 0]), tin, 'both');
    add(put(merged([
      put(new THREE.SphereGeometry(0.0085, 14, 10), [0, 0.171, 0], [0, 0, 0], [1, 1.1, 1]),
      rod([-0.04, 0.136, 0], [-0.078, 0.138, 0], 0.0062), rod([-0.078, 0.14, 0], [-0.07, 0.07, 0], 0.0066), new THREE.SphereGeometry(0.0066, 10, 8).translate(-0.078, 0.139, 0),
    ]), [px, sillY, sillZ], [0, 0.32, 0]), bakelite, 'cast');
    steamAt.push(new THREE.Vector3(px + 0.052, sillY + 0.15, sillZ));
    const china: THREE.BufferGeometry[] = [], coffee: THREE.BufferGeometry[] = [], line: THREE.BufferGeometry[] = [];
    for (const cx of [-0.225 * near, 0.315 * near]) {
      china.push(put(merged([
        lathe([[0, 0], [0.026, 0], [0.042, 0.0055], [0.0425, 0.0075], [0.026, 0.0035], [0.0, 0.0035]], 32),
        lathe([[0, 0.004], [0.014, 0.004], [0.0165, 0.007], [0.0255, 0.024], [0.0275, 0.041], [0.026, 0.041], [0.0235, 0.025], [0.0, 0.012]], 32),
        put(new THREE.TorusGeometry(0.0095, 0.0024, 8, 18, Math.PI * 1.25), [0.0325, 0.026, 0], [0, 0, -Math.PI * 0.62]),
      ]), [cx, sillY, sillZ], [0, -0.5, 0]));
      line.push(new THREE.TorusGeometry(0.0272, 0.0009, 6, 32).rotateX(Math.PI / 2).translate(cx, sillY + 0.037, sillZ));
      coffee.push(new THREE.CircleGeometry(0.0252, 24).rotateX(-Math.PI / 2).translate(cx, sillY + 0.034, sillZ));
      steamAt.push(new THREE.Vector3(cx, sillY + 0.036, sillZ));
    }
    add(merged(china), new THREE.MeshStandardMaterial({ color: '#f4ead4', roughness: 0.22 }), 'both');
    add(merged(line), new THREE.MeshStandardMaterial({ color: '#b03a22', roughness: 0.4 }), 'none');
    add(merged(coffee), new THREE.MeshStandardMaterial({ color: '#2b140a', roughness: 0.12 }), 'none');
  }

  // Marquetry panels where the players' heads will be: quiet long diamonds in three veneers.
  for (const side of [-1, 1]) {
    const pw = 0.74, ph = 1.18, px = side * (w / 2 + 0.2 + pw / 2 + 0.06), py = dadoTop + 0.1 + ph / 2;
    const panel = roundedOutline(pw, ph, 0.11);
    add(onWall(new THREE.ShapeGeometry(toShape(panel), 12).translate(px, py, wallZ + 0.012)), varnish([0.7, 0.7], '#d0a27c', true));
    const inlay: THREE.BufferGeometry[] = [];
    for (let j = -3; j <= 3; j++) for (let i = -2; i <= 2; i++) {
      const cx = i * 0.148 + (j % 2 ? 0.074 : 0), cy = j * 0.168;
      if (Math.abs(cx) > pw / 2 - 0.1 || Math.abs(cy) > ph / 2 - 0.13) continue;
      const d = new THREE.Shape([new THREE.Vector2(0, 0.15), new THREE.Vector2(0.064, 0), new THREE.Vector2(0, -0.15), new THREE.Vector2(-0.064, 0)]);
      inlay.push(new THREE.ShapeGeometry(d).translate(px + cx, py + cy, wallZ + 0.0135));
    }
    add(onWall(merged(inlay)), varnish([0.9, 0.9], '#a87552', true));
    add(moulding(panel, bead(0.012, 0.006, 5)).translate(px, py, wallZ + 0.012), brass);
  }

  // Luggage rack along the top.
  const rackY = wy + h / 2 + 0.24;
  add(merged([
    rod([-3, rackY, wallZ + 0.3], [3, rackY, wallZ + 0.3], 0.013), rod([-3, rackY + 0.012, wallZ + 0.2], [3, rackY + 0.012, wallZ + 0.2], 0.007),
    rod([-3, rackY + 0.022, wallZ + 0.11], [3, rackY + 0.022, wallZ + 0.11], 0.007),
    ...[-1.5, -0.5, 0.5, 1.5].flatMap((x) => [rod([x, rackY, wallZ + 0.3], [x, rackY + 0.03, wallZ], 0.008), rod([x, rackY, wallZ + 0.3], [x, rackY - 0.12, wallZ], 0.006)]),
  ]), brass, 'cast');

  // Curtains gathered at the sides of the window.
  const curtains: THREE.Mesh[] = [];
  const velvet = cloth({ colour: PAINT.ochre, scale: 2.6, bump: 0.5, grain: 0.35, halo: 1.3 });
  for (const side of [-1, 1]) {
    const mesh = add(onGrid(curtain(0.27, h + 0.3), side < 0 ? 'curtain0' : 'curtain1'), velvet, 'both');
    mesh.position.set(side * (w / 2 + 0.045), wy + h / 2 + 0.13, wallZ + 0.085);
    mesh.scale.x = side;
    curtains.push(mesh);
  }
  add(merged([
    rod([-w / 2 - 0.26, wy + h / 2 + 0.145, wallZ + 0.085], [w / 2 + 0.26, wy + h / 2 + 0.145, wallZ + 0.085], 0.009),
    ...[-1, 1].map((s) => new THREE.SphereGeometry(0.018, 16, 12).translate(s * (w / 2 + 0.27), wy + h / 2 + 0.145, wallZ + 0.085)),
    ...[-1, 1].map((s) => put(new THREE.TorusGeometry(0.062, 0.007, 8, 24), [s * (w / 2 + 0.06), wy - 0.11, wallZ + 0.09], [Math.PI / 2, 0, 0], [1.05, 0.72, 1])),
  ]), brass, 'cast');

  // ---------------------------------------------------------------- outside
  const landscape = new Landscape(w + 0.9, h + 0.62);
  landscape.mesh.position.set(0, wy + 0.02, wallZ - 0.55);
  group.add(landscape.mesh);

  // ---------------------------------------------------------------- wall lights
  const sconces = new THREE.MeshBasicMaterial({ color: '#ffd9a2', vertexColors: true });
  const globes: THREE.BufferGeometry[] = [], arms: THREE.BufferGeometry[] = [], sconcesAt: THREE.Vector3[] = [];
  for (const side of [-1, 1]) {
    const x = side * (w / 2 + (layout.name === 'wide' ? 0.875 : 1));
    sconcesAt.push(new THREE.Vector3(x, wy + 0.24, wallZ + 0.14));
    globes.push(put(new THREE.SphereGeometry(0.052, 32, 24), [x, wy + 0.24, wallZ + 0.14], [0, 0, 0], [1, 1.25, 1]));
    arms.push(put(new THREE.CylinderGeometry(0.03, 0.044, 0.018, 24), [x, wy + 0.1, wallZ + 0.03], [Math.PI / 2, 0, 0]),
      rod([x, wy + 0.1, wallZ + 0.03], [x, wy + 0.14, wallZ + 0.14], 0.008), rod([x, wy + 0.13, wallZ + 0.14], [x, wy + 0.185, wallZ + 0.14], 0.019));
  }
  add(milky(merged(globes)), sconces, 'none');
  add(merged(arms), brass, 'none');

  // ---------------------------------------------------------------- table
  const { half, depth, z: tz } = layout.table;
  const flat = (g: THREE.BufferGeometry, y: number) => g.rotateX(-Math.PI / 2).translate(0, y, tz);
  const top = roundedOutline(half * 2, depth * 2, Math.min(depth, half) * 0.98, 0, 0, 28);
  const onTable = (g: THREE.BufferGeometry) => onSheet(g, 'felt', ({ x, z }) => [(x + half) / (half * 2), (z - tz + depth) / (depth * 2)]);
  const felt = cloth({ colour: PAINT.plum, scale: 3.4, bump: 0.55, grain: 0.42, halo: 0.55 });
  add(onTable(flat(new THREE.ShapeGeometry(toShape(top), 24), TABLE_Y)), felt);
  // A betting line woven into the cloth.
  add(onTable(flat(moulding(roundedOutline(half * 2 - 0.42, depth * 2 - 0.42, Math.min(depth, half) * 0.98 - 0.21, 0, 0, 24), [[-0.003, 0], [0.003, 0]]), TABLE_Y + 0.0012)), new THREE.MeshStandardMaterial({ color: '#c79a5e', roughness: 0.9, transparent: true, opacity: 0.75 }));
  add(onGrid(flat(moulding(top, [[-0.006, -0.002], [-0.004, 0.008], [0.004, 0.0165], [0.02, 0.0205], [0.036, 0.0165], [0.046, 0.004], [0.048, -0.012], [0.042, -0.028], [0.0, -0.034]]), TABLE_Y), 'rim'), varnish([0.9, 0.35], '#d9ae8c'), 'both');
  add(flat(moulding(top, bead(0.006, 0.004, 5)), TABLE_Y + 0.0002), brass);
  add(flat(moulding(top, [[0.0465, -0.001], [0.0495, -0.005], [0.0495, -0.0105], [0.0465, -0.0145]]), TABLE_Y), brass);
  const apron = roundedOutline(half * 2 - 0.16, depth * 2 - 0.16, Math.min(depth, half) * 0.98 - 0.08, 0, 0, 24);
  add(onGrid(flat(moulding(apron, [[0, -0.03], [0, -0.14]]), TABLE_Y), 'apron'), varnish([0.8, 1], '#8a6047'));
  add(put(lathe([[0.0, -0.7], [0.3, -0.7], [0.28, -0.66], [0.09, -0.6], [0.06, -0.4], [0.07, -0.1], [0.16, -0.02]], 40), [0, TABLE_Y, tz]), dullBrass);

  const carpet = add(onSheet(new THREE.PlaneGeometry(7, 4).rotateX(-Math.PI / 2).translate(0, 0.02, 0.9), 'carpet', ({ x, z }) => [(x + 3.5) / 7, (z + 1.1) / 4]), cloth({ colour: '#27433c', scale: 1.4, bump: 0.8, grain: 0.6, halo: 0.3 }));
  carpet.receiveShadow = true;
  if (layout.rail.y < TABLE_Y) {
    // Two brass arms carry the card holder in front of the table.
    add(merged([-1, 1].flatMap((s) => [
      rod([s * 0.3, layout.rail.y + 0.012, layout.rail.z], [s * 0.3, layout.rail.y + 0.012, layout.table.z + depth - 0.1], 0.009),
      rod([s * 0.3, layout.rail.y + 0.012, layout.table.z + depth - 0.1], [s * 0.3, TABLE_Y - 0.06, layout.table.z + depth - 0.1], 0.009),
    ])), brass, 'cast');
  }

  // ---------------------------------------------------------------- card holder: five brass frames on a walnut foot
  const { rail } = layout;
  const cw = CARD.w * rail.card, ch = CARD.h * rail.card, pitch = cw + rail.gap * rail.card;
  const holder = new THREE.Group();
  holder.position.set(0, rail.y, rail.z);
  group.add(holder);
  const foot = new THREE.Mesh(put(block(pitch * 5 + 0.03, 0.022, 0.062, 0.006), [0, 0.011, 0.006]), varnish([1.2, 0.2], '#c79a78'));
  const wires: THREE.BufferGeometry[] = [put(block(pitch * 5 + 0.032, 0.004, 0.003, 0.001), [0, 0.0205, 0.038])];
  for (let i = 0; i < 5; i++) {
    const slot = moulding(roundedOutline(cw + 0.004, ch + 0.004, 0.0125 * rail.card, 0, ch / 2), Array.from({ length: 7 }, (_, k) => { const a = (-k / 6) * Math.PI * 2; return [Math.cos(a) * 0.0017, Math.sin(a) * 0.0017] as const; }));
    slot.applyMatrix4(new THREE.Matrix4().makeRotationX(-rail.tilt)).translate((i - 2) * pitch, 0.024, -0.006);
    wires.push(slot);
  }
  if (layout.name === 'tall') {
    // Behind the frames on a phone there is only the underside of the table, so back them with baize.
    const back = put(block(pitch * 5 + 0.03, ch + 0.034, 0.012, 0.008), [0, ch / 2, -0.012]).applyMatrix4(new THREE.Matrix4().makeRotationX(-rail.tilt)).translate(0, 0.024, -0.006);
    const board = new THREE.Mesh(back, cloth({ colour: '#16382f', scale: 3.4, bump: 0.5, grain: 0.4, halo: 0.4 }));
    board.castShadow = board.receiveShadow = true;
    holder.add(board);
  }
  const wire = new THREE.Mesh(merged(wires), brass);
  for (const m of [foot, wire]) { m.castShadow = m.receiveShadow = true; holder.add(m); }

  // ---------------------------------------------------------------- a small brother of it for each player's own cards
  const { shown } = layout;
  const stands = [-1, 1].map((m) => {
    const stand = new THREE.Group();
    stand.position.set(m * shown.x, TABLE_Y, shown.z);
    stand.rotation.y = -m * shown.turn;
    const sw = CARD.w * shown.card, sh = CARD.h * shown.card, apart = sw + PAIR_GAP * shown.card;
    const tray = new THREE.Mesh(put(block(apart * 2 + 0.014, 0.013, 0.036, 0.004), [0, shown.raise - 0.0065, 0]), varnish([0.7, 0.14], '#c79a78'));
    const metal = new THREE.Mesh(merged([
      put(lathe([[0, 0], [0.047, 0], [0.049, 0.004], [0.043, 0.0085], [0.017, 0.012], [0.0085, 0.02], [0.0068, shown.raise * 0.6], [0.0125, shown.raise - 0.014], [0, shown.raise - 0.013]], 32), [0, 0, 0]),
      put(block(apart * 2 + 0.016, 0.0034, 0.0026, 0.001), [0, shown.raise - 0.0012, 0.019]),
      ...[-0.5, 0.5].map((i) => {
        const frame = moulding(roundedOutline(sw + 0.004, sh + 0.004, 0.0125 * shown.card, 0, sh / 2), Array.from({ length: 7 }, (_, k) => { const a = (-k / 6) * Math.PI * 2; return [Math.cos(a) * 0.0015, Math.sin(a) * 0.0015] as const; }));
        return frame.applyMatrix4(new THREE.Matrix4().makeRotationX(-LEAN)).translate(i * apart, shown.raise + 0.001, 0);
      }),
    ]), brass);
    for (const part of [tray, metal]) { part.castShadow = part.receiveShadow = true; stand.add(part); }
    group.add(stand);
    return stand;
  }) as Room['stands'];

  // ---------------------------------------------------------------- table lamp
  const [lx, lz] = layout.lamp;
  const shade = new THREE.MeshStandardMaterial({ color: '#d9b27c', emissive: '#ff9a3d', emissiveIntensity: 1.15, emissiveMap: throughGlass(), roughness: 0.4, side: THREE.DoubleSide });
  const hang = (at: P2, z = 0) => { const g = new THREE.Group(); g.position.set(lx + at[0], TABLE_Y + at[1], lz + z); group.add(g); return g; };
  const hanging = { shade: hang([0, 0.45]), chain: hang([0.034, 0.342], 0.02) };
  hanging.shade.add(add(put(lathe([
    ...rounded([[0.002, 0.439], [0.07, 0.425], [0.112, 0.4], [0.138, 0.368], [0.146, 0.337]]), ...rounded([[0.155, 0.331], [0.158, 0.338], [0.149, 0.374], [0.12, 0.411], [0.078, 0.437], [0.03, 0.45], [0.002, 0.452]]),
  ], 80), [0, -0.45, 0]), shade, 'none'));
  add(put(merged([
    lathe([[0, 0], [0.072, 0], [0.074, 0.007], [0.066, 0.014], [0.03, 0.02], [0.014, 0.034], [0.0095, 0.06], [0.0085, 0.2], [0.0105, 0.33], [0.018, 0.345], [0.0, 0.35]], 36),
    lathe([[0, 0.45], [0.013, 0.452], [0.015, 0.459], [0.009, 0.466], [0.0095, 0.474], [0.0, 0.482]], 20),
  ]), [lx, TABLE_Y, lz]), brass, 'cast');
  hanging.chain.add(add(merged([rod([0, 0, 0], [0, -0.08, 0], 0.0012, 6), new THREE.SphereGeometry(0.0062, 12, 10).translate(0, -0.084, 0)]), brass, 'none'));

  // ---------------------------------------------------------------- seats and their reading lamps
  const upholstery = cloth({ colour: '#641a20', scale: 3, bump: 0.35, grain: 0.3, halo: 1.1, roughness: 0.8 });
  const readingLamps = [0, 1].map((seat) => {
    const m = seat === 0 ? -1 : 1;
    const chair = new THREE.Group();
    chair.position.set(m * (layout.seatX + 0.015), 0, layout.seatZ - 0.01);
    chair.rotation.y = -m * layout.turn;
    const back = new THREE.Mesh(onGrid(tubChair(m), seat === 0 ? 'chair0' : 'chair1'), upholstery);
    const cushion = new THREE.Mesh(onGrid(lathe([[0, SEAT_Y - 0.14], [0.27, SEAT_Y - 0.13], [0.288, SEAT_Y - 0.085], [0.27, SEAT_Y - 0.05], [0.2, SEAT_Y - 0.032], [0, SEAT_Y - 0.03]], 40), seat === 0 ? 'cushion0' : 'cushion1'), upholstery);
    const piping = new THREE.Mesh(chairTrim(m), brass);
    for (const part of [back, cushion, piping]) { part.castShadow = part.receiveShadow = true; chair.add(part); }
    group.add(chair);
    const bulb = new THREE.MeshBasicMaterial({ color: '#ffe2b0' });
    return bulb;
  }) as Room['readingLamps'];

  return { group, landscape, curtains, shade, sconces, readingLamps, lampAt: new THREE.Vector3(lx, TABLE_Y + 0.35, lz), sconcesAt, stands, hanging, steamAt };
}

const CHAIR = { inner: 0.315, outer: 0.4, sweep: 2.12, channels: 15 };
/** The arm on the window side stops short, where the player hides its end. */
const swept = (t: number, far: number): number => { const a = (t * 2 - 1) * CHAIR.sweep; return a * far > 0 ? a * 0.7 : a; };
const chairTop = (a: number) => SEAT_Y + 0.18 + 0.47 * (1 - THREE.MathUtils.smoothstep(Math.abs(a), 0.75, 2.05));

/** A tub armchair in channel-tufted velvet: deep vertical rolls with a sharp crease between them. */
function tubChair(far: number): THREE.BufferGeometry {
  const { inner, outer, channels } = CHAIR;
  const around = channels * 12, position: number[] = [], uv: number[] = [], index: number[] = [];
  const floor = SEAT_Y - 0.12;
  const rows = 26;
  for (let i = 0; i <= around; i++) {
    const a = swept(i / around, far);
    const f = ((i / around) * channels) % 1;
    const roll = Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
    const top = chairTop(a);
    for (let j = 0; j <= rows; j++) {
      // Up the inside, over the padded top, and down the outside.
      const t = j / rows;
      let r: number, y: number, puff: number;
      if (t < 0.42) { const k = t / 0.42; y = floor + (top - floor) * k; r = inner; puff = 1; }
      else if (t < 0.66) { const k = ((t - 0.42) / 0.24) * Math.PI; y = top + Math.sin(k) * 0.042; r = inner + (outer - inner) * (0.5 - 0.5 * Math.cos(k)); puff = 1 - (k / Math.PI) * 0.6; }
      else { const k = (t - 0.66) / 0.34; y = top - (top - floor) * k; r = outer; puff = 0.4; }
      const push = 0.026 * roll * puff;
      const inward = t < 0.54 ? -1 : 1;
      const up = t >= 0.42 && t < 0.66 ? Math.sin(((t - 0.42) / 0.24) * Math.PI) : 0;
      const radius = r + inward * push * (1 - up);
      position.push(-Math.sin(a) * radius, y + push * up, -Math.cos(a) * radius);
      uv.push(i / around, t);
    }
  }
  const m = rows + 1;
  for (let i = 0; i < around; i++) for (let j = 0; j < rows; j++) { const p = i * m + j; index.push(p, p + m + 1, p + m, p, p + 1, p + m + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Brass nails following the outer edge of the back. */
function chairTrim(far: number): THREE.BufferGeometry {
  const nails: THREE.BufferGeometry[] = [];
  for (let i = 0; i <= 34; i++) {
    const a = swept(i / 34, far);
    nails.push(new THREE.SphereGeometry(0.0062, 8, 6).translate(-Math.sin(a) * (CHAIR.outer + 0.011), chairTop(a) - 0.03, -Math.cos(a) * (CHAIR.outer + 0.011)));
  }
  return merged(nails);
}

/** Hanging folds pinched by a tie-back. Its outer edge is at x = 0 and it falls towards the window. */
function curtain(width: number, height: number): THREE.BufferGeometry {
  const nx = 72, ny = 44, position: number[] = [], uv: number[] = [], index: number[] = [];
  for (let j = 0; j <= ny; j++) {
    const t = j / ny;
    const pinch = 1 - 0.56 * Math.exp(-(((t - 0.56) / 0.17) ** 2)) + 0.12 * t;
    for (let i = 0; i <= nx; i++) {
      const u = i / nx - 0.5;
      const fold = Math.sin(u * Math.PI * 13 + Math.sin(t * 3) * 0.6) * (0.021 + 0.01 * t) * (0.5 + 0.5 * pinch);
      position.push(0.02 + u * width * pinch, -t * height, fold);
      uv.push(u, t);
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; index.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export { slopeMap };
