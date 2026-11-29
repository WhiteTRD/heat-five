import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface PhotogrammetryTerrainTextures {
  snowPowderDiff: THREE.Texture;
  snowPowderNor: THREE.Texture;
  snowPowderRough: THREE.Texture;
  snowPowderDisp: THREE.Texture;
  snowTracksDiff: THREE.Texture;
  snowTracksNor: THREE.Texture;
  snowTracksRough: THREE.Texture;
  snowTracksDisp: THREE.Texture;
  mudTracksDiff: THREE.Texture;
  mudTracksNor: THREE.Texture;
  mudTracksRough: THREE.Texture;
  mudTracksDisp: THREE.Texture;
  firTwigDiff: THREE.Texture;
  firTwigAlpha: THREE.Texture;
  firTwigNor: THREE.Texture;
}

export interface InstantiatedGlbCar {
  root: THREE.Group;
  wheelPivots: [THREE.Group | null, THREE.Group | null, THREE.Group | null, THREE.Group | null];
  wheelSpinners: [THREE.Group | null, THREE.Group | null, THREE.Group | null, THREE.Group | null];
  wheelBasePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  paintMats: THREE.MeshPhysicalMaterial[];
  brakeLightMats: THREE.MeshStandardMaterial[];
  headLightMats: THREE.MeshStandardMaterial[];
  measuredWidth: number;
  measuredLength: number;
  measuredHeight: number;
}

export interface LoadedPbrBundle {
  textures: PhotogrammetryTerrainTextures;
  nightEnvMap: THREE.Texture;
  suvTemplate: THREE.Group;
  coupeTemplate: THREE.Group;
}

let cachedBundlePromise: Promise<LoadedPbrBundle> | null = null;

export function loadPhotogrammetryBundle(renderer: THREE.WebGLRenderer): Promise<LoadedPbrBundle> {
  if (cachedBundlePromise) return cachedBundlePromise;

  cachedBundlePromise = (async () => {
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const texLoader = new THREE.TextureLoader();

    const loadTex = (url: string, isSRGB: boolean, repeat = true): Promise<THREE.Texture> =>
      new Promise((resolve, reject) => {
        texLoader.load(
          url,
          (t) => {
            t.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            if (repeat) {
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.RepeatWrapping;
            } else {
              t.wrapS = THREE.ClampToEdgeWrapping;
              t.wrapT = THREE.ClampToEdgeWrapping;
            }
            t.anisotropy = maxAniso;
            t.needsUpdate = true;
            resolve(t);
          },
          undefined,
          reject
        );
      });

    const draco = new DRACOLoader();
    draco.setDecoderPath('./draco/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(draco);

    const loadGlb = (url: string): Promise<THREE.Group> =>
      new Promise((resolve, reject) => {
        gltfLoader.load(
          url,
          (gltf) => resolve(gltf.scene),
          undefined,
          reject
        );
      });

    const loadHdrEnv = (url: string): Promise<THREE.Texture> =>
      new Promise((resolve, reject) => {
        new RGBELoader().load(
          url,
          (hdrTex) => {
            hdrTex.mapping = THREE.EquirectangularReflectionMapping;
            const pmrem = new THREE.PMREMGenerator(renderer);
            pmrem.compileEquirectangularShader();
            const rt = pmrem.fromEquirectangular(hdrTex);
            hdrTex.dispose();
            pmrem.dispose();
            resolve(rt.texture);
          },
          undefined,
          reject
        );
      });

    const [
      snowPowderDiff,
      snowPowderNor,
      snowPowderRough,
      snowPowderDisp,
      snowTracksDiff,
      snowTracksNor,
      snowTracksRough,
      snowTracksDisp,
      mudTracksDiff,
      mudTracksNor,
      mudTracksRough,
      mudTracksDisp,
      firTwigDiff,
      firTwigAlpha,
      firTwigNor,
      nightEnvMap,
      suvTemplate,
      coupeTemplate,
    ] = await Promise.all([
      loadTex('./assets/textures/snow_powder_diff.jpg', true, true),
      loadTex('./assets/textures/snow_powder_nor.jpg', false, true),
      loadTex('./assets/textures/snow_powder_rough.jpg', false, true),
      loadTex('./assets/textures/snow_powder_disp.jpg', false, true),
      loadTex('./assets/textures/snow_tracks_diff.jpg', true, true),
      loadTex('./assets/textures/snow_tracks_nor.jpg', false, true),
      loadTex('./assets/textures/snow_tracks_rough.jpg', false, true),
      loadTex('./assets/textures/snow_tracks_disp.jpg', false, true),
      loadTex('./assets/textures/mud_tracks_diff.jpg', true, true),
      loadTex('./assets/textures/mud_tracks_nor.jpg', false, true),
      loadTex('./assets/textures/mud_tracks_rough.jpg', false, true),
      loadTex('./assets/textures/mud_tracks_disp.jpg', false, true),
      loadTex('./assets/textures/fir_twig_diff.jpg', true, false),
      loadTex('./assets/textures/fir_twig_alpha.png', false, false),
      loadTex('./assets/textures/fir_twig_nor.jpg', false, false),
      loadHdrEnv('./assets/hdri/moonless_golf_1k.hdr'),
      loadGlb('./assets/models/jeep_srt8.glb'),
      loadGlb('./assets/models/ferrari.glb'),
    ]);

    draco.dispose();

    return {
      textures: {
        snowPowderDiff,
        snowPowderNor,
        snowPowderRough,
        snowPowderDisp,
        snowTracksDiff,
        snowTracksNor,
        snowTracksRough,
        snowTracksDisp,
        mudTracksDiff,
        mudTracksNor,
        mudTracksRough,
        mudTracksDisp,
        firTwigDiff,
        firTwigAlpha,
        firTwigNor,
      },
      nightEnvMap,
      suvTemplate,
      coupeTemplate,
    };
  })();

  return cachedBundlePromise;
}

/**
 * Клонує високополігональний .glb автомобіль, автоматично вирівнює вісь руху вперед (-Z),
 * ставить шини на y = 0, накладає автомобільний лак Clearcoat і групує 4 колеса для фізики підвіски й керма!
 */
export function instantiateGlbCarModel(
  template: THREE.Group,
  targetLength: number,
  bodyColorHex: number,
  rideDeltaY: number
): InstantiatedGlbCar {
  const cloned = template.clone(true);
  cloned.position.set(0, 0, 0);
  cloned.rotation.set(0, 0, 0);
  cloned.scale.set(1, 1, 1);
  cloned.updateMatrixWorld(true);

  // 1. Визначаємо орієнтацію передніх фар відносно стопів, щоб ніс авто ЗАВЖДИ дивився в -Z!
  const headCenter = new THREE.Vector3();
  const tailCenter = new THREE.Vector3();
  let headCount = 0;
  let tailCount = 0;
  const meshBox = new THREE.Box3();
  const tmpCenter = new THREE.Vector3();

  cloned.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    const nm = `${m.name} ${m.parent?.name ?? ''} ${(Array.isArray(m.material) ? m.material[0]?.name : m.material?.name) ?? ''}`.toLowerCase();
    meshBox.setFromObject(m);
    if (meshBox.isEmpty()) return;
    meshBox.getCenter(tmpCenter);

    if (nm.includes('headlight') || nm.includes('projector')) {
      headCenter.add(tmpCenter);
      headCount++;
    } else if (nm.includes('brakelight') || nm.includes('taillight') || nm.includes('lights_red')) {
      tailCenter.add(tmpCenter);
      tailCount++;
    }
  });

  const orientWrap = new THREE.Group();
  orientWrap.add(cloned);

  if (headCount > 0 && tailCount > 0) {
    headCenter.multiplyScalar(1 / headCount);
    tailCenter.multiplyScalar(1 / tailCount);
    const fwd = headCenter.clone().sub(tailCenter);
    fwd.y = 0;
    if (fwd.lengthSq() > 0.01) {
      // Нам потрібно, щоб вектор fwd збігався з (0, 0, -1) -> кут повороту навколо Y:
      const curAngle = Math.atan2(fwd.x, fwd.z); // (0, -1) має atan2(0, -1) = PI
      orientWrap.rotation.y = Math.PI - curAngle;
    }
  }
  orientWrap.updateMatrixWorld(true);

  // 2. Нормалізуємо масштаб під реальну довжину авто (м) і ставимо колеса рівно на поверхню снігу (y = 0)
  const rawBounds = new THREE.Box3().setFromObject(orientWrap);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBounds.getSize(rawSize);
  rawBounds.getCenter(rawCenter);

  const longSpan = Math.max(0.5, rawSize.z);
  const scaleFactor = targetLength / longSpan;

  const normalizedRoot = new THREE.Group();
  orientWrap.scale.setScalar(scaleFactor);
  orientWrap.position.set(
    -rawCenter.x * scaleFactor,
    -rawBounds.min.y * scaleFactor,
    -rawCenter.z * scaleFactor
  );
  normalizedRoot.add(orientWrap);
  normalizedRoot.updateMatrixWorld(true);

  const finalBounds = new THREE.Box3().setFromObject(normalizedRoot);
  const finalSize = new THREE.Vector3();
  finalBounds.getSize(finalSize);

  // 3. Оновлюємо матеріали кузова (Clearcoat лак), темного панорамного скла, фар та стопів + вмикаємо чесні тіні
  const paintMats: THREE.MeshPhysicalMaterial[] = [];
  const brakeLightMats: THREE.MeshStandardMaterial[] = [];
  const headLightMats: THREE.MeshStandardMaterial[] = [];

  const bodyPaintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(bodyColorHex),
    metalness: 0.62,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.45,
  });
  paintMats.push(bodyPaintMat);

  const smokedGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x090d14,
    metalness: 0.15,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.55,
    transparent: true,
    opacity: 0.90,
  });

  const headEmissiveMat = new THREE.MeshStandardMaterial({
    color: 0xfff4df,
    emissive: new THREE.Color(0xffe0b2),
    emissiveIntensity: 5.2,
    roughness: 0.1,
  });
  headLightMats.push(headEmissiveMat);

  const brakeEmissiveMat = new THREE.MeshStandardMaterial({
    color: 0xff1e22,
    emissive: new THREE.Color(0xff1418),
    emissiveIntensity: 4.8,
    roughness: 0.16,
  });
  brakeLightMats.push(brakeEmissiveMat);

  const wheelMeshesByQuad: [THREE.Mesh[], THREE.Mesh[], THREE.Mesh[], THREE.Mesh[]] = [[], [], [], []];

  normalizedRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    m.castShadow = true;
    m.receiveShadow = true;

    const matSrc = Array.isArray(m.material) ? m.material[0] : m.material;
    const matName = (matSrc?.name ?? '').toLowerCase();
    const fullTag = `${m.name} ${m.parent?.name ?? ''} ${matName}`.toLowerCase();

    // Визначаємо приналежність до коліс
    const isWheelPart =
      fullTag.includes('tire') ||
      fullTag.includes('wheel') ||
      fullTag.includes('rim_') ||
      fullTag.includes('magsilver') ||
      fullTag.includes('nuts') ||
      (fullTag.includes('brake') && !fullTag.includes('brakelight'));

    if (isWheelPart) {
      meshBox.setFromObject(m);
      meshBox.getCenter(tmpCenter);
      // FL = 0 (x<0, z<0), FR = 1 (x>=0, z<0), RL = 2 (x<0, z>=0), RR = 3 (x>=0, z>=0)
      const qIdx = (tmpCenter.z >= 0 ? 2 : 0) + (tmpCenter.x >= 0 ? 1 : 0);
      wheelMeshesByQuad[qIdx].push(m);
    }

    if (
      matName.includes('carskin') ||
      matName.includes('body_color') ||
      matName.includes('ferrari') ||
      (fullTag.includes('kit00_body') && matName.includes('skin'))
    ) {
      m.material = bodyPaintMat;
    } else if (
      matName.includes('brakelight') ||
      matName.includes('taillight') ||
      fullTag.includes('lights_red') ||
      fullTag.includes('kit00_left_brakelight') ||
      fullTag.includes('kit00_right_brakelight')
    ) {
      m.material = brakeEmissiveMat;
    } else if (
      matName.includes('headlightreflector') ||
      matName.includes('projector_glass') ||
      fullTag.includes('kit00_left_headlight_glass') ||
      fullTag.includes('kit00_right_headlight_glass')
    ) {
      m.material = headEmissiveMat;
    } else if (
      matName.includes('windshield') ||
      matName.includes('window') ||
      matName.includes('glass_gray')
    ) {
      m.material = smokedGlassMat;
    } else if (matSrc && (matSrc as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
      const clonedMat = matSrc.clone() as THREE.MeshStandardMaterial;
      clonedMat.envMapIntensity = 1.15;
      m.material = clonedMat;
    }
  });

  // 4. Перегруповуємо 4 колеса у власні центровані півоти для чесного обертання й повороту керма!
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
  const wheelBasePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(-0.82, 0.34, -1.38),
    new THREE.Vector3(0.82, 0.34, -1.38),
    new THREE.Vector3(-0.82, 0.34, 1.38),
    new THREE.Vector3(0.82, 0.34, 1.38),
  ];

  normalizedRoot.updateMatrixWorld(true);
  for (let q = 0; q < 4; q++) {
    const parts = wheelMeshesByQuad[q];
    if (parts.length === 0) continue;

    const wBox = new THREE.Box3();
    for (const pm of parts) {
      wBox.expandByObject(pm);
    }
    const wCenter = new THREE.Vector3();
    wBox.getCenter(wCenter);

    const steerPivot = new THREE.Group();
    steerPivot.position.copy(wCenter);
    const spinGroup = new THREE.Group();
    steerPivot.add(spinGroup);
    normalizedRoot.add(steerPivot);
    steerPivot.updateMatrixWorld(true);

    for (const pm of parts) {
      spinGroup.attach(pm);
    }

    wheelPivots[q] = steerPivot;
    wheelSpinners[q] = spinGroup;
    wheelBasePositions[q].copy(wCenter);
  }

  // Після відокремлення коліс у normalizedRoot зсуваємо кузов по чистому світовому +Y (Stance vs Rally кліренс!)
  orientWrap.position.y += rideDeltaY;

  return {
    root: normalizedRoot,
    wheelPivots,
    wheelSpinners,
    wheelBasePositions,
    paintMats,
    brakeLightMats,
    headLightMats,
    measuredWidth: finalSize.x,
    measuredLength: finalSize.z,
    measuredHeight: finalSize.y,
  };
}
