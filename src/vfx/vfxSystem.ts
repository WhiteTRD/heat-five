import * as THREE from 'three';
import { CollisionEvent, VehiclePhysics } from '../physics/vehiclePhysics';
import { WeatherPreset } from '../world/weatherPresets';

interface PlumeParticle {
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

interface PrecipFlake {
  x: number;
  y: number;
  z: number;
  driftPhase: number;
}

/**
 * Фізично правдоподібна система частинок для снігу, болотної грязюки та холодної лісової ночі:
 * - Важкі 3D-грудки мокрої багнюки (clods) летять по балістичній параболі назад з-під буксуючих коліс!
 * - Пухкий сніговий пил підіймається з-під шин і підсвічується реальними фарами та рубіновими стопами авто!
 * - На чистому асфальті на швидкості з коліс відлітають налиплі шматки бруду й снігу!
 * - На морозі з вихлопної труби клубочиться тепла пара конденсату.
 */
export class VfxSystem {
  public group = new THREE.Group();

  // М'який сніговий пил / водяний туман / пара з вихлопу (реагує на світло фар та стопів!)
  private readonly maxPlumes = 460;
  private plumeMesh: THREE.InstancedMesh;
  private plumes: PlumeParticle[] = [];
  private plumeCursor = 0;

  // Важкі 3D-грудки болотної глини та кристали льоду з балістичною гравітацією!
  private readonly maxClods = 380;
  private clodMesh: THREE.InstancedMesh;
  private clods: PlumeParticle[] = [];
  private clodCursor = 0;

  // Іскри зіткнення
  private readonly maxSparks = 140;
  private sparkMesh: THREE.InstancedMesh;
  private sparks: PlumeParticle[] = [];
  private sparkCursor = 0;

  // Нічні сніжинки в променях фар
  private readonly precipCount = 180;
  private precipMesh: THREE.InstancedMesh;
  private precipMat: THREE.MeshBasicMaterial;
  private flakes: PrecipFlake[] = [];

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private emitTimer = 0;
  private exhaustTimer = 0;

  constructor() {
    // MeshLambertMaterial для снігового пилу та бризок: автоматично ловить червоне світло стопів позаду та галоген фар спереду!
    const plumeGeo = new THREE.DodecahedronGeometry(0.24, 0);
    const plumeMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this.plumeMesh = new THREE.InstancedMesh(plumeGeo, plumeMat, this.maxPlumes);
    this.plumeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.plumeMesh.frustumCulled = false;

    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxPlumes; i++) {
      this.plumes.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 1.5,
        age: 0,
        maxAge: 1,
        startScale: 0.3,
        endScale: 1.4,
      });
      this.plumeMesh.setMatrixAt(i, this.dummy.matrix);
      this.plumeMesh.setColorAt(i, new THREE.Color(0xdce8f8));
    }
    this.group.add(this.plumeMesh);

    // Дрібні реалістичні грудочки грязюки та щільного снігу з-під самого протектора (3.2 см, НЕ валуни!)
    const clodGeo = new THREE.DodecahedronGeometry(0.032, 0);
    const clodMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
    });
    this.clodMesh = new THREE.InstancedMesh(clodGeo, clodMat, this.maxClods);
    this.clodMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.clodMesh.frustumCulled = false;
    for (let i = 0; i < this.maxClods; i++) {
      this.clods.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 15.5,
        age: 0,
        maxAge: 0.7,
        startScale: 1.0,
        endScale: 0.35,
      });
      this.clodMesh.setMatrixAt(i, this.dummy.matrix);
      this.clodMesh.setColorAt(i, new THREE.Color(0x2b1e14));
    }
    this.group.add(this.clodMesh);

    const sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.42);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffb84d,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 14.0,
        age: 0,
        maxAge: 0.35,
        startScale: 1,
        endScale: 0.1,
      });
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.group.add(this.sparkMesh);

    const flakeGeo = new THREE.PlaneGeometry(0.09, 0.09);
    flakeGeo.rotateX(-Math.PI * 0.35);
    this.precipMat = new THREE.MeshBasicMaterial({
      color: 0xc8dcf5,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.precipMesh = new THREE.InstancedMesh(flakeGeo, this.precipMat, this.precipCount);
    this.precipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.precipMesh.frustumCulled = false;
    for (let i = 0; i < this.precipCount; i++) {
      this.flakes.push({
        x: (Math.random() - 0.5) * 48,
        y: Math.random() * 14,
        z: (Math.random() - 0.5) * 48,
        driftPhase: Math.random() * Math.PI * 2,
      });
    }
    this.group.add(this.precipMesh);
  }

  clearSkidOrigin(): void {}

  private spawnPlume(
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
    gravity = 1.2
  ): void {
    const p = this.plumes[this.plumeCursor];
    this.plumeCursor = (this.plumeCursor + 1) % this.maxPlumes;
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
    this.plumeMesh.setColorAt(this.plumeCursor === 0 ? this.maxPlumes - 1 : this.plumeCursor - 1, this.tmpColor);
  }

  private spawnClod(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    scale: number,
    maxAge = 0.68
  ): void {
    const idx = this.clodCursor;
    const c = this.clods[idx];
    this.clodCursor = (this.clodCursor + 1) % this.maxClods;
    c.alive = true;
    c.x = x;
    c.y = y;
    c.z = z;
    c.vx = vx;
    c.vy = vy;
    c.vz = vz;
    c.gravity = 16.5;
    c.age = 0;
    c.maxAge = maxAge;
    c.startScale = scale;
    c.endScale = scale * 0.45;
    this.tmpColor.setHex(colorHex);
    this.clodMesh.setColorAt(idx, this.tmpColor);
  }

  emitCollisionSparks(events: CollisionEvent[]): void {
    for (const ev of events) {
      const count = ev.isScrape ? 3 : Math.min(14, Math.floor(ev.impactSpeed * 1.3));
      for (let k = 0; k < count; k++) {
        const s = this.sparks[this.sparkCursor];
        this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
        const spread = (Math.random() - 0.5) * 2.2;
        const spd = 4 + Math.random() * (5 + ev.impactSpeed * 0.7);
        const dx = ev.nx * Math.cos(spread) - ev.nz * Math.sin(spread);
        const dz = ev.nx * Math.sin(spread) + ev.nz * Math.cos(spread);
        s.alive = true;
        s.x = ev.wx;
        s.y = ev.wx * 0 + 0.45;
        s.z = ev.wz;
        s.vx = dx * spd;
        s.vy = 2.0 + Math.random() * 4.5;
        s.vz = dz * spd;
        s.age = 0;
        s.maxAge = 0.25 + Math.random() * 0.2;
        s.startScale = 0.9;
        s.endScale = 0.08;
      }
    }
  }

  update(
    dt: number,
    car: VehiclePhysics,
    weather: WeatherPreset,
    tailL?: THREE.Vector3,
    tailR?: THREE.Vector3,
    _neonHex = 0x000000
  ): void {
    const sinY = Math.sin(car.yaw);
    const cosY = Math.cos(car.yaw);
    // Вектор НАЗАД від автомобіля (+sin(yaw), +cos(yaw)), куди колеса викидають струмені багнюки та снігу!
    const backX = sinY;
    const backZ = cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    this.emitTimer += dt;
    if (this.emitTimer >= 0.022 && !car.isAirborne) {
      this.emitTimer = 0;

      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        const wheelSpeed = Math.abs(w.wheelAngularVel) * 0.29;
        const spinIntensity = Math.max(w.slipRatio, wheelSpeed / 18.0);

        // 1. БУКСОВКА В РОЗТАЛОМУ БОЛОТІ: вузький струмінь дрібних грудок мокрої глини строго з-під задньої кромки шини!
        if (w.surface === 'swamp_mud' && wheelSpeed > 1.8) {
          const clodCount = w.slipRatio > 0.7 ? 2 : 1;
          const throwSpeed = Math.min(9.5, 2.2 + wheelSpeed * 0.38 + w.slipRatio * 2.8);
          const signDir = w.wheelAngularVel >= 0 ? 1 : -1;

          for (let c = 0; c < clodCount; c++) {
            const spreadLat = (Math.random() - 0.5) * 0.65;
            const mudHex = Math.random() > 0.4 ? 0x593d26 : 0x452f1d;
            this.spawnClod(
              w.wx + backX * 0.24 * signDir + (Math.random() - 0.5) * 0.08,
              w.worldY + 0.12,
              w.wz + backZ * 0.24 * signDir + (Math.random() - 0.5) * 0.08,
              backX * throwSpeed * signDir + rightX * spreadLat + car.vx * 0.45,
              1.1 + Math.random() * (1.3 + w.slipRatio * 1.2),
              backZ * throwSpeed * signDir + rightZ * spreadLat + car.vz * 0.45,
              mudHex,
              0.7 + Math.random() * 0.65,
              0.42 + Math.random() * 0.20
            );
          }

          if (w.puddleDepth > 0.2 || w.slipRatio > 0.4) {
            this.spawnPlume(
              w.wx + backX * 0.28,
              w.worldY + 0.18,
              w.wz + backZ * 0.28,
              backX * (2.5 + wheelSpeed * 0.25) + (Math.random() - 0.5) * 1.4,
              1.1 + Math.random() * 1.4,
              backZ * (2.5 + wheelSpeed * 0.25) + (Math.random() - 0.5) * 1.4,
              0x4d3a28,
              0.28,
              1.05 + spinIntensity * 0.45,
              0.44,
              4.2
            );
          }
        }
        // 2. ЇЗДА ТА ДРИФТ У ЛІСОВОМУ СНІГУ: пухкі шлейфи снігового пилу + грудочки снігу в червоному світлі стопів!
        else if (w.surface === 'snow_verge' && wheelSpeed > 1.6) {
          const signDir = w.wheelAngularVel >= 0 ? 1 : -1;
          this.spawnPlume(
            w.wx + backX * 0.25 * signDir,
            w.worldY + 0.16,
            w.wz + backZ * 0.25 * signDir,
            backX * (2.0 + wheelSpeed * 0.28) * signDir + (Math.random() - 0.5) * 1.5,
            0.85 + Math.random() * (1.1 + w.slipRatio * 1.1),
            backZ * (2.0 + wheelSpeed * 0.28) * signDir + (Math.random() - 0.5) * 1.5,
            0xe4eefb,
            0.30,
            1.25 + spinIntensity * 0.75,
            0.58 + Math.random() * 0.25,
            1.4
          );

          if (w.slipRatio > 0.35 || wheelSpeed > 7.0) {
            const throwSpd = Math.min(11.5, 2.4 + wheelSpeed * 0.42);
            this.spawnClod(
              w.wx + backX * 0.2 * signDir,
              w.worldY + 0.15,
              w.wz + backZ * 0.2 * signDir,
              backX * throwSpd * signDir + (Math.random() - 0.5) * 1.8 + car.vx * 0.3,
              1.6 + Math.random() * 2.2,
              backZ * throwSpd * signDir + (Math.random() - 0.5) * 1.8 + car.vz * 0.3,
              0xd8e6f7,
              0.65 + Math.random() * 0.6,
              0.52
            );
          }
        }
        // 3. НА ЧИСТОМУ АСФАЛЬТІ: злітання налиплих шматків грязюки/снігу на швидкості + дим з-під сліків у дрифті!
        else {
          if (w.shedRate > 0.12 && wheelSpeed > 5.0) {
            const shedHex = w.mudCoat >= w.snowCoat ? 0x332316 : 0xd6e4f5;
            this.spawnClod(
              w.wx,
              w.worldY + 0.22,
              w.wz,
              backX * (3.2 + Math.random() * 2.5) + (Math.random() - 0.5) * 2.2 + car.vx * 0.5,
              1.5 + Math.random() * 2.4,
              backZ * (3.2 + Math.random() * 2.5) + (Math.random() - 0.5) * 2.2 + car.vz * 0.5,
              shedHex,
              0.65 + Math.random() * 0.45,
              0.50
            );
          }
          if (w.slipRatio > 0.48 && car.speedKmh > 24) {
            this.spawnPlume(
              w.wx + backX * 0.2,
              w.worldY + 0.14,
              w.wz + backZ * 0.2,
              (Math.random() - 0.5) * 1.2,
              0.6 + Math.random() * 0.8,
              (Math.random() - 0.5) * 1.2,
              0x9aa8bd,
              0.28,
              1.45,
              0.62,
              -0.4
            );
          }
        }
      }
    }

    // 4. ТЕПЛА МОРОЗНА ПАРА КОНДЕНСАТУ З ВИХЛОПНОЇ ТРУБИ (гарно світиться у червоному ореолі стопів на холостому й перегазовці!)
    this.exhaustTimer += dt;
    if (this.exhaustTimer >= 0.065 && tailR && car.speedKmh < 65) {
      this.exhaustTimer = 0;
      const revIntensity = Math.min(1, (car.rpm - 800) / 5500);
      this.spawnPlume(
        tailR.x + backX * 0.22,
        tailR.y - 0.22,
        tailR.z + backZ * 0.22,
        backX * (1.2 + revIntensity * 2.4) + (Math.random() - 0.5) * 0.45 + car.vx * 0.35,
        0.35 + Math.random() * 0.4,
        backZ * (1.2 + revIntensity * 2.4) + (Math.random() - 0.5) * 0.45 + car.vz * 0.35,
        0xcbd9ed,
        0.16,
        0.72 + revIntensity * 0.35,
        0.65,
        -0.55
      );
      if ((car.spec.id === 'charger' || car.spec.id === 'r34') && tailL) {
        this.spawnPlume(
          tailL.x + backX * 0.22,
          tailL.y - 0.22,
          tailL.z + backZ * 0.22,
          backX * (1.2 + revIntensity * 2.4) + (Math.random() - 0.5) * 0.45 + car.vx * 0.35,
          0.35 + Math.random() * 0.4,
          backZ * (1.2 + revIntensity * 2.4) + (Math.random() - 0.5) * 0.45 + car.vz * 0.35,
          0xcbd9ed,
          0.16,
          0.72 + revIntensity * 0.35,
          0.65,
          -0.55
        );
      }
    }

    // Оновлюємо м'які шлейфи снігу/пари
    let plumesDirty = false;
    for (let i = 0; i < this.maxPlumes; i++) {
      const p = this.plumes[i];
      if (!p.alive) continue;
      plumesDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.plumeMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1.0 - dt * 2.2;
      p.vz *= 1.0 - dt * 2.2;

      const t = p.age / p.maxAge;
      const sc = (p.startScale + (p.endScale - p.startScale) * t) * Math.sin((1 - t * 0.85) * Math.PI * 0.5);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(t * 1.4, t * 2.1, 0);
      this.dummy.scale.setScalar(Math.max(0.01, sc));
      this.dummy.updateMatrix();
      this.plumeMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (plumesDirty) {
      this.plumeMesh.instanceMatrix.needsUpdate = true;
      if (this.plumeMesh.instanceColor) this.plumeMesh.instanceColor.needsUpdate = true;
    }

    // Оновлюємо балістичні 3D-грудки багнюки та снігу
    let clodsDirty = false;
    for (let i = 0; i < this.maxClods; i++) {
      const c = this.clods[i];
      if (!c.alive) continue;
      clodsDirty = true;
      c.age += dt;
      if (c.age >= c.maxAge) {
        c.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.clodMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      c.vy -= c.gravity * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;

      const t = c.age / c.maxAge;
      const sc = c.startScale + (c.endScale - c.startScale) * t;
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(c.age * 9.0, c.age * 7.0, 0);
      this.dummy.scale.setScalar(Math.max(0.01, sc));
      this.dummy.updateMatrix();
      this.clodMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (clodsDirty) {
      this.clodMesh.instanceMatrix.needsUpdate = true;
      if (this.clodMesh.instanceColor) this.clodMesh.instanceColor.needsUpdate = true;
    }

    // Оновлюємо іскри
    let sparksDirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparks[i];
      if (!s.alive) continue;
      sparksDirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      s.vy -= s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      const fade = 1.0 - s.age / s.maxAge;
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.lookAt(s.x + s.vx, s.y + s.vy, s.z + s.vz);
      this.dummy.scale.set(fade, fade, fade);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (sparksDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;

    // Легкий нічний снігопад у повітрі
    if (weather.precipitation === 'none') {
      this.precipMesh.visible = false;
    } else {
      this.precipMesh.visible = true;
      const fallSpeed = weather.precipitation === 'rain' ? 18.0 : 2.3;
      for (let i = 0; i < this.precipCount; i++) {
        const fl = this.flakes[i];
        fl.y -= fallSpeed * dt;
        fl.driftPhase += dt * 1.8;
        fl.x += Math.sin(fl.driftPhase) * 0.55 * dt;
        if (fl.y < 0.1) {
          fl.y = 12.5 + Math.random() * 3.5;
          fl.x = car.x + (Math.random() - 0.5) * 44;
          fl.z = car.z + (Math.random() - 0.5) * 44;
        }
        if (Math.abs(fl.x - car.x) > 25) fl.x = car.x - Math.sign(fl.x - car.x) * 24;
        if (Math.abs(fl.z - car.z) > 25) fl.z = car.z - Math.sign(fl.z - car.z) * 24;

        this.dummy.position.set(fl.x, car.y + fl.y, fl.z);
        this.dummy.rotation.set(0, fl.driftPhase * 0.5, 0);
        this.dummy.scale.set(1, weather.precipitation === 'rain' ? 4.5 : 1, 1);
        this.dummy.updateMatrix();
        this.precipMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.precipMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
