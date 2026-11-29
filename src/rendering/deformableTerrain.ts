import * as THREE from 'three';
import { SeededRNG } from '../core/rng';

export type TerrainZoneKind = 'snow' | 'mud' | 'asphalt';

export interface DeformableSample {
  zone: TerrainZoneKind;
  baseHeight: number;
  rutOffset: number;      // м (від'ємне = втиснута колія, додатне = видавлений валик снігу/грязюки)
  worldHeight: number;    // baseHeight + rutOffset
  softness: number;       // 0 = твердий асфальт, 0.45 = сніг на дорозі, 0.75 = замет, 0.95 = глибока трясовина
  rutWear: number;        // 0..1 наскільки протектор продер покриття до ґрунту/води
  waterLevel: number;     // 0..1 стояча вода на дні колії (в болоті)
  snowAmount: number;     // 0..1 частка снігу
  mudAmount: number;      // 0..1 частка грязюки/торфу
}

export interface ForestLoopPoint {
  x: number;
  z: number;
  tx: number;
  tz: number;
  u: number;
  zone: TerrainZoneKind;
  snowWeight: number;
  mudWeight: number;
  asphaltWeight: number;
  halfWidth: number;
}

/**
 * Справжня деформована поверхня рівня Spintires / MudRunner / SnowRunner для Етапу 1:
 * - Поєднує 3D-деформацію вершин сітки (384x384) із високодетальною живою картою колій 768x768 (~20 см на тексель!).
 * - Кожне з 4 коліс фізично вдавлює жолоб колії пропорційно глибині занурення та буксуванню,
 *   видавлюючи бокові валики (бруствери) снігу чи розкислої глини ліворуч і праворуч від покришки!
 * - Кастомний PBR-шейдер обчислює аналітичні нормалі кожної борозни та зернистість снігу/грязюки/асфальту,
 *   тому низькі прожектори фар (y ~ 0.5 м) і червоні стопи дають драматичне косе світло й глибокі тіні в кожній ямці!
 */
export class DeformableTerrainSystem {
  public readonly group = new THREE.Group();
  public readonly halfExtent = 78; // 156 x 156 м високодетальний лісовий полігон
  public readonly worldSpan = 156;

  public readonly texRes = 768;    // ~20.3 см на тексель живої карти колії!
  public readonly meshSegs = 320;  // ~48 см крок реальної 3D-сітки вершин

  public readonly loopCurve: THREE.CatmullRomCurve3;
  public readonly loopSamples: ForestLoopPoint[] = [];

  // Фізичні буфери терейну (768 x 768)
  private baseHeightGrid: Float32Array;
  private rutOffsetGrid: Float32Array; // м (-0.38 .. +0.22)
  private rutWearGrid: Float32Array;   // 0..1
  private softnessGrid: Float32Array;  // 0..1
  private snowGrid: Float32Array;      // 0..1
  private mudGrid: Float32Array;       // 0..1
  private waterGrid: Float32Array;     // 0..1

  // GPU DataTexture (RGBA8: R = rutOffset закодований, G = rutWear, B = snowWeight, A = mudWeight)
  private stateData: Uint8Array<ArrayBuffer>;
  private stateTex: THREE.DataTexture;

  private terrainGeo: THREE.PlaneGeometry;
  private terrainMesh: THREE.Mesh;
  private meshDirty = false;
  private dirtyMinGx = 9999;
  private dirtyMaxGx = -1;
  private dirtyMinGz = 9999;
  private dirtyMaxGz = -1;
  private texDirty = false;

  constructor() {
    // Плавний звивистий лісовий маршрут довжиною ~340 м із 3 безшовними зонами:
    // 1) Східна гілка (СТАРТ, u = 0.00..0.36): Нічний засніжений лісовий шлях (1:1 фото референсу!)
    // 2) Північно-західна улоговина (u = 0.36..0.68): Розтала лісова багнюка та глибоке торф'яне болото!
    // 3) Південно-західне шосе (u = 0.68..1.00): Чиста гірська асфальтова дорога для швидкісного розгону й дрифту!
    const controlPts: [number, number][] = [
      [8, 48],     // Початок засніженої лісової просіки
      [4, 28],     // Точка старту гравця — дивиться на північ уздовж звивистої лісової колії!
      [-2, 8],     // Плавний лівий вигин як на фото!
      [3, -14],    // Правий вигин засніженої дороги між густими ялинами
      [-4, -36],   // Вихід зі снігу до низини
      [-22, -52],  // Вхід у розкислу лісову багнюку (Болото)
      [-44, -42],  // Глибока трясовина з водою в коліях
      [-54, -18],  // Виїзд із болотного яру через в'язку глину
      [-48, 12],   // Перехід на тверде гірське шосе
      [-36, 38],   // Швидкісна асфальтова дуга
      [-14, 54],   // Повернення на засніжений лісовий кордон
    ];

    this.loopCurve = new THREE.CatmullRomCurve3(
      controlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'catmullrom',
      0.45
    );

    const sampleCount = 900;
    for (let i = 0; i < sampleCount; i++) {
      const u = i / sampleCount;
      const p = this.loopCurve.getPointAt(u);
      const t = this.loopCurve.getTangentAt(u);
      const len = Math.hypot(t.x, t.z) || 1;
      const weights = computeZoneWeights(u);
      const zone: TerrainZoneKind =
        weights.snow >= weights.mud && weights.snow >= weights.asphalt
          ? 'snow'
          : weights.mud >= weights.asphalt
            ? 'mud'
            : 'asphalt';
      const halfWidth =
        weights.asphalt * 4.8 + weights.snow * 3.5 + weights.mud * 4.2;

      this.loopSamples.push({
        x: p.x,
        z: p.z,
        tx: t.x / len,
        tz: t.z / len,
        u,
        zone,
        snowWeight: weights.snow,
        mudWeight: weights.mud,
        asphaltWeight: weights.asphalt,
        halfWidth,
      });
    }

    const totalCells = this.texRes * this.texRes;
    this.baseHeightGrid = new Float32Array(totalCells);
    this.rutOffsetGrid = new Float32Array(totalCells);
    this.rutWearGrid = new Float32Array(totalCells);
    this.softnessGrid = new Float32Array(totalCells);
    this.snowGrid = new Float32Array(totalCells);
    this.mudGrid = new Float32Array(totalCells);
    this.waterGrid = new Float32Array(totalCells);
    this.stateData = new Uint8Array(totalCells * 4);

    this.bakeInitialTerrain();

    this.stateTex = new THREE.DataTexture(
      this.stateData,
      this.texRes,
      this.texRes,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.stateTex.wrapS = THREE.ClampToEdgeWrapping;
    this.stateTex.wrapT = THREE.ClampToEdgeWrapping;
    this.stateTex.magFilter = THREE.LinearFilter;
    this.stateTex.minFilter = THREE.LinearFilter;
    this.stateTex.needsUpdate = true;

    this.terrainGeo = new THREE.PlaneGeometry(
      this.worldSpan,
      this.worldSpan,
      this.meshSegs,
      this.meshSegs
    );
    this.terrainGeo.rotateX(-Math.PI * 0.5);
    this.syncMeshVerticesFull();

    const mat = this.createDeformableMaterial();
    this.terrainMesh = new THREE.Mesh(this.terrainGeo, mat);
    this.terrainMesh.receiveShadow = true;
    this.group.add(this.terrainMesh);
  }

  private bakeInitialTerrain(): void {
    const rng = new SeededRNG(90210);
    const res = this.texRes;

    // Пришвидшений просторовий пошук найближчої точки траси через грубу сітку 64x64
    const bucketRes = 64;
    const buckets: number[][] = Array.from({ length: bucketRes * bucketRes }, () => []);
    for (let si = 0; si < this.loopSamples.length; si++) {
      const s = this.loopSamples[si];
      const bx = Math.max(0, Math.min(bucketRes - 1, Math.floor(((s.x + this.halfExtent) / this.worldSpan) * bucketRes)));
      const bz = Math.max(0, Math.min(bucketRes - 1, Math.floor(((s.z + this.halfExtent) / this.worldSpan) * bucketRes)));
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = bx + dx;
          const nz = bz + dz;
          if (nx >= 0 && nx < bucketRes && nz >= 0 && nz < bucketRes) {
            buckets[nz * bucketRes + nx].push(si);
          }
        }
      }
    }

    for (let gz = 0; gz < res; gz++) {
      const wz = ((gz + 0.5) / res - 0.5) * this.worldSpan;
      const bz = Math.max(0, Math.min(bucketRes - 1, Math.floor(((wz + this.halfExtent) / this.worldSpan) * bucketRes)));

      for (let gx = 0; gx < res; gx++) {
        const wx = ((gx + 0.5) / res - 0.5) * this.worldSpan;
        const bx = Math.max(0, Math.min(bucketRes - 1, Math.floor(((wx + this.halfExtent) / this.worldSpan) * bucketRes)));
        const idx = gz * res + gx;

        const candidates = buckets[bz * bucketRes + bx];
        let bestDistSq = 1e9;
        let bestSi = 0;

        if (candidates.length > 0) {
          for (let k = 0; k < candidates.length; k++) {
            const si = candidates[k];
            const sp = this.loopSamples[si];
            const dSq = (wx - sp.x) * (wx - sp.x) + (wz - sp.z) * (wz - sp.z);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestSi = si;
            }
          }
        } else {
          for (let si = 0; si < this.loopSamples.length; si += 4) {
            const sp = this.loopSamples[si];
            const dSq = (wx - sp.x) * (wx - sp.x) + (wz - sp.z) * (wz - sp.z);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestSi = si;
            }
          }
        }

        const sp = this.loopSamples[bestSi];
        const dist = Math.sqrt(bestDistSq);
        // Поперечна координата від осі дороги (зі знаком!)
        const rx = -sp.tz;
        const rz = sp.tx;
        const signedAcross = (wx - sp.x) * rx + (wz - sp.z) * rz;
        const absAcross = Math.abs(signedAcross);

        const nLow = fbm2(wx * 0.045, wz * 0.045);
        const nMid = fbm2(wx * 0.19 + 13.7, wz * 0.19 - 8.2);
        const nHigh = fbm2(wx * 0.85 - 4.1, wz * 0.85 + 9.4);

        let snowW = sp.snowWeight;
        let mudW = sp.mudWeight;
        let asphW = sp.asphaltWeight;

        // За межами полотна асфальтової дороги узбіччя переходить у засніжений мох і лісовий ґрунт!
        const roadEdgeFactor = smoothstep(sp.halfWidth - 0.35, sp.halfWidth + 1.45, dist);
        if (asphW > 0.01 && roadEdgeFactor > 0.01) {
          const vergeSnow = roadEdgeFactor * 0.82;
          const vergeMud = roadEdgeFactor * 0.18;
          asphW *= 1.0 - roadEdgeFactor;
          snowW += vergeSnow;
          mudW += vergeMud;
          const sum = snowW + mudW + asphW || 1;
          snowW /= sum;
          mudW /= sum;
          asphW /= sum;
        }

        // Базовий рельєф місцевості: легкі лісові пагорби + пониження в болотній улоговині + насип шосе
        let baseH = nLow * 0.65 * roadEdgeFactor;
        baseH -= mudW * 0.28 * (1.0 - roadEdgeFactor * 0.5);
        baseH += asphW * 0.10 * (1.0 - roadEdgeFactor);

        // Поперечні замети вздовж країв лісової дороги (як пухкі снігові валики на фото референсу!)
        const shoulderBand = Math.exp(-Math.pow((absAcross - (sp.halfWidth + 0.35)) / 1.15, 2.0));
        baseH += snowW * shoulderBand * (0.22 + 0.10 * nMid);
        baseH += mudW * shoulderBand * (0.16 + 0.08 * nMid);

        let rutOff = 0;
        let rutWear = 0;
        let softness = 0.02;
        let water = 0;

        // 1. ЗОНА СНІГУ (1:1 фото референсу: жива лісова колія з уже накатаними попередніми слідами та нерівним снігом!)
        if (snowW > 0.05) {
          const onRoad = 1.0 - roadEdgeFactor;
          softness += snowW * (onRoad * 0.44 + roadEdgeFactor * 0.78);

          // Природні попередні сліди лісовоза / авто по снігу, щоб дорога з першої секунди виглядала живою як на фото!
          const trackWiggle = Math.sin(sp.u * Math.PI * 28.0) * 0.18;
          const dLeftTrack = Math.abs(signedAcross - (-0.88 + trackWiggle));
          const dRightTrack = Math.abs(signedAcross - (0.88 + trackWiggle));
          const dTrack = Math.min(dLeftTrack, dRightTrack);

          if (dist < sp.halfWidth + 1.2) {
            // Заглиблення старої колії та пухкі гребені снігу обабіч неї!
            const groove = Math.exp(-Math.pow(dTrack / 0.36, 2.0));
            const ridge = Math.exp(-Math.pow((dTrack - 0.46) / 0.24, 2.0));
            rutOff += snowW * (-0.075 * groove + 0.042 * ridge + (nHigh - 0.5) * 0.032);
            rutWear += snowW * groove * (0.34 + 0.18 * nMid);
          } else {
            rutOff += snowW * (nMid - 0.45) * 0.08;
          }
        }

        // 2. ЗОНА РОЗТАЛОЇ ЛІСОВОЇ БАГНЮКИ ТА БОЛОТА (глибокі розбиті колії з водою на дні!)
        if (mudW > 0.05) {
          const onRoad = 1.0 - roadEdgeFactor;
          // Неоднорідна трясовина: подекуди глибокі ями з рідким торфом!
          const bogPocket = Math.max(0, nMid * 1.35 - 0.32);
          softness += mudW * (onRoad * (0.68 + bogPocket * 0.28) + roadEdgeFactor * 0.88);

          const mudWiggle = Math.cos(sp.u * Math.PI * 34.0) * 0.28;
          const dL = Math.abs(signedAcross - (-0.95 + mudWiggle));
          const dR = Math.abs(signedAcross - (0.95 + mudWiggle));
          const dT = Math.min(dL, dR);

          if (dist < sp.halfWidth + 1.5) {
            const groove = Math.exp(-Math.pow(dT / 0.44, 2.0));
            const berm = Math.exp(-Math.pow((dT - 0.56) / 0.28, 2.0));
            const pit = Math.max(0, Math.sin(sp.u * Math.PI * 46.0)) * 0.06 * groove;
            rutOff += mudW * (-0.115 * groove - pit + 0.065 * berm + (nHigh - 0.5) * 0.045);
            rutWear += mudW * (groove * 0.62 + 0.15 * nMid);
            water += mudW * Math.min(1, groove * 0.78 + bogPocket * 0.55);
          }
        }

        // 3. ЗОНА ХОРОШОЇ АСФАЛЬТОВОЇ ДОРОГИ (рівний профіль з легким поперечним ухилом для стоку води)
        if (asphW > 0.05 && dist < sp.halfWidth) {
          const crown = (1.0 - Math.pow(absAcross / sp.halfWidth, 2.0)) * 0.035;
          baseH += asphW * crown;
          softness *= 1.0 - asphW * 0.96;
        }

        void rng;
        this.baseHeightGrid[idx] = baseH;
        this.rutOffsetGrid[idx] = Math.max(-0.36, Math.min(0.24, rutOff));
        this.rutWearGrid[idx] = Math.max(0, Math.min(1, rutWear));
        this.softnessGrid[idx] = Math.max(0.01, Math.min(0.98, softness));
        this.snowGrid[idx] = snowW;
        this.mudGrid[idx] = mudW;
        this.waterGrid[idx] = Math.max(0, Math.min(1, water));

        this.writeTexelState(idx);
      }
    }
  }

  private writeTexelState(idx: number): void {
    const o4 = idx * 4;
    // Кодуємо rutOffset [-0.36 .. +0.24] у [0..255] так, що 0.0 м = 153
    const normOff = (this.rutOffsetGrid[idx] + 0.36) / 0.60;
    this.stateData[o4] = Math.max(0, Math.min(255, Math.round(normOff * 255)));
    this.stateData[o4 + 1] = Math.max(0, Math.min(255, Math.round(this.rutWearGrid[idx] * 255)));
    this.stateData[o4 + 2] = Math.max(0, Math.min(255, Math.round(this.snowGrid[idx] * 255)));
    this.stateData[o4 + 3] = Math.max(0, Math.min(255, Math.round(this.mudGrid[idx] * 255)));
  }

  public resetRuts(): void {
    this.bakeInitialTerrain();
    this.stateTex.needsUpdate = true;
    this.syncMeshVerticesFull();
  }

  /**
   * Миттєве O(1) білінійне читання висоти та властивостей ґрунту під конкретним колесом!
   */
  public sampleAt(wx: number, wz: number): DeformableSample {
    const fx = ((wx + this.halfExtent) / this.worldSpan) * this.texRes - 0.5;
    const fz = ((wz + this.halfExtent) / this.worldSpan) * this.texRes - 0.5;
    const res = this.texRes;

    const x0 = Math.max(0, Math.min(res - 1, Math.floor(fx)));
    const z0 = Math.max(0, Math.min(res - 1, Math.floor(fz)));
    const x1 = Math.min(res - 1, x0 + 1);
    const z1 = Math.min(res - 1, z0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0));
    const tz = Math.max(0, Math.min(1, fz - z0));

    const i00 = z0 * res + x0;
    const i10 = z0 * res + x1;
    const i01 = z1 * res + x0;
    const i11 = z1 * res + x1;

    const bilerp = (arr: Float32Array) => {
      const a = arr[i00] * (1 - tx) + arr[i10] * tx;
      const b = arr[i01] * (1 - tx) + arr[i11] * tx;
      return a * (1 - tz) + b * tz;
    };

    const baseHeight = bilerp(this.baseHeightGrid);
    const rutOffset = bilerp(this.rutOffsetGrid);
    const softness = bilerp(this.softnessGrid);
    const rutWear = bilerp(this.rutWearGrid);
    const waterLevel = bilerp(this.waterGrid);
    const snowAmount = bilerp(this.snowGrid);
    const mudAmount = bilerp(this.mudGrid);
    const asphAmount = Math.max(0, 1.0 - snowAmount - mudAmount);

    const zone: TerrainZoneKind =
      snowAmount >= mudAmount && snowAmount >= asphAmount
        ? 'snow'
        : mudAmount >= asphAmount
          ? 'mud'
          : 'asphalt';

    return {
      zone,
      baseHeight,
      rutOffset,
      worldHeight: baseHeight + rutOffset,
      softness,
      rutWear,
      waterLevel,
      snowAmount,
      mudAmount,
    };
  }

  /**
   * Реальне продавлювання колії колесом (як у Spintires / MudRunner):
   * - Центр протектора втискає ґрунт/сніг вниз до -targetSink,
   * - Витіснений об'єм снігу чи грязюки видавлюється по боках колеса (+bermHeight),
   * - А якщо колесо виїхало з болота/снігу на чистий асфальт із налиплим протектором — залишає вологий слід на асфальті!
   */
  public stampWheelRut(
    wx: number,
    wz: number,
    tireHalfWidth: number,
    targetSink: number,
    slipRatio: number,
    carriedMud: number,
    carriedSnow: number,
    dt: number
  ): void {
    const res = this.texRes;
    const cellSize = this.worldSpan / res; // ~0.203 м
    const stampRadius = tireHalfWidth * 2.55; // охоплює протектор + обидва бокові бруствери!
    const radCells = Math.ceil(stampRadius / cellSize) + 1;

    const cx = Math.floor(((wx + this.halfExtent) / this.worldSpan) * res);
    const cz = Math.floor(((wz + this.halfExtent) / this.worldSpan) * res);

    if (cx < 2 || cx >= res - 2 || cz < 2 || cz >= res - 2) return;

    const carveRate = Math.min(1, dt * (6.5 + slipRatio * 9.5));
    let anyModified = false;

    for (let dz = -radCells; dz <= radCells; dz++) {
      const gz = cz + dz;
      if (gz < 1 || gz >= res - 1) continue;
      const cellWz = ((gz + 0.5) / res - 0.5) * this.worldSpan;

      for (let dx = -radCells; dx <= radCells; dx++) {
        const gx = cx + dx;
        if (gx < 1 || gx >= res - 1) continue;
        const cellWx = ((gx + 0.5) / res - 0.5) * this.worldSpan;

        const dist = Math.hypot(cellWx - wx, cellWz - wz);
        if (dist > stampRadius) continue;

        const idx = gz * res + gx;
        const soft = this.softnessGrid[idx];

        // Якщо це твердий асфальт — не деформуємо висоту, але переносимо сліди грязюки/мокрого снігу з коліс!
        if (soft < 0.08) {
          const carry = Math.max(carriedMud * 0.85, carriedSnow * 0.55);
          if (carry > 0.06 && dist <= tireHalfWidth * 1.15) {
            const nextWear = Math.min(0.85, this.rutWearGrid[idx] + carry * dt * 4.5);
            if (nextWear > this.rutWearGrid[idx] + 0.004) {
              this.rutWearGrid[idx] = nextWear;
              this.writeTexelState(idx);
              this.texDirty = true;
            }
          }
          continue;
        }

        if (targetSink <= 0.004) continue;

        if (dist <= tireHalfWidth * 1.18) {
          // Усередині плями контакту шини — вдавлюємо глибоку колію!
          const profile = Math.cos((dist / (tireHalfWidth * 1.18)) * Math.PI * 0.5);
          const desiredOffset = -Math.min(0.35, targetSink * (0.85 + slipRatio * 0.30)) * profile;
          if (desiredOffset < this.rutOffsetGrid[idx]) {
            this.rutOffsetGrid[idx] += (desiredOffset - this.rutOffsetGrid[idx]) * carveRate;
            anyModified = true;
          }
          const wearTarget = Math.min(1.0, (0.48 + slipRatio * 0.52) * profile * (0.65 + soft * 0.5));
          if (wearTarget > this.rutWearGrid[idx]) {
            this.rutWearGrid[idx] += (wearTarget - this.rutWearGrid[idx]) * Math.min(1, carveRate * 1.25);
            anyModified = true;
          }
          if (this.mudGrid[idx] > 0.35 && this.rutOffsetGrid[idx] < -0.09) {
            this.waterGrid[idx] = Math.min(1.0, this.waterGrid[idx] + dt * 1.8 * profile);
          }
        } else {
          // По боках колеса — видавлений валик (бруствер) снігу чи багнюки!
          const bermCenter = tireHalfWidth * 1.68;
          const bermHalfSpan = tireHalfWidth * 0.78;
          const bDist = Math.abs(dist - bermCenter) / bermHalfSpan;
          if (bDist < 1.0 && this.rutOffsetGrid[idx] > -0.03) {
            const bermBell = 0.5 * (1.0 + Math.cos(bDist * Math.PI));
            const maxBerm = Math.min(0.18, targetSink * 0.46 * soft);
            const desiredBerm = maxBerm * bermBell;
            if (desiredBerm > this.rutOffsetGrid[idx]) {
              this.rutOffsetGrid[idx] += (desiredBerm - this.rutOffsetGrid[idx]) * carveRate * 0.65;
              anyModified = true;
            }
          }
        }

        if (anyModified) {
          this.writeTexelState(idx);
        }
      }
    }

    if (anyModified) {
      this.texDirty = true;
      this.meshDirty = true;
      this.dirtyMinGx = Math.min(this.dirtyMinGx, cx - radCells - 2);
      this.dirtyMaxGx = Math.max(this.dirtyMaxGx, cx + radCells + 2);
      this.dirtyMinGz = Math.min(this.dirtyMinGz, cz - radCells - 2);
      this.dirtyMaxGz = Math.max(this.dirtyMaxGz, cz + radCells + 2);
    }
  }

  /**
   * Викликається раз на кадр: оновлює GPU-текстуру колій та зміщені 3D-вершини тільки під машиною!
   */
  public commitFrameUpdates(): void {
    if (this.texDirty) {
      this.stateTex.needsUpdate = true;
      this.texDirty = false;
    }

    if (!this.meshDirty) return;
    this.meshDirty = false;

    const segs = this.meshSegs;
    const vertsPerRow = segs + 1;
    const scale = segs / this.texRes;

    const vxMin = Math.max(0, Math.floor(this.dirtyMinGx * scale) - 1);
    const vxMax = Math.min(segs, Math.ceil(this.dirtyMaxGx * scale) + 1);
    const vzMin = Math.max(0, Math.floor(this.dirtyMinGz * scale) - 1);
    const vzMax = Math.min(segs, Math.ceil(this.dirtyMaxGz * scale) + 1);

    const posAttr = this.terrainGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let vz = vzMin; vz <= vzMax; vz++) {
      const wz = (vz / segs - 0.5) * this.worldSpan;
      for (let vx = vxMin; vx <= vxMax; vx++) {
        const wx = (vx / segs - 0.5) * this.worldSpan;
        const s = this.sampleAt(wx, wz);
        posAttr.setY(vz * vertsPerRow + vx, s.worldHeight);
      }
    }

    const startIdx = vzMin * vertsPerRow * 3;
    const endIdx = (vzMax * vertsPerRow + vxMax + 1) * 3;
    posAttr.clearUpdateRanges();
    posAttr.addUpdateRange(startIdx, Math.max(3, endIdx - startIdx));
    posAttr.needsUpdate = true;

    this.dirtyMinGx = 9999;
    this.dirtyMaxGx = -1;
    this.dirtyMinGz = 9999;
    this.dirtyMaxGz = -1;
  }

  private syncMeshVerticesFull(): void {
    const segs = this.meshSegs;
    const vertsPerRow = segs + 1;
    const posAttr = this.terrainGeo.getAttribute('position') as THREE.BufferAttribute;

    for (let vz = 0; vz <= segs; vz++) {
      const wz = (vz / segs - 0.5) * this.worldSpan;
      for (let vx = 0; vx <= segs; vx++) {
        const wx = (vx / segs - 0.5) * this.worldSpan;
        const s = this.sampleAt(wx, wz);
        posAttr.setY(vz * vertsPerRow + vx, s.worldHeight);
      }
    }
    posAttr.needsUpdate = true;
    this.terrainGeo.computeVertexNormals();
  }

  private createDeformableMaterial(): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.04,
    });

    const tex = this.stateTex;
    const worldSpan = this.worldSpan;
    const halfExt = this.halfExtent;
    const texelStep = 1.0 / this.texRes;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainState = { value: tex };
      shader.uniforms.uWorldSpan = { value: worldSpan };
      shader.uniforms.uHalfExtent = { value: halfExt };
      shader.uniforms.uTexelStep = { value: texelStep };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWorldPos;
          `
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 hfWp = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            hfWp = instanceMatrix * hfWp;
          #endif
          hfWp = modelMatrix * hfWp;
          vWorldPos = hfWp.xyz;
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uTerrainState;
          uniform float uWorldSpan;
          uniform float uHalfExtent;
          uniform float uTexelStep;
          varying vec3 vWorldPos;

          float hfHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }

          float hfNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hfHash(i + vec2(0.0, 0.0)), hfHash(i + vec2(1.0, 0.0)), u.x),
              mix(hfHash(i + vec2(0.0, 1.0)), hfHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }

          float hfDecodeRut(vec2 uv) {
            return texture2D(uTerrainState, uv).r * 0.60 - 0.36;
          }
          `
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 tUv = vec2(
            (vWorldPos.x + uHalfExtent) / uWorldSpan,
            (vWorldPos.z + uHalfExtent) / uWorldSpan
          );
          vec4 st = texture2D(uTerrainState, tUv);
          float rutOff = st.r * 0.60 - 0.36;
          float rutWear = st.g;
          float snowW = st.b;
          float mudW = st.a;
          float asphW = clamp(1.0 - snowW - mudW, 0.0, 1.0);

          // Зерниста мікротекстура для снігу, грудок багнюки та асфальтового щебеню!
          float gFine = hfNoise(vWorldPos.xz * 14.0);
          float gMed = hfNoise(vWorldPos.xz * 3.8);
          float gSparkle = pow(hfNoise(vWorldPos.xz * 32.0), 5.0);

          // 1. ЧИСТИЙ ГІРСЬКИЙ АСФАЛЬТ (із вологим графітовим зерном і брудними слідами коліс із болота)
          vec3 asphaltCol = vec3(0.11, 0.13, 0.17) + (gFine - 0.5) * 0.025 + (gMed - 0.5) * 0.02;
          vec3 trackedMudCol = vec3(0.16, 0.12, 0.09);
          asphaltCol = mix(asphaltCol, trackedMudCol, clamp(rutWear * 0.78, 0.0, 0.78));

          // 2. ПУХКИЙ ЛІСОВИЙ СНІГ + ПРОРІЗАНА ДО МЕРЗЛОЇ ЗЕМЛІ ТА ЛЬОДУ КОЛІЯ (1:1 фото референсу!)
          vec3 freshSnow = vec3(0.76, 0.84, 0.95) + gFine * 0.09 + gSparkle * 0.14;
          vec3 packedIceTrack = vec3(0.42, 0.49, 0.60) + gFine * 0.05;
          vec3 frozenEarthBottom = vec3(0.20, 0.17, 0.15);
          vec3 snowSurface = mix(freshSnow, packedIceTrack, smoothstep(0.08, 0.55, rutWear));
          snowSurface = mix(snowSurface, frozenEarthBottom, smoothstep(0.58, 0.96, rutWear));
          // На гребенях брустверів сніг яскравіший і пухкіший!
          snowSurface += vec3(0.08, 0.09, 0.11) * clamp(rutOff * 4.5, 0.0, 0.8);

          // 3. РОЗТАЛА ЛІСОВА БАГНЮКА / ТОРФ'ЯНЕ БОЛОТО (жирна волога глина з відблисками фар та темною водою у коліях!)
          vec3 upperPeat = vec3(0.30, 0.22, 0.15) + (gMed - 0.5) * 0.06 + (gFine - 0.5) * 0.04;
          vec3 churnedClay = vec3(0.21, 0.145, 0.095);
          vec3 darkBogWater = vec3(0.11, 0.095, 0.08);
          float mudWaterPool = smoothstep(-0.04, -0.15, rutOff) * smoothstep(0.20, 0.72, rutWear);
          vec3 mudSurface = mix(upperPeat, churnedClay, smoothstep(0.10, 0.65, rutWear));
          mudSurface = mix(mudSurface, darkBogWater, mudWaterPool * 0.80);

          diffuseColor.rgb = asphaltCol * asphW + snowSurface * snowW + mudSurface * mudW;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float snowRough = mix(0.86, 0.34, smoothstep(0.30, 0.85, rutWear));
          float mudPoolFactor = smoothstep(-0.03, -0.15, rutOff) * smoothstep(0.18, 0.72, rutWear);
          float mudRough = mix(0.54, 0.07, mudPoolFactor);
          float asphRough = mix(0.42, 0.64, rutWear);
          roughnessFactor = asphRough * asphW + snowRough * snowW + mudRough * mudW;
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          // ТОЧНІ АНАЛІТИЧНІ НОРМАЛІ БОРОЗЕН КОЛІЇ (~20 см крок) + МІКРОРЕЛЬЄФ ҐРУНТУ ПІД КОСІ ПРОМЕНІ ФАР!
          float hL = hfDecodeRut(tUv - vec2(uTexelStep, 0.0));
          float hR = hfDecodeRut(tUv + vec2(uTexelStep, 0.0));
          float hD = hfDecodeRut(tUv - vec2(0.0, uTexelStep));
          float hU = hfDecodeRut(tUv + vec2(0.0, uTexelStep));

          float microScale = snowW * 0.022 + mudW * 0.030 + asphW * 0.005;
          float mL = hfNoise((vWorldPos.xz - vec2(0.08, 0.0)) * 9.5) * microScale;
          float mR = hfNoise((vWorldPos.xz + vec2(0.08, 0.0)) * 9.5) * microScale;
          float mD = hfNoise((vWorldPos.xz - vec2(0.0, 0.08)) * 9.5) * microScale;
          float mU = hfNoise((vWorldPos.xz + vec2(0.0, 0.08)) * 9.5) * microScale;

          float cellWorldSpan = uWorldSpan * uTexelStep * 2.0;
          float dhdx = ((hR - hL) / cellWorldSpan) * 2.15 + (mR - mL) * 2.8;
          float dhdz = ((hU - hD) / cellWorldSpan) * 2.15 + (mU - mD) * 2.8;

          vec3 worldRutNormal = normalize(vec3(-dhdx, 1.0, -dhdz));
          vec3 viewRutNormal = normalize((viewMatrix * vec4(worldRutNormal, 0.0)).xyz);
          normal = normalize(mix(normal, viewRutNormal, 0.92));
          `
        );
    };

    mat.customProgramCacheKey = () => 'deformable-mudrunner-terrain-v1';
    return mat;
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function computeZoneWeights(u: number): { snow: number; mud: number; asphalt: number } {
  // u in [0..1):
  // 0.00 .. 0.37 -> Нічний засніжений ліс (СТАРТ на u ~ 0.09)
  // 0.37 .. 0.69 -> Розтала лісова багнюка / торф'яне болото
  // 0.69 .. 1.00 -> Чисте гірське асфальтове шосе
  const distCircular = (a: number, b: number) => {
    let d = Math.abs(a - b);
    if (d > 0.5) d = 1.0 - d;
    return d;
  };

  // Плавні переходи шириною ~18 м між трьома біомами маршруту
  const wSnowRaw = Math.max(0, 1.0 - smoothstep(0.15, 0.23, distCircular(u, 0.18)));
  const wMudRaw = Math.max(0, 1.0 - smoothstep(0.13, 0.21, distCircular(u, 0.53)));
  const wAsphRaw = Math.max(0, 1.0 - smoothstep(0.12, 0.20, distCircular(u, 0.84)));

  const sum = wSnowRaw + wMudRaw + wAsphRaw || 1;
  return {
    snow: wSnowRaw / sum,
    mud: wMudRaw / sum,
    asphalt: wAsphRaw / sum,
  };
}

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return (a * (1 - ux) + b * ux) * (1 - uz) + (c * (1 - ux) + d * ux) * uz;
}

function fbm2(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < 3; i++) {
    v += valueNoise2(x * freq, z * freq) * amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return v;
}
