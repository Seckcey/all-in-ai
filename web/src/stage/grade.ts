import { Effect } from 'postprocessing';
import { Uniform, Vector3 } from 'three';

/**
 * Exposure, tone curve and colour of the finished picture. Bright warm colours roll off towards
 * cream the way film does, instead of turning pink, and shadows lean towards the green of the walls.
 */
export class GradeEffect extends Effect {
  constructor({ exposure = 1, balance = [0.97, 1, 1.07] as [number, number, number] } = {}) {
    super('GradeEffect', /* glsl */ `
      uniform float exposure;
      uniform vec3 balance;
      const float KNEE = 0.52;
      vec3 roll(vec3 x) { return mix(x, KNEE + (1.0 - KNEE) * (1.0 - exp(-(x - KNEE) / (1.0 - KNEE))), step(KNEE, x)); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = max(inputColor.rgb, 0.0) * exposure * balance;
        float peak = max(c.r, max(c.g, c.b));
        vec3 held = c * (roll(vec3(peak)).x / max(peak, 1e-4));
        c = mix(held, roll(c), 0.72);
        float light = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // A little contrast around the middle, worked on brightness so colours stay put.
        float curved = light * light * (3.0 - 2.0 * light);
        c *= mix(1.0, curved / max(light, 1e-4), 0.16);
        c += vec3(-0.0016, 0.0022, 0.0028) * (1.0 - smoothstep(0.0, 0.16, light));
        // Nothing in a lamplit carriage is whiter than cream.
        c *= mix(vec3(1.0), vec3(1.0, 0.965, 0.885), smoothstep(0.55, 1.0, light));
        outputColor = vec4(max(c, 0.0), inputColor.a);
      }`, {
      uniforms: new Map<string, Uniform>([['exposure', new Uniform(exposure)], ['balance', new Uniform(new Vector3(...balance))]]),
    });
  }
}
