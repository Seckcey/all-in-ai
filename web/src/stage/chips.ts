import * as THREE from 'three';
import { CHIP_COLOURS, CHIP_VALUES, PAINT } from '../art/palette.ts';

export const CHIP = { radius: 0.036, height: 0.0118 };
/** Every chip there is, from the smallest up. */
const KINDS: readonly number[] = [...CHIP_VALUES].reverse();

/** The chip designs side by side: faces on top, edge strips underneath. */
function chipSheet(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = KINDS.length * 256; c.height = 320;
  const g = c.getContext('2d')!;
  KINDS.forEach((value, k) => {
    const { body, spot, ink } = CHIP_COLOURS[value];
    g.save();
    g.translate(k * 256 + 128, 128);
    g.fillStyle = body;
    g.fillRect(-128, -128, 256, 256);
    g.fillStyle = spot;
    for (let i = 0; i < 6; i++) {
      g.save(); g.rotate((i * Math.PI) / 3);
      g.beginPath(); g.moveTo(-23, -132); g.lineTo(23, -132); g.lineTo(19, -92); g.lineTo(-19, -92); g.fill();
      g.restore();
    }
    g.strokeStyle = spot; g.lineWidth = 3; g.globalAlpha = 0.7;
    g.beginPath(); g.arc(0, 0, 87, 0, 7); g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = PAINT.ivory; g.beginPath(); g.arc(0, 0, 72, 0, 7); g.fill();
    g.strokeStyle = ink; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 63, 0, 7); g.stroke();
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `800 ${value > 999 ? 43 : value > 99 ? 56 : 76}px "Besley Variable", serif`;
    g.fillText(String(value), 0, 5);
    g.restore();
    // The edge strip repeats the six spots.
    g.fillStyle = body; g.fillRect(k * 256, 256, 256, 64);
    g.fillStyle = spot;
    for (let i = 0; i < 6; i++) g.fillRect(k * 256 + i * 42.67 + 15, 256, 11, 64);
    g.fillStyle = 'rgba(0,0,0,.16)';
    g.fillRect(k * 256, 256, 256, 5); g.fillRect(k * 256, 315, 256, 5);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function chipGeometry(): THREE.BufferGeometry {
  const { radius: R, height: h } = CHIP;
  const S = 28, b = 0.0011, K = KINDS.length;
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  const ring = (r: number, y: number, nr: number, ny: number, tv: (a: number, i: number) => [number, number]) => {
    const start = position.length / 3;
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * Math.PI * 2;
      position.push(Math.cos(a) * r, y, Math.sin(a) * r);
      normal.push(Math.cos(a) * nr, ny, Math.sin(a) * nr);
      uv.push(...tv(a, i));
    }
    return start;
  };
  const join = (a: number, c: number) => { for (let i = 0; i < S; i++) index.push(a + i, c + i, c + i + 1, a + i, c + i + 1, a + i + 1); };
  const top = (r: number) => (a: number): [number, number] => [(0.5 + (Math.cos(a) * r) / R / 2) / K, 0.2 + 0.8 * (0.5 + (Math.sin(a) * r) / R / 2)];
  const edge = (v: number) => (_a: number, i: number): [number, number] => [i / S / K, v * 0.2];
  const e0 = ring(R, b, 1, 0, edge(0.04)), e1 = ring(R, h - b, 1, 0, edge(0.96));
  join(e1, e0);
  const b0 = ring(R, h - b, 0.7, 0.7, top(R)), b1 = ring(R - b, h, 0.2, 0.98, top(R - b));
  join(b1, b0);
  const c0 = ring(R - b, h, 0, 1, top(R - b));
  const centre = position.length / 3;
  position.push(0, h, 0); normal.push(0, 1, 0); uv.push(0.5 / K, 0.6);
  for (let i = 0; i < S; i++) index.push(centre, c0 + i + 1, c0 + i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** Split an amount into the fewest chips. */
export function fewest(amount: number): number[] {
  const chips: number[] = [];
  let rest = Math.round(amount);
  for (const v of CHIP_VALUES) while (rest >= v) { chips.push(v); rest -= v; }
  return chips;
}

/** Highest a column gets, in chips, before the next one is started. */
const HIGH = 8;
/** Two in front and two behind. Any more would get in the way of the dealer button. */
const COLUMNS = 4;

interface Group { value: number; count: number }

/** Split a player's stack into columns that look like a stack: some of everything rather than two big chips. */
function asStack(amount: number): Group[] {
  let rest = Math.round(amount);
  if (rest > 400) {
    // Small change at the back and the big chips in front, some of every kind. What is left over goes into bigger chips.
    const some = rest > 2000 ? 5 : 7;
    return KINDS.map((value, i) => {
      const bigger = KINDS[i + 1];
      let count = bigger ? (rest % bigger) / value : rest / value;
      while (bigger && count + bigger / value <= some && (count + bigger / value) * value <= rest) count += bigger / value;
      rest -= count * value;
      return { value, count };
    }).filter((g) => g.count > 0);
  }
  const take = (value: number, want: number) => { const count = Math.min(want, Math.floor(rest / value)); rest -= count * value; return count; };
  const ones = rest % 5 + (rest >= 25 ? 5 : 0);
  rest -= ones;
  const fives = Math.min(rest / 5, rest >= 60 ? 7 + ((rest / 5) % 5 + 3) % 5 : (rest / 5) % 5 + (rest >= 45 ? 5 : 0));
  rest -= fives * 5;
  const big = take(100, rest >= 175 ? 1 : 0);
  const quarters = take(25, 99);
  const more = Math.round(rest / 5);
  return [{ value: 25, count: quarters }, { value: 5, count: fives + more }, { value: 1, count: ones }, { value: 100, count: big }].filter((c) => c.count > 0);
}

const jitter = (i: number, salt: number) => { const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };

export interface ChipPlace { value: number; x: number; y: number; z: number; spin: number }

/** Columns side by side, each at most `limit` chips high. Once there are `most` of them, change goes on top of bigger chips. */
function columns(groups: Group[], limit: number, most: number, salt: number): ChipPlace[] {
  const split: number[][] = [];
  for (const g of groups) for (let n = g.count; n > 0; n -= limit) split.push(Array<number>(Math.min(limit, n)).fill(g.value));
  while (split.length > most) {
    const heights = split.slice(1).map((column, i) => column.length + split[i].length);
    const at = heights.indexOf(Math.min(...heights));
    split.splice(at, 2, [...split[at], ...split[at + 1]].sort((a, b) => b - a));
  }
  const gap = CHIP.radius * 2.12;
  const across = split.length <= 2 ? split.length : Math.ceil(split.length / 2);
  return split.flatMap((column, c) => {
    const row = Math.floor(c / across), inRow = Math.min(across, split.length - row * across);
    const x = ((c % across) - (inRow - 1) / 2) * gap, z = (row - (split.length > across ? 0.5 : 0)) * gap * 0.92;
    return column.map((value, i) => ({
      value, x: x + jitter(i + c * 20, salt) * 0.0016, y: i * CHIP.height, z: z + jitter(i + c * 20, salt + 5) * 0.0016, spin: jitter(i + c * 31, salt + 9) * 3,
    }));
  });
}

/** With so few chips in a match, every one of them can lie on the table as a one, and be counted. */
export const FEW = 40;

export const stackPlaces = (amount: number, salt: number, loose = false): ChipPlace[] =>
  (loose ? columns([{ value: 1, count: amount }], Math.max(HIGH, Math.ceil(amount / COLUMNS)), COLUMNS, salt) : columns(asStack(amount), HIGH, COLUMNS, salt));

/** A wager or pot: grouped by value, small and neat, growing sideways as it gets bigger. */
export function pilePlaces(amount: number, salt: number, loose = false): ChipPlace[] {
  if (loose) return columns([{ value: 1, count: amount }], 5, 8, salt);
  const chips = fewest(amount);
  const groups = CHIP_VALUES.map((value) => ({ value, count: chips.filter((c) => c === value).length })).filter((g) => g.count);
  return columns(groups, HIGH, COLUMNS, salt);
}

const LIMIT = 260;

/** Every chip on the table, drawn in one call. */
export class ChipField {
  readonly mesh: THREE.InstancedMesh;
  private readonly kind: THREE.InstancedBufferAttribute;
  private count = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);

  constructor() {
    const geometry = chipGeometry();
    this.kind = new THREE.InstancedBufferAttribute(new Float32Array(LIMIT), 1);
    this.kind.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('kind', this.kind);
    const material = new THREE.MeshStandardMaterial({ map: chipSheet(), color: '#dcdcdc', roughness: 0.5, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float kind;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.x += kind / ${KINDS.length}.;`);
    };
    this.mesh = new THREE.InstancedMesh(geometry, material, LIMIT);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  clear(): void { this.count = 0; }

  add(value: number, x: number, y: number, z: number, spin = 0, tilt = 0, roll = 0): void {
    if (this.count >= LIMIT) return;
    this.e.set(tilt, spin, roll, 'YXZ');
    this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e), this.s);
    this.mesh.setMatrixAt(this.count, this.m);
    this.kind.setX(this.count, KINDS.indexOf(value));
    this.count++;
  }

  flush(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.kind.needsUpdate = true;
  }
}
