import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SeededRNG } from '../core/rng';
import { PropsPhysicsSystem } from '../physics/propsPhysics';
import {
  CityDistrictLayout,
  OrientedBuilding,
  ParkedVoxelCar,
  RoadSplineSpec,
  sampleSplinePoints,
} from '../world/cityLayout';
import { WeatherPreset } from '../world/weatherPresets';

/**
 * Нормалізує будь-яку BufferGeometry до сумісного non-indexed набору атрибутів (position + normal + uv),
 * щоб mergeGeometries() НІКОЛИ не повертав null при змішуванні Box, Cylinder, Cone, Extrude або Icosahedron!
 */
function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv') && pos) {
    const uvs = new Float32Array(pos.count * 2);
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  if (g.getAttribute('color')) {
    g.deleteAttribute('color');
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
 * Ілюстративний рендерер відкритого регіону у Стилі №1 (Painterly Gouache):
 * - Рельєф землі з плавними гуашевими мазками (смарагдово-оливкові фервеї гольф-клубу, пісковик міста, мох лісу, твань боліт)
 * - Плавні 3D-стрічки кривих доріг, де поздовжні мазки пензля природно згинаються вздовж кожного повороту!
 * - Фігурні індиго-калюжі з осіннім листям і теплими золотими відблисками вікон
 * - Чепурні будинки з двосхилими фальцевими дахами: відкритий бокс тюнінг-майстерні з інструментами, затишна раменна з нореном, клубний дім
 * - Піщані бункери-«квасолини», гріни з червоними прапорцями, дерев'яні 3D-трампліни та пробивний білий штакетник!
 */
export class CityDistrictRenderer {
  public group = new THREE.Group();
  private roadAsphaltMat: THREE.MeshStandardMaterial;
  private puddleFillMat: THREE.MeshStandardMaterial;
  private coneInstanced: THREE.InstancedMesh;
  private barrierInstanced: THREE.InstancedMesh;
  private fenceInstanced: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  constructor(layout: CityDistrictLayout, propsSystem: PropsPhysicsSystem, initialWeather: WeatherPreset) {
    // 1. БАЗОВИЙ ГУАШЕВИЙ ЛАНДШАФТ ІЗ ВЕРШИННИМ ЗМІШУВАННЯМ 4 БІОМІВ (1 Draw Call!)
    const terrainSize = layout.halfExtent * 2 + 120;
    const terrainSegs = 160;
    const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs);
    terrainGeo.rotateX(-Math.PI / 2);

    const posAttr = terrainGeo.getAttribute('position');
    const colArr = new Float32Array(posAttr.count * 3);
    const cTmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const wx = posAttr.getX(i);
      const wz = posAttr.getZ(i);

      // Смарагдово-оливковий двотоновий газон Гольф-клубу (як праворуч на ілюстрації №1!)
      const inGolf = wx > 2 && wx < 180 && wz > -52 && wz < 102;
      const inSwamp = wz > 70;
      const inTown = wx < -8 && wz > -172 && wz < 66;

      if (inGolf) {
        const stripe = Math.sin(wx * 0.16 + wz * 0.12) * 0.5 + 0.5;
        cTmp.setHex(0x556f3b).lerp(new THREE.Color(0x74904d), stripe * 0.85);
      } else if (inSwamp) {
        const marshMix = Math.sin(wx * 0.08) * Math.cos(wz * 0.08) * 0.5 + 0.5;
        cTmp.setHex(0x3b4f41).lerp(new THREE.Color(0x4c5e3f), marshMix);
      } else if (inTown) {
        cTmp.setHex(0x8e8679);
      } else {
        // Осінній та сосновий бір Touge
        const forestMix = Math.sin(wx * 0.06 - wz * 0.05) * 0.5 + 0.5;
        cTmp.setHex(0x465938).lerp(new THREE.Color(0x5d683d), forestMix);
      }

      colArr[i * 3 + 0] = cTmp.r;
      colArr[i * 3 + 1] = cTmp.g;
      colArr[i * 3 + 2] = cTmp.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));

    const gouacheGroundTex = createGouacheBrushGroundTexture();
    gouacheGroundTex.wrapS = THREE.RepeatWrapping;
    gouacheGroundTex.wrapT = THREE.RepeatWrapping;
    gouacheGroundTex.repeat.set(46, 46);

    const terrainMat = new THREE.MeshStandardMaterial({
      map: gouacheGroundTex,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // 2. ПЛАВНІ КРИВІ 3D-СТРІЧКИ ДОРІГ (Сланцево-синій гуашевий асфальт + лісовий ґрунт + кам'яна алея!)
    const asphaltTex = createPainterlyRoadTexture();
    asphaltTex.wrapS = THREE.ClampToEdgeWrapping;
    asphaltTex.wrapT = THREE.RepeatWrapping;
    asphaltTex.anisotropy = 8;

    this.roadAsphaltMat = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      roughness: 0.78,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const dirtTex = createPainterlyDirtRoadTexture();
    dirtTex.wrapS = THREE.ClampToEdgeWrapping;
    dirtTex.wrapT = THREE.RepeatWrapping;
    const dirtRoadMat = new THREE.MeshStandardMaterial({
      map: dirtTex,
      roughness: 0.92,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const stoneLaneTex = createPainterlyStoneLaneTexture();
    stoneLaneTex.wrapS = THREE.ClampToEdgeWrapping;
    stoneLaneTex.wrapT = THREE.RepeatWrapping;
    const stoneLaneMat = new THREE.MeshStandardMaterial({
      map: stoneLaneTex,
      roughness: 0.86,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    for (const rSpec of layout.roads) {
      const yLift = rSpec.kind === 'asphalt' ? 0.036 : rSpec.kind === 'stone_lane' ? 0.030 : 0.026;
      const ribbonGeo = buildSplineRibbonGeometry(rSpec, yLift, 18.0);
      const rMat =
        rSpec.kind === 'asphalt'
          ? this.roadAsphaltMat
          : rSpec.kind === 'stone_lane'
            ? stoneLaneMat
            : dirtRoadMat;
      const ribbonMesh = new THREE.Mesh(ribbonGeo, rMat);
      ribbonMesh.receiveShadow = true;
      this.group.add(ribbonMesh);
    }

    // 3. ГОЛЬФ-БУНКЕРИ («КВАСОЛИНИ»), ГРІНИ З ЧЕРВОНИМИ ПРАПОРЦЯМИ, СТАВОК ТА БОЛОТНІ ЗАПЛАВИ
    this.buildBiomesAndGolfDetails(layout);

    // 4. ФІГУРНІ ІНДИГО-КАЛЮЖІ ТА РОЗСИПАНЕ ПОМАРАНЧЕВЕ ОСІННЄ ЛИСТЯ (Візитівка кадру №1!)
    this.puddleFillMat = new THREE.MeshStandardMaterial({
      color: 0x334970,
      roughness: 0.22,
      metalness: 0.14,
    });
    this.buildStylizedPuddlesAndLeaves(layout);

    // 5. МАЛЬОВАНА АРХІТЕКТУРА (Тюнінг-майстерня з інструментами, Раменна з нореном, Міські крамниці, Клубний дім)
    this.buildPainterlyArchitecture(layout);

    // 6. ДЕРЕВА (Пухнасті осінні клени, ярусні сосни, болотні верби й очерет) + 3D-ТРАМПЛІНИ
    this.buildTreesAndRamps(layout);
    this.buildParkedCars(layout.parkedCars);

    // 7. ІНТЕРАКТИВНІ ФІЗИЧНІ ПРОПСИ: ПРОБИВНИЙ БІЛИЙ ШТАКЕТНИК + КОНУСИ + БАР'ЄРИ
    const coneCount = propsSystem.props.filter((p) => p.kind === 'cone').length;
    const barrierCount = propsSystem.props.filter((p) => p.kind === 'barrier').length;
    const fenceCount = propsSystem.props.filter((p) => p.kind === 'picket_fence').length;

    const coneGeo = new THREE.ConeGeometry(0.34, 0.72, 6);
    coneGeo.translate(0, 0.36, 0);
    this.coneInstanced = new THREE.InstancedMesh(
      coneGeo,
      new THREE.MeshStandardMaterial({ color: 0xe66429, roughness: 0.65 }),
      Math.max(1, coneCount)
    );
    this.coneInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coneInstanced.castShadow = true;
    this.group.add(this.coneInstanced);

    const barGeo = new THREE.BoxGeometry(1.5, 0.68, 0.38);
    barGeo.translate(0, 0.34, 0);
    this.barrierInstanced = new THREE.InstancedMesh(
      barGeo,
      new THREE.MeshStandardMaterial({ color: 0xd97724, roughness: 0.72 }),
      Math.max(1, barrierCount)
    );
    this.barrierInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.barrierInstanced.castShadow = true;
    this.group.add(this.barrierInstanced);

    // Білий дерев'яний штакетник з загостреними штахетинами (1:1 як на ілюстрації №1!)
    const fenceGeo = buildWhitePicketFenceSectionGeo();
    this.fenceInstanced = new THREE.InstancedMesh(
      fenceGeo,
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.74, metalness: 0.02 }),
      Math.max(1, fenceCount)
    );
    this.fenceInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fenceInstanced.castShadow = true;
    this.fenceInstanced.receiveShadow = true;
    this.group.add(this.fenceInstanced);

    this.applyWeather(initialWeather);
    propsSystem.dirtyMatrices = true;
    this.syncProps(propsSystem);
  }

  private buildBiomesAndGolfDetails(layout: CityDistrictLayout): void {
    const bunkerLipGeos: THREE.BufferGeometry[] = [];
    const bunkerSandGeos: THREE.BufferGeometry[] = [];
    const greenGeos: THREE.BufferGeometry[] = [];
    const poleGeos: THREE.BufferGeometry[] = [];
    const flagGeos: THREE.BufferGeometry[] = [];
    const cupGeos: THREE.BufferGeometry[] = [];
    const pondRimGeos: THREE.BufferGeometry[] = [];
    const pondWaterGeos: THREE.BufferGeometry[] = [];
    const swampMudGeos: THREE.BufferGeometry[] = [];

    for (const gb of layout.golfBunkers) {
      bunkerLipGeos.push(buildOrganicPatchGeometry(gb.x, gb.z, gb.rx * 1.07, gb.rz * 1.10, gb.yaw, 0.022, true, 28));
      bunkerSandGeos.push(buildOrganicPatchGeometry(gb.x, gb.z - 0.12, gb.rx, gb.rz, gb.yaw, 0.026, true, 28));
    }

    for (const gg of layout.golfGreens) {
      greenGeos.push(buildOrganicPatchGeometry(gg.x, gg.z, gg.rx, gg.rz, gg.yaw, 0.020, false, 28));

      const cup = new THREE.CylinderGeometry(0.18, 0.18, 0.04, 10);
      cup.translate(gg.flagX, 0.028, gg.flagZ);
      cupGeos.push(cup);

      const pole = new THREE.CylinderGeometry(0.045, 0.045, 2.35, 6);
      pole.translate(gg.flagX, 1.18, gg.flagZ);
      poleGeos.push(pole);

      // Трикутний червоний прапорець лунки як на ілюстрації №1!
      const flagShape = new THREE.Shape();
      flagShape.moveTo(0, 0);
      flagShape.lineTo(0.88, -0.22);
      flagShape.lineTo(0, -0.48);
      flagShape.closePath();
      const fg = new THREE.ExtrudeGeometry(flagShape, { depth: 0.03, bevelEnabled: false });
      fg.translate(gg.flagX + 0.03, 2.32, gg.flagZ - 0.015);
      flagGeos.push(fg);
    }

    for (const pd of layout.ponds) {
      pondRimGeos.push(buildOrganicPatchGeometry(pd.x, pd.z, pd.rx * 1.08, pd.rz * 1.08, pd.yaw, 0.022, false, 32));
      pondWaterGeos.push(buildOrganicPatchGeometry(pd.x, pd.z, pd.rx, pd.rz, pd.yaw, 0.028, false, 32));
    }

    for (const sm of layout.swampPools) {
      swampMudGeos.push(buildOrganicPatchGeometry(sm.x, sm.z, sm.rx, sm.rz, sm.yaw, 0.022, true, 26));
    }

    const addBatch = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = false, recv = true) => {
      const m = makeMergedMesh(geos, mat, cast, recv);
      if (m) this.group.add(m);
    };

    addBatch(bunkerLipGeos, new THREE.MeshStandardMaterial({ color: 0xb68f64, roughness: 0.90 }));
    addBatch(bunkerSandGeos, new THREE.MeshStandardMaterial({ color: 0xe3c39a, roughness: 0.86 }));
    addBatch(greenGeos, new THREE.MeshStandardMaterial({ color: 0x7d9954, roughness: 0.85 }));
    addBatch(cupGeos, new THREE.MeshStandardMaterial({ color: 0x222c24, roughness: 0.9 }));
    addBatch(poleGeos, new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 }), true, false);
    addBatch(flagGeos, new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: 0.65, emissive: 0x3b0c08 }), true, false);
    addBatch(pondRimGeos, new THREE.MeshStandardMaterial({ color: 0xa89b82, roughness: 0.9 }));
    addBatch(pondWaterGeos, new THREE.MeshStandardMaterial({ color: 0x2c4d69, roughness: 0.22, metalness: 0.15 }));
    addBatch(swampMudGeos, new THREE.MeshStandardMaterial({ color: 0x453b2a, roughness: 0.34, metalness: 0.08 }));
  }

  private buildStylizedPuddlesAndLeaves(layout: CityDistrictLayout): void {
    const rimGeos: THREE.BufferGeometry[] = [];
    const fillGeos: THREE.BufferGeometry[] = [];
    const glintGeos: THREE.BufferGeometry[] = [];

    for (const pu of layout.puddles) {
      rimGeos.push(buildPuddleBlobGeometry(pu.x, pu.z, pu.rx * 1.07, pu.rz * 1.07, pu.yaw, 0.048));
      fillGeos.push(buildPuddleBlobGeometry(pu.x, pu.z, pu.rx, pu.rz, pu.yaw, 0.051));
      if (pu.warmReflect) {
        // Теплий золотистий відблиск вікна раменної всередині калюжі (як біля тротуару на кадрі №1!)
        glintGeos.push(buildPuddleBlobGeometry(pu.x - 0.35, pu.z - 0.15, pu.rx * 0.42, pu.rz * 0.45, pu.yaw, 0.053));
      }
    }

    const rimMesh = makeMergedMesh(
      rimGeos,
      new THREE.MeshStandardMaterial({ color: 0x253759, roughness: 0.35 }),
      false,
      true
    );
    if (rimMesh) this.group.add(rimMesh);

    const fillMesh = makeMergedMesh(fillGeos, this.puddleFillMat, false, true);
    if (fillMesh) this.group.add(fillMesh);

    const glintMesh = makeMergedMesh(
      glintGeos,
      new THREE.MeshBasicMaterial({ color: 0xeab657, transparent: true, opacity: 0.62, depthWrite: false }),
      false,
      false
    );
    if (glintMesh) this.group.add(glintMesh);

    // Розсипане осіннє помаранчеве листя вздовж бордюрів S-вигину, калюж і дерев!
    const rng = new SeededRNG(77123);
    const leafPositions: { x: number; z: number; rot: number; s: number; hex: number }[] = [];
    const leafColors = [0xd97724, 0xe89238, 0xc75c1c, 0xe0a145];

    for (const pu of layout.puddles) {
      for (let k = 0; k < 5; k++) {
        leafPositions.push({
          x: pu.x + (rng.next() - 0.5) * pu.rx * 2.4,
          z: pu.z + (rng.next() - 0.5) * pu.rz * 2.4,
          rot: rng.range(0, 6.28),
          s: rng.range(0.75, 1.35),
          hex: leafColors[rng.int(0, leafColors.length - 1)],
        });
      }
    }

    // Додаткове листя вздовж стартового S-вигину
    const mainPts = sampleSplinePoints(layout.roads[0], 0.35);
    for (let i = 0; i < Math.min(95, mainPts.length); i += 2) {
      const p = mainPts[i];
      if (Math.abs(p.x) > 45 || Math.abs(p.z) > 45) continue;
      const nx = p.tz;
      const nz = -p.tx;
      for (const side of [-1, 1]) {
        if (rng.next() < 0.65) {
          const off = rng.range(4.4, 6.6) * side;
          leafPositions.push({
            x: p.x + nx * off,
            z: p.z + nz * off,
            rot: rng.range(0, 6.28),
            s: rng.range(0.8, 1.35),
            hex: leafColors[rng.int(0, leafColors.length - 1)],
          });
        }
      }
    }

    const leafGeo = new THREE.PlaneGeometry(0.28, 0.17);
    leafGeo.rotateX(-Math.PI / 2);
    const leafInst = new THREE.InstancedMesh(
      leafGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      Math.max(1, leafPositions.length)
    );
    const col = new THREE.Color();
    for (let i = 0; i < leafPositions.length; i++) {
      const lf = leafPositions[i];
      this.dummy.position.set(lf.x, 0.056, lf.z);
      this.dummy.rotation.set(0, lf.rot, 0);
      this.dummy.scale.setScalar(lf.s);
      this.dummy.updateMatrix();
      leafInst.setMatrixAt(i, this.dummy.matrix);
      col.setHex(lf.hex);
      leafInst.setColorAt(i, col);
    }
    leafInst.instanceMatrix.needsUpdate = true;
    if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
    this.group.add(leafInst);
    this.dummy.scale.set(1, 1, 1);
  }

  private buildPainterlyArchitecture(layout: CityDistrictLayout): void {
    const sidewalkTopGeos: THREE.BufferGeometry[] = [];
    const sidewalkCurbGeos: THREE.BufferGeometry[] = [];
    const creamWallGeos: THREE.BufferGeometry[] = [];
    const cedarWallGeos: THREE.BufferGeometry[] = [];
    const trimSlateGeos: THREE.BufferGeometry[] = [];
    const roofSlateGeos: THREE.BufferGeometry[] = [];
    const darkInteriorGeos: THREE.BufferGeometry[] = [];
    const warmWindowGeos: THREE.BufferGeometry[] = [];
    const norenIndigoGeos: THREE.BufferGeometry[] = [];
    const redToolGeos: THREE.BufferGeometry[] = [];
    const blueToolGeos: THREE.BufferGeometry[] = [];
    const signBoardGeos: THREE.BufferGeometry[] = [];
    const lightPoolGeos: THREE.BufferGeometry[] = [];
    const lanternBulbGeos: THREE.BufferGeometry[] = [];

    const m4 = new THREE.Matrix4();
    const rotM = new THREE.Matrix4();

    const pushLocalGeo = (
      list: THREE.BufferGeometry[],
      geo: THREE.BufferGeometry,
      b: OrientedBuilding,
      lx: number,
      ly: number,
      lz: number,
      extraYaw = 0
    ) => {
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      const wx = b.cx + lx * c + lz * s;
      const wz = b.cz - lx * s + lz * c;
      rotM.makeRotationY(b.yaw + extraYaw);
      m4.copy(rotM).setPosition(wx, ly, wz);
      geo.applyMatrix4(m4);
      list.push(geo);
    };

    for (const b of layout.buildings) {
      const W = b.halfW * 2;
      const D = b.halfD * 2;
      const H = b.height;
      const swW = W + b.sidewalkPad * 2;
      const swD = D + b.sidewalkPad * 2;

      // Тротуар кольору теплого кремового каменю (як під раменною та майстернею на кадрі №1!)
      pushLocalGeo(sidewalkCurbGeos, new THREE.BoxGeometry(swW + 0.28, 0.18, swD + 0.28), b, 0, 0.09, 0);
      pushLocalGeo(sidewalkTopGeos, new THREE.BoxGeometry(swW, 0.22, swD), b, 0, 0.11, 0);

      const baseY = 0.22;

      if (b.archetype === 'workshop') {
        // ВІДКРИТИЙ БОКС ТЮНІНГ-МАЙСТЕРНІ (П-подібні стіни + бетонна підлога + червона й синя інструментальні шафи + шини!)
        const wallT = 0.55;
        // Задня та бокові стіни
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(W, H, wallT), b, 0, baseY + H * 0.5, -b.halfD + wallT * 0.5);
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(wallT, H, D), b, -b.halfW + wallT * 0.5, baseY + H * 0.5, 0);
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(wallT, H, D), b, b.halfW - wallT * 0.5, baseY + H * 0.5, 0);
        // Перемичка над воротами та бічні пілони воріт
        const bayW = W * 0.68;
        const pillarW = (W - bayW) * 0.5;
        const bayH = H * 0.72;
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(pillarW, H, wallT), b, -b.halfW + pillarW * 0.5, baseY + H * 0.5, b.halfD - wallT * 0.5);
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(pillarW, H, wallT), b, b.halfW - pillarW * 0.5, baseY + H * 0.5, b.halfD - wallT * 0.5);
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(bayW, H - bayH, wallT), b, 0, baseY + bayH + (H - bayH) * 0.5, b.halfD - wallT * 0.5);
        // Нижній сланцево-синій цоколь
        pushLocalGeo(trimSlateGeos, new THREE.BoxGeometry(pillarW + 0.06, 0.85, wallT + 0.06), b, -b.halfW + pillarW * 0.5, baseY + 0.42, b.halfD - wallT * 0.5);
        pushLocalGeo(trimSlateGeos, new THREE.BoxGeometry(pillarW + 0.06, 0.85, wallT + 0.06), b, b.halfW - pillarW * 0.5, baseY + 0.42, b.halfD - wallT * 0.5);

        // Світла бетонна підлога всередині боксу майстерні + червона й синя інструментальні шафи на видноті!
        pushLocalGeo(sidewalkTopGeos, new THREE.BoxGeometry(W - 0.5, 0.08, D - 0.5), b, 0, baseY + 0.04, 0);
        pushLocalGeo(redToolGeos, new THREE.BoxGeometry(1.75, 1.45, 0.88), b, -1.25, baseY + 0.74, 0.65);
        pushLocalGeo(blueToolGeos, new THREE.BoxGeometry(1.85, 1.52, 0.88), b, 0.95, baseY + 0.77, 0.75);
        // Сріблясті ручки шухляд інструментальних тумб!
        for (let dr = 0; dr < 3; dr++) {
          pushLocalGeo(signBoardGeos, new THREE.BoxGeometry(1.45, 0.06, 0.06), b, -1.25, baseY + 0.45 + dr * 0.34, 1.11);
          pushLocalGeo(signBoardGeos, new THREE.BoxGeometry(1.55, 0.06, 0.06), b, 0.95, baseY + 0.45 + dr * 0.34, 1.21);
        }
        // Тепла стельова лампа всередині боксу + м'яке світло на підлозі перед воротами
        pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(2.8, 0.14, 0.55), b, 0, baseY + bayH - 0.12, 0.8);
        const bayPool = new THREE.PlaneGeometry(bayW * 1.15, 5.2);
        bayPool.rotateX(-Math.PI / 2);
        pushLocalGeo(lightPoolGeos, bayPool, b, 0, 0.236, b.halfD + 1.4);

        // Стопки шин біля входу в майстерню (ліворуч стопка з 2 шин, праворуч притулена шина!)
        for (let st = 0; st < 2; st++) {
          const tire = new THREE.CylinderGeometry(0.46, 0.46, 0.30, 12);
          pushLocalGeo(darkInteriorGeos, tire, b, -b.halfW - 0.55, baseY + 0.16 + st * 0.31, b.halfD + 0.35);
        }
        const leanTire = new THREE.CylinderGeometry(0.46, 0.46, 0.30, 12);
        leanTire.rotateZ(Math.PI * 0.42);
        pushLocalGeo(darkInteriorGeos, leanTire, b, b.halfW - 0.35, baseY + 0.46, b.halfD + 0.45);
      } else if (b.archetype === 'ramen') {
        // ЗАТИШНА РАМЕННА / ІДЗАКАЯ З ДЕРЕВ'ЯНИМ ФАСАДОМ, ІНДИГО-ШТОРОЮ НОРЕН ТА ТЕПЛИМИ ВІКНАМИ (1:1 кадр №1!)
        pushLocalGeo(cedarWallGeos, new THREE.BoxGeometry(W, H, D), b, 0, baseY + H * 0.5, 0);
        // Міжповерховий карниз
        pushLocalGeo(creamWallGeos, new THREE.BoxGeometry(W + 0.24, 0.24, D + 0.24), b, 0, baseY + H * 0.56, 0);
        // Дерев'яна вивіска раменної на другому ярусі
        pushLocalGeo(signBoardGeos, new THREE.BoxGeometry(W * 0.52, 0.95, 0.18), b, 0, baseY + H * 0.76, b.halfD + 0.10);
        // Три секції синьої тканини «норен» над входом!
        for (const nxOff of [-0.72, 0, 0.72]) {
          pushLocalGeo(norenIndigoGeos, new THREE.BoxGeometry(0.62, 0.92, 0.12), b, nxOff, baseY + 2.18, b.halfD + 0.18);
        }
        // Теплі медові вікна першого й другого поверху з дерев'яними палітурками
        pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(2.15, 1.55, 0.08), b, -W * 0.31, baseY + 1.48, b.halfD + 0.03);
        pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(2.15, 1.55, 0.08), b, W * 0.31, baseY + 1.48, b.halfD + 0.03);
        pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(1.75, 1.35, 0.08), b, 0, baseY + 1.25, b.halfD + 0.03);
        pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(1.55, 1.05, 0.08), b, -W * 0.26, baseY + H * 0.76, -b.halfD - 0.03);
        pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(1.45, 1.05, 0.08), b, -b.halfW - 0.03, baseY + H * 0.76, 0.8);

        // Дерев'яний штендер-меню на тротуарі
        const menuBoard = new THREE.BoxGeometry(0.55, 0.88, 0.42);
        pushLocalGeo(signBoardGeos, menuBoard, b, 1.85, baseY + 0.44, b.halfD + 0.75, 0.2);

        // Скісні золотисті трапеції світла з вікон на кремовому тротуарі (1:1 кадр №1!)
        for (const lxOff of [-W * 0.30, 0, W * 0.30]) {
          const wp = new THREE.PlaneGeometry(2.25, 3.4);
          wp.rotateX(-Math.PI / 2);
          pushLocalGeo(lightPoolGeos, wp, b, lxOff + 0.35, 0.236, b.halfD + 1.55, -0.14);
        }
      } else {
        // Міські крамниці, клубний дім гольф-поля та дерев'яні будинки з теплими вікнами
        const useCedar = b.archetype === 'shack' || (b.wallTint & 0xff) < 0x90;
        pushLocalGeo(useCedar ? cedarWallGeos : creamWallGeos, new THREE.BoxGeometry(W, H, D), b, 0, baseY + H * 0.5, 0);
        pushLocalGeo(trimSlateGeos, new THREE.BoxGeometry(W + 0.10, 0.75, D + 0.10), b, 0, baseY + 0.38, 0);

        // Козирок-маркіза над входом у крамницях і клубному домі
        if (b.archetype === 'shop' || b.archetype === 'clubhouse') {
          const awning = new THREE.BoxGeometry(W * 0.68, 0.22, 1.35);
          awning.rotateX(0.22);
          pushLocalGeo(norenIndigoGeos, awning, b, 0, baseY + 2.45, b.halfD + 0.58);
        }

        const winCols = Math.max(2, Math.floor((W - 1.6) / 2.6));
        for (let c = 0; c < winCols; c++) {
          const wxOff = -((winCols - 1) * 2.5) * 0.5 + c * 2.5;
          pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(1.55, 1.35, 0.08), b, wxOff, baseY + 1.45, b.halfD + 0.04);
          if (H > 5.1) {
            pushLocalGeo(warmWindowGeos, new THREE.BoxGeometry(1.35, 1.05, 0.08), b, wxOff, baseY + 3.65, b.halfD + 0.04);
          }
        }
        const wp = new THREE.PlaneGeometry(W * 0.75, 3.0);
        wp.rotateX(-Math.PI / 2);
        pushLocalGeo(lightPoolGeos, wp, b, 0, 0.236, b.halfD + 1.45);
      }

      // ДВОСХИЛИЙ ФАЛЬЦЕВИЙ ДАХ (Сланцево-синій із кремовою лобовою дошкою та ребрами фальців — візитівка кадру №1!)
      const roofPeakH = Math.min(2.35, W * 0.21);
      const overhangW = b.halfW + 0.58;
      const overhangD = b.halfD + 0.62;
      const gableGeo = buildGableRoofGeometry(overhangW * 2, roofPeakH, overhangD * 2);
      pushLocalGeo(roofSlateGeos, gableGeo, b, 0, baseY + H, 0);

      // Кремова підшивка карнизу по периметру даху
      pushLocalGeo(signBoardGeos, new THREE.BoxGeometry(overhangW * 2 + 0.08, 0.18, overhangD * 2 + 0.08), b, 0, baseY + H - 0.04, 0);

      // Фальцеві ребра вздовж схилів даху
      const slopeLen = Math.hypot(overhangW, roofPeakH);
      const slopeAng = Math.atan2(roofPeakH, overhangW);
      const ribCount = Math.max(4, Math.floor((overhangD * 2) / 1.45));
      for (let ri = 0; ri <= ribCount; ri++) {
        const rz = -overhangD + (ri / ribCount) * (overhangD * 2);
        const ribL = new THREE.BoxGeometry(slopeLen, 0.07, 0.09);
        ribL.rotateZ(slopeAng);
        pushLocalGeo(darkInteriorGeos, ribL, b, -overhangW * 0.5, baseY + H + roofPeakH * 0.5 + 0.04, rz);

        const ribR = new THREE.BoxGeometry(slopeLen, 0.07, 0.09);
        ribR.rotateZ(-slopeAng);
        pushLocalGeo(darkInteriorGeos, ribR, b, overhangW * 0.5, baseY + H + roofPeakH * 0.5 + 0.04, rz);
      }
    }

    // Вигнуті вуличні ліхтарі з теплим медовим світлом (як ліворуч біля майстерні та раменної на кадрі №1!)
    for (const lm of layout.lamps) {
      const pole = new THREE.CylinderGeometry(0.09, 0.12, 4.4, 7);
      pole.translate(lm.x, 2.2, lm.z);
      darkInteriorGeos.push(pole);

      const armSin = Math.sin(lm.yaw);
      const armCos = Math.cos(lm.yaw);
      const arm = new THREE.BoxGeometry(0.10, 0.10, 1.35);
      arm.rotateY(lm.yaw);
      arm.translate(lm.x + armSin * 0.62, 4.35, lm.z + armCos * 0.62);
      darkInteriorGeos.push(arm);

      const shade = new THREE.ConeGeometry(0.36, 0.24, 8);
      shade.translate(lm.x + armSin * 1.18, 4.28, lm.z + armCos * 1.18);
      darkInteriorGeos.push(shade);

      const bulb = new THREE.SphereGeometry(0.22, 8, 6);
      bulb.translate(lm.x + armSin * 1.18, 4.14, lm.z + armCos * 1.18);
      lanternBulbGeos.push(bulb);

      const lPool = new THREE.PlaneGeometry(8.5, 8.5);
      lPool.rotateX(-Math.PI / 2);
      lPool.translate(lm.x + armSin * 1.5, 0.062, lm.z + armCos * 1.5);
      lightPoolGeos.push(lPool);
    }

    const addArch = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, recv = true) => {
      const m = makeMergedMesh(geos, mat, cast, recv);
      if (m) this.group.add(m);
    };

    const cedarTex = createCedarSlatTexture();
    cedarTex.wrapS = THREE.RepeatWrapping;
    cedarTex.wrapT = THREE.RepeatWrapping;
    cedarTex.repeat.set(3, 1);

    addArch(sidewalkCurbGeos, new THREE.MeshStandardMaterial({ color: 0x9b907f, roughness: 0.86 }), false, true);
    addArch(sidewalkTopGeos, new THREE.MeshStandardMaterial({ color: 0xcfc3b0, roughness: 0.84 }), false, true);
    addArch(creamWallGeos, new THREE.MeshStandardMaterial({ color: 0xdfd3c0, roughness: 0.86 }));
    addArch(cedarWallGeos, new THREE.MeshStandardMaterial({ color: 0xb5865c, map: cedarTex, roughness: 0.84 }));
    addArch(trimSlateGeos, new THREE.MeshStandardMaterial({ color: 0x5c6a84, roughness: 0.82 }));
    addArch(roofSlateGeos, new THREE.MeshStandardMaterial({ color: 0x3b4861, roughness: 0.74, metalness: 0.08 }));
    addArch(darkInteriorGeos, new THREE.MeshStandardMaterial({ color: 0x262f40, roughness: 0.82 }));
    addArch(signBoardGeos, new THREE.MeshStandardMaterial({ color: 0xffffff, map: createRamenSignTexture(), roughness: 0.78 }));
    addArch(norenIndigoGeos, new THREE.MeshStandardMaterial({ color: 0x3e446b, roughness: 0.88 }));
    addArch(redToolGeos, new THREE.MeshStandardMaterial({ color: 0xc43533, emissive: 0x380c0b, roughness: 0.52, metalness: 0.12 }));
    addArch(blueToolGeos, new THREE.MeshStandardMaterial({ color: 0x2e4e8c, emissive: 0x0b1630, roughness: 0.52, metalness: 0.12 }));
    addArch(
      warmWindowGeos,
      new THREE.MeshBasicMaterial({ map: createMullionWindowTexture() }),
      false,
      false
    );
    addArch(
      lanternBulbGeos,
      new THREE.MeshBasicMaterial({ color: 0xffd275 }),
      false,
      false
    );
    addArch(
      lightPoolGeos,
      new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture('#ffbe55'),
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      false,
      false
    );
  }

  private buildTreesAndRamps(layout: CityDistrictLayout): void {
    const trunkGeos: THREE.BufferGeometry[] = [];
    const pineTierGeos: THREE.BufferGeometry[] = [];
    const autumnPuffTransforms: { x: number; y: number; z: number; sx: number; sy: number; sz: number; hex: number }[] = [];
    const reedStalkGeos: THREE.BufferGeometry[] = [];

    for (const tr of layout.trees) {
      const s = tr.scale;
      const trunkH = tr.kind === 'pine' ? 2.4 * s : 2.1 * s;
      const trunk = new THREE.CylinderGeometry(0.18 * s, 0.28 * s, trunkH, 6);
      trunk.translate(tr.x, trunkH * 0.5, tr.z);
      trunkGeos.push(trunk);

      if (tr.kind === 'pine') {
        // Три ярусні конуси темно-смарагдової сосни як праворуч на ілюстрації №1!
        for (let tier = 0; tier < 3; tier++) {
          const rad = (2.25 - tier * 0.48) * s;
          const h = (2.65 - tier * 0.25) * s;
          const cone = new THREE.ConeGeometry(rad, h, 7);
          cone.translate(tr.x, (1.85 + tier * 1.38) * s, tr.z);
          pineTierGeos.push(cone);
        }
      } else {
        // Пухнасті мальовані грона осіннього дерева або болотної верби!
        const offsets: [number, number, number, number][] = [
          [0, 3.1, 0, 1.65],
          [-0.85, 2.55, 0.55, 1.22],
          [0.90, 2.65, -0.45, 1.28],
          [0.35, 2.45, 0.85, 1.15],
          [-0.45, 3.45, -0.45, 1.18],
        ];
        for (const [ox, oy, oz, rad] of offsets) {
          autumnPuffTransforms.push({
            x: tr.x + ox * s,
            y: oy * s,
            z: tr.z + oz * s,
            sx: rad * s,
            sy: rad * 0.86 * s,
            sz: rad * s,
            hex: tr.tintHex,
          });
        }
      }
    }

    // Очерет навколо південних болотних заплав!
    const rng = new SeededRNG(55109);
    for (const sm of layout.swampPools) {
      for (let k = 0; k < 18; k++) {
        const ang = (k / 18) * Math.PI * 2 + rng.range(-0.15, 0.15);
        const rx = sm.rx * rng.range(0.82, 1.05);
        const rz = sm.rz * rng.range(0.82, 1.05);
        const c = Math.cos(sm.yaw);
        const s = Math.sin(sm.yaw);
        const lx = Math.cos(ang) * rx;
        const lz = Math.sin(ang) * rz;
        const wx = sm.x + lx * c + lz * s;
        const wz = sm.z - lx * s + lz * c;
        const stalk = new THREE.CylinderGeometry(0.05, 0.07, 1.65, 5);
        stalk.translate(wx, 0.82, wz);
        reedStalkGeos.push(stalk);
      }
    }

    const trunkMesh = makeMergedMesh(
      trunkGeos,
      new THREE.MeshStandardMaterial({ color: 0x3d2b22, roughness: 0.92 }),
      true,
      true
    );
    if (trunkMesh) this.group.add(trunkMesh);

    const pineMesh = makeMergedMesh(
      pineTierGeos,
      new THREE.MeshStandardMaterial({ color: 0x293f32, roughness: 0.86 }),
      true,
      true
    );
    if (pineMesh) this.group.add(pineMesh);

    const reedMesh = makeMergedMesh(
      reedStalkGeos,
      new THREE.MeshStandardMaterial({ color: 0x5c7042, roughness: 0.90 }),
      false,
      false
    );
    if (reedMesh) this.group.add(reedMesh);

    if (autumnPuffTransforms.length > 0) {
      const puffGeo = new THREE.IcosahedronGeometry(1.0, 1);
      const puffInst = new THREE.InstancedMesh(
        puffGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84 }),
        autumnPuffTransforms.length
      );
      puffInst.castShadow = true;
      puffInst.receiveShadow = true;
      const col = new THREE.Color();
      for (let i = 0; i < autumnPuffTransforms.length; i++) {
        const pf = autumnPuffTransforms[i];
        this.dummy.position.set(pf.x, pf.y, pf.z);
        this.dummy.rotation.set(0, (i * 0.7) % 3.14, 0);
        this.dummy.scale.set(pf.sx, pf.sy, pf.sz);
        this.dummy.updateMatrix();
        puffInst.setMatrixAt(i, this.dummy.matrix);
        col.setHex(pf.hex);
        puffInst.setColorAt(i, col);
      }
      puffInst.instanceMatrix.needsUpdate = true;
      if (puffInst.instanceColor) puffInst.instanceColor.needsUpdate = true;
      this.group.add(puffInst);
      this.dummy.scale.set(1, 1, 1);
    }

    // 3D ДЕРЕВ'ЯНІ ТРАМПЛІНИ З ЖОВТИМИ СТРІЛКАМИ-ШЕВРОНАМИ!
    const rampWoodGeos: THREE.BufferGeometry[] = [];
    const rampStripeGeos: THREE.BufferGeometry[] = [];
    const m4 = new THREE.Matrix4();
    const rotM = new THREE.Matrix4();

    for (const r of layout.ramps) {
      rotM.makeRotationY(r.yaw);
      if (r.id === 'golf_pond_bridge_jump') {
        // Двосторонній арковий дерев'яний міст через ставок Гольф-клубу!
        const segs = 12;
        for (let si = 0; si < segs; si++) {
          const u0 = si / segs;
          const u1 = (si + 1) / segs;
          const uMid = (u0 + u1) * 0.5;
          const zLocal = -(uMid - 0.5) * r.length; // вздовж -Z (напрямок розгону)
          const hMid = Math.sin(uMid * Math.PI) * r.height;
          const dh = (Math.sin(u1 * Math.PI) - Math.sin(u0 * Math.PI)) * r.height;
          const dz = r.length / segs;
          const pitch = Math.atan2(dh, dz);

          const plank = new THREE.BoxGeometry(r.width, 0.24, Math.hypot(dz, dh) + 0.06);
          plank.rotateX(pitch);
          plank.translate(0, hMid, zLocal);
          m4.copy(rotM).setPosition(r.x, 0, r.z);
          plank.applyMatrix4(m4);
          rampWoodGeos.push(plank);
        }
      } else {
        // Класичний дерев'яний трамплін (клин вздовж -Z у локальних координатах!)
        const wedgeShape = new THREE.Shape();
        wedgeShape.moveTo(-r.length * 0.5, 0);
        wedgeShape.lineTo(r.length * 0.5, 0);
        wedgeShape.lineTo(r.length * 0.5, r.height);
        wedgeShape.closePath();

        const wedge = new THREE.ExtrudeGeometry(wedgeShape, { depth: r.width, bevelEnabled: false });
        // Extrude уздовж +Z, повертаємо так щоб підйом йшов уздовж -Z (fwd = -Z при yaw = 0)
        wedge.translate(0, 0, -r.width * 0.5);
        wedge.rotateY(Math.PI * 0.5);
        m4.copy(rotM).setPosition(r.x, 0.02, r.z);
        wedge.applyMatrix4(m4);
        rampWoodGeos.push(wedge);

        // Яскраві попереджувальні смуги на кромці трампліна
        const lip = new THREE.BoxGeometry(r.width * 0.92, 0.08, 0.55);
        const pitch = Math.atan2(r.height, r.length);
        lip.rotateX(pitch);
        lip.translate(0, r.height * 0.92 + 0.05, -r.length * 0.42);
        lip.applyMatrix4(m4);
        rampStripeGeos.push(lip);
      }
    }

    const rampMesh = makeMergedMesh(
      rampWoodGeos,
      new THREE.MeshStandardMaterial({ color: 0x8c6440, roughness: 0.84 }),
      true,
      true
    );
    if (rampMesh) this.group.add(rampMesh);

    const stripeMesh = makeMergedMesh(
      rampStripeGeos,
      new THREE.MeshBasicMaterial({ color: 0xfbbf24 }),
      false,
      false
    );
    if (stripeMesh) this.group.add(stripeMesh);
  }

  private buildParkedCars(cars: ParkedVoxelCar[]): void {
    if (cars.length === 0) return;
    const bodyGeos: THREE.BufferGeometry[] = [];
    const cabinGeos: THREE.BufferGeometry[] = [];
    const m4 = new THREE.Matrix4();
    const rotM = new THREE.Matrix4();

    for (const pc of cars) {
      rotM.makeRotationY(pc.yaw);
      const b = new THREE.BoxGeometry(1.76, 0.62, 4.25);
      m4.copy(rotM).setPosition(pc.x, 0.48, pc.z);
      b.applyMatrix4(m4);
      bodyGeos.push(b);

      const c = new THREE.BoxGeometry(1.48, 0.52, 2.05);
      m4.copy(rotM).setPosition(pc.x, 0.98, pc.z + 0.15);
      c.applyMatrix4(m4);
      cabinGeos.push(c);
    }

    const bm = makeMergedMesh(
      bodyGeos,
      new THREE.MeshStandardMaterial({ color: 0x4c648f, roughness: 0.52, metalness: 0.12 }),
      true,
      true
    );
    if (bm) this.group.add(bm);

    const cm = makeMergedMesh(
      cabinGeos,
      new THREE.MeshStandardMaterial({ color: 0x273247, roughness: 0.42 }),
      true,
      false
    );
    if (cm) this.group.add(cm);
  }

  applyWeather(weather: WeatherPreset): void {
    if (weather.isIceMode) {
      this.roadAsphaltMat.color.setHex(0xcbd5e1);
      this.puddleFillMat.color.setHex(0x93c5fd);
      this.puddleFillMat.roughness = 0.12;
    } else if (weather.wetness < 0.2) {
      this.roadAsphaltMat.color.setHex(0xffffff);
      this.puddleFillMat.color.setHex(0x475c82);
      this.puddleFillMat.roughness = 0.45;
    } else {
      this.roadAsphaltMat.color.setHex(0xf1f5f9);
      this.puddleFillMat.color.setHex(0x31476e);
      this.puddleFillMat.roughness = 0.18;
    }
  }

  syncProps(propsSystem: PropsPhysicsSystem): void {
    if (!propsSystem.dirtyMatrices) return;
    propsSystem.dirtyMatrices = false;

    let ci = 0;
    let bi = 0;
    let fi = 0;
    for (let i = 0; i < propsSystem.props.length; i++) {
      const p = propsSystem.props[i];
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rx, p.ry, p.rz);
      this.dummy.updateMatrix();

      if (p.kind === 'cone') {
        this.coneInstanced.setMatrixAt(ci++, this.dummy.matrix);
      } else if (p.kind === 'barrier') {
        this.barrierInstanced.setMatrixAt(bi++, this.dummy.matrix);
      } else {
        this.fenceInstanced.setMatrixAt(fi++, this.dummy.matrix);
      }
    }
    this.coneInstanced.instanceMatrix.needsUpdate = true;
    this.barrierInstanced.instanceMatrix.needsUpdate = true;
    this.fenceInstanced.instanceMatrix.needsUpdate = true;
  }

  updateTimeAndCar(
    _elapsed: number,
    _carX: number,
    _carZ: number,
    _carYaw: number,
    _neonHex = 0x000000,
    _neonStrength = 0
  ): void {
    // Ілюстративні матеріали не потребують дорогих покадрових шейдерних перерахунків!
  }
}

function buildSplineRibbonGeometry(
  spec: RoadSplineSpec,
  yHeight: number,
  uvRepeatLength: number
): THREE.BufferGeometry {
  const vecs = spec.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecs, spec.closed, 'catmullrom', 0.45);
  const totalLen = curve.getLength();
  const segs = Math.max(48, Math.ceil(totalLen / 2.2));
  const halfW = spec.width * 0.5;

  const positions = new Float32Array((segs + 1) * 2 * 3);
  const normals = new Float32Array((segs + 1) * 2 * 3);
  const uvs = new Float32Array((segs + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = spec.closed ? (i % segs) / segs : i / segs;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const tLen = Math.hypot(t.x, t.z) || 1;
    const nx = t.z / tLen;
    const nz = -t.x / tLen;

    const vCoord = (i / segs) * (totalLen / uvRepeatLength);
    const baseV = i * 2;

    positions[baseV * 3 + 0] = p.x - nx * halfW;
    positions[baseV * 3 + 1] = yHeight;
    positions[baseV * 3 + 2] = p.z - nz * halfW;
    normals[baseV * 3 + 1] = 1;
    uvs[baseV * 2 + 0] = 0;
    uvs[baseV * 2 + 1] = vCoord;

    positions[(baseV + 1) * 3 + 0] = p.x + nx * halfW;
    positions[(baseV + 1) * 3 + 1] = yHeight;
    positions[(baseV + 1) * 3 + 2] = p.z + nz * halfW;
    normals[(baseV + 1) * 3 + 1] = 1;
    uvs[(baseV + 1) * 2 + 0] = 1;
    uvs[(baseV + 1) * 2 + 1] = vCoord;

    if (i < segs) {
      const a = baseV;
      const b = baseV + 1;
      const c = baseV + 2;
      const d = baseV + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildOrganicPatchGeometry(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  yaw: number,
  yHeight: number,
  kidneyBend: boolean,
  steps = 28
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const lx = Math.cos(a) * rx;
    let ly = Math.sin(a) * rz;
    if (kidneyBend) {
      ly += 0.24 * rz * (1.0 - (lx * lx) / Math.max(0.5, rx * rx));
    }
    if (i === 0) shape.moveTo(lx, ly);
    else shape.lineTo(lx, ly);
  }
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(yaw);
  geo.translate(cx, yHeight, cz);
  return geo;
}

function buildPuddleBlobGeometry(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  yaw: number,
  yHeight: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const steps = 26;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const wobble = 1.0 + 0.16 * Math.sin(a * 2 + 0.7) + 0.11 * Math.cos(a * 3 - 0.4);
    const lx = Math.cos(a) * rx * wobble;
    const ly = Math.sin(a) * rz * wobble;
    if (i === 0) shape.moveTo(lx, ly);
    else shape.lineTo(lx, ly);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(yaw);
  geo.translate(cx, yHeight, cz);
  return geo;
}

function buildGableRoofGeometry(width: number, peakH: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-width * 0.5, 0);
  shape.lineTo(width * 0.5, 0);
  shape.lineTo(0, peakH);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

function buildWhitePicketFenceSectionGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Дві горизонтальні поперечини вздовж осі Z (довжина секції ~2.05 м)
  const rail1 = new THREE.BoxGeometry(0.08, 0.09, 2.08);
  rail1.translate(0, 0.34, 0);
  parts.push(rail1);

  const rail2 = new THREE.BoxGeometry(0.08, 0.09, 2.08);
  rail2.translate(0, 0.78, 0);
  parts.push(rail2);

  // 7 білих штахет із гострими верхівками!
  const count = 7;
  for (let i = 0; i < count; i++) {
    const zOff = -0.90 + (i / (count - 1)) * 1.80;
    const picket = new THREE.BoxGeometry(0.06, 1.05, 0.13);
    picket.translate(0, 0.525, zOff);
    parts.push(picket);

    const tip = new THREE.ConeGeometry(0.085, 0.16, 4);
    tip.rotateY(Math.PI * 0.25);
    tip.translate(0, 1.12, zOff);
    parts.push(tip);
  }

  const normalized = parts.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false)!;
  for (const p of parts) p.dispose();
  for (const np of normalized) np.dispose();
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

/**
 * Гуашева сланцево-синя текстура асфальту з виразними поздовжніми мазками пензля,
 * слідами траєкторії та світлими кам'яними бордюрами (1:1 референс №1!).
 */
function createPainterlyRoadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(1986);

  // Сланцево-блакитна база (#70809e)
  ctx.fillStyle = '#70809e';
  ctx.fillRect(0, 0, 1024, 1024);

  // Довгі вертикальні гуашеві мазки (оскільки V йде вздовж кривої, вони плавно згинаються з дорогою!)
  const brushPalette = ['#637391', '#7b8ba8', '#8999b6', '#5c6b89', '#7585a3'];
  for (let i = 0; i < 240; i++) {
    const x = 44 + rng.next() * 936;
    const w = 12 + rng.next() * 44;
    ctx.fillStyle = brushPalette[rng.int(0, brushPalette.length - 1)];
    ctx.globalAlpha = 0.28 + rng.next() * 0.26;
    ctx.fillRect(x - w * 0.5, 0, w, 1024);
  }

  // Плавні темніші смуги колії / гуми вздовж траєкторії (як на S-вигині в кадрі №1!)
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = '#4e5c78';
  ctx.fillRect(245, 0, 88, 1024);
  ctx.fillRect(365, 0, 56, 1024);
  ctx.fillRect(605, 0, 84, 1024);
  ctx.fillRect(715, 0, 52, 1024);

  // Світлі бліки вологого гуашевого мазка по центру смуг
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = '#9aaac7';
  ctx.fillRect(482, 0, 58, 1024);
  ctx.fillRect(156, 0, 42, 1024);
  ctx.fillRect(822, 0, 42, 1024);

  // Акуратні кам'яні бордюри по краях дороги (без різкої розмітки — чистий художній стиль!)
  ctx.globalAlpha = 1.0;
  ctx.fillStyle = '#bfb3a0';
  ctx.fillRect(0, 0, 34, 1024);
  ctx.fillRect(990, 0, 34, 1024);
  ctx.fillStyle = '#4a5770';
  ctx.fillRect(34, 0, 10, 1024);
  ctx.fillRect(980, 0, 10, 1024);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPainterlyDirtRoadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#6d7c49';
  ctx.fillRect(0, 0, 512, 512);

  // Дві теплі вохристо-ґрунтові колії з травичкою посередині
  ctx.fillStyle = '#8f6f4d';
  ctx.fillRect(64, 0, 148, 512);
  ctx.fillRect(300, 0, 148, 512);

  ctx.fillStyle = '#a3825e';
  ctx.globalAlpha = 0.45;
  ctx.fillRect(96, 0, 82, 512);
  ctx.fillRect(332, 0, 82, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPainterlyStoneLaneTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#c4b69e';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#b0a189';
  ctx.fillRect(0, 0, 22, 512);
  ctx.fillRect(490, 0, 22, 512);
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = '#d6c9b4';
  ctx.fillRect(180, 0, 152, 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGouacheBrushGroundTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRNG(3312);

  ctx.fillStyle = '#e8ecf0';
  ctx.fillRect(0, 0, 512, 512);

  // 100% безшовне повторення мазків через 9 сусідніх тайлів (нуль видимих квадратних швів на гольф-траві!)
  const tones = ['#dfe5eb', '#f0f4f7', '#d8e0e7', '#e6ecf1'];
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = tones[rng.int(0, tones.length - 1)];
    ctx.globalAlpha = 0.24;
    const x = rng.next() * 512;
    const y = rng.next() * 512;
    const w = 24 + rng.next() * 52;
    const h = 11 + rng.next() * 22;
    for (const ox of [-512, 0, 512]) {
      for (const oy of [-512, 0, 512]) {
        ctx.beginPath();
        ctx.ellipse(x + ox, y + oy, w, h, -0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createMullionWindowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#ffb443');
  grad.addColorStop(0.55, '#ffd778');
  grad.addColorStop(1, '#ffeaa6');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Дерев'яна решітка вікон «сьодзі» як у раменній на ілюстрації №1!
  ctx.fillStyle = '#633f22';
  ctx.fillRect(0, 0, 256, 14);
  ctx.fillRect(0, 242, 256, 14);
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(242, 0, 14, 256);
  for (const x of [85, 170]) ctx.fillRect(x - 5, 0, 10, 256);
  for (const y of [85, 170]) ctx.fillRect(0, y - 5, 256, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRamenSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dec7a4';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#735032';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 120);

  // Піктограма гарячої миски рамену з паличками по центру дерев'яної вивіски!
  ctx.fillStyle = '#5c3c22';
  ctx.beginPath();
  ctx.arc(128, 68, 30, 0, Math.PI, false);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(112, 96, 32, 7);

  ctx.strokeStyle = '#5c3c22';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(118, 66);
  ctx.lineTo(156, 28);
  ctx.moveTo(128, 68);
  ctx.lineTo(166, 36);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCedarSlatTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#9e724b';
  ctx.fillRect(0, 0, 256, 256);

  for (let x = 0; x < 256; x += 16) {
    ctx.fillStyle = x % 32 === 0 ? '#916641' : '#a87b53';
    ctx.fillRect(x, 0, 14, 256);
    ctx.fillStyle = '#6b482c';
    ctx.fillRect(x + 14, 0, 2, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
