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
 * Фірмовий графічно-ілюстративний постпроцес діорами (1:1 The Last Feather):
 * 1) Надчіткий 1px чорнильний контур (Roberts Cross по апаратній глибині + нормалям фасок):
 *    обводить силуети машин, люк на даху, стійки вікон, ребра даху фургона FERTALE, карнизи будівель, гідранти й бордюри!
 * 2) М'яке контактне затінення SSAO у холодних евкаліптово-бірюзових тонах під авто, біля бордюрів та в коліях снігу.
 * 3) Точна денна зимова кольорокорекція: м'ятно-шавлієвий сніг (#9fc4b2), евкаліптові тіні (#7a9e94) та теплий кремовий седан (#faf3bf) без чорних провалів!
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
      uCameraFar: { value: 195.0 },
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
            // 1. М'ЯКЕ АПАРАТНЕ КОНТАКТНЕ ЗАТІНЕННЯ SSAO (евкаліптово-сланцева глибина під днищем авто, бордюрами й гідрантами!)
            float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            float aoAcc = 0.0;
            vec2 radUv = vec2(0.62 / max(6.0, centerDist)) * vec2(uTexel.y / max(0.0001, uTexel.x), 1.0);

            for (int i = 0; i < 8; i++) {
              float fi = (float(i) + 0.5) / 8.0;
              float ang = float(i) * 2.3999632 + ign * 6.2831853;
              vec2 off = vec2(cos(ang), sin(ang)) * radUv * sqrt(fi);
              float sDist = readEyeDist(vUv + off);
              float dz = centerDist - sDist;
              float inCrevice = smoothstep(0.035, 0.24, dz) * (1.0 - smoothstep(0.65, 1.55, dz));
              aoAcc += inCrevice;
            }

            float ao = clamp(1.0 - (aoAcc / 8.0) * 0.62, 0.58, 1.0);
            vec3 aoTint = mix(vec3(0.46, 0.61, 0.59), vec3(1.0), ao);
            col *= aoTint;

            // 2. ТОНКИЙ 1PX ЧОРНИЛЬНИЙ КОНТУР АРХІТЕКТУРНОЇ ІЛЮСТРАЦІЇ (Roberts Cross 4-tap = без товстого розмиття!)
            vec2 h = uTexel * 0.68;
            float dTL = readEyeDist(vUv + vec2(-h.x,  h.y));
            float dBR = readEyeDist(vUv + vec2( h.x, -h.y));
            float dTR = readEyeDist(vUv + vec2( h.x,  h.y));
            float dBL = readEyeDist(vUv + vec2(-h.x, -h.y));

            vec3 nCenter = vec3(0.0, 0.0, 1.0);
            float normEdge = 0.0;
            if (uHasNormal > 0.5) {
              nCenter = readViewNormal(vUv);
              vec3 nTL = readViewNormal(vUv + vec2(-h.x,  h.y));
              vec3 nBR = readViewNormal(vUv + vec2( h.x, -h.y));
              vec3 nTR = readViewNormal(vUv + vec2( h.x,  h.y));
              vec3 nBL = readViewNormal(vUv + vec2(-h.x, -h.y));
              float nDiff = length(nTL - nBR) + length(nTR - nBL);
              normEdge = smoothstep(0.42, 0.92, nDiff);
            }

            // Компенсація кута нахилу площини, щоб рівний асфальт і сніг ніколи не давали хибних ліній!
            float grazingScale = clamp(abs(nCenter.z), 0.22, 1.0);
            float depthDiff = (abs(dTL - dBR) + abs(dTR - dBL)) * grazingScale / max(1.0, centerDist);
            float depthEdge = smoothstep(0.011, 0.026, depthDiff);

            float distFade = 1.0 - smoothstep(75.0, 145.0, centerDist);
            float inkMask = max(depthEdge, normEdge * 0.72) * distFade;

            // Темне петролево-чорнильне перо (~sRGB #142529), яке делікатно обводить силуети та грані!
            vec3 inkLinear = vec3(0.0068, 0.0185, 0.0225);
            col = mix(col, inkLinear, inkMask * 0.76);
          }
        }

        // 3. КОЛЬОРОКОРЕКЦІЯ РЕФЕРЕНСУ: холодна м'ятно-евкаліптова тінь + теплий вершковий глянець кремового авто!
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 coolMintShadow = vec3(0.90, 1.02, 0.98);
        vec3 warmCreamLight = vec3(1.02, 1.00, 0.95);
        col *= mix(coolMintShadow, warmCreamLight, smoothstep(0.08, 0.58, lum));

        // Дуже легка оптична віньєтка телефото-лінзи
        vec2 centered = vUv - 0.5;
        float vig = smoothstep(0.18, 0.78, dot(centered, centered)) * 0.12;
        col = mix(col, col * vec3(0.76, 0.84, 0.83), vig);

        // Оксамитова матова точка чорного (~sRGB #132226) — жодного випаленого #000000!
        vec3 matteToe = vec3(0.0060, 0.0155, 0.0190);
        col = matteToe + col * (vec3(1.0) - matteToe * 0.5);

        // Надтонке паперове зерно ілюстрації
        float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 59.0) - 0.5) * 0.004;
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
