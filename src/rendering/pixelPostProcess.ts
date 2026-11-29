import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

/**
 * Ілюстративний Kuwahara / Gouache пост-шейдер (Варіант 1):
 * 1) 4-секторний Kuwahara-фільтр перетворює 3D-градієнти на м'які плоскі мазки гуаші,
 *    зберігаючи чіткість усіх зовнішніх країв кузова, калюж і парканів!
 * 2) Делікатний темно-сланцевий графічний контур на перепадах тону (як у ручній ілюстрації).
 * 3) Тепла акварельно-паперова палітра без різкого цифрового шуму.
 */
export function createStyleGradePass(_initialStyle: ArtStyleId): {
  pass: ShaderPass;
  setStyle: (style: ArtStyleId) => void;
  setResolution: (w: number, h: number) => void;
  setTime: (t: number) => void;
} {
  const shader = {
    uniforms: {
      tDiffuse: { value: null as THREE.Texture | null },
      uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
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

      float luma(vec3 c) {
        return dot(c, vec3(0.299, 0.587, 0.114));
      }

      void main() {
        // Легкий 4-квадрантний Kuwahara-фільтр для ефекту м'якого мазка гуаші без розмиття контурів!
        vec3 c0 = texture2D(tDiffuse, vUv).rgb;

        vec3 cNW = texture2D(tDiffuse, vUv + vec2(-1.1,  1.1) * uTexel).rgb;
        vec3 cNE = texture2D(tDiffuse, vUv + vec2( 1.1,  1.1) * uTexel).rgb;
        vec3 cSW = texture2D(tDiffuse, vUv + vec2(-1.1, -1.1) * uTexel).rgb;
        vec3 cSE = texture2D(tDiffuse, vUv + vec2( 1.1, -1.1) * uTexel).rgb;

        vec3 cN  = texture2D(tDiffuse, vUv + vec2( 0.0,  1.2) * uTexel).rgb;
        vec3 cS  = texture2D(tDiffuse, vUv + vec2( 0.0, -1.2) * uTexel).rgb;
        vec3 cW  = texture2D(tDiffuse, vUv + vec2(-1.2,  0.0) * uTexel).rgb;
        vec3 cE  = texture2D(tDiffuse, vUv + vec2( 1.2,  0.0) * uTexel).rgb;

        // Оцінка локальної однорідності 4 секторів пензля
        vec3 m0 = (c0 + cNW + cN + cW) * 0.25;
        vec3 m1 = (c0 + cNE + cN + cE) * 0.25;
        vec3 m2 = (c0 + cSW + cS + cW) * 0.25;
        vec3 m3 = (c0 + cSE + cS + cE) * 0.25;

        float v0 = dot(cNW - m0, cNW - m0) + dot(cN - m0, cN - m0) + dot(cW - m0, cW - m0);
        float v1 = dot(cNE - m1, cNE - m1) + dot(cN - m1, cN - m1) + dot(cE - m1, cE - m1);
        float v2 = dot(cSW - m2, cSW - m2) + dot(cS - m2, cS - m2) + dot(cW - m2, cW - m2);
        float v3 = dot(cSE - m3, cSE - m3) + dot(cS - m3, cS - m3) + dot(cE - m3, cE - m3);

        vec3 bestMean = m0;
        float bestVar = v0;
        if (v1 < bestVar) { bestVar = v1; bestMean = m1; }
        if (v2 < bestVar) { bestVar = v2; bestMean = m2; }
        if (v3 < bestVar) { bestVar = v3; bestMean = m3; }

        vec3 rgb = mix(c0, bestMean, 0.65);

        // Тонкий ілюстративний олівцево-тушевий контур на гранях об'єктів
        float gx = (luma(cNE) + luma(cE) + luma(cSE)) - (luma(cNW) + luma(cW) + luma(cSW));
        float gy = (luma(cNW) + luma(cN) + luma(cNE)) - (luma(cSW) + luma(cS) + luma(cSE));
        float edge = smoothstep(0.14, 0.42, sqrt(gx * gx + gy * gy));
        vec3 inkSlate = vec3(0.14, 0.17, 0.25);
        rgb = mix(rgb, inkSlate, edge * 0.34);

        // Тепла гуашева гармонізація тонів (персикове світло + оксамитові синьо-сланцеві півтіні)
        float lum = luma(rgb);
        rgb *= mix(vec3(0.95, 0.98, 1.05), vec3(1.03, 1.00, 0.95), smoothstep(0.15, 0.72, lum));

        float vig = smoothstep(1.18, 0.38, length((vUv - 0.5) * vec2(1.05, 1.12)));
        rgb *= mix(0.86, 1.01, vig);

        gl_FragColor = vec4(max(vec3(0.0), rgb), 1.0);
      }
    `,
  };

  const pass = new ShaderPass(shader);

  return {
    pass,
    setStyle(_style: ArtStyleId) {
      // Єдиний затверджений ілюстративний гуаш-стиль
    },
    setResolution(w: number, h: number) {
      pass.uniforms.uTexel.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    },
    setTime(t: number) {
      pass.uniforms.uTime.value = t;
    },
  };
}
