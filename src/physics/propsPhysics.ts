import { SeededRNG } from '../core/rng';
import { CityDistrictLayout } from '../world/cityLayout';
import { VehiclePhysics } from './vehiclePhysics';

export type StreetPropKind = 'cone' | 'barrier' | 'picket_fence';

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
export class PropsPhysicsSystem {
  public props: StreetProp[] = [];
  public recentHits = 0;
  public dirtyMatrices = true;

  constructor(layout: CityDistrictLayout, seed = 90210) {
    const rng = new SeededRNG(seed);

    // 1. Секції білого дерев'яного штакетника гольф-клубу (1:1 як на ілюстрації №1!)
    for (const fs of layout.fenceSpawns) {
      this.addProp('picket_fence', fs.x, fs.z, fs.yaw, 0.88);
    }

    // 2. Акуратні конуси біля в'їздів у містах та біля трамплінів (не захаращують стартовий S-вигин!)
    for (let bi = 3; bi < layout.buildings.length; bi++) {
      const b = layout.buildings[bi];
      if (rng.next() > 0.55) continue;
      const c = Math.cos(b.yaw);
      const s = Math.sin(b.yaw);
      const cornerLX = b.halfW + 1.4;
      const cornerLZ = b.halfD + 1.4;
      const baseX = b.cx + cornerLX * c + cornerLZ * s;
      const baseZ = b.cz - cornerLX * s + cornerLZ * c;

      for (let k = 0; k < 3; k++) {
        this.addProp(
          'cone',
          baseX + (rng.next() - 0.5) * 1.6,
          baseZ + (rng.next() - 0.5) * 1.6,
          rng.range(0, 6.28),
          0.34
        );
      }
    }

    // Конуси-орієнтири на підходах до трамплінів
    for (const r of layout.ramps) {
      const rSin = Math.sin(r.yaw);
      const rCos = Math.cos(r.yaw);
      const fwdX = -rSin;
      const fwdZ = -rCos;
      const rightX = rCos;
      const rightZ = -rSin;
      const entryX = r.x - fwdX * (r.length * 0.5 + 1.4);
      const entryZ = r.z - fwdZ * (r.length * 0.5 + 1.4);

      for (const side of [-1, 1]) {
        this.addProp(
          'cone',
          entryX + rightX * side * (r.width * 0.5 + 0.55),
          entryZ + rightZ * side * (r.width * 0.5 + 0.55),
          r.yaw,
          0.34
        );
      }
    }

    // Декілька пробивних бар'єрів біля міських зрізок
    this.addProp('barrier', -77.5, -45.5, 0.78, 0.65);
    this.addProp('barrier', -71.5, -39.5, 0.78, 0.65);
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
            p.awake = true;
            p.sleepTimer = 0;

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
