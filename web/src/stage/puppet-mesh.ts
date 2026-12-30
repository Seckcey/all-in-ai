import * as THREE from 'three';

interface Header {
  name: string;
  count: number;
  lo: number[];
  hi: number[];
  bones: { name: string; parent: number; at: number[] }[];
  eyes: { at: number[]; radius: number; facing: number[]; lid: string; iris: string; white: string; lashes: boolean }[];
  wears?: [cloth: string, trim: string];
  arrays: Record<string, { offset: number; length: number; type: 'u8' | 'i8' | 'u16' | 'u32'; size: number }>;
}

export interface PuppetMesh {
  name: string;
  geometry: THREE.BufferGeometry;
  bones: Header['bones'];
  eyes: Header['eyes'];
  wears: Header['wears'];
}

const VIEWS = { u8: Uint8Array, i8: Int8Array, u16: Uint16Array, u32: Uint32Array } as const;

/** Reads the binary written by tools/sculpt/build.ts. */
export async function loadPuppetMesh(url: string): Promise<PuppetMesh> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
  const buffer = await response.arrayBuffer();
  const length = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Header;
  const base = 4 + length;
  const view = (name: string) => {
    const { offset, length: bytes, type } = header.arrays[name];
    const View = VIEWS[type];
    return new View(buffer, base + offset, bytes / View.BYTES_PER_ELEMENT);
  };

  // Positions are stored as fractions of the bounding box; unpack them so skinning and shadows just work.
  const packed = view('position');
  const position = new Float32Array(header.count * 3);
  for (let i = 0; i < header.count; i++)
    for (let a = 0; a < 3; a++) position[i * 3 + a] = header.lo[a] + (packed[i * 4 + a] / 65535) * (header.hi[a] - header.lo[a]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(view('normal') as Int8Array, 4, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(view('colour') as Uint8Array, 4, true));
  geometry.setAttribute('extra', new THREE.BufferAttribute(view('extra') as Uint8Array, 4, true));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(view('joint') as Uint8Array, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(view('weight') as Uint8Array, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(view('index') as Uint16Array, 1));
  geometry.computeBoundingSphere();
  return { name: header.name, geometry, bones: header.bones, eyes: header.eyes, wears: header.wears };
}

/** Vertex colours are stored as square roots, see tools/sculpt/build.ts. */
const stored = (hex: string) => new THREE.Color(hex).toArray().map((c) => Math.sqrt(c) * 255);

/** The same puppet in other clothes, for when both players come from one company, and to tell the robots apart. */
export function redress(source: PuppetMesh, cloth: string, trim: string, wears = source.wears): PuppetMesh {
  if (!wears) return source;
  const swaps = [[wears[0], cloth], [wears[1], trim]].map(([from, to]) => ({ from: stored(from), to: stored(to) }));
  const old = source.geometry.getAttribute('color').array as Uint8Array;
  const colour = old.slice();
  for (let i = 0; i < old.length; i += 4) {
    const [near] = swaps
      .map(({ from, to }) => ({ to, from, off: Math.hypot(old[i] - from[0], old[i + 1] - from[1], old[i + 2] - from[2]) }))
      .sort((a, b) => a.off - b.off);
    // Fully changed at the cloth's own colour, fading out where it runs into something else.
    const t = THREE.MathUtils.clamp((26 - near.off) / 18, 0, 1);
    for (let a = 0; a < 3; a++) colour[i + a] = old[i + a] + (near.to[a] - near.from[a]) * t;
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.geometry.attributes)) geometry.setAttribute(name, attribute);
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 4, true));
  geometry.setIndex(source.geometry.index);
  geometry.boundingSphere = source.geometry.boundingSphere;
  return { ...source, geometry };
}

export interface Rig {
  root: THREE.Group;
  mesh: THREE.SkinnedMesh;
  bone: Record<string, THREE.Bone>;
  /** Rest position of each bone in the puppet's own space. */
  rest: Record<string, THREE.Vector3>;
}

export function buildRig(source: PuppetMesh, material: THREE.Material): Rig {
  const bones = source.bones.map((b) => Object.assign(new THREE.Bone(), { name: b.name }));
  const bone: Rig['bone'] = {};
  const rest: Rig['rest'] = {};
  source.bones.forEach((b, i) => {
    rest[b.name] = new THREE.Vector3().fromArray(b.at);
    bone[b.name] = bones[i];
    const parent = b.parent < 0 ? null : source.bones[b.parent];
    bones[i].position.set(b.at[0] - (parent?.at[0] ?? 0), b.at[1] - (parent?.at[1] ?? 0), b.at[2] - (parent?.at[2] ?? 0));
    if (parent) bones[b.parent].add(bones[i]);
  });
  const root = new THREE.Group();
  const mesh = new THREE.SkinnedMesh(source.geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  root.add(bones[0], mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return { root, mesh, bone, rest };
}
