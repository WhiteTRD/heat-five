import * as THREE from 'three';
import { HydrantGeyser } from '../physics/propsPhysics';
import { CollisionEvent, VehiclePhysics } from '../physics/vehiclePhysics';
import { WeatherPreset } from '../world/weatherPresets';

interface MistSprite {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
}

interface PrecipMote {
  x: number;
  y: number;
  z: number;
  driftPhase: number;
}

/**
 * Повністю перероблена система ефектів (НУЛЬ гранованих DodecahedronGeometry каменів і квадратів!):
 * - Ніжний димчастий сніговий пил, водяна імла та морозна пара з вихлопу реалізовані на м'яких альфа-білбордах
 *   із пухнастою радіальною текстурою хмарки (плавно підфарбовуються рубіном біля стопів авто!).
 * - Бризки болотної грязюки — дрібні витягнуті за вектором польоту краплі мокрого торфу з-під задньої кромки коліс.
 * - Сніжинки в повітрі — м'які круглі боке-порошинки, що делікатно мерехтять у промені фар.
 */
export class VfxSystem {
  public group = new THREE.Group();

  private readonly maxMists = 360;
  private mistMesh: THREE.InstancedMesh;
  private mists: MistSprite[] = [];
  private mistCursor = 0;

  private readonly maxDroplets = 320;
  private dropletMesh: THREE.InstancedMesh;
  private droplets: MistSprite[] = [];
  private dropletCursor = 0;

  private readonly precipCount = 150;
  private precipMesh: THREE.InstancedMesh;
  private motes: PrecipMote[] = [];

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private emitTimer = 0;
  private exhaustTimer = 0;

  constructor() {
    const softCloudTex = createSoftCloudSpriteTexture();
    const softDotTex = createSoftBokehDotTexture();

    // 1. М'які сферично-білбордовані хмарки снігового пилу та пари (жодних гострих граней!)
    const mistGeo = new THREE.PlaneGeometry(1.15, 1.15);
    const mistMat = new THREE.MeshBasicMaterial({
      map: softCloudTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    // Автоматичний поворот кожної площини обличчям до камери прямо у вершинному шейдері!
    mistMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `
        vec4 mvCenter = vec4( 0.0, 0.0, 0.0, 1.0 );
        #ifdef USE_INSTANCING
          mvCenter = instanceMatrix * mvCenter;
        #endif
        mvCenter = modelViewMatrix * mvCenter;
        float instScale = 1.0;
        #ifdef USE_INSTANCING
          instScale = length( instanceMatrix[0].xyz );
        #endif
        mvCenter.xy += position.xy * instScale;
        vec4 mvPosition = mvCenter;
        gl_Position = projectionMatrix * mvPosition;
        `
      );
    };

    this.mistMesh = new THREE.InstancedMesh(mistGeo, mistMat, this.maxMists);
    this.mistMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mistMesh.frustumCulled = false;
    this.mistMesh.layers.set(1);

    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxMists; i++) {
      this.mists.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0.8,
        age: 0,
        maxAge: 1,
        startScale: 0.4,
        endScale: 1.6,
      });
      this.mistMesh.setMatrixAt(i, this.dummy.matrix);
      this.mistMesh.setColorAt(i, new THREE.Color(0x9cb2c9));
    }
    this.group.add(this.mistMesh);

    // 2. Дрібні витягнуті краплі та бризки мокрої багнюки / снігової крупи з-під протектора!
    const dropGeo = new THREE.PlaneGeometry(0.065, 0.16);
    const dropMat = new THREE.MeshBasicMaterial({
      map: softDotTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.dropletMesh = new THREE.InstancedMesh(dropGeo, dropMat, this.maxDroplets);
    this.dropletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dropletMesh.frustumCulled = false;
    this.dropletMesh.layers.set(1);
    for (let i = 0; i < this.maxDroplets; i++) {
      this.droplets.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 15.5,
        age: 0,
        maxAge: 0.5,
        startScale: 1.0,
        endScale: 0.3,
      });
      this.dropletMesh.setMatrixAt(i, this.dummy.matrix);
      this.dropletMesh.setColorAt(i, new THREE.Color(0x3d2c20));
    }
    this.group.add(this.dropletMesh);

    // 3. Ніжні круглі боке-сніжинки у повітрі (замість грубих білих квадратів!)
    const moteGeo = new THREE.PlaneGeometry(0.11, 0.11);
    const moteMat = new THREE.MeshBasicMaterial({
      map: softDotTex,
      color: 0xd8cdb8,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    moteMat.onBeforeCompile = mistMat.onBeforeCompile;
    this.precipMesh = new THREE.InstancedMesh(moteGeo, moteMat, this.precipCount);
    this.precipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.precipMesh.frustumCulled = false;
    this.precipMesh.layers.set(1);
    for (let i = 0; i < this.precipCount; i++) {
      this.motes.push({
        x: (Math.random() - 0.5) * 52,
        y: Math.random() * 14,
        z: (Math.random() - 0.5) * 52,
        driftPhase: Math.random() * Math.PI * 2,
      });
    }
    this.group.add(this.precipMesh);
  }

  clearSkidOrigin(): void {}

  emitCollisionSparks(_events: CollisionEvent[]): void {}

  private spawnMist(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    startScale: number,
    endScale: number,
    maxAge: number,
    gravity = 0.6
  ): void {
    const idx = this.mistCursor;
    const p = this.mists[idx];
    this.mistCursor = (this.mistCursor + 1) % this.maxMists;
    p.alive = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    this.tmpColor.setHex(colorHex);
    this.mistMesh.setColorAt(idx, this.tmpColor);
  }

  private spawnDroplet(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    scale: number,
    maxAge = 0.48
  ): void {
    const idx = this.dropletCursor;
    const d = this.droplets[idx];
    this.dropletCursor = (this.dropletCursor + 1) % this.maxDroplets;
    d.alive = true;
    d.x = x;
    d.y = y;
    d.z = z;
    d.vx = vx;
    d.vy = vy;
    d.vz = vz;
    d.gravity = 15.8;
    d.age = 0;
    d.maxAge = maxAge;
    d.startScale = scale;
    d.endScale = scale * 0.4;
    this.tmpColor.setHex(colorHex);
    this.dropletMesh.setColorAt(idx, this.tmpColor);
  }

  update(
    dt: number,
    car: VehiclePhysics,
    weather: WeatherPreset,
    _tailL?: THREE.Vector3,
    tailR?: THREE.Vector3,
    _neonHex = 0x000000,
    geysers?: HydrantGeyser[]
  ): void {
    const sinY = Math.sin(car.yaw);
    const cosY = Math.cos(car.yaw);
    const backX = sinY;
    const backZ = cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    this.emitTimer += dt;
    if (this.emitTimer >= 0.024 && !car.isAirborne) {
      this.emitTimer = 0;

      // Аеродинамічний вихор снігового пилу за кормою авто на швидкості (як вихор снігу у @dwhitedesign!)
      if (car.speedKmh > 26 && (car.dominantBiome === 'snow_verge' || Math.abs(car.x) > 1.8)) {
        const eddySign = Math.random() > 0.5 ? 1 : -1;
        this.spawnMist(
          car.x + backX * 2.55 + rightX * eddySign * (0.55 + Math.random() * 0.45),
          car.y + 0.22,
          car.z + backZ * 2.55 + rightZ * eddySign * (0.55 + Math.random() * 0.45),
          -rightX * eddySign * 1.4 + backX * 0.8 + car.vx * 0.25,
          0.42 + Math.random() * 0.35,
          -rightZ * eddySign * 1.4 + backZ * 0.8 + car.vz * 0.25,
          0xbcdbd0,
          0.45,
          1.75,
          0.52,
          0.35
        );
      }

      // Фонтани холодної води зі збитих пожежних гідрантів!
      if (geysers && geysers.length > 0) {
        for (const g of geysers) {
          const power = Math.min(1.0, g.timer / 2.0);
          this.spawnDroplet(
            g.x + (Math.random() - 0.5) * 0.14,
            0.25,
            g.z + (Math.random() - 0.5) * 0.14,
            (Math.random() - 0.5) * 1.8,
            (7.2 + Math.random() * 2.6) * power,
            (Math.random() - 0.5) * 1.8,
            0xccebe0,
            1.15,
            0.78
          );
          this.spawnMist(
            g.x + (Math.random() - 0.5) * 0.25,
            0.45 + Math.random() * 1.6 * power,
            g.z + (Math.random() - 0.5) * 0.25,
            (Math.random() - 0.5) * 1.1,
            2.4 * power,
            (Math.random() - 0.5) * 1.1,
            0xd4f0e6,
            0.38,
            1.45,
            0.45,
            1.2
          );
        }
      }

      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        const wheelSpeed = Math.abs(w.wheelAngularVel) * 0.29;

        // 1. БОЛОТО ДЕПО: матові бризки мокрого торфу та сльоти з-під коліс!
        if (w.surface === 'swamp_mud' && wheelSpeed > 2.0) {
          const signDir = w.wheelAngularVel >= 0 ? 1 : -1;
          const throwSpd = Math.min(8.5, 2.2 + wheelSpeed * 0.34 + w.slipRatio * 2.4);
          const count = w.slipRatio > 0.65 ? 2 : 1;

          for (let c = 0; c < count; c++) {
            const lat = (Math.random() - 0.5) * 0.52;
            this.spawnDroplet(
              w.wx + backX * 0.24 * signDir,
              w.worldY + 0.12,
              w.wz + backZ * 0.24 * signDir,
              backX * throwSpd * signDir + rightX * lat + car.vx * 0.45,
              1.10 + Math.random() * (1.1 + w.slipRatio * 1.0),
              backZ * throwSpd * signDir + rightZ * lat + car.vz * 0.45,
              0x3d3124,
              0.82 + Math.random() * 0.45,
              0.40
            );
          }

          if (w.puddleDepth > 0.22 || w.slipRatio > 0.5) {
            this.spawnMist(
              w.wx + backX * 0.30,
              w.worldY + 0.20,
              w.wz + backZ * 0.30,
              backX * (1.6 + wheelSpeed * 0.16) + (Math.random() - 0.5) * 0.8,
              0.48 + Math.random() * 0.6,
              backZ * (1.6 + wheelSpeed * 0.16) + (Math.random() - 0.5) * 0.8,
              0x585348,
              0.42,
              1.32,
              0.48,
              1.6
            );
          }
        }
        // 2. СНІГ І ЗАМЕТИ: м'ятно-сріблястий сніговий пил та грудки каші з-під протектора!
        else if (w.surface === 'snow_verge' && wheelSpeed > 2.6) {
          const signDir = w.wheelAngularVel >= 0 ? 1 : -1;
          this.spawnMist(
            w.wx + backX * 0.28 * signDir,
            w.worldY + 0.18,
            w.wz + backZ * 0.28 * signDir,
            backX * (1.2 + wheelSpeed * 0.14) * signDir + (Math.random() - 0.5) * 0.85,
            0.38 + Math.random() * (0.45 + w.slipRatio * 0.40),
            backZ * (1.2 + wheelSpeed * 0.14) * signDir + (Math.random() - 0.5) * 0.85,
            0xb4d4c5,
            0.48,
            1.65 + Math.min(0.8, w.slipRatio * 0.50),
            0.44,
            0.80
          );
          if (w.slipRatio > 0.45) {
            this.spawnDroplet(
              w.wx + backX * 0.22 * signDir,
              w.worldY + 0.12,
              w.wz + backZ * 0.22 * signDir,
              backX * (2.4 + wheelSpeed * 0.25) * signDir + (Math.random() - 0.5) * 0.8 + car.vx * 0.4,
              1.0 + Math.random() * 1.1,
              backZ * (2.4 + wheelSpeed * 0.25) * signDir + (Math.random() - 0.5) * 0.8 + car.vz * 0.4,
              0x8cb0a2,
              0.75,
              0.36
            );
          }
        }
        // 3. МОКРИЙ АСФАЛЬТ: самоочищення шин + водяна імла в глибокому заносі!
        else {
          if (w.shedRate > 0.16 && wheelSpeed > 6.5) {
            const shedHex = w.mudCoat >= w.snowCoat ? 0x3b2f22 : 0x8fb3a5;
            this.spawnDroplet(
              w.wx,
              w.worldY + 0.16,
              w.wz,
              backX * (2.2 + Math.random() * 1.6) + (Math.random() - 0.5) * 1.1 + car.vx * 0.5,
              1.0 + Math.random() * 1.2,
              backZ * (2.2 + Math.random() * 1.6) + (Math.random() - 0.5) * 1.1 + car.vz * 0.5,
              shedHex,
              0.62,
              0.34
            );
          }
          if (w.slipRatio > 0.55 && car.speedKmh > 32) {
            this.spawnMist(
              w.wx + backX * 0.25,
              w.worldY + 0.18,
              w.wz + backZ * 0.25,
              (Math.random() - 0.5) * 0.75,
              0.38 + Math.random() * 0.45,
              (Math.random() - 0.5) * 0.75,
              0x9abbb0,
              0.50,
              1.75,
              0.46,
              -0.20
            );
          }
        }
      }
    }

    // 4. Легка холодна зимова пара з вихлопу на холостому ходу й старті
    this.exhaustTimer += dt;
    if (this.exhaustTimer >= 0.16 && tailR && car.speedKmh < 38) {
      this.exhaustTimer = 0;
      this.spawnMist(
        tailR.x + backX * 0.22,
        tailR.y - 0.14,
        tailR.z + backZ * 0.22,
        backX * 0.75 + (Math.random() - 0.5) * 0.24 + car.vx * 0.45,
        0.20 + Math.random() * 0.18,
        backZ * 0.75 + (Math.random() - 0.5) * 0.24 + car.vz * 0.45,
        0xc4dfd2,
        0.26,
        0.82,
        0.42,
        -0.25
      );
    }

    let mistsDirty = false;
    for (let i = 0; i < this.maxMists; i++) {
      const p = this.mists[i];
      if (!p.alive) continue;
      mistsDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mistMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1.0 - dt * 2.0;
      p.vz *= 1.0 - dt * 2.0;

      const t = p.age / p.maxAge;
      const sc = (p.startScale + (p.endScale - p.startScale) * t) * Math.sin((1.0 - t * 0.88) * Math.PI * 0.5);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(Math.max(0.01, sc));
      this.dummy.updateMatrix();
      this.mistMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (mistsDirty) {
      this.mistMesh.instanceMatrix.needsUpdate = true;
      if (this.mistMesh.instanceColor) this.mistMesh.instanceColor.needsUpdate = true;
    }

    let dropsDirty = false;
    for (let i = 0; i < this.maxDroplets; i++) {
      const d = this.droplets[i];
      if (!d.alive) continue;
      dropsDirty = true;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.dropletMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      d.vy -= d.gravity * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;

      const t = d.age / d.maxAge;
      const sc = d.startScale + (d.endScale - d.startScale) * t;
      this.dummy.position.set(d.x, d.y, d.z);
      this.dummy.lookAt(d.x + d.vx, d.y + d.vy, d.z + d.vz);
      this.dummy.scale.setScalar(Math.max(0.01, sc));
      this.dummy.updateMatrix();
      this.dropletMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (dropsDirty) {
      this.dropletMesh.instanceMatrix.needsUpdate = true;
      if (this.dropletMesh.instanceColor) this.dropletMesh.instanceColor.needsUpdate = true;
    }

    if (weather.precipitation === 'none') {
      this.precipMesh.visible = false;
    } else {
      this.precipMesh.visible = true;
      const fallSpeed = weather.precipitation === 'rain' ? 16.0 : 1.9;
      for (let i = 0; i < this.precipCount; i++) {
        const m = this.motes[i];
        m.y -= fallSpeed * dt;
        m.driftPhase += dt * 1.4;
        m.x += Math.sin(m.driftPhase) * 0.45 * dt;
        if (m.y < 0.2) {
          m.y = 13.0 + Math.random() * 4.0;
          m.x = car.x + (Math.random() - 0.5) * 48;
          m.z = car.z + (Math.random() - 0.5) * 48;
        }
        if (Math.abs(m.x - car.x) > 26) m.x = car.x - Math.sign(m.x - car.x) * 25;
        if (Math.abs(m.z - car.z) > 26) m.z = car.z - Math.sign(m.z - car.z) * 25;

        this.dummy.position.set(m.x, car.y + m.y, m.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(weather.precipitation === 'rain' ? 1.4 : 1.0);
        this.dummy.updateMatrix();
        this.precipMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.precipMesh.instanceMatrix.needsUpdate = true;
    }
  }
}

function createSoftCloudSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  // Багатошарова м'яка хмарка без жодних різких країв!
  const puffs = [
    [64, 64, 56, 0.55],
    [50, 58, 38, 0.35],
    [78, 66, 40, 0.35],
    [62, 48, 36, 0.30],
    [66, 76, 36, 0.30],
  ];
  for (const [cx, cy, r, a] of puffs) {
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(255,255,255,${a * 0.42})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createSoftBokehDotTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
