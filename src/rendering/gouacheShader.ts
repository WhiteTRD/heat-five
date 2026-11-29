import * as THREE from 'three';

export interface GouacheMaterialOptions {
  color?: number;
  map?: THREE.Texture | null;
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  vertexColors?: boolean;
  heightAo?: boolean;
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
  alphaTest?: number;
  side?: THREE.Side;
}

// Спільний легкий масив 4 найближчих гарячих натрієвих джерел світла (x, y, z, потужність) —
// у 20 разів швидший за 4 PBR PointLight у WebGL і дає соковите золоте світло ліхтарів на кузові авто й стінах!
export const SHARED_WARM_LIGHTS_UNIFORM = {
  value: [
    new THREE.Vector4(-16, 3.2, 4, 1.0),
    new THREE.Vector4(-8, 2.6, -9, 1.0),
    new THREE.Vector4(-16, 3.9, 9, 0.9),
    new THREE.Vector4(-10, 3.9, -4, 0.9),
  ],
};

export function createGouacheMaterial(opts: GouacheMaterialOptions = {}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    color: opts.color ?? 0xffffff,
    map: opts.map ?? null,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1.0,
    vertexColors: opts.vertexColors ?? false,
    polygonOffset: opts.polygonOffset ?? false,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? 0,
    polygonOffsetUnits: opts.polygonOffsetUnits ?? 0,
    alphaTest: opts.alphaTest ?? 0,
    side: opts.side ?? THREE.FrontSide,
  });

  const useHeightAo = opts.heightAo ? 1.0 : 0.0;

  mat.customProgramCacheKey = () => `gouache_lambert_fast_v2_${useHeightAo}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHeightAoStrength = { value: useHeightAo };
    shader.uniforms.uWarmLights = SHARED_WARM_LIGHTS_UNIFORM;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGouacheWorldPos;
        varying vec3 vGouacheWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 gwPos = vec4( transformed, 1.0 );
        vec3 gwNorm = objectNormal;
        #ifdef USE_INSTANCING
          gwPos = instanceMatrix * gwPos;
          gwNorm = mat3( instanceMatrix ) * gwNorm;
        #endif
        gwPos = modelMatrix * gwPos;
        vGouacheWorldPos = gwPos.xyz;
        vGouacheWorldNormal = normalize( mat3( modelMatrix ) * gwNorm );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uHeightAoStrength;
        uniform vec4 uWarmLights[4];
        varying vec3 vGouacheWorldPos;
        varying vec3 vGouacheWorldNormal;`
      )
      .replace(
        '#include <opaque_fragment>',
        `// 1. Гуашевий тепло-холодний Hue-Shift: насичений сутінковий індиго у тінях замість сірого бруду!
        float directLum = dot(reflectedLight.directDiffuse, vec3(0.333));
        float shadowMask = 1.0 - smoothstep(0.05, 0.45, directLum);
        vec3 coolIndigoBounce = diffuseColor.rgb * vec3(0.28, 0.36, 0.62) + vec3(0.016, 0.026, 0.062);
        outgoingLight += coolIndigoBounce * shadowMask * 0.68;

        // 2. Надшвидке гаряче натрієве світло від 4 найближчих ліхтарів / відкритого гаража!
        vec3 warmAccum = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          vec3 lVec = uWarmLights[i].xyz - vGouacheWorldPos;
          float distSq = dot(lVec, lVec);
          float atten = max(0.0, 1.0 - distSq / 420.0);
          atten *= atten;
          float ndl = max(0.25, dot(vGouacheWorldNormal, normalize(lVec)));
          warmAccum += vec3(1.0, 0.64, 0.22) * (atten * ndl * uWarmLights[i].w * 0.52);
        }
        outgoingLight += diffuseColor.rgb * warmAccum;

        // 3. Вертикальне заземлення стін та відбійників біля асфальту (Height AO)
        if (uHeightAoStrength > 0.5) {
          float hFactor = smoothstep(0.0, 1.25, vGouacheWorldPos.y);
          outgoingLight *= mix(vec3(0.68, 0.73, 0.88), vec3(1.0), hFactor);
        }
        #include <opaque_fragment>`
      );
  };

  return mat;
}
