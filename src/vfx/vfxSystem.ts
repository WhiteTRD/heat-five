import * as THREE from 'three';
import { CollisionEvent, VehiclePhysics } from '../physics/vehiclePhysics';
import { WeatherPreset } from '../world/weatherPresets';

interface PuffParticle {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
}

interface PrecipDrop {
  x: number;
  y: number;
  z: number;
}

interface TailTrailSegment {
  alive: boolean;
  midX: number;
  midY: number;
  midZ: number;
  yaw: number;
  len: number;
  age: number;
  maxAge: number;
}

/**
 * Мальована система ефектів для всіх біомів (асфальт, калюжі, трава гольф-поля, піщані бункери, ґрунт лісу та болото!)
 */
export class VfxSystem {
  public group = new THREE.Group();

  private readonly maxSkids = 1000;
  private skidMesh: THREE.InstancedMesh;
  private skidHead = 0;
  private prevWheelPos: { x: number; z: number; valid: boolean }[] = [
    { x: 0, z: 0, valid: false },
    { x: 0, z: 0, valid: false },
    { x: 0, z: 0, valid: false },
    { x: 0, z: 0, valid: false },
  ];

  private readonly maxPuffs = 420;
  private puffMesh: THREE.InstancedMesh;
  private puffs: PuffParticle[] = [];
  private puffCursor = 0;

  private readonly maxSparks = 220;
  private sparkMesh: THREE.InstancedMesh;
  private sparks: PuffParticle[] = [];
  private sparkCursor = 0;

  private readonly precipCount = 130;
  private precipMesh: THREE.InstancedMesh;
  private precipMat: THREE.MeshBasicMaterial;
  private drops: PrecipDrop[] = [];

  private readonly maxTrails = 180;
  private trailMesh: THREE.InstancedMesh;
  private trails: TailTrailSegment[] = [];
  private trailCursor = 0;
  private prevTailL = { x: 0, y: 0, z: 0, valid: false };
  private prevTailR = { x: 0, y: 0, z: 0, valid: false };

  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private emitTimer = 0;

  constructor() {
    const skidGeo = new THREE.PlaneGeometry(0.32, 1.0);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, this.maxSkids);
    this.skidMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxSkids; i++) {
      this.skidMesh.setMatrixAt(i, this.dummy.matrix);
      this.skidMesh.setColorAt(i, new THREE.Color(0x283246));
    }
    this.group.add(this.skidMesh);

    const puffGeo = new THREE.DodecahedronGeometry(0.30, 0);
    const puffMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, this.maxPuffs);
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.maxPuffs; i++) {
      this.puffs.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1,
        startScale: 0.4,
        endScale: 1.4,
      });
      this.puffMesh.setMatrixAt(i, this.dummy.matrix);
      this.puffMesh.setColorAt(i, new THREE.Color(0xdbe4f0));
    }
    this.group.add(this.puffMesh);

    const sparkGeo = new THREE.BoxGeometry(0.10, 0.10, 0.50);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffb84d,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({
        alive: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.4,
        startScale: 1,
        endScale: 0.1,
      });
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.group.add(this.sparkMesh);

    const dropGeo = new THREE.PlaneGeometry(0.16, 0.16);
    dropGeo.rotateX(-Math.PI / 2);
    this.precipMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.precipMesh = new THREE.InstancedMesh(dropGeo, this.precipMat, this.precipCount);
    this.precipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.precipCount; i++) {
      this.drops.push({
        x: (Math.random() - 0.5) * 64,
        y: Math.random() * 18,
        z: (Math.random() - 0.5) * 48,
      });
    }
    this.group.add(this.precipMesh);

    const trailGeo = new THREE.BoxGeometry(0.24, 0.14, 1.0);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, this.maxTrails);
    this.trailMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < this.maxTrails; i++) {
      this.trails.push({ alive: false, midX: 0, midY: 0, midZ: 0, yaw: 0, len: 0, age: 0, maxAge: 0.36 });
      this.trailMesh.setMatrixAt(i, this.dummy.matrix);
      this.trailMesh.setColorAt(i, new THREE.Color(0xff426b));
    }
    this.group.add(this.trailMesh);
  }

  clearSkidOrigin(): void {
    for (const w of this.prevWheelPos) w.valid = false;
    this.prevTailL.valid = false;
    this.prevTailR.valid = false;
  }

  emitCollisionSparks(events: CollisionEvent[]): void {
    for (const ev of events) {
      const count = ev.isScrape ? 4 : Math.min(22, Math.floor(ev.impactSpeed * 1.6));
      for (let k = 0; k < count; k++) {
        const s = this.sparks[this.sparkCursor];
        this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;

        const spreadAngle = (Math.random() - 0.5) * 2.4;
        const speed = 5 + Math.random() * (6 + ev.impactSpeed * 0.85);
        const dirX = ev.nx * Math.cos(spreadAngle) - ev.nz * Math.sin(spreadAngle);
        const dirZ = ev.nx * Math.sin(spreadAngle) + ev.nz * Math.cos(spreadAngle);

        s.alive = true;
        s.x = ev.wx + (Math.random() - 0.5) * 0.4;
        s.y = 0.45 + Math.random() * 0.35;
        s.z = ev.wz + (Math.random() - 0.5) * 0.4;
        s.vx = dirX * speed;
        s.vy = 2.5 + Math.random() * 6.5;
        s.vz = dirZ * speed;
        s.age = 0;
        s.maxAge = 0.22 + Math.random() * 0.28;
        s.startScale = 0.9 + Math.random() * 0.6;
        s.endScale = 0.05;
      }
    }
  }

  update(
    dt: number,
    car: VehiclePhysics,
    weather: WeatherPreset,
    tailL?: THREE.Vector3,
    tailR?: THREE.Vector3,
    neonHex = 0x000000
  ): void {
    const emitRibbon = ((car.isDrifting && car.speedKmh > 26) || car.isBoosting || car.isAirborne) && car.speedKmh > 18;
    if (tailL && tailR) {
      this.processTailRibbon(tailL, this.prevTailL, emitRibbon, car.isBoosting ? 0x38bdf8 : neonHex || 0xff3b6b);
      this.processTailRibbon(tailR, this.prevTailR, emitRibbon, car.isBoosting ? 0x38bdf8 : 0xff3b6b);
    }

    let anyTrailUpdated = false;
    for (let i = 0; i < this.maxTrails; i++) {
      const tr = this.trails[i];
      if (!tr.alive) continue;
      anyTrailUpdated = true;
      tr.age += dt;
      if (tr.age >= tr.maxAge) {
        tr.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.trailMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const fade = 1.0 - tr.age / tr.maxAge;
      this.dummy.position.set(tr.midX, tr.midY, tr.midZ);
      this.dummy.rotation.set(0, tr.yaw, 0);
      this.dummy.scale.set(fade, fade, tr.len * 1.06);
      this.dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (anyTrailUpdated) {
      this.trailMesh.instanceMatrix.needsUpdate = true;
      if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    }

    // Сліди шин (у польоті вимикаємо малювання на землі!)
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      const prev = this.prevWheelPos[i];
      if (car.isAirborne) {
        prev.valid = false;
        continue;
      }

      const offroadTrack =
        w.surface === 'sand_bunker' ||
        w.surface === 'swamp_mud' ||
        (w.surface === 'golf_fairway' && w.slipRatio > 0.25) ||
        (w.surface === 'forest_dirt' && car.speedKmh > 18) ||
        w.surface === 'snow_verge';

      const shouldMark = w.slipRatio > 0.36 || w.waterSpray > 0.22 || offroadTrack;

      if (shouldMark && prev.valid) {
        const dx = w.wx - prev.x;
        const dz = w.wz - prev.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.28 && dist < 3.8) {
          const midX = (w.wx + prev.x) * 0.5;
          const midZ = (w.wz + prev.z) * 0.5;
          const angle = Math.atan2(dx, dz);

          this.dummy.position.set(midX, 0.058, midZ);
          this.dummy.rotation.set(0, angle, 0);
          this.dummy.scale.set(1, 1, dist * 1.08);
          this.dummy.updateMatrix();
          this.skidMesh.setMatrixAt(this.skidHead, this.dummy.matrix);

          if (w.surface === 'sand_bunker') {
            this.tmpColor.setHex(0xb88f60);
          } else if (w.surface === 'swamp_mud') {
            this.tmpColor.setHex(0x2d261c);
          } else if (w.surface === 'golf_fairway') {
            this.tmpColor.setHex(0x3f542c);
          } else if (w.surface === 'forest_dirt') {
            this.tmpColor.setHex(0x523b28);
          } else if (w.waterSpray > 0.25) {
            this.tmpColor.setHex(0x283a5c);
          } else if (weather.isIceMode) {
            this.tmpColor.setHex(0x64748b);
          } else {
            // М'який сланцево-індиго слід гуми як у гуашевому стилі №1!
            this.tmpColor.setHex(0x354057);
          }
          this.skidMesh.setColorAt(this.skidHead, this.tmpColor);

          this.skidHead = (this.skidHead + 1) % this.maxSkids;
          this.skidMesh.instanceMatrix.needsUpdate = true;
          if (this.skidMesh.instanceColor) this.skidMesh.instanceColor.needsUpdate = true;

          prev.x = w.wx;
          prev.z = w.wz;
        }
      } else {
        prev.x = w.wx;
        prev.z = w.wz;
        prev.valid = true;
      }
    }

    // Пилюка/трава/пісок/болото/бризки з-під коліс!
    this.emitTimer += dt;
    if (!car.isAirborne && this.emitTimer >= 0.026) {
      this.emitTimer = 0;
      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        if (w.waterSpray > 0.18) {
          this.spawnPuff(
            w.wx,
            0.22,
            w.wz,
            -car.vx * 0.18 + (Math.random() - 0.5) * 2.8,
            1.4 + w.waterSpray * 2.4,
            -car.vz * 0.18 + (Math.random() - 0.5) * 2.8,
            0.28 + Math.random() * 0.14,
            0.35,
            1.0 + w.waterSpray * 0.45,
            0x9ec5fe
          );
        } else if (w.surface === 'swamp_mud' && car.speedKmh > 12) {
          this.spawnPuff(
            w.wx,
            0.20,
            w.wz,
            -car.vx * 0.15 + (Math.random() - 0.5) * 2.6,
            1.6 + Math.random() * 2.2,
            -car.vz * 0.15 + (Math.random() - 0.5) * 2.6,
            0.32 + Math.random() * 0.18,
            0.36,
            0.95,
            0x5c4a32
          );
        } else if (w.surface === 'sand_bunker' && car.speedKmh > 12) {
          this.spawnPuff(
            w.wx,
            0.22,
            w.wz,
            -car.vx * 0.14 + (Math.random() - 0.5) * 2.2,
            1.1 + Math.random() * 1.6,
            -car.vz * 0.14 + (Math.random() - 0.5) * 2.2,
            0.42 + Math.random() * 0.22,
            0.42,
            1.45,
            0xe6c79c
          );
        } else if (w.surface === 'forest_dirt' && car.speedKmh > 18 && i >= 2) {
          this.spawnPuff(
            w.wx,
            0.24,
            w.wz,
            (Math.random() - 0.5) * 1.8,
            0.9 + Math.random() * 1.2,
            (Math.random() - 0.5) * 1.8,
            0.44 + Math.random() * 0.24,
            0.38,
            1.5,
            Math.random() < 0.35 ? 0xd97c2a : 0xb09374
          );
        } else if (w.surface === 'golf_fairway' && w.slipRatio > 0.36 && car.speedKmh > 20 && i >= 2) {
          this.spawnPuff(
            w.wx,
            0.20,
            w.wz,
            (Math.random() - 0.5) * 2.0,
            1.2 + Math.random() * 1.4,
            (Math.random() - 0.5) * 2.0,
            0.28 + Math.random() * 0.16,
            0.28,
            0.72,
            0x6c8f46
          );
        } else if (w.slipRatio > 0.48 && car.speedKmh > 22 && i >= 2) {
          const isSnow = w.surface === 'snow_verge' || weather.isIceMode;
          this.spawnPuff(
            w.wx,
            0.25,
            w.wz,
            (Math.random() - 0.5) * 1.5,
            0.8 + Math.random() * 0.8,
            (Math.random() - 0.5) * 1.5,
            0.46 + Math.random() * 0.28,
            0.42,
            1.65 + w.slipRatio * 0.45,
            isSnow ? 0xdbeafe : 0xcbd5e1
          );
        }
      }
    }

    let anyPuffUpdated = false;
    for (let i = 0; i < this.maxPuffs; i++) {
      const p = this.puffs[i];
      if (!p.alive) continue;
      anyPuffUpdated = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.puffMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      const t = p.age / p.maxAge;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 2.4 * dt;

      const s = (p.startScale + (p.endScale - p.startScale) * t) * (1 - t * 0.62);
      this.dummy.position.set(p.x, Math.max(0.08, p.y), p.z);
      this.dummy.rotation.set(t * 1.2, t * 0.9, 0);
      this.dummy.scale.set(s, s * 0.72, s);
      this.dummy.updateMatrix();
      this.puffMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (anyPuffUpdated) {
      this.puffMesh.instanceMatrix.needsUpdate = true;
      if (this.puffMesh.instanceColor) this.puffMesh.instanceColor.needsUpdate = true;
    }

    let anySparkUpdated = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparks[i];
      if (!s.alive) continue;
      anySparkUpdated = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.alive = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      s.vy -= 19.5 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < 0.05) {
        s.y = 0.05;
        s.vy = Math.abs(s.vy) * 0.4;
      }

      const scale = s.startScale * (1 - s.age / s.maxAge);
      const yaw = Math.atan2(s.vx, s.vz);
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(0, yaw, 0);
      this.dummy.scale.set(scale, scale, scale * 1.4);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (anySparkUpdated) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }

    this.precipMesh.visible = weather.precipitation !== 'none';
    if (this.precipMesh.visible) {
      if (weather.precipitation === 'rain') {
        this.precipMat.color.setHex(0xdbeafe);
        this.precipMat.opacity = 0.58;
      } else if (weather.precipitation === 'snow') {
        this.precipMat.color.setHex(0xf8fafc);
        this.precipMat.opacity = 0.82;
      } else {
        this.precipMat.color.setHex(0xbae6fd);
        this.precipMat.opacity = 0.34;
      }

      const fallSpeed = weather.precipitation === 'rain' ? 22 : weather.precipitation === 'snow' ? 5.5 : 1.5;
      const windX = weather.precipitation === 'rain' ? 2.5 : 1.2;
      const dropScale = weather.precipitation === 'snow' ? 1.35 : 1.0;

      for (let i = 0; i < this.precipCount; i++) {
        const d = this.drops[i];
        d.x += windX * dt;
        d.y -= fallSpeed * dt;

        if (d.y < 0.2) {
          d.y = 18;
          d.x = car.x + (Math.random() - 0.5) * 64;
          d.z = car.z + (Math.random() - 0.5) * 48;
        }
        if (Math.abs(d.x - car.x) > 34) d.x = car.x + (Math.random() - 0.5) * 64;
        if (Math.abs(d.z - car.z) > 26) d.z = car.z + (Math.random() - 0.5) * 48;

        this.dummy.position.set(d.x, d.y, d.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(dropScale, 1, dropScale);
        this.dummy.updateMatrix();
        this.precipMesh.setMatrixAt(i, this.dummy.matrix);
      }
      this.precipMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private spawnPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    startScale: number,
    endScale: number,
    hexColor: number
  ): void {
    const idx = this.puffCursor;
    this.puffCursor = (this.puffCursor + 1) % this.maxPuffs;
    const p = this.puffs[idx];
    p.alive = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;

    this.tmpColor.setHex(hexColor);
    this.puffMesh.setColorAt(idx, this.tmpColor);
  }

  private processTailRibbon(
    cur: THREE.Vector3,
    prev: { x: number; y: number; z: number; valid: boolean },
    active: boolean,
    hexColor: number
  ): void {
    if (active && prev.valid) {
      const dx = cur.x - prev.x;
      const dz = cur.z - prev.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.22 && dist < 3.5) {
        const idx = this.trailCursor;
        this.trailCursor = (this.trailCursor + 1) % this.maxTrails;
        const tr = this.trails[idx];
        tr.alive = true;
        tr.midX = (cur.x + prev.x) * 0.5;
        tr.midY = (cur.y + prev.y) * 0.5;
        tr.midZ = (cur.z + prev.z) * 0.5;
        tr.yaw = Math.atan2(dx, dz);
        tr.len = dist;
        tr.age = 0;
        tr.maxAge = 0.46;

        this.tmpColor.setHex(hexColor);
        this.trailMesh.setColorAt(idx, this.tmpColor);

        prev.x = cur.x;
        prev.y = cur.y;
        prev.z = cur.z;
      }
    } else {
      prev.x = cur.x;
      prev.y = cur.y;
      prev.z = cur.z;
      prev.valid = true;
    }
  }
}
