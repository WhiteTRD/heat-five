import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CAR_CATALOG,
  CarSpec,
  LIVERY_LIST,
  LiveryId,
  PAINT_SWATCHES,
  RIM_STYLES,
  SUSPENSION_INFO,
  TuningConfig,
} from '../vehicles/carCatalog';
import { ART_STYLE_PRESETS, ArtStyleId } from './artStyles';

export interface BuiltStyledCar {
  bodyMeshes: THREE.Mesh[];
  wheelFL: THREE.Group;
  wheelFR: THREE.Group;
  wheelRL: THREE.Group;
  wheelRR: THREE.Group;
  tailLightMat: THREE.MeshBasicMaterial;
  disposables: Array<{ dispose: () => void }>;
  rideBaseY: number;
}

export function getStyledPaintColor(hex: number, styleId: ArtStyleId): THREE.Color {
  const preset = ART_STYLE_PRESETS[styleId];
  const col = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  col.setHSL(
    hsl.h,
    Math.min(1, hsl.s * preset.paintSaturationMult),
    Math.max(0.05, Math.min(0.92, hsl.l * preset.paintLightnessMult))
  );
  return col;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-5)));
  return t * t * (3 - 2 * t);
}

/**
 * Головний генератор автомобілів із дорослими пропорціями 2.55:1:
 * - 'micro_voxel': деталізована 5.5-см 3D-воксельна скульптура витягнутих пропорцій (~82 вокселі завдовжки!) з Voxel AO.
 * - 'tokyo_2003' | 'ashen_diorama' | 'anime_cel': справжня 3D криволінійна лофт-оболонка (44 станції × 32 профілі),
 *   опуклі крила, вигнуте лобове скло, прозорі лінзовані фари з бурштиновими поворотниками, видимий салон
 *   (ковші, кермо, підсвічені прилади Defi, каркас безпеки), труби інтеркулера, японські номери й розвал дисків!
 */
export function buildStyledCar(tuning: TuningConfig, styleId: ArtStyleId): BuiltStyledCar {
  if (styleId === 'micro_voxel') {
    return buildAdultMicroVoxelCar(tuning, styleId);
  }
  return buildCurvedLoftedCar(tuning, styleId);
}

/* ============================================================================
 * РУШІЙ А: 3D КРИВОЛІНІЙНИЙ АВТОМОБІЛЬНИЙ ЛОФТ З САЛОНОМ І ДЕТАЛЯМИ СТАРОГО ФОРСАЖУ
 * ============================================================================ */

function buildCurvedLoftedCar(tuning: TuningConfig, styleId: ArtStyleId): BuiltStyledCar {
  const spec = CAR_CATALOG[tuning.carIndex];
  const rawPaint = PAINT_SWATCHES[tuning.paintIndex];
  const livery = LIVERY_LIST[tuning.liveryIndex ?? 0] ?? 'clean';
  const rim = RIM_STYLES[tuning.rimIndex];
  const susp = SUSPENSION_INFO[tuning.suspension];

  const bodyCol = getStyledPaintColor(rawPaint.bodyHex, styleId);
  const accentCol = getStyledPaintColor(rawPaint.accentHex, styleId);
  const disposables: Array<{ dispose: () => void }> = [];

  const W = spec.width;
  const L = spec.length;
  const H = spec.chassisHeight;
  const halfL = L * 0.5;
  const wideBonus = tuning.aeroStage === 3 ? 0.16 : tuning.aeroStage === 2 ? 0.07 : 0;
  const rideBaseY = Math.max(0.08, spec.groundClearance + susp.rideDelta * 0.75);
  const y0 = rideBaseY;

  const tireR = 0.325 * spec.wheelScale;
  const archR = tireR + 0.055;
  const fAxleZ = -L * 0.305;
  const rAxleZ = L * 0.295;

  const cowlZ = spec.cabinOffsetZ - spec.cabinLength * 0.52;
  const cabZStart = cowlZ + 0.04;
  const cabZEnd =
    spec.id === 'ae86'
      ? halfL - 0.28
      : spec.id === 'charger'
        ? spec.cabinOffsetZ + spec.cabinLength * 0.62
        : spec.cabinOffsetZ + spec.cabinLength * 0.50;

  const cabH = spec.id === 'raptor' ? 0.50 : 0.41;
  const windshieldTopZ = cabZStart + 0.66;
  const roofRearZ =
    spec.id === 'ae86'
      ? cabZStart + 1.12
      : spec.id === 'raptor'
        ? cabZEnd - 0.16
        : cabZEnd - 0.56;

  // 1. Генеруємо неперервну 3D-сітку (NZ+1 станцій вздовж Z × NR точок поперечного кільця)
  const NZ = 46;
  const NR = 32;
  const ringGrid: THREE.Vector3[][] = [];
  const stationMeta: Array<{
    z: number;
    ySill: number;
    yBelt: number;
    yTop: number;
    hasCabin: boolean;
  }> = [];

  for (let iz = 0; iz <= NZ; iz++) {
    const tZ = iz / NZ;
    const z = -halfL + tZ * L;

    // Заокруглення кутів переднього та заднього бамперів у плані (щоб не було кутастих коробок!)
    let planTaper = 1.0;
    if (z < -halfL + 0.54) {
      const u = Math.max(0.04, (z - -halfL) / 0.54);
      planTaper = 0.68 + 0.32 * Math.pow(u, 0.52);
    } else if (z > halfL - 0.42) {
      const u = Math.max(0.06, (halfL - z) / 0.42);
      planTaper = 0.78 + 0.22 * Math.pow(u, 0.55);
    }

    // Плавні об'ємні роздуття крил над передньою і задньою віссю + Coke-bottle талія посередині дверей!
    const fBlister = Math.exp(-Math.pow((z - fAxleZ) / 0.52, 2));
    const rBlister = Math.exp(-Math.pow((z - rAxleZ) / 0.56, 2));
    const midPinch = spec.id === 'raptor' ? 0 : Math.exp(-Math.pow((z - 0.05) / 0.65, 2)) * 0.032;
    const blisterAmp = 0.045 + wideBonus * 0.5;

    const halfW = W * 0.5 * planTaper + (fBlister + rBlister * 1.12) * blisterAmp - midPinch;

    // Нижня лінія порогу з круглими вирізами під колеса
    const dF = Math.abs(z - fAxleZ);
    const dR = Math.abs(z - rAxleZ);
    let wheelArchLift = 0;
    if (dF < archR) {
      wheelArchLift = Math.sqrt(Math.max(0, archR * archR - dF * dF)) * 0.88;
    } else if (dR < archR) {
      wheelArchLift = Math.sqrt(Math.max(0, archR * archR - dR * dR)) * 0.88;
    }
    const endBumperSweep =
      z < -halfL + 0.22
        ? ((-halfL + 0.22 - z) / 0.22) * 0.045
        : z > halfL - 0.24
          ? ((z - (halfL - 0.24)) / 0.24) * 0.065
          : 0;
    const ySill = y0 + endBumperSweep;

    // Висота плечової лінії крил і капота (довгий низький капот!)
    const noseLow =
      spec.id === 'raptor' ? 0.40 : spec.id === 'charger' ? 0.34 : spec.id === 'ae86' ? 0.23 : 0.25;
    const hoodRise = smoothstep(-halfL, cowlZ, z);
    let yBelt = y0 + noseLow + (H - noseLow) * Math.pow(hoodRise, 0.72);
    // Плавна хвиля крила над арками (як у Silvia S15 та Charger 70!)
    yBelt += fBlister * 0.025 + rBlister * (spec.id === 'charger' ? 0.055 : 0.032);

    // Висота центрального гребеня (увігнутий спортивний капот -> вигнуте лобове -> купол даху -> корма)
    let yCenterTop = yBelt - (z < cowlZ ? 0.022 * Math.sin(hoodRise * Math.PI) : 0);
    let cabinRise = 0;

    if (z >= cabZStart && z <= cabZEnd) {
      const upRamp = smoothstep(cabZStart, windshieldTopZ, z);
      const downRamp = 1.0 - smoothstep(roofRearZ, cabZEnd, z);
      cabinRise = Math.min(upRamp, downRamp);
      const roofCrown = Math.sin(cabinRise * Math.PI * 0.5);
      yCenterTop = yBelt + cabH * roofCrown;
    } else if (spec.id === 'raptor' && z > cabZEnd + 0.06 && z < halfL - 0.18) {
      // Заглиблена платформа пікапа Baja Raid 4x4
      yCenterTop = y0 + H * 0.52;
    }

    const cabTaper = 0.74 - cabinRise * 0.04;
    const wCabTop = halfW * cabTaper;

    // Будуємо 32 точки замкненого поперечного перерізу (проти годинникової стрілки з погляду +Z)
    const rightHalf: Array<[number, number]> = [
      [0.0, ySill + 0.01], // 0: центр днища
      [halfW * 0.52, ySill + 0.005], // 1: днище
      [halfW * 0.88, ySill + wheelArchLift * 0.65 + 0.01], // 2: кромка порогу / арки
      [halfW * 0.96, ySill + wheelArchLift + (yBelt - ySill) * 0.22], // 3: нижня частина дверей
      [halfW * 1.02, yBelt - (yBelt - ySill) * 0.34], // 4: найширше ребро боковини!
      [halfW * 1.00, yBelt - 0.04], // 5: верхнє плече крила
      [halfW * 0.91, yBelt + 0.012], // 6: гребінь крила (fender crest!)
      [halfW * 0.81, yBelt + 0.016], // 7: основа стійки вікна / край капота
      [
         THREE.MathUtils.lerp(halfW * 0.80, wCabTop * 1.06, cabinRise),
        THREE.MathUtils.lerp(yBelt + 0.016, yBelt + cabH * 0.34, cabinRise),
      ], // 8: нижня третина вікна
      [
        THREE.MathUtils.lerp(halfW * 0.72, wCabTop * 1.02, cabinRise),
        THREE.MathUtils.lerp(yBelt + 0.014, yBelt + cabH * 0.68, cabinRise),
      ], // 9: верхня третина вікна
      [
        THREE.MathUtils.lerp(halfW * 0.58, wCabTop * 0.94, cabinRise),
        THREE.MathUtils.lerp(yBelt + 0.008, yCenterTop - 0.018, cabinRise),
      ], // 10: рейлінг даху
      [
        THREE.MathUtils.lerp(halfW * 0.30, wCabTop * 0.50, cabinRise),
        yCenterTop - 0.004,
      ], // 11: схил даху / капота
      [0.0, yCenterTop], // 12: верхній центр!
    ];
    // Доповнимо проміжними точками для NR = 32 (16 точок праворуч включно з полюсами + 16 ліворуч)
    const ring: THREE.Vector3[] = [];
    // Інтерполюємо 17 точок від нижнього полюса (0) до верхнього (16) по правій стороні
    for (let k = 0; k <= 16; k++) {
      const f = (k / 16) * (rightHalf.length - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(rightHalf.length - 1, i0 + 1);
      const a = f - i0;
      const rx = rightHalf[i0][0] * (1 - a) + rightHalf[i1][0] * a;
      const ry = rightHalf[i0][1] * (1 - a) + rightHalf[i1][1] * a;
      // Вигин вітрового скла вперед по центру (wrap-around windshield!)
      let zCurve = z;
      if (z > cabZStart - 0.05 && z < windshieldTopZ + 0.05 && cabinRise > 0.05) {
        const centerFactor = 1.0 - Math.min(1, Math.abs(rx) / Math.max(0.2, wCabTop));
        zCurve -= centerFactor * 0.11 * Math.sin(cabinRise * Math.PI);
      }
      ring.push(new THREE.Vector3(rx, ry, zCurve));
    }
    // Дзеркальна ліва сторона від k = 15 до k = 1 (разом 17 + 15 = 32 точки!)
    for (let k = 15; k >= 1; k--) {
      const pR = ring[k];
      ring.push(new THREE.Vector3(-pR.x, pR.y, pR.z));
    }

    ringGrid.push(ring);
    stationMeta.push({ z, ySill, yBelt, yTop: yCenterTop, hasCabin: cabinRise > 0.10 });
  }

  // 2. Будуємо індексовану геометрію всієї оболонки, обчислюємо ідеально гладкі нормалі,
  //    і розділяємо квади на Пофарбований Кузов та Втоплене Тоноване Скло!
  const totalVerts = (NZ + 1) * NR + 2;
  const rawPos = new Float32Array(totalVerts * 3);
  const vIdx = (iz: number, ir: number) => iz * NR + ((ir + NR) % NR);

  for (let iz = 0; iz <= NZ; iz++) {
    for (let ir = 0; ir < NR; ir++) {
      const p = ringGrid[iz][ir];
      const o = vIdx(iz, ir) * 3;
      rawPos[o] = p.x;
      rawPos[o + 1] = p.y;
      rawPos[o + 2] = p.z;
    }
  }
  const frontPoleIdx = (NZ + 1) * NR;
  const rearPoleIdx = frontPoleIdx + 1;
  rawPos[frontPoleIdx * 3] = 0;
  rawPos[frontPoleIdx * 3 + 1] = (stationMeta[0].ySill + stationMeta[0].yBelt) * 0.52;
  rawPos[frontPoleIdx * 3 + 2] = -halfL - 0.025;

  rawPos[rearPoleIdx * 3] = 0;
  rawPos[rearPoleIdx * 3 + 1] = (stationMeta[NZ].ySill + stationMeta[NZ].yBelt) * 0.55;
  rawPos[rearPoleIdx * 3 + 2] = halfL + 0.02;

  const allIndices: number[] = [];
  for (let iz = 0; iz < NZ; iz++) {
    for (let ir = 0; ir < NR; ir++) {
      const a = vIdx(iz, ir);
      const b = vIdx(iz, ir + 1);
      const c = vIdx(iz + 1, ir + 1);
      const d = vIdx(iz + 1, ir);
      allIndices.push(a, b, c, a, c, d);
    }
  }
  for (let ir = 0; ir < NR; ir++) {
    allIndices.push(frontPoleIdx, vIdx(0, ir + 1), vIdx(0, ir));
    allIndices.push(rearPoleIdx, vIdx(NZ, ir), vIdx(NZ, ir + 1));
  }

  const tempSmoothGeo = new THREE.BufferGeometry();
  tempSmoothGeo.setAttribute('position', new THREE.BufferAttribute(rawPos, 3));
  tempSmoothGeo.setIndex(allIndices);
  tempSmoothGeo.computeVertexNormals();
  const smoothNrm = tempSmoothGeo.attributes.normal as THREE.BufferAttribute;

  const bodyPos: number[] = [];
  const bodyNrm: number[] = [];
  const bodyUv: number[] = [];

  const glassPos: number[] = [];
  const glassNrm: number[] = [];

  const fullUVWidth = W + wideBonus + 0.08;
  const emitVert = (
    targetP: number[],
    targetN: number[],
    targetUV: number[] | null,
    vi: number,
    inset = 0
  ) => {
    const nx = smoothNrm.getX(vi);
    const ny = smoothNrm.getY(vi);
    const nz = smoothNrm.getZ(vi);
    const px = rawPos[vi * 3] - nx * inset;
    const py = rawPos[vi * 3 + 1] - ny * inset;
    const pz = rawPos[vi * 3 + 2] - nz * inset;
    targetP.push(px, py, pz);
    targetN.push(nx, ny, nz);

    if (targetUV) {
      if (Math.abs(nx) > 0.62) {
        const uS = 0.52 + Math.max(0, Math.min(1, pz / L + 0.5)) * 0.46;
        const vS = Math.max(0.02, Math.min(0.98, (py - y0) / (H + cabH + 0.08)));
        targetUV.push(uS, vS);
      } else {
        const uT = 0.02 + Math.max(0, Math.min(1, px / fullUVWidth + 0.5)) * 0.46;
        const vT = Math.max(0.02, Math.min(0.98, 1.0 - (pz / L + 0.5)));
        targetUV.push(uT, vT);
      }
    }
  };

  const bPillarZ = cabZStart + (cabZEnd - cabZStart) * 0.50;

  for (let iz = 0; iz < NZ; iz++) {
    const zMid = (stationMeta[iz].z + stationMeta[iz + 1].z) * 0.5;
    const inCabZ = zMid > cabZStart + 0.06 && zMid < cabZEnd - 0.06;

    for (let ir = 0; ir < NR; ir++) {
      const a = vIdx(iz, ir);
      const b = vIdx(iz, ir + 1);
      const c = vIdx(iz + 1, ir + 1);
      const d = vIdx(iz + 1, ir);

      let isWindowQuad = false;
      if (inCabZ && stationMeta[iz].hasCabin) {
        const isRightSideGlass = ir >= 10 && ir <= 12;
        const isLeftSideGlass = ir >= 19 && ir <= 21;
        const isTopGlassZone = ir >= 13 && ir <= 18;

        // Бічні вікна з пофарбованою центральною стійкою B-pillar та рамками спереду/ззаду!
        if (
          (isRightSideGlass || isLeftSideGlass) &&
          zMid > cabZStart + 0.24 &&
          zMid < cabZEnd - 0.22 &&
          Math.abs(zMid - bPillarZ) > 0.055
        ) {
          isWindowQuad = true;
        }
        // Вигнуте лобове скло (між пофарбованими стійками A-pillars!)
        if (isTopGlassZone && zMid > cabZStart + 0.07 && zMid < windshieldTopZ - 0.03) {
          isWindowQuad = true;
        }
        // Заднє скло (між широкими задніми стійками C-pillars!)
        if (isTopGlassZone && zMid > roofRearZ + 0.05 && zMid < cabZEnd - 0.07) {
          isWindowQuad = true;
        }
      }

      if (isWindowQuad) {
        for (const vi of [a, b, c, a, c, d]) {
          emitVert(glassPos, glassNrm, null, vi, 0.016);
        }
      } else {
        for (const vi of [a, b, c, a, c, d]) {
          emitVert(bodyPos, bodyNrm, bodyUv, vi, 0);
        }
      }
    }
  }
  for (let ir = 0; ir < NR; ir++) {
    for (const vi of [frontPoleIdx, vIdx(0, ir + 1), vIdx(0, ir)]) {
      emitVert(bodyPos, bodyNrm, bodyUv, vi, 0);
    }
    for (const vi of [rearPoleIdx, vIdx(NZ, ir), vIdx(NZ, ir + 1)]) {
      emitVert(bodyPos, bodyNrm, bodyUv, vi, 0);
    }
  }
  tempSmoothGeo.dispose();

  const bodyLoftGeo = new THREE.BufferGeometry();
  bodyLoftGeo.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
  bodyLoftGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bodyNrm, 3));
  bodyLoftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bodyUv, 2));

  const glassLoftGeo = new THREE.BufferGeometry();
  glassLoftGeo.setAttribute('position', new THREE.Float32BufferAttribute(glassPos, 3));
  glassLoftGeo.setAttribute('normal', new THREE.Float32BufferAttribute(glassNrm, 3));

  const bodyGeos: THREE.BufferGeometry[] = [bodyLoftGeo];
  const darkTrimGeos: THREE.BufferGeometry[] = [];
  const interiorSeatGeos: THREE.BufferGeometry[] = [];
  const chromeGeos: THREE.BufferGeometry[] = [];
  const titaniumBlueGeos: THREE.BufferGeometry[] = [];
  const headGeos: THREE.BufferGeometry[] = [];
  const amberBlinkerGeos: THREE.BufferGeometry[] = [];
  const tailGeos: THREE.BufferGeometry[] = [];
  const clearLensGeos: THREE.BufferGeometry[] = [];

  const pushClean = (arr: THREE.BufferGeometry[], g: THREE.BufferGeometry) => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    ni.computeVertexNormals();
    if (!ni.attributes.uv) {
      ni.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ni.attributes.position.count * 2), 2));
    }
    arr.push(ni);
  };

  // 3. РЕАЛЬНИЙ САЛОН КРІЗЬ ТОНОВАНЕ СКЛО (2 ковші Recaro/Bride, торпедо з підсвіткою Defi, кермо, каркас безпеки!)
  const tub = new THREE.BoxGeometry(W * 0.68, H * 0.65, L * 0.80);
  tub.translate(0, y0 + H * 0.36, 0);
  pushClean(darkTrimGeos, tub);

  const seatZ = cabZStart + 0.78;
  const seatColorHex = spec.id === 's15' || spec.id === 'ae86' ? 0x991b1b : 0x1e293b;
  for (const side of [-1, 1]) {
    const sx = side * W * 0.19;
    const cushion = new THREE.BoxGeometry(0.36, 0.10, 0.42);
    cushion.translate(sx, y0 + H * 0.55, seatZ);
    pushClean(interiorSeatGeos, cushion);

    const backrest = new THREE.BoxGeometry(0.34, 0.52, 0.10);
    backrest.rotateX(-0.22);
    backrest.translate(sx, y0 + H + 0.06, seatZ + 0.18);
    pushClean(interiorSeatGeos, backrest);

    const headrest = new THREE.BoxGeometry(0.22, 0.18, 0.09);
    headrest.translate(sx, y0 + H + 0.32, seatZ + 0.24);
    pushClean(interiorSeatGeos, headrest);
  }
  // Торпедо + спортивне кермо праворуч (JDM RHD!) або ліворуч (Charger/Raptor LHD!) + прилади турбіни Defi!
  const driveSide = spec.id === 'charger' || spec.id === 'raptor' ? -1 : 1;
  const dash = new THREE.BoxGeometry(W * 0.68, 0.20, 0.36);
  dash.translate(0, y0 + H + 0.02, cabZStart + 0.32);
  pushClean(darkTrimGeos, dash);

  const steerWheel = new THREE.TorusGeometry(0.12, 0.02, 6, 14);
  steerWheel.rotateX(-0.35);
  steerWheel.translate(driveSide * W * 0.19, y0 + H + 0.10, cabZStart + 0.50);
  pushClean(darkTrimGeos, steerWheel);

  // Три світящі будильники датчиків турбіни на торпедо!
  for (let gi = -1; gi <= 1; gi++) {
    const gauge = new THREE.CylinderGeometry(0.028, 0.028, 0.05, 8);
    gauge.rotateX(Math.PI / 2);
    gauge.translate(gi * 0.07, y0 + H + 0.14, cabZStart + 0.34);
    pushClean(amberBlinkerGeos, gauge);
  }

  // Діагональна розпірка каркаса безпеки (Roll-cage) позаду сидінь
  if (tuning.aeroStage >= 2 || spec.id !== 'charger') {
    const cageCross = new THREE.CylinderGeometry(0.024, 0.024, W * 0.66, 8);
    cageCross.rotateZ(Math.PI * 0.32);
    cageCross.translate(0, y0 + H + 0.18, seatZ + 0.42);
    pushClean(chromeGeos, cageCross);
  }

  // Аеродинамічні бічні дзеркала JDM (Ganador стиль!)
  for (const side of [-1, 1]) {
    const mirrorWing = new THREE.BoxGeometry(0.17, 0.075, 0.14);
    mirrorWing.rotateZ(side * 0.14);
    mirrorWing.rotateY(side * -0.22);
    mirrorWing.translate(side * (W * 0.44), y0 + H + 0.06, cabZStart + 0.28);
    pushClean(darkTrimGeos, mirrorWing);
  }

  // 4. СПЛІТТЕР, БІЧНІ ЮБКИ, ДИФУЗОР ТА КАНАРДИ БАМПЕРА
  if (tuning.aeroStage >= 1) {
    const splitter = new THREE.BoxGeometry(W * 0.94 + wideBonus * 0.5, 0.038, 0.44);
    splitter.translate(0, y0 - 0.005, -halfL + 0.24);
    pushClean(darkTrimGeos, splitter);

    // Бічні закрилки спліттера (Canards) на тюнінгованих авто
    if (tuning.aeroStage >= 2) {
      for (const side of [-1, 1]) {
        const canard = new THREE.BoxGeometry(0.08, 0.025, 0.26);
        canard.rotateX(0.22);
        canard.translate(side * (W * 0.47 + wideBonus * 0.25), y0 + 0.11, -halfL + 0.26);
        pushClean(darkTrimGeos, canard);

        const skirt = new THREE.BoxGeometry(0.09, 0.055, rAxleZ - fAxleZ - archR * 1.9);
        skirt.translate(side * (W * 0.49 + wideBonus * 0.35), y0 + 0.015, (fAxleZ + rAxleZ) * 0.5);
        pushClean(darkTrimGeos, skirt);
      }
    }

    // Ребристий задній дифузор
    const diffBase = new THREE.BoxGeometry(W * 0.78, 0.07, 0.26);
    diffBase.translate(0, y0 + 0.04, halfL - 0.14);
    pushClean(darkTrimGeos, diffBase);
    for (let fin = -2; fin <= 2; fin++) {
      const fBox = new THREE.BoxGeometry(0.022, 0.09, 0.24);
      fBox.translate(fin * 0.16, y0 + 0.03, halfL - 0.12);
      pushClean(darkTrimGeos, fBox);
    }
  }

  // 5. ЛІНЗОВАНІ ФАРИ ПІД ПРОЗОРИМ СКЛОМ, ПОВОРОТНИКИ, FMIC ТА ФІРМОВІ ДЕТАЛІ КОЖНОЇ МОДЕЛІ!
  const noseY = y0 + (spec.id === 'raptor' ? 0.38 : spec.id === 'charger' ? 0.32 : 0.21);

  if (spec.id === 'ae86') {
    // Відкриті Pop-up фари Sprinter Trueno + бурштинові габарити в бампері + чорні бампери Panda!
    const fBlackBump = new THREE.BoxGeometry(W * 0.90, 0.16, 0.22);
    fBlackBump.translate(0, y0 + 0.09, -halfL + 0.12);
    pushClean(darkTrimGeos, fBlackBump);

    for (const side of [-1, 1]) {
      const popPod = new THREE.BoxGeometry(0.25, 0.15, 0.24);
      popPod.rotateX(0.10);
      popPod.translate(side * W * 0.30, noseY + 0.08, -halfL + 0.20);
      pushClean(darkTrimGeos, popPod);

      const lens = new THREE.BoxGeometry(0.21, 0.10, 0.03);
      lens.translate(side * W * 0.30, noseY + 0.08, -halfL + 0.08);
      pushClean(headGeos, lens);

      const blinker = new THREE.BoxGeometry(0.18, 0.055, 0.04);
      blinker.translate(side * W * 0.31, y0 + 0.11, -halfL + 0.01);
      pushClean(amberBlinkerGeos, blinker);

      const tail = new THREE.BoxGeometry(0.46, 0.12, 0.06);
      tail.translate(side * W * 0.28, y0 + H * 0.64, halfL - 0.01);
      pushClean(tailGeos, tail);
    }
  } else if (spec.id === 's15') {
    // Подвійні лінзи прожекторів Silvia S15 у темній масці під прозорим склом + кутові помаранчеві поворотники!
    const airDam = new THREE.BoxGeometry(W * 0.56, 0.18, 0.14);
    airDam.translate(0, y0 + 0.11, -halfL + 0.07);
    pushClean(darkTrimGeos, airDam);

    for (const side of [-1, 1]) {
      const housing = new THREE.BoxGeometry(0.38, 0.09, 0.22);
      housing.rotateY(side * -0.26);
      housing.translate(side * W * 0.32, noseY + 0.02, -halfL + 0.14);
      pushClean(darkTrimGeos, housing);

      // Дві круглі ксенонові лінзи всередині фари!
      for (const pOff of [-0.07, 0.05]) {
        const proj = new THREE.CylinderGeometry(0.036, 0.036, 0.05, 10);
        proj.rotateX(Math.PI / 2);
        proj.translate(side * (W * 0.31 + pOff), noseY + 0.02, -halfL + 0.05);
        pushClean(headGeos, proj);
      }
      // Бурштиновий JDM куточок поворотника
      const cornerAmber = new THREE.BoxGeometry(0.08, 0.075, 0.12);
      cornerAmber.rotateY(side * -0.32);
      cornerAmber.translate(side * W * 0.43, noseY + 0.02, -halfL + 0.19);
      pushClean(amberBlinkerGeos, cornerAmber);

      // Прозорий скляний ковпак фари зверху
      const cover = new THREE.BoxGeometry(0.40, 0.095, 0.20);
      cover.rotateY(side * -0.26);
      cover.translate(side * W * 0.32, noseY + 0.025, -halfL + 0.13);
      pushClean(clearLensGeos, cover);

      const tl = new THREE.BoxGeometry(0.48, 0.13, 0.07);
      tl.rotateY(side * 0.14);
      tl.translate(side * W * 0.29, y0 + H * 0.68, halfL - 0.02);
      pushClean(tailGeos, tl);
    }
  } else if (spec.id === 'charger') {
    // Глибока хромована паща Dodge Charger 1970 + масивний V8 Supercharger Домініка Торетто над капотом!
    const grilleRim = new THREE.BoxGeometry(W * 0.86, 0.26, 0.14);
    grilleRim.translate(0, y0 + 0.26, -halfL + 0.08);
    pushClean(chromeGeos, grilleRim);

    const grilleCavity = new THREE.BoxGeometry(W * 0.80, 0.19, 0.15);
    grilleCavity.translate(0, y0 + 0.26, -halfL + 0.07);
    pushClean(darkTrimGeos, grilleCavity);

    // Вертикальна хромована перемичка решітки Charger 70!
    const centerSplit = new THREE.BoxGeometry(0.05, 0.24, 0.16);
    centerSplit.translate(0, y0 + 0.26, -halfL + 0.07);
    pushClean(chromeGeos, centerSplit);

    for (const side of [-1, 1]) {
      for (const lx of [0.24, 0.34]) {
        const roundHalo = new THREE.CylinderGeometry(0.058, 0.058, 0.05, 14);
        roundHalo.rotateX(Math.PI / 2);
        roundHalo.translate(side * W * lx, y0 + 0.26, -halfL + 0.01);
        pushClean(headGeos, roundHalo);
      }
    }

    // Ребристий корпус нагнітача V8 Blower + паливна рейка + 3 червоні дросельні заслінки BDS!
    const hoodY = y0 + H;
    const blowerBlock = new THREE.BoxGeometry(0.42, 0.19, 0.62);
    blowerBlock.translate(0, hoodY + 0.05, -0.82);
    pushClean(chromeGeos, blowerBlock);

    const pulleySnout = new THREE.CylinderGeometry(0.065, 0.065, 0.22, 12);
    pulleySnout.rotateX(Math.PI / 2);
    pulleySnout.translate(0, hoodY + 0.06, -1.18);
    pushClean(darkTrimGeos, pulleySnout);

    const bugCatcher = new THREE.BoxGeometry(0.38, 0.14, 0.46);
    bugCatcher.translate(0, hoodY + 0.21, -0.84);
    pushClean(chromeGeos, bugCatcher);

    for (const bx of [-0.11, 0, 0.11]) {
      const butterfly = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 12);
      butterfly.rotateX(Math.PI / 2);
      butterfly.translate(bx, hoodY + 0.21, -1.07);
      pushClean(tailGeos, butterfly);
    }

    const rearBumperChrome = new THREE.BoxGeometry(W * 0.90, 0.12, 0.12);
    rearBumperChrome.translate(0, y0 + 0.16, halfL + 0.01);
    pushClean(chromeGeos, rearBumperChrome);

    const chargerTailBar = new THREE.BoxGeometry(W * 0.78, 0.11, 0.06);
    chargerTailBar.translate(0, y0 + H * 0.66, halfL);
    pushClean(tailGeos, chargerTailBar);
  } else if (spec.id === 'raptor') {
    // Сталевий трубчастий бампер Pre-Runner, захист картера, люстра LED, каркас у кузові та 2 запаски!
    const skid = new THREE.BoxGeometry(W * 0.56, 0.22, 0.34);
    skid.rotateX(0.52);
    skid.translate(0, y0 + 0.04, -halfL + 0.02);
    pushClean(chromeGeos, skid);

    const tubeBar = new THREE.CylinderGeometry(0.042, 0.042, W * 0.78, 10);
    tubeBar.rotateZ(Math.PI / 2);
    tubeBar.translate(0, y0 + 0.32, -halfL - 0.04);
    pushClean(darkTrimGeos, tubeBar);

    for (const side of [-1, 1]) {
      const hl = new THREE.BoxGeometry(0.30, 0.18, 0.10);
      hl.translate(side * W * 0.34, noseY + 0.08, -halfL + 0.06);
      pushClean(headGeos, hl);

      const amberMarker = new THREE.BoxGeometry(0.10, 0.05, 0.05);
      amberMarker.translate(side * W * 0.14, noseY + 0.12, -halfL + 0.02);
      pushClean(amberBlinkerGeos, amberMarker);

      const rollTube = new THREE.CylinderGeometry(0.038, 0.038, 1.38, 8);
      rollTube.rotateX(Math.PI / 2 - 0.38);
      rollTube.translate(side * W * 0.32, y0 + H + 0.16, cabZEnd + 0.62);
      pushClean(darkTrimGeos, rollTube);

      const tl = new THREE.BoxGeometry(0.14, 0.30, 0.08);
      tl.translate(side * W * 0.43, y0 + H * 0.64, halfL - 0.02);
      pushClean(tailGeos, tl);
    }

    const roofBar = new THREE.BoxGeometry(W * 0.64, 0.08, 0.12);
    roofBar.translate(0, y0 + H + cabH + 0.04, windshieldTopZ + 0.04);
    pushClean(darkTrimGeos, roofBar);
    for (let li = -2.5; li <= 2.5; li += 1) {
      const pod = new THREE.CylinderGeometry(0.038, 0.038, 0.05, 10);
      pod.rotateX(Math.PI / 2);
      pod.translate(li * 0.19, y0 + H + cabH + 0.04, windshieldTopZ - 0.02);
      pushClean(headGeos, pod);
    }

    const spare = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 18);
    spare.rotateZ(Math.PI / 2);
    spare.rotateX(0.55);
    spare.translate(0, y0 + H * 0.72, halfL - 0.72);
    pushClean(darkTrimGeos, spare);
  } else if (spec.id === 'r34') {
    // Агресивна морда Skyline GT-R R34 з інтеркулером RB26, ксеноном та 4 круглими кільцями стопів!
    const intake = new THREE.BoxGeometry(W * 0.58, 0.20, 0.14);
    intake.translate(0, y0 + 0.12, -halfL + 0.06);
    pushClean(darkTrimGeos, intake);

    for (const side of [-1, 1]) {
      const housing = new THREE.BoxGeometry(0.38, 0.10, 0.18);
      housing.rotateY(side * -0.14);
      housing.translate(side * W * 0.32, noseY + 0.04, -halfL + 0.10);
      pushClean(darkTrimGeos, housing);

      for (const pOff of [-0.07, 0.06]) {
        const xenon = new THREE.CylinderGeometry(0.038, 0.038, 0.05, 10);
        xenon.rotateX(Math.PI / 2);
        xenon.translate(side * (W * 0.31 + pOff), noseY + 0.04, -halfL + 0.03);
        pushClean(headGeos, xenon);
      }
      const blinker = new THREE.BoxGeometry(0.07, 0.08, 0.10);
      blinker.translate(side * W * 0.43, noseY + 0.04, -halfL + 0.13);
      pushClean(amberBlinkerGeos, blinker);

      const cover = new THREE.BoxGeometry(0.40, 0.105, 0.16);
      cover.rotateY(side * -0.14);
      cover.translate(side * W * 0.32, noseY + 0.045, -halfL + 0.09);
      pushClean(clearLensGeos, cover);

      // Знамениті подвійні круглі ліхтарі Skyline R34!
      const ringOuter = new THREE.TorusGeometry(0.078, 0.024, 8, 16);
      ringOuter.translate(side * W * 0.34, y0 + H * 0.68, halfL - 0.01);
      pushClean(tailGeos, ringOuter);

      const ringInner = new THREE.TorusGeometry(0.058, 0.020, 8, 16);
      ringInner.translate(side * W * 0.19, y0 + H * 0.68, halfL - 0.01);
      pushClean(tailGeos, ringInner);
    }
  }

  // 6. ФРОНТАЛЬНИЙ ІНТЕРКУЛЕР FMIC З ПАТРУБКАМИ, КОСИЙ ТИТАНОВИЙ ВИХЛОП HKS ТА БУКСЕРУВАЛЬНА ПЕТЛЯ!
  if (spec.id !== 'charger' && spec.id !== 'raptor') {
    const fmicCore = new THREE.BoxGeometry(W * 0.44, 0.15, 0.06);
    fmicCore.translate(0, y0 + 0.11, -halfL + 0.03);
    pushClean(chromeGeos, fmicCore);

    for (const side of [-1, 1]) {
      const boostPipe = new THREE.CylinderGeometry(0.032, 0.032, 0.16, 10);
      boostPipe.rotateZ(Math.PI / 2);
      boostPipe.translate(side * W * 0.25, y0 + 0.10, -halfL + 0.04);
      pushClean(titaniumBlueGeos, boostPipe);
    }
  }

  // Червона буксирувальна петля JDM спереду + коса титанова банка глушника з синім пропалом!
  const towRing = new THREE.TorusGeometry(0.042, 0.012, 6, 12);
  towRing.rotateX(Math.PI * 0.35);
  towRing.translate(-W * 0.29, y0 + 0.06, -halfL - 0.02);
  pushClean(tailGeos, towRing);

  if (spec.id === 'charger') {
    for (const side of [-1, 1]) {
      const dualPipe = new THREE.CylinderGeometry(0.052, 0.056, 0.32, 12);
      dualPipe.rotateX(Math.PI / 2);
      dualPipe.translate(side * W * 0.28, y0 + 0.08, halfL + 0.02);
      pushClean(chromeGeos, dualPipe);
    }
  } else {
    // Фірмова JDM банка вихлопу під кутом 14° (HKS Hi-Power!)
    const mufflerCan = new THREE.CylinderGeometry(0.072, 0.072, 0.36, 14);
    mufflerCan.rotateX(Math.PI / 2 - 0.10);
    mufflerCan.rotateZ(-0.22);
    mufflerCan.translate(W * 0.27, y0 + 0.08, halfL - 0.08);
    pushClean(chromeGeos, mufflerCan);

    const burntTip = new THREE.CylinderGeometry(0.058, 0.062, 0.12, 14);
    burntTip.rotateX(Math.PI / 2 - 0.10);
    burntTip.rotateZ(-0.22);
    burntTip.translate(W * 0.295, y0 + 0.09, halfL + 0.09);
    pushClean(titaniumBlueGeos, burntTip);
  }

  // 7. СПОЙЛЕРИ ТА ВИГНУТІ КАРБОНОВІ GT-WINGS
  if (spec.id !== 'raptor') {
    const rearDeckTopY = stationMeta[NZ - 3].yTop;
    const wingZ = halfL - 0.22;
    if (tuning.aeroStage === 3 || (tuning.aeroStage >= 2 && spec.id !== 'ae86') || spec.id === 'r34') {
      const wH = tuning.aeroStage === 3 ? 0.30 : 0.20;
      const wSpan = W * 0.96 + wideBonus * 0.8;
      for (const side of [-1, 1]) {
        const swanNeck = new THREE.BoxGeometry(0.028, wH, 0.22);
        swanNeck.rotateX(-0.24);
        swanNeck.translate(side * W * 0.26, rearDeckTopY + wH * 0.48, wingZ);
        pushClean(darkTrimGeos, swanNeck);

        const endPlate = new THREE.BoxGeometry(0.022, 0.17, 0.32);
        endPlate.rotateX(0.08);
        endPlate.translate(side * wSpan * 0.5, rearDeckTopY + wH, wingZ + 0.04);
        pushClean(darkTrimGeos, endPlate);
      }
      // 3D-профільоване крило з вигином по центру
      const bladeL = new THREE.BoxGeometry(wSpan * 0.51, 0.036, 0.26);
      bladeL.rotateX(0.11);
      bladeL.rotateZ(0.03);
      bladeL.translate(-wSpan * 0.245, rearDeckTopY + wH, wingZ + 0.04);
      pushClean(darkTrimGeos, bladeL);

      const bladeR = new THREE.BoxGeometry(wSpan * 0.51, 0.036, 0.26);
      bladeR.rotateX(0.11);
      bladeR.rotateZ(-0.03);
      bladeR.translate(wSpan * 0.245, rearDeckTopY + wH, wingZ + 0.04);
      pushClean(darkTrimGeos, bladeR);
    } else if (tuning.aeroStage >= 1 || spec.id === 'ae86') {
      const ducktail = new THREE.BoxGeometry(W * 0.84, 0.085, 0.16);
      ducktail.rotateX(-0.38);
      ducktail.translate(0, rearDeckTopY + 0.035, halfL - 0.11);
      pushClean(darkTrimGeos, ducktail);
    }
  }

  // 8. МАТЕРІАЛИ КУЗОВА (35мм Цукровий Перламутр / Dark Souls Лак / Anime Toon + Тушевий Контур)
  const atlasTex = buildRichCarSkinAtlas(spec, bodyCol, accentCol, livery, tuning);
  disposables.push(atlasTex);

  let bodyMat: THREE.Material;
  let glassMat: THREE.Material;

  if (styleId === 'anime_cel') {
    const toonRamp = createAnimeToonRamp();
    disposables.push(toonRamp);
    bodyMat = new THREE.MeshToonMaterial({
      color: 0xffffff,
      map: atlasTex,
      gradientMap: toonRamp,
    });
    glassMat = new THREE.MeshToonMaterial({
      color: 0x16243d,
      gradientMap: toonRamp,
      transparent: true,
      opacity: 0.78,
    });
  } else {
    bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: atlasTex,
      roughness: styleId === 'tokyo_2003' ? 0.14 : Math.max(0.18, rawPaint.roughness * 0.82),
      metalness: styleId === 'tokyo_2003' ? 0.46 : 0.36,
      clearcoat: 1.0,
      clearcoatRoughness: styleId === 'tokyo_2003' ? 0.07 : 0.12,
      envMapIntensity: styleId === 'tokyo_2003' ? 1.55 : 1.25,
    });
    glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a101a,
      roughness: 0.05,
      metalness: 0.12,
      transparent: true,
      opacity: 0.72,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.80,
    });
  }

  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x11151e,
    roughness: 0.64,
    metalness: 0.24,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: seatColorHex,
    roughness: 0.85,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xd4dde8,
    roughness: 0.20,
    metalness: 0.84,
    envMapIntensity: 1.05,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.22,
    metalness: 0.88,
  });
  const headMat = new THREE.MeshBasicMaterial({
    color: styleId === 'ashen_diorama' || spec.id === 'charger' || spec.id === 'ae86' ? 0xffe4a8 : 0xdcf0ff,
  });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xff9424 });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xf4244c });
  const clearLensMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.34,
    roughness: 0.04,
    clearcoat: 1.0,
    envMapIntensity: 1.8,
  });

  disposables.push(
    bodyMat,
    glassMat,
    darkMat,
    seatMat,
    chromeMat,
    titaniumMat,
    headMat,
    amberMat,
    tailLightMat,
    clearLensMat,
    glassLoftGeo
  );

  const bodyMeshes: THREE.Mesh[] = [];
  const flushGroup = (geos: THREE.BufferGeometry[], mat: THREE.Material, castShadow = true) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    bodyMeshes.push(mesh);
    disposables.push(merged);
  };

  flushGroup(bodyGeos, bodyMat);
  const glassMesh = new THREE.Mesh(glassLoftGeo, glassMat);
  bodyMeshes.push(glassMesh);

  // Для стилю 'anime_cel' додаємо справжній чорнильний манґа-контур (Inverted Hull Outline)!
  if (styleId === 'anime_cel' && bodyMeshes[0]) {
    const outlineMat = new THREE.MeshBasicMaterial({
      color: 0x07060f,
      side: THREE.BackSide,
    });
    const outlineGeo = bodyMeshes[0].geometry.clone();
    const pAttr = outlineGeo.attributes.position;
    const nAttr = outlineGeo.attributes.normal;
    for (let i = 0; i < pAttr.count; i++) {
      pAttr.setXYZ(
        i,
        pAttr.getX(i) + nAttr.getX(i) * 0.022,
        pAttr.getY(i) + nAttr.getY(i) * 0.022,
        pAttr.getZ(i) + nAttr.getZ(i) * 0.022
      );
    }
    bodyMeshes.push(new THREE.Mesh(outlineGeo, outlineMat));
    disposables.push(outlineGeo, outlineMat);
  }

  flushGroup(darkTrimGeos, darkMat);
  flushGroup(interiorSeatGeos, seatMat, false);
  flushGroup(chromeGeos, chromeMat);
  flushGroup(titaniumBlueGeos, titaniumMat);
  flushGroup(headGeos, headMat, false);
  flushGroup(amberBlinkerGeos, amberMat, false);
  flushGroup(tailGeos, tailLightMat, false);
  flushGroup(clearLensGeos, clearLensMat, false);

  // Японські світящі номерні знаки JDM спереду і ззаду!
  if (spec.id !== 'raptor') {
    const plateCode =
      spec.id === 'ae86'
        ? '86-23'
        : spec.id === 's15'
          ? '15-03'
          : spec.id === 'r34'
            ? '34-99'
            : '70-01';
    const plateTex = createJdmLicensePlateTexture(plateCode);
    const plateMat = new THREE.MeshBasicMaterial({ map: plateTex });
    const fPlateGeo = new THREE.PlaneGeometry(0.33, 0.165);
    const fPlate = new THREE.Mesh(fPlateGeo, plateMat);
    fPlate.rotation.y = Math.PI;
    fPlate.position.set(
      spec.id === 's15' || spec.id === 'r34' ? W * 0.27 : 0,
      y0 + 0.13,
      -halfL - 0.028
    );
    bodyMeshes.push(fPlate);

    const rPlateGeo = new THREE.PlaneGeometry(0.33, 0.165);
    const rPlate = new THREE.Mesh(rPlateGeo, plateMat);
    rPlate.position.set(0, y0 + H * 0.48, halfL + 0.024);
    bodyMeshes.push(rPlate);
    disposables.push(plateTex, plateMat, fPlateGeo, rPlateGeo);
  }

  // 9. ГЛИБОКІ ТЮНІНГ-ДИСКИ З РОЗВАЛОМ (NEGATIVE CAMBER), ХРОМ-ПОЛКОЮ, СПИЦЯМИ Й ГАЛЬМАМИ BREMBO!
  const wheelFL = new THREE.Group();
  const wheelFR = new THREE.Group();
  const wheelRL = new THREE.Group();
  const wheelRR = new THREE.Group();

  const tireW = (tuning.aeroStage >= 2 ? 0.29 : 0.25) * spec.wheelScale;
  const camberRad =
    spec.id === 'raptor' || spec.id === 'charger'
      ? 0.0
      : tuning.suspension === 'stance'
        ? 0.075 // -4.3° дрифт-розвал!
        : 0.045;

  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0e1117, roughness: 0.82, metalness: 0.10 });
  const rimSpokeMat = new THREE.MeshStandardMaterial({
    color: rim.hex,
    roughness: 0.22,
    metalness: 0.78,
    envMapIntensity: 1.25,
  });
  const chromeLipMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.12,
    metalness: 0.92,
    envMapIntensity: 1.45,
  });
  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.32, metalness: 0.82 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.30, metalness: 0.35 });
  disposables.push(tireMat, rimSpokeMat, chromeLipMat, rotorMat, caliperMat);

  const buildTunerWheel = (wg: THREE.Group, wx: number, wz: number, isRight: boolean) => {
    const outSign = isRight ? 1 : -1;
    const tiltGroup = new THREE.Group();
    tiltGroup.rotation.z = outSign * camberRad;
    wg.add(tiltGroup);

    // Округлий профіль шини з м'яким плечем протектора
    const tireGeo = new THREE.CylinderGeometry(tireR, tireR, tireW * 0.86, 24);
    tireGeo.rotateZ(Math.PI / 2);
    const shoulderL = new THREE.TorusGeometry(tireR * 0.88, tireR * 0.12, 8, 24);
    shoulderL.rotateY(Math.PI / 2);
    shoulderL.translate(-tireW * 0.38, 0, 0);
    const shoulderR = new THREE.TorusGeometry(tireR * 0.88, tireR * 0.12, 8, 24);
    shoulderR.rotateY(Math.PI / 2);
    shoulderR.translate(tireW * 0.38, 0, 0);

    const fullTireGeo = mergeGeometries([tireGeo, shoulderL, shoulderR]);
    tireGeo.dispose();
    shoulderL.dispose();
    shoulderR.dispose();
    const tireMesh = new THREE.Mesh(fullTireGeo, tireMat);
    tireMesh.castShadow = true;
    tiltGroup.add(tireMesh);
    disposables.push(fullTireGeo);

    // Внутрішня темна чаша + перфорований гальмівний диск + супорт Brembo
    const cavity = new THREE.CylinderGeometry(tireR * 0.62, tireR * 0.62, tireW * 0.88, 20);
    cavity.rotateZ(Math.PI / 2);
    tiltGroup.add(new THREE.Mesh(cavity, darkMat));
    disposables.push(cavity);

    const rotor = new THREE.CylinderGeometry(tireR * 0.50, tireR * 0.50, 0.035, 16);
    rotor.rotateZ(Math.PI / 2);
    rotor.translate(outSign * tireW * 0.22, 0, 0);
    tiltGroup.add(new THREE.Mesh(rotor, rotorMat));
    disposables.push(rotor);

    const caliper = new THREE.BoxGeometry(0.055, tireR * 0.36, tireR * 0.22);
    caliper.translate(outSign * tireW * 0.25, tireR * 0.15, -tireR * 0.28);
    tiltGroup.add(new THREE.Mesh(caliper, caliperMat));
    disposables.push(caliper);

    // Полірована глибока хром-полка (Deep-dish lip!)
    const dishLip = new THREE.TorusGeometry(tireR * 0.66, 0.030, 10, 24);
    dishLip.rotateY(Math.PI / 2);
    dishLip.translate(outSign * tireW * 0.44, 0, 0);
    tiltGroup.add(new THREE.Mesh(dishLip, chromeLipMat));
    disposables.push(dishLip);

    // Увігнуті спиці диска (6 спиць Volk TE37 / 8 спиць Watanabe / 5 спиць Muscle)
    const spokeGeos: THREE.BufferGeometry[] = [];
    const hub = new THREE.CylinderGeometry(tireR * 0.17, tireR * 0.17, 0.05, 12);
    hub.rotateZ(Math.PI / 2);
    hub.translate(outSign * tireW * 0.36, 0, 0);
    spokeGeos.push(hub);

    const nSpokes = spec.id === 'ae86' ? 8 : spec.id === 'charger' ? 5 : 6;
    for (let sp = 0; sp < nSpokes; sp++) {
      const a = (sp / nSpokes) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.032, tireR * 0.58, spec.id === 'ae86' ? 0.038 : 0.056);
      spoke.rotateZ(outSign * -0.14); // красива увігнутість спиць всередину маточини (concave face)!
      spoke.rotateX(a);
      spoke.translate(outSign * tireW * 0.39, Math.cos(a) * tireR * 0.28, Math.sin(a) * tireR * 0.28);
      spokeGeos.push(spoke);
    }
    const mergedSpokes = mergeGeometries(spokeGeos);
    for (const sg of spokeGeos) sg.dispose();
    tiltGroup.add(new THREE.Mesh(mergedSpokes, rimSpokeMat));
    disposables.push(mergedSpokes);

    wg.position.set(wx, tireR, wz);
  };

  const trackHalfX = W * 0.43 + wideBonus * 0.34;
  buildTunerWheel(wheelFL, -trackHalfX, fAxleZ, false);
  buildTunerWheel(wheelFR, trackHalfX, fAxleZ, true);
  buildTunerWheel(wheelRL, -trackHalfX, rAxleZ, false);
  buildTunerWheel(wheelRR, trackHalfX, rAxleZ, true);

  return {
    bodyMeshes,
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    tailLightMat,
    disposables,
    rideBaseY,
  };
}

/* ============================================================================
 * РУШІЙ Б: ДОРОСЛИЙ 5.5-СМ 3D МІКРО-ВОКСЕЛЬ З ВИТЯГНУТИМИ ПРОПОРЦІЯМИ 2.55:1 ТА AO
 * ============================================================================ */

function buildAdultMicroVoxelCar(tuning: TuningConfig, styleId: ArtStyleId): BuiltStyledCar {
  const spec = CAR_CATALOG[tuning.carIndex];
  const rawPaint = PAINT_SWATCHES[tuning.paintIndex];
  const livery = LIVERY_LIST[tuning.liveryIndex ?? 0] ?? 'clean';
  const rim = RIM_STYLES[tuning.rimIndex];
  const susp = SUSPENSION_INFO[tuning.suspension];

  const bodyCol = getStyledPaintColor(rawPaint.bodyHex, styleId);
  const accentCol = getStyledPaintColor(rawPaint.accentHex, styleId);
  const rimCol = new THREE.Color(rim.hex);

  const vSize = 0.056; // 5.6 см прецизійний воксель на довжину 4.5..5.1 м (~85 вокселів завдовжки!)
  const wideBonus = tuning.aeroStage === 3 ? 0.16 : tuning.aeroStage === 2 ? 0.07 : 0;
  const fullW = spec.width + wideBonus;
  const L = spec.length;
  const H = spec.chassisHeight;
  const rideBaseY = Math.max(0.08, spec.groundClearance + susp.rideDelta * 0.75);

  const halfNX = Math.max(14, Math.round((fullW * 0.5) / vSize) + 2);
  const nx = halfNX * 2;
  const ny = Math.max(22, Math.ceil((rideBaseY + H + 0.75) / vSize));
  const nz = Math.max(68, Math.ceil((L + 0.40) / vSize));

  const grid = new Uint8Array(nx * ny * nz);
  const idx = (ix: number, iy: number, iz: number) => (iy * nz + iz) * nx + ix;
  const getV = (ix: number, iy: number, iz: number): number => {
    if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) return 0;
    return grid[idx(ix, iy, iz)];
  };
  const setV = (ix: number, iy: number, iz: number, m: number) => {
    if (ix >= 0 && ix < nx && iy >= 0 && iy < ny && iz >= 0 && iz < nz) {
      grid[idx(ix, iy, iz)] = m;
    }
  };

  const zOrigin = -(nz * vSize) * 0.5;
  const fAxleZ = -L * 0.305;
  const rAxleZ = L * 0.295;
  const tireR = 0.325 * spec.wheelScale;
  const archCutR = tireR + 0.055;
  const halfBodyW = spec.width * 0.5;

  const cabZ0 = spec.cabinOffsetZ - spec.cabinLength * 0.52;
  const cabZ1 =
    spec.id === 'ae86'
      ? L * 0.44
      : spec.id === 'charger'
        ? spec.cabinOffsetZ + spec.cabinLength * 0.62
        : spec.cabinOffsetZ + spec.cabinLength * 0.50;
  const cabTopH = spec.id === 'raptor' ? 0.48 : 0.40;

  for (let iy = 0; iy < ny; iy++) {
    const y = (iy + 0.5) * vSize;
    for (let iz = 0; iz < nz; iz++) {
      const z = zOrigin + (iz + 0.5) * vSize;
      if (z < -L * 0.505 || z > L * 0.505) continue;

      let planTaper = 1.0;
      if (z < -L * 0.5 + 0.48) {
        planTaper = 0.72 + 0.28 * Math.pow(Math.max(0.02, (z + L * 0.5) / 0.48), 0.55);
      } else if (z > L * 0.5 - 0.38) {
        planTaper = 0.80 + 0.20 * Math.pow(Math.max(0.02, (L * 0.5 - z) / 0.38), 0.55);
      }
      const fB = Math.exp(-Math.pow((z - fAxleZ) / 0.50, 2));
      const rB = Math.exp(-Math.pow((z - rAxleZ) / 0.54, 2));
      const localHalfW = halfBodyW * planTaper + (fB + rB) * (0.04 + wideBonus * 0.45);

      const hoodRise = smoothstep(-L * 0.5, cabZ0, z);
      const noseLow = spec.id === 'raptor' ? 0.38 : spec.id === 'charger' ? 0.32 : 0.22;
      let deckTop = rideBaseY + noseLow + (H - noseLow) * Math.pow(hoodRise, 0.74);

      for (let ix = 0; ix < nx; ix++) {
        const x = (ix - halfNX + 0.5) * vSize;
        const ax = Math.abs(x);

        const inPickupBed =
          spec.id === 'raptor' && z > cabZ1 + 0.08 && z < L * 0.44 && ax < halfBodyW * 0.74;
        const effDeck = inPickupBed ? rideBaseY + H * 0.50 : deckTop;

        const dF = Math.hypot(z - fAxleZ, y - tireR);
        const dR = Math.hypot(z - rAxleZ, y - tireR);
        const inWheelCut = (dF < archCutR || dR < archCutR) && ax > halfBodyW * 0.54;

        if (y >= rideBaseY && y <= effDeck && ax <= localHalfW && !inWheelCut) {
          let m = 1; // Body
          if (y < rideBaseY + vSize * 1.1 && tuning.aeroStage >= 1) m = 3;
          else if (spec.id === 'ae86' && y < rideBaseY + H * 0.42) m = 3;
          else if (
            (livery === 'carbon_hood' || spec.id === 'ae86') &&
            z < cabZ0 &&
            ax < halfBodyW * 0.62 &&
            y > effDeck - vSize * 1.4
          ) {
            m = 3;
          } else if (livery === 'twin_stripes' && ax > 0.09 && ax < 0.26 && y > effDeck - vSize * 1.4) {
            m = 2;
          }
          setV(ix, iy, iz, m);
        }

        const cabBase = rideBaseY + H - 0.02;
        if (y >= cabBase && y <= cabBase + cabTopH && z >= cabZ0 && z <= cabZ1) {
          const hF = (y - cabBase) / cabTopH;
          const zMin = cabZ0 + hF * 0.58;
          const zMax = cabZ1 - hF * (spec.id === 'ae86' ? 0.92 : 0.52);
          const cW = halfBodyW * (0.82 - hF * 0.12);
          if (z >= zMin && z <= zMax && ax <= cW) {
            if (hF > 0.82 || (Math.abs(z - zMin) < vSize * 1.2 && ax > cW - vSize * 1.5)) {
              setV(ix, iy, iz, 1);
            } else {
              const glint = Math.abs((x + z * 0.6 + y * 0.5) * 4.5) % 2.4 < 0.30;
              setV(ix, iy, iz, glint ? 5 : 4);
            }
          }
        }
      }
    }
  }

  const stamp = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: number) => {
    for (let iy = 0; iy < ny; iy++) {
      const y = (iy + 0.5) * vSize;
      if (y < y0 || y > y1) continue;
      for (let iz = 0; iz < nz; iz++) {
        const z = zOrigin + (iz + 0.5) * vSize;
        if (z < z0 || z > z1) continue;
        for (let ix = 0; ix < nx; ix++) {
          const x = (ix - halfNX + 0.5) * vSize;
          if (x >= x0 && x <= x1) setV(ix, iy, iz, m);
        }
      }
    }
  };

  const nZ = -L * 0.5;
  const tZ = L * 0.5;
  stamp(-halfBodyW * 0.72, -halfBodyW * 0.34, rideBaseY + 0.16, rideBaseY + 0.28, nZ - 0.02, nZ + 0.12, 8);
  stamp(halfBodyW * 0.34, halfBodyW * 0.72, rideBaseY + 0.16, rideBaseY + 0.28, nZ - 0.02, nZ + 0.12, 8);
  stamp(-halfBodyW * 0.76, -halfBodyW * 0.30, rideBaseY + 0.22, rideBaseY + 0.36, tZ - 0.06, tZ + 0.03, 9);
  stamp(halfBodyW * 0.30, halfBodyW * 0.76, rideBaseY + 0.22, rideBaseY + 0.36, tZ - 0.06, tZ + 0.03, 9);

  if (spec.id === 'charger') {
    const bTop = rideBaseY + H;
    stamp(-0.22, 0.22, bTop - 0.03, bTop + 0.20, -1.05, -0.45, 6);
    stamp(-0.18, 0.18, bTop + 0.18, bTop + 0.32, -1.02, -0.56, 7);
    stamp(-0.15, 0.15, bTop + 0.20, bTop + 0.30, -1.06, -0.98, 9);
  } else if (spec.id !== 'raptor') {
    stamp(-0.38, 0.38, rideBaseY + 0.04, rideBaseY + 0.18, nZ - 0.02, nZ + 0.08, 6);
    if (tuning.aeroStage >= 2 || spec.id === 'r34') {
      const wY = rideBaseY + H;
      stamp(-0.46, -0.38, wY, wY + 0.28, tZ - 0.32, tZ - 0.12, 3);
      stamp(0.38, 0.46, wY, wY + 0.28, tZ - 0.32, tZ - 0.12, 3);
      stamp(-halfBodyW - 0.06, halfBodyW + 0.06, wY + 0.25, wY + 0.31, tZ - 0.36, tZ - 0.06, 3);
    }
  }

  const palette: Record<number, THREE.Color> = {
    1: bodyCol,
    2: accentCol,
    3: new THREE.Color(0x151922),
    4: new THREE.Color(0x0f1826),
    5: new THREE.Color(0x4a6b94),
    6: new THREE.Color(0xd4dde8),
    7: rimCol,
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const headGeos: THREE.BufferGeometry[] = [];
  const tailGeos: THREE.BufferGeometry[] = [];

  const dirs: Array<{
    n: [number, number, number];
    u: [number, number, number];
    v: [number, number, number];
    shade: number;
  }> = [
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], shade: 0.90 },
    { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.94 },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], shade: 1.06 },
    { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 0.65 },
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], shade: 0.88 },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], shade: 0.96 },
  ];
  const cSigns: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  for (let iy = 0; iy < ny; iy++) {
    const cy = (iy + 0.5) * vSize;
    for (let iz = 0; iz < nz; iz++) {
      const cz = zOrigin + (iz + 0.5) * vSize;
      for (let ix = 0; ix < nx; ix++) {
        const m = getV(ix, iy, iz);
        if (m === 0) continue;
        const cx = (ix - halfNX + 0.5) * vSize;

        if (m === 8 || m === 9) {
          if (
            getV(ix + 1, iy, iz) === 0 ||
            getV(ix - 1, iy, iz) === 0 ||
            getV(ix, iy + 1, iz) === 0 ||
            getV(ix, iy, iz + 1) === 0 ||
            getV(ix, iy, iz - 1) === 0
          ) {
            const bg = new THREE.BoxGeometry(vSize, vSize, vSize);
            bg.translate(cx, cy, cz);
            (m === 8 ? headGeos : tailGeos).push(bg);
          }
          continue;
        }

        const baseC = palette[m] ?? bodyCol;
        const hs = vSize * 0.5;
        for (const d of dirs) {
          const nxI = ix + d.n[0];
          const nyI = iy + d.n[1];
          const nzI = iz + d.n[2];
          if (getV(nxI, nyI, nzI) !== 0) continue;

          const qP: Array<[number, number, number]> = [];
          const qAO: number[] = [];
          for (const [su, sv] of cSigns) {
            qP.push([
              cx + (d.n[0] + d.u[0] * su + d.v[0] * sv) * hs,
              cy + (d.n[1] + d.u[1] * su + d.v[1] * sv) * hs,
              cz + (d.n[2] + d.u[2] * su + d.v[2] * sv) * hs,
            ]);
            const s1 = getV(nxI + d.u[0] * su, nyI + d.u[1] * su, nzI + d.u[2] * su) !== 0 ? 1 : 0;
            const s2 = getV(nxI + d.v[0] * sv, nyI + d.v[1] * sv, nzI + d.v[2] * sv) !== 0 ? 1 : 0;
            const cr =
              getV(
                nxI + d.u[0] * su + d.v[0] * sv,
                nyI + d.u[1] * su + d.v[1] * sv,
                nzI + d.u[2] * su + d.v[2] * sv
              ) !== 0
                ? 1
                : 0;
            const occ = s1 && s2 ? 3 : s1 + s2 + cr;
            qAO.push(Math.max(0.46, (1.0 - occ * 0.145) * d.shade));
          }
          const tris = qAO[0] + qAO[2] > qAO[1] + qAO[3] ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0];
          for (const ti of tris) {
            positions.push(qP[ti][0], qP[ti][1], qP[ti][2]);
            normals.push(d.n[0], d.n[1], d.n[2]);
            colors.push(
              Math.min(1, baseC.r * qAO[ti]),
              Math.min(1, baseC.g * qAO[ti]),
              Math.min(1, baseC.b * qAO[ti])
            );
          }
        }
      }
    }
  }

  const disposables: Array<{ dispose: () => void }> = [];
  const bodyMeshes: THREE.Mesh[] = [];

  const voxGeo = new THREE.BufferGeometry();
  voxGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  voxGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  voxGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  const voxMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.24,
    envMapIntensity: 1.05,
  });
  const mMesh = new THREE.Mesh(voxGeo, voxMat);
  mMesh.castShadow = true;
  mMesh.receiveShadow = true;
  bodyMeshes.push(mMesh);
  disposables.push(voxGeo, voxMat);

  const headMat = new THREE.MeshBasicMaterial({ color: 0xdcf0ff });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xf4244c });
  disposables.push(headMat, tailLightMat);

  if (headGeos.length > 0) {
    const hg = mergeGeometries(headGeos);
    for (const g of headGeos) g.dispose();
    bodyMeshes.push(new THREE.Mesh(hg, headMat));
    disposables.push(hg);
  }
  if (tailGeos.length > 0) {
    const tg = mergeGeometries(tailGeos);
    for (const g of tailGeos) g.dispose();
    bodyMeshes.push(new THREE.Mesh(tg, tailLightMat));
    disposables.push(tg);
  }

  const wheelFL = new THREE.Group();
  const wheelFR = new THREE.Group();
  const wheelRL = new THREE.Group();
  const wheelRR = new THREE.Group();

  const buildVoxWheel = (wg: THREE.Group, wx: number, wz: number, isRight: boolean) => {
    const wB: THREE.BufferGeometry[] = [];
    const rB: THREE.BufferGeometry[] = [];
    const wStep = 0.052;
    const sR = Math.ceil(tireR / wStep);
    for (let iy = -sR; iy <= sR; iy++) {
      for (let iz = -sR; iz <= sR; iz++) {
        const rr = Math.hypot(iy * wStep, iz * wStep);
        if (rr > tireR) continue;
        for (let ix = -2; ix <= 2; ix++) {
          const outer = isRight ? ix === 2 : ix === -2;
          const bg = new THREE.BoxGeometry(wStep * 0.98, wStep * 0.98, wStep * 0.98);
          bg.translate(ix * wStep, iy * wStep, iz * wStep);
          if (outer && rr < tireR * 0.65) rB.push(bg);
          else wB.push(bg);
        }
      }
    }
    const tMat = new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.86 });
    const dMat = new THREE.MeshStandardMaterial({ color: rim.hex, roughness: 0.28, metalness: 0.72 });
    disposables.push(tMat, dMat);
    if (wB.length > 0) {
      const mg = mergeGeometries(wB);
      for (const b of wB) b.dispose();
      wg.add(new THREE.Mesh(mg, tMat));
      disposables.push(mg);
    }
    if (rB.length > 0) {
      const rg = mergeGeometries(rB);
      for (const b of rB) b.dispose();
      wg.add(new THREE.Mesh(rg, dMat));
      disposables.push(rg);
    }
    wg.position.set(wx, tireR, wz);
  };

  const trackHalfX = halfBodyW * 0.88 + wideBonus * 0.34;
  buildVoxWheel(wheelFL, -trackHalfX, fAxleZ, false);
  buildVoxWheel(wheelFR, trackHalfX, fAxleZ, true);
  buildVoxWheel(wheelRL, -trackHalfX, rAxleZ, false);
  buildVoxWheel(wheelRR, trackHalfX, rAxleZ, true);

  return {
    bodyMeshes,
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    tailLightMat,
    disposables,
    rideBaseY,
  };
}

/* ============================================================================
 * АВТОРСЬКИЙ АТЛАС КУЗОВА (КАРБОН, ВІНІЛИ ТОКІЙСЬКОГО ДРИФТУ, СПОНСОРСЬКІ ДЕКАЛІ, ШВИ)
 * ============================================================================ */

function buildRichCarSkinAtlas(
  spec: CarSpec,
  bodyCol: THREE.Color,
  accentCol: THREE.Color,
  livery: LiveryId,
  tuning: TuningConfig
): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  const mainCss = `#${bodyCol.getHexString()}`;
  const seamCss = `#${bodyCol.clone().multiplyScalar(0.35).getHexString()}`;
  const specHighlightCss = `#${bodyCol.clone().multiplyScalar(1.25).getHexString()}`;
  const accCss = `#${accentCol.getHexString()}`;

  ctx.fillStyle = mainCss;
  ctx.fillRect(0, 0, S, S);

  // --- ЛІВА ПОЛОВИНА (0..256): КАПОТ, ДАХ, БАГАЖНИК ---
  const topGrad = ctx.createLinearGradient(0, 0, 256, 0);
  topGrad.addColorStop(0.0, `#${bodyCol.clone().multiplyScalar(0.86).getHexString()}`);
  topGrad.addColorStop(0.20, specHighlightCss);
  topGrad.addColorStop(0.50, mainCss);
  topGrad.addColorStop(0.80, specHighlightCss);
  topGrad.addColorStop(1.0, `#${bodyCol.clone().multiplyScalar(0.86).getHexString()}`);
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, 256, S);

  if (livery === 'carbon_hood' || spec.id === 'ae86') {
    ctx.fillStyle = '#13161f';
    ctx.fillRect(36, 12, 184, 152);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 2;
    for (let d = -150; d < 220; d += 7) {
      ctx.beginPath();
      ctx.moveTo(36 + d, 12);
      ctx.lineTo(36 + d + 110, 164);
      ctx.stroke();
    }
  }

  if (livery === 'twin_stripes') {
    ctx.fillStyle = accCss;
    ctx.fillRect(92, 6, 26, S - 12);
    ctx.fillRect(138, 6, 26, S - 12);
  } else if (livery === 'tokyo_tear') {
    // Знаменитий чорно-мідний вініл Ханна (VeilSide RX-7 / S15 з Tokyo Drift!)
    ctx.fillStyle = '#0f1219';
    ctx.beginPath();
    ctx.moveTo(64, 8);
    ctx.lineTo(192, 8);
    ctx.lineTo(170, 168);
    ctx.lineTo(86, 168);
    ctx.closePath();
    ctx.fill();

    // Гострі бічні клинки вінілу по крилах і даху
    ctx.beginPath();
    ctx.moveTo(12, 60);
    ctx.lineTo(54, 150);
    ctx.lineTo(42, 390);
    ctx.lineTo(10, 320);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(244, 60);
    ctx.lineTo(202, 150);
    ctx.lineTo(214, 390);
    ctx.lineTo(246, 320);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Тонкі шви кришки капота, вентиляційні зябра та алюмінієві замки Aerocatch!
  ctx.strokeStyle = seamCss;
  ctx.lineWidth = 2.2;
  ctx.strokeRect(36, 14, 184, 148);
  ctx.strokeRect(46, 404, 164, 86);

  if (tuning.engineLevel >= 2 && spec.id !== 'charger') {
    ctx.fillStyle = '#0c0f16';
    for (let r = 0; r < 4; r++) {
      ctx.fillRect(58, 52 + r * 14, 42, 6);
      ctx.fillRect(156, 52 + r * 14, 42, 6);
    }
  }
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(50, 22, 8, 8);
  ctx.fillRect(198, 22, 8, 8);

  // --- ПРАВА ПОЛОВИНА (256..512): БІЧНИЙ ПРОФІЛЬ ДВЕРЕЙ, PANDА-СМУГИ ТА СПОНСОРСЬКІ ДЕКАЛІ ---
  const sideGrad = ctx.createLinearGradient(0, S, 0, 0);
  sideGrad.addColorStop(0.0, `#${bodyCol.clone().multiplyScalar(0.66).getHexString()}`);
  sideGrad.addColorStop(0.48, mainCss);
  sideGrad.addColorStop(0.76, specHighlightCss);
  sideGrad.addColorStop(1.0, mainCss);
  ctx.fillStyle = sideGrad;
  ctx.fillRect(256, 0, 256, S);

  if (spec.id === 'ae86') {
    // Panda Trueno чорний низ дверей + класичний японський напис майстерні тофу на дверях!
    ctx.fillStyle = '#11151d';
    ctx.fillRect(256, 315, 256, 197);
    ctx.fillStyle = mainCss;
    ctx.fillRect(256, 330, 256, 11);

    ctx.fillStyle = '#11151d';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('藤原とうふ店', 325, 286);
  } else if (livery === 'tokyo_tear') {
    // Хвиля VeilSide по борту + білий стовпчик брендів тюнінгу на передньому крилі (як у Форсажі 1-3!)
    ctx.fillStyle = '#0f1219';
    ctx.beginPath();
    ctx.moveTo(270, 440);
    ctx.quadraticCurveTo(360, 210, 504, 245);
    ctx.lineTo(504, 470);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(270, 440);
    ctx.quadraticCurveTo(360, 210, 504, 245);
    ctx.stroke();
  }

  // Вертикальний список спонсорських декалей (Roll-call HKS / GReddy / Toyo на передньому крилі!)
  if (tuning.aeroStage >= 2 && spec.id !== 'charger') {
    ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
    for (let dc = 0; dc < 4; dc++) {
      ctx.fillRect(318, 252 + dc * 18, 22 - (dc % 2) * 4, 6);
    }
  }

  // Лінії розшивки дверей і втоплена ручка
  ctx.strokeStyle = seamCss;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(334, 96, 98, 360);
  ctx.fillStyle = '#0e121a';
  ctx.fillRect(408, 204, 18, 8);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createJdmLicensePlateTexture(numText: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e6f4ea';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#14532d';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 124, 60);

  ctx.fillStyle = '#14532d';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('品川 330', 64, 19);
  ctx.font = 'bold 25px sans-serif';
  ctx.fillText(numText, 64, 48);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAnimeToonRamp(): THREE.DataTexture {
  const data = new Uint8Array([
    38, 38, 46, 255,
    115, 115, 128, 255,
    205, 205, 215, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
