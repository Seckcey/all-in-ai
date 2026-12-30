import * as THREE from 'three';

/** Deterministic noise, so every visitor gets the same cloth. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function canvas(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

/**
 * Pressed wool under a magnifier: thousands of short curved fibres laid every which way.
 * RG holds the slope of the surface, B its height. The texture tiles.
 */
export function feltTexture(size = 512, fibres = 9000): THREE.Texture {
  const [c, g] = canvas(size);
  const next = random(20);
  g.fillStyle = '#777';
  g.fillRect(0, 0, size, size);
  g.lineCap = 'round';
  for (let i = 0; i < fibres; i++) {
    const x = next() * size, y = next() * size, a = next() * Math.PI * 2, l = size * (0.02 + next() * 0.055);
    const bend = (next() - 0.5) * 2.2;
    const v = Math.round(60 + next() * 170);
    g.strokeStyle = `rgba(${v},${v},${v},${0.22 + next() * 0.4})`;
    g.lineWidth = (0.6 + next() * 1.1) * (size / 512);
    for (const [ox, oy] of [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size]]) {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.quadraticCurveTo(x + ox + Math.cos(a) * l * 0.5, y + oy + Math.sin(a) * l * 0.5, x + ox + Math.cos(a + bend) * l, y + oy + Math.sin(a + bend) * l);
      g.stroke();
    }
  }
  return slopeMap(c, g, 2.2);
}

/** Turn a grey height picture into slopes (RG) and height (B). */
export function slopeMap(c: HTMLCanvasElement, g: CanvasRenderingContext2D, strength: number): THREE.Texture {
  const { width: w, height: h } = c;
  const src = g.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  const at = (x: number, y: number) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      out[i] = 128 + 127 * Math.max(-1, Math.min(1, (at(x + 1, y) - at(x - 1, y)) * strength));
      out[i + 1] = 128 + 127 * Math.max(-1, Math.min(1, (at(x, y + 1) - at(x, y - 1)) * strength));
      out[i + 2] = at(x, y) * 255;
      out[i + 3] = 255;
    }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let sharedFelt: THREE.Texture | null = null;
export const felt = (): THREE.Texture => (sharedFelt ??= feltTexture());

export interface ClothOptions {
  /** Fibre texture repeats per metre. */
  scale?: number;
  bump?: number;
  /** How much the fibres vary in brightness. */
  grain?: number;
  /** Light caught by fuzz at grazing angles. */
  halo?: number;
  roughness?: number;
  colour?: THREE.ColorRepresentation;
  /** The geometry carries baked occlusion and fuzz in `extra`, and square-root encoded colour. */
  sculpted?: boolean;
  tint?: THREE.ColorRepresentation;
}

/**
 * Felt, wool and velvet. Fibres are projected from three sides in the object's rest pose, so they
 * stick to a puppet as it bends, and a soft halo stands in for the fuzz that catches light at the edges.
 */
export function cloth(options: ClothOptions = {}): THREE.MeshStandardMaterial {
  const { scale = 2.1, bump = 0.9, grain = 0.5, halo = 0.9, roughness = 0.94, colour = '#ffffff', sculpted = false } = options;
  const material = new THREE.MeshStandardMaterial({ color: colour, roughness, metalness: 0, vertexColors: sculpted });
  material.customProgramCacheKey = () => `cloth:${sculpted}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uFelt: { value: felt() }, uCloth: { value: new THREE.Vector4(scale, bump, grain, halo) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRest; varying vec3 vRestNormal; varying vec4 vExtra;
        ${sculpted ? 'attribute vec4 extra;' : ''}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        ${sculpted ? 'vColor.rgb *= vColor.rgb; vExtra = extra;' : 'vExtra = vec4(1.0, 0.6, 0.0, 0.0);'}
        vRest = position; vRestNormal = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uFelt; uniform vec4 uCloth;
        varying vec3 vRest; varying vec3 vRestNormal; varying vec4 vExtra;
        vec3 fibres; vec3 restSlope;
        void readFibres() {
          vec3 n = normalize(vRestNormal);
          vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
          vec3 p = vRest * uCloth.x;
          vec3 a = texture2D(uFelt, p.zy).xyz, b = texture2D(uFelt, p.xz).xyz, c = texture2D(uFelt, p.xy).xyz;
          vec2 sa = a.xy * 2.0 - 1.0, sb = b.xy * 2.0 - 1.0, sc = c.xy * 2.0 - 1.0;
          restSlope = vec3(0.0, sa.y, sa.x) * w.x + vec3(sb.x, 0.0, sb.y) * w.y + vec3(sc.x, sc.y, 0.0) * w.z;
          fibres = vec3(a.z * w.x + b.z * w.y + c.z * w.z);
        }
        // Woven diamonds, the sort of cloth Milan was making in 1953.
        float weave(vec3 p) {
          vec2 q = vec2(atan(p.x, p.z + 0.05) * 0.21, p.y) / 0.036;
          vec2 d = abs(fract(vec2(q.x + q.y, q.x - q.y)) - 0.5);
          float w = fwidth(q.y) * 1.2 + 0.012;
          return smoothstep(0.43 - w, 0.43 + w, max(d.x, d.y));
        }
        // Feathers laid like roof tiles, tips down. x is the dark rim, y the shade cast by the row above.
        vec2 feathers(vec3 p) {
          vec2 q = vec2(atan(p.x, p.z + 0.02) * 5.0, p.y / 0.0235);
          float row = floor(q.y), above = 9.0;
          vec2 found = vec2(0.0);
          for (int i = 1; i >= -1; i--) {
            float r = row + float(i);
            float u = fract(q.x + mod(r, 2.0) * 0.5) - 0.5;
            float d = length(vec2(u / 0.6, (q.y - r - 1.0) / 1.42));
            if (d < 1.0) {
              float w = fwidth(q.y) * 0.7 + 0.03;
              found = vec2(smoothstep(0.86 - w, 0.86 + w, d), smoothstep(1.5, 1.0, above));
              break;
            }
            above = min(above, d);
          }
          return found;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        readFibres();
        float fuzz = vExtra.y;
        if (vExtra.z > 0.01) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 2.6 + 0.012, weave(vRest) * vExtra.z * 0.6);
        if (vExtra.w > 0.01) {
          vec2 f = feathers(vRest) * vExtra.w;
          diffuseColor.rgb *= (1.0 - 0.66 * f.x) * (1.0 - 0.34 * f.y);
        }
        diffuseColor.rgb *= 1.0 + (fibres.x - 0.5) * uCloth.z * (0.45 + fuzz) * 2.0;`)
      // The slopes were measured in the rest pose; reusing them in view space is off by the pose's rotation,
      // which nobody can see in random fibres and saves a tangent frame.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal - restSlope * uCloth.y * (0.35 + 0.65 * fuzz));`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float open = vExtra.x;
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= open;
        reflectedLight.directDiffuse *= mix(0.55, 1.0, smoothstep(0.0, 0.75, open));
        float rim = pow(1.0 - saturate(dot(normalize(vViewPosition), normalize(vNormal))), 2.6);
        vec3 caught = reflectedLight.directDiffuse * 1.4 + reflectedLight.indirectDiffuse * 1.6;
        reflectedLight.directDiffuse += caught * rim * uCloth.w * (0.35 + fuzz);`);
  };
  return material;
}
