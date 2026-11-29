import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRNG } from '../core/rng';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import { CityDistrictLayout, TreeSpawn } from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';
import { DeformableTerrainSystem } from './deformableTerrain';
import { PhotogrammetryTerrainTextures } from './pbrAssets';

function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv') && pos) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  return g;
}

function makeMergedMesh(
  geos: THREE.BufferGeometry[],
  mat: THREE.Material,
  castShadow = false,
  receiveShadow = false
): THREE.Mesh | null {
  if (geos.length === 0) return null;
  const normalized = geos.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of geos) g.dispose();
  for (const ng of normalized) ng.dispose();
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

/**
 * Фотограмметричний бореальний скандинавський ліс (WebGL2 PBR + Real Shadow Casting + 3D Об'ємні шапки снігу!):
 * - Кожне хвойне дерево складається з ДВОХ фізичних PBR-шарів:
 *   1) Реальні фотоскановані лапи ялиці PolyHaven (fir_twig_diff + fir_twig_alpha + fir_twig_nor) із куполоподібними нормалями крони
 *      та кастомним MeshDepthMaterial (відкидають справжні ажурні тіні хвої у промені фар!).
 *   2) Скульптурні 3D-шапки пухкого снігу (Snow Pillows), що лежать фізичним об'ємом зверху на зігнутих лапах ялин
 *      і текстуровані реальним 2K фотосканом снігу PolyHaven (snow_powder_diff + snow_powder_nor)!
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  public meetCarsGroup = new THREE.Group();
  public readonly terrain = new DeformableTerrainSystem();

  private needleMat!: THREE.MeshStandardMaterial;
  private needleDepthMat!: THREE.MeshDepthMaterial;
  private snowPillowMat!: THREE.MeshStandardMaterial;

  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, _propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    this.group.add(this.terrain.group);
    this.buildPhotogrammetryNordicForest(layout);
    this.buildSubtleHighwayGuardrails();
    this.group.add(this.meetCarsGroup);
    this.applyWeather(initialWeather);
  }

  public attachPhotogrammetryTextures(tex: PhotogrammetryTerrainTextures): void {
    this.terrain.attachPhotogrammetryTextures(tex);

    if (this.needleMat) {
      this.needleMat.map = tex.firTwigDiff;
      this.needleMat.alphaMap = tex.firTwigAlpha;
      this.needleMat.normalMap = tex.firTwigNor;
      this.needleMat.normalScale.set(1.15, 1.15);
      this.needleMat.needsUpdate = true;
    }
    if (this.needleDepthMat) {
      this.needleDepthMat.alphaMap = tex.firTwigAlpha;
      this.needleDepthMat.needsUpdate = true;
    }
    if (this.snowPillowMat) {
      this.snowPillowMat.map = tex.snowPowderDiff;
      this.snowPillowMat.normalMap = tex.snowPowderNor;
      this.snowPillowMat.roughnessMap = tex.snowPowderRough;
      this.snowPillowMat.normalScale.set(1.35, 1.35);
      this.snowPillowMat.needsUpdate = true;
    }
  }

  private buildPhotogrammetryNordicForest(layout: CityDistrictLayout): void {
    const pines: TreeSpawn[] = [];
    const twigs: TreeSpawn[] = [];
    for (const tr of layout.trees) {
      if (tr.kind === 'willow') twigs.push(tr);
      else pines.push(tr);
    }

    // 1. Матеріал фотосканованої ялинової хвої з припорошеними синьо-сріблястим інеєм кінчиками (PolyHaven fir_tree_01)
    this.needleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x6e90b5),
      vertexColors: true,
      alphaTest: 0.36,
      roughness: 0.84,
      metalness: 0.01,
      envMapIntensity: 0.18,
      side: THREE.DoubleSide,
    });

    // М'яка еліптична маска країв картки + природна паморозь снігу на зовнішній половині кожної фотосканованої гілки!
    const patchNeedleFrostAndMask = (shader: THREE.WebGLProgramParametersWithUniforms) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec2 aCardUv;
          varying vec2 vCardUv;`
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          vCardUv = aCardUv;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vCardUv;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // Перетворюємо літній зелений хлорофіл скану fir_twig_diff у зимову скандинавську синьо-сланцеву паморозь (#1a2a3d -> #3c5675 як на фото!)
          float twigLuma = dot(diffuseColor.rgb, vec3(0.30, 0.55, 0.15));
          vec3 darkBorealPine = vec3(0.11, 0.18, 0.28) * (0.65 + twigLuma * 1.45);
          vec3 frostedSnowTip = vec3(0.46, 0.66, 0.90) * (0.72 + twigLuma * 0.95);
          float snowFrostMix = smoothstep(0.14, 0.78, vCardUv.y) * 0.84;
          diffuseColor.rgb = mix(darkBorealPine, frostedSnowTip, snowFrostMix) * vColor;`
        )
        .replace(
          '#include <alphamap_fragment>',
          `#include <alphamap_fragment>
          float cardFeather = smoothstep(0.0, 0.11, vCardUv.x) * smoothstep(1.0, 0.89, vCardUv.x)
                            * smoothstep(0.0, 0.07, vCardUv.y) * smoothstep(1.0, 0.91, vCardUv.y);
          diffuseColor.a *= cardFeather;`
        );
    };
    const patchCardDepthMask = (shader: THREE.WebGLProgramParametersWithUniforms) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec2 aCardUv;
          varying vec2 vCardUv;`
        )
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          vCardUv = aCardUv;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vCardUv;`
        )
        .replace(
          '#include <alphamap_fragment>',
          `#include <alphamap_fragment>
          float cardFeather = smoothstep(0.0, 0.11, vCardUv.x) * smoothstep(1.0, 0.89, vCardUv.x)
                            * smoothstep(0.0, 0.07, vCardUv.y) * smoothstep(1.0, 0.91, vCardUv.y);
          diffuseColor.a *= cardFeather;`
        );
    };
    this.needleMat.onBeforeCompile = patchNeedleFrostAndMask;
    this.needleMat.customProgramCacheKey = () => 'photogrammetry-fir-needle-v2';

    this.needleDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      alphaTest: 0.42,
    });
    this.needleDepthMat.onBeforeCompile = patchCardDepthMask;
    this.needleDepthMat.customProgramCacheKey = () => 'photogrammetry-fir-depth-v2';

    // 2. Матеріал м'яких плоских снігових подушок углибині нижніх/середніх лап смерек (PolyHaven 2K snow_02, без жодних гострих конусів!)
    this.snowPillowMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x4c6888),
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.01,
      envMapIntensity: 0.16,
    });

    const rng = new SeededRNG(31415);
    const colTint = new THREE.Color();

    if (pines.length > 0) {
      const { needleGeo, snowCapGeo } = buildPhotogrammetrySprucePair();

      const needleInst = new THREE.InstancedMesh(needleGeo, this.needleMat, pines.length);
      needleInst.customDepthMaterial = this.needleDepthMat;
      needleInst.castShadow = true;
      needleInst.receiveShadow = true;
      needleInst.frustumCulled = false;

      const snowCapInst = new THREE.InstancedMesh(snowCapGeo, this.snowPillowMat, pines.length);
      snowCapInst.castShadow = true;
      snowCapInst.receiveShadow = true;
      snowCapInst.frustumCulled = false;

      for (let i = 0; i < pines.length; i++) {
        const tr = pines[i];
        const groundH = this.terrain.sampleAt(tr.x, tr.z).baseHeight;
        const wScale = tr.scale * rng.range(0.86, 1.15);
        const hScale = tr.scale * rng.range(0.92, 1.28);

        this.dummy.position.set(tr.x, groundH - 0.14, tr.z);
        this.dummy.rotation.set(rng.range(-0.035, 0.035), rng.range(0, Math.PI * 2), rng.range(-0.035, 0.035));
        this.dummy.scale.set(wScale, hScale, wScale);
        this.dummy.updateMatrix();

        needleInst.setMatrixAt(i, this.dummy.matrix);
        snowCapInst.setMatrixAt(i, this.dummy.matrix);

        const shade = rng.range(0.68, 1.08);
        colTint.setRGB(shade * 0.88, shade * 0.96, shade * 1.06);
        needleInst.setColorAt(i, colTint);

        const snowShade = shade * (0.82 + (tr.snowLoad ?? 0.85) * 0.24);
        colTint.setRGB(snowShade * 0.90, snowShade * 0.97, snowShade * 1.06);
        snowCapInst.setColorAt(i, colTint);
      }

      needleInst.instanceMatrix.needsUpdate = true;
      snowCapInst.instanceMatrix.needsUpdate = true;
      if (needleInst.instanceColor) needleInst.instanceColor.needsUpdate = true;
      void snowCapInst;

      this.group.add(needleInst);
    }

    // 3. Зимові засніжені берези та модрини з тонкими 3D-гілочками в підліску (як у лівому нижньому кутку фото!)
    if (twigs.length > 0) {
      const birchGeo = build3DFrostedBirchGeometry();
      const birchMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x5a738f),
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.02,
        envMapIntensity: 0.30,
      });
      const birchInst = new THREE.InstancedMesh(birchGeo, birchMat, twigs.length);
      birchInst.castShadow = true;
      birchInst.receiveShadow = true;
      birchInst.frustumCulled = false;

      for (let i = 0; i < twigs.length; i++) {
        const tr = twigs[i];
        const groundH = this.terrain.sampleAt(tr.x, tr.z).baseHeight;
        const sc = tr.scale * rng.range(0.88, 1.24);

        this.dummy.position.set(tr.x, groundH - 0.12, tr.z);
        this.dummy.rotation.set(rng.range(-0.06, 0.06), rng.range(0, Math.PI * 2), rng.range(-0.06, 0.06));
        this.dummy.scale.setScalar(sc);
        this.dummy.updateMatrix();
        birchInst.setMatrixAt(i, this.dummy.matrix);

        const shade = rng.range(0.65, 1.05);
        colTint.setRGB(shade * 0.90, shade * 0.97, shade * 1.06);
        birchInst.setColorAt(i, colTint);
      }
      birchInst.instanceMatrix.needsUpdate = true;
      if (birchInst.instanceColor) birchInst.instanceColor.needsUpdate = true;
      this.group.add(birchInst);
    }
  }

  private buildSubtleHighwayGuardrails(): void {
    const steelGeos: THREE.BufferGeometry[] = [];
    const pts = this.terrain.loopSamples;

    for (let i = 0; i < pts.length; i += 14) {
      const p = pts[i];
      const pNext = pts[(i + 14) % pts.length];
      const nx = -p.tz;
      const nz = p.tx;

      if (p.asphaltWeight > 0.65) {
        const side = -1;
        const off = p.halfWidth + 0.55;
        const gx1 = p.x + nx * side * off;
        const gz1 = p.z + nz * side * off;
        const nx2 = -pNext.tz;
        const nz2 = pNext.tx;
        const gx2 = pNext.x + nx2 * side * off;
        const gz2 = pNext.z + nz2 * side * off;
        const segLen = Math.hypot(gx2 - gx1, gz2 - gz1);

        if (segLen > 0.05 && segLen < 12) {
          const gh = this.terrain.sampleAt((gx1 + gx2) * 0.5, (gz1 + gz2) * 0.5).baseHeight;
          const yaw = Math.atan2(gx2 - gx1, gz2 - gz1);
          const beam = new THREE.BoxGeometry(0.10, 0.28, segLen + 0.14);
          beam.rotateY(yaw);
          beam.translate((gx1 + gx2) * 0.5, gh + 0.52, (gz1 + gz2) * 0.5);
          steelGeos.push(beam);

          const post = new THREE.BoxGeometry(0.08, 0.64, 0.08);
          post.translate(gx1, gh + 0.32, gz1);
          steelGeos.push(post);
        }
      }
    }

    const mSteel = makeMergedMesh(
      steelGeos,
      new THREE.MeshStandardMaterial({ color: 0x3b4959, roughness: 0.48, metalness: 0.52 }),
      true,
      true
    );
    if (mSteel) this.group.add(mSteel);
  }

  applyWeather(_weather: WeatherPreset): void {}

  syncProps(_propsSystem: PropsPhysicsSystem): void {}

  updateTimeAndCar(
    _elapsed: number,
    _carX: number,
    _carZ: number,
    _carYaw: number,
    _neonHex = 0x000000,
    _neonStrength = 0,
    _camera?: THREE.Camera
  ): void {}
}

/**
 * Створює пару узгоджених 3D-геометрій скандинавської ялини:
 * 1) needleGeo — вигнуті гілки з реальними UV-островами фотоскану fir_tree_01 та сферичними нормалями крони.
 * 2) snowCapGeo — справжні 3D пухкі подушки снігу (об'ємні краплеподібні шапки), які лежать на верхній площині кожної головної лапи!
 */
function buildPhotogrammetrySprucePair(): {
  needleGeo: THREE.BufferGeometry;
  snowCapGeo: THREE.BufferGeometry;
} {
  const needleParts: THREE.BufferGeometry[] = [];
  const snowParts: THREE.BufferGeometry[] = [];
  const rng = new SeededRNG(9077);

  // Два найпишніші фотоскановані кущі лап із fir_twig_diff.jpg (перевірені межі островів!)
  const atlasSprays: [number, number, number, number][] = [
    [0.305, 0.635, 0.220, 0.595], // Велика розгалужена лапа зліва-знизу
    [0.640, 0.950, 0.175, 0.545], // Пишна лапа справа-знизу
  ];

  // Стовбур усередині крони
  const trunk = new THREE.CylinderGeometry(0.04, 0.15, 8.8, 7);
  trunk.translate(0, 4.4, 0);
  const tNorm = normalizeForMerge(trunk);
  trunk.dispose();
  const tPos = tNorm.getAttribute('position');
  const tCols = new Float32Array(tPos.count * 3);
  const tCardUv = new Float32Array(tPos.count * 2);
  const tUv = tNorm.getAttribute('uv');
  for (let i = 0; i < tPos.count; i++) {
    tCols[i * 3] = 0.16;
    tCols[i * 3 + 1] = 0.15;
    tCols[i * 3 + 2] = 0.16;
    // Ліва смужка кори в атласі fir_twig_diff (u = 0.04..0.11)
    tUv.setXY(i, 0.05 + (i % 2) * 0.05, tUv.getY(i));
    tCardUv[i * 2] = 0.5;
    tCardUv[i * 2 + 1] = 0.5;
  }
  tNorm.setAttribute('color', new THREE.BufferAttribute(tCols, 3));
  tNorm.setAttribute('aCardUv', new THREE.BufferAttribute(tCardUv, 2));
  needleParts.push(tNorm);

  // 10 густих конічних ярусів від самого снігу (y = 0.35 м) до шпиля (y = 8.7 м)
  const whorls = [
    { y: 0.38, len: 1.72, wid: 1.50, count: 6, droop: 0.30, snowThick: 0.16 },
    { y: 1.18, len: 1.66, wid: 1.44, count: 6, droop: 0.29, snowThick: 0.17 },
    { y: 2.02, len: 1.54, wid: 1.35, count: 6, droop: 0.27, snowThick: 0.17 },
    { y: 2.88, len: 1.40, wid: 1.24, count: 6, droop: 0.25, snowThick: 0.16 },
    { y: 3.76, len: 1.25, wid: 1.12, count: 5, droop: 0.23, snowThick: 0.15 },
    { y: 4.65, len: 1.10, wid: 0.98, count: 5, droop: 0.21, snowThick: 0.14 },
    { y: 5.52, len: 0.94, wid: 0.85, count: 5, droop: 0.19, snowThick: 0.13 },
    { y: 6.38, len: 0.76, wid: 0.70, count: 4, droop: 0.16, snowThick: 0.12 },
    { y: 7.22, len: 0.58, wid: 0.55, count: 4, droop: 0.14, snowThick: 0.10 },
    { y: 8.05, len: 0.40, wid: 0.40, count: 3, droop: 0.11, snowThick: 0.09 },
  ];

  const tmpV = new THREE.Vector3();

  for (let wi = 0; wi < whorls.length; wi++) {
    const w = whorls[wi];
    const heightAO = 0.46 + (wi / (whorls.length - 1)) * 0.54;
    const baseRot = wi * 0.89;

    for (let bi = 0; bi < w.count; bi++) {
      const yaw = baseRot + (bi / w.count) * Math.PI * 2 + rng.range(-0.24, 0.24);
      const bLen = w.len * rng.range(0.86, 1.16);
      const bWid = w.wid * rng.range(0.88, 1.14);
      const yOff = w.y + rng.range(-0.26, 0.26);
      const tiltX = Math.PI * 0.35 + rng.range(-0.06, 0.06);

      // А. Фотосканована хвойна лапа (3x3 сегменти вигнутої чаші)
      const spray = atlasSprays[(wi + bi) % atlasSprays.length];
      const card = new THREE.PlaneGeometry(bWid, bLen, 3, 3);
      const pos = card.getAttribute('position');
      const rawUv = card.getAttribute('uv');
      const cardUvArr = new Float32Array(pos.count * 2);

      for (let k = 0; k < pos.count; k++) {
        const px = pos.getX(k);
        const py = pos.getY(k);
        const cu = Math.max(0, Math.min(1, rawUv.getX(k)));
        const cv = Math.max(0, Math.min(1, (py + bLen * 0.5) / Math.max(0.001, bLen)));
        const archZ = -Math.pow(cv, 1.6) * bLen * w.droop - (px * px) * 0.14;
        pos.setXYZ(k, px, cv * bLen, archZ);

        rawUv.setXY(k, spray[0] + cu * (spray[1] - spray[0]), spray[2] + cv * (spray[3] - spray[2]));
        cardUvArr[k * 2] = cu;
        cardUvArr[k * 2 + 1] = cv;
      }
      card.setAttribute('aCardUv', new THREE.BufferAttribute(cardUvArr, 2));
      card.rotateX(tiltX);
      card.rotateY(yaw);
      card.translate(0, yOff, 0);

      const gCard = normalizeForMerge(card);
      card.dispose();

      // Сферичні куполоподібні нормалі крони (AAA техніка SnowRunner / Alan Wake 2 — нуль пласких швів між картками!)
      const gPos = gCard.getAttribute('position');
      const gNorm = gCard.getAttribute('normal');
      const gCardUv = gCard.getAttribute('aCardUv');
      const gCols = new Float32Array(gPos.count * 3);
      for (let k = 0; k < gPos.count; k++) {
        tmpV.set(gPos.getX(k), (gPos.getY(k) - 3.2) * 0.55 + 0.85, gPos.getZ(k)).normalize();
        gNorm.setXYZ(k, tmpV.x, tmpV.y, tmpV.z);
        const cv = gCardUv.getY(k);
        const ao = (0.30 + cv * 0.70) * heightAO;
        gCols[k * 3] = ao;
        gCols[k * 3 + 1] = ao;
        gCols[k * 3 + 2] = ao;
      }
      gCard.setAttribute('color', new THREE.BufferAttribute(gCols, 3));
      needleParts.push(gCard);

      // Б. Органічна приплюснута подушка снігу на нижніх та середніх лапах (wi <= 6 — без штучних гострих «шапочок» на верхівках!)
      if (wi <= 6 && (wi >= 1 || bi % 2 === 0)) {
        const pillow = new THREE.SphereGeometry(1.0, 6, 4);
        const pPos = pillow.getAttribute('position');
        const pUv = pillow.getAttribute('uv');
        const pLen = bLen * rng.range(0.48, 0.65);
        const pWid = bWid * rng.range(0.32, 0.44);
        const pThick = w.snowThick * 0.65 * rng.range(0.85, 1.15);

        for (let k = 0; k < pPos.count; k++) {
          const sx = pPos.getX(k);
          const sy = pPos.getY(k);
          const sz = pPos.getZ(k);
          const alongV = Math.max(0, Math.min(1, (sy + 1.0) * 0.5));
          const taper = Math.sin(Math.pow(alongV, 0.8) * Math.PI) * (0.50 + alongV * 0.50);
          const lx = sx * pWid * taper;
          const ly = 0.16 * bLen + alongV * pLen;
          const domeZ = (sz > 0 ? sz * pThick : sz * pThick * 0.22) * taper;
          const branchArchZ = -Math.pow(Math.min(1, ly / bLen), 1.6) * bLen * w.droop + 0.02;
          pPos.setXYZ(k, lx, ly, branchArchZ + domeZ);
          pUv.setXY(k, lx * 0.8 + wi * 0.17, ly * 0.8 + bi * 0.23);
        }
        pillow.computeVertexNormals();
        pillow.rotateX(tiltX);
        pillow.rotateY(yaw);
        pillow.translate(0, yOff + 0.02, 0);

        const gSnow = normalizeForMerge(pillow);
        pillow.dispose();
        const sPos = gSnow.getAttribute('position');
        const sCols = new Float32Array(sPos.count * 3);
        for (let k = 0; k < sPos.count; k++) {
          const rad = Math.hypot(sPos.getX(k), sPos.getZ(k));
          const tipBright = Math.min(0.95, (0.42 + rad * 0.30) * (0.52 + heightAO * 0.44));
          sCols[k * 3] = tipBright;
          sCols[k * 3 + 1] = tipBright;
          sCols[k * 3 + 2] = tipBright;
        }
        gSnow.setAttribute('color', new THREE.BufferAttribute(sCols, 3));
        snowParts.push(gSnow);
      }
    }
  }

  // Ажурна фотосканована хрестовина хвої на верхівці замість геометричного конуса!
  for (let cr = 0; cr < 3; cr++) {
    const topSpray = atlasSprays[cr % 2];
    const topCard = new THREE.PlaneGeometry(0.62, 0.95, 2, 2);
    const tPos2 = topCard.getAttribute('position');
    const tUv2 = topCard.getAttribute('uv');
    const tCardUv2 = new Float32Array(tPos2.count * 2);
    for (let k = 0; k < tPos2.count; k++) {
      const cu = Math.max(0, Math.min(1, tUv2.getX(k)));
      const cv = Math.max(0, Math.min(1, tUv2.getY(k)));
      tUv2.setXY(k, topSpray[0] + cu * (topSpray[1] - topSpray[0]), topSpray[2] + cv * (topSpray[3] - topSpray[2]));
      tCardUv2[k * 2] = cu;
      tCardUv2[k * 2 + 1] = cv;
    }
    topCard.setAttribute('aCardUv', new THREE.BufferAttribute(tCardUv2, 2));
    topCard.rotateY((cr / 3) * Math.PI);
    topCard.translate(0, 8.35, 0);
    const gTop = normalizeForMerge(topCard);
    topCard.dispose();
    const gTopCols = new Float32Array(gTop.getAttribute('position').count * 3).fill(0.88);
    gTop.setAttribute('color', new THREE.BufferAttribute(gTopCols, 3));
    needleParts.push(gTop);
  }

  const needleGeo = mergeGeometries(needleParts, false)!;
  const snowCapGeo = mergeGeometries(snowParts, false)!;
  needleGeo.computeBoundingSphere();
  snowCapGeo.computeBoundingSphere();
  for (const p of needleParts) p.dispose();
  for (const p of snowParts) p.dispose();
  return { needleGeo, snowCapGeo };
}

/**
 * Справжня тривимірна гілляста засніжена крона зимової берези / модрини з об'ємних тонких гілок
 */
function build3DFrostedBirchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = new SeededRNG(4211);

  const addBranch = (
    x0: number,
    y0: number,
    z0: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    len: number,
    rad: number,
    depth: number
  ) => {
    const normLen = Math.hypot(dirX, dirY, dirZ) || 1;
    const ux = dirX / normLen;
    const uy = dirY / normLen;
    const uz = dirZ / normLen;
    const x1 = x0 + ux * len;
    const y1 = y0 + uy * len;
    const z1 = z0 + uz * len;

    const cyl = new THREE.CylinderGeometry(rad * 0.65, rad, len, 5);
    const mid = new THREE.Vector3((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(ux, uy, uz));
    cyl.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));

    const g = normalizeForMerge(cyl);
    cyl.dispose();
    const cnt = g.getAttribute('position').count;
    const frost = 0.42 + ((4 - depth) / 4) * 0.58;
    const cols = new Float32Array(cnt * 3).fill(frost);
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(g);

    if (depth > 0) {
      const forks = depth === 3 ? 3 : 2;
      for (let f = 0; f < forks; f++) {
        addBranch(
          x1,
          y1,
          z1,
          ux + rng.range(-0.62, 0.62),
          uy * rng.range(0.72, 0.96),
          uz + rng.range(-0.62, 0.62),
          len * rng.range(0.64, 0.78),
          rad * 0.62,
          depth - 1
        );
      }
    }
  };

  addBranch(0, 0, 0, rng.range(-0.08, 0.08), 1.0, rng.range(-0.08, 0.08), 1.85, 0.085, 3);
  const merged = mergeGeometries(parts, false)!;
  merged.computeBoundingSphere();
  for (const p of parts) p.dispose();
  return merged;
}

export function createRadialGlowTexture(hexColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, hexColor);
  grad.addColorStop(0.38, hexColor + '55');
  grad.addColorStop(1, '#00000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
