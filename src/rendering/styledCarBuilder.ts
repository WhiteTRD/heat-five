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
  const glassUv: number[] = [];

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
          const gx = rawPos[vi * 3];
          const gz = rawPos[vi * 3 + 2];
          glassUv.push(
            Math.max(0.02, Math.min(0.98, gx / (W * 0.78) + 0.5)),
            Math.max(0.02, Math.min(0.98, 1.0 - (gz - cabZStart) / Math.max(0.3, windshieldTopZ - cabZStart)))
          );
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
  glassLoftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(glassUv, 2));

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

  // 8. МАЛЬОВАНИЙ ГУАШЕВИЙ МАТЕРІАЛ КУЗОВА ТА СКЛА (Варіант 1 — чиста художня пластика без фото-шуму!)
  const atlasTex = buildPainterlyCarAtlas(spec, bodyCol, accentCol, livery, tuning);
  const glassTex = createPainterlyGlassTexture();
  disposables.push(atlasTex, glassTex);

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: atlasTex,
    roughness: 0.44,
    metalness: 0.14,
    clearcoat: 0.28,
    clearcoatRoughness: 0.34,
    envMapIntensity: 0.65,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: glassTex,
    roughness: 0.28,
    metalness: 0.12,
    transparent: true,
    opacity: 0.88,
  });

  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x1d2330,
    roughness: 0.72,
    metalness: 0.14,
  });
  const seatMat = new THREE.MeshStandardMaterial({
    color: seatColorHex,
    roughness: 0.85,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.36,
    metalness: 0.58,
    envMapIntensity: 0.75,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x60a5fa,
    roughness: 0.34,
    metalness: 0.65,
  });
  const headMat = new THREE.MeshBasicMaterial({
    color: 0xffe49e,
  });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xe11d48 });
  const clearLensMat = new THREE.MeshStandardMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.32,
    roughness: 0.20,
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

  // Тонкий ілюстративний сланцево-графітовий контур силуету авто (як у гуашевому концепті №1!)
  if (bodyMeshes[0]) {
    const outlineMat = new THREE.MeshBasicMaterial({
      color: 0x1b2232,
      side: THREE.BackSide,
    });
    const outlineGeo = bodyMeshes[0].geometry.clone();
    const pAttr = outlineGeo.attributes.position;
    const nAttr = outlineGeo.attributes.normal;
    for (let i = 0; i < pAttr.count; i++) {
      pAttr.setXYZ(
        i,
        pAttr.getX(i) + nAttr.getX(i) * 0.012,
        pAttr.getY(i) + nAttr.getY(i) * 0.012,
        pAttr.getZ(i) + nAttr.getZ(i) * 0.012
      );
    }
    bodyMeshes.push(new THREE.Mesh(outlineGeo, outlineMat));
    disposables.push(outlineGeo, outlineMat);
  }
  void styleId;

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

  const sidewallTex = createTireSidewallTexture();
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x161920,
    roughness: 0.88,
    metalness: 0.06,
  });
  const sidewallMat = new THREE.MeshStandardMaterial({
    map: sidewallTex,
    transparent: true,
    roughness: 0.85,
    depthWrite: false,
  });
  // Легкий темний наліт гальмівного пилу на спицях і полиці диска (живий бойовий стан!)
  const dustedRimCol = new THREE.Color(rim.hex).multiplyScalar(0.84);
  const rimSpokeMat = new THREE.MeshStandardMaterial({
    color: dustedRimCol,
    roughness: 0.36,
    metalness: 0.72,
    envMapIntensity: 1.05,
  });
  const chromeLipMat = new THREE.MeshStandardMaterial({
    color: 0xbac4d0,
    roughness: 0.24,
    metalness: 0.86,
    envMapIntensity: 1.15,
  });
  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x566170, roughness: 0.38, metalness: 0.80 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.38, metalness: 0.30 });
  disposables.push(sidewallTex, tireMat, sidewallMat, rimSpokeMat, chromeLipMat, rotorMat, caliperMat);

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

    // Полірована глибока хром-полка + трафаретний напис TOYO PROXES на боковині гуми!
    const dishLip = new THREE.TorusGeometry(tireR * 0.66, 0.030, 10, 24);
    dishLip.rotateY(Math.PI / 2);
    dishLip.translate(outSign * tireW * 0.44, 0, 0);
    tiltGroup.add(new THREE.Mesh(dishLip, chromeLipMat));
    disposables.push(dishLip);

    const swRing = new THREE.RingGeometry(tireR * 0.69, tireR * 0.96, 24);
    swRing.rotateY(outSign > 0 ? Math.PI / 2 : -Math.PI / 2);
    swRing.translate(outSign * (tireW * 0.49), 0, 0);
    tiltGroup.add(new THREE.Mesh(swRing, sidewallMat));
    disposables.push(swRing);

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
 * ГУАШЕВИЙ ІЛЮСТРАТИВНИЙ АТЛАС КУЗОВА ТА СКЛА (ВАРІАНТ 1 — М'ЯКИЙ МАЛЬОВАНИЙ СТИЛЬ)
 * ============================================================================ */

function buildPainterlyCarAtlas(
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
  const seamCss = `#${bodyCol.clone().multiplyScalar(0.42).getHexString()}`;
  const warmHighCss = `#${bodyCol.clone().multiplyScalar(1.16).getHexString()}`;
  const coolShadeCss = `#${bodyCol.clone().multiplyScalar(0.76).getHexString()}`;
  const accCss = `#${accentCol.getHexString()}`;

  ctx.fillStyle = mainCss;
  ctx.fillRect(0, 0, S, S);

  // --- 1. ЛІВА ПОЛОВИНА (0..256): КАПОТ, ДАХ, БАГАЖНИК ---
  const topGrad = ctx.createLinearGradient(0, 0, 256, 0);
  topGrad.addColorStop(0.0, coolShadeCss);
  topGrad.addColorStop(0.22, warmHighCss);
  topGrad.addColorStop(0.50, mainCss);
  topGrad.addColorStop(0.78, warmHighCss);
  topGrad.addColorStop(1.0, coolShadeCss);
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, 256, S);

  // Легкі поздовжні гуашеві мазки пензля (без різкого зерна!)
  for (let b = 0; b < 24; b++) {
    const bx = 10 + ((b * 29) % 236);
    const by = (b * 41) % (S - 90);
    ctx.fillStyle = b % 2 === 0 ? 'rgba(255,250,240,0.045)' : 'rgba(20,28,45,0.045)';
    ctx.beginPath();
    ctx.roundRect(bx, by, 14, 95, 7);
    ctx.fill();
  }

  // Стильний графітово-сланцевий капот (як на S15 та AE86 у референс-кадрі №1!)
  if (livery === 'carbon_hood' || livery === 'tokyo_tear' || spec.id === 'ae86') {
    const hoodGrad = ctx.createLinearGradient(36, 12, 220, 164);
    hoodGrad.addColorStop(0, '#272f40');
    hoodGrad.addColorStop(0.5, '#333d52');
    hoodGrad.addColorStop(1, '#222938');
    ctx.fillStyle = hoodGrad;
    ctx.beginPath();
    ctx.roundRect(36, 12, 184, 152, 8);
    ctx.fill();
  }

  if (livery === 'twin_stripes') {
    ctx.fillStyle = accCss;
    ctx.fillRect(94, 8, 24, S - 16);
    ctx.fillRect(138, 8, 24, S - 16);
  }

  // Акуратні мальовані лінії зазорів капота та багажника
  ctx.strokeStyle = seamCss;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.roundRect(36, 14, 184, 148, 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.roundRect(46, 404, 164, 86, 6);
  ctx.stroke();

  if (tuning.engineLevel >= 2 && spec.id !== 'charger') {
    ctx.fillStyle = '#1b2230';
    for (let r = 0; r < 3; r++) {
      ctx.beginPath();
      ctx.roundRect(62, 58 + r * 16, 38, 6, 3);
      ctx.roundRect(156, 58 + r * 16, 38, 6, 3);
      ctx.fill();
    }
  }

  // --- 2. ПРАВА ПОЛОВИНА (256..512): БІЧНИЙ ПРОФІЛЬ ДВЕРЕЙ І КРИЛ ---
  const sideGrad = ctx.createLinearGradient(0, S, 0, 0);
  sideGrad.addColorStop(0.0, coolShadeCss);
  sideGrad.addColorStop(0.50, mainCss);
  sideGrad.addColorStop(0.78, warmHighCss);
  sideGrad.addColorStop(1.0, mainCss);
  ctx.fillStyle = sideGrad;
  ctx.fillRect(256, 0, 256, S);

  if (spec.id === 'ae86') {
    // Фірмова охайна двоколірна чорно-біла розмальовка Panda Trueno (точно як у кадрі №1!)
    ctx.fillStyle = '#1f2636';
    ctx.fillRect(256, 318, 256, 194);
    ctx.fillStyle = mainCss;
    ctx.fillRect(256, 334, 256, 12);
  } else if (livery === 'tokyo_tear') {
    ctx.fillStyle = '#232b3b';
    ctx.beginPath();
    ctx.moveTo(276, 456);
    ctx.quadraticCurveTo(368, 248, 504, 272);
    ctx.lineTo(504, 480);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = seamCss;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.roundRect(334, 96, 98, 360, 6);
  ctx.stroke();
  ctx.fillStyle = '#1d2433';
  ctx.beginPath();
  ctx.roundRect(408, 204, 18, 7, 3);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createPainterlyGlassTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  const g = ctx.createLinearGradient(0, 0, S, S);
  g.addColorStop(0.0, '#364663');
  g.addColorStop(0.45, '#222d42');
  g.addColorStop(1.0, '#182030');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  // М'який діагональний гуашевий блік неба по склу
  ctx.fillStyle = 'rgba(186, 208, 238, 0.20)';
  ctx.beginPath();
  ctx.moveTo(S * 0.14, S * 0.88);
  ctx.lineTo(S * 0.56, S * 0.12);
  ctx.lineTo(S * 0.72, S * 0.12);
  ctx.lineTo(S * 0.30, S * 0.88);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createTireSidewallTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createJdmLicensePlateTexture(numText: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e8eef5';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 124, 60);

  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(numText, 64, 43);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
