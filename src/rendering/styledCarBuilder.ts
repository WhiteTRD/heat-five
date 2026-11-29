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

/**
 * Коригує базовий колір фарби під художню палітру обраного стилю
 * (наприклад, стримані благородні тони для Ashen Nocturne замість кислотних).
 */
export function getStyledPaintColor(hex: number, styleId: ArtStyleId): THREE.Color {
  const preset = ART_STYLE_PRESETS[styleId];
  const col = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  col.setHSL(
    hsl.h,
    Math.min(1, hsl.s * preset.paintSaturationMult),
    Math.max(0.06, Math.min(0.92, hsl.l * preset.paintLightnessMult))
  );
  return col;
}

/**
 * Головний конструктор 3D-моделі будь-якого з 5 авто з нуля під обраний візуальний стиль:
 * - 'micro_voxel': справжня об'ємна 3D-воксельна скульптура (7.2 см воксель) із запеченим Voxel Ambient Occlusion у стиках!
 * - 'ashen_diorama': плавний профільований кузов з фасками, вирізаними колісними арками, спицями дисків, супортами та глибоким лаком.
 * - 'hd2d_noir': скульптурний 3D-кузов, розписаний ручним піксель-арт атласом (дизеринг, шви, заклепки) з NearestFilter.
 * - 'satin_touge': чистий гранований індустріальний силует із сатиновою емаллю.
 */
export function buildStyledCar(tuning: TuningConfig, styleId: ArtStyleId): BuiltStyledCar {
  if (styleId === 'micro_voxel') {
    return buildMicroVoxelCar(tuning, styleId);
  }
  return buildSculptedProfileCar(tuning, styleId);
}

/* ============================================================================
 * РУШІЙ 1: СПРАВЖНІЙ 3D МІКРО-ВОКСЕЛЬ ІЗ PER-VERTEX AMBIENT OCCLUSION (Teardown / MagicaVoxel)
 * ============================================================================ */

const enum VoxMat {
  Empty = 0,
  Body = 1,
  Accent = 2,
  DarkTrim = 3,
  Glass = 4,
  GlassGlint = 5,
  Chrome = 6,
  RimMetal = 7,
  Headlight = 8,
  Taillight = 9,
}

function buildMicroVoxelCar(tuning: TuningConfig, styleId: ArtStyleId): BuiltStyledCar {
  const spec = CAR_CATALOG[tuning.carIndex];
  const rawPaint = PAINT_SWATCHES[tuning.paintIndex];
  const livery = LIVERY_LIST[tuning.liveryIndex ?? 0] ?? 'clean';
  const rim = RIM_STYLES[tuning.rimIndex];
  const susp = SUSPENSION_INFO[tuning.suspension];

  const bodyCol = getStyledPaintColor(rawPaint.bodyHex, styleId);
  const accentCol = getStyledPaintColor(rawPaint.accentHex, styleId);
  const rimCol = new THREE.Color(rim.hex);

  const vSize = 0.060; // 6.0 см деталізований 3D мікро-воксель!
  const wideBonus = tuning.aeroStage === 3 ? 0.20 : tuning.aeroStage === 2 ? 0.08 : 0;
  const fullW = spec.width + wideBonus;
  const L = spec.length;
  const H = spec.chassisHeight;
  const rideBaseY = Math.max(0.10, spec.groundClearance + susp.rideDelta);

  const halfNX = Math.max(12, Math.round((fullW * 0.5) / vSize) + 2);
  const nx = halfNX * 2; // парна кількість для ідеальної симетрії ліво-право!
  const ny = Math.max(22, Math.ceil((rideBaseY + H + 0.85) / vSize));
  const nz = Math.max(44, Math.ceil((L + 0.56) / vSize));

  const grid = new Uint8Array(nx * ny * nz);
  const idx = (ix: number, iy: number, iz: number) => (iy * nz + iz) * nx + ix;
  const getV = (ix: number, iy: number, iz: number): number => {
    if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) return 0;
    return grid[idx(ix, iy, iz)];
  };
  const setV = (ix: number, iy: number, iz: number, m: VoxMat) => {
    if (ix >= 0 && ix < nx && iy >= 0 && iy < ny && iz >= 0 && iz < nz) {
      grid[idx(ix, iy, iz)] = m;
    }
  };

  const zOrigin = -(nz * vSize) * 0.5;
  const fAxleZ = -L * 0.305;
  const rAxleZ = L * 0.305;
  const tireR = 0.33 * spec.wheelScale;
  const archCutR = tireR + 0.075;
  const halfBodyW = spec.width * 0.5;

  const cabZ0 = spec.cabinOffsetZ - spec.cabinLength * 0.52;
  const cabZ1 =
    spec.id === 'ae86'
      ? L * 0.44
      : spec.id === 'charger'
        ? spec.cabinOffsetZ + spec.cabinLength * 0.62
        : spec.cabinOffsetZ + spec.cabinLength * 0.52;
  const cabTopH = spec.id === 'raptor' ? 0.50 : 0.43;

  for (let iy = 0; iy < ny; iy++) {
    const y = (iy + 0.5) * vSize;
    for (let iz = 0; iz < nz; iz++) {
      const z = zOrigin + (iz + 0.5) * vSize;
      for (let ix = 0; ix < nx; ix++) {
        const x = (ix - halfNX + 0.5) * vSize;
        const ax = Math.abs(x);

        // 1. Розрахунок верхньої лінії основного корпусу по Z (похилий капот, багажник або кузов пікапа)
        if (z < -L * 0.51 || z > L * 0.52) continue;

        let deckTop = rideBaseY + H;
        const frontT = Math.max(0, (-z - L * 0.12) / (L * 0.38));
        if (frontT > 0) {
          const noseDrop = spec.id === 'charger' || spec.id === 'raptor' ? 0.10 : 0.20;
          deckTop -= frontT * frontT * noseDrop;
        }
        // Понтони крил трохи вищі за центр капота (справжня автомобільна пластика!)
        if (ax > halfBodyW * 0.58 && z < -0.15) {
          deckTop += 0.04;
        }
        // Кок-ботл підйом заднього крила у Charger 70
        if (spec.id === 'charger' && z > 0.25) {
          deckTop += 0.055;
        }
        // Відкритий вантажний кузов пікапа у Baja Raid 4x4
        const inPickupBed =
          spec.id === 'raptor' && z > cabZ1 + 0.06 && z < L * 0.45 && ax < halfBodyW * 0.74;
        if (inPickupBed) {
          deckTop = rideBaseY + H * 0.52;
        }

        // Звуження носа та корми у плані (taper)
        let localHalfW = halfBodyW;
        if (z < -L * 0.34) {
          localHalfW -= ((-z - L * 0.34) / (L * 0.18)) * 0.11;
        } else if (z > L * 0.38) {
          localHalfW -= ((z - L * 0.38) / (L * 0.14)) * 0.07;
        }

        // 2. Розширені колісні арки (Widebody / Fender flares)
        const distFrontAxle = Math.abs(z - fAxleZ);
        const distRearAxle = Math.abs(z - rAxleZ);
        const nearWheelZ = distFrontAxle < archCutR * 1.12 || distRearAxle < archCutR * 1.12;
        if (nearWheelZ && y < rideBaseY + H * 0.86) {
          localHalfW += wideBonus * 0.5 + (spec.id === 'raptor' ? 0.07 : 0.03);
        }

        // 3. Порожнина колісних арок для зовнішньої частини крила
        const dFrontWell = Math.hypot(z - fAxleZ, y - tireR);
        const dRearWell = Math.hypot(z - rAxleZ, y - tireR);
        const inWheelCutout =
          (dFrontWell < archCutR || dRearWell < archCutR) && ax > halfBodyW * 0.56;

        // Нижній спліттер / пороги
        const sillBottom =
          tuning.aeroStage >= 1 && !inWheelCutout ? Math.max(0.07, rideBaseY - 0.04) : rideBaseY;

        if (y >= sillBottom && y <= deckTop && ax <= localHalfW && !inWheelCutout) {
          let mat: VoxMat = VoxMat.Body;

          // Спліттер та пороги внизу
          if (y < sillBottom + vSize * 1.1 && tuning.aeroStage >= 1) {
            mat = VoxMat.DarkTrim;
          }
          // AE86 фірмова чорна нижня смуга Panda Trueno + чорний карбоновий капот!
          else if (spec.id === 'ae86' && y < rideBaseY + H * 0.42) {
            mat = VoxMat.DarkTrim;
          } else if (
            (livery === 'carbon_hood' || spec.id === 'ae86') &&
            z < cabZ0 + 0.05 &&
            ax < halfBodyW * 0.64 &&
            y > deckTop - vSize * 1.4
          ) {
            mat = VoxMat.DarkTrim;
          } else if (
            livery === 'twin_stripes' &&
            ax > 0.10 &&
            ax < 0.30 &&
            y > deckTop - vSize * 1.4
          ) {
            mat = VoxMat.Accent;
          } else if (
            livery === 'tokyo_tear' &&
            ((z < -0.2 && ax < 0.36 && y > deckTop - vSize * 1.4) ||
              (ax > localHalfW - vSize * 1.3 && Math.abs(z) < L * 0.28 && y < rideBaseY + H * 0.72))
          ) {
            mat = VoxMat.Accent;
          } else if (spec.id === 'raptor' && nearWheelZ && ax > halfBodyW * 0.94) {
            mat = VoxMat.DarkTrim;
          }

          setV(ix, iy, iz, mat);
        }

        // 4. Кабіна з похилим лобовим і заднім склом (Tumblehome звуження догори!)
        const cabBase = rideBaseY + H - 0.02;
        if (y >= cabBase && y <= cabBase + cabTopH && z >= cabZ0 && z <= cabZ1) {
          const hFrac = (y - cabBase) / cabTopH;
          const frontRake = hFrac * 0.42; // нахил лобового скла ~38°
          const rearSlopeFactor = spec.id === 'ae86' ? 0.82 : spec.id === 'charger' ? 0.64 : 0.44;
          const rearRake = hFrac * rearSlopeFactor;
          const zMinAtY = cabZ0 + frontRake;
          const zMaxAtY = cabZ1 - rearRake;

          const cabHalfW = halfBodyW * (0.84 - hFrac * 0.13); // звуження бічних вікон догори!
          if (z >= zMinAtY && z <= zMaxAtY && ax <= cabHalfW) {
            const isRoofCap = hFrac > 0.80;
            const isPillar =
              (Math.abs(z - zMinAtY) < vSize * 1.15 && ax > cabHalfW - vSize * 1.4) ||
              (Math.abs(z - zMaxAtY) < vSize * 1.35 && ax > cabHalfW - vSize * 1.6);

            if (isRoofCap || isPillar) {
              setV(ix, iy, iz, livery === 'twin_stripes' && ax > 0.10 && ax < 0.30 ? VoxMat.Accent : VoxMat.Body);
            } else {
              // Діагональний відблиск на темному склі
              const glintBand = Math.abs((x + z * 0.7 + y * 0.5) * 4.2) % 2.4 < 0.32;
              setV(ix, iy, iz, glintBand ? VoxMat.GlassGlint : VoxMat.Glass);
            }
          }
        }
      }
    }
  }

  // 5. Унікальні воксельні деталі кожної з 5 культових моделей!
  const stampBox = (
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    mat: VoxMat
  ) => {
    for (let iy = 0; iy < ny; iy++) {
      const y = (iy + 0.5) * vSize;
      if (y < y0 || y > y1) continue;
      for (let iz = 0; iz < nz; iz++) {
        const z = zOrigin + (iz + 0.5) * vSize;
        if (z < z0 || z > z1) continue;
        for (let ix = 0; ix < nx; ix++) {
          const x = (ix - halfNX + 0.5) * vSize;
          if (x >= x0 && x <= x1) setV(ix, iy, iz, mat);
        }
      }
    }
  };

  const noseZ = -L * 0.5;
  const tailZ = L * 0.5;

  // Бічні дзеркала
  const mirZ = cabZ0 + 0.28;
  const mirY = rideBaseY + H + 0.06;
  stampBox(-halfBodyW - 0.14, -halfBodyW + 0.02, mirY, mirY + 0.11, mirZ - 0.08, mirZ + 0.08, VoxMat.Body);
  stampBox(halfBodyW - 0.02, halfBodyW + 0.14, mirY, mirY + 0.11, mirZ - 0.08, mirZ + 0.08, VoxMat.Body);

  if (spec.id === 'ae86') {
    // Відкриті сліпі фари (Pop-up headlights!)
    const popY = rideBaseY + H - 0.12;
    stampBox(-0.68, -0.38, popY, popY + 0.20, noseZ + 0.04, noseZ + 0.28, VoxMat.DarkTrim);
    stampBox(0.38, 0.68, popY, popY + 0.20, noseZ + 0.04, noseZ + 0.28, VoxMat.DarkTrim);
    stampBox(-0.64, -0.42, popY + 0.02, popY + 0.16, noseZ - 0.02, noseZ + 0.07, VoxMat.Headlight);
    stampBox(0.42, 0.64, popY + 0.02, popY + 0.16, noseZ - 0.02, noseZ + 0.07, VoxMat.Headlight);
    // Широкі задні ліхтарі Sprinter Trueno
    stampBox(-0.78, -0.26, rideBaseY + 0.22, rideBaseY + 0.39, tailZ - 0.06, tailZ + 0.05, VoxMat.Taillight);
    stampBox(0.26, 0.78, rideBaseY + 0.22, rideBaseY + 0.39, tailZ - 0.06, tailZ + 0.05, VoxMat.Taillight);
  } else if (spec.id === 's15') {
    // Хижі вузькі ксенонові фари S15 + фронтальний інтеркулер FMIC
    stampBox(-0.84, -0.40, rideBaseY + 0.20, rideBaseY + 0.34, noseZ - 0.03, noseZ + 0.12, VoxMat.Headlight);
    stampBox(0.40, 0.84, rideBaseY + 0.20, rideBaseY + 0.34, noseZ - 0.03, noseZ + 0.12, VoxMat.Headlight);
    stampBox(-0.42, 0.42, rideBaseY + 0.05, rideBaseY + 0.24, noseZ - 0.04, noseZ + 0.08, VoxMat.Chrome);
    stampBox(-0.86, -0.30, rideBaseY + 0.26, rideBaseY + 0.42, tailZ - 0.06, tailZ + 0.05, VoxMat.Taillight);
    stampBox(0.30, 0.86, rideBaseY + 0.26, rideBaseY + 0.42, tailZ - 0.06, tailZ + 0.05, VoxMat.Taillight);
  } else if (spec.id === 'charger') {
    // Хромована втоплена решітка Dodge Charger 70 + круглі фари всередині + V8 Supercharger Blower!
    stampBox(-0.92, 0.92, rideBaseY + 0.14, rideBaseY + 0.48, noseZ - 0.04, noseZ + 0.08, VoxMat.Chrome);
    stampBox(-0.82, 0.82, rideBaseY + 0.19, rideBaseY + 0.42, noseZ - 0.05, noseZ + 0.06, VoxMat.DarkTrim);
    stampBox(-0.74, -0.48, rideBaseY + 0.22, rideBaseY + 0.38, noseZ - 0.05, noseZ + 0.04, VoxMat.Headlight);
    stampBox(0.48, 0.74, rideBaseY + 0.22, rideBaseY + 0.38, noseZ - 0.05, noseZ + 0.04, VoxMat.Headlight);
    // Суцільна смуга ліхтаря Charger + хромований задній бампер
    stampBox(-0.92, 0.92, rideBaseY + 0.08, rideBaseY + 0.22, tailZ - 0.04, tailZ + 0.07, VoxMat.Chrome);
    stampBox(-0.84, 0.84, rideBaseY + 0.26, rideBaseY + 0.42, tailZ - 0.04, tailZ + 0.06, VoxMat.Taillight);
    // Масивний хромований нагнітач V8 над капотом!
    const bTop = rideBaseY + H;
    stampBox(-0.28, 0.28, bTop - 0.04, bTop + 0.24, -0.95, -0.35, VoxMat.Chrome);
    stampBox(-0.23, 0.23, bTop + 0.22, bTop + 0.38, -0.92, -0.46, VoxMat.RimMetal);
    stampBox(-0.19, 0.19, bTop + 0.24, bTop + 0.36, -0.96, -0.88, VoxMat.Taillight);
  } else if (spec.id === 'raptor') {
    // Сталевий кенгурятник, прожектори на даху, трубчастий каркас у кузові + запаска!
    stampBox(-0.76, 0.76, rideBaseY - 0.06, rideBaseY + 0.32, noseZ - 0.11, noseZ + 0.04, VoxMat.DarkTrim);
    stampBox(-0.56, 0.56, rideBaseY - 0.10, rideBaseY + 0.06, noseZ - 0.12, noseZ + 0.02, VoxMat.Chrome);
    stampBox(-0.94, -0.54, rideBaseY + 0.24, rideBaseY + 0.50, noseZ - 0.04, noseZ + 0.08, VoxMat.Headlight);
    stampBox(0.54, 0.94, rideBaseY + 0.24, rideBaseY + 0.50, noseZ - 0.04, noseZ + 0.08, VoxMat.Headlight);
    // Люстра прожекторів на даху
    const roofBarY = rideBaseY + H + cabTopH;
    stampBox(-0.68, 0.68, roofBarY, roofBarY + 0.13, cabZ0 + 0.30, cabZ0 + 0.48, VoxMat.DarkTrim);
    stampBox(-0.62, 0.62, roofBarY + 0.02, roofBarY + 0.11, cabZ0 + 0.26, cabZ0 + 0.34, VoxMat.Headlight);
    // Дуги безпеки та запасне колесо в кузові
    for (let s = 0; s < 8; s++) {
      const t = s / 7;
      const rz = cabZ1 + 0.05 + t * 0.95;
      const ry = rideBaseY + H + (1 - t) * 0.40;
      stampBox(-0.76, -0.62, ry - 0.07, ry + 0.07, rz - 0.07, rz + 0.07, VoxMat.DarkTrim);
      stampBox(0.62, 0.76, ry - 0.07, ry + 0.07, rz - 0.07, rz + 0.07, VoxMat.DarkTrim);
    }
    stampBox(-0.38, 0.38, rideBaseY + H * 0.52, rideBaseY + H + 0.18, L * 0.12, L * 0.38, VoxMat.DarkTrim);
    stampBox(-0.20, 0.20, rideBaseY + H * 0.64, rideBaseY + H + 0.06, L * 0.18, L * 0.32, VoxMat.RimMetal);
    stampBox(-0.98, -0.78, rideBaseY + 0.22, rideBaseY + 0.54, tailZ - 0.06, tailZ + 0.05, VoxMat.Taillight);
    stampBox(0.78, 0.98, rideBaseY + 0.22, rideBaseY + 0.54, tailZ - 0.06, tailZ + 0.05, VoxMat.Taillight);
  } else if (spec.id === 'r34') {
    // Культовий інтеркулер GT-R + 4 круглі задні ліхтарі Skyline!
    stampBox(-0.52, 0.52, rideBaseY + 0.04, rideBaseY + 0.26, noseZ - 0.04, noseZ + 0.08, VoxMat.Chrome);
    stampBox(-0.88, -0.44, rideBaseY + 0.24, rideBaseY + 0.38, noseZ - 0.04, noseZ + 0.10, VoxMat.Headlight);
    stampBox(0.44, 0.88, rideBaseY + 0.24, rideBaseY + 0.38, noseZ - 0.04, noseZ + 0.10, VoxMat.Headlight);
    // Чотири роздільні блоки задніх вогнів GT-R
    stampBox(-0.86, -0.64, rideBaseY + 0.28, rideBaseY + 0.46, tailZ - 0.05, tailZ + 0.06, VoxMat.Taillight);
    stampBox(-0.54, -0.36, rideBaseY + 0.30, rideBaseY + 0.44, tailZ - 0.05, tailZ + 0.06, VoxMat.Taillight);
    stampBox(0.36, 0.54, rideBaseY + 0.30, rideBaseY + 0.44, tailZ - 0.05, tailZ + 0.06, VoxMat.Taillight);
    stampBox(0.64, 0.86, rideBaseY + 0.28, rideBaseY + 0.46, tailZ - 0.05, tailZ + 0.06, VoxMat.Taillight);
  }

  // Антикрила та вихлопні труби
  if (spec.id !== 'raptor' && (tuning.aeroStage >= 2 || spec.id === 'r34')) {
    const wY = rideBaseY + H;
    const wH = tuning.aeroStage === 3 ? 0.34 : 0.22;
    const wSpan = halfBodyW + (tuning.aeroStage === 3 ? 0.14 : 0.02);
    stampBox(-0.58, -0.46, wY, wY + wH, tailZ - 0.28, tailZ - 0.08, VoxMat.DarkTrim);
    stampBox(0.46, 0.58, wY, wY + wH, tailZ - 0.28, tailZ - 0.08, VoxMat.DarkTrim);
    stampBox(
      -wSpan,
      wSpan,
      wY + wH - 0.04,
      wY + wH + 0.06,
      tailZ - 0.32,
      tailZ + 0.04,
      tuning.aeroStage === 3 ? VoxMat.DarkTrim : VoxMat.Body
    );
    if (tuning.aeroStage === 3) {
      stampBox(-wSpan - 0.06, -wSpan + 0.02, wY + wH - 0.14, wY + wH + 0.12, tailZ - 0.36, tailZ + 0.08, VoxMat.RimMetal);
      stampBox(wSpan - 0.02, wSpan + 0.06, wY + wH - 0.14, wY + wH + 0.12, tailZ - 0.36, tailZ + 0.08, VoxMat.RimMetal);
    }
  } else if (spec.id === 'ae86' || tuning.aeroStage === 1) {
    const wY = rideBaseY + H;
    stampBox(-halfBodyW * 0.92, halfBodyW * 0.92, wY, wY + 0.13, tailZ - 0.18, tailZ + 0.04, VoxMat.DarkTrim);
  }

  // Патрубки вихлопу
  stampBox(-0.66, -0.46, rideBaseY + 0.02, rideBaseY + 0.16, tailZ - 0.04, tailZ + 0.14, VoxMat.Chrome);
  stampBox(0.46, 0.66, rideBaseY + 0.02, rideBaseY + 0.16, tailZ - 0.04, tailZ + 0.14, VoxMat.Chrome);

  // 6. Тріангуляція відкритих граней вокселів із 3D Voxel Ambient Occlusion у кожній вершині!
  const palette: Record<number, THREE.Color> = {
    [VoxMat.Body]: bodyCol,
    [VoxMat.Accent]: accentCol,
    [VoxMat.DarkTrim]: new THREE.Color(0x181d28),
    [VoxMat.Glass]: new THREE.Color(0x131e30),
    [VoxMat.GlassGlint]: new THREE.Color(0x52759e),
    [VoxMat.Chrome]: new THREE.Color(0xdbe3ee),
    [VoxMat.RimMetal]: rimCol,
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

  const cornerSigns: Array<[number, number]> = [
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
        if (m === VoxMat.Empty) continue;
        const cx = (ix - halfNX + 0.5) * vSize;

        if (m === VoxMat.Headlight || m === VoxMat.Taillight) {
          // Емісивні вокселі фар — окремий меш для чистого HDR-свічення
          const anyAir =
            getV(ix + 1, iy, iz) === 0 ||
            getV(ix - 1, iy, iz) === 0 ||
            getV(ix, iy + 1, iz) === 0 ||
            getV(ix, iy - 1, iz) === 0 ||
            getV(ix, iy, iz + 1) === 0 ||
            getV(ix, iy, iz - 1) === 0;
          if (anyAir) {
            const bg = new THREE.BoxGeometry(vSize, vSize, vSize);
            bg.translate(cx, cy, cz);
            (m === VoxMat.Headlight ? headGeos : tailGeos).push(bg);
          }
          continue;
        }

        const baseC = palette[m] ?? bodyCol;
        const hs = vSize * 0.5;

        for (const d of dirs) {
          const nxI = ix + d.n[0];
          const nyI = iy + d.n[1];
          const nzI = iz + d.n[2];
          if (getV(nxI, nyI, nzI) !== VoxMat.Empty) continue;

          const quadPos: Array<[number, number, number]> = [];
          const quadAO: number[] = [];

          for (const [su, sv] of cornerSigns) {
            const px = cx + (d.n[0] + d.u[0] * su + d.v[0] * sv) * hs;
            const py = cy + (d.n[1] + d.u[1] * su + d.v[1] * sv) * hs;
            const pz = cz + (d.n[2] + d.u[2] * su + d.v[2] * sv) * hs;
            quadPos.push([px, py, pz]);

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
            // Земля також дає м'яке затінення нижнім вокселям порогів
            const groundOcc = iy === 0 && sv < 0 && d.n[1] === 0 ? 0.10 : 0;
            quadAO.push(Math.max(0.46, (1.0 - occ * 0.145 - groundOcc) * d.shade));
          }

          // Обираємо діагональ тріангуляції без анізотропних артефактів AO!
          const triIndices =
            quadAO[0] + quadAO[2] > quadAO[1] + quadAO[3]
              ? [0, 1, 2, 0, 2, 3]
              : [1, 2, 3, 1, 3, 0];

          for (const ti of triIndices) {
            positions.push(quadPos[ti][0], quadPos[ti][1], quadPos[ti][2]);
            normals.push(d.n[0], d.n[1], d.n[2]);
            const f = quadAO[ti];
            colors.push(
              Math.min(1, baseC.r * f),
              Math.min(1, baseC.g * f),
              Math.min(1, baseC.b * f)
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
    roughness: 0.42,
    metalness: 0.16,
    envMapIntensity: 0.85,
  });
  const mainVoxMesh = new THREE.Mesh(voxGeo, voxMat);
  mainVoxMesh.castShadow = true;
  mainVoxMesh.receiveShadow = true;
  bodyMeshes.push(mainVoxMesh);
  disposables.push(voxGeo, voxMat);

  const headMat = new THREE.MeshBasicMaterial({
    color: tuning.engineLevel >= 3 ? 0xdbeafe : 0xffe7a8,
  });
  disposables.push(headMat);
  if (headGeos.length > 0) {
    const hg = mergeGeometries(headGeos);
    for (const g of headGeos) g.dispose();
    bodyMeshes.push(new THREE.Mesh(hg, headMat));
    disposables.push(hg);
  }

  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xff2e58 });
  disposables.push(tailLightMat);
  if (tailGeos.length > 0) {
    const tg = mergeGeometries(tailGeos);
    for (const g of tailGeos) g.dispose();
    bodyMeshes.push(new THREE.Mesh(tg, tailLightMat));
    disposables.push(tg);
  }

  // Воксельні колеса з протектором і увігнутими бронзовими/хром дисками!
  const wheelFL = new THREE.Group();
  const wheelFR = new THREE.Group();
  const wheelRL = new THREE.Group();
  const wheelRR = new THREE.Group();

  const buildVoxelWheel = (wg: THREE.Group, wx: number, wz: number, isRight: boolean) => {
    const wBoxes: THREE.BufferGeometry[] = [];
    const rBoxes: THREE.BufferGeometry[] = [];
    const wHalfW = 0.16 * spec.wheelScale;
    const wStep = 0.062;
    const stepsR = Math.ceil(tireR / wStep);
    const stepsX = Math.max(2, Math.round(wHalfW / wStep));

    for (let iy = -stepsR; iy <= stepsR; iy++) {
      for (let iz = -stepsR; iz <= stepsR; iz++) {
        const rr = Math.hypot(iy * wStep, iz * wStep);
        if (rr > tireR) continue;
        for (let ix = -stepsX; ix <= stepsX; ix++) {
          const isOuterFace = isRight ? ix === stepsX : ix === -stepsX;
          const bg = new THREE.BoxGeometry(wStep * 0.98, wStep * 0.98, wStep * 0.98);
          bg.translate(ix * wStep, iy * wStep, iz * wStep);
          if (isOuterFace && rr < tireR * 0.62) {
            rBoxes.push(bg);
          } else {
            wBoxes.push(bg);
          }
        }
      }
    }

    const tMat = new THREE.MeshStandardMaterial({ color: 0x131720, roughness: 0.9 });
    const dMat = new THREE.MeshStandardMaterial({
      color: rim.hex,
      roughness: 0.35,
      metalness: 0.68,
    });
    disposables.push(tMat, dMat);

    if (wBoxes.length > 0) {
      const mg = mergeGeometries(wBoxes);
      for (const b of wBoxes) b.dispose();
      const m = new THREE.Mesh(mg, tMat);
      m.castShadow = true;
      wg.add(m);
      disposables.push(mg);
    }
    if (rBoxes.length > 0) {
      const rg = mergeGeometries(rBoxes);
      for (const b of rBoxes) b.dispose();
      wg.add(new THREE.Mesh(rg, dMat));
      disposables.push(rg);
    }
    wg.position.set(wx, tireR, wz);
  };

  const trackHalfX = halfBodyW + wideBonus * 0.38 - 0.03;
  buildVoxelWheel(wheelFL, -trackHalfX, fAxleZ, false);
  buildVoxelWheel(wheelFR, trackHalfX, fAxleZ, true);
  buildVoxelWheel(wheelRL, -trackHalfX, rAxleZ, false);
  buildVoxelWheel(wheelRR, trackHalfX, rAxleZ, true);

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
 * РУШІЙ 2: СКУЛЬПТУРНИЙ ПРОФІЛЬОВАНИЙ 3D-КУЗОВ З АРКАМИ, ФАСКАМИ ТА СПИЦЯМИ ДИСКІВ
 * Використовується для:
 *  - 'ashen_diorama' (Dark Souls похмурий діорамний PBR з автомобільним лаком)
 *  - 'hd2d_noir' (Піксель-арт атлас із дизерингом на плавних 3D-формах)
 *  - 'satin_touge' (Чистий гранований сатиновий дизайн)
 * ============================================================================ */

function buildSculptedProfileCar(tuning: TuningConfig, styleId: ArtStyleId): BuiltStyledCar {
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
  const wideBonus = tuning.aeroStage === 3 ? 0.20 : tuning.aeroStage === 2 ? 0.08 : 0;
  const rideBaseY = Math.max(0.09, spec.groundClearance + susp.rideDelta);
  const y0 = rideBaseY;

  const tireR = 0.33 * spec.wheelScale;
  const archR = tireR + 0.075;
  const fAxleZ = -L * 0.305;
  const rAxleZ = L * 0.305;

  const bodyGeos: THREE.BufferGeometry[] = [];
  const accentGeos: THREE.BufferGeometry[] = [];
  const darkTrimGeos: THREE.BufferGeometry[] = [];
  const glassGeos: THREE.BufferGeometry[] = [];
  const chromeGeos: THREE.BufferGeometry[] = [];
  const goldGeos: THREE.BufferGeometry[] = [];
  const headGeos: THREE.BufferGeometry[] = [];
  const tailGeos: THREE.BufferGeometry[] = [];

  const fullUVWidth = W + wideBonus + 0.08;

  // Універсальна проєкція UV на 2-зонний атлас (ліва половина [0..0.5] = вигляд зверху, права [0.5..1.0] = бічний профіль дверей!)
  const applyCarAtlasUV = (g: THREE.BufferGeometry) => {
    const gNonIdx = g.index ? g.toNonIndexed() : g;
    if (gNonIdx !== g) g.dispose();
    gNonIdx.computeVertexNormals();

    const pos = gNonIdx.attributes.position;
    const nrm = gNonIdx.attributes.normal;
    const uvs = new Float32Array(pos.count * 2);

    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const nx = Math.abs(nrm.getX(i));

      if (nx > 0.65) {
        // Бічні двері та крила -> права половина атласу [0.52 .. 0.98]
        const uSide = 0.52 + Math.max(0, Math.min(1, pz / L + 0.5)) * 0.46;
        const vSide = Math.max(0.03, Math.min(0.97, (py - y0) / (H + 0.48)));
        uvs[i * 2] = uSide;
        uvs[i * 2 + 1] = vSide;
      } else {
        // Капот, дах, багажник, бампери -> ліва половина атласу [0.02 .. 0.48]
        const uTop = 0.02 + Math.max(0, Math.min(1, px / fullUVWidth + 0.5)) * 0.46;
        const vTop = Math.max(0.02, Math.min(0.98, 1.0 - (pz / L + 0.5)));
        uvs[i * 2] = uTop;
        uvs[i * 2 + 1] = vTop;
      }
    }
    gNonIdx.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return gNonIdx;
  };

  const pushPart = (arr: THREE.BufferGeometry[], g: THREE.BufferGeometry, mapAtlas = false) => {
    if (mapAtlas) {
      arr.push(applyCarAtlasUV(g));
    } else {
      const nonIdx = g.index ? g.toNonIndexed() : g;
      if (nonIdx !== g) g.dispose();
      nonIdx.computeVertexNormals();
      arr.push(nonIdx);
    }
  };

  // Допоміжна екструзія 2D-профілю (z, y) вздовж осі X авто з м'якою фаскою!
  const extrudeSideProfile = (
    pts: Array<[number, number]>,
    widthX: number,
    bevelSize: number,
    bevelSegs: number
  ): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i][0], pts[i][1]);
    }
    shape.closePath();

    const innerDepth = Math.max(0.1, widthX - bevelSize * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: innerDepth,
      bevelEnabled: bevelSize > 0.001,
      bevelThickness: bevelSize,
      bevelSize: bevelSize * 0.85,
      bevelSegments: bevelSegs,
      curveSegments: 8,
    });
    geo.translate(0, 0, -innerDepth * 0.5);
    geo.rotateY(-Math.PI / 2);
    return geo;
  };

  const bevelSegs = styleId === 'satin_touge' ? 1 : 3;

  // 1. Скульптурний нижній кузов із вирізаними колісними арками та індивідуальною лінією капота/корми!
  const sillY = y0 + 0.02;
  const noseTipY =
    spec.id === 'raptor' ? y0 + 0.24 : spec.id === 'charger' ? y0 + 0.18 : y0 + 0.11;
  const noseShoulderY =
    spec.id === 'raptor'
      ? y0 + H * 0.96
      : spec.id === 'charger'
        ? y0 + H * 0.92
        : y0 + H * 0.72;
  const cowlZ = spec.cabinOffsetZ - spec.cabinLength * 0.52;
  const waistY = y0 + H;
  const rearDeckY =
    spec.id === 'raptor'
      ? y0 + H * 0.94
      : spec.id === 'charger'
        ? y0 + H * 1.07
        : y0 + H * 1.02;

  const archSteps = 7;
  const lowerPts: Array<[number, number]> = [];
  lowerPts.push([-halfL + 0.07, sillY + 0.03]);
  lowerPts.push([fAxleZ - archR, sillY]);
  for (let s = 1; s < archSteps; s++) {
    const ang = Math.PI - (s / archSteps) * Math.PI;
    lowerPts.push([
      fAxleZ + Math.cos(ang) * archR,
      Math.max(sillY, tireR + Math.sin(ang) * archR),
    ]);
  }
  lowerPts.push([fAxleZ + archR, sillY]);
  lowerPts.push([rAxleZ - archR, sillY]);
  for (let s = 1; s < archSteps; s++) {
    const ang = Math.PI - (s / archSteps) * Math.PI;
    lowerPts.push([
      rAxleZ + Math.cos(ang) * archR,
      Math.max(sillY, tireR + Math.sin(ang) * archR),
    ]);
  }
  lowerPts.push([rAxleZ + archR, sillY + 0.02]);
  lowerPts.push([halfL - 0.05, y0 + 0.14]);
  lowerPts.push([halfL, rearDeckY - 0.04]);
  lowerPts.push([halfL - 0.08, rearDeckY]);

  if (spec.id === 'raptor') {
    // Борти кузова пікапа + відкрита ніша вантажної платформи всередині
    lowerPts.push([cowlZ + spec.cabinLength + 0.08, waistY]);
  } else if (spec.id === 'charger') {
    // М'язистий Coke-bottle вигин заднього крила Charger 70!
    lowerPts.push([0.35, rearDeckY + 0.03]);
    lowerPts.push([0.05, waistY - 0.02]);
  }

  lowerPts.push([cowlZ, waistY]);
  lowerPts.push([-halfL + 0.34, noseShoulderY]);
  lowerPts.push([-halfL, noseTipY + 0.14]);
  lowerPts.push([-halfL + 0.02, noseTipY]);

  pushPart(bodyGeos, extrudeSideProfile(lowerPts, W * 0.96, 0.055, bevelSegs), true);

  // Темний внутрішній підкрилок/днище (щоб крізь вирізані колісні ніші не просвічував асфальт)
  const chassisCore = new THREE.BoxGeometry(W * 0.62, H * 0.72, L * 0.86);
  chassisCore.translate(0, y0 + H * 0.38, 0);
  pushPart(darkTrimGeos, chassisCore);

  // Рельєфні мускулисті розширювачі колісних арок (лише по зовнішніх боках крил — не перекривають капот!)
  const flareOut = wideBonus * 0.5 + (spec.id === 'raptor' ? 0.09 : 0.035);
  const addFenderFlare = (axleZ: number) => {
    const fPts: Array<[number, number]> = [];
    const rOuter = archR + 0.085;
    const rInner = archR - 0.015;
    for (let s = 0; s <= 6; s++) {
      const ang = Math.PI - (s / 6) * Math.PI;
      fPts.push([
        axleZ + Math.cos(ang) * rOuter,
        Math.max(sillY, tireR + Math.sin(ang) * (rOuter * 0.94)),
      ]);
    }
    for (let s = 6; s >= 0; s--) {
      const ang = Math.PI - (s / 6) * Math.PI;
      fPts.push([
        axleZ + Math.cos(ang) * rInner,
        Math.max(sillY, tireR + Math.sin(ang) * rInner),
      ]);
    }
    const flareThick = 0.13 + flareOut;
    for (const side of [-1, 1]) {
      const flareGeo = extrudeSideProfile(fPts, flareThick, 0.022, bevelSegs);
      flareGeo.translate(side * (W * 0.46 + flareOut * 0.45), 0, 0);
      pushPart(spec.id === 'raptor' ? darkTrimGeos : bodyGeos, flareGeo, spec.id !== 'raptor');
    }
  };
  addFenderFlare(fAxleZ);
  addFenderFlare(rAxleZ);

  // 2. Похила скульптурна кабіна (лобове скло під кутом 36°, звуження стійок і фірмовий схил даху!)
  const cabH = spec.id === 'raptor' ? 0.50 : 0.44;
  const cabZStart = cowlZ + 0.04;
  const cabZEnd =
    spec.id === 'ae86'
      ? halfL - 0.18 // довгий фастбек ліфтбека AE86!
      : spec.id === 'charger'
        ? spec.cabinOffsetZ + spec.cabinLength * 0.62
        : spec.cabinOffsetZ + spec.cabinLength * 0.50;

  const windshieldTopZ = cabZStart + 0.46;
  const roofRearZ =
    spec.id === 'ae86'
      ? cabZStart + 0.96
      : spec.id === 'raptor'
        ? cabZEnd - 0.14
        : cabZEnd - 0.46;

  const glassPts: Array<[number, number]> = [
    [cabZStart + 0.03, waistY - 0.02],
    [cabZEnd - 0.03, waistY - 0.02],
    [roofRearZ - 0.02, waistY + cabH - 0.04],
    [windshieldTopZ + 0.02, waistY + cabH - 0.04],
  ];
  pushPart(glassGeos, extrudeSideProfile(glassPts, W * 0.79, 0.035, bevelSegs));

  // Металева кришка даху та бічні стійки A/C-pillars
  const roofCapPts: Array<[number, number]> = [
    [windshieldTopZ - 0.02, waistY + cabH - 0.06],
    [roofRearZ + 0.03, waistY + cabH - 0.06],
    [roofRearZ - 0.03, waistY + cabH + 0.03],
    [windshieldTopZ + 0.04, waistY + cabH + 0.03],
  ];
  pushPart(bodyGeos, extrudeSideProfile(roofCapPts, W * 0.74, 0.025, bevelSegs), true);

  // Рамки стійок вітрового та заднього скла
  const addPillarPair = (z0: number, yA: number, z1: number, yB: number, thick: number) => {
    const dx = z1 - z0;
    const dy = yB - yA;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    for (const side of [-1, 1]) {
      const p = new THREE.BoxGeometry(0.055, thick, len);
      p.rotateX(-angle);
      p.translate(side * W * 0.385, (yA + yB) * 0.5, (z0 + z1) * 0.5);
      pushPart(bodyGeos, p, true);
    }
  };
  addPillarPair(cabZStart + 0.05, waistY, windshieldTopZ + 0.02, waistY + cabH, 0.055);
  addPillarPair(roofRearZ, waistY + cabH, cabZEnd - 0.05, waistY + 0.02, spec.id === 'charger' ? 0.11 : 0.075);

  // Аеродинамічні дзеркала на ніжках
  for (const side of [-1, 1]) {
    const stalk = new THREE.BoxGeometry(0.10, 0.04, 0.05);
    stalk.translate(side * (W * 0.45), waistY + 0.05, cabZStart + 0.30);
    pushPart(darkTrimGeos, stalk);
    const cap = new THREE.BoxGeometry(0.16, 0.09, 0.13);
    cap.translate(side * (W * 0.52), waistY + 0.08, cabZStart + 0.31);
    pushPart(bodyGeos, cap, true);
  }

  // 3. Передній спліттер, пороги та задній дифузор
  if (tuning.aeroStage >= 1) {
    const lipExt = tuning.aeroStage === 3 ? 0.14 : 0.07;
    const frontLip = new THREE.BoxGeometry(W + wideBonus + 0.06, 0.055, 0.36 + lipExt);
    frontLip.translate(0, sillY - 0.01, -halfL + 0.14);
    pushPart(darkTrimGeos, frontLip);

    const diffuser = new THREE.BoxGeometry(W * 0.88, 0.09, 0.24);
    diffuser.translate(0, sillY + 0.03, halfL - 0.08);
    pushPart(darkTrimGeos, diffuser);
  }
  if (tuning.aeroStage >= 2) {
    const skirtLen = rAxleZ - fAxleZ - archR * 1.85;
    for (const side of [-1, 1]) {
      const skirt = new THREE.BoxGeometry(0.10, 0.08, skirtLen);
      skirt.translate(side * (W * 0.48 + wideBonus * 0.35), sillY + 0.02, (fAxleZ + rAxleZ) * 0.5);
      pushPart(darkTrimGeos, skirt);
    }
  }

  // 4. Унікальні фірмові деталі кожної з 5 моделей!
  if (spec.id === 'ae86') {
    // Panda Trueno чорний передній/задній бампер + відкриті Pop-up фари + жалюзі заднього скла!
    const fBump = new THREE.BoxGeometry(W * 0.98, 0.22, 0.24);
    fBump.translate(0, y0 + 0.12, -halfL + 0.10);
    pushPart(darkTrimGeos, fBump);
    const rBump = new THREE.BoxGeometry(W * 0.98, 0.22, 0.22);
    rBump.translate(0, y0 + 0.13, halfL - 0.09);
    pushPart(darkTrimGeos, rBump);

    for (const side of [-1, 1]) {
      const popHousing = new THREE.BoxGeometry(0.30, 0.16, 0.24);
      popHousing.rotateX(0.12);
      popHousing.translate(side * W * 0.31, noseShoulderY + 0.05, -halfL + 0.20);
      pushPart(darkTrimGeos, popHousing);

      const popLens = new THREE.BoxGeometry(0.25, 0.11, 0.05);
      popLens.translate(side * W * 0.31, noseShoulderY + 0.05, -halfL + 0.08);
      pushPart(headGeos, popLens);

      // Жовті протитуманки в бампері Trueno!
      const fogLamp = new THREE.BoxGeometry(0.18, 0.07, 0.05);
      fogLamp.translate(side * W * 0.26, y0 + 0.14, -halfL - 0.01);
      pushPart(goldGeos, fogLamp);

      const tail = new THREE.BoxGeometry(0.52, 0.14, 0.07);
      tail.translate(side * W * 0.28, y0 + H * 0.62, halfL + 0.01);
      pushPart(tailGeos, tail);
    }

    // Горизонтальні жалюзі (louvers) на похилому склі хетчбека
    for (let lv = 0; lv < 4; lv++) {
      const t = lv / 3;
      const lz = roofRearZ + 0.12 + t * 0.42;
      const ly = waistY + cabH - 0.06 - t * 0.24;
      const slat = new THREE.BoxGeometry(W * 0.68, 0.025, 0.09);
      slat.rotateX(0.35);
      slat.translate(0, ly, lz);
      pushPart(darkTrimGeos, slat);
    }
  } else if (spec.id === 's15') {
    // Хижі похилі фари Silvia S15 + повітрозабірник бампера + VeilSide смуги
    const mouth = new THREE.BoxGeometry(W * 0.56, 0.20, 0.12);
    mouth.translate(0, y0 + 0.14, -halfL + 0.04);
    pushPart(darkTrimGeos, mouth);

    for (const side of [-1, 1]) {
      const hl = new THREE.BoxGeometry(0.44, 0.10, 0.16);
      hl.rotateY(side * -0.22);
      hl.rotateZ(side * -0.08);
      hl.translate(side * W * 0.32, noseShoulderY - 0.05, -halfL + 0.10);
      pushPart(headGeos, hl);

      const tl = new THREE.BoxGeometry(0.58, 0.14, 0.08);
      tl.rotateZ(side * 0.06);
      tl.translate(side * W * 0.30, y0 + H * 0.68, halfL + 0.01);
      pushPart(tailGeos, tl);
    }
  } else if (spec.id === 'charger') {
    // Хромована втоплена рамка радіатора Dodge Charger 70 + V8 Supercharger над капотом!
    const chromeFrame = new THREE.BoxGeometry(W * 0.90, 0.32, 0.12);
    chromeFrame.translate(0, y0 + 0.31, -halfL + 0.03);
    pushPart(chromeGeos, chromeFrame);

    const blackRecess = new THREE.BoxGeometry(W * 0.82, 0.23, 0.13);
    blackRecess.translate(0, y0 + 0.31, -halfL + 0.02);
    pushPart(darkTrimGeos, blackRecess);

    for (const side of [-1, 1]) {
      const roundLamp = new THREE.CylinderGeometry(0.085, 0.085, 0.06, 14);
      roundLamp.rotateX(Math.PI / 2);
      roundLamp.translate(side * W * 0.29, y0 + 0.31, -halfL - 0.01);
      pushPart(headGeos, roundLamp);
    }

    const rearChrome = new THREE.BoxGeometry(W * 0.94, 0.14, 0.12);
    rearChrome.translate(0, y0 + 0.18, halfL + 0.02);
    pushPart(chromeGeos, rearChrome);

    const chargerTail = new THREE.BoxGeometry(W * 0.82, 0.13, 0.07);
    chargerTail.translate(0, y0 + H * 0.64, halfL + 0.02);
    pushPart(tailGeos, chargerTail);

    // Справжній хромований V8 Blower з ребристим корпусом і трьома заслінками дроселя!
    const blowerBase = new THREE.BoxGeometry(0.52, 0.22, 0.66);
    blowerBase.translate(0, waistY + 0.06, -0.66);
    pushPart(chromeGeos, blowerBase);

    const scoop = new THREE.BoxGeometry(0.44, 0.17, 0.50);
    scoop.translate(0, waistY + 0.24, -0.68);
    pushPart(chromeGeos, scoop);

    const scoopMouth = new THREE.BoxGeometry(0.38, 0.12, 0.06);
    scoopMouth.translate(0, waistY + 0.24, -0.93);
    pushPart(tailGeos, scoopMouth);
  } else if (spec.id === 'raptor') {
    // Позашляховий кенгурятник, сталевий захист картера, люстра на даху, трубчасті дуги й 2 запаски в кузові!
    const skidPlate = new THREE.BoxGeometry(W * 0.62, 0.18, 0.28);
    skidPlate.rotateX(0.48);
    skidPlate.translate(0, y0 + 0.06, -halfL - 0.02);
    pushPart(chromeGeos, skidPlate);

    const bullBar = new THREE.BoxGeometry(W * 0.74, 0.34, 0.14);
    bullBar.translate(0, y0 + 0.28, -halfL - 0.05);
    pushPart(darkTrimGeos, bullBar);

    for (const side of [-1, 1]) {
      const hl = new THREE.BoxGeometry(0.34, 0.24, 0.09);
      hl.translate(side * W * 0.35, y0 + H * 0.62, -halfL + 0.01);
      pushPart(headGeos, hl);

      const tl = new THREE.BoxGeometry(0.18, 0.34, 0.08);
      tl.translate(side * W * 0.44, y0 + H * 0.62, halfL + 0.01);
      pushPart(tailGeos, tl);

      // Трубчасті діагональні дуги безпеки у вантажному відсіку!
      const rollTube = new THREE.CylinderGeometry(0.042, 0.042, 1.12, 8);
      rollTube.rotateX(Math.PI / 2 - 0.42);
      rollTube.translate(side * W * 0.33, waistY + 0.18, cabZEnd + 0.48);
      pushPart(darkTrimGeos, rollTube);
    }

    // Люстра прожекторів на даху пікапа
    const barMount = new THREE.BoxGeometry(W * 0.68, 0.11, 0.14);
    barMount.translate(0, waistY + cabH + 0.07, windshieldTopZ + 0.08);
    pushPart(darkTrimGeos, barMount);
    for (let li = -2.5; li <= 2.5; li += 1) {
      const pod = new THREE.CylinderGeometry(0.048, 0.048, 0.06, 10);
      pod.rotateX(Math.PI / 2);
      pod.translate(li * 0.21, waistY + cabH + 0.07, windshieldTopZ + 0.01);
      pushPart(headGeos, pod);
    }

    // Похиле запасне грязьове колесо в кузові Baja Raid 4x4!
    const spareTire = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 16);
    spareTire.rotateZ(Math.PI / 2);
    spareTire.rotateX(0.55);
    spareTire.translate(0, waistY + 0.06, halfL - 0.56);
    pushPart(darkTrimGeos, spareTire);

    const spareRim = new THREE.CylinderGeometry(0.20, 0.20, 0.30, 12);
    spareRim.rotateZ(Math.PI / 2);
    spareRim.rotateX(0.55);
    spareRim.translate(0, waistY + 0.06, halfL - 0.56);
    pushPart(goldGeos, spareRim);
  } else if (spec.id === 'r34') {
    // Широка паща бампера GT-R R34 + 4 круглі рубінові кільця задніх ліхтарів!
    const r34Intake = new THREE.BoxGeometry(W * 0.58, 0.22, 0.12);
    r34Intake.translate(0, y0 + 0.16, -halfL + 0.03);
    pushPart(darkTrimGeos, r34Intake);

    for (const side of [-1, 1]) {
      const hl = new THREE.BoxGeometry(0.44, 0.12, 0.11);
      hl.rotateY(side * -0.10);
      hl.translate(side * W * 0.32, noseShoulderY - 0.04, -halfL + 0.05);
      pushPart(headGeos, hl);

      // Зовнішній більший та внутрішній менший круглий ліхтар Skyline GT-R!
      const outerRing = new THREE.CylinderGeometry(0.105, 0.105, 0.07, 16);
      outerRing.rotateX(Math.PI / 2);
      outerRing.translate(side * W * 0.35, y0 + H * 0.68, halfL + 0.01);
      pushPart(tailGeos, outerRing);

      const innerRing = new THREE.CylinderGeometry(0.078, 0.078, 0.07, 16);
      innerRing.rotateX(Math.PI / 2);
      innerRing.translate(side * W * 0.19, y0 + H * 0.68, halfL + 0.01);
      pushPart(tailGeos, innerRing);
    }
  }

  // Фронтальний інтеркулер FMIC та титанові вихлопні труби
  if ((tuning.engineLevel >= 2 || spec.id === 'r34' || spec.id === 's15') && spec.id !== 'charger' && spec.id !== 'raptor') {
    const fmic = new THREE.BoxGeometry(W * 0.46, 0.17, 0.08);
    fmic.translate(0, y0 + 0.15, -halfL - 0.01);
    pushPart(chromeGeos, fmic);
  }
  for (const side of tuning.engineLevel <= 1 && spec.id === 'ae86' ? [1] : [-1, 1]) {
    const pipe = new THREE.CylinderGeometry(0.075, 0.085, 0.28, 12);
    pipe.rotateX(Math.PI / 2);
    pipe.translate(side * W * 0.29, y0 + 0.09, halfL + 0.06);
    pushPart(chromeGeos, pipe);
  }

  // Спойлери та антикрила GT-Wing
  if (spec.id !== 'raptor') {
    const wingZ = halfL - 0.16;
    if (tuning.aeroStage === 3 || (tuning.aeroStage >= 2 && spec.id !== 'ae86') || spec.id === 'r34') {
      const wHeight = tuning.aeroStage === 3 ? 0.34 : 0.22;
      const wSpan = W + wideBonus + (tuning.aeroStage === 3 ? 0.16 : -0.04);
      for (const side of [-1, 1]) {
        const strut = new THREE.BoxGeometry(0.05, wHeight, 0.20);
        strut.rotateX(-0.18);
        strut.translate(side * W * 0.28, rearDeckY + wHeight * 0.48, wingZ);
        pushPart(darkTrimGeos, strut);
      }
      const blade = new THREE.BoxGeometry(wSpan, 0.055, 0.30);
      blade.rotateX(0.09);
      blade.translate(0, rearDeckY + wHeight, wingZ + 0.04);
      pushPart(tuning.aeroStage === 3 ? darkTrimGeos : bodyGeos, blade, tuning.aeroStage !== 3);

      for (const side of [-1, 1]) {
        const endplate = new THREE.BoxGeometry(0.035, 0.20, 0.36);
        endplate.translate(side * wSpan * 0.5, rearDeckY + wHeight, wingZ + 0.04);
        pushPart(tuning.aeroStage === 3 ? goldGeos : bodyGeos, endplate, tuning.aeroStage !== 3);
      }
    } else if (tuning.aeroStage >= 1 || spec.id === 'ae86') {
      const ducktail = new THREE.BoxGeometry(W * 0.90, 0.10, 0.18);
      ducktail.rotateX(-0.34);
      ducktail.translate(0, rearDeckY + 0.04, halfL - 0.08);
      pushPart(darkTrimGeos, ducktail);
    }
  }

  // Смуги GT для не-текстурованих стилів (Ashen Diorama / Satin Touge)
  if (styleId !== 'hd2d_noir' && livery === 'twin_stripes') {
    for (const side of [-1, 1]) {
      const hoodStripe = new THREE.BoxGeometry(0.16, 0.015, Math.abs(cowlZ - (-halfL + 0.32)));
      hoodStripe.translate(side * 0.18, (noseShoulderY + waistY) * 0.5 + 0.055, (-halfL + 0.32 + cowlZ) * 0.5);
      hoodStripe.rotateX((waistY - noseShoulderY) / Math.abs(cowlZ - (-halfL + 0.32)));
      pushPart(accentGeos, hoodStripe);

      const roofStripe = new THREE.BoxGeometry(0.16, 0.015, Math.max(0.2, roofRearZ - windshieldTopZ));
      roofStripe.translate(side * 0.18, waistY + cabH + 0.036, (windshieldTopZ + roofRearZ) * 0.5);
      pushPart(accentGeos, roofStripe);
    }
  }

  // 5. Матеріали під конкретний художній стиль!
  let bodyMat: THREE.Material;
  let glassMat: THREE.Material;

  if (styleId === 'ashen_diorama') {
    // Справжній глибокий автомобільний лак (Clearcoat PBR) у похмурій естетиці Dark Souls!
    const atlasTex = buildSmoothDioramaBodyAtlas(spec, bodyCol, accentCol, livery);
    disposables.push(atlasTex);
    bodyMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: atlasTex,
      roughness: Math.max(0.18, rawPaint.roughness * 0.85),
      metalness: Math.max(0.32, rawPaint.metalness + 0.18),
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.25,
    });
    glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1019,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.65,
    });
  } else if (styleId === 'hd2d_noir') {
    // Ручний піксель-арт атлас із Bayer-дизерингом та розшивкою кузова на 3D-формах!
    const pxAtlas = buildHd2dPixelCarAtlas(spec, bodyCol, accentCol, livery, tuning);
    const pxGlass = buildHd2dPixelGlassTexture();
    disposables.push(pxAtlas, pxGlass);
    bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pxAtlas,
      roughness: 0.38,
      metalness: 0.22,
      envMapIntensity: 0.95,
    });
    glassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pxGlass,
      roughness: 0.22,
      metalness: 0.30,
    });
  } else {
    // 'satin_touge' — чиста гранчаста сатинова мініатюра у дусі Art of Rally!
    const satinAtlas = buildSmoothDioramaBodyAtlas(spec, bodyCol, accentCol, livery);
    disposables.push(satinAtlas);
    bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: satinAtlas,
      roughness: 0.48,
      metalness: 0.12,
      flatShading: true,
      envMapIntensity: 0.80,
    });
    glassMat = new THREE.MeshStandardMaterial({
      color: 0x182334,
      roughness: 0.24,
      metalness: 0.25,
      flatShading: true,
    });
  }

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentCol,
    roughness: 0.34,
    metalness: 0.22,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: styleId === 'satin_touge' ? 0x1e2430 : 0x131720,
    roughness: 0.72,
    metalness: 0.20,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: styleId === 'satin_touge' ? 0.34 : 0.26,
    metalness: 0.78,
    envMapIntensity: 0.92,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd99b3c,
    emissive: 0x3a2205,
    roughness: 0.28,
    metalness: 0.72,
  });
  const headMat = new THREE.MeshBasicMaterial({
    color:
      styleId === 'ashen_diorama'
        ? 0xffdf9e // теплий вольфрамовий/бурштиновий галоген у дусі Dark Souls!
        : tuning.engineLevel >= 3
          ? 0xdbeafe
          : 0xffe9b5,
  });
  const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xf42c52 });

  disposables.push(bodyMat, glassMat, accentMat, darkMat, chromeMat, goldMat, headMat, tailLightMat);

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
  flushGroup(accentGeos, accentMat);
  flushGroup(darkTrimGeos, darkMat);
  flushGroup(glassGeos, glassMat);
  flushGroup(chromeGeos, chromeMat);
  flushGroup(goldGeos, goldMat);
  flushGroup(headGeos, headMat, false);
  flushGroup(tailGeos, tailLightMat, false);

  // 6. Деталізовані 3D-колеса: шина з фаскою + увігнутий обід + 6 спиць + гальмівний диск + супорт!
  const wheelFL = new THREE.Group();
  const wheelFR = new THREE.Group();
  const wheelRL = new THREE.Group();
  const wheelRR = new THREE.Group();

  const tireW = (tuning.aeroStage >= 2 ? 0.34 : 0.29) * spec.wheelScale;
  const segs = styleId === 'satin_touge' ? 14 : 22;

  const tireMat = new THREE.MeshStandardMaterial({ color: 0x12151c, roughness: 0.88, metalness: 0.08 });
  const rimMat = new THREE.MeshStandardMaterial({
    color: rim.hex,
    roughness: styleId === 'satin_touge' ? 0.38 : 0.24,
    metalness: 0.76,
    envMapIntensity: 1.2,
  });
  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.8 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xc23028, roughness: 0.35, metalness: 0.3 });
  disposables.push(tireMat, rimMat, rotorMat, caliperMat);

  const buildDetailedWheel = (wg: THREE.Group, wx: number, wz: number, isRight: boolean) => {
    const outSign = isRight ? 1 : -1;

    const tireGeo = new THREE.CylinderGeometry(tireR, tireR, tireW, segs);
    tireGeo.rotateZ(Math.PI / 2);
    const tireMesh = new THREE.Mesh(tireGeo, tireMat);
    tireMesh.castShadow = true;
    wg.add(tireMesh);
    disposables.push(tireGeo);

    // Глибока полка диска + центральна маточина + 6 променів спиць (Rays TE37 / Watanabe вайб!)
    const rimGeos: THREE.BufferGeometry[] = [];
    const barrel = new THREE.CylinderGeometry(tireR * 0.68, tireR * 0.68, tireW + 0.015, segs);
    barrel.rotateZ(Math.PI / 2);
    rimGeos.push(barrel);

    // Внутрішня темна порожнина диска, щоб спиці читались об'ємно!
    const cavity = new THREE.CylinderGeometry(tireR * 0.58, tireR * 0.58, tireW + 0.022, segs);
    cavity.rotateZ(Math.PI / 2);
    const cavityMesh = new THREE.Mesh(cavity, darkMat);
    wg.add(cavityMesh);
    disposables.push(cavity);

    // Гальмівний диск і червоний супорт всередині колеса!
    const rotor = new THREE.CylinderGeometry(tireR * 0.46, tireR * 0.46, 0.04, 14);
    rotor.rotateZ(Math.PI / 2);
    rotor.translate(outSign * (tireW * 0.28), 0, 0);
    wg.add(new THREE.Mesh(rotor, rotorMat));
    disposables.push(rotor);

    const caliper = new THREE.BoxGeometry(0.06, tireR * 0.34, tireR * 0.24);
    caliper.translate(outSign * (tireW * 0.30), tireR * 0.14, -tireR * 0.26);
    wg.add(new THREE.Mesh(caliper, caliperMat));
    disposables.push(caliper);

    const hub = new THREE.CylinderGeometry(tireR * 0.18, tireR * 0.18, 0.05, 10);
    hub.rotateZ(Math.PI / 2);
    hub.translate(outSign * (tireW * 0.48), 0, 0);
    rimGeos.push(hub);

    const spokeCount = spec.id === 'ae86' ? 8 : 6;
    for (let sp = 0; sp < spokeCount; sp++) {
      const a = (sp / spokeCount) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.035, tireR * 0.56, 0.055);
      spoke.rotateX(a);
      spoke.translate(outSign * (tireW * 0.49), Math.cos(a) * tireR * 0.27, Math.sin(a) * tireR * 0.27);
      rimGeos.push(spoke);
    }

    // Зовнішнє кільце обода (Lip)
    const outerLip = new THREE.TorusGeometry(tireR * 0.64, 0.032, 8, segs);
    outerLip.rotateY(Math.PI / 2);
    outerLip.translate(outSign * (tireW * 0.50), 0, 0);
    rimGeos.push(outerLip);

    const mergedRim = mergeGeometries(rimGeos);
    for (const rg of rimGeos) rg.dispose();
    wg.add(new THREE.Mesh(mergedRim, rimMat));
    disposables.push(mergedRim);

    wg.position.set(wx, tireR, wz);
  };

  const trackHalfX = W * 0.5 + flareOut * 0.55 - 0.04;
  buildDetailedWheel(wheelFL, -trackHalfX, fAxleZ, false);
  buildDetailedWheel(wheelFR, trackHalfX, fAxleZ, true);
  buildDetailedWheel(wheelRL, -trackHalfX, rAxleZ, false);
  buildDetailedWheel(wheelRR, trackHalfX, rAxleZ, true);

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

/**
 * Плавний високороздільний атлас кузова (256x256, LinearFilter) для Ashen Diorama та Satin Touge:
 * ліва половина [0..128] = вигляд зверху (шви капота, люк, карбон, смуги),
 * права половина [128..256] = бічні двері (Panda-смуга AE86, шви дверей, ручки, графіка).
 */
function buildSmoothDioramaBodyAtlas(
  spec: CarSpec,
  bodyCol: THREE.Color,
  accentCol: THREE.Color,
  livery: LiveryId
): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;

  const mainCss = `#${bodyCol.getHexString()}`;
  const darkSeamCss = `#${bodyCol.clone().multiplyScalar(0.45).getHexString()}`;
  const highlightCss = `#${bodyCol.clone().multiplyScalar(1.18).getHexString()}`;
  const accCss = `#${accentCol.getHexString()}`;

  ctx.fillStyle = mainCss;
  ctx.fillRect(0, 0, S, S);

  // --- ЛІВА ПОЛОВИНА (0..128): ВИГЛЯД ЗВЕРХУ (Капот y=0..90, Дах y=95..185, Багажник y=190..256) ---
  const topGrad = ctx.createLinearGradient(0, 0, 128, 0);
  topGrad.addColorStop(0.0, `#${bodyCol.clone().multiplyScalar(0.84).getHexString()}`);
  topGrad.addColorStop(0.22, highlightCss);
  topGrad.addColorStop(0.50, mainCss);
  topGrad.addColorStop(0.78, highlightCss);
  topGrad.addColorStop(1.0, `#${bodyCol.clone().multiplyScalar(0.84).getHexString()}`);
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, 128, S);

  if (livery === 'carbon_hood' || spec.id === 'ae86') {
    ctx.fillStyle = '#181c24';
    ctx.fillRect(20, 8, 88, 78);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1.5;
    for (let d = -80; d < 120; d += 5) {
      ctx.beginPath();
      ctx.moveTo(20 + d, 8);
      ctx.lineTo(20 + d + 50, 86);
      ctx.stroke();
    }
  }
  if (livery === 'twin_stripes') {
    ctx.fillStyle = accCss;
    ctx.fillRect(46, 4, 12, S - 8);
    ctx.fillRect(70, 4, 12, S - 8);
  } else if (livery === 'tokyo_tear') {
    ctx.fillStyle = '#141720';
    ctx.fillRect(36, 4, 56, 72);
    ctx.strokeStyle = '#d99b3c';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(36, 4, 56, 72);
  }

  // Тонкі реалістичні зазори капота та багажника
  ctx.strokeStyle = darkSeamCss;
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 10, 88, 74);
  ctx.strokeRect(24, 196, 80, 48);

  // Тонований люк у даху
  if (spec.id !== 'charger') {
    ctx.fillStyle = '#0f1624';
    ctx.fillRect(36, 114, 56, 28);
  }

  // --- ПРАВА ПОЛОВИНА (128..256): БІЧНИЙ ПРОФІЛЬ ДВЕРЕЙ І КРИЛ (y=256 низ порога -> y=0 пояс вікон) ---
  const sideGrad = ctx.createLinearGradient(0, S, 0, 0);
  sideGrad.addColorStop(0.0, `#${bodyCol.clone().multiplyScalar(0.72).getHexString()}`);
  sideGrad.addColorStop(0.55, mainCss);
  sideGrad.addColorStop(0.82, highlightCss);
  sideGrad.addColorStop(1.0, mainCss);
  ctx.fillStyle = sideGrad;
  ctx.fillRect(128, 0, 128, S);

  if (spec.id === 'ae86') {
    // Фірмова двоколірна чорна нижня частина дверей AE86 Panda Trueno!
    ctx.fillStyle = '#141820';
    ctx.fillRect(128, 152, 128, 104);
    ctx.fillStyle = mainCss;
    ctx.fillRect(128, 160, 128, 7);
  } else if (livery === 'tokyo_tear') {
    ctx.fillStyle = '#141720';
    ctx.beginPath();
    ctx.moveTo(136, 220);
    ctx.lineTo(196, 110);
    ctx.lineTo(248, 138);
    ctx.lineTo(248, 236);
    ctx.closePath();
    ctx.fill();
  }

  // Лінії зазорів передніх/задніх дверей та втоплена ручка дверей
  ctx.strokeStyle = darkSeamCss;
  ctx.lineWidth = 2;
  ctx.strokeRect(166, 36, 48, 190);
  ctx.fillStyle = '#141822';
  ctx.fillRect(200, 88, 10, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Піксель-арт атлас високої чіткості з Bayer-дизерингом (128x128, NearestFilter) для стилю HD-2D Neo-Tokyo!
 */
function buildHd2dPixelCarAtlas(
  spec: CarSpec,
  bodyCol: THREE.Color,
  accentCol: THREE.Color,
  livery: LiveryId,
  tuning: TuningConfig
): THREE.CanvasTexture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;

  const shade = (m: number) => `#${bodyCol.clone().multiplyScalar(m).getHexString()}`;
  const accCss = `#${accentCol.getHexString()}`;
  const bayer2 = [
    [0, 2],
    [3, 1],
  ];

  // Заповнюємо дизеринговим градієнтом обидві половини атласу
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < 64; x++) {
      const distCenter = Math.abs(x - 32) / 32;
      const val = 1.08 - distCenter * 0.28 + (bayer2[y & 1][x & 1] - 1.5) * 0.04;
      const q = Math.round(val * 6) / 6;
      ctx.fillStyle = shade(q);
      ctx.fillRect(x, y, 1, 1);
    }
    for (let x = 64; x < S; x++) {
      const hFrac = 1 - y / S;
      const val = 0.74 + hFrac * 0.36 + (bayer2[y & 1][x & 1] - 1.5) * 0.05;
      const q = Math.round(val * 6) / 6;
      ctx.fillStyle = shade(q);
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // Світлі 1px бліки вздовж ребер крил
  ctx.fillStyle = shade(1.36);
  ctx.fillRect(9, 6, 2, 114);
  ctx.fillRect(53, 6, 2, 114);

  if (livery === 'carbon_hood' || spec.id === 'ae86') {
    for (let y = 5; y < 42; y++) {
      for (let x = 11; x < 53; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#151924' : '#232a3b';
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }
  if (livery === 'twin_stripes') {
    ctx.fillStyle = accCss;
    ctx.fillRect(23, 2, 6, 124);
    ctx.fillRect(35, 2, 6, 124);
  } else if (livery === 'tokyo_tear') {
    ctx.fillStyle = '#131722';
    ctx.fillRect(18, 3, 28, 36);
    ctx.fillStyle = '#e5a93c';
    ctx.fillRect(17, 3, 1, 36);
    ctx.fillRect(46, 3, 1, 36);
  }

  // Піксельні зазори капота, вентиляційні зябра, замки капота й люк
  ctx.fillStyle = shade(0.42);
  ctx.fillRect(10, 5, 44, 1);
  ctx.fillRect(10, 42, 44, 1);
  ctx.fillRect(10, 5, 1, 38);
  ctx.fillRect(53, 5, 1, 38);

  if (tuning.engineLevel >= 2) {
    ctx.fillStyle = '#0e121b';
    for (let r = 0; r < 3; r++) {
      ctx.fillRect(16, 16 + r * 5, 10, 2);
      ctx.fillRect(38, 16 + r * 5, 10, 2);
    }
  }
  if (spec.id !== 'charger') {
    ctx.fillStyle = '#101828';
    ctx.fillRect(18, 56, 28, 15);
    ctx.fillStyle = '#5c82b0';
    ctx.fillRect(21, 58, 9, 2);
  }

  // Бічна панель дверей у правій половині [64..128]
  if (spec.id === 'ae86') {
    ctx.fillStyle = '#141822';
    ctx.fillRect(64, 76, 64, 52);
    ctx.fillStyle = shade(1.05);
    ctx.fillRect(64, 80, 64, 3);
  }
  ctx.fillStyle = shade(0.40);
  ctx.fillRect(82, 18, 1, 96);
  ctx.fillRect(108, 18, 1, 96);
  ctx.fillStyle = '#0e131d';
  ctx.fillRect(101, 44, 5, 3);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function buildHd2dPixelGlassTexture(): THREE.CanvasTexture {
  const S = 32;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0e1524';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = '#18243c';
  ctx.fillRect(2, 2, S - 4, S - 4);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = '#52739c';
    ctx.fillRect(5 + i, 24 - i, 3, 2);
    ctx.fillStyle = '#9bb8db';
    ctx.fillRect(12 + i, 25 - i, 1, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
