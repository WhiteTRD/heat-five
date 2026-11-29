import * as THREE from 'three';
import { SeededRNG } from '../core/rng';
import { PhotogrammetryTerrainTextures } from './pbrAssets';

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
 * Фотограмметрична система деформації снігу, торф'яного болота та гірського шосе (WebGL2 High-End):
 * - Дворівнева геометрія (CDLOD Sliding Patch):
 *   1) Ковзне високодетальне полотно 72x72 м (480x480 сегментів = крок 15 см!) навколо авто з прив'язкою до світової сітки (0% тремтіння вершин),
 *      яке у вершинному шейдері видавлює справжні 3D-колії, бортики насту та грудки снігу за реальною картою висот PolyHaven 2K!
 *   2) Зовнішній лісовий масив 320x320 м із безшовним стиком.
 * - 1024x1024 HalfFloatType (Float16) текстури базового рельєфу та живої деформації під кожним колесом.
 * - Справжні косі тіні (receiveShadow + castShadow на заметах) від низьких автомобільних фар SpotLight 2048x2048 + підповерхневе розсіювання у снігу!
 */
export class DeformableTerrainSystem {
  public readonly group = new THREE.Group();
  public readonly halfExtent = 150;
  public readonly worldSpan = 300;

  public readonly texRes = 1024; // ~29 см крок карти стану у Float16 + 2K мікрорельєф фотосканів!
  public readonly patchSpan = 72;
  public readonly patchSegs = 480; // 15 см фізичний крок трикутників навколо авто!

  public readonly loopCurve: THREE.CatmullRomCurve3;
  public readonly loopSamples: ForestLoopPoint[] = [];

  private baseHeightGrid: Float32Array;
  private rutOffsetGrid: Float32Array;
  private rutWearGrid: Float32Array;
  private softnessGrid: Float32Array;
  private snowGrid: Float32Array;
  private mudGrid: Float32Array;
  private waterGrid: Float32Array;

  // Float16 RGBA текстура живої деформації (R = rutOffset м, G = rutWear, B = snowW, A = mudW)
  private stateHalfData: Uint16Array<ArrayBuffer>;
  private stateTex: THREE.DataTexture;

  // Float16 RGBA статична карта геометрії дороги (R = baseHeight м, G = signedAcross м, B = halfWidth м, A = dashCos)
  private roadData: Uint16Array<ArrayBuffer>;
  private roadTex: THREE.DataTexture;

  public readonly shaderUniforms = {
    uCarPos: { value: new THREE.Vector3(13.5, 0, 70.0) },
    uCarFwd: { value: new THREE.Vector2(-0.247, -0.969) },
    uCarRight: { value: new THREE.Vector2(0.969, -0.247) },
    uHeadlightPower: { value: 1.0 },
    uBrakePower: { value: 0.65 },
    uSteerAngle: { value: 0.0 },
    uPatchCenter: { value: new THREE.Vector2(13.2, 69.6) },
    uHasPbrScans: { value: 0.0 },
    uSnowPowderDiff: { value: null as THREE.Texture | null },
    uSnowPowderNor: { value: null as THREE.Texture | null },
    uSnowPowderRough: { value: null as THREE.Texture | null },
    uSnowPowderDisp: { value: null as THREE.Texture | null },
    uSnowTracksDiff: { value: null as THREE.Texture | null },
    uSnowTracksNor: { value: null as THREE.Texture | null },
    uSnowTracksRough: { value: null as THREE.Texture | null },
    uMudTracksDiff: { value: null as THREE.Texture | null },
    uMudTracksNor: { value: null as THREE.Texture | null },
    uMudTracksRough: { value: null as THREE.Texture | null },
  };

  private detailPatchMesh: THREE.Mesh;
  private outerForestMesh: THREE.Mesh;
  private texDirty = false;

  constructor() {
    const controlPts: [number, number][] = [
      [22, 108],
      [14, 72], // Старт на плавній засніженій S-дузі 1:1 із геометрією дороги на референсному фото!
      [3, 30],
      [10, -16],
      [-4, -64],
      [-42, -104],
      [-92, -92],
      [-114, -42],
      [-104, 22],
      [-78, 84],
      [-26, 116],
    ];

    this.loopCurve = new THREE.CatmullRomCurve3(
      controlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'catmullrom',
      0.45
    );

    const sampleCount = 1600;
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

      // Інтимна ширина засніженої лісової просіки (~4.6 м між високими сніговими буртами — 1:1 масштаб фото!)
      const halfWidth =
        weights.snow * 2.32 + weights.mud * 5.35 + weights.asphalt * 5.20;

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
    this.roadData = new Uint16Array(totalCells * 4);

    // 1x1 безпечні заглушки текстур до завантаження 2K фотосканів
    const dummyWhite = new THREE.DataTexture(new Uint8Array([220, 225, 232, 255]), 1, 1);
    dummyWhite.needsUpdate = true;
    const dummyNorm = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    dummyNorm.needsUpdate = true;

    this.shaderUniforms.uSnowPowderDiff.value = dummyWhite;
    this.shaderUniforms.uSnowPowderNor.value = dummyNorm;
    this.shaderUniforms.uSnowPowderRough.value = dummyWhite;
    this.shaderUniforms.uSnowPowderDisp.value = dummyWhite;
    this.shaderUniforms.uSnowTracksDiff.value = dummyWhite;
    this.shaderUniforms.uSnowTracksNor.value = dummyNorm;
    this.shaderUniforms.uSnowTracksRough.value = dummyWhite;
    this.shaderUniforms.uMudTracksDiff.value = dummyWhite;
    this.shaderUniforms.uMudTracksNor.value = dummyNorm;
    this.shaderUniforms.uMudTracksRough.value = dummyWhite;

    this.bakeInitialTerrain();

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

    this.roadTex = new THREE.DataTexture(
      this.roadData,
      this.texRes,
      this.texRes,
      THREE.RGBAFormat,
      THREE.HalfFloatType
    );
    this.roadTex.wrapS = THREE.ClampToEdgeWrapping;
    this.roadTex.wrapT = THREE.ClampToEdgeWrapping;
    this.roadTex.magFilter = THREE.LinearFilter;
    this.roadTex.minFilter = THREE.LinearFilter;
    this.roadTex.needsUpdate = true;

    // 1. Високодетальне ковзне полотно 72x72 м (крок 15 см!) з чесними тінями від снігових буртів і колій
    const patchGeo = new THREE.PlaneGeometry(this.patchSpan, this.patchSpan, this.patchSegs, this.patchSegs);
    patchGeo.rotateX(-Math.PI * 0.5);
    // Розширюємо boundingSphere, щоб frustum culling ніколи не обрізав зміщений рельєф
    patchGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 90);

    const innerMat = this.createPhotogrammetryTerrainMaterial(false);
    const innerDepthMat = this.createDisplacedDepthMaterial();
    this.detailPatchMesh = new THREE.Mesh(patchGeo, innerMat);
    this.detailPatchMesh.customDepthMaterial = innerDepthMat;
    this.detailPatchMesh.castShadow = true;
    this.detailPatchMesh.receiveShadow = true;
    this.detailPatchMesh.position.set(13.2, 0, 69.6);
    this.group.add(this.detailPatchMesh);

    // 2. Зовнішній лісовий масив 300x300 м (вирізає центральний квадрат під detailPatchMesh без Z-fighting!)
    const outerGeo = new THREE.PlaneGeometry(this.worldSpan, this.worldSpan, 240, 240);
    outerGeo.rotateX(-Math.PI * 0.5);
    outerGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 260);

    const outerMat = this.createPhotogrammetryTerrainMaterial(true);
    this.outerForestMesh = new THREE.Mesh(outerGeo, outerMat);
    this.outerForestMesh.receiveShadow = true;
    this.outerForestMesh.castShadow = false;
    this.group.add(this.outerForestMesh);
  }

  public attachPhotogrammetryTextures(tex: PhotogrammetryTerrainTextures): void {
    this.shaderUniforms.uSnowPowderDiff.value = tex.snowPowderDiff;
    this.shaderUniforms.uSnowPowderNor.value = tex.snowPowderNor;
    this.shaderUniforms.uSnowPowderRough.value = tex.snowPowderRough;
    this.shaderUniforms.uSnowPowderDisp.value = tex.snowPowderDisp;
    this.shaderUniforms.uSnowTracksDiff.value = tex.snowTracksDiff;
    this.shaderUniforms.uSnowTracksNor.value = tex.snowTracksNor;
    this.shaderUniforms.uSnowTracksRough.value = tex.snowTracksRough;
    this.shaderUniforms.uMudTracksDiff.value = tex.mudTracksDiff;
    this.shaderUniforms.uMudTracksNor.value = tex.mudTracksNor;
    this.shaderUniforms.uMudTracksRough.value = tex.mudTracksRough;
    this.shaderUniforms.uHasPbrScans.value = 1.0;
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

  private bakeInitialTerrain(): void {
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
        const nMid = fbm2(wx * 0.16 + 13.7, wz * 0.16 - 8.2);
        const nClump = fbm2(wx * 0.58 - 4.1, wz * 0.58 + 9.4);
        const nChunk = fbm2(wx * 1.45 + 2.3, wz * 1.45 - 6.7);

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

        let baseH = (nLow - 0.5) * 0.80 * roadEdgeFactor;
        baseH -= mudW * 0.26 * (1.0 - roadEdgeFactor * 0.4);
        baseH += asphW * 0.12 * (1.0 - roadEdgeFactor);

        // СПРАВЖНІ ОБ'ЄМНІ ГРУДКУВАТІ СНІГОВІ БУРТИ ВІД СНІГООЧИСНИКА (+0.42..+0.68 м):
        // Завдяки castShadow + receiveShadow кожна грудка снігу відкидає реальну косу тінь від фар SpotLight!
        const bankShift = (nClump - 0.5) * 0.58 + (nChunk - 0.5) * 0.26;
        const snowBankBell = Math.exp(-Math.pow((absAcross - (sp.halfWidth + 0.34 + bankShift * 0.55)) / 0.78, 2.0));
        baseH += snowW * snowBankBell * (0.42 + 0.28 * nClump + 0.14 * nChunk);
        baseH += mudW * Math.exp(-Math.pow((absAcross - (sp.halfWidth + 0.55)) / 1.35, 2.0)) * 0.22;

        let rutOff = 0;
        let rutWear = 0;
        let softness = 0.015;
        let water = 0;

        // 1. ЗОНА СНІГУ: жива лісова просіка з попередніми коліями в насті та глибокими пухкими буртами обабіч
        if (snowW > 0.05) {
          const inSnowDrift = smoothstep(sp.halfWidth - 0.20, sp.halfWidth + 1.15, dist);
          softness += snowW * (0.36 * (1.0 - inSnowDrift) + 0.78 * inSnowDrift);

          const trackWiggle = Math.sin(sp.u * Math.PI * 22.0) * 0.11;
          const dL = Math.abs(signedAcross - (-0.82 + trackWiggle));
          const dR = Math.abs(signedAcross - (0.82 + trackWiggle));
          const dTrack = Math.min(dL, dR);

          if (dist < sp.halfWidth + 0.5) {
            const groove = Math.exp(-Math.pow(dTrack / 0.34, 2.0));
            const softBerm = Math.exp(-Math.pow((dTrack - 0.46) / 0.24, 2.0));
            rutOff += snowW * (-0.048 * groove + 0.024 * softBerm + (nMid - 0.5) * 0.022);
            rutWear += snowW * groove * 0.46;
          }
        }

        // 2. ЗОНА БОЛОТА З ВИБОРОМ ТРАЄКТОРІЇ (центр — глибока трясовина з водою, краї — твердіший торф!)
        if (mudW > 0.05) {
          const centerBogMask = 1.0 - smoothstep(1.8, 3.6, absAcross);
          const bogPocket = Math.max(0, nMid * 1.3 - 0.28);
          const localMudSoft = 0.44 + centerBogMask * (0.34 + bogPocket * 0.20);
          softness += mudW * (localMudSoft * (1.0 - roadEdgeFactor) + 0.82 * roadEdgeFactor);

          const mudWiggle = Math.cos(sp.u * Math.PI * 24.0) * 0.32;
          const dL = Math.abs(signedAcross - (-0.96 + mudWiggle));
          const dR = Math.abs(signedAcross - (0.96 + mudWiggle));
          const dT = Math.min(dL, dR);

          if (dist < sp.halfWidth + 0.6) {
            const groove = Math.exp(-Math.pow(dT / 0.50, 2.0)) * centerBogMask;
            const berm = Math.exp(-Math.pow((dT - 0.66) / 0.34, 2.0)) * centerBogMask;
            rutOff += mudW * (-0.095 * groove + 0.048 * berm + (nMid - 0.5) * 0.032);
            rutWear += mudW * (groove * 0.62 + 0.16 * nClump);
            water += mudW * Math.min(1, groove * 0.75 + bogPocket * centerBogMask * 0.50);
          }
        }

        // 3. ЗОНА ГІРСЬКОГО АСФАЛЬТОВОГО ШОСЕ
        if (asphW > 0.05 && dist < sp.halfWidth) {
          const crown = (1.0 - Math.pow(absAcross / sp.halfWidth, 2.0)) * 0.04;
          baseH += asphW * crown;
          softness *= 1.0 - asphW * 0.97;
        }

        this.baseHeightGrid[idx] = baseH;
        this.rutOffsetGrid[idx] = Math.max(-0.36, Math.min(0.26, rutOff));
        this.rutWearGrid[idx] = Math.max(0, Math.min(1, rutWear));
        this.softnessGrid[idx] = Math.max(0.01, Math.min(0.96, softness));
        this.snowGrid[idx] = snowW;
        this.mudGrid[idx] = mudW;
        this.waterGrid[idx] = Math.max(0, Math.min(1, water));

        this.writeTexelState(idx);

        const dashCos = Math.cos(sp.u * Math.PI * 2.0 * 108.0);
        const p4 = idx * 4;
        this.roadData[p4] = THREE.DataUtils.toHalfFloat(baseH);
        this.roadData[p4 + 1] = THREE.DataUtils.toHalfFloat(Math.max(-45, Math.min(45, signedAcross)));
        this.roadData[p4 + 2] = THREE.DataUtils.toHalfFloat(sp.halfWidth);
        this.roadData[p4 + 3] = THREE.DataUtils.toHalfFloat(dashCos);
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
    this.shaderUniforms.uBrakePower.value = isBraking ? 1.25 : 0.72;
    this.shaderUniforms.uSteerAngle.value = steerAngle;

    // Прив'язуємо центр 15-см ковзного полотна (72x72 м) трохи попереду авто за точним кроком сітки 1.20 м (8 * 0.15 м = 0% тремтіння!)
    const snapStep = 1.20;
    const targetX = x - sinY * 8.0;
    const targetZ = z - cosY * 8.0;
    const snappedX = Math.round(targetX / snapStep) * snapStep;
    const snappedZ = Math.round(targetZ / snapStep) * snapStep;
    this.detailPatchMesh.position.set(snappedX, 0, snappedZ);
    this.shaderUniforms.uPatchCenter.value.set(snappedX, snappedZ);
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

    const carveRate = Math.min(1, dt * (7.0 + slipRatio * 8.0));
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

        if (dist <= tireHalfWidth * 1.28) {
          const profile = Math.cos((dist / (tireHalfWidth * 1.28)) * Math.PI * 0.5);
          const desiredOffset = -Math.min(0.32, targetSink * (0.95 + slipRatio * 0.28)) * profile;
          if (desiredOffset < this.rutOffsetGrid[idx]) {
            this.rutOffsetGrid[idx] += (desiredOffset - this.rutOffsetGrid[idx]) * carveRate;
            anyModified = true;
          }
          const wearTarget = Math.min(1.0, (0.58 + slipRatio * 0.42) * profile * (0.70 + soft * 0.40));
          if (wearTarget > this.rutWearGrid[idx]) {
            this.rutWearGrid[idx] += (wearTarget - this.rutWearGrid[idx]) * Math.min(1, carveRate * 1.25);
            anyModified = true;
          }
          if (this.mudGrid[idx] > 0.35 && this.rutOffsetGrid[idx] < -0.07) {
            this.waterGrid[idx] = Math.min(1.0, this.waterGrid[idx] + dt * 1.6 * profile);
          }
        } else {
          const bermCenter = tireHalfWidth * 1.80;
          const bermHalfSpan = tireHalfWidth * 0.82;
          const bDist = Math.abs(dist - bermCenter) / bermHalfSpan;
          if (bDist < 1.0 && this.rutOffsetGrid[idx] > -0.025) {
            const bermBell = 0.5 * (1.0 + Math.cos(bDist * Math.PI));
            const maxBerm = Math.min(0.16, targetSink * 0.48 * soft);
            const desiredBerm = maxBerm * bermBell;
            if (desiredBerm > this.rutOffsetGrid[idx]) {
              this.rutOffsetGrid[idx] += (desiredBerm - this.rutOffsetGrid[idx]) * carveRate * 0.62;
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
    }
  }

  public commitFrameUpdates(): void {
    if (this.texDirty) {
      this.stateTex.needsUpdate = true;
      this.texDirty = false;
    }
  }

  private getSharedDisplacementVertexChunk(): string {
    return /* glsl */ `
      vec4 hfWp0 = modelMatrix * vec4( transformed, 1.0 );
      vec2 hfUv = vec2(
        (hfWp0.x + uHalfExtent) / uWorldSpan,
        (hfWp0.z + uHalfExtent) / uWorldSpan
      );
      vec4 hfRoad = texture2D( uRoadGeoTex, hfUv );
      vec4 hfState = texture2D( uTerrainState, hfUv );
      float hfMicro = 0.0;
      if ( uHasPbrScans > 0.5 ) {
        float dSnow = texture2D( uSnowPowderDisp, hfWp0.xz * 0.34 ).r - 0.5;
        hfMicro = dSnow * 0.075 * hfState.b;
      }
      transformed.y += hfRoad.r + hfState.r + hfMicro;
    `;
  }

  /**
   * Кастомний MeshDepthMaterial для 15-см полотна, щоб зміщені снігові бурти й колії
   * чесно відкидали косі тіні у карту тіней автомобільних фар SpotLight 2048x2048!
   */
  private createDisplacedDepthMaterial(): THREE.MeshDepthMaterial {
    const depthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
    });

    const stateTex = this.stateTex;
    const roadTex = this.roadTex;
    const worldSpan = this.worldSpan;
    const halfExt = this.halfExtent;
    const u = this.shaderUniforms;

    depthMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainState = { value: stateTex };
      shader.uniforms.uRoadGeoTex = { value: roadTex };
      shader.uniforms.uWorldSpan = { value: worldSpan };
      shader.uniforms.uHalfExtent = { value: halfExt };
      shader.uniforms.uSnowPowderDisp = u.uSnowPowderDisp;
      shader.uniforms.uHasPbrScans = u.uHasPbrScans;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uTerrainState;
          uniform sampler2D uRoadGeoTex;
          uniform sampler2D uSnowPowderDisp;
          uniform float uWorldSpan;
          uniform float uHalfExtent;
          uniform float uHasPbrScans;
          `
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          ${this.getSharedDisplacementVertexChunk()}
          `
        );
    };

    depthMat.customProgramCacheKey = () => 'nordic-displaced-depth-v1';
    return depthMat;
  }

  private createPhotogrammetryTerrainMaterial(isOuterSkirt: boolean): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.01,
      envMapIntensity: 0.08,
    });

    const stateTex = this.stateTex;
    const roadTex = this.roadTex;
    const worldSpan = this.worldSpan;
    const halfExt = this.halfExtent;
    const texelStep = 1.0 / this.texRes;
    const innerHoleHalf = this.patchSpan * 0.5 - 0.55; // 35.45 м (плавне перекриття 55 см без щілин!)
    const u = this.shaderUniforms;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainState = { value: stateTex };
      shader.uniforms.uRoadGeoTex = { value: roadTex };
      shader.uniforms.uWorldSpan = { value: worldSpan };
      shader.uniforms.uHalfExtent = { value: halfExt };
      shader.uniforms.uTexelStep = { value: texelStep };
      shader.uniforms.uPatchCenter = u.uPatchCenter;
      shader.uniforms.uCarPos = u.uCarPos;
      shader.uniforms.uCarFwd = u.uCarFwd;
      shader.uniforms.uCarRight = u.uCarRight;
      shader.uniforms.uHeadlightPower = u.uHeadlightPower;
      shader.uniforms.uBrakePower = u.uBrakePower;
      shader.uniforms.uSteerAngle = u.uSteerAngle;
      shader.uniforms.uHasPbrScans = u.uHasPbrScans;

      shader.uniforms.uSnowPowderDiff = u.uSnowPowderDiff;
      shader.uniforms.uSnowPowderNor = u.uSnowPowderNor;
      shader.uniforms.uSnowPowderRough = u.uSnowPowderRough;
      shader.uniforms.uSnowPowderDisp = u.uSnowPowderDisp;
      shader.uniforms.uSnowTracksDiff = u.uSnowTracksDiff;
      shader.uniforms.uSnowTracksNor = u.uSnowTracksNor;
      shader.uniforms.uSnowTracksRough = u.uSnowTracksRough;
      shader.uniforms.uMudTracksDiff = u.uMudTracksDiff;
      shader.uniforms.uMudTracksNor = u.uMudTracksNor;
      shader.uniforms.uMudTracksRough = u.uMudTracksRough;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uTerrainState;
          uniform sampler2D uRoadGeoTex;
          uniform sampler2D uSnowPowderDisp;
          uniform float uWorldSpan;
          uniform float uHalfExtent;
          uniform float uHasPbrScans;
          varying vec3 vWorldPos;
          `
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          ${this.getSharedDisplacementVertexChunk()}
          `
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 hfWp = modelMatrix * vec4( transformed, 1.0 );
          vWorldPos = hfWp.xyz;
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uTerrainState;
          uniform sampler2D uRoadGeoTex;
          uniform float uWorldSpan;
          uniform float uHalfExtent;
          uniform float uTexelStep;
          uniform vec2 uPatchCenter;
          uniform vec3 uCarPos;
          uniform vec2 uCarFwd;
          uniform vec2 uCarRight;
          uniform float uHeadlightPower;
          uniform float uBrakePower;
          uniform float uSteerAngle;
          uniform float uHasPbrScans;

          uniform sampler2D uSnowPowderDiff;
          uniform sampler2D uSnowPowderNor;
          uniform sampler2D uSnowPowderRough;
          uniform sampler2D uSnowTracksDiff;
          uniform sampler2D uSnowTracksNor;
          uniform sampler2D uSnowTracksRough;
          uniform sampler2D uMudTracksDiff;
          uniform sampler2D uMudTracksNor;
          uniform sampler2D uMudTracksRough;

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

          vec2 rotUv(vec2 p, float a) {
            float c = cos(a);
            float s = sin(a);
            return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
          }
          `
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          ${
            isOuterSkirt
              ? `if (abs(vWorldPos.x - uPatchCenter.x) < ${innerHoleHalf.toFixed(2)} && abs(vWorldPos.z - uPatchCenter.y) < ${innerHoleHalf.toFixed(2)}) discard;`
              : ''
          }
          vec2 tUv = vec2(
            (vWorldPos.x + uHalfExtent) / uWorldSpan,
            (vWorldPos.z + uHalfExtent) / uWorldSpan
          );
          vec4 st = texture2D(uTerrainState, tUv);
          vec4 rd = texture2D(uRoadGeoTex, tUv);

          float rutOff = st.r;
          float rutWear = clamp(st.g, 0.0, 1.0);
          float snowW = clamp(st.b, 0.0, 1.0);
          float mudW = clamp(st.a, 0.0, 1.0);
          float asphW = clamp(1.0 - snowW - mudW, 0.0, 1.0);

          float signedAcross = rd.g;
          float absAcross = abs(signedAcross);
          float roadHalfW = max(1.8, rd.b);
          float dashCos = rd.a;

          // Глибоке природне затінення під густим наметом лісу (щоб між ялинами не світились голі сірі прогалини!)
          float canopyAO = 1.0 - smoothstep(roadHalfW + 0.20, roadHalfW + 3.8, absAcross) * 0.74;

          // Двомасштабна стохастична вибірка реальних 2K фотосканів PolyHaven (НУЛЬ помітних повторів тайлінгу!)
          vec2 uvFine = vWorldPos.xz * 0.42;
          vec2 uvMacro = rotUv(vWorldPos.xz * 0.15, 0.73);
          float blendStoch = hfNoise(vWorldPos.xz * 0.24);

          vec3 snowPowA = texture2D(uSnowPowderDiff, uvFine).rgb;
          vec3 snowPowB = texture2D(uSnowPowderDiff, uvMacro).rgb;
          vec3 snowPowderCol = mix(snowPowA, snowPowB, blendStoch) * vec3(0.56, 0.68, 0.84);

          vec3 snowTrkCol = texture2D(uSnowTracksDiff, vWorldPos.xz * 0.46).rgb * vec3(0.58, 0.66, 0.78);
          vec3 mudTrkA = texture2D(uMudTracksDiff, uvFine * 0.9).rgb;
          vec3 mudTrkB = texture2D(uMudTracksDiff, uvMacro * 1.4).rgb;
          vec3 mudPhotoCol = mix(mudTrkA, mudTrkB, blendStoch);

          // 1. ЧИСТИЙ СНІГ + ПРОРІЗАНІ ШИНАМИ ФОТОГРАММЕТРИЧНІ КОЛІЇ (snow_02 + snow_05!)
          float snowTrackBlend = clamp(rutWear * 0.92, 0.0, 0.92);
          vec3 snowFinalCol = mix(snowPowderCol, snowTrkCol, snowTrackBlend);

          // 2. ТОРФ'ЯНА ЛІСОВА БАГНЮКА З КАЛЮЖАМИ У БОРОЗНАХ (muddy_tracks!)
          float mudCenterBog = 1.0 - smoothstep(1.8, 4.2, absAcross);
          float mudWaterPool = clamp(smoothstep(-0.02, -0.14, rutOff) * 0.88 + mudCenterBog * smoothstep(0.54, 0.80, blendStoch) * 0.52, 0.0, 1.0);
          vec3 mudFinalCol = mix(mudPhotoCol * 0.75, vec3(0.014, 0.016, 0.020), mudWaterPool * 0.76);

          // 3. ГІРСЬКЕ АСФАЛЬТОВЕ ШОСЕ ІЗ РОЗМІТКОЮ
          float inAsphLane = 1.0 - smoothstep(roadHalfW - 0.15, roadHalfW + 0.15, absAcross);
          float centerDash = (1.0 - smoothstep(0.055, 0.095, absAcross)) * smoothstep(0.18, 0.28, dashCos);
          float edgeStripe = 1.0 - smoothstep(0.055, 0.095, abs(absAcross - (roadHalfW - 0.48)));
          float highwayStripe = max(centerDash * 0.90, edgeStripe * 0.85) * inAsphLane * smoothstep(0.35, 0.75, asphW);

          vec3 asphaltCol = vec3(0.028, 0.033, 0.042) + (snowPowA - 0.5) * 0.025;
          asphaltCol = mix(asphaltCol, vec3(0.42, 0.39, 0.33), highwayStripe * (1.0 - rutWear * 0.70));
          asphaltCol = mix(asphaltCol, mudPhotoCol * 0.55, clamp(rutWear * 0.72, 0.0, 0.72));

          diffuseColor.rgb = (asphaltCol * asphW + snowFinalCol * snowW + mudFinalCol * mudW) * canopyAO;
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float rSnowPow = texture2D(uSnowPowderRough, uvFine).r;
          float rSnowTrk = texture2D(uSnowTracksRough, vWorldPos.xz * 0.46).r;
          float rMud = texture2D(uMudTracksRough, uvFine * 0.9).r;

          float snowRough = mix(clamp(rSnowPow, 0.62, 0.92), clamp(rSnowTrk, 0.42, 0.78), snowTrackBlend);
          float mudRough = mix(clamp(rMud * 0.85, 0.35, 0.78), 0.08, mudWaterPool);
          float asphRough = mix(0.46, 0.68, rutWear);
          roughnessFactor = asphRough * asphW + snowRough * snowW + mudRough * mudW;
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          // 1. Точні макронормалі 3D-рельєфу (снігові бурти + свіжовирізані колії Float16!)
          float hL = texture2D(uRoadGeoTex, tUv - vec2(uTexelStep, 0.0)).r + texture2D(uTerrainState, tUv - vec2(uTexelStep, 0.0)).r;
          float hR = texture2D(uRoadGeoTex, tUv + vec2(uTexelStep, 0.0)).r + texture2D(uTerrainState, tUv + vec2(uTexelStep, 0.0)).r;
          float hD = texture2D(uRoadGeoTex, tUv - vec2(0.0, uTexelStep)).r + texture2D(uTerrainState, tUv - vec2(0.0, uTexelStep)).r;
          float hU = texture2D(uRoadGeoTex, tUv + vec2(0.0, uTexelStep)).r + texture2D(uTerrainState, tUv + vec2(0.0, uTexelStep)).r;

          float cellSpan = uWorldSpan * uTexelStep * 2.0;
          float dhdx = clamp((hR - hL) / cellSpan, -1.35, 1.35);
          float dhdz = clamp((hU - hD) / cellSpan, -1.35, 1.35);

          // 2. Справжні 2K фотограмметричні мікронормалі снігу, протекторних колій та глини PolyHaven!
          vec3 nPowA = texture2D(uSnowPowderNor, uvFine).xyz * 2.0 - 1.0;
          vec3 nPowB = texture2D(uSnowPowderNor, uvMacro).xyz * 2.0 - 1.0;
          vec3 nSnowPow = normalize(mix(nPowA, nPowB, blendStoch));
          vec3 nSnowTrk = texture2D(uSnowTracksNor, vWorldPos.xz * 0.46).xyz * 2.0 - 1.0;
          vec3 nMud = texture2D(uMudTracksNor, uvFine * 0.9).xyz * 2.0 - 1.0;

          vec3 detailN = mix(nSnowPow * 1.35, nSnowTrk * 1.65, snowTrackBlend) * snowW
                       + mix(nMud * 1.55, vec3(0.0, 0.0, 1.0), mudWaterPool * 0.85) * mudW
                       + nSnowPow * 0.35 * asphW;

          vec3 hfWorldNormal = normalize(vec3(
            -dhdx - detailN.x * 0.68,
            1.0,
            -dhdz - detailN.y * 0.68
          ));
          vec3 viewTerrainNormal = normalize((viewMatrix * vec4(hfWorldNormal, 0.0)).xyz);
          normal = viewTerrainNormal;
          `
        )
        .replace(
          '#include <dithering_fragment>',
          `
          // Додаткове фізичне підповерхневе розсіювання (Subsurface Scattering) усередині снігових кристалів
          // для теплого вершкового сяйва поблизу фар та рубінового розсіювання в коліях позаду корми!
          vec2 relXZ = vWorldPos.xz - uCarPos.xz;
          float alongFwd = dot(relXZ, uCarFwd);
          float acrossRight = dot(relXZ, uCarRight);
          float steeredAcross = acrossRight + uSteerAngle * max(0.0, alongFwd) * 0.20;

          if (alongFwd > -0.8 && alongFwd < 78.0 && snowW > 0.05) {
            float nearSmooth = smoothstep(-0.6, 1.8, alongFwd);
            float beamHalfW = 2.38 + max(0.0, alongFwd) * 0.21;
            float latCone = exp(-pow(abs(steeredAcross) / beamHalfW, 2.35) * 1.32);

            // Дрібно-рвана кромка нагорнутих снігових грудок (високочастотний фотоскан + шум 3.8 Гц — як зубчасті замети на фото!)
            float fineClump = (hfNoise(vWorldPos.xz * 3.8) - 0.5) * 0.52 + (hfNoise(vWorldPos.xz * 11.5) - 0.5) * 0.26 + (snowPowA.r - 0.5) * 0.45;
            float noisyCrest = roadHalfW + 0.14 + fineClump * 0.65;
            float bankOcc = 1.0 - smoothstep(noisyCrest - 0.08, noisyCrest + 0.22, absAcross) * 0.96;
            float bankInnerMask = exp(-pow((absAcross - (roadHalfW - 0.04 + fineClump * 0.48)) / 0.34, 2.0)) * (0.55 + 0.95 * hfNoise(vWorldPos.xz * 7.5));

            float floorFade = exp(-max(0.0, alongFwd) * 0.072) * smoothstep(56.0, 8.0, alongFwd);
            float rimFade = exp(-max(0.0, alongFwd) * 0.024) * smoothstep(76.0, 16.0, alongFwd);

            // Помірне підповерхневе тепло на полотні (не пересвічує 2K протектор snow_05!) + яскраві золотисті грудки снігової бровки!
            vec3 warmHalogen = vec3(1.85, 1.32, 0.86) * (0.68 + 0.62 * snowPowA.r);
            float rutRelief = 1.0 - rutWear * 0.38;
            gl_FragColor.rgb += warmHalogen * nearSmooth * latCone * bankOcc * snowW * uHeadlightPower
                              * (floorFade * rutRelief * 0.30 + rimFade * bankInnerMask * 1.05);
          }

          float behindDist = -alongFwd - 1.75;
          if (behindDist > -1.0 && behindDist < 8.4) {
            float dNorm = max(0.0, behindDist) / 3.65;
            float rearRamp = smoothstep(-0.9, 0.45, behindDist) * exp(-pow(dNorm, 1.62));
            float rearHalfW = 1.38 + max(0.0, behindDist) * 0.21;
            float rearLat = exp(-pow(abs(acrossRight) / rearHalfW, 2.0) * 1.32);
            float rearOcc = 1.0 - snowW * smoothstep(roadHalfW + 0.20, roadHalfW + 0.72, absAcross) * 0.88;
            float dualRut = exp(-pow((abs(acrossRight) - 0.78) / 0.38, 2.0));
            float catchRelief = 0.42 + 0.78 * dualRut + 0.42 * rutWear;
            gl_FragColor.rgb += diffuseColor.rgb * vec3(3.60, 0.095, 0.065) * rearRamp * rearLat * rearOcc * catchRelief * uBrakePower;
          }

          // Ледь помітна крижана іскра сніжинок у прямому промені фар
          if (alongFwd > 1.0 && alongFwd < 28.0 && snowW > 0.3) {
            float glint = pow(hfNoise(vWorldPos.xz * 38.0), 14.0) * exp(-alongFwd * 0.09) * exp(-abs(steeredAcross) * 0.45);
            gl_FragColor.rgb += vec3(1.6, 1.35, 1.05) * glint * uHeadlightPower;
          }

          #include <dithering_fragment>
          `
        );
    };

    mat.customProgramCacheKey = () =>
      isOuterSkirt ? 'nordic-photogrammetry-terrain-outer-v1' : 'nordic-photogrammetry-terrain-inner-v1';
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
