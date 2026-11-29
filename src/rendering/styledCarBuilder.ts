import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CAR_CATALOG,
  CarId,
  CarSpec,
  LIVERY_LIST,
  LiveryId,
  PAINT_SWATCHES,
  RIM_STYLES,
  SUSPENSION_INFO,
  TuningConfig,
} from '../vehicles/carCatalog';
import { ArtStyleId } from './artStyles';

export interface BuiltStyledCar {
  bodyMeshes: THREE.Object3D[];
  wheelFL: THREE.Group;
  wheelFR: THREE.Group;
  wheelRL: THREE.Group;
  wheelRR: THREE.Group;
  wheelCoatMats: [
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
  ];
  lowerSplatterMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshBasicMaterial;
  rideBaseY: number;
  disposables: { dispose: () => void }[];
}

function normalizeGeo(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position');
  if (!g.getAttribute('uv') && pos) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  return g;
}

function mergeSafe(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const norm = geos.map(normalizeGeo);
  const merged = mergeGeometries(norm, false);
  for (const g of geos) g.dispose();
  for (const ng of norm) ng.dispose();
  return merged;
}

interface StationProfile {
  z: number;
  uLong: number; // 0 (ніс) .. 1 (корма)
  halfWBottom: number;
  halfWShoulder: number;
  halfWDeck: number;
  yBottom: number;
  yShoulder: number;
  yDeck: number;
  yHoodCenter: number;
}

/**
 * Скульптурний будівельник 5 канонічних авто «Форсажу» у мальованому гуашевому стилі:
 * - НУЛЬ артефактів «смугастого носа» чи рваних трикутників: капот, боковини, дах/стійки та скло
 *   побудовані як окремі автомобільні панелі з власними чистими UV-островами [0..1] та жорсткими ребрами!
 * - Кожне авто (AE86, S15, 1970 Charger R/T, Supra Mk4, Skyline GT-R R34) має свій впізнаваний профіль,
 *   втоплену оптику, інтеркулер / компресор HEMI та характерні задні ліхтарі!
 */
export function buildStyledCar(
  tuning: TuningConfig,
  _styleId: ArtStyleId = 'painterly_gouache'
): BuiltStyledCar {
  const spec = CAR_CATALOG[tuning.carIndex] ?? CAR_CATALOG[1];
  const paint = PAINT_SWATCHES[tuning.paintIndex] ?? PAINT_SWATCHES[0];
  const rimStyle = RIM_STYLES[tuning.rimIndex] ?? RIM_STYLES[0];
  const susp = SUSPENSION_INFO[tuning.suspension];
  const livery: LiveryId = LIVERY_LIST[tuning.liveryIndex ?? 0] ?? 'clean';

  const disposables: { dispose: () => void }[] = [];
  const bodyMeshes: THREE.Object3D[] = [];

  const wideBonus = tuning.aeroStage === 3 ? 0.14 : tuning.aeroStage === 2 ? 0.06 : 0;
  const W = spec.width + wideBonus;
  const L = spec.length;
  const halfL = L * 0.5;
  const rideBaseY = Math.max(0.06, spec.groundClearance + susp.rideDelta);

  const frontZ = -L * 0.295;
  const rearZ = L * 0.295;
  const wheelR = 0.285 * spec.wheelScale;
  const wheelW = (0.22 + (tuning.aeroStage >= 2 ? 0.035 : 0)) * spec.wheelScale;

  // Чи має капот бути суцільно карбоновим (100% площі капота від фар до лобового скла!)
  const hasCarbonHood =
    livery === 'carbon_hood' ||
    livery === 'tokyo_tear' ||
    (spec.id === 'ae86' && tuning.paintIndex === 3 && livery !== 'clean');

  // 1. ФІЗИЧНІ АВТОМОБІЛЬНІ МАТЕРІАЛИ ДЛЯ НІЧНОГО СВІТЛА ЛІСУ, ФАР І ЧЕРВОНИХ СТОПІВ (без мультяшного контуру!)
  const sideTex = createSidePanelGouacheTexture(spec.id, paint.bodyHex, paint.accentHex, livery);
  const topTex = createTopDeckGouacheTexture(spec.id, paint.bodyHex, paint.accentHex, livery, false);
  const hoodTex = createTopDeckGouacheTexture(spec.id, paint.bodyHex, paint.accentHex, livery, hasCarbonHood);
  const glassTex = createGouacheWindowTexture();
  disposables.push(sideTex, topTex, hoodTex, glassTex);

  const sideBodyMat = new THREE.MeshStandardMaterial({
    map: sideTex,
    roughness: 0.28,
    metalness: 0.36,
  });
  const topBodyMat = new THREE.MeshStandardMaterial({
    map: topTex,
    roughness: 0.24,
    metalness: 0.42,
  });
  const hoodPanelMat = new THREE.MeshStandardMaterial({
    map: hoodTex,
    roughness: hasCarbonHood ? 0.46 : 0.25,
    metalness: hasCarbonHood ? 0.22 : 0.40,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    map: glassTex,
    roughness: 0.12,
    metalness: 0.35,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x141821,
    roughness: 0.68,
    metalness: 0.16,
  });
  const chromeMetalMat = new THREE.MeshStandardMaterial({
    color: 0xdbe4f0,
    roughness: 0.18,
    metalness: 0.78,
  });
  const redAccentMat = new THREE.MeshStandardMaterial({
    color: 0xc92a2a,
    roughness: 0.35,
    metalness: 0.32,
  });
  const lowerSplatterMat = new THREE.MeshStandardMaterial({
    color: 0x3b2c1e,
    roughness: 0.88,
    metalness: 0.02,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const headLightMat = new THREE.MeshBasicMaterial({
    color: 0xfff3d1,
  });
  const amberSignalMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff1e2d });

  disposables.push(
    sideBodyMat,
    topBodyMat,
    hoodPanelMat,
    glassMat,
    darkTrimMat,
    chromeMetalMat,
    redAccentMat,
    lowerSplatterMat,
    headLightMat,
    amberSignalMat,
    tailLightMat
  );

  // 2. ПРОФІЛЬ СТАНЦІЙ КУЗОВА ПІД КОНКРЕТНУ МОДЕЛЬ АВТО!
  const zNoseSeam = -halfL; // Капот доходить до самого переднього краю носа — НУЛЬ сторонніх смужок спереду!
  const zCowl = -halfL * 0.24 + (spec.id === 'charger' ? 0.16 : 0);
  const zRoofFront = zCowl + (spec.id === 'charger' ? 0.42 : 0.54);
  const zRoofRear =
    spec.id === 'ae86'
      ? halfL * 0.32
      : spec.id === 'supra'
        ? halfL * 0.24
        : spec.id === 'charger'
          ? halfL * 0.28
          : halfL * 0.26;
  const zRearGlassEnd =
    spec.id === 'ae86'
      ? halfL * 0.84 // довгий похилий ліфтбек AE86!
      : spec.id === 'supra'
        ? halfL * 0.74
        : halfL * 0.64;

  const stations = buildModelStations(spec, W, L, rideBaseY, frontZ, rearZ, wheelR, tuning.aeroStage);

  // 3. ЗБИРАЄМО ЧИСТІ ОКРЕМІ ПАНЕЛІ КУЗОВА БЕЗ РОЗРИВІВ UV!
  const { sideGeo, hoodGeo, deckGeo, hullOutlineGeo } = buildSplitBodyPanels(
    stations,
    spec,
    W,
    L,
    rideBaseY,
    zNoseSeam,
    zCowl,
    zRoofFront,
    zRoofRear,
    zRearGlassEnd
  );

  disposables.push(sideGeo, hoodGeo, deckGeo, hullOutlineGeo);

  const sideMesh = new THREE.Mesh(sideGeo, sideBodyMat);
  sideMesh.castShadow = true;
  sideMesh.receiveShadow = true;

  const hoodMesh = new THREE.Mesh(hoodGeo, hoodPanelMat);
  hoodMesh.castShadow = true;
  hoodMesh.receiveShadow = true;

  const deckMesh = new THREE.Mesh(deckGeo, topBodyMat);
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;

  // Нижній пояс налипання снігу / грязюки вздовж порогів і крил авто!
  const splatterBox = new THREE.BoxGeometry(W * 0.99, 0.20, L * 0.92);
  splatterBox.translate(0, rideBaseY + 0.11, 0);
  disposables.push(splatterBox);
  const splatterMesh = new THREE.Mesh(splatterBox, lowerSplatterMat);

  bodyMeshes.push(sideMesh, hoodMesh, deckMesh, splatterMesh);

  // 4. КАБІНА: СТІЙКИ ДАХУ + МАЛЬОВАНЕ ГУАШЕВЕ СКЛО ІЗ НАХИЛОМ TUMBLEHOME
  const { pillarsGeo, glassPanelGeo, trimWindowGeo } = buildCabinGreenhouse(
    spec,
    W,
    rideBaseY,
    zCowl,
    zRoofFront,
    zRoofRear,
    zRearGlassEnd
  );
  disposables.push(pillarsGeo, glassPanelGeo, trimWindowGeo);

  const pillarsMesh = new THREE.Mesh(pillarsGeo, paint.roofHex === paint.bodyHex ? topBodyMat : darkTrimMat);
  pillarsMesh.castShadow = true;
  const glassMesh = new THREE.Mesh(glassPanelGeo, glassMat);
  const winTrimMesh = new THREE.Mesh(trimWindowGeo, darkTrimMat);
  bodyMeshes.push(pillarsMesh, glassMesh, winTrimMesh);

  // 5. ХАРАКТЕРНА ОПТИКА, ІНТЕРКУЛЕР FMIC, НАГНІТАЧ CHARGER ТА СПОЙЛЕРИ КОЖНОЇ МОДЕЛІ!
  const trimParts: THREE.BufferGeometry[] = [];
  const chromeParts: THREE.BufferGeometry[] = [];
  const headParts: THREE.BufferGeometry[] = [];
  const amberParts: THREE.BufferGeometry[] = [];
  const tailParts: THREE.BufferGeometry[] = [];
  const redMetalParts: THREE.BufferGeometry[] = [];

  appendSignatureModelDetails(
    spec,
    W,
    L,
    rideBaseY,
    tuning,
    zCowl,
    zRearGlassEnd,
    trimParts,
    chromeParts,
    headParts,
    amberParts,
    tailParts,
    redMetalParts
  );

  const addDetailBatch = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = false) => {
    const mg = mergeSafe(geos);
    if (!mg) return;
    disposables.push(mg);
    const m = new THREE.Mesh(mg, mat);
    m.castShadow = cast;
    bodyMeshes.push(m);
  };

  addDetailBatch(trimParts, darkTrimMat, true);
  addDetailBatch(chromeParts, chromeMetalMat, true);
  addDetailBatch(redMetalParts, redAccentMat, true);
  addDetailBatch(headParts, headLightMat, false);
  addDetailBatch(amberParts, amberSignalMat, false);
  addDetailBatch(tailParts, tailLightMat, false);

  // 6. КОЛЕСА З ГЛИБОКОЮ ПОЛИЦЕЮ, СУПОРТАМИ Й ЛЕГКИМ СТЕНС-РОЗВАЛОМ
  const camber = tuning.suspension === 'stance' ? 0.085 : tuning.suspension === 'street' ? 0.035 : 0.0;
  const trackX = W * 0.465;

  const wFL = buildConcaveWheel(wheelR, wheelW, rimStyle.hex, true, camber, disposables);
  const wFR = buildConcaveWheel(wheelR, wheelW, rimStyle.hex, false, camber, disposables);
  const wRL = buildConcaveWheel(wheelR, wheelW, rimStyle.hex, true, camber, disposables);
  const wRR = buildConcaveWheel(wheelR, wheelW, rimStyle.hex, false, camber, disposables);

  wFL.group.position.set(-trackX, wheelR, frontZ);
  wFR.group.position.set(trackX, wheelR, frontZ);
  wRL.group.position.set(-trackX, wheelR, rearZ);
  wRR.group.position.set(trackX, wheelR, rearZ);

  return {
    bodyMeshes,
    wheelFL: wFL.group,
    wheelFR: wFR.group,
    wheelRL: wRL.group,
    wheelRR: wRR.group,
    wheelCoatMats: [wFL.coatMat, wFR.coatMat, wRL.coatMat, wRR.coatMat],
    lowerSplatterMat,
    tailLightMat,
    rideBaseY,
    disposables,
  };
}

function buildModelStations(
  spec: CarSpec,
  W: number,
  L: number,
  rideY: number,
  frontZ: number,
  rearZ: number,
  wheelR: number,
  aeroStage: number
): StationProfile[] {
  const count = 38;
  const halfL = L * 0.5;
  const baseHalfW = W * 0.5;
  const H = spec.chassisHeight;
  const out: StationProfile[] = [];

  for (let i = 0; i <= count; i++) {
    const u = i / count; // 0 = самий перед, 1 = самий зад
    const z = -halfL + u * L;

    // Плавне звуження кузова в плані до носа й корми (plan-view taper)
    let planScale = 1.0;
    if (u < 0.16) {
      const t = u / 0.16;
      const minFront = spec.id === 'charger' || spec.id === 'r34' ? 0.87 : 0.78;
      planScale = minFront + (1 - minFront) * Math.sin(t * Math.PI * 0.5);
    } else if (u > 0.86) {
      const t = (u - 0.86) / 0.14;
      const minRear = spec.id === 'charger' || spec.id === 'r34' ? 0.90 : 0.84;
      planScale = 1.0 - (1 - minRear) * (t * t);
    }

    // М'язисті розширення колісних арок (fender blisters / coke-bottle hip)
    const dFront = Math.abs(z - frontZ) / (wheelR * 1.48);
    const dRear = Math.abs(z - rearZ) / (wheelR * 1.54);
    const archFlareStrength = (spec.id === 's15' || spec.id === 'r34' ? 0.055 : 0.042) + aeroStage * 0.014;
    let blister = 0;
    if (dFront < 1.0) blister = Math.max(blister, Math.cos(dFront * Math.PI * 0.5) * archFlareStrength);
    if (dRear < 1.0) blister = Math.max(blister, Math.cos(dRear * Math.PI * 0.5) * archFlareStrength * 1.12);

    // Виріз нижньої кромки порога під колісні арки!
    let wheelWellCutY = 0;
    const wCutF = Math.abs(z - frontZ) / (wheelR * 1.12);
    const wCutR = Math.abs(z - rearZ) / (wheelR * 1.12);
    if (wCutF < 1.0) wheelWellCutY = Math.sqrt(1 - wCutF * wCutF) * wheelR * 0.72;
    if (wCutR < 1.0) wheelWellCutY = Math.max(wheelWellCutY, Math.sqrt(1 - wCutR * wCutR) * wheelR * 0.72);

    // Реалістична автомобільна висота крила над колесом (~0.64 м), щоб колеса НІКОЛИ не пробивали верх крила!
    const beltlineH = H + 0.12;
    let noseDrop = 0;
    if (u < 0.26) {
      const nt = 1.0 - u / 0.26;
      if (spec.id === 'ae86') noseDrop = Math.pow(nt, 1.6) * 0.14;
      else if (spec.id === 's15') noseDrop = Math.pow(nt, 1.7) * 0.13;
      else if (spec.id === 'supra') noseDrop = Math.pow(nt, 1.8) * 0.12;
      else if (spec.id === 'r34') noseDrop = Math.pow(nt, 2.2) * 0.08;
      else noseDrop = Math.pow(nt, 2.5) * 0.05;
    }

    let hipKick = 0;
    if (u > 0.58 && (spec.id === 'charger' || spec.id === 'supra')) {
      hipKick = Math.sin(((u - 0.58) / 0.42) * Math.PI) * 0.045;
    }

    const lipDrop = aeroStage >= 1 && (u < 0.12 || u > 0.88 || (u > 0.28 && u < 0.72)) ? 0.025 : 0;
    const yBottom = Math.max(0.05, rideY - lipDrop + wheelWellCutY);
    const yDeck = rideY + beltlineH - noseDrop + hipKick;
    const yShoulder = yDeck - 0.10;
    const yHoodCenter = yDeck + (spec.id === 'supra' ? 0.032 : 0.022);

    const halfWShoulder = baseHalfW * planScale + blister;
    const halfWBottom = halfWShoulder * 0.93;
    const halfWDeck = halfWShoulder * 0.88;

    out.push({
      z,
      uLong: u,
      halfWBottom,
      halfWShoulder,
      halfWDeck,
      yBottom,
      yShoulder,
      yDeck,
      yHoodCenter,
    });
  }
  return out;
}

function buildSplitBodyPanels(
  stations: StationProfile[],
  spec: CarSpec,
  _W: number,
  L: number,
  _rideY: number,
  zNoseSeam: number,
  zCowl: number,
  _zRoofFront: number,
  _zRoofRear: number,
  zRearGlassEnd: number
): {
  sideGeo: THREE.BufferGeometry;
  hoodGeo: THREE.BufferGeometry;
  deckGeo: THREE.BufferGeometry;
  hullOutlineGeo: THREE.BufferGeometry;
} {
  const sideTris: number[] = [];
  const sideUvs: number[] = [];

  const hoodTris: number[] = [];
  const hoodUvs: number[] = [];

  const deckTris: number[] = [];
  const deckUvs: number[] = [];

  const pushQuad = (
    posArr: number[],
    uvArr: number[],
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
    dx: number, dy: number, dz: number, du: number, dv: number
  ) => {
    posArr.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvArr.push(au, av, bu, bv, cu, cv);
    posArr.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
    uvArr.push(au, av, cu, cv, du, dv);
  };

  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];

    // 1. ПРАВА БОКОВИНА (+X) — нижня площина (Bottom -> Shoulder) та верхній скіс крила (Shoulder -> Deck)
    // Розділені квади після computeVertexNormals на окремих смугах або non-indexed дають ЧІТКЕ штамповане ребро!
    pushQuad(
      sideTris, sideUvs,
      s0.halfWBottom, s0.yBottom, s0.z, s0.uLong, 0.04,
      s0.halfWShoulder, s0.yShoulder, s0.z, s0.uLong, 0.62,
      s1.halfWShoulder, s1.yShoulder, s1.z, s1.uLong, 0.62,
      s1.halfWBottom, s1.yBottom, s1.z, s1.uLong, 0.04
    );
    pushQuad(
      sideTris, sideUvs,
      s0.halfWShoulder, s0.yShoulder, s0.z, s0.uLong, 0.64,
      s0.halfWDeck, s0.yDeck, s0.z, s0.uLong, 0.96,
      s1.halfWDeck, s1.yDeck, s1.z, s1.uLong, 0.96,
      s1.halfWShoulder, s1.yShoulder, s1.z, s1.uLong, 0.64
    );

    // 2. ЛІВА БОКОВИНА (-X)
    pushQuad(
      sideTris, sideUvs,
      -s1.halfWBottom, s1.yBottom, s1.z, s1.uLong, 0.04,
      -s1.halfWShoulder, s1.yShoulder, s1.z, s1.uLong, 0.62,
      -s0.halfWShoulder, s0.yShoulder, s0.z, s0.uLong, 0.62,
      -s0.halfWBottom, s0.yBottom, s0.z, s0.uLong, 0.04
    );
    pushQuad(
      sideTris, sideUvs,
      -s1.halfWShoulder, s1.yShoulder, s1.z, s1.uLong, 0.64,
      -s1.halfWDeck, s1.yDeck, s1.z, s1.uLong, 0.96,
      -s0.halfWDeck, s0.yDeck, s0.z, s0.uLong, 0.96,
      -s0.halfWShoulder, s0.yShoulder, s0.z, s0.uLong, 0.64
    );

    // 3. ВЕРХНІ ГОРИЗОНТАЛЬНІ ПАНЕЛІ: КАПОТ (між носом і жабо zCowl) ТА БАГАЖНИК / НОСОВА КРОМКА!
    const zMid = (s0.z + s1.z) * 0.5;
    const isHoodZone = zMid >= zNoseSeam && zMid <= zCowl;
    const targetPos = isHoodZone ? hoodTris : deckTris;
    const targetUv = isHoodZone ? hoodUvs : deckUvs;

    const v0 = isHoodZone
      ? Math.max(0, Math.min(1, (s0.z - zNoseSeam) / Math.max(0.2, zCowl - zNoseSeam)))
      : s0.uLong;
    const v1 = isHoodZone
      ? Math.max(0, Math.min(1, (s1.z - zNoseSeam) / Math.max(0.2, zCowl - zNoseSeam)))
      : s1.uLong;

    // Не перекриваємо зону під склом тільки там, де немає потреби, але лишаємо суцільну полицю під кабіною для герметичності!
    void zRearGlassEnd;
    void L;
    void spec;

    // Ліва половина капота/деки (-halfWDeck -> 0)
    pushQuad(
      targetPos, targetUv,
      -s0.halfWDeck, s0.yDeck, s0.z, 0.0, v0,
      -s1.halfWDeck, s1.yDeck, s1.z, 0.0, v1,
      0, s1.yHoodCenter, s1.z, 0.5, v1,
      0, s0.yHoodCenter, s0.z, 0.5, v0
    );
    // Права половина капота/деки (0 -> +halfWDeck)
    pushQuad(
      targetPos, targetUv,
      0, s0.yHoodCenter, s0.z, 0.5, v0,
      0, s1.yHoodCenter, s1.z, 0.5, v1,
      s1.halfWDeck, s1.yDeck, s1.z, 1.0, v1,
      s0.halfWDeck, s0.yDeck, s0.z, 1.0, v0
    );
  }

  // Передня панель бампера (закриває ніс спереду на stations[0])
  const sf = stations[0];
  pushQuad(
    sideTris, sideUvs,
    sf.halfWBottom, sf.yBottom, sf.z, 0.02, 0.05,
    -sf.halfWBottom, sf.yBottom, sf.z, 0.02, 0.05,
    -sf.halfWDeck, sf.yDeck, sf.z, 0.02, 0.90,
    sf.halfWDeck, sf.yDeck, sf.z, 0.02, 0.90
  );

  // Задня панель корми (закриває корму на stations[last])
  const sr = stations[stations.length - 1];
  pushQuad(
    sideTris, sideUvs,
    -sr.halfWBottom, sr.yBottom, sr.z, 0.98, 0.05,
    sr.halfWBottom, sr.yBottom, sr.z, 0.98, 0.05,
    sr.halfWDeck, sr.yDeck, sr.z, 0.98, 0.90,
    -sr.halfWDeck, sr.yDeck, sr.z, 0.98, 0.90
  );

  const makePanelGeo = (pos: number[], uv: number[]): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  };

  const sideGeo = makePanelGeo(sideTris, sideUvs);
  const hoodGeo = makePanelGeo(hoodTris, hoodUvs);
  const deckGeo = makePanelGeo(deckTris, deckUvs);

  // Зовнішній тонкий інк-силует кузова (BackSide роздутий на 1.6 см)
  const hullClone = mergeSafe([sideGeo.clone(), hoodGeo.clone(), deckGeo.clone()])!;
  const hPos = hullClone.getAttribute('position');
  const hNorm = hullClone.getAttribute('normal');
  for (let k = 0; k < hPos.count; k++) {
    hPos.setXYZ(
      k,
      hPos.getX(k) + hNorm.getX(k) * 0.017,
      hPos.getY(k) + hNorm.getY(k) * 0.017,
      hPos.getZ(k) + hNorm.getZ(k) * 0.017
    );
  }

  return { sideGeo, hoodGeo, deckGeo, hullOutlineGeo: hullClone };
}

function buildCabinGreenhouse(
  spec: CarSpec,
  W: number,
  rideY: number,
  zCowl: number,
  zRoofFront: number,
  zRoofRear: number,
  zRearGlassEnd: number
): {
  pillarsGeo: THREE.BufferGeometry;
  glassPanelGeo: THREE.BufferGeometry;
  trimWindowGeo: THREE.BufferGeometry;
} {
  const ySill = rideY + spec.chassisHeight + 0.125;
  const cabinH = spec.id === 'charger' ? 0.37 : spec.id === 'ae86' || spec.id === 'r34' ? 0.40 : 0.36;
  const yRoof = ySill + cabinH;

  const sillHalfW = W * 0.425;
  const roofHalfW = W * 0.345; // фірмовий завал бокових вікон всередину (tumblehome)!

  const roofParts: THREE.BufferGeometry[] = [];
  const glassTris: number[] = [];
  const glassUvs: number[] = [];
  const trimParts: THREE.BufferGeometry[] = [];

  const pushQuad = (
    posArr: number[],
    uvArr: number[],
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
    dx: number, dy: number, dz: number, du: number, dv: number
  ) => {
    posArr.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvArr.push(au, av, bu, bv, cu, cv);
    posArr.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
    uvArr.push(au, av, cu, cv, du, dv);
  };

  // Дах із легкою опуклістю
  const roofLen = zRoofRear - zRoofFront;
  const roofPanel = new THREE.BoxGeometry(roofHalfW * 2 + 0.04, 0.045, roofLen + 0.06);
  roofPanel.translate(0, yRoof, (zRoofFront + zRoofRear) * 0.5);
  roofParts.push(roofPanel);

  // Акуратні нахилені стійки А та С (побудовані за точними векторами між основою та дахом!)
  for (const side of [-1, 1]) {
    roofParts.push(
      buildStrutBetween(
        side * sillHalfW, ySill, zCowl,
        side * roofHalfW, yRoof, zRoofFront,
        0.065, 0.065
      )
    );
    roofParts.push(
      buildStrutBetween(
        side * roofHalfW, yRoof, zRoofRear,
        side * sillHalfW * 0.96, ySill, zRearGlassEnd,
        0.11, 0.075
      )
    );
    // Тонка чорна середня стійка B
    const zMidB = zRoofFront * 0.42 + zRoofRear * 0.58;
    trimParts.push(
      buildStrutBetween(
        side * (sillHalfW - 0.01), ySill, zMidB + 0.06,
        side * (roofHalfW - 0.01), yRoof, zMidB,
        0.045, 0.035
      )
    );
  }

  // ГУАШЕВІ ВІКНА (втоплені на 1.5 см усередину рамок стійок!)
  const inS = 0.016;
  // Лобове скло (дивиться вперед-вгору)
  pushQuad(
    glassTris, glassUvs,
    sillHalfW - inS, ySill, zCowl + inS, 0, 0,
    -(sillHalfW - inS), ySill, zCowl + inS, 1, 0,
    -(roofHalfW - inS), yRoof - 0.01, zRoofFront + inS, 1, 1,
    roofHalfW - inS, yRoof - 0.01, zRoofFront + inS, 0, 1
  );

  // Заднє скло (фастбек / ліфтбек)
  pushQuad(
    glassTris, glassUvs,
    -(sillHalfW * 0.95 - inS), ySill, zRearGlassEnd - inS, 0, 0,
    sillHalfW * 0.95 - inS, ySill, zRearGlassEnd - inS, 1, 0,
    roofHalfW - inS, yRoof - 0.01, zRoofRear - inS, 1, 1,
    -(roofHalfW - inS), yRoof - 0.01, zRoofRear - inS, 0, 1
  );

  // Праве бокове скло (+X)
  pushQuad(
    glassTris, glassUvs,
    sillHalfW - inS, ySill, zCowl + 0.04, 0, 0,
    roofHalfW - inS, yRoof - 0.015, zRoofFront + 0.03, 0, 1,
    roofHalfW - inS, yRoof - 0.015, zRoofRear - 0.03, 1, 1,
    sillHalfW * 0.96 - inS, ySill, zRearGlassEnd - 0.04, 1, 0
  );

  // Ліве бокове скло (-X)
  pushQuad(
    glassTris, glassUvs,
    -(sillHalfW * 0.96 - inS), ySill, zRearGlassEnd - 0.04, 0, 0,
    -(roofHalfW - inS), yRoof - 0.015, zRoofRear - 0.03, 0, 1,
    -(roofHalfW - inS), yRoof - 0.015, zRoofFront + 0.03, 1, 1,
    -(sillHalfW - inS), ySill, zCowl + 0.04, 1, 0
  );

  // Нижня чорна планка жабо двірників перед лобовим склом
  const cowlStrip = new THREE.BoxGeometry(sillHalfW * 1.94, 0.03, 0.09);
  cowlStrip.translate(0, ySill + 0.01, zCowl);
  trimParts.push(cowlStrip);

  const glassPanelGeo = new THREE.BufferGeometry();
  glassPanelGeo.setAttribute('position', new THREE.Float32BufferAttribute(glassTris, 3));
  glassPanelGeo.setAttribute('uv', new THREE.Float32BufferAttribute(glassUvs, 2));
  glassPanelGeo.computeVertexNormals();

  return {
    pillarsGeo: mergeSafe(roofParts)!,
    glassPanelGeo,
    trimWindowGeo: mergeSafe(trimParts)!,
  };
}

function buildStrutBetween(
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  widthZ: number, thickX: number
): THREE.BufferGeometry {
  const p0 = new THREE.Vector3(x0, y0, z0);
  const p1 = new THREE.Vector3(x1, y1, z1);
  const len = p0.distanceTo(p1);
  const mid = p0.clone().add(p1).multiplyScalar(0.5);
  const dir = p1.clone().sub(p0).normalize();

  const geo = new THREE.BoxGeometry(thickX, len, widthZ);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m);
  return geo;
}

function appendSignatureModelDetails(
  spec: CarSpec,
  W: number,
  L: number,
  rideY: number,
  tuning: TuningConfig,
  zCowl: number,
  zRearGlassEnd: number,
  trimParts: THREE.BufferGeometry[],
  chromeParts: THREE.BufferGeometry[],
  headParts: THREE.BufferGeometry[],
  amberParts: THREE.BufferGeometry[],
  tailParts: THREE.BufferGeometry[],
  redMetalParts: THREE.BufferGeometry[]
): void {
  const halfL = L * 0.5;
  const H = spec.chassisHeight;
  const beltH = H + 0.12;
  const frontNoseY = rideY + beltH * 0.58;
  const rearTailY = rideY + beltH * 0.72;

  // Бокові аеро-дзеркала заднього виду на рівні основи стійок А
  for (const side of [-1, 1]) {
    const mir = new THREE.BoxGeometry(0.16, 0.075, 0.13);
    mir.translate(side * (W * 0.44), rideY + beltH + 0.04, zCowl + 0.16);
    trimParts.push(mir);
  }

  // Сплітер переднього бампера та задній дифузор
  if (tuning.aeroStage >= 1) {
    const fLip = new THREE.BoxGeometry(W * 0.84, 0.042, 0.22);
    fLip.translate(0, rideY - 0.01, -halfL + 0.06);
    trimParts.push(fLip);

    const rDiff = new THREE.BoxGeometry(W * 0.78, 0.09, 0.16);
    rDiff.translate(0, rideY + 0.04, halfL - 0.03);
    trimParts.push(rDiff);
  }

  // Темна паща повітрозабірника в бампері + втоплений алюмінієвий інтеркулер FMIC з решіткою
  if (spec.id !== 'charger' && (tuning.engineLevel >= 2 || spec.id === 'r34' || spec.id === 'supra' || spec.id === 's15')) {
    const mouth = new THREE.BoxGeometry(W * 0.48, 0.17, 0.09);
    mouth.translate(0, rideY + 0.14, -halfL + 0.015);
    trimParts.push(mouth);

    const fmic = new THREE.BoxGeometry(W * 0.34, 0.11, 0.04);
    fmic.translate(0, rideY + 0.14, -halfL - 0.018);
    chromeParts.push(fmic);

    // Тонка темна перемичка у пащі бампера поверх FMIC, щоб він читався як радіатор у ніші, а не біла табличка!
    const slat = new THREE.BoxGeometry(W * 0.36, 0.022, 0.05);
    slat.translate(0, rideY + 0.14, -halfL - 0.022);
    trimParts.push(slat);
  }

  // ІНДИВІДУАЛЬНЕ «ОБЛИЧЧЯ», КОРМА ТА ЕКСКЛЮЗИВНІ ДЕТАЛІ КОЖНОЇ МОДЕЛІ:
  if (spec.id === 'charger') {
    // DOM'S 1970 CHARGER R/T: широка хромована рамка решітки + глибока чорна паща + компресор BDS V8 з 3 червоними заслінками!
    const chromeSurround = new THREE.BoxGeometry(W * 0.88, 0.25, 0.10);
    chromeSurround.translate(0, frontNoseY, -halfL - 0.01);
    chromeParts.push(chromeSurround);

    const blackCavity = new THREE.BoxGeometry(W * 0.80, 0.18, 0.08);
    blackCavity.translate(0, frontNoseY, -halfL - 0.03);
    trimParts.push(blackCavity);

    // Приховані теплі подвійні фари всередині решітки Charger
    for (const sx of [-1, 1]) {
      const hl = new THREE.CylinderGeometry(0.072, 0.072, 0.04, 10);
      hl.rotateX(Math.PI * 0.5);
      hl.translate(sx * W * 0.31, frontNoseY, -halfL - 0.055);
      headParts.push(hl);
    }

    // Полірований механічний нагнітач Blower на капоті (зі справжніми ЧЕРВОНИМИ металевими дроселями!)
    const blowerBase = new THREE.BoxGeometry(0.42, 0.13, 0.52);
    blowerBase.translate(0, rideY + beltH + 0.05, zCowl - 0.56);
    trimParts.push(blowerBase);

    const blowerBody = new THREE.BoxGeometry(0.35, 0.15, 0.46);
    blowerBody.translate(0, rideY + beltH + 0.16, zCowl - 0.56);
    chromeParts.push(blowerBody);

    const scoop = new THREE.BoxGeometry(0.37, 0.12, 0.40);
    scoop.translate(0, rideY + beltH + 0.27, zCowl - 0.58);
    chromeParts.push(scoop);

    for (const bx of [-0.11, 0, 0.11]) {
      const flap = new THREE.CylinderGeometry(0.040, 0.040, 0.03, 10);
      flap.rotateX(Math.PI * 0.5);
      flap.translate(bx, rideY + beltH + 0.27, zCowl - 0.79);
      redMetalParts.push(flap);
    }

    // Широка горизонтальна червона панель стопів Charger '70 у хромованій оправі
    const rearChrome = new THREE.BoxGeometry(W * 0.88, 0.19, 0.08);
    rearChrome.translate(0, rearTailY, halfL + 0.01);
    chromeParts.push(rearChrome);

    const rearBar = new THREE.BoxGeometry(W * 0.78, 0.11, 0.06);
    rearBar.translate(0, rearTailY, halfL + 0.03);
    tailParts.push(rearBar);
  } else if (spec.id === 'ae86') {
    // TRUENO AE86: чорний Panda-бампер, помаранчеві габарити й відкриті фари Trueno!
    const fBump = new THREE.BoxGeometry(W * 0.88, 0.16, 0.14);
    fBump.translate(0, rideY + 0.20, -halfL - 0.01);
    trimParts.push(fBump);

    for (const sx of [-1, 1]) {
      const popupHousing = new THREE.BoxGeometry(0.27, 0.11, 0.20);
      popupHousing.rotateX(0.12);
      popupHousing.translate(sx * W * 0.28, rideY + beltH - 0.08, -halfL + 0.14);
      trimParts.push(popupHousing);

      const lens = new THREE.BoxGeometry(0.23, 0.075, 0.03);
      lens.translate(sx * W * 0.28, rideY + beltH - 0.08, -halfL + 0.035);
      headParts.push(lens);

      const turn = new THREE.BoxGeometry(0.22, 0.05, 0.04);
      turn.translate(sx * W * 0.30, rideY + 0.22, -halfL - 0.068);
      amberParts.push(turn);
    }

    // Горизонтальні трисекційні ліхтарі AE86 з чорною планкою TRUENO посередині
    const rearTrim = new THREE.BoxGeometry(W * 0.84, 0.15, 0.05);
    rearTrim.translate(0, rearTailY, halfL + 0.01);
    trimParts.push(rearTrim);

    for (const sx of [-1, 1]) {
      const tl = new THREE.BoxGeometry(0.32, 0.11, 0.04);
      tl.translate(sx * W * 0.27, rearTailY, halfL + 0.025);
      tailParts.push(tl);
    }
  } else if (spec.id === 'r34') {
    // SKYLINE GT-R R34: висока «хижа» решітка BNR34, скісні ксенонові фари та 4 культові круглі кільця стопів!
    const grilleSlot = new THREE.BoxGeometry(W * 0.44, 0.08, 0.06);
    grilleSlot.translate(0, frontNoseY + 0.05, -halfL + 0.01);
    trimParts.push(grilleSlot);

    for (const sx of [-1, 1]) {
      const bezel = new THREE.BoxGeometry(0.34, 0.10, 0.12);
      bezel.rotateY(sx * -0.18);
      bezel.translate(sx * W * 0.30, frontNoseY + 0.04, -halfL + 0.04);
      trimParts.push(bezel);

      const xeno = new THREE.BoxGeometry(0.28, 0.07, 0.04);
      xeno.rotateY(sx * -0.18);
      xeno.translate(sx * W * 0.30, frontNoseY + 0.04, -halfL - 0.01);
      headParts.push(xeno);

      // Культові парні круглі стопи GT-R (зовнішній більший + внутрішній менший!)
      const bigRing = new THREE.CylinderGeometry(0.085, 0.085, 0.05, 12);
      bigRing.rotateX(Math.PI * 0.5);
      bigRing.translate(sx * W * 0.33, rearTailY, halfL + 0.015);
      tailParts.push(bigRing);

      const smallRing = new THREE.CylinderGeometry(0.062, 0.062, 0.05, 12);
      smallRing.rotateX(Math.PI * 0.5);
      smallRing.translate(sx * W * 0.20, rearTailY, halfL + 0.015);
      tailParts.push(smallRing);
    }
  } else if (spec.id === 'supra') {
    // SUPRA MK4 JZA80: урівень врізані потрійні лінзи під склом, фірмове дугоподібне антикрило та 4-лінзові стопи!
    for (const sx of [-1, 1]) {
      const pod = new THREE.BoxGeometry(0.32, 0.08, 0.16);
      pod.rotateX(0.22);
      pod.rotateY(sx * -0.22);
      pod.translate(sx * W * 0.29, frontNoseY + 0.01, -halfL + 0.09);
      trimParts.push(pod);

      const glow = new THREE.BoxGeometry(0.26, 0.055, 0.04);
      glow.rotateY(sx * -0.22);
      glow.translate(sx * W * 0.29, frontNoseY + 0.01, -halfL + 0.012);
      headParts.push(glow);

      const rearPod = new THREE.BoxGeometry(0.34, 0.11, 0.05);
      rearPod.translate(sx * W * 0.28, rearTailY, halfL + 0.01);
      trimParts.push(rearPod);

      for (const ox of [-0.08, 0.08]) {
        const dot = new THREE.CylinderGeometry(0.042, 0.042, 0.04, 10);
        dot.rotateX(Math.PI * 0.5);
        dot.translate(sx * W * 0.28 + ox, rearTailY, halfL + 0.025);
        tailParts.push(dot);
      }
    }
  } else {
    // SILVIA S15 SPEC-R: гострі розкосі прожекторні фари врівень зі скосом крил та грановані стопи!
    for (const sx of [-1, 1]) {
      const bezel = new THREE.BoxGeometry(0.34, 0.08, 0.15);
      bezel.rotateX(0.22);
      bezel.rotateY(sx * -0.24);
      bezel.translate(sx * W * 0.30, frontNoseY, -halfL + 0.08);
      trimParts.push(bezel);

      const lens = new THREE.BoxGeometry(0.28, 0.055, 0.04);
      lens.rotateY(sx * -0.24);
      lens.translate(sx * W * 0.30, frontNoseY, -halfL + 0.005);
      headParts.push(lens);

      const tl = new THREE.BoxGeometry(0.36, 0.11, 0.05);
      tl.rotateY(sx * 0.14);
      tl.translate(sx * W * 0.29, rearTailY, halfL + 0.015);
      tailParts.push(tl);
    }
  }

  // СПОЙЛЕРИ ТА АНТИКРИЛА ЗА РІВНЕМ ТЮНІНГУ ТА МОДЕЛЛЮ!
  const deckTopY = rideY + beltH + 0.02;
  const wingZ = halfL - 0.18;

  if (spec.id === 'supra' && tuning.aeroStage >= 1) {
    // Фірмове високе дугоподібне крило Toyota Supra Mk4!
    for (const sx of [-1, 1]) {
      const leg = new THREE.BoxGeometry(0.06, 0.24, 0.18);
      leg.translate(sx * W * 0.38, deckTopY + 0.11, wingZ);
      trimParts.push(leg);
    }
    const archTop = new THREE.BoxGeometry(W * 0.82, 0.045, 0.22);
    archTop.translate(0, deckTopY + 0.24, wingZ + 0.02);
    trimParts.push(archTop);
  } else if (tuning.aeroStage === 1 || (spec.id === 'charger' && tuning.aeroStage >= 1) || (spec.id === 'ae86' && tuning.aeroStage <= 2)) {
    // Акуратний Ducktail спойлер на кромці багажника / ляди
    const duck = new THREE.BoxGeometry(W * 0.80, 0.07, 0.14);
    duck.rotateX(-0.35);
    duck.translate(0, deckTopY + 0.03, Math.max(zRearGlassEnd + 0.06, halfL - 0.10));
    trimParts.push(duck);
  } else if (tuning.aeroStage >= 2) {
    // Карбонове GT-антикрило на тонких стійках + бокові шайби (endplates) як на S15 та R34 у референсі!
    const wingH = tuning.aeroStage === 3 ? 0.25 : 0.19;
    const wingW = tuning.aeroStage === 3 ? W * 0.94 : W * 0.84;
    for (const sx of [-1, 1]) {
      const upright = new THREE.BoxGeometry(0.035, wingH, 0.15);
      upright.rotateX(-0.18);
      upright.translate(sx * W * 0.28, deckTopY + wingH * 0.5, wingZ);
      trimParts.push(upright);

      const endplate = new THREE.BoxGeometry(0.03, 0.13, 0.28);
      endplate.translate(sx * wingW * 0.5, deckTopY + wingH, wingZ + 0.02);
      trimParts.push(endplate);
    }
    const blade = new THREE.BoxGeometry(wingW, 0.038, 0.24);
    blade.rotateX(0.10);
    blade.translate(0, deckTopY + wingH, wingZ + 0.02);
    trimParts.push(blade);
  }

  // Хромована коса банка вихлопу HKS (або подвійний вихлоп на Charger / R34 / Supra)
  const exhR = 0.062;
  if (spec.id === 'charger' || spec.id === 'r34') {
    for (const sx of [-1, 1]) {
      const tip = new THREE.CylinderGeometry(exhR, exhR, 0.24, 10);
      tip.rotateX(Math.PI * 0.5);
      tip.translate(sx * W * 0.28, rideY + 0.05, halfL + 0.04);
      chromeParts.push(tip);
    }
  } else {
    const tip = new THREE.CylinderGeometry(0.072, 0.072, 0.26, 10);
    tip.rotateX(Math.PI * 0.5);
    tip.rotateY(0.16);
    tip.translate(W * 0.27, rideY + 0.05, halfL + 0.05);
    chromeParts.push(tip);
  }
}

function buildConcaveWheel(
  radius: number,
  width: number,
  rimHex: number,
  isLeft: boolean,
  camberRad: number,
  disposables: { dispose: () => void }[]
): { group: THREE.Group; coatMat: THREE.MeshStandardMaterial } {
  const steerPivot = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.rotation.z = isLeft ? -camberRad : camberRad;
  steerPivot.add(tilt);

  // Внутрішня група обертання колеса навколо осі X (видно реальну пробуксовку в болоті й снігу!)
  const spinGroup = new THREE.Group();
  spinGroup.name = 'wheelSpin';
  tilt.add(spinGroup);

  const sign = isLeft ? -1 : 1;

  // 1. Фізична гума з вираженим протектором
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 20);
  tireGeo.rotateZ(Math.PI * 0.5);
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x151820, roughness: 0.86, metalness: 0.05 });

  // 1.5. Динамічна кірка налиплого снігу / болотної грязюки на протекторі та плечах шини!
  const coatGeo = new THREE.CylinderGeometry(radius * 1.022, radius * 1.022, width * 1.03, 18, 1, true);
  coatGeo.rotateZ(Math.PI * 0.5);
  const coatSideRing = new THREE.TorusGeometry(radius * 0.86, radius * 0.13, 6, 18);
  coatSideRing.rotateY(Math.PI * 0.5);
  coatSideRing.translate(sign * width * 0.46, 0, 0);
  const mergedCoatGeo = mergeSafe([coatGeo, coatSideRing])!;
  const coatMat = new THREE.MeshStandardMaterial({
    color: 0xdbe7f6,
    roughness: 0.82,
    metalness: 0.02,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // 2. Глибокий темний барабан колеса всередині обода
  const lipR = radius * 0.74;
  const barrelGeo = new THREE.CylinderGeometry(lipR * 0.88, lipR * 0.88, width * 0.82, 16);
  barrelGeo.rotateZ(Math.PI * 0.5);
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x0e121b, roughness: 0.88, metalness: 0.15 });

  // 3. Порожнисте кільце полірованої полиці диска
  const lipRingGeo = new THREE.TorusGeometry(lipR * 0.93, radius * 0.056, 8, 20);
  lipRingGeo.rotateY(Math.PI * 0.5);
  lipRingGeo.translate(sign * width * 0.44, 0, 0);
  const lipMat = new THREE.MeshStandardMaterial({ color: 0xcfd9e8, roughness: 0.24, metalness: 0.72 });

  // 4. Червоний гальмівний супорт Brembo (закріплений на цапфі tilt, НЕ крутиться разом зі спицями!)
  const calGeo = new THREE.BoxGeometry(0.045, lipR * 0.46, lipR * 0.30);
  calGeo.translate(sign * width * 0.28, lipR * 0.16, -lipR * 0.42);
  const calMat = new THREE.MeshStandardMaterial({ color: 0xc92a2a, roughness: 0.40, metalness: 0.25 });

  // 5. Увігнута 6-променева зірка спиць Volk TE37 / Watanabe!
  const spokeParts: THREE.BufferGeometry[] = [];
  const hub = new THREE.CylinderGeometry(lipR * 0.28, lipR * 0.28, 0.05, 12);
  hub.rotateZ(Math.PI * 0.5);
  hub.translate(sign * width * 0.38, 0, 0);
  spokeParts.push(hub);

  for (let s = 0; s < 6; s++) {
    const a = (s / 6) * Math.PI * 2;
    const sp = new THREE.BoxGeometry(0.036, lipR * 0.88, 0.056);
    sp.rotateZ(sign * -0.10);
    sp.translate(sign * width * 0.41, lipR * 0.43, 0);
    sp.rotateX(a);
    spokeParts.push(sp);
  }
  const spokesGeo = mergeSafe(spokeParts)!;
  const spokesMat = new THREE.MeshStandardMaterial({ color: rimHex, roughness: 0.30, metalness: 0.62 });

  disposables.push(
    tireGeo,
    tireMat,
    mergedCoatGeo,
    coatMat,
    barrelGeo,
    barrelMat,
    lipRingGeo,
    lipMat,
    calGeo,
    calMat,
    spokesGeo,
    spokesMat
  );
  tilt.add(new THREE.Mesh(calGeo, calMat));
  spinGroup.add(
    new THREE.Mesh(tireGeo, tireMat),
    new THREE.Mesh(barrelGeo, barrelMat),
    new THREE.Mesh(lipRingGeo, lipMat),
    new THREE.Mesh(spokesGeo, spokesMat),
    new THREE.Mesh(mergedCoatGeo, coatMat)
  );
  return { group: steerPivot, coatMat };
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function shiftHex(hex: number, mult: number, addB = 0): string {
  const c = new THREE.Color(hex);
  const r = Math.min(255, Math.max(0, Math.round(c.r * 255 * mult)));
  const g = Math.min(255, Math.max(0, Math.round(c.g * 255 * mult)));
  const b = Math.min(255, Math.max(0, Math.round(c.b * 255 * mult + addB)));
  return `rgb(${r},${g},${b})`;
}

/**
 * Текстура боковини кузова [512x256] (u = вздовж авто 0..1, v = від порога до плеча 0..1):
 * Чисті гуашеві переходи тону, чорний низ Panda AE86, діагональна графіка VeilSide S15, та чіткі шви дверей!
 */
function createSidePanelGouacheTexture(
  carId: CarId,
  bodyHex: number,
  accentHex: number,
  livery: LiveryId
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Вертикальний гуашевий градієнт борту: теплий блік зверху на ребрі крила -> холодний рефлекс асфальту біля порога!
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, shiftHex(bodyHex, 1.16));
  grad.addColorStop(0.36, hexToCss(bodyHex));
  grad.addColorStop(0.76, shiftHex(bodyHex, 0.82, 12));
  grad.addColorStop(1.0, shiftHex(bodyHex, 0.62, 22));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // М'який світлий гуашевий мазок вздовж плечового ребра (y ~ 92px у Canvas, що відповідає v ~ 0.64)
  ctx.fillStyle = 'rgba(255, 246, 225, 0.24)';
  ctx.fillRect(0, 82, 512, 16);

  // Фірмова двоколірна схема Panda Trueno AE86 (чорний низ порогів і бамперів + тонка чорна смужка мовдингу!)
  if (carId === 'ae86' && bodyHex === 0xf1f5f9) {
    ctx.fillStyle = '#181e2c';
    ctx.fillRect(0, 152, 512, 104);
    ctx.fillRect(0, 136, 512, 8);
  } else if (livery === 'tokyo_tear') {
    // Стрімка чорна графіка борту VeilSide (як у Хана в Tokyo Drift!)
    ctx.fillStyle = hexToCss(accentHex);
    ctx.beginPath();
    ctx.moveTo(110, 210);
    ctx.lineTo(395, 68);
    ctx.lineTo(512, 68);
    ctx.lineTo(512, 256);
    ctx.lineTo(140, 256);
    ctx.closePath();
    ctx.fill();
  } else if (livery === 'rising_drift') {
    ctx.fillStyle = hexToCss(accentHex);
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(90, 215);
    ctx.lineTo(440, 110);
    ctx.lineTo(460, 145);
    ctx.lineTo(110, 240);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1.0;
  }

  // Акуратні темні графічні лінії розшивки дверей і крил!
  ctx.strokeStyle = 'rgba(18, 24, 38, 0.72)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  // Передній і задній стик дверей
  ctx.moveTo(182, 70);
  ctx.lineTo(182, 232);
  ctx.moveTo(324, 70);
  ctx.lineTo(312, 232);
  ctx.stroke();

  // Ручка дверей
  ctx.fillStyle = '#181e2c';
  ctx.fillRect(286, 106, 18, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Текстура горизонтальної панелі капота або багажника [256x256]:
 * Коли isCarbon = true — покриває 100% панелі матово-графітовим гуашевим карбоном із чіткою рамкою шва по краях!
 */
function createTopDeckGouacheTexture(
  carId: CarId,
  bodyHex: number,
  accentHex: number,
  livery: LiveryId,
  isCarbon: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  if (isCarbon) {
    const cg = ctx.createLinearGradient(0, 0, 256, 256);
    cg.addColorStop(0, '#273044');
    cg.addColorStop(0.5, '#1b2232');
    cg.addColorStop(1, '#232c3f');
    ctx.fillStyle = cg;
    ctx.fillRect(0, 0, 256, 256);

    // М'який діагональний гуашевий блік на карбоні
    ctx.fillStyle = 'rgba(148, 172, 214, 0.14)';
    ctx.beginPath();
    ctx.moveTo(25, 0);
    ctx.lineTo(95, 0);
    ctx.lineTo(215, 256);
    ctx.lineTo(145, 256);
    ctx.closePath();
    ctx.fill();
  } else {
    const bg = ctx.createLinearGradient(0, 0, 256, 0);
    bg.addColorStop(0, shiftHex(bodyHex, 0.94));
    bg.addColorStop(0.35, shiftHex(bodyHex, 1.12));
    bg.addColorStop(0.65, hexToCss(bodyHex));
    bg.addColorStop(1, shiftHex(bodyHex, 0.92));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 256);

    if (livery === 'twin_stripes' && carId !== 'ae86') {
      ctx.fillStyle = hexToCss(accentHex);
      ctx.fillRect(86, 0, 28, 256);
      ctx.fillRect(142, 0, 28, 256);
    }
  }

  // Жінки жабер вентиляції капота для турбо-версій S15 / Supra / R34
  if (carId === 's15' || carId === 'supra' || carId === 'r34') {
    ctx.fillStyle = 'rgba(15, 20, 32, 0.55)';
    ctx.fillRect(62, 108, 38, 10);
    ctx.fillRect(62, 128, 38, 10);
    ctx.fillRect(156, 108, 38, 10);
    ctx.fillRect(156, 128, 38, 10);
  }

  // Тонкий графічний шов крил по боках капота (x = 0..4, x = 252..256)
  ctx.strokeStyle = 'rgba(16, 22, 36, 0.85)';
  ctx.lineWidth = 6;
  ctx.strokeRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Ілюстративне гуашеве скло вікон із холодним відблиском вечірнього неба та золотим штрихом ліхтарів!
 */
function createGouacheWindowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#142038');
  g.addColorStop(0.6, '#1d2d4a');
  g.addColorStop(1, '#263b5e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Силуети двох спортивних ковшів Recaro ледь видні за склом
  ctx.fillStyle = 'rgba(14, 20, 34, 0.65)';
  ctx.beginPath();
  ctx.roundRect(46, 95, 58, 140, 16);
  ctx.roundRect(152, 95, 58, 140, 16);
  ctx.fill();

  // Дві характерні діагональні гуашеві смуги відблиску (небо + теплий вуличний ліхтар!)
  ctx.fillStyle = 'rgba(148, 182, 228, 0.34)';
  ctx.beginPath();
  ctx.moveTo(32, 0);
  ctx.lineTo(86, 0);
  ctx.lineTo(176, 256);
  ctx.lineTo(122, 256);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 208, 128, 0.24)';
  ctx.beginPath();
  ctx.moveTo(104, 0);
  ctx.lineTo(126, 0);
  ctx.lineTo(216, 256);
  ctx.lineTo(194, 256);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#111726';
  ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
