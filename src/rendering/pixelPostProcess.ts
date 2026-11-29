import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { ArtStyleId } from './artStyles';

const STYLE_INDEX_MAP: Record<ArtStyleId, number> = {
  gritty_35mm: 0,
  se7en_grunge: 1,
  street_graphic: 2,
};

/**
 * 3 фактурні «невилизані» кіно-шейдери:
 * 0 = 35мм Плівка Форсажу (Kodak Vision 500T: смарагдово-ціанові тіні × натрієве золото, анаморфна дисперсія лінзи, живе зерно 35мм!)
 * 1 = Похмурий Гранж Se7en / Dark Souls (Bleach-Bypass: приглушена насиченість, сріблясто-оливковий контраст, важке зерно й туманна віньєтка)
 * 2 = Брудний Стріт-Арт 3D (Sobel-акцент тріщин, швів і подряпин вугільною тушшю поверх реалістичних текстур + експресивний контраст)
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

      float lumaOf(vec3 c) {
        return dot(c, vec3(0.2126, 0.7152, 0.0722));
      }

      void main() {
        vec4 baseSample = texture2D(tDiffuse, vUv);
        vec3 rgb = baseSample.rgb;

        if (uStyleMode == 0) {
          // 1) ФЛАГМАН: 35мм Кіноплівка Форсажу (анаморфна лінза + мікрорізкість текстури асфальту/іржі + Kodak 500T + живе зерно!)
          float distEdge = abs(vUv.x - 0.5) * 2.0;
          float shift = distEdge * distEdge * 1.25 * uTexel.x;
          rgb.r = texture2D(tDiffuse, vUv + vec2(shift, 0.0)).r;
          rgb.b = texture2D(tDiffuse, vUv - vec2(shift, 0.0)).b;

          // Легке підкреслення мікрорельєфу тріщин асфальту й потертостей металу
          vec3 blur4 = 0.25 * (
            texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb +
            texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb +
            texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb +
            texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb
          );
          rgb = max(vec3(0.0), rgb + (rgb - blur4) * 0.28);

          float luma = lumaOf(rgb);
          vec3 shadowTint = vec3(0.75, 1.05, 1.06);
          vec3 highlightTint = vec3(1.10, 1.00, 0.86);
          rgb *= mix(shadowTint, highlightTint, smoothstep(0.04, 0.56, luma));

          // Плівковий S-контраст і тактильне зерно 35мм
          rgb = mix(rgb, rgb * rgb * (3.0 - 2.0 * min(vec3(1.0), rgb)), 0.24);
          float grain = (hash12(vUv * 1080.0 + fract(uTime) * 47.0) - 0.5) * 0.024;
          rgb = max(vec3(0.0), rgb + grain);

          float vig = smoothstep(1.06, 0.30, length((vUv - 0.5) * vec2(1.12, 1.24)));
          rgb *= mix(0.60, 1.04, vig);
        } else if (uStyleMode == 1) {
          // 2) Похмурий Гранж Se7en / Dark Souls (Bleach-Bypass — часткове срібне знебарвлення + важкі оливково-вугільні тіні!)
          vec3 blur4 = 0.25 * (
            texture2D(tDiffuse, vUv + vec2(uTexel.x, 0.0)).rgb +
            texture2D(tDiffuse, vUv - vec2(uTexel.x, 0.0)).rgb +
            texture2D(tDiffuse, vUv + vec2(0.0, uTexel.y)).rgb +
            texture2D(tDiffuse, vUv - vec2(0.0, uTexel.y)).rgb
          );
          rgb = max(vec3(0.0), rgb + (rgb - blur4) * 0.34);

          float luma = lumaOf(rgb);
          vec3 desat = mix(vec3(luma), rgb, 0.52);
          // Bleach-bypass silver overlay curve
          vec3 silver = vec3(smoothstep(0.03, 0.85, luma));
          rgb = mix(desat, desat * 0.65 + silver * 0.42, 0.38);
          rgb *= mix(vec3(0.86, 0.94, 0.88), vec3(1.08, 0.98, 0.84), smoothstep(0.08, 0.58, luma));

          float grain = (hash12(vUv * 960.0 + fract(uTime) * 39.0) - 0.5) * 0.034;
          rgb = max(vec3(0.0), rgb + grain);

          float vig = smoothstep(1.00, 0.28, length((vUv - 0.5) * vec2(1.16, 1.26)));
          rgb *= mix(0.52, 1.03, vig);
        } else {
          // 3) Брудний Стріт-Арт 3D (Sobel-виявлення швів, подряпин та тріщин асфальту вугільною тушшю + стріт-контраст!)
          float lTL = lumaOf(texture2D(tDiffuse, vUv + vec2(-uTexel.x, uTexel.y)).rgb);
          float lTR = lumaOf(texture2D(tDiffuse, vUv + vec2(uTexel.x, uTexel.y)).rgb);
          float lBL = lumaOf(texture2D(tDiffuse, vUv + vec2(-uTexel.x, -uTexel.y)).rgb);
          float lBR = lumaOf(texture2D(tDiffuse, vUv + vec2(uTexel.x, -uTexel.y)).rgb);
          float gx = (lTR + lBR) - (lTL + lBL);
          float gy = (lTL + lTR) - (lBL + lBR);
          float edge = smoothstep(0.05, 0.26, sqrt(gx * gx + gy * gy));

          float luma = lumaOf(rgb);
          float stepped = floor(luma * 9.0 + 0.45) / 9.0;
          rgb *= mix(1.0, stepped / max(0.02, luma), 0.28);
          rgb = mix(vec3(luma), rgb, 1.18);

          // Вугільні штрихи тріщин та швів металу
          rgb = mix(rgb, rgb * 0.22, edge * 0.58);

          float grain = (hash12(vUv * 840.0 + fract(uTime) * 29.0) - 0.5) * 0.022;
          rgb = max(vec3(0.0), rgb + grain);

          float vig = smoothstep(1.05, 0.32, length((vUv - 0.5) * vec2(1.12, 1.22)));
          rgb *= mix(0.62, 1.04, vig);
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
