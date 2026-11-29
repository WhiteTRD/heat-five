import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

const STYLE_INDEX_MAP: Record<ArtStyleId, number> = {
  ashen_diorama: 0,
  micro_voxel: 1,
  hd2d_noir: 2,
  satin_touge: 3,
};

/**
 * Фінальний художній пост-пас для 4 візуальних напрямків (працює у повній роздільності з 4x MSAA):
 * 0 = Ashen Nocturne (Dark Souls попелясто-бурштиновий спліт-тонінг + легке кінозерно + м'яка віньєтка)
 * 1 = Micro-Voxel Craft (чітка мікроконтрастність граней вокселів без мильного даунскейлу)
 * 2 = HD-2D Neo-Tokyo (ефект tilt-shift мініатюри зверху/знизу кадру в дусі Octopath Traveler + тепла віньєтка)
 * 3 = Satin Touge (чистий теплий тон сутінків із прохолодними тінями без зерна)
 */
export function createStyleGradePass(initialStyle: ArtStyleId): {
  pass: ShaderPass;
  setStyle: (style: ArtStyleId) => void;
  setResolution: (w: number, h: number) => void;
  setTime: (t: number) => void;
} {
  const shader = {
    uniforms: {
      tDiffuse: { value: null as THREE.Texture | null },
      uStyleMode: { value: STYLE_INDEX_MAP[initialStyle] },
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
      uniform int uStyleMode;
      uniform vec2 uTexel;
      uniform float uTime;
      varying vec2 vUv;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec4 baseSample = texture2D(tDiffuse, vUv);
        vec3 rgb = baseSample.rgb;

        if (uStyleMode == 2) {
          // HD-2D Піксель-Діорама: м'яка піксельна сітка 1.85px + Octopath tilt-shift боке та золотиста віньєтка!
          vec2 pxStep = uTexel * 1.85;
          vec2 qUv = (floor(vUv / pxStep) + 0.5) * pxStep;
          rgb = texture2D(tDiffuse, qUv).rgb;

          float edgeBand = smoothstep(0.27, 0.50, abs(vUv.y - 0.50));
          if (edgeBand > 0.01) {
            float r = edgeBand * 2.8;
            vec3 blur = rgb * 0.28;
            blur += texture2D(tDiffuse, qUv + vec2(-r, 0.0) * uTexel).rgb * 0.18;
            blur += texture2D(tDiffuse, qUv + vec2(r, 0.0) * uTexel).rgb * 0.18;
            blur += texture2D(tDiffuse, qUv + vec2(0.0, -r) * uTexel).rgb * 0.18;
            blur += texture2D(tDiffuse, qUv + vec2(0.0, r) * uTexel).rgb * 0.18;
            rgb = mix(rgb, blur, edgeBand * 0.78);
          }
          float vig = smoothstep(0.96, 0.30, length((vUv - 0.5) * vec2(1.12, 1.25)));
          rgb *= mix(0.68, 1.04, vig);
        } else if (uStyleMode == 0) {
          // Ashen Nocturne (Dark Souls): холодні попелясті тіні + золотисто-бурштинове тепло у світлі + делікатне зерно
          float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 coldAsh = vec3(0.90, 0.95, 1.06);
          vec3 warmEmber = vec3(1.06, 0.99, 0.90);
          rgb *= mix(coldAsh, warmEmber, smoothstep(0.08, 0.55, luma));

          float grain = (hash12(vUv * 920.0 + fract(uTime) * 37.0) - 0.5) * 0.014;
          rgb = max(vec3(0.0), rgb + grain);

          float vig = smoothstep(1.02, 0.34, length((vUv - 0.5) * vec2(1.14, 1.22)));
          rgb *= mix(0.68, 1.02, vig);
        } else if (uStyleMode == 1) {
          // Micro-Voxel Craft: легка мікрорізкість граней кубиків + чиста віньєтка
          vec3 nL = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb;
          vec3 nR = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb;
          vec3 nU = texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb;
          vec3 nD = texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb;
          vec3 sharpen = rgb * 4.0 - (nL + nR + nU + nD);
          rgb = max(vec3(0.0), rgb + sharpen * 0.10);

          float vig = smoothstep(1.05, 0.35, length((vUv - 0.5) * vec2(1.08, 1.16)));
          rgb *= mix(0.80, 1.01, vig);
        } else {
          // Satin Touge: теплий вечірній серпанок і чистий контраст
          float vig = smoothstep(1.08, 0.38, length((vUv - 0.5) * vec2(1.05, 1.12)));
          rgb *= mix(0.84, 1.01, vig);
        }

        gl_FragColor = vec4(rgb, baseSample.a);
      }
    `,
  };

  const pass = new ShaderPass(shader);

  return {
    pass,
    setStyle(style: ArtStyleId) {
      pass.uniforms.uStyleMode.value = STYLE_INDEX_MAP[style];
    },
    setResolution(w: number, h: number) {
      pass.uniforms.uTexel.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
    },
    setTime(t: number) {
      pass.uniforms.uTime.value = t;
    },
  };
}
