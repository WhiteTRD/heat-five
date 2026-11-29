import * as THREE from 'three';
import { WeatherPreset } from '../world/weatherPresets';

export interface RoadShaderUniforms {
  uTime: { value: number };
  uPuddleCoverage: { value: number };
  uWetness: { value: number };
  uIceMode: { value: number };
  uRainIntensity: { value: number };
  uDryColor: { value: THREE.Color };
  uWetColor: { value: THREE.Color };
  uCellPitch: { value: number };
  uRoadWidth: { value: number };
  uCarPos: { value: THREE.Vector2 };
  uCarFwd: { value: THREE.Vector2 };
}

/**
 * Піксельно-воксельний шейдер мокрого асфальту та калюж у стилі @fuzzwaa:
 * - Усі маски квантуються до світового текселя 25x25 см (floor(wp * 4.0) / 4.0)
 * - Калюжі мають чіткий східчастий піксельний край (step замість розмитого градієнта!)
 *   + проміжний вологий піксельний контур + розсип дрібних острівців води
 * - Піксельно-дизеровані бліки фар (біло-блакитні спереду) та стопів (рожево-червоні ззаду!)
 */
export function createWetAsphaltMaterial(
  initialWeather: WeatherPreset,
  cellPitch: number,
  roadWidth: number
): { material: THREE.MeshStandardMaterial; uniforms: RoadShaderUniforms } {
  const uniforms: RoadShaderUniforms = {
    uTime: { value: 0 },
    uPuddleCoverage: { value: initialWeather.puddleCoverage },
    uWetness: { value: initialWeather.wetness },
    uIceMode: { value: initialWeather.isIceMode ? 1.0 : 0.0 },
    uRainIntensity: { value: initialWeather.precipitation === 'rain' ? 1.0 : 0.0 },
    uDryColor: { value: new THREE.Color(...initialWeather.asphaltDryColor) },
    uWetColor: { value: new THREE.Color(...initialWeather.asphaltWetColor) },
    uCellPitch: { value: cellPitch },
    uRoadWidth: { value: roadWidth },
    uCarPos: { value: new THREE.Vector2(0, 8) },
    uCarFwd: { value: new THREE.Vector2(0, -1) },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.04,
    envMapIntensity: 0.20, // низьке фонове небо, щоб калюжі лишалися глибоко-темними поза променями фар і ліхтарів!
  });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPos;
        uniform float uTime;
        uniform float uPuddleCoverage;
        uniform float uWetness;
        uniform float uIceMode;
        uniform float uRainIntensity;
        uniform vec3 uDryColor;
        uniform vec3 uWetColor;
        uniform float uCellPitch;
        uniform float uRoadWidth;
        uniform vec2 uCarPos;
        uniform vec2 uCarFwd;

        float hfHash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float hfValueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hfHash12(i);
          float b = hfHash12(i + vec2(1.0, 0.0));
          float c = hfHash12(i + vec2(0.0, 1.0));
          float d = hfHash12(i + vec2(1.0, 1.0));
          return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
        }

        float hfFbmPuddle(vec2 qwp) {
          float v = 0.0;
          v += 0.50 * hfValueNoise(qwp * 0.11);
          v += 0.27 * hfValueNoise(qwp * 0.29 + vec2(17.3, -9.1));
          v += 0.14 * hfValueNoise(qwp * 0.72 + vec2(-5.7, 23.4));
          v += 0.09 * hfValueNoise(qwp * 1.65 + vec2(3.1, -14.2));
          return v;
        }

        // Матриця Баєра 2x2 на світових текселях для фірмового піксель-дизерингу бліків у воді!
        float hfWorldChecker(vec2 texel) {
          vec2 m = mod(texel, 2.0);
          return (m.x * 0.5 + m.y * 0.25);
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Світовий піксель 25x25 см!
        vec2 texelId = floor(vWorldPos.xz * 4.0);
        vec2 qwp = texelId / 4.0;

        float pNoise = hfFbmPuddle(qwp);
        float pThresh = 0.70 - uPuddleCoverage * 0.34;
        float puddle = uPuddleCoverage > 0.01 ? step(pThresh, pNoise) : 0.0;
        // Проміжна волога облямівка (2–4 пікселі навколо калюжі як у @fuzzwaa!)
        float dampRim = uPuddleCoverage > 0.01 ? step(pThresh - 0.042, pNoise) * (1.0 - puddle) : 0.0;

        // Піксельне зерно асфальту + легкі поздовжні сліди колії по смугах руху
        float speckle = (step(0.84, hfHash12(texelId)) * 0.055) - (step(0.86, hfHash12(texelId + 19.7)) * 0.045);
        vec2 gridRel = abs(mod(qwp + uCellPitch * 2.5, uCellPitch) - uCellPitch * 0.5);
        float inRoadZ = step(uCellPitch * 0.5 - uRoadWidth * 0.5, gridRel.x);
        float inRoadX = step(uCellPitch * 0.5 - uRoadWidth * 0.5, gridRel.y);

        // Ледь помітні світліші смуги накату коліс уздовж дороги як на скріншоті @fuzzwaa
        float distFromCenterX = abs(gridRel.x - uCellPitch * 0.5);
        float wheelTrackZ = exp(-pow((distFromCenterX - 2.6) / 1.4, 2.0)) * inRoadZ;
        float macroShade = hfValueNoise(qwp * 0.22) * 0.08 - 0.04;

        vec3 baseAsphalt = uDryColor + vec3(speckle + macroShade + wheelTrackZ * 0.032);
        baseAsphalt = mix(baseAsphalt, baseAsphalt * 0.85, uWetness * 0.45);

        // Вологий піксельний контур навколо калюжі
        baseAsphalt = mix(baseAsphalt, mix(baseAsphalt * 0.70, uWetColor * 1.35, 0.45), dampRim * (1.0 - uIceMode));

        // Глибина й піксельні світлові бліки всередині калюжі
        vec3 puddleCol = uWetColor;
        float checker = hfWorldChecker(texelId);

        // 1) Відблиск передніх фар гравця (холодно-блакитний з піксельним дизерингом по краю)
        vec2 toFrag = qwp - uCarPos;
        float fwdDist = dot(toFrag, uCarFwd);
        float sideDist = length(toFrag - uCarFwd * fwdDist);
        if (fwdDist > 0.4 && fwdDist < 20.0) {
          float coneW = 1.2 + fwdDist * 0.30;
          float rawSpec = (1.0 - smoothstep(coneW * 0.35, coneW, sideDist)) * (1.0 - fwdDist / 20.0);
          float pixelSpec = step(0.22 + checker * 0.35, rawSpec);
          puddleCol += vec3(0.32, 0.40, 0.58) * (rawSpec * 0.65 + pixelSpec * 0.45);
          baseAsphalt += vec3(0.10, 0.13, 0.20) * pixelSpec * 0.55;
        }

        // 2) Рожево-червоний відблиск стоп-сигналів позаду авто у мокрому асфальті та калюжі (фірмовий акцент @fuzzwaa!)
        if (fwdDist < -0.5 && fwdDist > -9.5) {
          float backDist = -fwdDist;
          float tailSpec = (1.0 - smoothstep(0.8, 4.8, sideDist)) * (1.0 - backDist / 9.5);
          float pixelTail = step(0.25 + checker * 0.38, tailSpec);
          puddleCol += vec3(0.55, 0.16, 0.30) * (tailSpec * 0.75 + pixelTail * 0.45);
          baseAsphalt += vec3(0.28, 0.08, 0.16) * tailSpec * 0.70;
        }

        // 3) Піксельні іскорки крапель дощу на воді
        if (uRainIntensity > 0.1 && uIceMode < 0.5 && puddle > 0.5) {
          vec2 dropCell = floor(qwp * 1.5);
          float seed = hfHash12(dropCell);
          float phase = fract(uTime * 1.6 + seed * 19.3);
          float isCenter = step(0.92, hfHash12(texelId + floor(uTime * 6.0)));
          puddleCol += vec3(0.18, 0.22, 0.32) * isCenter * (1.0 - phase) * uRainIntensity;
        }

        diffuseColor.rgb = mix(baseAsphalt, puddleCol, puddle);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        vec2 qwpR = floor(vWorldPos.xz * 4.0) / 4.0;
        float pNoiseR = hfFbmPuddle(qwpR);
        float puddleR = uPuddleCoverage > 0.01 ? step(0.70 - uPuddleCoverage * 0.34, pNoiseR) : 0.0;
        float baseR = mix(0.88, 0.62, uWetness);
        float targetPuddleR = mix(0.06, 0.03, uIceMode);
        roughnessFactor = mix(baseR, targetPuddleR, puddleR);
        `
      );
  };

  return { material, uniforms };
}

export function buildProceduralNightEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x202942);

  const skyGeo = new THREE.SphereGeometry(40, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    color: 0x2a3656,
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const glowColors = [0xffc878, 0x82baff, 0xff5c8a, 0xffe4ad, 0x6ce0ff];
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 10),
      new THREE.MeshBasicMaterial({
        color: glowColors[i % glowColors.length],
        side: THREE.DoubleSide,
      })
    );
    panel.position.set(Math.cos(angle) * 28, 3 + (i % 3) * 3, Math.sin(angle) * 28);
    panel.lookAt(0, 2, 0);
    envScene.add(panel);
  }

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  return rt.texture;
}
