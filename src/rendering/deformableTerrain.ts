import * as THREE from 'three';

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
 * Графічно-ілюстративна зимова вулиця та система деформації снігу/сльотавої каші/болота (1:1 стиль референсу The Last Feather):
 * - Головна західна вулиця (X = 0): чистий матовий мокрий сланцево-бірюзовий асфальт (#3c5451..#547471) по центру,
 *   різка трафаретна кромка мокрої снігової каші (step-маска без розмиття!) та засніжені тротуари (#9fc4b2 на сонці, #7a9e94 у тіні)
 *   з плиточними швами та маленькими слідами ніг біля пожежного гідранта!
 * - Північний провулок (Z = -46): глибокий нерозчищений сніг по всій ширині, де колеса продавлюють чіткі 3D-борозни до темної каші!
 * - Східний двір депо (X = 62): в'язка матова грязюка з калюжами у тому ж чистому ілюстративному шейдері!
 */
export class DeformableTerrainSystem {
  public readonly group = new THREE.Group();
  public readonly halfExtent = 95;
  public readonly worldSpan = 190;

  public readonly texRes = 768; // ~24.7 см фізичний крок у Float16
  public readonly meshSegs = 360;

  public readonly loopCurve: THREE.CatmullRomCurve3;
  public readonly loopSamples: ForestLoopPoint[] = [];

  private baseHeightGrid: Float32Array;
  private rutOffsetGrid: Float32Array;
  private rutWearGrid: Float32Array;
  private softnessGrid: Float32Array;
  private snowGrid: Float32Array;
  private mudGrid: Float32Array;
  private waterGrid: Float32Array;

  private stateHalfData: Uint16Array<ArrayBuffer>;
  private stateTex: THREE.DataTexture;

  private roadHalfData: Uint16Array<ArrayBuffer>;
  private roadTex: THREE.DataTexture;

  public readonly shaderUniforms = {
    uCarPos: { value: new THREE.Vector3(-1.15, 0, 1.55) },
    uCarFwd: { value: new THREE.Vector2(0.759, 0.651) },
    uCarRight: { value: new THREE.Vector2(-0.651, 0.759) },
    uHeadlightPower: { value: 1.0 },
    uBrakePower: { value: 0.65 },
    uSteerAngle: { value: 0.0 },
  };

  private terrainGeo: THREE.PlaneGeometry;
  private terrainMesh: THREE.Mesh;
  private texDirty = false;
  private meshDirty = false;
  private dirtyMinGx = 9999;
  private dirtyMaxGx = -1;
  private dirtyMinGz = 9999;
  private dirtyMaxGz = -1;

  constructor() {
    const loopPts: [number, number][] = [
      [0, 32],
      [0, 12],
      [0, -12],
      [0, -34],
      [10, -45],
      [31, -46],
      [52, -45],
      [62, -34],
      [62, -10],
      [62, 14],
      [62, 34],
      [52, 45],
      [31, 46],
      [10, 45],
    ];

    this.loopCurve = new THREE.CatmullRomCurve3(
      loopPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'catmullrom',
      0.22
    );

    const sampleCount = 1400;
    for (let i = 0; i < sampleCount; i++) {
      const u = i / sampleCount;
      const p = this.loopCurve.getPointAt(u);
      const t = this.loopCurve.getTangentAt(u);
      const len = Math.hypot(t.x, t.z) || 1;
      const weights = computeBlockZoneWeights(p.x, p.z);
      const zone: TerrainZoneKind =
        weights.snow >= weights.mud && weights.snow >= weights.asphalt
          ? 'snow'
          : weights.mud >= weights.asphalt
            ? 'mud'
            : 'asphalt';

      // Ширина прочищеного полотна: на головній західній вулиці ~5.9 м між бордюрами снігової каші (1:1 пропорція з фото!)
      const halfWidth = weights.asphalt * 2.95 + weights.snow * 3.45 + weights.mud * 4.25;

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
    this.roadHalfData = new Uint16Array(totalCells * 4);

    this.bakeInitialStreetDiorama();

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
      this.roadHalfData,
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

    this.terrainGeo = new THREE.PlaneGeometry(
      this.worldSpan,
      this.worldSpan,
      this.meshSegs,
      this.meshSegs
    );
    this.terrainGeo.rotateX(-Math.PI * 0.5);
    this.syncMeshVerticesFull();

    const mat = this.createDioramaStreetMaterial();
    this.terrainMesh = new THREE.Mesh(this.terrainGeo, mat);
    this.terrainMesh.receiveShadow = true;
    this.terrainMesh.castShadow = false;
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
    const rx = -sp.tz;
    const rz = sp.tx;
    const signedAcross = (wx - sp.x) * rx + (wz - sp.z) * rz;
    return { sp, dist: Math.sqrt(bestDistSq), signedAcross };
  }

  private bakeInitialStreetDiorama(): void {
    const res = this.texRes;
    const bucketRes = 64;
    const buckets = this.buildSpatialBuckets(bucketRes);

    for (let gz = 0; gz < res; gz++) {
      const wz = ((gz + 0.5) / res - 0.5) * this.worldSpan;
      for (let gx = 0; gx < res; gx++) {
        const wx = ((gx + 0.5) / res - 0.5) * this.worldSpan;
        const idx = gz * res + gx;

        const { sp, dist, signedAcross } = this.findClosestLoopSample(wx, wz, buckets, bucketRes);
        void signedAcross;

        let snowW = sp.snowWeight;
        let mudW = sp.mudWeight;
        let asphW = sp.asphaltWeight;

        // За межами прочищеної проїжджої частини на головній вулиці починається засніжений тротуар і снігова каша!
        const onSidewalkSnow = smoothstep(sp.halfWidth - 0.22, sp.halfWidth + 0.42, dist);
        if (asphW > 0.01 && onSidewalkSnow > 0.01) {
          asphW *= 1.0 - onSidewalkSnow;
          snowW += onSidewalkSnow;
          const s = snowW + mudW + asphW || 1;
          snowW /= s;
          mudW /= s;
          asphW /= s;
        }

        // Відчутний тактильний східець бетонного тротуару (+0.11 м — дає приємний пружний «тук-тук» підвіски під час заїзду!)
        const curbStep = smoothstep(sp.halfWidth + 0.04, sp.halfWidth + 0.34, dist) * 0.11;
        let baseH = curbStep * (1.0 - mudW * 0.5);

        let rutOff = 0;
        let rutWear = 0;
        let softness = 0.015;
        let water = 0;

        // 1. Засніжені тротуари та Північна нерозчищена снігова вулиця
        if (snowW > 0.05) {
          const isNorthDeepStreet = sp.snowWeight > 0.5 && dist < sp.halfWidth + 0.6;
          softness += snowW * (isNorthDeepStreet ? 0.56 : 0.42);
          if (isNorthDeepStreet) {
            baseH += 0.06;
            const dTrack = Math.min(Math.abs(signedAcross + 0.85), Math.abs(signedAcross - 0.85));
            const groove = Math.exp(-Math.pow(dTrack / 0.36, 2.0));
            rutOff -= 0.04 * groove * snowW;
            rutWear += 0.35 * groove * snowW;
          }
        }

        // 2. Східний двір депо (в'язке болото й калюжі!)
        if (mudW > 0.05) {
          const nBog = valueNoise2(wx * 0.22 + 5.1, wz * 0.22 - 3.4);
          const inLane = 1.0 - smoothstep(sp.halfWidth - 0.5, sp.halfWidth + 1.2, dist);
          softness += mudW * (0.48 + 0.32 * nBog * inLane);
          baseH -= mudW * 0.10 * inLane;
          const dT = Math.min(Math.abs(signedAcross + 0.92), Math.abs(signedAcross - 0.92));
          const groove = Math.exp(-Math.pow(dT / 0.48, 2.0)) * inLane;
          rutOff += mudW * (-0.08 * groove);
          rutWear += mudW * (0.55 * groove + 0.15 * nBog);
          water += mudW * Math.min(1, groove * 0.72);
        }

        // 3. Легкі сліди снігової каші від припаркованого фургона FERTALE біля (2.35, -1.45), як на референсному фото!
        const dxVan = wx - 1.15;
        const dzVan = wz - (-0.85);
        if (Math.abs(dxVan) < 2.2 && Math.abs(dzVan) < 2.4 && asphW > 0.4) {
          const vanSlush = Math.exp(-(dxVan * dxVan + dzVan * dzVan) * 0.45) * valueNoise2(wx * 3.4, wz * 3.4);
          rutWear = Math.max(rutWear, vanSlush * 0.42);
        }

        this.baseHeightGrid[idx] = baseH;
        this.rutOffsetGrid[idx] = Math.max(-0.30, Math.min(0.18, rutOff));
        this.rutWearGrid[idx] = Math.max(0, Math.min(1, rutWear));
        this.softnessGrid[idx] = Math.max(0.01, Math.min(0.94, softness));
        this.snowGrid[idx] = snowW;
        this.mudGrid[idx] = mudW;
        this.waterGrid[idx] = Math.max(0, Math.min(1, water));

        this.writeTexelState(idx);

        const p4 = idx * 4;
        this.roadHalfData[p4] = THREE.DataUtils.toHalfFloat(baseH);
        this.roadHalfData[p4 + 1] = THREE.DataUtils.toHalfFloat(Math.max(-45, Math.min(45, signedAcross)));
        this.roadHalfData[p4 + 2] = THREE.DataUtils.toHalfFloat(sp.halfWidth);
        this.roadHalfData[p4 + 3] = THREE.DataUtils.toHalfFloat(dist);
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
    this.shaderUniforms.uBrakePower.value = isBraking ? 1.0 : 0.45;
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
    const stampRadius = tireHalfWidth * 2.5;
    const radCells = Math.ceil(stampRadius / cellSize) + 1;

    const cx = Math.floor(((wx + this.halfExtent) / this.worldSpan) * res);
    const cz = Math.floor(((wz + this.halfExtent) / this.worldSpan) * res);
    if (cx < 2 || cx >= res - 2 || cz < 2 || cz >= res - 2) return;

    const carveRate = Math.min(1, dt * (7.2 + slipRatio * 8.0));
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
          const carry = Math.max(carriedMud * 0.90, carriedSnow * 0.85);
          if (carry > 0.04 && dist <= tireHalfWidth * 1.30) {
            const nextWear = Math.min(0.88, this.rutWearGrid[idx] + carry * dt * 5.8);
            if (nextWear > this.rutWearGrid[idx] + 0.002) {
              this.rutWearGrid[idx] = nextWear;
              this.writeTexelState(idx);
              this.texDirty = true;
            }
          }
          continue;
        }

        const effectiveSink = Math.max(targetSink, soft * 0.055);

        if (dist <= tireHalfWidth * 1.28) {
          const profile = Math.cos((dist / (tireHalfWidth * 1.28)) * Math.PI * 0.5);
          const desiredOffset = -Math.min(0.24, effectiveSink * (0.90 + slipRatio * 0.25)) * profile;
          if (desiredOffset < this.rutOffsetGrid[idx]) {
            this.rutOffsetGrid[idx] += (desiredOffset - this.rutOffsetGrid[idx]) * carveRate;
            anyModified = true;
          }
          const wearTarget = Math.min(1.0, (0.58 + slipRatio * 0.42) * profile);
          if (wearTarget > this.rutWearGrid[idx]) {
            this.rutWearGrid[idx] += (wearTarget - this.rutWearGrid[idx]) * Math.min(1, carveRate * 1.45);
            anyModified = true;
          }
        } else {
          const bermCenter = tireHalfWidth * 1.78;
          const bermHalfSpan = tireHalfWidth * 0.80;
          const bDist = Math.abs(dist - bermCenter) / bermHalfSpan;
          if (bDist < 1.0 && this.rutOffsetGrid[idx] > -0.02) {
            const bermBell = 0.5 * (1.0 + Math.cos(bDist * Math.PI));
            const desiredBerm = Math.min(0.11, targetSink * 0.42 * soft) * bermBell;
            if (desiredBerm > this.rutOffsetGrid[idx]) {
              this.rutOffsetGrid[idx] += (desiredBerm - this.rutOffsetGrid[idx]) * carveRate * 0.6;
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

  private createDioramaStreetMaterial(): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.02,
      envMapIntensity: 0.22,
    });

    const stateTex = this.stateTex;
    const roadTex = this.roadTex;
    const worldSpan = this.worldSpan;
    const halfExt = this.halfExtent;
    const texelStep = 1.0 / this.texRes;
    const u = this.shaderUniforms;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainState = { value: stateTex };
      shader.uniforms.uRoadGeoTex = { value: roadTex };
      shader.uniforms.uWorldSpan = { value: worldSpan };
      shader.uniforms.uHalfExtent = { value: halfExt };
      shader.uniforms.uTexelStep = { value: texelStep };
      shader.uniforms.uCarPos = u.uCarPos;
      shader.uniforms.uCarFwd = u.uCarFwd;
      shader.uniforms.uCarRight = u.uCarRight;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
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
          uniform vec3 uCarPos;
          uniform vec2 uCarFwd;
          uniform vec2 uCarRight;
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

          // Органічні живописні мазки під кутом (без квадратної сітки floor()!) для природних пластів снігової каші!
          float hfBlockyBrush(vec2 p) {
            mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
            vec2 q1 = rot * p;
            vec2 q2 = rot * (q1 * 2.15 + vec2(3.7, -1.9));
            return hfNoise(q1) * 0.62 + hfNoise(q2) * 0.38;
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
          vec4 rd = texture2D(uRoadGeoTex, tUv);

          float rutOff = st.r;
          float rutWear = clamp(st.g, 0.0, 1.0);
          float snowW = clamp(st.b, 0.0, 1.0);
          float mudW = clamp(st.a, 0.0, 1.0);
          float asphW = clamp(1.0 - snowW - mudW, 0.0, 1.0);

          float signedAcross = rd.g;
          float absAcross = abs(signedAcross);
          float roadHalfW = max(2.2, rd.b);

          // М'які поздовжні мазки вологого асфальту + крупні гранчасті пласти снігової каші (як у The Last Feather!)
          float nLong = hfNoise(vec2(vWorldPos.x * 3.8, vWorldPos.z * 0.42));
          float nBrush = hfBlockyBrush(vec2(vWorldPos.x * 2.15, vWorldPos.z * 1.65));
          float nMacro = hfNoise(vWorldPos.xz * 0.28) * 0.65 + hfNoise(vWorldPos.xz * 0.85) * 0.35;

          // 1. ГЛИБОКИЙ ВОЛОГИЙ ЗИМОВИЙ АСФАЛЬТ (#2d4342 -> #476561) із темною водостічною канавкою вздовж лівого бордюру!
          float tireBand = exp(-pow((absAcross - 1.35) / 0.60, 2.0)) + exp(-pow((absAcross - 0.15) / 0.40, 2.0)) * 0.30;
          float longStreak = hfNoise(vec2(vWorldPos.x * 7.2, vWorldPos.z * 0.24));
          vec3 wetAsphDark = vec3(0.029, 0.062, 0.060);
          vec3 wetAsphSheen = vec3(0.072, 0.138, 0.132);
          vec3 asphaltCol = mix(wetAsphDark, wetAsphSheen, clamp(tireBand * (0.42 + 0.58 * longStreak) + nMacro * 0.22, 0.0, 1.0));

          // Темна мокра смуга біля лівого бетонного бордюру (1:1 як уздовж лівого тротуару на референсі!)
          float leftGutter = exp(-pow((signedAcross + (roadHalfW - 0.15)) / 0.24, 2.0));
          asphaltCol = mix(asphaltCol, vec3(0.016, 0.036, 0.036), leftGutter * 0.72);

          // Крупні мальовничі плями розкатаної снігової каші біля носа фургона FERTALE та від коліс гравця!
          vec2 vanTrackRel = (vWorldPos.xz - vec2(1.15, -0.35)) * vec2(0.85, 0.65);
          float staticSlushPatch = smoothstep(1.35, 0.35, length(vanTrackRel)) * smoothstep(0.46, 0.54, nBrush);
          float slushStreak = max(staticSlushPatch, smoothstep(0.36, 0.46, rutWear + (nBrush - 0.5) * 0.34) * smoothstep(0.05, 0.35, rutWear));
          asphaltCol = mix(asphaltCol, vec3(0.145, 0.245, 0.228), slushStreak * 0.76);

          // 2. М'ЯКО-ГРАФІЧНА КРОМКА СНІГОВОЇ КАШІ: зліва чітка вздовж бетонного бордюру, справа — органічні пласти каші без піксельної драбинки!
          float asymShift = signedAcross > 0.0 ? 0.28 : -0.42;
          float edgeBand = absAcross - (roadHalfW - asymShift);
          float brushJitter = (nBrush - 0.5) * (signedAcross > 0.0 ? 0.92 : 0.24) + (nLong - 0.5) * 0.22;
          float slushMaskOuter = smoothstep(-0.04, 0.04, edgeBand + brushJitter);
          float slushMaskMid = smoothstep(-0.36, -0.26, edgeBand + brushJitter * 1.15);
          float darkWetLip = (1.0 - slushMaskOuter) * slushMaskMid;

          // 3. ЖИВИЙ М'ЯТНО-ШАВЛІЄВИЙ СНІГ ІЗ М'ЯКИМИ МАЗКАМИ НАМЕТІВ (не плаский однотонний пластик!)
          vec3 snowShadeA = vec3(0.335, 0.530, 0.445);
          vec3 snowShadeB = vec3(0.395, 0.600, 0.502);
          vec3 cleanSnow = mix(snowShadeA, snowShadeB, nMacro);
          float sidewalkCrust = smoothstep(0.63, 0.70, nBrush) * smoothstep(roadHalfW - 0.1, roadHalfW + 1.8, absAcross) * (1.0 - smoothstep(roadHalfW + 1.8, roadHalfW + 4.2, absAcross));
          cleanSnow = mix(cleanSnow, vec3(0.255, 0.415, 0.372), sidewalkCrust * 0.38);

          float slabJoint = (1.0 - smoothstep(0.014, 0.038, abs(fract(vWorldPos.z * 0.42) - 0.5)))
                          * smoothstep(roadHalfW + 0.45, roadHalfW + 1.1, absAcross);
          cleanSnow = mix(cleanSnow, vec3(0.25, 0.41, 0.36), slabJoint * 0.18);

          // Маленькі темні овальні сліди ніг у снігу біля пожежного гідранта та чавунного стовпчика справа!
          vec2 hydRel = vWorldPos.xz - vec2(3.85, 5.25);
          if (length(hydRel) < 1.75) {
            float fp1 = 1.0 - smoothstep(0.08, 0.12, length((hydRel - vec2(0.05, 0.35)) * vec2(1.5, 0.9)));
            float fp2 = 1.0 - smoothstep(0.08, 0.12, length((hydRel - vec2(-0.22, 0.68)) * vec2(1.5, 0.9)));
            float fp3 = 1.0 - smoothstep(0.07, 0.11, length((hydRel - vec2(0.18, 0.88)) * vec2(1.4, 1.0)));
            float fp4 = 1.0 - smoothstep(0.07, 0.11, length((hydRel - vec2(-0.38, 0.12)) * vec2(1.3, 1.1)));
            float footprints = clamp(fp1 + fp2 + fp3 + fp4, 0.0, 1.0);
            cleanSnow = mix(cleanSnow, vec3(0.10, 0.19, 0.18), footprints * 0.82);
          }

          // Контрастна графічна колія у глибокому снігу (темна сльота на дні + біло-м'ятний буртик видавленого снігу!)
          float crispSnowRut = smoothstep(0.16, 0.42, rutWear + (nBrush - 0.5) * 0.24);
          float snowBermRidge = smoothstep(0.012, 0.055, rutOff);
          vec3 snowWithBerm = mix(cleanSnow, vec3(0.48, 0.69, 0.59), snowBermRidge * 0.75);
          vec3 snowFinal = mix(snowWithBerm, vec3(0.055, 0.115, 0.112), crispSnowRut * 0.92);

          // Застосовуємо трафаретну кромку каші вздовж бордюру
          vec3 roadToSnow = mix(asphaltCol, vec3(0.020, 0.045, 0.044), darkWetLip * 0.86);
          roadToSnow = mix(roadToSnow, vec3(0.19, 0.33, 0.29), (1.0 - slushMaskOuter) * step(-0.14, edgeBand + brushJitter * 0.85) * 0.82);
          vec3 winterStreetCol = mix(roadToSnow, snowFinal, clamp(snowW * 0.45 + slushMaskOuter * 0.65, 0.0, 1.0));
          if (snowW > 0.85) {
            winterStreetCol = snowFinal;
          }

          // 4. ІЛЮСТРАТИВНЕ ЗИМОВЕ ДЕПО З ТАЛИМ БОЛОТОМ (сніжні узбіччя -> трафаретний край торф'яної грязюки -> дзеркальні сланцеві калюжі!)
          float depotSnowEdge = step(roadHalfW - 0.35, absAcross + (nBrush - 0.5) * 0.85);
          vec3 matteMudDry = vec3(0.072, 0.064, 0.052);
          vec3 matteMudWet = vec3(0.028, 0.026, 0.022);
          vec3 mattePuddle = vec3(0.062, 0.118, 0.116);
          float mudCut = smoothstep(0.15, 0.40, rutWear + (nBrush - 0.5) * 0.25);
          float puddleStep = step(0.065, -rutOff + (nMacro - 0.5) * 0.05) * mudCut;
          vec3 mudCore = mix(matteMudDry, matteMudWet, mudCut);
          mudCore = mix(mudCore, mattePuddle, puddleStep * 0.88);
          vec3 mudFinal = mix(mudCore, cleanSnow, depotSnowEdge * 0.92);

          diffuseColor.rgb = mix(winterStreetCol, mudFinal, mudW);
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float wetRoadRough = mix(0.62, 0.42, smoothstep(0.2, 0.8, 1.0 - snowW));
          float snowRough = 0.88;
          roughnessFactor = mix(wetRoadRough, snowRough, snowW);
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float hL = texture2D(uRoadGeoTex, tUv - vec2(uTexelStep, 0.0)).r + texture2D(uTerrainState, tUv - vec2(uTexelStep, 0.0)).r;
          float hR = texture2D(uRoadGeoTex, tUv + vec2(uTexelStep, 0.0)).r + texture2D(uTerrainState, tUv + vec2(uTexelStep, 0.0)).r;
          float hD = texture2D(uRoadGeoTex, tUv - vec2(0.0, uTexelStep)).r + texture2D(uTerrainState, tUv - vec2(0.0, uTexelStep)).r;
          float hU = texture2D(uRoadGeoTex, tUv + vec2(0.0, uTexelStep)).r + texture2D(uTerrainState, tUv + vec2(0.0, uTexelStep)).r;

          float cellSpan = uWorldSpan * uTexelStep * 2.0;
          float dhdx = clamp((hR - hL) / cellSpan, -1.1, 1.1);
          float dhdz = clamp((hU - hD) / cellSpan, -1.1, 1.1);

          vec3 hfWorldNormal = normalize(vec3(-dhdx, 1.0, -dhdz));
          normal = normalize((viewMatrix * vec4(hfWorldNormal, 0.0)).xyz);
          `
        )
        .replace(
          '#include <dithering_fragment>',
          `
          // Делікатні поодинокі теплі бурштинові іскри від габаритів лише спереду/збоку седана у мокрій плівці асфальту (1:1 фото!)
          if (snowW < 0.25 && mudW < 0.25) {
            vec2 relC = vWorldPos.xz - uCarPos.xz;
            float alongFwd = dot(relC, uCarFwd);
            float dCar = length(relC);
            if (alongFwd > 0.8 && dCar > 2.0 && dCar < 4.8) {
              float speck = step(0.935, hfNoise(vWorldPos.xz * 5.2)) * exp(-max(0.0, dCar - 2.3) * 0.85);
              gl_FragColor.rgb += vec3(0.36, 0.14, 0.03) * speck;
            }
          }
          #include <dithering_fragment>
          `
        );
    };

    mat.customProgramCacheKey = () => 'diorama-winter-street-v1';
    return mat;
  }
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function computeBlockZoneWeights(wx: number, wz: number): { snow: number; mud: number; asphalt: number } {
  // Північний провулок (wz < -38) — суцільний глибокий сніг; Східна вулиця (wx > 50, |wz| < 38) — тале болото депо; Західна і Південна — прочищений мокрий асфальт!
  const northSnow = smoothstep(-35.0, -42.0, wz);
  const eastMud = smoothstep(46.0, 56.0, wx) * (1.0 - northSnow) * (1.0 - smoothstep(35.0, 42.0, wz));
  const asphalt = Math.max(0, 1.0 - northSnow - eastMud);
  const sum = northSnow + eastMud + asphalt || 1;
  return {
    snow: northSnow / sum,
    mud: eastMud / sum,
    asphalt: asphalt / sum,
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
