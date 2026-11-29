import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

const STYLE_INDEX_MAP: Record<ArtStyleId, number> = {
  tokyo_2003: 0,
  ashen_diorama: 1,
  micro_voxel: 2,
  anime_cel: 3,
};

/**
 * Кінематографічний колір-грейдинг для 4 напрямків:
 * 0 = Underground '03 (35mm Kodak Vision: смарагдово-бірюзові тіні + натрієве золото у світлі + анаморфна дисперсія по краях + плівкове зерно!)
 * 1 = Ashen Nocturne (Dark Souls попелясто-бурштиновий нуар)
 * 2 = Micro-Voxel Craft (чітка мікрорізкість вокселів)
 * 3 = Shuto Manga (насичений контраст японського аніме 90-х)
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

        if (uStyleMode == 0) {
          // 1) Справжня 35мм анаморфна оптика старого Форсажу (легка хроматична дисперсія до країв кадру!)
          float distEdge = abs(vUv.x - 0.5) * 2.0;
          float shift = distEdge * distEdge * 1.15 * uTexel.x;
          rgb.r = texture2D(tDiffuse, vUv + vec2(shift, 0.0)).r;
          rgb.b = texture2D(tDiffuse, vUv - vec2(shift, 0.0)).b;

          // 2) Фірмова палітра Kodak Vision 500T (глибокі смарагдово-ціанові тіні × гаряче золото натрієвих ламп!)
          float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 shadowTint = vec3(0.76, 1.04, 1.06);
          vec3 highlightTint = vec3(1.09, 1.00, 0.88);
          rgb *= mix(shadowTint, highlightTint, smoothstep(0.04, 0.58, luma));

          // М'який кінематографічний S-контраст плівки
          rgb = mix(rgb, rgb * rgb * (3.0 - 2.0 * min(vec3(1.0), rgb)), 0.22);

          // Делікатне зерно 35мм кіноплівки
          float grain = (hash12(vUv * 1024.0 + fract(uTime) * 43.0) - 0.5) * 0.018;
          rgb = max(vec3(0.0), rgb + grain);

          float vig = smoothstep(1.06, 0.32, length((vUv - 0.5) * vec2(1.10, 1.24)));
          rgb *= mix(0.64, 1.03, vig);
        } else if (uStyleMode == 1) {
          // Ashen Nocturne (Dark Souls): холодні попелясті тіні + теплі бурштинові вогнища
          float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
          rgb *= mix(vec3(0.88, 0.94, 1.06), vec3(1.06, 0.98, 0.88), smoothstep(0.06, 0.55, luma));
          float grain = (hash12(vUv * 920.0 + fract(uTime) * 37.0) - 0.5) * 0.014;
          rgb = max(vec3(0.0), rgb + grain);
          float vig = smoothstep(1.02, 0.34, length((vUv - 0.5) * vec2(1.14, 1.22)));
          rgb *= mix(0.66, 1.02, vig);
        } else if (uStyleMode == 2) {
          // Дорослий 3D Мікро-Воксель
          vec3 nL = texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb;
          vec3 nR = texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb;
          vec3 nU = texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb;
          vec3 nD = texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb;
          vec3 sharpen = rgb * 4.0 - (nL + nR + nU + nD);
          rgb = max(vec3(0.0), rgb + sharpen * 0.09);
          float vig = smoothstep(1.05, 0.35, length((vUv - 0.5) * vec2(1.08, 1.16)));
          rgb *= mix(0.76, 1.02, vig);
        } else {
          // Shuto Manga / Initial D Anime: ступінчасте підсилення насиченості й контрасту
          float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
          rgb = mix(vec3(luma), rgb, 1.22);
          float vig = smoothstep(1.06, 0.36, length((vUv - 0.5) * vec2(1.08, 1.18)));
          rgb *= mix(0.74, 1.03, vig);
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
