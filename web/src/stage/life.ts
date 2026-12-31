import * as THREE from 'three';
import type { Layout, Room } from './room.ts';

/**
 * Small signs of life. Nothing here says anything about the game, it only keeps the carriage from looking like a
 * photograph. Everything depends on the clock alone, so it stands still for visitors who prefer less motion.
 */
export class Life {
  readonly group = new THREE.Group();
  private readonly shared = { uTime: { value: 0 }, uLamp: { value: new THREE.Color() }, uSky: { value: new THREE.Color() } };
  private readonly room: Room;

  constructor(room: Room, layout: Layout, lite: boolean) {
    this.room = room;
    this.group.add(this.dust(layout, lite ? 80 : 170), ...room.steamAt.map((at, i) => this.steam(at, i)));
  }

  /** Motes that drift through the air and only show where light falls on them. */
  private dust(layout: Layout, count: number): THREE.Points {
    const seed = new Float32Array(count * 4);
    let s = 7;
    for (let i = 0; i < seed.length; i++) seed[i] = (s = (s * 16807) % 2147483647) / 2147483647;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    const { lampAt } = this.room, { window: glass } = layout;
    const points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      uniforms: { ...this.shared, uLampAt: { value: lampAt }, uGlass: { value: new THREE.Vector3(glass.w, glass.h, glass.y) }, uTall: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float uTime, uTall; uniform vec3 uLampAt, uGlass, uLamp, uSky;
        varying vec3 vGlow;
        void main() {
          // Everybody drifts slowly and at their own pace, and comes back in on the other side.
          vec3 p = fract(seed.xyz + uTime * vec3(0.006 * (seed.w - 0.5), -0.004 - 0.004 * seed.w, 0.005 * (seed.x - 0.5)));
          vec3 at = vec3((p.x - 0.5) * 2.3, 0.8 + p.y * 1.1, -0.8 + p.z * 1.25);
          at.x += 0.03 * sin(uTime * (0.21 + 0.2 * seed.y) + seed.x * 40.0);
          at.y += 0.02 * sin(uTime * (0.27 + 0.2 * seed.z) + seed.y * 40.0);
          vec3 d = at - uLampAt;
          float lamp = 0.02 / (dot(d, d) + 0.02);
          // The window throws a wide beam into the room that sinks as it goes.
          float deep = at.z + 0.98;
          vec2 off = vec2(at.x / (uGlass.x * 0.5 + deep * 0.12), (at.y - uGlass.z + deep * 0.35) / (uGlass.y * 0.5));
          float beam = smoothstep(1.1, 0.5, max(abs(off.x), abs(off.y))) * exp(-deep * 1.1);
          // They turn as they fall, and flash when they catch the light.
          float turn = 0.45 + 0.55 * pow(max(0.0, 0.5 + 0.5 * sin(uTime * (0.5 + seed.w) + seed.z * 60.0)), 3.0);
          float edge = smoothstep(0.0, 0.08, p.y) * smoothstep(1.0, 0.92, p.y) * smoothstep(0.0, 0.08, p.x) * smoothstep(1.0, 0.92, p.x);
          vGlow = (uLamp * lamp * 3.4 + uSky * beam * 0.8) * turn * edge;
          vec4 seen = modelViewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * seen;
          gl_PointSize = uTall * (0.005 + 0.006 * seed.w) * projectionMatrix[1][1] / -seen.z;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vGlow;
        void main() { float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vGlow * smoothstep(1.0, 0.2, r), 1.0); }`,
    }));
    points.frustumCulled = false;
    points.renderOrder = 5;
    // Motes are as big as they would be in the room, whatever the screen.
    const view = new THREE.Vector4();
    points.onBeforeRender = (renderer) => { points.material.uniforms.uTall.value = renderer.getCurrentViewport(view).w / 2; };
    return points;
  }

  /** A thread of steam that rises, sways and comes apart. The pot has more of it than the cups. */
  private steam(at: THREE.Vector3, i: number): THREE.Mesh {
    const w = i ? 0.075 : 0.1, h = i ? 0.17 : 0.25;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { ...this.shared, uSeed: { value: i * 17.3 }, uThick: { value: i ? 0.5 : 0.62 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uTime, uSeed, uThick; uniform vec3 uLamp, uSky;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          // At the very edge the smoothing of the picture asks for points just outside.
          float y = clamp(vUv.y, 0.0, 1.0), t = uTime * 0.55 + uSeed;
          float bend = (noise(vec2(y * 2.2 - t, uSeed)) - 0.5) * 0.75 * y + (noise(vec2(y * 5.5 - t * 1.6, uSeed + 9.0)) - 0.5) * 0.28 * y;
          float x = (vUv.x - 0.5 - bend) / (0.07 + 0.3 * y);
          float wisp = exp(-x * x * 2.4) * (0.35 + 0.65 * noise(vec2(x * 1.6 + uSeed, y * 4.0 - t * 1.9)));
          // Two strands that wind around each other.
          wisp *= 0.55 + 0.45 * abs(sin(x * 2.2 + y * 7.0 - t * 1.3));
          float a = wisp * smoothstep(0.0, 0.1, y) * pow(1.0 - y, 1.3) * uThick * smoothstep(0.5, 0.36, abs(vUv.x - 0.5));
          gl_FragColor = vec4((uLamp * 0.42 + uSky * 0.22 + 0.05), a);
        }`,
    }));
    mesh.position.copy(at);
    mesh.renderOrder = 4;
    return mesh;
  }

  /** `lamp` and `sky` are the light that dust and steam show up in. */
  update(clock: number, lamp: THREE.Color, sky: THREE.Color): void {
    this.shared.uTime.value = clock;
    this.shared.uLamp.value.copy(lamp);
    this.shared.uSky.value.copy(sky);
    const { shade, chain } = this.room.hanging, jolt = rattle(clock);
    shade.rotation.set(Math.sin(clock * 2.3) * 0.006 + jolt * 0.02, 0, Math.sin(clock * 1.7 + 0.6) * 0.012 + Math.sin(clock * 0.43) * 0.01 + jolt * 0.045);
    // The chain is short, so it swings faster, and always a little behind the shade.
    chain.rotation.set(Math.sin(clock * 4.1) * 0.05, 0, Math.sin(clock * 5.3) * 0.07 + Math.sin(clock * 1.7 - 0.2) * 0.06 + rattle(clock - 0.12) * 0.4);
  }
}

/** When the wheels run over a set of points in this stretch of the line. */
const STRETCH = 13.7;
export const knock = (clock: number): number => { const n = Math.floor(clock / STRETCH); return (n + 0.25 + 0.5 * Math.abs(Math.sin(n * 91.7))) * STRETCH; };

/** Now and then the wheels run over a set of points: a knock that dies away. From -1 to 1, and mostly 0. */
export function rattle(clock: number): number {
  const at = clock - knock(clock);
  return at < 0 || clock <= 0 ? 0 : Math.exp(-at * 1.9) * Math.sin(at * 11);
}
