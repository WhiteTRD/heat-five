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
 * Кристально чітка кінематографічна кольорокорекція нічного лісового кадру (БЕЗ розмиття Kuwahara!):
 * зберігає кожну сніжинку, грудку багнюки та гостру тінь у прорізаній колії під фарами,
 * додаючи холодну північну віньєтку по краях лісу та делікатне 35mm зерно кіноплівки.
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

        // Контрастна нічна кіноплівка: холодні північно-сині тіні лісу + тепле галогенове світло фар і рубінові стопи!
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 coldNightShadow = vec3(0.84, 0.93, 1.14);
        vec3 warmBeamHighlight = vec3(1.05, 1.00, 0.93);
        col *= mix(coldNightShadow, warmBeamHighlight, smoothstep(0.06, 0.58, lum));

        // М'яке кінематографічне затемнення до країв кадру (як на нічному аерознімку в лісі!)
        vec2 centered = vUv - 0.5;
        float r2 = dot(centered, centered);
        float vig = 1.0 - smoothstep(0.14, 0.62, r2) * 0.38;
        col *= vig;

        // Тонке живе зерно нічної оптики (1.5%)
        float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 97.0) - 0.5) * 0.018;
        col = clamp(col + grain, 0.0, 1.0);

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
