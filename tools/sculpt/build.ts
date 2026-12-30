/**
 * Sculpts every puppet and writes compact binary meshes for the web app.
 *   node tools/sculpt/build.ts [names…] [--draft]
 */
import { writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { join, mesh, shade, simplify, type Mesh } from './mesh.ts';
import { puppets, type Puppet } from './puppets.ts';

const OUT = new URL('../../web/public/models/', import.meta.url);

/** Pieces are independent, so they are meshed in parallel. */
interface Job { puppet: string; piece: number; scale: number; error: number }

function boneNames(puppet: Puppet): string[] {
  const names = puppet.bones.map((b) => b.name);
  return [...names, ...names.filter((n) => n.endsWith('L')).map((n) => `${n.slice(0, -1)}R`)];
}

async function sculpt({ puppet: name, piece: index, scale, error }: Job): Promise<Mesh> {
  const puppet = puppets().find((p) => p.name === name)!;
  const piece = puppet.pieces[index];
  const names = boneNames(puppet);
  const rough = await simplify(mesh(piece.clay, piece.bounds, piece.cell * scale, names), piece.crisp ? error * 0.6 : error);
  // Arms are sculpted stretched out and end up elsewhere, so only the body shades the body.
  const posed = (p: { name: string }) => p.name === 'arm' || p.name === 'hand';
  const one = shade(rough, posed(piece) ? [piece.clay] : puppet.pieces.filter((p) => !posed(p)).map((p) => p.clay));
  if (!piece.mirrored) return one;
  const two: Mesh = {
    ...one, positions: one.positions.slice(), normals: one.normals.slice(), joints: one.joints.slice(), indices: one.indices.slice(),
  };
  for (let i = 0; i < two.positions.length; i += 3) { two.positions[i] *= -1; two.normals[i] *= -1; }
  for (let i = 0; i < two.indices.length; i += 3) [two.indices[i + 1], two.indices[i + 2]] = [two.indices[i + 2], two.indices[i + 1]];
  for (let i = 0; i < two.joints.length; i++) {
    const n = names[two.joints[i]];
    if (n.endsWith('L')) two.joints[i] = names.indexOf(`${n.slice(0, -1)}R`);
  }
  return join([one, two]);
}

/** Layout: uint32 header length, JSON header, then the arrays, each aligned to four bytes. */
function pack(puppet: Puppet, m: Mesh): Buffer {
  const count = m.occlusion.length;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], m.positions[i * 3 + a]); hi[a] = Math.max(hi[a], m.positions[i * 3 + a]); }
  const position = new Uint16Array(count * 4);
  const normal = new Int8Array(count * 4);
  const colour = new Uint8Array(count * 4);
  const extra = new Uint8Array(count * 4);
  const weight = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    for (let a = 0; a < 3; a++) {
      position[i * 4 + a] = Math.round(((m.positions[i * 3 + a] - lo[a]) / (hi[a] - lo[a])) * 65535);
      normal[i * 4 + a] = Math.round(m.normals[i * 3 + a] * 127);
      // Square-root encoding keeps dark colours smooth in eight bits.
      colour[i * 4 + a] = Math.round(Math.sqrt(Math.max(0, m.colours[i * 3 + a])) * 255);
    }
    extra[i * 4] = Math.round(m.occlusion[i] * 255);
    extra[i * 4 + 1] = Math.round(m.fuzz[i] * 255);
    extra[i * 4 + 2] = Math.round(m.pattern[i * 2] * 255);
    extra[i * 4 + 3] = Math.round(m.pattern[i * 2 + 1] * 255);
    for (let j = 0; j < 4; j++) weight[i * 4 + j] = Math.round(m.weights[i * 4 + j] * 255);
  }
  const index = count > 65535 ? m.indices : Uint16Array.from(m.indices);
  const arrays: Record<string, { data: ArrayBufferView; type: string; size: number }> = {
    position: { data: position, type: 'u16', size: 4 }, normal: { data: normal, type: 'i8', size: 4 },
    colour: { data: colour, type: 'u8', size: 4 }, extra: { data: extra, type: 'u8', size: 4 },
    joint: { data: m.joints, type: 'u8', size: 4 }, weight: { data: weight, type: 'u8', size: 4 },
    index: { data: index, type: count > 65535 ? 'u32' : 'u16', size: 1 },
  };
  const names = boneNames(puppet);
  const at = new Map(puppet.bones.map((b) => [b.name, b]));
  const header = {
    name: puppet.name, count, lo, hi, eyes: puppet.eyes, wears: puppet.wears,
    bones: names.map((n) => {
      const right = n.endsWith('R') && !at.has(n);
      const b = at.get(right ? `${n.slice(0, -1)}L` : n)!;
      const parent = b.parent && right && b.parent.endsWith('L') ? `${b.parent.slice(0, -1)}R` : b.parent;
      return { name: n, parent: parent === null ? -1 : names.indexOf(parent), at: right ? [-b.at[0], b.at[1], b.at[2]] : b.at };
    }),
    arrays: {} as Record<string, { offset: number; length: number; type: string; size: number }>,
  };
  let offset = 0;
  const chunks: Buffer[] = [];
  for (const [name, { data, type, size }] of Object.entries(arrays)) {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    header.arrays[name] = { offset, length: bytes.length, type, size };
    const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
    chunks.push(padded);
    offset += padded.length;
  }
  let head = Buffer.from(JSON.stringify(header));
  head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, ' ')]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return Buffer.concat([size, head, ...chunks]);
}

if (!isMainThread) {
  parentPort!.on('message', async (job: Job) => {
    const started = performance.now();
    parentPort!.postMessage({ job, mesh: await sculpt(job), ms: performance.now() - started });
  });
} else {
  const args = process.argv.slice(2);
  const draft = args.includes('--draft');
  const wanted = args.filter((a) => !a.startsWith('--'));
  const all = puppets().filter((p) => !wanted.length || wanted.includes(p.name));
  // Phones get a coarser cut of the same sculpture.
  const cuts = draft ? [{ suffix: '', scale: 1.35, error: 0.0011 }] : [{ suffix: '', scale: 1, error: 0.0007 }, { suffix: '-lite', scale: 1.4, error: 0.0018 }];
  const jobs: Job[] = all.flatMap((p) => cuts.flatMap((c) => p.pieces.map((_, piece) => ({ puppet: p.name, piece, scale: c.scale, error: c.error }))));
  jobs.sort((a, b) => a.scale - b.scale);
  const done = new Map<string, Mesh>();
  const started = performance.now();
  const sculptors = Math.min(jobs.length, Math.max(2, availableParallelism() - 2));
  await Promise.all(Array.from({ length: sculptors }, () => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => { const job = jobs.shift(); if (job) worker.postMessage(job); else void worker.terminate().then(() => resolve()); };
    worker.on('message', ({ job, mesh: m, ms }: { job: Job; mesh: Mesh; ms: number }) => {
      done.set(`${job.puppet}:${job.scale}:${job.piece}`, m);
      if (args.includes('--verbose')) console.log(`  ${job.puppet} ${all.find((p) => p.name === job.puppet)!.pieces[job.piece].name}: ${m.occlusion.length} vertices, ${(ms / 1000).toFixed(1)} s`);
      next();
    });
    worker.on('error', reject);
    next();
  })));
  for (const p of all) for (const c of cuts) {
    const whole = join(p.pieces.map((_, i) => done.get(`${p.name}:${c.scale}:${i}`)!));
    const data = pack(p, whole);
    writeFileSync(new URL(`${p.name}${c.suffix}.bin`, OUT), data);
    console.log(`${p.name}${c.suffix}: ${whole.occlusion.length} vertices, ${whole.indices.length / 3} triangles, ${(data.length / 1024).toFixed(0)} KB`);
  }
  console.log(`${((performance.now() - started) / 1000).toFixed(1)} s`);
}
