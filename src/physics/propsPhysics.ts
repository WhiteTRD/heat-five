import { CityDistrictLayout, DioramaPropKind } from '../world/cityLayout';
import { VehiclePhysics } from './vehiclePhysics';

export type StreetPropKind = DioramaPropKind | 'cone' | 'barrier' | 'picket_fence';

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
 * Інтерактивні об'єкти світу:
 * - Пробивний білий дерев'яний штакетник вздовж Гольф-клубу (можна красиво знести паркани і влетіти на фервей!)
 * - Дорожні конуси біля тюнінг-майстерні, поворотів міста та в'їздів на трампліни
 * - Дерев'яні / дорожні бар'єри
 */
export interface HydrantGeyser {
  x: number;
  z: number;
  timer: number;
}

export class PropsPhysicsSystem {
  public props: StreetProp[] = [];
  public geysers: HydrantGeyser[] = [];
  public recentHits = 0;
  public dirtyMatrices = true;

  constructor(layout: CityDistrictLayout, _seed = 90210) {
    for (const dp of layout.dioramaProps) {
      this.addProp(dp.kind, dp.x, dp.z, dp.yaw, dp.radius);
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
    this.geysers.length = 0;
    this.dirtyMatrices = true;
  }

  step(dt: number, car: VehiclePhysics): void {
    this.recentHits = 0;
    for (let g = this.geysers.length - 1; g >= 0; g--) {
      this.geysers[g].timer -= dt;
      if (this.geysers[g].timer <= 0) {
        this.geysers.splice(g, 1);
      }
    }
    let anyMoved = false;
    const carHitRadius = 1.46;

    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];

      if (p.y < 1.4 && car.y < 1.35) {
        const dx = p.x - car.x;
        const dz = p.z - car.z;
        const minDist = carHitRadius + p.radius;
        if (Math.abs(dx) <= minDist && Math.abs(dz) <= minDist) {
          const dSq = dx * dx + dz * dz;
          if (dSq < minDist * minDist) {
            const d = Math.sqrt(dSq) || 0.01;
            const nx = dx / d;
            const nz = dz / d;
            const launchSpeed = Math.max(7.2, car.speedMs * 1.24);

            p.x = car.x + nx * (minDist + 0.10);
            p.z = car.z + nz * (minDist + 0.10);
            p.vx = car.vx * 0.76 + nx * launchSpeed * 0.65;
            p.vz = car.vz * 0.76 + nz * launchSpeed * 0.65;
            p.vy = Math.min(9.5, 2.8 + launchSpeed * 0.25);
            p.rvx = nz * launchSpeed * 0.95;
            p.rvy = (nx - nz) * 5.2;
            p.rvz = -nx * launchSpeed * 0.95;
            const wasSleeping = !p.awake;
            p.awake = true;
            p.sleepTimer = 0;

            if (wasSleeping && p.kind === 'prop_hydrant') {
              this.geysers.push({ x: p.homeX, z: p.homeZ, timer: 9.0 });
            }

            this.recentHits++;
            car.currentCombo += p.kind === 'picket_fence' ? 25 : p.kind === 'barrier' ? 35 : 15;
          }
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
          p.vy = -p.vy * 0.34;
          p.vx *= 0.72;
          p.vz *= 0.72;
          p.rvx *= 0.62;
          p.rvz *= 0.62;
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
        if (p.sleepTimer > 20 && Math.hypot(p.x - car.x, p.z - car.z) > 48) {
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
