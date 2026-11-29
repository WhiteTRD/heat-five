import * as THREE from 'three';
import { SeededRNG } from '../core/rng';

export type TerrainZoneKind = 'snow' | 'mud' | 'asphalt';

export interface DeformableSample {
  zone: TerrainZoneKind;
  baseHeight: number;
  rutOffset: number;
  worldHeight: number;
  softness: number;
  rutWear: number;
  waterLevel: number;
  snowAmount: number;
  mudAmount: number;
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
 * Повністю перероблена система живої дороги та рельєфу (Float16 без східчастості + підповерхневе світло фар і стопів):
 * - Масштаб світу 300x300 м (~830 м плавне кільце з 3 просторими біомами):
 *   1) Засніжений лісовий шлях (~290 м, 1:1 атмосфера референсного фото з м'якими сніговими брустверами по боках),
 *   2) Широка лісова улоговина з торф'яним болотом (~260 м, де по центру глибока трясовина з водою, а по краях — твердіший моховий об'їзд!),
 *   3) Чисте швидкісне гірське асфальтове шосе (~280 м, повноцінна двосмугова траса з розміткою для розгону й дрифту!).
 * - HalfFloatType (Float16) текстура стану 896x896 усуває 100% 8-бітних «сходинок» та чорних трикутників на снігу!
 */
export class DeformableTerrainSystem {
  public readonly group = new THREE.Group();
  public readonly halfExtent = 150;
  public readonly worldSpan = 300;

  public readonly texRes = 896;   // ~33.5 см фізичний крок у Float16 без жодної квантизації!
  public readonly meshSegs = 352; // плавна 3D-сітка рельєфу

  public readonly loopCurve: THREE.CatmullRomCurve3;
  public readonly loopSamples: ForestLoopPoint[] = [];

  private baseHeightGrid: Float32Array;
  private rutOffsetGrid: Float32Array;
  private rutWearGrid: Float32Array;
  private softnessGrid: Float32Array;
  private snowGrid: Float32Array;
  private mudGrid: Float32Array;
  private waterGrid: Float32Array;

  // Float16 RGBA текстура деформації (R = rutOffset у метрах, G = rutWear, B = snowW, A = mudW)
  private stateHalfData: Uint16Array<ArrayBuffer>;
  private stateTex: THREE.DataTexture;

  // Float16 аналітична карта координат дороги 896x896 (R = signedAcross у м, G = halfWidth у м, B = cos фази розмітки, A = лісове AO)
  private detailData: Uint16Array<ArrayBuffer>;
  private detailTex: THREE.DataTexture;

  // Живі uniform-параметри променів фар та рубінового світла стопів прямо в шейдері снігу/болота/асфальту!
  public readonly shaderUniforms = {
    uCarPos: { value: new THREE.Vector3(8, 0, 62) },
    uCarFwd: { value: new THREE.Vector2(-0.24, -0.97) },
    uCarRight: { value: new THREE.Vector2(0.97, -0.24) },
    uHeadlightPower: { value: 1.0 },
    uBrakePower: { value: 0.55 },
    uSteerAngle: { value: 0.0 },
  };

  private terrainGeo: THREE.PlaneGeometry;
  private terrainMesh: THREE.Mesh;
  private meshDirty = false;
  private dirtyMinGx = 9999;
  private dirtyMaxGx = -1;
  private dirtyMinGz = 9999;
  private dirtyMaxGz = -1;
  private texDirty = false;

  constructor() {
    // Плавний просторий маршрут ~830 м із м'якими дугами (мінімальний радіус >= 36 м — приємний огляд на 75 м вперед!):
    // - Східний коридор (СТАРТ, u = 0.00..0.36): Нічний засніжений лісовий шлях (1:1 вигин із фото референсу!)
    // - Північно-західна улоговина (u = 0.36..0.67): Розтала торф'яна багнюка з вибором траєкторії
    // - Південно-західний серпантин (u = 0.67..1.00): Чисте гірське асфальтове шосе!
    const controlPts: [number, number][] = [
      [22, 108],
      [14, 72],    // Точка старту поблизу (14, 72) — попереду 75+ м плавної засніженої S-дуги як на фото!
      [3, 30],
      [10, -16],
      [-4, -64],
      [-42, -104], // Плавний спуск у лісову болотну улоговину
      [-92, -92],
      [-114, -42],
      [-104, 22],  // Виїзд на чисте швидкісне гірське асфальтове шосе
      [-78, 84],
      [-26, 116],
    ];

    this.loopCurve = new THREE.CatmullRomCurve3(
      controlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'catmullrom',
      0.45
    );

    const sampleCount = 1400;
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

      // У снігу розчищений лісовий коридор затишний (~4.75 м між об'ємними сніговими буртами — 1:1 пропорція з аерофото!),
      // щоб фари повністю заливали снігове полотно й яскраво висвітлювали рвані кромки снігових заметів обабіч!
      const halfWidth =
        weights.snow * 2.38 + weights.mud * 5.45 + weights.asphalt * 5.25;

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
    this.stateHalfData = new Uint16Array(totalCells * 4);

    const detailRes = this.texRes;
    this.detailData = new Uint16Array(detailRes * detailRes * 4);

    this.bakeInitialTerrain(detailRes);

    this.stateTex = new THREE.DataTexture(
      this.stateHalfData,
      this.texRes,
      this.texRes,
      THREE.RGBAFormat,
      THREE.HalfFloatType
    );
    this.stateTex.wrapS = THREE.ClampToEdgeWrapping;
    this.stateTex.wrapT = THREE.ClampToEdgeWrapping;
    this.stateTex.magFilter = THREE.LinearFilter;
    this.stateTex.minFilter = THREE.LinearFilter;
    this.stateTex.needsUpdate = true;

    this.detailTex = new THREE.DataTexture(
      this.detailData,
      detailRes,
      detailRes,
      THREE.RGBAFormat,
      THREE.HalfFloatType
    );
    this.detailTex.wrapS = THREE.ClampToEdgeWrapping;
    this.detailTex.wrapT = THREE.ClampToEdgeWrapping;
    this.detailTex.magFilter = THREE.LinearFilter;
    this.detailTex.minFilter = THREE.LinearFilter;
    this.detailTex.needsUpdate = true;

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
    // Вимикаємо грубу дискретну карту тіней на мікрорельєфі снігу — затінення від лісу гладке й аналітичне в detailTex.r (НУЛЬ чорних зубців!)
    this.terrainMesh.receiveShadow = false;
    this.group.add(this.terrainMesh);
  }

  private buildSpatialBuckets(bucketRes: number): number[][] {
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
    return buckets;
  }

  private findClosestLoopSample(
    wx: number,
    wz: number,
    buckets: number[][],
    bucketRes: number
  ): { sp: ForestLoopPoint; dist: number; signedAcross: number } {
    const bx = Math.max(0, Math.min(bucketRes - 1, Math.floor(((wx + this.halfExtent) / this.worldSpan) * bucketRes)));
    const bz = Math.max(0, Math.min(bucketRes - 1, Math.floor(((wz + this.halfExtent) / this.worldSpan) * bucketRes)));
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
      for (let si = 0; si < this.loopSamples.length; si += 5) {
        const sp = this.loopSamples[si];
        const dSq = (wx - sp.x) * (wx - sp.x) + (wz - sp.z) * (wz - sp.z);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestSi = si;
        }
      }
    }

    const sp = this.loopSamples[bestSi];
    const rx = -sp.tz;
    const rz = sp.tx;
    const signedAcross = (wx - sp.x) * rx + (wz - sp.z) * rz;
    return { sp, dist: Math.sqrt(bestDistSq), signedAcross };
  }

  private bakeInitialTerrain(_detailRes: number): void {
    const rng = new SeededRNG(90210);
    void rng;
    const res = this.texRes;
    const bucketRes = 64;
    const buckets = this.buildSpatialBuckets(bucketRes);

    for (let gz = 0; gz < res; gz++) {
      const wz = ((gz + 0.5) / res - 0.5) * this.worldSpan;
      for (let gx = 0; gx < res; gx++) {
        const wx = ((gx + 0.5) / res - 0.5) * this.worldSpan;
        const idx = gz * res + gx;

        const { sp, dist, signedAcross } = this.findClosestLoopSample(wx, wz, buckets, bucketRes);
        const absAcross = Math.abs(signedAcross);

        const nLow = fbm2(wx * 0.032, wz * 0.032);
        const nMid = fbm2(wx * 0.14 + 13.7, wz * 0.14 - 8.2);
        const nClump = fbm2(wx * 0.42 - 4.1, wz * 0.42 + 9.4);

        let snowW = sp.snowWeight;
        let mudW = sp.mudWeight;
        let asphW = sp.asphaltWeight;

        const roadEdgeFactor = smoothstep(sp.halfWidth - 0.25, sp.halfWidth + 1.85, dist);
        if (asphW > 0.01 && roadEdgeFactor > 0.01) {
          asphW *= 1.0 - roadEdgeFactor;
          snowW += roadEdgeFactor * 0.78;
          mudW += roadEdgeFactor * 0.22;
          const sum = snowW + mudW + asphW || 1;
          snowW /= sum;
          mudW /= sum;
          asphW /= sum;
        }

        // Базовий макрорельєф: м'які хвилі лісу + улоговина болота + рівний насип шосе
        let baseH = (nLow - 0.5) * 0.85 * roadEdgeFactor;
        baseH -= mudW * 0.26 * (1.0 - roadEdgeFactor * 0.4);
        baseH += asphW * 0.12 * (1.0 - roadEdgeFactor);

        // ФІРМОВІ НАГОРНУТІ ПЛУГОМ СНІГОВІ БУРТИ ОБАБІЧ ЛІСОВОЇ ДОРОГИ (як рвані золотисто-білі бровки снігу на референсному фото!)
        const clumpJitter = (nClump - 0.5) * 0.42;
        const snowBankBell = Math.exp(-Math.pow((absAcross - (sp.halfWidth + 0.36 + clumpJitter * 0.45)) / 0.88, 2.0));
        baseH += snowW * snowBankBell * (0.36 + 0.22 * nClump);
        baseH += mudW * Math.exp(-Math.pow((absAcross - (sp.halfWidth + 0.55)) / 1.35, 2.0)) * 0.22;

        let rutOff = 0;
        let rutWear = 0;
        let softness = 0.015;
        let water = 0;

        // 1. ЗОНА СНІГУ: жива розчищена лісова колія з попередніми слідами шин та пухкими буртами по боках
        if (snowW > 0.05) {
          const inSnowDrift = smoothstep(sp.halfWidth - 0.25, sp.halfWidth + 1.25, dist);
          softness += snowW * (0.35 * (1.0 - inSnowDrift) + 0.76 * inSnowDrift);

          const trackWiggle = Math.sin(sp.u * Math.PI * 22.0) * 0.12;
          const dL = Math.abs(signedAcross - (-0.82 + trackWiggle));
          const dR = Math.abs(signedAcross - (0.82 + trackWiggle));
          const dTrack = Math.min(dL, dR);

          if (dist < sp.halfWidth + 0.6) {
            const groove = Math.exp(-Math.pow(dTrack / 0.36, 2.0));
            const softBerm = Math.exp(-Math.pow((dTrack - 0.48) / 0.28, 2.0));
            rutOff += snowW * (-0.036 * groove + 0.018 * softBerm + (nMid - 0.5) * 0.020);
            rutWear += snowW * groove * 0.34;
          }
        }

        // 2. ЗОНА БОЛОТА З ВИБОРОМ ТРАЄКТОРІЇ (MudRunner line-choice!):
        // По центру (|across| < 2.3 м) — глибока рідка трясовина з водою; ближче до країв (2.6..5.2 м) — твердіший моховий торф!
        if (mudW > 0.05) {
          const centerBogMask = 1.0 - smoothstep(1.8, 3.6, absAcross);
          const bogPocket = Math.max(0, nMid * 1.3 - 0.28);
          const localMudSoft = 0.44 + centerBogMask * (0.34 + bogPocket * 0.20);
          softness += mudW * (localMudSoft * (1.0 - roadEdgeFactor) + 0.82 * roadEdgeFactor);

          const mudWiggle = Math.cos(sp.u * Math.PI * 24.0) * 0.32;
          const dL = Math.abs(signedAcross - (-0.98 + mudWiggle));
          const dR = Math.abs(signedAcross - (0.98 + mudWiggle));
          const dT = Math.min(dL, dR);

          if (dist < sp.halfWidth + 0.6) {
            const groove = Math.exp(-Math.pow(dT / 0.52, 2.0)) * centerBogMask;
            const berm = Math.exp(-Math.pow((dT - 0.68) / 0.36, 2.0)) * centerBogMask;
            rutOff += mudW * (-0.085 * groove + 0.042 * berm + (nMid - 0.5) * 0.032);
            rutWear += mudW * (groove * 0.58 + 0.14 * nClump);
            water += mudW * Math.min(1, groove * 0.72 + bogPocket * centerBogMask * 0.48);
          }
        }

        // 3. ЗОНА ХОРОШОЇ АСФАЛЬТОВОЇ ДОРОГИ (рівний профіль шосе)
        if (asphW > 0.05 && dist < sp.halfWidth) {
          const crown = (1.0 - Math.pow(absAcross / sp.halfWidth, 2.0)) * 0.04;
          baseH += asphW * crown;
          softness *= 1.0 - asphW * 0.97;
        }

        this.baseHeightGrid[idx] = baseH;
        this.rutOffsetGrid[idx] = Math.max(-0.34, Math.min(0.24, rutOff));
        this.rutWearGrid[idx] = Math.max(0, Math.min(1, rutWear));
        this.softnessGrid[idx] = Math.max(0.01, Math.min(0.96, softness));
        this.snowGrid[idx] = snowW;
        this.mudGrid[idx] = mudW;
        this.waterGrid[idx] = Math.max(0, Math.min(1, water));

        this.writeTexelState(idx);

        // Записуємо точні Float16 дорожні координати (НУЛЬ розмитих пікселів на розмітці шосе та гострі снігові бурти!):
        // R = signedAcross (відстань від осі дороги зі знаком, м)
        // G = halfWidth (локальна півширина полотна, м)
        // B = cos(u * 2π * 108) (безшовна хвиля штрихової розмітки по кільцю)
        // A = м'яке затінення крон лісу за межами просіки
        const canopyOpen = 1.0 - smoothstep(sp.halfWidth + 0.3, sp.halfWidth + 4.6, dist) * 0.44;
        const dashCos = Math.cos(sp.u * Math.PI * 2.0 * 108.0);
        const p4 = idx * 4;
        this.detailData[p4] = THREE.DataUtils.toHalfFloat(Math.max(-45, Math.min(45, signedAcross)));
        this.detailData[p4 + 1] = THREE.DataUtils.toHalfFloat(sp.halfWidth);
        this.detailData[p4 + 2] = THREE.DataUtils.toHalfFloat(dashCos);
        this.detailData[p4 + 3] = THREE.DataUtils.toHalfFloat(canopyOpen);
      }
    }
  }

  private writeTexelState(idx: number): void {
    const o4 = idx * 4;
    this.stateHalfData[o4] = THREE.DataUtils.toHalfFloat(this.rutOffsetGrid[idx]);
    this.stateHalfData[o4 + 1] = THREE.DataUtils.toHalfFloat(this.rutWearGrid[idx]);
    this.stateHalfData[o4 + 2] = THREE.DataUtils.toHalfFloat(this.snowGrid[idx]);
    this.stateHalfData[o4 + 3] = THREE.DataUtils.toHalfFloat(this.mudGrid[idx]);
  }

  public updateCarLightUniforms(
    x: number,
    y: number,
    z: number,
    yaw: number,
    steerAngle: number,
    headlightMult: number,
    isBraking: boolean
  ): void {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    this.shaderUniforms.uCarPos.value.set(x, y, z);
    this.shaderUniforms.uCarFwd.value.set(-sinY, -cosY);
    this.shaderUniforms.uCarRight.value.set(cosY, -sinY);
    this.shaderUniforms.uHeadlightPower.value = headlightMult;
    this.shaderUniforms.uBrakePower.value = isBraking ? 1.15 : 0.62;
    this.shaderUniforms.uSteerAngle.value = steerAngle;
  }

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
    const cellSize = this.worldSpan / res;
    const stampRadius = tireHalfWidth * 2.6;
    const radCells = Math.ceil(stampRadius / cellSize) + 1;

    const cx = Math.floor(((wx + this.halfExtent) / this.worldSpan) * res);
    const cz = Math.floor(((wz + this.halfExtent) / this.worldSpan) * res);
    if (cx < 2 || cx >= res - 2 || cz < 2 || cz >= res - 2) return;

    const carveRate = Math.min(1, dt * (6.2 + slipRatio * 7.5));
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

        if (soft < 0.08) {
          const carry = Math.max(carriedMud * 0.85, carriedSnow * 0.55);
          if (carry > 0.06 && dist <= tireHalfWidth * 1.25) {
            const nextWear = Math.min(0.88, this.rutWearGrid[idx] + carry * dt * 4.2);
            if (nextWear > this.rutWearGrid[idx] + 0.003) {
              this.rutWearGrid[idx] = nextWear;
              this.writeTexelState(idx);
              this.texDirty = true;
            }
          }
          continue;
        }

        if (targetSink <= 0.004) continue;

        if (dist <= tireHalfWidth * 1.30) {
          const profile = Math.cos((dist / (tireHalfWidth * 1.30)) * Math.PI * 0.5);
          const desiredOffset = -Math.min(0.30, targetSink * (0.85 + slipRatio * 0.24)) * profile;
          if (desiredOffset < this.rutOffsetGrid[idx]) {
            this.rutOffsetGrid[idx] += (desiredOffset - this.rutOffsetGrid[idx]) * carveRate;
            anyModified = true;
          }
          const wearTarget = Math.min(1.0, (0.50 + slipRatio * 0.45) * profile * (0.65 + soft * 0.45));
          if (wearTarget > this.rutWearGrid[idx]) {
            this.rutWearGrid[idx] += (wearTarget - this.rutWearGrid[idx]) * Math.min(1, carveRate * 1.2);
            anyModified = true;
          }
          if (this.mudGrid[idx] > 0.35 && this.rutOffsetGrid[idx] < -0.08) {
            this.waterGrid[idx] = Math.min(1.0, this.waterGrid[idx] + dt * 1.5 * profile);
          }
        } else {
          const bermCenter = tireHalfWidth * 1.85;
          const bermHalfSpan = tireHalfWidth * 0.85;
          const bDist = Math.abs(dist - bermCenter) / bermHalfSpan;
          if (bDist < 1.0 && this.rutOffsetGrid[idx] > -0.025) {
            const bermBell = 0.5 * (1.0 + Math.cos(bDist * Math.PI));
            const maxBerm = Math.min(0.14, targetSink * 0.42 * soft);
            const desiredBerm = maxBerm * bermBell;
            if (desiredBerm > this.rutOffsetGrid[idx]) {
              this.rutOffsetGrid[idx] += (desiredBerm - this.rutOffsetGrid[idx]) * carveRate * 0.58;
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
      roughness: 0.88,
      metalness: 0.02,
      envMapIntensity: 0.22,
    });

    const stateTex = this.stateTex;
    const detailTex = this.detailTex;
    const worldSpan = this.worldSpan;
    const halfExt = this.halfExtent;
    const texelStep = 1.0 / this.texRes;
    const u = this.shaderUniforms;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainState = { value: stateTex };
      shader.uniforms.uRoadDetail = { value: detailTex };
      shader.uniforms.uWorldSpan = { value: worldSpan };
      shader.uniforms.uHalfExtent = { value: halfExt };
      shader.uniforms.uTexelStep = { value: texelStep };
      shader.uniforms.uCarPos = u.uCarPos;
      shader.uniforms.uCarFwd = u.uCarFwd;
      shader.uniforms.uCarRight = u.uCarRight;
      shader.uniforms.uHeadlightPower = u.uHeadlightPower;
      shader.uniforms.uBrakePower = u.uBrakePower;
      shader.uniforms.uSteerAngle = u.uSteerAngle;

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
          uniform sampler2D uRoadDetail;
          uniform float uWorldSpan;
          uniform float uHalfExtent;
          uniform float uTexelStep;
          uniform vec3 uCarPos;
          uniform vec2 uCarFwd;
          uniform vec2 uCarRight;
          uniform float uHeadlightPower;
          uniform float uBrakePower;
          uniform float uSteerAngle;
          varying vec3 vWorldPos;

          float hfHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }

          float hfNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u2 = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hfHash(i + vec2(0.0, 0.0)), hfHash(i + vec2(1.0, 0.0)), u2.x),
              mix(hfHash(i + vec2(0.0, 1.0)), hfHash(i + vec2(1.0, 1.0)), u2.x),
              u2.y
            );
          }

          float hfFbm(vec2 p) {
            float v = 0.0;
            v += hfNoise(p) * 0.55;
            v += hfNoise(p * 2.31 + vec2(7.3, -4.1)) * 0.30;
            v += hfNoise(p * 5.17 - vec2(3.7, 9.2)) * 0.15;
            return v;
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
          vec4 det = texture2D(uRoadDetail, tUv);

          float rutOff = st.r;
          float rutWear = clamp(st.g, 0.0, 1.0);
          float snowW = clamp(st.b, 0.0, 1.0);
          float mudW = clamp(st.a, 0.0, 1.0);
          float asphW = clamp(1.0 - snowW - mudW, 0.0, 1.0);

          float signedAcross = det.r;
          float absAcross = abs(signedAcross);
          float roadHalfW = max(1.8, det.g);
          float dashCos = det.b;
          float canopyAO = clamp(det.a, 0.45, 1.0);

          float gMacro = hfFbm(vWorldPos.xz * 0.85);
          float gMed = hfFbm(vWorldPos.xz * 2.65);
          float gFine = hfNoise(vWorldPos.xz * 9.5);
          float gSparkle = pow(hfNoise(vWorldPos.xz * 26.0), 5.0);

          // Жива рвана кромка нагорнутого снігового бурта обабіч лісової просіки (як на референсному фото!)
          float snowClumpShift = (gMed - 0.5) * 0.62 + (gFine - 0.5) * 0.24;
          float bankInnerWall = exp(-pow((absAcross - (roadHalfW + 0.06 + snowClumpShift * 0.55)) / 0.48, 2.0));
          float snowRoadGroove = exp(-pow((absAcross - 0.82) / 0.32, 2.0));

          // 1. ЧИСТЕ ГІРСЬКЕ АСФАЛЬТОВЕ ШОСЕ (гостра аналітична розмітка без жодних круглих плям!)
          float inAsphLane = 1.0 - smoothstep(roadHalfW - 0.15, roadHalfW + 0.15, absAcross);
          float centerDash = (1.0 - smoothstep(0.055, 0.095, absAcross)) * smoothstep(0.18, 0.28, dashCos);
          float edgeStripe = 1.0 - smoothstep(0.055, 0.095, abs(absAcross - (roadHalfW - 0.48)));
          float highwayStripe = max(centerDash * 0.90, edgeStripe * 0.85) * inAsphLane * smoothstep(0.35, 0.75, asphW);

          vec3 asphaltCol = vec3(0.022, 0.028, 0.038) + (gMed - 0.5) * 0.008 + (gFine - 0.5) * 0.005;
          vec3 paintLineCol = vec3(0.36, 0.34, 0.29);
          asphaltCol = mix(asphaltCol, paintLineCol, highwayStripe * (1.0 - rutWear * 0.70));
          asphaltCol = mix(asphaltCol, vec3(0.042, 0.030, 0.020), clamp(rutWear * 0.75, 0.0, 0.75));

          // 2. ПІВНІЧНИЙ НІЧНИЙ СНІГ (глибокий нічний синій #1e2f43 поза світлом фар -> кремово-золотий у промені фар!)
          vec3 untouchedSnow = vec3(0.075, 0.118, 0.172) + (gMed - 0.5) * 0.016 + gSparkle * 0.020;
          vec3 compactedSnowTrack = vec3(0.052, 0.082, 0.122);
          vec3 deepEarthTrack = vec3(0.035, 0.028, 0.024);
          vec3 snowSurface = mix(untouchedSnow, compactedSnowTrack, clamp(rutWear * 0.85 + snowRoadGroove * 0.28, 0.0, 1.0));
          snowSurface = mix(snowSurface, deepEarthTrack, smoothstep(0.74, 0.99, rutWear));
          snowSurface += vec3(0.018, 0.026, 0.036) * bankInnerWall;

          // 3. ГУСТА ВОЛОГА ЛІСОВА БАГНЮКА ТА БОЛОТО (насичений темний торф, мокра глина та калюжі води в борознах!)
          vec3 mossyPeat = vec3(0.032, 0.024, 0.016) + (gMacro - 0.5) * 0.012;
          vec3 wetChurnedMud = vec3(0.020, 0.013, 0.0085) + (gFine - 0.5) * 0.005;
          vec3 bogWaterCol = vec3(0.010, 0.013, 0.018);
          float mudCenterBog = 1.0 - smoothstep(1.8, 4.2, absAcross);
          float mudWaterPool = clamp(smoothstep(-0.02, -0.14, rutOff) * 0.85 + mudCenterBog * smoothstep(0.52, 0.78, gMacro) * 0.55, 0.0, 1.0);
          vec3 mudSurface = mix(mossyPeat, wetChurnedMud, clamp(rutWear * 1.1 + mudCenterBog * 0.35, 0.0, 1.0));
          mudSurface = mix(mudSurface, bogWaterCol, mudWaterPool * 0.78);

          diffuseColor.rgb = (asphaltCol * asphW + snowSurface * snowW + mudSurface * mudW) * canopyAO;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float snowRough = mix(0.88, 0.52, smoothstep(0.28, 0.88, rutWear));
          float mudCenterWet = 1.0 - smoothstep(1.8, 4.2, absAcross);
          float mudWetMask = clamp(smoothstep(-0.02, -0.14, rutOff) * 0.85 + mudCenterWet * smoothstep(0.48, 0.76, gMacro) * 0.65, 0.0, 1.0);
          float mudRough = mix(0.64, 0.12 + gMed * 0.10, mudWetMask);
          float asphRough = mix(0.46, 0.68, rutWear);
          roughnessFactor = asphRough * asphW + snowRough * snowW + mudRough * mudW;
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float hL = texture2D(uTerrainState, tUv - vec2(uTexelStep, 0.0)).r;
          float hR = texture2D(uTerrainState, tUv + vec2(uTexelStep, 0.0)).r;
          float hD = texture2D(uTerrainState, tUv - vec2(0.0, uTexelStep)).r;
          float hU = texture2D(uTerrainState, tUv + vec2(0.0, uTexelStep)).r;

          float cellSpan = uWorldSpan * uTexelStep * 2.0;
          float dhdx = clamp(((hR - hL) / cellSpan) * 1.25, -0.62, 0.62);
          float dhdz = clamp(((hU - hD) / cellSpan) * 1.25, -0.62, 0.62);

          vec3 hfWorldMacroNormal = normalize(vec3(-dhdx, 1.0, -dhdz));
          vec3 viewRutNormal = normalize((viewMatrix * vec4(hfWorldMacroNormal, 0.0)).xyz);
          normal = normalize(mix(normal, viewRutNormal, 0.72));
          `
        )
        .replace(
          '#include <dithering_fragment>',
          `
          // 1:1 РЕФЕРЕНСНЕ КІНЕМАТОГРАФІЧНЕ СВІТЛО ФАР І СТОПІВ НА СНІГУ, У КОЛІЯХ БОЛОТА ТА НА ШОСЕ!
          vec2 relXZ = vWorldPos.xz - uCarPos.xz;
          float alongFwd = dot(relXZ, uCarFwd);
          float acrossRight = dot(relXZ, uCarRight);
          float steeredAcross = acrossRight + uSteerAngle * max(0.0, alongFwd) * 0.20;

          // 1. Яскрава тепла річка галогенового світла фар у коридорі між сніговими буртами (#e8cfb6 -> #faecdc):
          // Поблизу бампера (0..16 м) заливає всю ширину розчищеного снігу, а далі вперед (20..72 м) центр дороги
          // плавно пригасає в нічну тінь, тоді як піднята снігова бровка продовжує світитися золотистою лінією вдалечінь (1:1 фото!)
          if (alongFwd > -1.0 && alongFwd < 84.0) {
            float nearSmooth = smoothstep(-0.8, 1.6, alongFwd);
            float beamHalfW = 2.40 + max(0.0, alongFwd) * 0.22;
            float latCone = exp(-pow(abs(steeredAcross) / beamHalfW, 2.35) * 1.28);
            float coreDistFade = exp(-max(0.0, alongFwd) * 0.066) * smoothstep(66.0, 10.0, alongFwd);
            float bankDistFade = exp(-max(0.0, alongFwd) * 0.025) * smoothstep(82.0, 18.0, alongFwd);

            // Фізичне відсікання променя фар за високим рваним гребенем снігового бурта (як на фото референсу!):
            float noisyCrest = roadHalfW + 0.20 + snowClumpShift * 0.72;
            float snowCorridorOcc = 1.0 - snowW * smoothstep(noisyCrest - 0.18, noisyCrest + 0.42, absAcross) * 0.93;

            // Рельєфна зернистість снігу та яскравий косий спалах уздовж грудкуватої снігової бровки!
            float snowGrainRelief = 0.82 + 0.36 * gMed + 0.24 * gFine + 0.28 * gSparkle;
            float trackRidgeRelief = 1.0 - rutWear * (0.30 * snowW + 0.18 * mudW);

            vec3 lightSrc = uCarPos + vec3(uCarFwd.x * 1.6, 0.74, uCarFwd.y * 1.6);
            vec3 toLight = normalize(lightSrc - vWorldPos);
            float wrap = 0.52 * snowW + 0.38 * (1.0 - snowW);
            float subSurf = clamp((dot(hfWorldMacroNormal, toLight) + wrap) / (1.0 + wrap), 0.0, 1.30);

            float floorEnergy = nearSmooth * latCone * coreDistFade * snowCorridorOcc * subSurf * uHeadlightPower;
            float bankRimEnergy = nearSmooth * latCone * bankDistFade * snowCorridorOcc * snowW * bankInnerWall * (1.20 + 0.95 * gFine) * uHeadlightPower;

            vec3 snowLitHDR = vec3(2.08, 1.52, 1.06) * snowGrainRelief * trackRidgeRelief;
            vec3 snowBankRimHDR = vec3(2.22, 1.60, 1.08) * (0.80 + 0.45 * gMed);
            float mudSpecGlint = (0.35 + 1.55 * mudWetMask) * (0.75 + 0.55 * gFine);
            vec3 mudLitHDR = (diffuseColor.rgb * 12.0 + vec3(0.50, 0.33, 0.19) * mudSpecGlint) * vec3(1.18, 0.88, 0.62);
            vec3 asphLitHDR = (diffuseColor.rgb * 11.0 + vec3(0.16, 0.13, 0.10) * (1.0 - roughnessFactor)) * vec3(1.15, 0.90, 0.68);

            vec3 totalFloorHDR = snowLitHDR * snowW + mudLitHDR * mudW + asphLitHDR * asphW;
            gl_FragColor.rgb += totalFloorHDR * floorEnergy + snowBankRimHDR * bankRimEnergy;
          }

          // 2. Компактний насичений рубіново-червоний ореол стопів по снігових коліях позаду авто (5..7.5 м, далі — темно-синій сніг 1:1 фото!)
          float behindDist = -alongFwd - 1.55;
          if (behindDist > -1.2 && behindDist < 9.5) {
            float dNorm = max(0.0, behindDist) / 4.25;
            float rearRamp = smoothstep(-1.1, 0.55, behindDist) * exp(-pow(dNorm, 1.55));
            float rearHalfW = 1.46 + max(0.0, behindDist) * 0.23;
            float rearLat = exp(-pow(abs(acrossRight) / rearHalfW, 2.0) * 1.28);
            float rearCrest = roadHalfW + 0.35 + snowClumpShift * 0.55;
            float rearOcc = 1.0 - snowW * smoothstep(rearCrest - 0.1, rearCrest + 0.55, absAcross) * 0.86;

            // Дві свіжі колії та права снігова бровка позаду авто виразно ловлять рубіновий блік!
            float dualTrackBoost = exp(-pow((abs(acrossRight) - 0.78) / 0.40, 2.0));
            float rearTrackCatch = (0.45 + 0.72 * dualTrackBoost + 0.45 * rutWear + 0.78 * bankInnerWall * snowW) * (0.80 + 0.40 * gMed);
            vec3 rubyHDR = vec3(2.50, 0.070, 0.050);
            float surfaceReflect = 0.88 * snowW + (0.38 + 0.68 * mudWetMask) * mudW + 0.44 * asphW;

            gl_FragColor.rgb += rubyHDR * rearRamp * rearLat * rearOcc * rearTrackCatch * surfaceReflect * uBrakePower;
          }

          #include <dithering_fragment>
          `
        );
    };

    mat.customProgramCacheKey = () => 'nordic-float16-subsurface-terrain-v4';
    return mat;
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function computeZoneWeights(u: number): { snow: number; mud: number; asphalt: number } {
  const distCircular = (a: number, b: number) => {
    let d = Math.abs(a - b);
    if (d > 0.5) d = 1.0 - d;
    return d;
  };

  const wSnowRaw = Math.max(0, 1.0 - smoothstep(0.15, 0.23, distCircular(u, 0.18)));
  const wMudRaw = Math.max(0, 1.0 - smoothstep(0.13, 0.21, distCircular(u, 0.52)));
  const wAsphRaw = Math.max(0, 1.0 - smoothstep(0.13, 0.21, distCircular(u, 0.84)));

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
