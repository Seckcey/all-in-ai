import * as THREE from 'three';

/**
 * Real light, worked out in advance. tools/light/bake.ts follows millions of rays through the empty carriage, once for
 * every lamp, and writes down how much of each lamp's light ends up where: straight from the lamp, softly shadowed, and
 * thrown back by walls, velvet and wood. While a match plays, those records only have to be added up, each as bright and
 * in the colour its lamp has at that moment.
 *
 * Big things that stay put have their light on a sheet, like a photograph wrapped around them. Everything that moves
 * asks the nearest of about a thousand measuring points in the air how much light arrives there, and from where.
 */
export const LAMPS = ['key', 'bulb', 'shade', 'sconces', 'sky', 'left', 'right'] as const;
export type Lamp = (typeof LAMPS)[number];

/** Every big surface has a rectangle of its own on the sheet: left, top, width and height in points of light. */
export const SHEET = { w: 512, h: 384 };
const CHARTS = {
  wall: [2, 2, 316, 194], curtain0: [322, 2, 92, 96], curtain1: [418, 2, 92, 96], carpet: [322, 102, 128, 72],
  felt: [2, 200, 252, 126], chair0: [258, 200, 252, 62], chair1: [258, 266, 252, 62],
  rim: [2, 332, 508, 12], apron: [2, 348, 252, 6], cushion0: [258, 348, 124, 30], cushion1: [386, 348, 124, 30],
} as const;
export type Chart = keyof typeof CHARTS;
export const charts = Object.entries(CHARTS) as [Chart, readonly [number, number, number, number]][];

/** Give a surface its place on the sheet. `place` says how far across and down its rectangle each corner lies, from 0 to 1. */
export function onSheet(g: THREE.BufferGeometry, chart: Chart, place: (at: THREE.Vector3, u: number, v: number) => readonly [number, number]): THREE.BufferGeometry {
  const [left, top, w, h] = CHARTS[chart], p = g.getAttribute('position'), uv = g.getAttribute('uv'), at = new THREE.Vector3(), out = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [s, t] = place(at.fromBufferAttribute(p, i), uv.getX(i), uv.getY(i));
    // Moving a corner back onto the sheet would shift the light on everything around it.
    if (Math.min(s, t) < -1e-3 || Math.max(s, t) > 1.001) throw new Error(`Part of the ${chart} has no place on the light sheet`);
    // From the middle of the first point to the middle of the last, so that a neighbour's light never shows.
    out[i * 2] = (left + 0.5 + THREE.MathUtils.clamp(s, 0, 1) * (w - 1)) / SHEET.w;
    out[i * 2 + 1] = (top + 0.5 + THREE.MathUtils.clamp(t, 0, 1) * (h - 1)) / SHEET.h;
  }
  g.setAttribute('uv1', new THREE.BufferAttribute(out, 2));
  return g;
}

/** The measuring points: a grid with one layer just above the table, where most things happen. */
export const GRID = { from: [-1.65, 0.29, -0.86] as const, step: [0.275, 0.24, 0.2] as const, count: [13, 8, 10] as const };
export const POINTS = GRID.count[0] * GRID.count[1] * GRID.count[2];

/** What comes with a sheet: the most light in each lamp's records, and the measuring points. `room` tells which room they belong to. */
export interface LightHeader { room: string; sheet: number[]; points: number[] }

/** How a lamp's records are packed, from 0 to 1. Most of that range goes to the dim parts, where eyes notice small steps. */
const CURVE = 2.6;
export const pack = (light: number, most: number): number => Math.min(1, light / most) ** (1 / CURVE);
export const unpack = (v: number, most: number): number => most * v ** CURVE;

interface Baked { header: LightHeader; sheet: THREE.Texture; points: Float32Array }

async function load(name: string): Promise<Baked> {
  const get = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url}: ${response.status}`);
    return response;
  };
  const [picture, raw] = await Promise.all([
    get(`/light/${name}.webp`).then((r) => r.blob()).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })),
    get(`/light/${name}.bin`).then((r) => r.arrayBuffer()),
  ]);
  const length = new DataView(raw).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, length))) as LightHeader;
  const packed = new Int8Array(raw, 4 + length), points = new Float32Array(packed.length);
  const each = POINTS * 12;
  for (let i = 0; i < packed.length; i++) { const v = packed[i] / 127; points[i] = Math.sign(v) * unpack(Math.abs(v), header.points[Math.floor(i / each)]); }
  const sheet = new THREE.Texture(picture);
  sheet.flipY = false;
  sheet.generateMipmaps = false;
  sheet.minFilter = THREE.LinearFilter;
  sheet.needsUpdate = true;
  return { header, sheet, points };
}

/** Everything that every material under this light shares. */
interface Shared { [name: string]: THREE.IUniform }

/** The light in the carriage at this moment. */
export class CarriageLight {
  /** The light on the big surfaces, added up. */
  private readonly sum = new THREE.WebGLRenderTarget(SHEET.w, SHEET.h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
  private readonly air: THREE.Data3DTexture[] = [];
  private readonly half: Uint16Array[] = [];
  private readonly records = new Map<string, Promise<Baked>>();
  private record: Baked | null = null;
  private stale = true;
  private readonly now = LAMPS.map(() => new THREE.Color(0, 0, 0));
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly adder: THREE.ShaderMaterial;
  private readonly shared: Shared;
  /** The room whose light this is, once it is there. */
  name = '';

  constructor() {
    this.sum.texture.channel = 1;
    for (let c = 0; c < 3; c++) {
      const half = new Uint16Array(POINTS * 4), t = new THREE.Data3DTexture(half as unknown as Uint16Array<ArrayBuffer>, ...GRID.count);
      t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
      t.needsUpdate = true;
      this.half.push(half); this.air.push(t);
    }
    this.shared = {
      uAirR: { value: this.air[0] }, uAirG: { value: this.air[1] }, uAirB: { value: this.air[2] },
      uAirFrom: { value: new THREE.Vector3(...GRID.from) }, uAirStep: { value: new THREE.Vector3(...GRID.step) }, uAirCount: { value: new THREE.Vector3(...GRID.count) }, uFront: { value: new THREE.Color() },
    };
    this.adder = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { uSheet: { value: null }, uLamp: { value: this.now }, uMost: { value: LAMPS.map(() => 1) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uSheet; uniform vec3 uLamp[${LAMPS.length}]; uniform float uMost[${LAMPS.length}];
        void main() {
          vec3 light = vec3(0.0);
          ${LAMPS.map((_, i) => `light += uLamp[${i}] * uMost[${i}] * pow(texture2D(uSheet, (vUv + vec2(${i % 4}.0, ${Math.floor(i / 4)}.0)) / vec2(4.0, 2.0)).rgb, vec3(${CURVE}));`).join('\n          ')}
          gl_FragColor = vec4(light, 1.0);
        }`,
    });
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.adder));
  }

  /** Fetch the light for a room. It is used from the moment it has arrived. */
  async use(name: string): Promise<void> {
    if (!this.records.has(name)) this.records.set(name, load(name));
    const record = await this.records.get(name)!;
    this.record = record;
    this.adder.uniforms.uSheet.value = record.sheet;
    this.adder.uniforms.uMost.value = record.header.sheet;
    this.stale = true;
    this.name = name;
  }

  /** Set how bright every lamp is, and add up the light if anything has changed that somebody could see. */
  shine(renderer: THREE.WebGLRenderer, lamps: Record<Lamp, THREE.Color>): void {
    if (!this.record) return;
    LAMPS.forEach((lamp, i) => {
      const to = lamps[lamp], now = this.now[i];
      if (Math.abs(to.r - now.r) + Math.abs(to.g - now.g) + Math.abs(to.b - now.b) > 0.004 * (0.02 + to.r + to.g + to.b)) this.stale = true;
    });
    if (!this.stale) return;
    this.stale = false;
    LAMPS.forEach((lamp, i) => this.now[i].copy(lamps[lamp]));
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.sum);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(before);

    // On a phone the shared cards stand in front of the table, where no lamp of the carriage reaches them.
    this.shared.uFront.value.copy(this.now[0]).multiplyScalar(this.name === 'tall' ? 0.022 : 0);

    const { points } = this.record, each = POINTS * 12;
    for (let c = 0; c < 3; c++) {
      const half = this.half[c], power = this.now.map((l) => l.toArray()[c]);
      for (let i = 0; i < POINTS * 4; i++) {
        let v = 0;
        for (let l = 0; l < power.length; l++) v += power[l] * points[l * each + c * POINTS * 4 + i];
        half[i] = THREE.DataUtils.toHalfFloat(v);
      }
      this.air[c].needsUpdate = true;
    }
  }

  /** Put everything in a scene under this light. Things with a place on the sheet take it from there, the rest from the air. */
  reach(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const still = !!(o.geometry as THREE.BufferGeometry).getAttribute('uv1');
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m instanceof THREE.MeshStandardMaterial) this.dress(m, still);
    });
  }

  private dress(material: THREE.MeshStandardMaterial, still: boolean): void {
    if (material.userData.lit) return;
    material.userData.lit = true;
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    if (still) material.lightMap = this.sum.texture;
    material.customProgramCacheKey = () => `${key}|${still ? 'sheet' : 'air'}`;
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      // The even glow from all around was a stand-in for this light, so it goes. Only its reflections stay.
      const maps = THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');
      if (still) {
        // Of the lamps that are worked out live, only the first one falls on the room: people cast its shadow.
        const begin = THREE.ShaderChunk.lights_fragment_begin.replace('i < NUM_SPOT_LIGHTS', 'i < 1').replace('i < NUM_DIR_LIGHTS', 'i < 0');
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', begin).replace('#include <lights_fragment_maps>', `${maps}\n${SHINE}`);
        return;
      }
      Object.assign(shader.uniforms, this.shared);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${AIR_VERTEX}`).replace('#include <shadowmap_vertex>', '#include <shadowmap_vertex>\nreadTheAir(transformed);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vAir, vAirX, vAirY, vAirZ;')
        .replace('#include <lights_fragment_maps>', `
          vec3 airNormal = normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz);
          irradiance += max(vec3(0.0), vAir + vAirX * airNormal.x + vAirY * airNormal.y + vAirZ * airNormal.z);
          ${maps}\n${SHINE}`);
    };
    material.needsUpdate = true;
  }

  dispose(): void {
    this.sum.dispose();
    this.air.forEach((t) => t.dispose());
  }
}

/** Polish reflects what is around it, so where little light arrives there is little to reflect. */
const SHINE = /* glsl */ `
  radiance *= mix(0.35, 1.0, smoothstep(0.0, 1.6, dot(irradiance, vec3(0.3, 0.5, 0.2))));
`;

const AIR_VERTEX = /* glsl */ `
  uniform sampler3D uAirR, uAirG, uAirB;
  uniform vec3 uAirFrom, uAirStep, uAirCount, uFront;
  varying vec3 vAir, vAirX, vAirY, vAirZ;
  void readTheAir(vec3 at) {
    vec4 p = vec4(at, 1.0);
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
    #endif
    p = modelMatrix * p;
    vec3 cell = ((p.xyz - uAirFrom) / uAirStep + 0.5) / uAirCount;
    vec4 r = textureLod(uAirR, cell, 0.0), g = textureLod(uAirG, cell, 0.0), b = textureLod(uAirB, cell, 0.0);
    vAir = vec3(r.x, g.x, b.x); vAirX = vec3(r.y, g.y, b.y); vAirY = vec3(r.z, g.z, b.z); vAirZ = vec3(r.w, g.w, b.w) + uFront * smoothstep(0.45, 0.7, p.z);
  }
`;
