/**
 * Works out the light in the carriage, for the wide and for the tall room:
 *   npm run light [-- wide|tall] [--rays=96]
 * Run it again after the room or a lamp changes (a test says so). It takes a few minutes and needs Chrome on this machine,
 * which packs the pictures. See web/src/stage/light.ts for what the page does with them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import puppeteer from 'puppeteer-core';
import { charts, GRID, LAMPS, pack, POINTS, SHEET, type LightHeader } from '../../web/src/stage/light.ts';
import { COUNT, follow, gather, plan, plant, scatter, type Plan, type Tree } from './rays.ts';
import { LAYOUTS, room, type Scene } from './scene.ts';

const OUT = new URL('../../web/public/light/', import.meta.url);
/** How far apart two points of the sheet can be, in metres, and still lend each other light that comes from all around. */
const BLUR = 0.055;

interface Work {
  tree: Tree; empty: Tree; plan: Plan; at: Float32Array; normal: Float32Array; rays: number; count: number;
  /** Per point of the sheet: 7 lamps, 3 colours. */
  straight: Float32Array; around: Float32Array;
  /** Per measuring point: 7 lamps, 3 colours, and from all around, x, y and z. */
  air: Float32Array; bad: Uint8Array;
  next: Int32Array;
}
const CHUNK = 256;

/** Even but unpredictable numbers: the first few come from a sequence that leaves no gaps, the rest are random. */
function dice(seed: number) {
  let s = (seed * 2654435761) >>> 0, k = 0, d = 0;
  const random = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 5; i++) random();
  const G = 1.0446, start = Float64Array.from({ length: 24 }, random), step = start.map((_, i) => (1 / G ** (i + 1)) % 1);
  return { sample: (n: number) => { k = n; d = 0; }, next: () => { if (d >= 24) return random(); const v = (start[d] + k * step[d]) % 1; d++; return v; } };
}

function work(w: Work): void {
  const light = new Float64Array(COUNT), from = new Float64Array(COUNT * 3), airJobs = Math.ceil(POINTS / 16), sheetJobs = Math.ceil(w.count / CHUNK);
  for (let job = Atomics.add(w.next, 0, 1); job < airJobs + sheetJobs; job = Atomics.add(w.next, 0, 1)) {
    if (job % 60 === 0) parentPort!.postMessage(job / (airJobs + sheetJobs));
    if (job < airJobs) { for (let i = job * 16; i < Math.min(POINTS, job * 16 + 16); i++) measure(i); continue; }
    const first = (job - airJobs) * CHUNK;
    for (let i = first; i < Math.min(w.count, first + CHUNK); i++) {
      const n = [w.normal[i * 3], w.normal[i * 3 + 1], w.normal[i * 3 + 2]] as [number, number, number];
      const x = w.at[i * 3] + n[0] * 4e-3, y = w.at[i * 3 + 1] + n[1] * 4e-3, z = w.at[i * 3 + 2] + n[2] * 4e-3, rnd = dice(i + 1);
      for (let k = 0; k < w.rays; k++) {
        rnd.sample(k);
        const [dx, dy, dz] = scatter(n, rnd.next(), rnd.next());
        // The key light is worked out live, so only what it sends around the room is written down.
        gather(w.tree, w.plan, x, y, z, n, rnd.next, light, from);
        for (let l = 1; l < COUNT; l++) for (let c = 0; c < 3; c++) w.straight[(i * COUNT + l) * 3 + c] += light[l] / w.rays;
        follow(w.tree, w.plan, [x, y, z, dx, dy, dz], Math.PI / w.rays, rnd.next, (l, c, e) => { w.around[(i * COUNT + l) * 3 + c] += e; });
      }
    }
  }

  /** What arrives at a point in the air: how much in all, and how much more on a side that faces x, y or z. */
  function measure(i: number): void {
    const [cx, cy] = GRID.count, x = GRID.from[0] + (i % cx) * GRID.step[0], y = GRID.from[1] + (Math.floor(i / cx) % cy) * GRID.step[1], z = GRID.from[2] + Math.floor(i / cx / cy) * GRID.step[2];
    const rnd = dice(i + 7e6), rays = w.rays * 6;
    let backs = 0;
    const put = (l: number, c: number, e: number, dx: number, dy: number, dz: number) => {
      const o = ((i * COUNT + l) * 3 + c) * 4;
      w.air[o] += e / 4; w.air[o + 1] += (e * dx) / 2; w.air[o + 2] += (e * dy) / 2; w.air[o + 3] += (e * dz) / 2;
    };
    for (let k = 0; k < rays; k++) {
      rnd.sample(k);
      const u = rnd.next() * 2 - 1, a = rnd.next() * Math.PI * 2, s = Math.sqrt(1 - u * u), dx = s * Math.cos(a), dy = u, dz = s * Math.sin(a);
      if (follow(w.empty, w.plan, [x, y, z, dx, dy, dz], (4 * Math.PI) / rays, rnd.next, (l, c, e) => put(l, c, e, dx, dy, dz))) backs++;
      gather(w.empty, w.plan, x, y, z, null, rnd.next, light, from);
      // The key light and the two over the seats fall on moving things live.
      for (let l = 1; l < 5; l++) if (light[l]) for (let c = 0; c < 3; c++) put(l, c, light[l] / rays, from[l * 3], from[l * 3 + 1], from[l * 3 + 2]);
    }
    w.bad[i] = backs > rays * 0.22 ? 1 : 0;
  }
}

const shared = (bytes: number) => new SharedArrayBuffer(bytes);

async function trace(scene: Scene, rays: number): Promise<Work> {
  const { texels } = scene, copy = (a: Float32Array) => { const s = new Float32Array(shared(a.byteLength)); s.set(a); return s; };
  const w: Work = {
    tree: plant(scene.corners, scene.albedo), empty: plant(scene.corners, scene.albedo, scene.people), plan: plan(scene.lamps), at: copy(texels.at), normal: copy(texels.normal), rays, count: texels.count,
    straight: new Float32Array(shared(texels.count * COUNT * 12)), around: new Float32Array(shared(texels.count * COUNT * 12)),
    air: new Float32Array(shared(POINTS * COUNT * 48)), bad: new Uint8Array(shared(POINTS)), next: new Int32Array(shared(4)),
  };
  // One processor core stays free for whoever is using this machine.
  let shown = 0;
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 2) }, () => new Promise<void>((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: w });
    worker.on('message', (part: number) => { if (part - shown > 0.1) { shown = part; console.log(`${scene.layout.name}: ${Math.round(part * 100)}%`); } });
    worker.on('error', fail);
    worker.on('exit', () => done());
  })));
  return w;
}

/** Take the speckle out: a point borrows from neighbours that lie close by in the room and face the same way. */
function smoothed({ texels }: Scene, light: Float32Array, blur: number, reach: number): Float32Array {
  const out = new Float32Array(light.length), size = COUNT * 3;
  for (let y = 0; y < SHEET.h; y++) for (let x = 0; x < SHEET.w; x++) {
    const me = texels.index[y * SHEET.w + x];
    if (me < 0) continue;
    let all = 0;
    for (let v = Math.max(0, y - reach); v <= Math.min(SHEET.h - 1, y + reach); v++) for (let u = Math.max(0, x - reach); u <= Math.min(SHEET.w - 1, x + reach); u++) {
      const o = texels.index[v * SHEET.w + u];
      if (o < 0 || texels.chart[o] !== texels.chart[me]) continue;
      let d = 0, cos = 0;
      for (let a = 0; a < 3; a++) { d += (texels.at[o * 3 + a] - texels.at[me * 3 + a]) ** 2; cos += texels.normal[o * 3 + a] * texels.normal[me * 3 + a]; }
      const k = Math.exp(-d / (2 * blur * blur)) * Math.max(0, cos) ** 6;
      if (k < 0.01) continue;
      all += k;
      for (let i = 0; i < size; i++) out[me * size + i] += light[o * size + i] * k;
    }
    for (let i = 0; i < size; i++) out[me * size + i] /= all;
  }
  return out;
}

/** As bright as it gets, apart from a few points right beside a lamp, which would be white in any case. */
const most = (values: number[]): number => { const some = values.filter((v) => v > 0).sort((a, b) => a - b); return some.length ? some[Math.floor(some.length * 0.995)] : 1; };

/** Seven records side by side, four in the first row. Points without a surface take the light of the nearest one that has it. */
function picture(scene: Scene, w: Work): { pixels: Buffer; scale: number[] } {
  const { texels } = scene, straight = smoothed(scene, w.straight, 0.006, 1), around = smoothed(scene, w.around, BLUR, 7);
  const near = Int32Array.from(texels.index);
  for (const [, [left, top, cw, ch]] of charts) for (let pass = 0; pass < 90; pass++) {
    let holes = 0;
    const before = near.slice();
    for (let y = top - 2; y < top + ch + 2; y++) for (let x = left - 2; x < left + cw + 2; x++) {
      const at = y * SHEET.w + x;
      if (x < 0 || y < 0 || x >= SHEET.w || y >= SHEET.h || before[at] >= 0) continue;
      const found = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([dx, dy]) => (x + dx < 0 || y + dy < 0 || x + dx >= SHEET.w || y + dy >= SHEET.h ? -1 : before[at + dy * SHEET.w + dx])).find((i) => i >= 0);
      if (found === undefined) holes++; else near[at] = found;
    }
    if (!holes) break;
  }
  const pixels = Buffer.alloc(SHEET.w * 4 * SHEET.h * 2 * 3), total = straight.map((v, i) => v + around[i]);
  const scale = LAMPS.map((_, l) => most(Array.from({ length: w.count }, (_, i) => total[(i * COUNT + l) * 3 + 1])));
  for (let y = 0; y < SHEET.h; y++) for (let x = 0; x < SHEET.w; x++) {
    const i = near[y * SHEET.w + x];
    if (i >= 0) for (let l = 0; l < COUNT; l++) for (let c = 0; c < 3; c++) {
      pixels[(((Math.floor(l / 4) * SHEET.h + y) * SHEET.w * 4 + (l % 4) * SHEET.w + x) * 3) + c] = Math.round(pack(Math.max(0, total[(i * COUNT + l) * 3 + c]), scale[l]) * 255);
    }
  }
  return { pixels, scale };
}

/** The measuring points, lamp by lamp and colour by colour. Those that are stuck inside something take after their neighbours. */
function points({ air, bad }: Work): { bytes: Buffer; scale: number[] } {
  const [cx, cy, cz] = GRID.count, size = COUNT * 12, value = Float32Array.from(air), known = bad.map((b) => 1 - b);
  for (let pass = 0; pass < 6; pass++) {
    const before = known.slice();
    for (let i = 0; i < POINTS; i++) {
      if (before[i]) continue;
      const x = i % cx, y = Math.floor(i / cx) % cy, z = Math.floor(i / cx / cy);
      const near = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([a, b, c]) => [x + a, y + b, z + c]).filter(([a, b, c]) => a >= 0 && b >= 0 && c >= 0 && a < cx && b < cy && c < cz).map(([a, b, c]) => a + (b + c * cy) * cx).filter((k) => before[k]);
      if (!near.length) continue;
      for (let k = 0; k < size; k++) value[i * size + k] = near.reduce((sum, n) => sum + value[n * size + k], 0) / near.length;
      known[i] = 1;
    }
  }
  const scale = LAMPS.map((_, l) => most(Array.from({ length: POINTS }, (_, i) => value[(i * COUNT + l) * 12])));
  const bytes = Buffer.alloc(POINTS * size);
  LAMPS.forEach((_, l) => { for (let c = 0; c < 3; c++) for (let i = 0; i < POINTS; i++) for (let k = 0; k < 4; k++) {
    const v = value[((i * COUNT + l) * 3 + c) * 4 + k];
    bytes.writeInt8(Math.round(Math.sign(v) * pack(Math.abs(v), scale[l]) * 127), ((l * 3 + c) * POINTS + i) * 4 + k);
  } });
  return { bytes, scale };
}

if (!isMainThread) work(workerData as Work);
else {
  const words = process.argv.slice(2), rays = Number(words.find((a) => a.startsWith('--rays='))?.slice(7) ?? 96), names = words.filter((a) => !a.startsWith('--'));
  mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    for (const layout of LAYOUTS) {
      if (names.length && !names.includes(layout.name)) continue;
      const start = performance.now(), scene = room(layout), w = await trace(scene, rays), sheet = picture(scene, w), air = points(w);
      const webp = await page.evaluate((data, width, height) => {
        const canvas = document.createElement('canvas'), pen = canvas.getContext('2d')!, raw = atob(data);
        canvas.width = width; canvas.height = height;
        const image = pen.createImageData(width, height);
        for (let i = 0; i < width * height; i++) { for (let c = 0; c < 3; c++) image.data[i * 4 + c] = raw.charCodeAt(i * 3 + c); image.data[i * 4 + 3] = 255; }
        pen.putImageData(image, 0, 0);
        return canvas.toDataURL('image/webp', 0.94);
      }, sheet.pixels.toString('base64'), SHEET.w * 4, SHEET.h * 2);
      const bytes = Buffer.from(webp.split(',')[1], 'base64'), header = Buffer.from(JSON.stringify({ room: scene.room, sheet: sheet.scale, points: air.scale } satisfies LightHeader)), length = Buffer.alloc(4);
      length.writeUInt32LE(header.length);
      writeFileSync(new URL(`${layout.name}.webp`, OUT), bytes);
      writeFileSync(new URL(`${layout.name}.bin`, OUT), Buffer.concat([length, header, air.bytes]));
      console.log(`${layout.name}: ${(bytes.length / 1024).toFixed(0)} KB of sheet, ${(air.bytes.length / 1024).toFixed(0)} KB of points, ${((performance.now() - start) / 1000).toFixed(0)} s`, scene.room);
    }
  } finally {
    await browser.close();
  }
}
