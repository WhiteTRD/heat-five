import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

export interface StyleGradeController {
  pass: ShaderPass;
  setStyle: (id: ArtStyleId) => void;
  setResolution: (w: number, h: number) => void;
  setTime: (t: number) => void;
}

/**
 * Справжній багатоточковий гуашевий Kuwahara-фільтр (радіус 3.2 текселя + делікатна фактура холодного паперу
 * + тепло-холодний Split-Tone кіноплівки старого Форсажу без брудного Sobel-шуму!).
 */
export function createStyleGradePass(_initialStyle: ArtStyleId = 'painterly_gouache'): StyleGradeController {
  const shader = {
    uniforms: {
      tDiffuse: { value: null },
      uTexel: { value: new THREE.Vector2(1 / 1440, 1 / 820) },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform vec2 uTexel;
      uniform float uTime;
      varying vec2 vUv;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        vec3 base = src.rgb;

        // 4-квадрантний Kuwahara з відчутним художнім радіусом 2.8px (зберігає чіткі межі силуетів і пом'якшує площини в мазки!)
        vec2 step1 = uTexel * 1.4;
        vec2 step2 = uTexel * 2.8;

        vec3 m0 = vec3(0.0); vec3 s0 = vec3(0.0);
        vec3 m1 = vec3(0.0); vec3 s1 = vec3(0.0);
        vec3 m2 = vec3(0.0); vec3 s2 = vec3(0.0);
        vec3 m3 = vec3(0.0); vec3 s3 = vec3(0.0);

        vec3 c;
        // Q0 (-,-)
        c = base; m0 += c; s0 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(-step1.x, -step1.y)).rgb; m0 += c; s0 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(-step2.x, -step1.y)).rgb; m0 += c; s0 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(-step1.x, -step2.y)).rgb; m0 += c; s0 += c * c;

        // Q1 (+,-)
        c = base; m1 += c; s1 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(step1.x, -step1.y)).rgb; m1 += c; s1 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(step2.x, -step1.y)).rgb; m1 += c; s1 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(step1.x, -step2.y)).rgb; m1 += c; s1 += c * c;

        // Q2 (-,+)
        c = base; m2 += c; s2 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(-step1.x, step1.y)).rgb; m2 += c; s2 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(-step2.x, step1.y)).rgb; m2 += c; s2 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(-step1.x, step2.y)).rgb; m2 += c; s2 += c * c;

        // Q3 (+,+)
        c = base; m3 += c; s3 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(step1.x, step1.y)).rgb; m3 += c; s3 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(step2.x, step1.y)).rgb; m3 += c; s3 += c * c;
        c = texture2D(tDiffuse, vUv + vec2(step1.x, step2.y)).rgb; m3 += c; s3 += c * c;

        m0 *= 0.25; s0 = abs(s0 * 0.25 - m0 * m0);
        m1 *= 0.25; s1 = abs(s1 * 0.25 - m1 * m1);
        m2 *= 0.25; s2 = abs(s2 * 0.25 - m2 * m2);
        m3 *= 0.25; s3 = abs(s3 * 0.25 - m3 * m3);

        float v0 = s0.r + s0.g + s0.b;
        float v1 = s1.r + s1.g + s1.b;
        float v2 = s2.r + s2.g + s2.b;
        float v3 = s3.r + s3.g + s3.b;

        vec3 bestMean = m0;
        float bestVar = v0;
        if (v1 < bestVar) { bestVar = v1; bestMean = m1; }
        if (v2 < bestVar) { bestVar = v2; bestMean = m2; }
        if (v3 < bestVar) { bestVar = v3; bestMean = m3; }

        vec3 col = mix(base, bestMean, 0.56);

        // Кінематографічний Split-Tone раннього Форсажу: глибокі індиго-тіні + золотисто-персикові світла!
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 shadowTint = vec3(0.88, 0.93, 1.09);
        vec3 highlightTint = vec3(1.06, 1.00, 0.91);
        col *= mix(shadowTint, highlightTint, smoothstep(0.18, 0.72, lum));

        // Ледь відчутна жива зернистість акварельного паперу (1.4% — прибирає «цифрову стерильність»!)
        float paper = (hash12(gl_FragCoord.xy * 0.65) - 0.5) * 0.016;
        col = clamp(col + paper, 0.0, 1.0);

        gl_FragColor = vec4(col, src.a);
      }
    `,
  };

  const pass = new ShaderPass(shader);
  return {
    pass,
    setStyle: (_id: ArtStyleId) => {},
    setResolution: (w: number, h: number) => {
      pass.uniforms.uTexel.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    },
    setTime: (t: number) => {
      pass.uniforms.uTime.value = t;
    },
  };
}
