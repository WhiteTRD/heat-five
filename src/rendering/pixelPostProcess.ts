import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

export interface StyleGradeController {
  pass: ShaderPass;
  setStyle: (id: ArtStyleId) => void;
  setResolution: (w: number, h: number) => void;
  setTime: (t: number) => void;
  setDepthAndOptics: (
    depthTex: THREE.DepthTexture | null,
    near: number,
    far: number,
    focusDist: number,
    dofStrength: number
  ) => void;
}

/**
 * Кінематографічний оптичний стек аерозйомки (WebGL2 Hardware Depth GTAO + Golden-Angle Bokeh DoF + Nordic Film Grade):
 * 1) Реконструйоване з апаратного буфера глибини контактне затінення (GTAO) у глибині хвої, коліях снігу та під днищем авто
 *    (враховує точну alphaTest маску голок і зміщений 15-см рельєф у 0 додаткових draw-викликів!).
 * 2) Фізичне оптичне розмиття глибини різкості дрона (16-tap Vogel Disk Bokeh DoF, автофокус на авто):
 *    ближні верхівки ялин біля лінзи дрона та далекий обрій м'яко розмиваються в кіно-боке f/2.0 1:1 як на референсному фото!
 * 3) НУЛЬ чорних провалів (#000): оксамитова точка чорного #131c26 + проявка північного сланцю та теплого галогену.
 */
export function createStyleGradePass(_initialStyle: ArtStyleId = 'painterly_gouache'): StyleGradeController {
  const shader = {
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null as THREE.Texture | null },
      uHasDepth: { value: 0.0 },
      uTexel: { value: new THREE.Vector2(1 / 1440, 1 / 820) },
      uCameraNear: { value: 0.6 },
      uCameraFar: { value: 380.0 },
      uFocusDist: { value: 35.5 },
      uDofStrength: { value: 1.0 },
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
      uniform float uHasDepth;
      uniform vec2 uTexel;
      uniform float uCameraNear;
      uniform float uCameraFar;
      uniform float uFocusDist;
      uniform float uDofStrength;
      uniform float uTime;
      varying vec2 vUv;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float readEyeDist(vec2 uv) {
        float d = texture2D(tDepth, clamp(uv, vec2(0.001), vec2(0.999))).x;
        float vz = perspectiveDepthToViewZ(d, uCameraNear, uCameraFar);
        return -vz;
      }

      // Позитивний CoC = дальній план, негативний CoC = передній план (ближні верхівки смерек біля лінзи дрона!)
      float computeSignedCoC(float dist) {
        float diff = dist - uFocusDist;
        if (diff < 0.0) {
          return -smoothstep(5.5, 20.0, -diff);
        } else {
          return smoothstep(13.0, 56.0, diff) * 0.78;
        }
      }

      void main() {
        vec4 baseSample = texture2D(tDiffuse, vUv);
        vec3 col = baseSample.rgb;

        if (uHasDepth > 0.5) {
          float centerDist = readEyeDist(vUv);

          // 1. АПАРАТНЕ GTAO КОНТАКТНЕ ЗАТІНЕННЯ (між ярусами хвої, у коліях снігу та під колесами авто!)
          if (centerDist < uCameraFar * 0.92) {
            float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            float aoAcc = 0.0;
            // Екранний радіус відповідає ~0.75 м у світовому просторі
            vec2 radUv = vec2(0.82 / max(6.0, centerDist)) * vec2(uTexel.y / max(0.0001, uTexel.x), 1.0);

            for (int i = 0; i < 8; i++) {
              float fi = (float(i) + 0.5) / 8.0;
              float ang = (float(i) * 2.3999632 + ign * 6.2831853);
              vec2 off = vec2(cos(ang), sin(ang)) * radUv * sqrt(fi);
              float sDist = readEyeDist(vUv + off);
              float dz = centerDist - sDist;
              // Затінюємо лише реальні локальні заглиблення (0.04..1.45 м), повністю ігноруючи далекі перепади силуетів!
              float inCrevice = smoothstep(0.03, 0.22, dz) * (1.0 - smoothstep(0.65, 1.65, dz));
              aoAcc += inCrevice;
            }
            float ao = clamp(1.0 - (aoAcc / 8.0) * 0.72, 0.48, 1.0);
            float lumPre = dot(col, vec3(0.299, 0.587, 0.114));
            // Зберігаємо чистоту яскравих джерел світла фар і стопів, заглиблюючи тіні лісу в холодний індиго!
            float aoMask = 1.0 - smoothstep(0.45, 1.6, lumPre) * 0.75;
            vec3 aoTint = mix(vec3(0.42, 0.50, 0.64), vec3(1.0), ao);
            col *= mix(vec3(1.0), aoTint, aoMask);
          }

          // 2. ОПТИЧНИЙ ОБ'ЄКТИВ ДРОНА (16-tap Golden-Angle Vogel Disk Bokeh Depth of Field!)
          if (uDofStrength > 0.02) {
            float centerCoC = computeSignedCoC(centerDist);
            float absCenterCoC = abs(centerCoC);
            // Навіть якщо центр у фокусі, перевіряємо м'який ореол нависаючих передніх крон дерев
            float maxBlurPx = 7.2 * uDofStrength;
            vec2 aspectFix = vec2(uTexel.x, uTexel.y);
            float jitter = hash12(gl_FragCoord.xy) * 6.2831853;

            vec3 dofSum = col * 1.25;
            float wSum = 1.25;

            for (int k = 0; k < 16; k++) {
              float rNorm = sqrt((float(k) + 0.5) / 16.0);
              float theta = float(k) * 2.3999632 + jitter;
              // Радіус пошуку враховує як власний CoC пікселя, так і переднє розмиття нависаючих верхівок ялин
              float searchPx = max(absCenterCoC, 0.55) * maxBlurPx * rNorm;
              vec2 sUv = vUv + vec2(cos(theta), sin(theta)) * searchPx * aspectFix;

              float sDist = readEyeDist(sUv);
              float sCoC = computeSignedCoC(sDist);
              float absSCoC = abs(sCoC);

              // Піксель переднього плану (sCoC < -0.05) може м'яко розмиватися поверх заднього фону (як верхівки ялин на фото!),
              // а піксель у фокусі (absSCoC ~ 0) НЕ розтікається на розмитий фон!
              float fgOverlap = sCoC < -0.04 ? smoothstep(0.0, searchPx * 0.9 + 0.6, absSCoC * maxBlurPx) : 0.0;
              float bgMatch = centerCoC > 0.02 ? smoothstep(0.02, 0.25, absSCoC) * smoothstep(-2.5, 1.5, sDist - centerDist) : 0.0;
              float sampleWeight = max(fgOverlap, max(bgMatch, smoothstep(0.08, 0.35, absCenterCoC) * smoothstep(0.05, 0.30, absSCoC)));

              if (sampleWeight > 0.005) {
                vec3 sCol = texture2D(tDiffuse, clamp(sUv, vec2(0.001), vec2(0.999))).rgb;
                // Легке підсилення теплих боке-вогників у розфокусі
                float bokehBoost = 1.0 + clamp(dot(sCol, vec3(0.3, 0.5, 0.2)) - 0.8, 0.0, 1.4) * 0.35;
                float w = sampleWeight * bokehBoost;
                dofSum += sCol * w;
                wSum += w;
              }
            }
            col = dofSum / wSum;
          }
        }

        // 3. КІНО-ПРОЯВКА ПАЛІТРИ ПІВНІЧНОЇ НОЧІ (димчастий сланець у тінях + вершкове тепло фар і рубін стопів!)
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 slateShadow = vec3(0.88, 0.97, 1.12);
        vec3 warmHigh = vec3(1.03, 0.99, 0.95);
        col *= mix(slateShadow, warmHigh, smoothstep(0.025, 0.38, lum));

        // М'яка оптична віньєтка ширококутного об'єктива дрона
        vec2 centered = vUv - 0.5;
        float r2 = dot(centered, centered);
        float vig = smoothstep(0.12, 0.68, r2) * 0.30;
        col = mix(col, vec3(0.0045, 0.0080, 0.0135), vig);

        // Оксамитова плівкова точка чорного (~sRGB #131c26): 0% проваленого чорного (#000), 100% живий нічний об'єм!
        vec3 linearMatteToe = vec3(0.0044, 0.0074, 0.0126);
        col = linearMatteToe + col * (vec3(1.0) - linearMatteToe * 0.6);

        // Делікатне зерно 35mm плівки Kodak Vision3 500T
        float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 83.0) - 0.5) * 0.0075;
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
    setDepthAndOptics: (
      depthTex: THREE.DepthTexture | null,
      near: number,
      far: number,
      focusDist: number,
      dofStrength: number
    ) => {
      pass.uniforms.tDepth.value = depthTex;
      pass.uniforms.uHasDepth.value = depthTex ? 1.0 : 0.0;
      pass.uniforms.uCameraNear.value = near;
      pass.uniforms.uCameraFar.value = far;
      pass.uniforms.uFocusDist.value = focusDist;
      pass.uniforms.uDofStrength.value = dofStrength;
    },
  };
}
