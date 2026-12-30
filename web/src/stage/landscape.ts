import * as THREE from 'three';

/**
 * The view from the far window: an Italian coast cut from layers of paper, scrolling past at
 * different speeds. The hour moves from dusk through night to dawn as a match goes on.
 */
export class Landscape {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uRun: { value: 0 }, uHour: { value: 0.1 }, uDark: { value: 0 }, uSize: { value: new THREE.Vector2(3, 1.6) }, uTime: { value: 0 }, uFlip: { value: 1 },
  };

  constructor(width: number, height: number) {
    this.uniforms.uSize.value.set(width, height);
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  }

  /** `run` is distance travelled, `hour` 0 (dusk) to 1 (dawn), `tunnel` 0 to 1. */
  set(run: number, hour: number, tunnel: number, time: number, flip: number): void {
    this.uniforms.uRun.value = run;
    this.uniforms.uHour.value = hour;
    this.uniforms.uDark.value = tunnel;
    this.uniforms.uTime.value = time;
    this.uniforms.uFlip.value = flip;
  }
}

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uRun, uHour, uDark, uTime, uFlip;
  uniform vec2 uSize;

  float hash(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }
  float ridge(float x, float s) { return n1(x + s) * 0.6 + n1(x * 2.3 + s * 3.1) * 0.27 + n1(x * 5.1 + s * 7.7) * 0.13; }
  float ellipse(vec2 p, vec2 r) { float k = length(p / r); return (k - 1.0) * min(r.x, r.y); }
  float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

  // Colours for dusk, night and dawn, blended by the hour.
  vec3 hour(vec3 dusk, vec3 night, vec3 dawn) {
    return uHour < 0.5 ? mix(dusk, night, smoothstep(0.05, 0.5, uHour)) : mix(night, dawn, smoothstep(0.62, 1.0, uHour));
  }
  vec3 srgb(float r, float g, float b) { return pow(vec3(r, g, b), vec3(2.2)); }

  /** One sheet of paper: its colour, a lit edge along the cut and the shadow it drops on what is behind. */
  float px;
  vec3 moonlight;
  void sheet(inout vec3 c, float d, vec3 paper, float lift, float grain) {
    c *= mix(1.0, 0.55, smoothstep(lift, 0.0, d) * step(0.0, d) * 0.85);
    float a = smoothstep(px, -px, d);
    vec3 p = paper * (0.93 + 0.14 * grain);
    vec2 slope = vec2(dFdx(d), dFdy(d));
    float up = clamp(slope.y / (length(slope) + 1e-6), 0.0, 1.0);
    p += (paper * 0.5 + moonlight * up) * smoothstep(-0.012, 0.0, d);
    c = mix(c, p, a);
  }

  float pine(vec2 p, float h) {
    // An umbrella pine: bare trunk, flat crown in two tiers.
    float trunk = box(p - vec2(0.012 * sin(p.y * 9.0), h * 0.42), vec2(0.0085 + 0.004 * smoothstep(0.1, 0.0, p.y), h * 0.44));
    float crown = min(ellipse(p - vec2(0.0, h * 0.94), vec2(h * 0.43, h * 0.13)), ellipse(p - vec2(h * 0.08, h * 1.05), vec2(h * 0.27, h * 0.11)));
    crown = min(crown, ellipse(p - vec2(-h * 0.2, h * 0.86), vec2(h * 0.22, h * 0.08)));
    return min(trunk, crown);
  }
  /** A leaf shape: where two large circles overlap. */
  float cypress(vec2 p, float h) {
    float w = h * 0.12, r = (h * h * 0.25 + w * w) / (2.0 * w);
    return length(vec2(abs(p.x) + r - w, p.y - h * 0.46)) - r;
  }
  float hillAt(float x) { return -0.30 + 0.3 * smoothstep(0.35, 0.8, ridge(x * 0.8, 11.0)); }

  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    p.x *= uFlip;
    px = fwidth(p.y) * 0.7 + 0.0002;
    float grain = hash2(floor(vUv * uSize * 420.0)) * 0.5 + n1(p.x * 60.0 + p.y * 13.0) * n1(p.y * 80.0) * 0.5;
    float night = smoothstep(0.1, 0.42, uHour) * smoothstep(1.0, 0.7, uHour);

    float sea = -0.17;
    float k = clamp((p.y - sea) / 0.72, 0.0, 1.0);
    vec3 low = hour(srgb(0.98, 0.62, 0.38), srgb(0.20, 0.34, 0.50), srgb(1.0, 0.80, 0.62));
    vec3 mid = hour(srgb(0.90, 0.50, 0.46), srgb(0.10, 0.20, 0.38), srgb(0.93, 0.68, 0.64));
    vec3 top = hour(srgb(0.17, 0.30, 0.47), srgb(0.035, 0.07, 0.18), srgb(0.44, 0.56, 0.72));
    // The sky is torn into bands instead of blended smoothly.
    float bands = 9.0, kb = k * bands + (n1(p.x * 3.0 + floor(k * bands) * 7.0) - 0.5) * 0.7;
    float kq = (floor(kb) + smoothstep(0.82, 1.0, fract(kb))) / bands;
    moonlight = vec3(0.0);
    vec3 c = kq < 0.36 ? mix(low, mid, smoothstep(0.0, 0.36, kq)) : mix(mid, top, smoothstep(0.36, 0.86, kq));
    c *= 0.94 + 0.12 * grain;

    vec2 cell = floor(p * 26.0);
    vec2 star = fract(p * 26.0) - 0.5 - (vec2(hash2(cell), hash2(cell + 7.0)) - 0.5) * 0.7;
    float twinkle = 0.65 + 0.35 * sin(uTime * (0.6 + hash2(cell + 3.0) * 2.0) + hash2(cell) * 6.0);
    c += srgb(1.0, 0.93, 0.78) * night * step(0.84, hash2(cell + 1.3)) * smoothstep(0.075, 0.03, length(star)) * smoothstep(0.1, 0.45, k) * twinkle * 1.5;

    // The sun goes down at dusk, the moon crosses at night, the sun comes back at dawn.
    float arc = clamp((uHour - 0.12) / 0.7, 0.0, 1.0);
    vec2 moon = vec2(mix(0.62, -0.45, arc), sea + 0.1 + 0.4 * sin(arc * 3.14159));
    float md = length(p - moon) - 0.072;
    float showMoon = smoothstep(0.1, 0.24, uHour) * smoothstep(0.94, 0.8, uHour);
    c += srgb(0.75, 0.82, 0.95) * 0.35 * exp(-max(md, 0.0) * 9.0) * showMoon;
    moonlight = srgb(0.46, 0.60, 0.78) * showMoon * (0.35 + 0.65 * exp(-pow((p.x - moon.x) * 1.5, 2.0)));
    vec3 m = c; sheet(m, md, srgb(1.0, 0.96, 0.82) * 1.7, 0.03, grain); c = mix(c, m, showMoon);
    vec2 sunAt = uHour < 0.5 ? vec2(-0.3, sea + 0.045 - uHour * 1.1) : vec2(0.34, sea - 0.13 + (uHour - 0.86) * 1.9);
    float sd = length(p - sunAt) - 0.115;
    vec3 sun = hour(srgb(1.0, 0.45, 0.24), srgb(1.0, 0.5, 0.3), srgb(1.0, 0.86, 0.6)) * 2.0;
    c += sun * 0.22 * exp(-max(sd, 0.0) * 6.0) * (1.0 - night);
    sheet(c, sd, sun, 0.03, grain);

    // Far islands, then the sea with light lying on it.
    float x0 = p.x + uRun * 0.012;
    float isle = p.y - (sea - 0.02 + 0.19 * max(0.0, ridge(x0 * 1.1, 4.0) - 0.42) * 1.9);
    sheet(c, isle, hour(srgb(0.60, 0.42, 0.50), srgb(0.13, 0.22, 0.37), srgb(0.66, 0.58, 0.66)), 0.02, grain);
    if (p.y < sea) {
      float depth = (sea - p.y) / 0.45;
      vec3 water = mix(hour(srgb(0.80, 0.50, 0.44), srgb(0.09, 0.19, 0.33), srgb(0.78, 0.68, 0.66)), hour(srgb(0.14, 0.32, 0.42), srgb(0.03, 0.08, 0.17), srgb(0.28, 0.48, 0.54)), smoothstep(0.0, 0.75, depth));
      float rows = (sea - p.y) * 70.0, row = floor(rows), across = abs(fract(rows) - 0.5) * 2.0;
      float dash = n1(p.x * (13.0 - min(row, 20.0) * 0.3) + row * 13.7 + uTime * 0.25 * (hash(row) - 0.3));
      // Slivers of paper: widest in the middle and pointed at both ends.
      float soft = max(0.12, fwidth(rows) * 1.4);
      water *= 1.0 + 0.24 * smoothstep(-soft, soft, (dash - 0.56) * 2.6 - across);
      float gx = mix(sunAt.x, moon.x, smoothstep(0.1, 0.2, uHour) * step(uHour, 0.86));
      float path = smoothstep(0.07 + depth * 0.2, 0.0, abs(p.x - gx)) * smoothstep(-soft, soft, (dash - 0.36) * 2.6 - across);
      water += path * mix(sun * 0.5, srgb(0.9, 0.92, 0.85) * 0.9, showMoon) * (1.0 - depth * 0.6);
      c = water * (0.94 + 0.12 * grain);
    }

    // A headland with a village and cypresses. Neighbouring plots are drawn too, so nothing is cut at a boundary.
    float x1 = p.x + uRun * 0.06;
    float d1 = p.y - hillAt(x1);
    for (int i = -1; i <= 1; i++) {
      float id = floor(x1 / 0.052) + float(i), at = (id + 0.5) * 0.052;
      if (hash(id) > 0.62) d1 = min(d1, cypress(vec2(x1 - at, p.y - hillAt(at)), 0.05 + 0.05 * hash(id + 5.0)));
    }
    sheet(c, d1, hour(srgb(0.34, 0.30, 0.42), srgb(0.10, 0.19, 0.32), srgb(0.44, 0.50, 0.52)), 0.035, grain);
    for (int i = -1; i <= 1; i++) {
      float id = floor(x1 / 0.075) + float(i), at = (id + 0.5) * 0.075, base = hillAt(at);
      if (hash(id + 9.0) < 0.6 || base < -0.23) continue;
      float hh = 0.018 + 0.03 * hash(id + 2.0), wide = 0.015 + 0.012 * hash(id + 31.0);
      vec2 q = vec2(x1 - at, p.y - base - hh * 0.5);
      float house = min(box(q, vec2(wide, hh * 0.6)), max(abs(q.x) * 0.55 + (q.y - hh * 0.6 - wide * 0.66) * 0.84, -(q.y - hh * 0.55)));
      if (hash(id + 21.0) > 0.9) house = min(house, min(box(q - vec2(0.012, 0.045), vec2(0.0085, 0.055)), max(abs(q.x - 0.012) * 0.85 + (q.y - 0.118) * 0.53, -(q.y - 0.098))));
      vec3 wall = mix(srgb(0.93, 0.70, 0.54), mix(srgb(0.86, 0.52, 0.42), srgb(0.95, 0.84, 0.70), step(0.5, hash(id + 17.0))), step(0.4, hash(id + 12.0)));
      sheet(c, house, hour(wall, srgb(0.24, 0.32, 0.46), wall * 1.05), 0.012, grain);
      float pane = box(vec2(abs(q.x) - 0.0095, q.y), vec2(0.0035, 0.0055));
      float lit = smoothstep(px, -px, pane) * step(0.35, hash(id * 3.0 + step(0.0, q.x)));
      c = mix(c, srgb(1.0, 0.78, 0.38) * 2.6, lit * (0.35 + 0.65 * max(night, 1.0 - smoothstep(0.0, 0.3, uHour))));
    }

    // Terraces, then umbrella pines close to the line.
    float x2 = p.x + uRun * 0.2;
    float d2 = p.y - (sea - 0.235 + 0.14 * ridge(x2 * 1.3, 23.0));
    vec3 terrace = hour(srgb(0.16, 0.25, 0.30), srgb(0.06, 0.145, 0.22), srgb(0.32, 0.44, 0.38));
    terrace *= 1.0 + 0.16 * step(0.5, fract((p.y - 0.14 * ridge(x2 * 1.3, 23.0)) * 34.0));
    sheet(c, d2, terrace, 0.045, grain);
    float x3 = p.x + uRun * 0.42;
    float grove = 9.0;
    for (int i = -1; i <= 1; i++) {
      float pid = floor(x3 / 0.62) + float(i);
      if (hash(pid + 8.0) < 0.34) continue;
      float px = x3 - (pid + 0.5 + (hash(pid + 40.0) - 0.5) * 0.4) * 0.62;
      grove = min(grove, pine(vec2(px, p.y + 0.52), 0.42 + 0.2 * hash(pid + 3.0)));
    }
    sheet(c, grove, hour(srgb(0.09, 0.17, 0.19), srgb(0.03, 0.08, 0.13), srgb(0.17, 0.29, 0.25)), 0.05, grain);
    vec3 near = hour(srgb(0.055, 0.09, 0.10), srgb(0.018, 0.045, 0.075), srgb(0.10, 0.17, 0.14));
    // Telegraph poles, and wires that dip and rise as the train goes by.
    float span = 1.7, tx = abs(fract((p.x + uRun * 0.85 + 0.5) / span) - 0.5) * span;
    float pole = min(box(vec2(tx, p.y + 0.3), vec2(0.006, 0.5)), min(box(vec2(tx, p.y - 0.165), vec2(0.052, 0.0045)), box(vec2(tx, p.y - 0.13), vec2(0.036, 0.0045))));
    pole = min(pole, min(box(vec2(tx - 0.046, p.y - 0.175), vec2(0.0035, 0.008)), box(vec2(tx - 0.031, p.y - 0.14), vec2(0.0035, 0.008))));
    float reach = 1.0 - tx / (span * 0.5), dip = 0.12 * (1.0 - reach * reach);
    float wire = min(abs(p.y - 0.183 + dip), abs(p.y - 0.148 + dip * 1.04));
    c = mix(c, near, max(smoothstep(0.004, -0.004, pole), 0.7 * smoothstep(0.0035, 0.001, wire)));
    // A hedge along the line, smeared by speed.
    float x4 = p.x + uRun * 1.35;
    float d4 = p.y - (-0.47 + 0.05 * n1(x4 * 2.0) + 0.02 * n1(x4 * 9.0));
    sheet(c, d4, near, 0.05, grain);

    // Tunnels: dark walls and lamps going by.
    float lamp = exp(-pow((fract(p.x * 0.32 + uRun * 0.75) - 0.5) * 9.0, 2.0)) * smoothstep(0.5, 0.0, abs(p.y - 0.16));
    vec3 tunnel = srgb(0.045, 0.04, 0.045) + srgb(1.0, 0.72, 0.38) * lamp * 0.9;
    c = mix(c, tunnel, uDark);
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
