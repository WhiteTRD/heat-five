import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface DioramaAssetBundle {
  sedanScene: THREE.Group;
  stepVanScene: THREE.Group;
  propsScene: THREE.Group;
  buildingsScene: THREE.Group;
}

export interface PaintUniformHolder {
  uPaintColor: { value: THREE.Color };
  mirrorMat?: THREE.MeshStandardMaterial;
}

export interface InstantiatedDioramaCar {
  root: THREE.Group;
  wheelPivots: [THREE.Group | null, THREE.Group | null, THREE.Group | null, THREE.Group | null];
  wheelSpinners: [THREE.Group | null, THREE.Group | null, THREE.Group | null, THREE.Group | null];
  wheelBaseY: [number, number, number, number];
  paintHolders: PaintUniformHolder[];
  tailLightMats: THREE.MeshStandardMaterial[];
  headLightMats: THREE.MeshStandardMaterial[];
}

let cachedDioramaPromise: Promise<DioramaAssetBundle> | null = null;

export function loadDioramaBundle(): Promise<DioramaAssetBundle> {
  if (cachedDioramaPromise) return cachedDioramaPromise;

  const loader = new GLTFLoader();
  const loadGlb = (url: string): Promise<THREE.Group> =>
    new Promise((resolve, reject) => {
      loader.load(
        url,
        (gltf) => resolve(gltf.scene),
        undefined,
        reject
      );
    });

  cachedDioramaPromise = Promise.all([
    loadGlb('./assets/diorama/sedan_90s.glb'),
    loadGlb('./assets/diorama/step_van.glb'),
    loadGlb('./assets/diorama/street_props.glb'),
    loadGlb('./assets/diorama/diorama_buildings.glb'),
  ]).then(([sedanScene, stepVanScene, propsScene, buildingsScene]) => ({
    sedanScene,
    stepVanScene,
    propsScene,
    buildingsScene,
  }));

  return cachedDioramaPromise;
}

export function buildDioramaWinterEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(40, 24, 16);
  const pos = domeGeo.getAttribute('position');
  const cols = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color(0xa6cbb9);
  const cMid = new THREE.Color(0x527570);
  const cBot = new THREE.Color(0x16282c);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = pos.getY(i) / 40;
    if (ny >= 0) {
      tmp.copy(cMid).lerp(cTop, Math.pow(ny, 0.72));
    } else {
      tmp.copy(cMid).lerp(cBot, Math.min(1, -ny * 1.4));
    }
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  const rt = pmrem.fromScene(envScene, 0.04);
  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

export function prepareDioramaClone(src: THREE.Object3D, castShadow = true, receiveShadow = true): THREE.Object3D {
  const clone = src.clone(true);
  clone.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
  });
  return clone;
}

/**
 * Інстанціює суцільний 2K-текстурований .glb автомобіль:
 * - uPaintColor фарбує ТІЛЬКИ лакований кузов (зберігаючи 100% чистими скло, кермо, ущільнювачі, фари та поворотники!).
 * - roughnessMap зберігається 1:1 (глянцеве скло 0.13 + сатиновий лак кузова 0.68).
 */
export function instantiateDioramaVehicle(
  template: THREE.Group,
  paintHex: number,
  rideDeltaY: number,
  overridePaint = true
): InstantiatedDioramaCar {
  const outerRoot = new THREE.Group();
  const modelRoot = template.clone(true);
  modelRoot.rotation.y = Math.PI;
  outerRoot.add(modelRoot);

  const paintHolders: PaintUniformHolder[] = [];
  const tailLightMats: THREE.MeshStandardMaterial[] = [];
  const headLightMats: THREE.MeshStandardMaterial[] = [];

  const wheelNames = ['wheel_fr', 'wheel_fl', 'wheel_rr', 'wheel_rl'];
  const wheelPivots: [THREE.Group | null, THREE.Group | null, THREE.Group | null, THREE.Group | null] = [
    null,
    null,
    null,
    null,
  ];
  const wheelSpinners: [THREE.Group | null, THREE.Group | null, THREE.Group | null, THREE.Group | null] = [
    null,
    null,
    null,
    null,
  ];
  const wheelBaseY: [number, number, number, number] = [0.33, 0.33, 0.33, 0.33];

  modelRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    m.castShadow = true;
    m.receiveShadow = true;

    const srcMat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    if (!srcMat) return;
    const mat = srcMat.clone();

    if (mat.map) {
      mat.map.anisotropy = 8;
    }
    mat.envMapIntensity = mat.roughnessMap ? 0.55 : 0.25;
    const nm = (mat.name || '').toLowerCase();

    if (nm.includes('carbodypaintmirror')) {
      const uPaintColor = { value: new THREE.Color(paintHex) };
      if (overridePaint) mat.color.copy(uPaintColor.value);
      paintHolders.push({ uPaintColor, mirrorMat: mat });
    } else if (nm.includes('carbodypaint') || (overridePaint && nm.includes('vanpaint'))) {
      mat.color.setHex(0xffffff);
      if (mat.roughnessMap) {
        mat.roughness = 1.0;
      }
      if (overridePaint) {
        const uPaintColor = { value: new THREE.Color(paintHex) };
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uPaintColor = uPaintColor;
          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              `#include <common>
              uniform vec3 uPaintColor;`
            )
            .replace(
              '#include <map_fragment>',
              `#include <map_fragment>
              // Фарбуємо лише світлі нейтральні ділянки фарби кузова, залишаючи скло, гуму та оптику недоторканими!
              float minCh = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
              float maxCh = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
              float paintMask = smoothstep(0.45, 0.78, minCh) * (1.0 - smoothstep(0.08, 0.24, maxCh - minCh));
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uPaintColor, paintMask);`
            );
        };
        mat.customProgramCacheKey = () => 'diorama-2k-car-paint-v1';
        paintHolders.push({ uPaintColor });
      }
    }
    m.material = mat;
  });

  for (let i = 0; i < 4; i++) {
    const wNode = modelRoot.getObjectByName(wheelNames[i]);
    if (!wNode) continue;

    const parent = wNode.parent ?? modelRoot;
    const steerPivot = new THREE.Group();
    steerPivot.position.copy(wNode.position);
    steerPivot.rotation.copy(wNode.rotation);
    steerPivot.scale.copy(wNode.scale);
    parent.add(steerPivot);

    const spinGroup = new THREE.Group();
    steerPivot.add(spinGroup);

    wNode.position.set(0, 0, 0);
    wNode.rotation.set(0, 0, 0);
    wNode.scale.set(1, 1, 1);
    spinGroup.add(wNode);

    wheelPivots[i] = steerPivot;
    wheelSpinners[i] = spinGroup;
    wheelBaseY[i] = steerPivot.position.y;
  }

  if (rideDeltaY !== 0) {
    const mainRoot = modelRoot.children[0] ?? modelRoot;
    for (const child of mainRoot.children) {
      if (!wheelPivots.includes(child as THREE.Group)) {
        child.position.y += rideDeltaY;
      }
    }
  }

  return {
    root: outerRoot,
    wheelPivots,
    wheelSpinners,
    wheelBaseY,
    paintHolders,
    tailLightMats,
    headLightMats,
  };
}
