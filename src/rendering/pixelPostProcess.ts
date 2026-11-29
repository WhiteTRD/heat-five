import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

export interface StyleGradeController {
  pass: ShaderPass;
  setStyle: (id: ArtStyleId) => void;
  setResolution: (w: number, h: number) => void;
  setTime: (t: number) => void;
  setBuffersAndOptics: (
    depthTex: THREE.DepthTexture | null,
    normalTex: THREE.Texture | null,
    near: number,
    far: number
  ) => void;
}

/**
 * Постпроцес діорами без піксельних «сходинок» на капотах (1:1 The Last Feather):
 * 1) Дворівневе м'яке контактне затінення SSAO (глибока тінь під колесами, бордюрами й карнизами).
 * 2) Делікатний антиаліасований контур ТІЛЬКИ на зовнішніх силуетах об'єктів (стрибок глибини > 0.35 м) —
 *    нуль пунктирних артефактів на плавних гранях авто, адже шви кузова намальовані на чистій 2K UV-текстурі!
 * 3) Зимова атмосферна димка вдалині (верхня частина вулиці м'яко тане в холодному повітрі як на фото!).
 */
export function createStyleGradePass(_initialStyle: ArtStyleId = 'painterly_gouache'): StyleGradeController {
  const shader = {
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null as THREE.Texture | null },
      tNormal: { value: null as THREE.Texture | null },
      uHasDepth: { value: 0.0 },
      uHasNormal: { value: 0.0 },
      uTexel: { value: new THREE.Vector2(1 / 1440, 1 / 820) },
      uCameraNear: { value: 3.5 },
      uCameraFar: { value: 210.0 },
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
      #include <packing>

      uniform sampler2D tDiffuse;
      uniform sampler2D tDepth;
      uniform sampler2D tNormal;
      uniform float uHasDepth;
      uniform float uHasNormal;
      uniform vec2 uTexel;
      uniform float uCameraNear;
      uniform float uCameraFar;
      uniform float uTime;
      varying vec2 vUv;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float readEyeDist(vec2 uv) {
        float d = texture2D(tDepth, clamp(uv, vec2(0.0005), vec2(0.9995))).x;
        float vz = perspectiveDepthToViewZ(d, uCameraNear, uCameraFar);
        return -vz;
      }

      vec3 readViewNormal(vec2 uv) {
        return unpackRGBToNormal(texture2D(tNormal, clamp(uv, vec2(0.0005), vec2(0.9995))).xyz);
      }

      void main() {
        vec4 baseSample = texture2D(tDiffuse, vUv);
        vec3 col = baseSample.rgb;

        if (uHasDepth > 0.5) {
          float centerDist = readEyeDist(vUv);

          if (centerDist < uCameraFar * 0.96) {
            // 1. ДВОРІВНЕВЕ М'ЯКЕ КОНТАКТНЕ ЗАТІНЕННЯ SSAO (глибокі кути під авто, біля бордюрів, гідрантів і стін!)
            float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            float aoTight = 0.0;
            float aoWide = 0.0;
            vec2 aspect = vec2(uTexel.y / max(0.0001, uTexel.x), 1.0);
            vec2 radTight = vec2(0.42 / max(6.0, centerDist)) * aspect;
            vec2 radWide  = vec2(1.25 / max(6.0, centerDist)) * aspect;

            for (int i = 0; i < 8; i++) {
              float fi = (float(i) + 0.5) / 8.0;
              float ang = float(i) * 2.3999632 + ign * 6.2831853;
              vec2 dir = vec2(cos(ang), sin(ang)) * sqrt(fi);

              float dzT = centerDist - readEyeDist(vUv + dir * radTight);
              aoTight += smoothstep(0.025, 0.18, dzT) * (1.0 - smoothstep(0.45, 1.15, dzT));

              float dzW = centerDist - readEyeDist(vUv + dir * radWide);
              aoWide += smoothstep(0.08, 0.48, dzW) * (1.0 - smoothstep(1.2, 2.8, dzW));
            }

            float ao = clamp(1.0 - (aoTight / 8.0) * 0.52 - (aoWide / 8.0) * 0.34, 0.44, 1.0);
            vec3 aoTint = mix(vec3(0.32, 0.48, 0.47), vec3(1.0), ao);
            col *= aoTint;

            // 2. ЧИСТИЙ ЗОВНІШНІЙ СИЛУЕТНИЙ КОНТУР (самокомпенсація нахилу площини з буфера глибини — 0 додаткових render-проходів!)
            vec2 h = uTexel * 0.65;
            float dTL = readEyeDist(vUv + vec2(-h.x,  h.y));
            float dBR = readEyeDist(vUv + vec2( h.x, -h.y));
            float dTR = readEyeDist(vUv + vec2( h.x,  h.y));
            float dBL = readEyeDist(vUv + vec2(-h.x, -h.y));

            // Друга похідна Лапласа глибини реагує ТІЛЬКИ на реальний край силуету, повністю ігноруючи рівний похилий асфальт і сніг!
            float lapDiag1 = abs((dTL + dBR) - 2.0 * centerDist);
            float lapDiag2 = abs((dTR + dBL) - 2.0 * centerDist);
            float silJump = max(lapDiag1, lapDiag2);
            float silEdge = smoothstep(0.32, 0.78, silJump) * (1.0 - smoothstep(85.0, 155.0, centerDist));
            vec3 inkLinear = vec3(0.006, 0.016, 0.020);
            col = mix(col, inkLinear, silEdge * 0.48);

            // 3. ЗИМОВА АТМОСФЕРНА ДИМКА ВДАЛИНІ (верхня частина проспекту м'яко тане в морозному повітрі 1:1 як на фото!)
            float mistFactor = smoothstep(50.0, 102.0, centerDist) * 0.34;
            // Лінійний еквівалент м'якого туманно-шавлієвого серпанку #8aaea2
            vec3 winterMistLinear = vec3(0.255, 0.425, 0.365);
            col = mix(col, winterMistLinear, mistFactor);
          }
        }

        // 4. ФІРМОВА КОЛЬОРОКОРЕКЦІЯ РЕФЕРЕНСУ: глибокі холодні петролеві тіні + м'ятний сніг + теплий вершковий седан!
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 deepTealShadow = vec3(0.86, 1.00, 0.99);
        vec3 warmCreamLight = vec3(1.03, 1.00, 0.94);
        col *= mix(deepTealShadow, warmCreamLight, smoothstep(0.05, 0.52, lum));

        // М'яка атмосферна віньєтка по кутах кадру (дає глибину й камерність як на постері The Last Feather!)
        vec2 centered = vUv - 0.5;
        float vig = smoothstep(0.14, 0.74, dot(centered, centered)) * 0.22;
        col = mix(col, col * vec3(0.66, 0.78, 0.77), vig);

        // Оксамитова матова точка чорного (~sRGB #0f1d21)
        vec3 matteToe = vec3(0.0042, 0.0118, 0.0150);
        col = matteToe + col * (vec3(1.0) - matteToe * 0.5);

        // Тонке живе кінозерно (прибирає стерильну «комп'ютерність» 3D-полігонів!)
        float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 59.0) - 0.5) * 0.0065;
        col = max(vec3(0.0), col + grain);

        gl_FragColor = vec4(col, baseSample.a);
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
    setBuffersAndOptics: (
      depthTex: THREE.DepthTexture | null,
      normalTex: THREE.Texture | null,
      near: number,
      far: number
    ) => {
      pass.uniforms.tDepth.value = depthTex;
      pass.uniforms.uHasDepth.value = depthTex ? 1.0 : 0.0;
      pass.uniforms.tNormal.value = normalTex;
      pass.uniforms.uHasNormal.value = normalTex ? 1.0 : 0.0;
      pass.uniforms.uCameraNear.value = near;
      pass.uniforms.uCameraFar.value = far;
    },
  };
}
