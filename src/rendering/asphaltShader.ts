import * as THREE from 'three';
import { fbmPuddleNoise, hash12, valueNoise2D } from '../core/rng';
import { WeatherPreset } from '../world/weatherPresets';

export interface RoadShaderUniforms {
  uTime: { value: number };
  uPuddleCoverage: { value: number };
  uWetness: { value: number };
  uIceMode: { value: number };
  uRainIntensity: { value: number };
  uDryColor: { value: THREE.Color };
  uWetColor: { value: THREE.Color };
  uCarPos: { value: THREE.Vector2 };
  uCarFwd: { value: THREE.Vector2 };
  uNeonColor: { value: THREE.Color };
  uNeonStrength: { value: number };
  uRoadDataTex: { value: THREE.DataTexture };
  uWorldSpan: { value: number };
}

/**
 * Запікає всі важкі процедурні шуми (FBM калюж, піксельне зерно, колію та Баєр-сітку)
 * ОДИН РАЗ на старті у компактну NearestFilter DataTexture (25 см/піксель).
 * У фрагментному шейдері 32 виклики хешу замінюються ОДНІЄЮ вибіркою texture2D!
 */
function buildBakedRoadDataTexture(
  worldSpan: number,
  cellPitch: number,
  roadWidth: number
): THREE.DataTexture {
  const texelsPerMeter = 4; // 25x25 см світовий піксель як у @fuzzwaa
  const size = Math.round(worldSpan * texelsPerMeter);
  const data = new Uint8Array(size * size * 4);
  const halfSpan = worldSpan * 0.5;

  let ptr = 0;
  for (let iy = 0; iy < size; iy++) {
    const wz = -halfSpan + (iy + 0.5) / texelsPerMeter;
    const texelY = Math.floor(wz * 4.0);
    const qz = texelY / 4.0;
    const gridRelZ = Math.abs((((qz + cellPitch * 2.5) % cellPitch + cellPitch) % cellPitch) - cellPitch * 0.5);
    const inRoadX = gridRelZ >= cellPitch * 0.5 - roadWidth * 0.5 ? 1 : 0;

    for (let ix = 0; ix < size; ix++) {
      const wx = -halfSpan + (ix + 0.5) / texelsPerMeter;
      const texelX = Math.floor(wx * 4.0);
      const qx = texelX / 4.0;

      // Канал R: точний FBM калюж (ідентичний CPU фізиці коліс!)
      const pNoise = fbmPuddleNoise(qx, qz);

      // Канал G: піксельне зерно асфальту (-0.05 .. +0.06 -> упаковано у 0..255 навколо 128)
      const sp1 = hash12(texelX, texelY) >= 0.84 ? 0.055 : 0.0;
      const sp2 = hash12(texelX + 19.7, texelY + 19.7) >= 0.86 ? 0.045 : 0.0;
      const speckle = sp1 - sp2;

      // Канал B: макро-варіація + смуги накату коліс
      const gridRelX = Math.abs((((qx + cellPitch * 2.5) % cellPitch + cellPitch) % cellPitch) - cellPitch * 0.5);
      const inRoadZ = gridRelX >= cellPitch * 0.5 - roadWidth * 0.5 ? 1 : 0;
      const distFromCenterX = Math.abs(gridRelX - cellPitch * 0.5);
      const wheelTrack =
        Math.exp(-Math.pow((distFromCenterX - 2.6) / 1.4, 2.0)) * (inRoadZ || inRoadX ? 1 : 0) * 0.032;
      const macro = valueNoise2D(qx * 0.22, qz * 0.22) * 0.08 - 0.04;
      const shadeDelta = speckle + macro + wheelTrack; // ~ -0.09 .. +0.12

      // Канал A: 2x2 світова шахівниця для піксельних бліків фар у калюжі
      const mx = ((texelX % 2) + 2) % 2;
      const my = ((texelY % 2) + 2) % 2;
      const checker = mx * 0.5 + my * 0.25;

      data[ptr++] = Math.max(0, Math.min(255, Math.round(pNoise * 255)));
      data[ptr++] = Math.max(0, Math.min(255, Math.round((shadeDelta + 0.15) * (255 / 0.30))));
      data[ptr++] = Math.max(0, Math.min(255, Math.round(hash12(texelX * 0.7, texelY * 0.7) * 255)));
      data[ptr++] = Math.round(checker * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function createWetAsphaltMaterial(
  initialWeather: WeatherPreset,
  cellPitch: number,
  roadWidth: number,
  worldSpan: number
): { material: THREE.MeshStandardMaterial; uniforms: RoadShaderUniforms } {
  const roadDataTex = buildBakedRoadDataTexture(worldSpan, cellPitch, roadWidth);

  const uniforms: RoadShaderUniforms = {
    uTime: { value: 0 },
    uPuddleCoverage: { value: initialWeather.puddleCoverage },
    uWetness: { value: initialWeather.wetness },
    uIceMode: { value: initialWeather.isIceMode ? 1.0 : 0.0 },
    uRainIntensity: { value: initialWeather.precipitation === 'rain' ? 1.0 : 0.0 },
    uDryColor: { value: new THREE.Color(...initialWeather.asphaltDryColor) },
    uWetColor: { value: new THREE.Color(...initialWeather.asphaltWetColor) },
    uCarPos: { value: new THREE.Vector2(0.6, -2.5) },
    uCarFwd: { value: new THREE.Vector2(0, -1) },
    uNeonColor: { value: new THREE.Color(0x06b6d4) },
    uNeonStrength: { value: 1.0 },
    uRoadDataTex: { value: roadDataTex },
    uWorldSpan: { value: worldSpan },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.04,
    envMapIntensity: 0.20,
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
        uniform vec2 uCarPos;
        uniform vec2 uCarFwd;
        uniform vec3 uNeonColor;
        uniform float uNeonStrength;
        uniform sampler2D uRoadDataTex;
        uniform float uWorldSpan;
        float hfCachedPuddle = 0.0;
        `
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 qwp = floor(vWorldPos.xz * 4.0) / 4.0;
        vec2 roadUv = (vWorldPos.xz + uWorldSpan * 0.5) / uWorldSpan;
        vec4 roadData = texture2D(uRoadDataTex, roadUv);

        float pNoise = roadData.r;
        float shadeDelta = roadData.g * 0.30 - 0.15;
        float randSeed = roadData.b;
        float checker = roadData.a;

        float pThresh = 0.70 - uPuddleCoverage * 0.34;
        float puddle = uPuddleCoverage > 0.01 ? step(pThresh, pNoise) : 0.0;
        hfCachedPuddle = puddle;
        float dampRim = uPuddleCoverage > 0.01 ? step(pThresh - 0.042, pNoise) * (1.0 - puddle) : 0.0;

        vec3 baseAsphalt = uDryColor + vec3(shadeDelta);
        baseAsphalt = mix(baseAsphalt, baseAsphalt * 0.85, uWetness * 0.45);
        baseAsphalt = mix(baseAsphalt, mix(baseAsphalt * 0.70, uWetColor * 1.35, 0.45), dampRim * (1.0 - uIceMode));

        vec3 puddleCol = uWetColor;

        // Відблиск неону днища (Underglow), передніх фар та стопів гравця прямо у калюжах!
        vec2 toFrag = qwp - uCarPos;
        float distCar = length(toFrag);
        if (uNeonStrength > 0.05 && distCar < 4.6) {
          float neonFalloff = pow(1.0 - distCar / 4.6, 1.8) * uNeonStrength;
          puddleCol += uNeonColor * neonFalloff * 0.95;
          baseAsphalt += uNeonColor * neonFalloff * 0.28;
        }
        float fwdDist = dot(toFrag, uCarFwd);
        if (fwdDist > -9.5 && fwdDist < 20.0) {
          float sideDist = length(toFrag - uCarFwd * fwdDist);
          if (fwdDist > 0.4) {
            float coneW = 1.2 + fwdDist * 0.30;
            float rawSpec = (1.0 - smoothstep(coneW * 0.35, coneW, sideDist)) * (1.0 - fwdDist * 0.05);
            float pixelSpec = step(0.22 + checker * 0.35, rawSpec);
            puddleCol += vec3(0.32, 0.40, 0.58) * (rawSpec * 0.65 + pixelSpec * 0.45);
            baseAsphalt += vec3(0.10, 0.13, 0.20) * pixelSpec * 0.55;
          } else if (fwdDist < -0.5) {
            float backDist = -fwdDist;
            float tailSpec = (1.0 - smoothstep(0.8, 4.8, sideDist)) * (1.0 - backDist / 9.5);
            float pixelTail = step(0.25 + checker * 0.38, tailSpec);
            puddleCol += vec3(0.55, 0.16, 0.30) * (tailSpec * 0.75 + pixelTail * 0.45);
            baseAsphalt += vec3(0.28, 0.08, 0.16) * tailSpec * 0.70;
          }
        }

        if (uRainIntensity > 0.1 && uIceMode < 0.5 && puddle > 0.5) {
          float blink = step(0.965, fract(randSeed * 13.7 + floor(uTime * 6.0) * 0.173));
          puddleCol += vec3(0.18, 0.22, 0.32) * blink * uRainIntensity;
        }

        diffuseColor.rgb = mix(baseAsphalt, puddleCol, puddle);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float baseR = mix(0.88, 0.62, uWetness);
        float targetPuddleR = mix(0.06, 0.03, uIceMode);
        roughnessFactor = mix(baseR, targetPuddleR, hfCachedPuddle);
        `
      );
  };

  return { material, uniforms };
}

export function buildProceduralNightEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x1f2d3d);

  const skyGeo = new THREE.SphereGeometry(40, 20, 14);
  const pos = skyGeo.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  const cBot = new THREE.Color(0x0f1620);
  const cMid = new THREE.Color(0x1b293b);
  const cTop = new THREE.Color(0x2d435e);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = Math.max(-1, Math.min(1, pos.getY(i) / 40));
    if (ny >= 0) tmp.copy(cMid).lerp(cTop, Math.pow(ny, 0.7));
    else tmp.copy(cMid).lerp(cBot, Math.min(1, -ny * 1.5));
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  skyGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const skyMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Стриманий нічний зеніт для благородного металевого бліку на кузові та склі авто без засвічення рельєфу
  const mistCanopy = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 34),
    new THREE.MeshBasicMaterial({ color: 0x3b506b, side: THREE.DoubleSide })
  );
  mistCanopy.rotation.x = Math.PI * 0.5;
  mistCanopy.position.y = 26;
  envScene.add(mistCanopy);

  const rt = pmrem.fromScene(envScene, 0.06);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  mistCanopy.geometry.dispose();
  (mistCanopy.material as THREE.Material).dispose();
  return rt.texture;
}
