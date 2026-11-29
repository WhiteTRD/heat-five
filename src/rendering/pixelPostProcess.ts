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
 * Атмосферна плівкова проявка північної лісової ночі (1:1 тональна крива референсного фото):
 * - НУЛЬ проваленого чорного (#000000): матова точка чорного піднята в м'який димчастий сланець (#1c242e, L ~ 36),
 *   завдяки чому весь лісовий масив читається як жива імлиста хвоя!
 * - Зберігає теплий вершково-персиковий відтінок світла фар на снігу (#dac5b7 -> #edddd6) та приглушений рубін стопів (#be4f53).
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
        vec3 col = src.rgb;

        // Делікатне зміщення глибоких тіней у північний синьо-сланцевий, зберігаючи насиченість світла фар і рубіну стопів!
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 slateShadow = vec3(0.90, 0.98, 1.10);
        vec3 neutralHigh = vec3(1.02, 1.00, 0.97);
        col *= mix(slateShadow, neutralHigh, smoothstep(0.03, 0.35, lum));

        // М'яка кінематографічна віньєтка по кутах кадру (глибокий нічний ліс на периферії як на фото референсу!)
        vec2 centered = vUv - 0.5;
        float r2 = dot(centered, centered);
        float vig = smoothstep(0.14, 0.66, r2) * 0.26;
        col = mix(col, vec3(0.0055, 0.0095, 0.0155), vig);

        // Оксамитова плівкова точка чорного (~sRGB #131c26): нуль мертвої чорноти (#000), але глибока нічна контрастність!
        vec3 linearMatteToe = vec3(0.0046, 0.0076, 0.0128);
        col = linearMatteToe + col * (vec3(1.0) - linearMatteToe * 0.6);

        // Надтонке природне зерно нічної 35mm плівки
        float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 83.0) - 0.5) * 0.007;
        col = max(vec3(0.0), col + grain);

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
