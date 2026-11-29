import { SeededRNG } from '../core/rng';
import { CityDistrictLayout } from '../world/cityLayout';
import { VehiclePhysics } from './vehiclePhysics';

export type StreetPropKind = 'cone' | 'barrier';

export interface StreetProp {
  kind: StreetPropKind;
  homeX: number;
  homeZ: number;
  homeYaw: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  rvx: number;
  rvy: number;
  rvz: number;
  awake: boolean;
  sleepTimer: number;
  radius: number;
}

/**
 * Розставляє акуратні Г-подібні та дворядні групи воксельних помаранчевих конусів
 * по кутах тротуарів і узбіччях — точнісінько як у сцені @fuzzwaa!
 */
export class PropsPhysicsSystem {
  public props: StreetProp[] = [];
  public recentHits = 0;
  public dirtyMatrices = true;

  constructor(layout: CityDistrictLayout, seed = 90210) {
    const rng = new SeededRNG(seed);

    for (const b of layout.buildings) {
      // Дворядні та Г-подібні групи конусів уздовж кутів тротуарів як на скріншоті @fuzzwaa
      const cornerGroups: [number, number, number, number][] = [
        [b.sidewalkMaxX - 1.2, b.sidewalkMaxZ - 1.2, -1, -1],
        [b.sidewalkMinX + 1.2, b.sidewalkMaxZ - 1.2, 1, -1],
        [b.sidewalkMaxX - 1.2, b.sidewalkMinZ + 1.2, -1, 1],
        [b.sidewalkMinX + 1.2, b.sidewalkMinZ + 1.2, 1, 1],
      ];

      for (const [cx, cz, dirX, dirZ] of cornerGroups) {
        if (rng.next() < 0.78) {
          // L-подібний або подвійний ряд на куті тротуару/дороги
          const armLen = rng.int(3, 5);
          for (let i = 0; i < armLen; i++) {
            const jitterX = (rng.next() - 0.5) * 0.25;
            const jitterZ = (rng.next() - 0.5) * 0.25;
            this.addProp('cone', cx + i * 1.05 * dirX + jitterX, cz - 0.9 * dirZ + jitterZ, rng.range(0, 6.28), 0.34);
            if (i < 3 && rng.next() < 0.75) {
              this.addProp(
                'cone',
                cx - 0.9 * dirX + jitterX,
                cz + (i + 1) * 1.05 * dirZ + jitterZ,
                rng.range(0, 6.28),
                0.34
              );
            }
          }
        }
      }

      // Невеликі групи конусів на самому асфальті вздовж бордюру
      if (rng.next() < 0.65) {
        const baseZ = (b.minZ + b.maxZ) * 0.5;
        const roadEdgeX = b.sidewalkMaxX + 0.75;
        for (let r = 0; r < 4; r++) {
          for (let col = 0; col < 2; col++) {
            this.addProp(
              'cone',
              roadEdgeX + col * 0.85 + (rng.next() - 0.5) * 0.18,
              baseZ - 2.0 + r * 1.15 + (rng.next() - 0.5) * 0.18,
              rng.range(0, 6.28),
              0.34
            );
          }
        }
      }

      if (rng.next() < 0.4) {
        const zLine = b.sidewalkMinZ - 0.95;
        for (let k = -1; k <= 1; k++) {
          const px = (b.minX + b.maxX) * 0.5 + k * 2.0;
          this.addProp('barrier', px, zLine, 0, 0.62);
        }
      }
    }
  }

  private addProp(kind: StreetPropKind, x: number, z: number, yaw: number, radius: number): void {
    this.props.push({
      kind,
      homeX: x,
      homeZ: z,
      homeYaw: yaw,
      x,
      y: 0,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: yaw,
      rz: 0,
      rvx: 0,
      rvy: 0,
      rvz: 0,
      awake: false,
      sleepTimer: 0,
      radius,
    });
  }

  resetAll(): void {
    for (const p of this.props) {
      p.x = p.homeX;
      p.y = 0;
      p.z = p.homeZ;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.rx = 0;
      p.ry = p.homeYaw;
      p.rz = 0;
      p.rvx = 0;
      p.rvy = 0;
      p.rvz = 0;
      p.awake = false;
      p.sleepTimer = 0;
    }
    this.dirtyMatrices = true;
  }

  step(dt: number, car: VehiclePhysics): void {
    this.recentHits = 0;
    let anyMoved = false;
    const carHitRadius = 1.48;

    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];

      if (p.y < 1.3) {
        const dx = p.x - car.x;
        const dz = p.z - car.z;
        const minDist = carHitRadius + p.radius;
        const dSq = dx * dx + dz * dz;
        if (dSq < minDist * minDist) {
          const d = Math.sqrt(dSq) || 0.01;
          const nx = dx / d;
          const nz = dz / d;
          const launchSpeed = Math.max(6.5, car.speedMs * 1.18);

          p.x = car.x + nx * (minDist + 0.08);
          p.z = car.z + nz * (minDist + 0.08);
          p.vx = car.vx * 0.72 + nx * launchSpeed * 0.62;
          p.vz = car.vz * 0.72 + nz * launchSpeed * 0.62;
          p.vy = Math.min(8.5, 2.4 + launchSpeed * 0.22);
          p.rvx = nz * launchSpeed * 0.9;
          p.rvy = (nx - nz) * 4.5;
          p.rvz = -nx * launchSpeed * 0.9;
          p.awake = true;
          p.sleepTimer = 0;

          this.recentHits++;
          car.currentCombo += p.kind === 'barrier' ? 35 : 15;
        }
      }

      if (!p.awake) continue;
      anyMoved = true;

      p.vy -= 21.0 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rx += p.rvx * dt;
      p.ry += p.rvy * dt;
      p.rz += p.rvz * dt;

      if (p.y <= 0) {
        p.y = 0;
        if (Math.abs(p.vy) > 1.4) {
          p.vy = -p.vy * 0.36;
          p.vx *= 0.74;
          p.vz *= 0.74;
          p.rvx *= 0.65;
          p.rvz *= 0.65;
        } else {
          p.vy = 0;
          p.vx *= Math.max(0, 1 - dt * 5.2);
          p.vz *= Math.max(0, 1 - dt * 5.2);
          p.rvx *= Math.max(0, 1 - dt * 6.0);
          p.rvy *= Math.max(0, 1 - dt * 6.0);
          p.rvz *= Math.max(0, 1 - dt * 6.0);
        }
      }

      if (p.y === 0 && Math.hypot(p.vx, p.vz) < 0.25) {
        p.sleepTimer += dt;
        if (p.sleepTimer > 16 && Math.hypot(p.x - car.x, p.z - car.z) > 36) {
          p.x = p.homeX;
          p.z = p.homeZ;
          p.rx = 0;
          p.ry = p.homeYaw;
          p.rz = 0;
          p.awake = false;
          p.sleepTimer = 0;
        }
      }
    }
    if (anyMoved) {
      this.dirtyMatrices = true;
    }
  }
}
